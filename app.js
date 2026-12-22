// SolLens v2.7 — Plain-English Solana Pre-Swap Safety & Wallet Inspector
// Powered by Solana Mainnet RPC + CoinGecko Market & Onchain Solana DEX APIs.

const DEFAULT_RPCS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet.solana.com",
];

const KNOWN_TOKENS = {
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter" },
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": { id: "bonk", symbol: "BONK", name: "Bonk" },
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": { id: "tether", symbol: "USDT", name: "Tether USD" },
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": { id: "paypal-usd", symbol: "PYUSD", name: "PayPal USD" },
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": { id: "dogwifcoin", symbol: "WIF", name: "dogwifhat" },
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": { id: "raydium", symbol: "RAY", name: "Raydium" },
  "So11111111111111111111111111111111111111112": { id: "solana", symbol: "WSOL", name: "Wrapped SOL" },
};

// Strictly verify regulated stablecoins by canonical Mainnet mint address (never by symbol alone!)
const CANONICAL_STABLES = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // Official Circle USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // Official Tether USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // Official PayPal PYUSD (Token-2022)
]);

// Detect counterfeit tokens impersonating well-known Solana tickers
const PROTECTED_TICKERS = {
  USDC: ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"],
  USDT: ["Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"],
  PYUSD: ["2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"],
  SOL: ["So11111111111111111111111111111111111111112"],
  WSOL: ["So11111111111111111111111111111111111111112"],
  JUP: ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"],
  BONK: ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"],
  WIF: ["EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"],
  RAY: ["4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R"],
};

const FIAT_META = {
  usd: { sym: "$", rate: 1 },
  idr: { sym: "Rp", rate: 16000 },
  eur: { sym: "€", rate: 0.92 },
  sgd: { sym: "S$", rate: 1.34 },
};

const state = {
  fiat: localStorage.getItem("sollens_fiat") || "usd",
  solPrices: { usd: 0, idr: 0, eur: 0, sgd: 0 },
  solChange24h: 0,
  connectedWallet: null,
  lastAudit: null,
  trendingLoaded: false,
  cgKey: localStorage.getItem("sollens_cg_key") || "",
  cgPlan: localStorage.getItem("sollens_cg_plan") || "demo",
  rpcUrl: localStorage.getItem("sollens_rpc") || DEFAULT_RPCS[0],
};

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const shortAddr = (a) => (a && a.length > 12 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a || "—");
const escHtml = (s) => String(s ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");
const isBase58Mint = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

// Detect invisible Unicode, fake verification badges, or mixed-script homoglyph spoofing
function detectSuspiciousChars(name, symbol) {
  const combined = `${name || ""} ${symbol || ""}`;
  const reasons = [];
  if (/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(combined)) {
    reasons.push("hidden zero-width/directional Unicode characters");
  }
  if (/[✅☑✔✓🛡🔒💎⭐🏆]/u.test(combined)) {
    reasons.push("spoofed verification/trust badge symbols");
  }
  if (/[A-Za-z]/.test(combined) && /[\u0400-\u04FF\u0370-\u03FF]/.test(combined)) {
    reasons.push("mixed Latin + Cyrillic/Greek homoglyph letters");
  }
  return reasons;
}

function fiatMultiplier() {
  if (state.fiat === "usd") return 1;
  if (state.solPrices.usd > 0 && state.solPrices[state.fiat] > 0) {
    return state.solPrices[state.fiat] / state.solPrices.usd;
  }
  return FIAT_META[state.fiat]?.rate || 1;
}

function fmtMoney(usdVal) {
  if (usdVal === null || usdVal === undefined || Number.isNaN(usdVal)) return "—";
  const sym = FIAT_META[state.fiat]?.sym || "$";
  const n = Number(usdVal) * fiatMultiplier();
  if (n >= 1e12) return `${sym}${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${sym}${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${sym}${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${sym}${(n / 1e3).toFixed(2)}K`;
  if (n >= 1) return `${sym}${n.toFixed(state.fiat === "idr" ? 0 : 2)}`;
  if (n >= 0.001) return `${sym}${n.toFixed(4)}`;
  return `${sym}${n.toFixed(7)}`;
}

function fmtAge(isoDate) {
  if (!isoDate) return { text: "Unknown", days: null };
  const ms = Date.now() - new Date(isoDate).getTime();
  if (Number.isNaN(ms) || ms < 0) return { text: "< 1h", days: 0 };
  const days = ms / 86_400_000;
  if (days >= 365) return { text: `${(days / 365).toFixed(1)} yrs`, days };
  if (days >= 30) return { text: `${Math.floor(days / 30)} mo`, days };
  if (days >= 1) return { text: `${Math.floor(days)}d`, days };
  return { text: `${Math.max(1, Math.floor(ms / 3_600_000))}h`, days };
}

function setStatus(elId, msg, isErr = false) {
  const el = $(elId);
  if (!msg) { el.classList.add("hidden"); return; }
  el.textContent = msg;
  el.classList.toggle("error", isErr);
  el.classList.remove("hidden");
}

// ---------- Solana RPC via Proxy + Direct Fallback ----------
async function solanaRpc(method, params) {
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  if (location.protocol.startsWith("http")) {
    try {
      const res = await fetch("/api/solana-rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Solana-Rpc": state.rpcUrl },
        body: payload,
      });
      if (res.ok) {
        const json = await res.json();
        if (!json.error) {
          return { value: json.result?.value ?? json.result, rpc: res.headers.get("X-Rpc-Upstream") || "mainnet-beta" };
        }
      }
    } catch {}
  }
  const endpoints = [state.rpcUrl, ...DEFAULT_RPCS.filter((u) => u !== state.rpcUrl)];
  let lastErr = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload });
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || "RPC error");
      return { value: json.result?.value ?? json.result, rpc: new URL(url).hostname };
    } catch (err) { lastErr = err; }
  }
  throw lastErr || new Error("Solana RPC unavailable");
}

// ---------- CoinGecko REST + Onchain API Helpers ----------
const memCache = new Map();
const inFlight = new Map();

async function cgFetch(path) {
  const key = `cg:${state.cgPlan}:${path}`;
  const hit = memCache.get(key);
  if (hit && Date.now() - hit.ts < 120_000) return hit.data;
  if (inFlight.has(key)) return inFlight.get(key);

  const reqPromise = (async () => {
    if (location.protocol.startsWith("http")) {
      try {
        const hdrs = state.cgKey ? { "X-Cg-Plan": state.cgPlan, "X-Cg-Key": state.cgKey } : {};
        const res = await fetch(`/api/cg${path}`, { headers: hdrs });
        if (res.ok) {
          const tier = res.headers.get("X-Cg-Tier");
          if (tier === "pro" && $("cgTierBadge")) $("cgTierBadge").textContent = "SOLANA + COINGECKO PRO";
          const data = await res.json();
          memCache.set(key, { ts: Date.now(), data });
          return data;
        }
      } catch {}
    }
    const base = state.cgPlan === "pro" && state.cgKey ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
    const headers = { Accept: "application/json" };
    if (state.cgKey) headers[state.cgPlan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = state.cgKey;
    const res = await fetch(`${base}${path}`, { headers });
    if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
    const data = await res.json();
    memCache.set(key, { ts: Date.now(), data });
    return data;
  })().finally(() => inFlight.delete(key));

  inFlight.set(key, reqPromise);
  return reqPromise;
}

async function onchainFetch(path) {
  const key = `oc:${state.cgPlan}:${path}`;
  const hit = memCache.get(key);
  if (hit && Date.now() - hit.ts < 60_000) return hit.data;
  if (inFlight.has(key)) return inFlight.get(key);

  const reqPromise = (async () => {
    if (location.protocol.startsWith("http")) {
      try {
        const hdrs = state.cgKey ? { "X-Cg-Plan": state.cgPlan, "X-Cg-Key": state.cgKey } : {};
        const res = await fetch(`/api/onchain${path}`, { headers: hdrs });
        if (res.ok) {
          const tier = res.headers.get("X-Cg-Tier");
          if (tier === "pro" && $("cgTierBadge")) $("cgTierBadge").textContent = "SOLANA + COINGECKO PRO";
          const data = await res.json();
          memCache.set(key, { ts: Date.now(), data });
          return data;
        }
      } catch {}
    }
    const usePro = state.cgPlan === "pro" && state.cgKey;
    const base = usePro ? "https://pro-api.coingecko.com/api/v3/onchain" : "https://api.geckoterminal.com/api/v2";
    const headers = { Accept: "application/json" };
    if (usePro) headers["x-cg-pro-api-key"] = state.cgKey;
    const res = await fetch(`${base}${path}`, { headers });
    if (!res.ok) throw new Error(`Onchain HTTP ${res.status}`);
    const data = await res.json();
    memCache.set(key, { ts: Date.now(), data });
    return data;
  })().finally(() => inFlight.delete(key));

  inFlight.set(key, reqPromise);
  return reqPromise;
}

// ---------- Live SOL Ticker + Multi-Currency FX ----------
function renderSolTicker() {
  const p = state.solPrices[state.fiat] || state.solPrices.usd * fiatMultiplier();
  if (p > 0) {
    const sym = FIAT_META[state.fiat]?.sym || "$";
    $("solPrice").textContent = state.fiat === "idr" ? `${sym}${Math.round(p).toLocaleString("en-US")}` : `${sym}${p.toFixed(2)}`;
    const d = $("solChange");
    d.textContent = `${state.solChange24h >= 0 ? "+" : ""}${state.solChange24h.toFixed(2)}%`;
    d.className = `delta ${state.solChange24h >= 0 ? "pos" : "neg"}`;
  }
}

async function loadSolTicker() {
  try {
    const data = await cgFetch("/simple/price?ids=solana&vs_currencies=usd,idr,eur,sgd&include_24hr_change=true");
    const s = data?.solana;
    if (s?.usd) {
      state.solPrices = { usd: s.usd, idr: s.idr || s.usd * 16000, eur: s.eur || s.usd * 0.92, sgd: s.sgd || s.usd * 1.34 };
      state.solChange24h = s.usd_24h_change || 0;
      renderSolTicker();
    }
  } catch {
    $("solPrice").textContent = "Live";
  }
}

// ---------- Simulated Rug-Pull Education Profile ----------
function getSimulatedRugAudit() {
  return {
    mint: "RugDemo9xK2pL4mN8vQ1zW7cR3tY5uH6bF8dS2eA1pX",
    name: "MoonSafeInu ✅ (Simulated Rug-Pull)",
    symbol: "RUGSIM",
    icon: "",
    source: "Education Simulation",
    onChain: {
      program: "spl-token-2022",
      mintAuthority: "7xDangerMintAuth1111111111111111111111111111",
      freezeAuthority: "9zHoneypotFreeze2222222222222222222222222222",
      decimals: 6,
      supply: 1_000_000_000,
      t22: {
        transferFeeBps: 1000, // 10% hidden transfer tax!
        feeConfigAuthority: "7xDangerMintAuth1111111111111111111111111111",
        permanentDelegate: "9zHoneypotFreeze2222222222222222222222222222",
        transferHookProgram: null,
        nonTransferable: false,
        defaultFrozen: false,
      },
    },
    dex: {
      totalLiquidityUsd: 4200,
      buys24h: 34,
      sells24h: 412,
      oldestPoolCreated: new Date(Date.now() - 10 * 3_600_000).toISOString(),
      pools: [
        { name: "RUGSIM / SOL", dex: "Raydium", liquidityUsd: 3800, vol24hUsd: 19200, createdAt: new Date(Date.now() - 10 * 3_600_000).toISOString(), buys: 30, sells: 390 },
        { name: "RUGSIM / USDC", dex: "Meteora", liquidityUsd: 400, vol24hUsd: 890, createdAt: new Date(Date.now() - 4 * 3_600_000).toISOString(), buys: 4, sells: 22 },
      ],
    },
    market: {
      verified: false,
      price: 0.0000412,
      change24h: -68.4,
      mcap: 41200,
      vol24h: 20090,
      sparkline: [0.00018, 0.00024, 0.00021, 0.00015, 0.00009, 0.000055, 0.0000412],
    },
  };
}

// ---------- Core Token Audit (Solana RPC + CoinGecko Market + CoinGecko Onchain Pools) ----------
async function fetchTokenAudit(mint) {
  if (mint === "DEMO_RISKY_TOKEN") return getSimulatedRugAudit();

  // Run Solana RPC + CoinGecko Onchain DEX Token + CoinGecko Market in parallel!
  const [acctRes, ocRes, cgRes] = await Promise.all([
    solanaRpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]),
    onchainFetch(`/networks/solana/tokens/${mint}?include=top_pools`).catch(() => null),
    (async () => {
      try { return await cgFetch(`/coins/solana/contract/${mint}`); } catch {
        const k = KNOWN_TOKENS[mint];
        if (!k) return null;
        try { return await cgFetch(`/coins/${k.id}?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=true`); } catch { return null; }
      }
    })(),
  ]);

  const parsed = acctRes.value?.data?.parsed;
  if (!parsed || parsed.type !== "mint") {
    throw new Error("Address is not a valid Solana SPL Token Mint on Mainnet.");
  }
  const program = acctRes.value?.data?.program || "spl-token";
  const info = parsed.info;
  const decimals = info.decimals ?? 0;
  const supply = Number(info.supply || 0) / Math.pow(10, decimals);

  // Parse Token-2022 Extensions (transferFeeConfig, permanentDelegate, transferHook, tokenMetadata, etc.)
  const exts = Array.isArray(info.extensions) ? info.extensions : [];
  const extByName = Object.fromEntries(exts.map((e) => [e.extension, e.state || {}]));
  const feeExt = extByName.transferFeeConfig;
  const permExt = extByName.permanentDelegate;
  const hookExt = extByName.transferHook;
  const metaExt = extByName.tokenMetadata;
  const t22 = program === "spl-token-2022" ? {
    transferFeeBps: Number(feeExt?.newerTransferFee?.transferFeeBasisPoints ?? feeExt?.olderTransferFee?.transferFeeBasisPoints ?? 0),
    feeConfigAuthority: feeExt?.transferFeeConfigAuthority || null,
    permanentDelegate: permExt?.delegate || null,
    transferHookProgram: hookExt?.programId || null,
    nonTransferable: Boolean(extByName.nonTransferable),
    defaultFrozen: extByName.defaultAccountState?.accountState === "frozen",
  } : null;

  // Extract live CoinGecko Onchain DEX Pools + Pool Age + 24h Buy/Sell Pressure
  const ocAttrs = ocRes?.data?.attributes || null;
  const includedPools = (ocRes?.included || []).filter((x) => x.type === "pool");
  let buys24h = 0, sells24h = 0, oldestPoolCreated = null;
  const pools = includedPools.slice(0, 5).map((p) => {
    const a = p.attributes || {};
    const tx = a.transactions?.h24 || {};
    buys24h += Number(tx.buys || 0);
    sells24h += Number(tx.sells || 0);
    if (a.pool_created_at && (!oldestPoolCreated || new Date(a.pool_created_at) < new Date(oldestPoolCreated))) {
      oldestPoolCreated = a.pool_created_at;
    }
    const dexId = p.relationships?.dex?.data?.id || "Solana DEX";
    return {
      name: a.name || "Pool",
      dex: dexId.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      liquidityUsd: Number(a.reserve_in_usd || 0),
      vol24hUsd: Number(a.volume_usd?.h24 || 0),
      createdAt: a.pool_created_at || null,
      buys: Number(tx.buys || 0),
      sells: Number(tx.sells || 0),
    };
  });

  const totalLiquidityUsd = Number(ocAttrs?.total_reserve_in_usd || 0) || pools.reduce((s, p) => s + p.liquidityUsd, 0);

  // 7-day sparkline
  let spark = cgRes?.market_data?.sparkline_7d?.price || [];
  if (!spark.length && cgRes?.id) {
    try {
      const chart = await cgFetch(`/coins/${cgRes.id}/market_chart?vs_currency=usd&days=7`);
      spark = (chart?.prices || []).map((p) => p[1]);
    } catch { spark = []; }
  }

  const knownMeta = KNOWN_TOKENS[mint];
  const price = cgRes?.market_data?.current_price?.usd ?? (ocAttrs?.price_usd ? Number(ocAttrs.price_usd) : null);
  const mcap = cgRes?.market_data?.market_cap?.usd ?? (ocAttrs?.market_cap_usd ? Number(ocAttrs.market_cap_usd) : (ocAttrs?.fdv_usd ? Number(ocAttrs.fdv_usd) : null));
  const vol24h = cgRes?.market_data?.total_volume?.usd ?? (ocAttrs?.volume_usd?.h24 ? Number(ocAttrs.volume_usd.h24) : null);
  const change24h = cgRes?.market_data?.price_change_percentage_24h ?? (includedPools[0]?.attributes?.price_change_percentage?.h24 ? Number(includedPools[0].attributes.price_change_percentage.h24) : null);

  return {
    mint,
    name: cgRes?.name || ocAttrs?.name || metaExt?.name || knownMeta?.name || `SPL Token (${shortAddr(mint)})`,
    symbol: (cgRes?.symbol || ocAttrs?.symbol || metaExt?.symbol || knownMeta?.symbol || "SPL").toUpperCase(),
    icon: cgRes?.image?.small || (ocAttrs?.image_url && ocAttrs.image_url !== "missing.png" ? ocAttrs.image_url : ""),
    source: `RPC: ${acctRes.rpc}`,
    onChain: {
      program,
      mintAuthority: info.mintAuthority || null,
      freezeAuthority: info.freezeAuthority || null,
      decimals,
      supply,
      t22,
    },
    dex: { totalLiquidityUsd, buys24h, sells24h, oldestPoolCreated, pools },
    market: { verified: Boolean(cgRes), price, change24h, mcap, vol24h, sparkline: spark },
  };
}

// ---------- Plain-English Consumer Safety Scoring (0-100) ----------
function scoreTokenAudit(audit) {
  let score = 100;
  const checks = [];
  const { mintAuthority, freezeAuthority, t22 } = audit.onChain;
  const { totalLiquidityUsd, buys24h, sells24h, oldestPoolCreated } = audit.dex;
  const { verified } = audit.market;
  const isStable = CANONICAL_STABLES.has(audit.mint);

  // 0. Ticker Impersonation & Unicode/Spoof Metadata Check
  const officialMints = PROTECTED_TICKERS[audit.symbol];
  if (officialMints && !officialMints.includes(audit.mint)) {
    score -= 40;
    checks.push({
      title: `Counterfeit "${audit.symbol}" Ticker Detected (Impersonation Risk)`,
      desc: `Contract ${shortAddr(audit.mint)} is NOT the official ${audit.symbol} mint (${shortAddr(officialMints[0])}). High scam/impersonation risk!`,
      level: "danger", badge: "FAKE TICKER (-40)",
    });
  }
  const spoofReasons = detectSuspiciousChars(audit.name, audit.symbol);
  if (spoofReasons.length > 0) {
    score -= 22;
    checks.push({
      title: "Suspicious Unicode / Spoofed Token Metadata",
      desc: `Detected ${spoofReasons.join(" and ")} in token name/symbol — common scam trick to mimic verified badges or bypass filters.`,
      level: "danger", badge: "SPOOF CHARS (-22)",
    });
  } else {
    checks.push({
      title: "Clean Token Metadata (No Spoof Characters)",
      desc: "No hidden zero-width Unicode, fake checkmark emojis, or homoglyph spoofing detected in token name or ticker.",
      level: "safe", badge: "CLEAN",
    });
  }

  // 1. Mint Authority
  if (!mintAuthority) {
    checks.push({
      title: "Supply Locked (Mint Authority Renounced)",
      desc: "Nobody can print extra tokens out of thin air to crash the price.",
      level: "safe", badge: "SAFE",
    });
  } else if (isStable) {
    score -= 6;
    checks.push({
      title: "Regulated Stablecoin / RWA Issuer Mint",
      desc: `Controlled by regulated issuer (${shortAddr(mintAuthority)}) — normal for fiat-backed stablecoins and tokenized RWA/stocks, but high-risk on memecoins.`,
      level: "warn", badge: "ISSUER (-6)",
    });
  } else {
    score -= 30;
    checks.push({
      title: "Creator Can Still Mint Unlimited Tokens",
      desc: `Wallet ${shortAddr(mintAuthority)} holds Mint Authority — major inflation / rug-pull risk.`,
      level: "danger", badge: "DANGER (-30)",
    });
  }

  // 2. Freeze Authority
  if (!freezeAuthority) {
    checks.push({
      title: "Cannot Be Frozen (No Honeypot Freeze)",
      desc: "Freeze Authority is disabled — your wallet cannot be blocked from selling.",
      level: "safe", badge: "SAFE",
    });
  } else if (isStable) {
    score -= 6;
    checks.push({
      title: "Regulated Issuer Freeze Authority",
      desc: `Compliance freeze enabled (${shortAddr(freezeAuthority)}) — standard for regulated stablecoins (USDC/USDT/PYUSD) & RWA tokens.`,
      level: "warn", badge: "ISSUER (-6)",
    });
  } else {
    score -= 28;
    checks.push({
      title: "Freeze Authority Active (Honeypot Risk)",
      desc: `Authority ${shortAddr(freezeAuthority)} could freeze buyer accounts so you cannot sell.`,
      level: "danger", badge: "DANGER (-28)",
    });
  }

  // 2B. Token-2022 Extensions Audit (Transfer Fee Tax, Permanent Delegate, Transfer Hook)
  if (t22) {
    if (t22.transferFeeBps > 0) {
      const pct = (t22.transferFeeBps / 100).toFixed(2);
      const pen = t22.transferFeeBps > 200 ? 24 : 10;
      score -= pen;
      checks.push({
        title: `Token-2022 Transfer Tax: ${pct}%`,
        desc: `Every buy, sell, or transfer automatically deducts a ${pct}% fee${t22.feeConfigAuthority ? ` (mutable by ${shortAddr(t22.feeConfigAuthority)})` : ""}.`,
        level: t22.transferFeeBps > 200 ? "danger" : "warn",
        badge: `TAX ${pct}% (-${pen})`,
      });
    } else {
      checks.push({
        title: "Token-2022 Transfer Fee: 0%",
        desc: t22.feeConfigAuthority
          ? `Currently 0% transfer fee (config authority: ${shortAddr(t22.feeConfigAuthority)}).`
          : "Zero transfer tax configured on this Token-2022 mint.",
        level: "safe", badge: "0% FEE",
      });
    }
    if (t22.permanentDelegate) {
      if (isStable) {
        score -= 4;
        checks.push({
          title: "Token-2022 Regulated Permanent Delegate",
          desc: `Issuer compliance delegate (${shortAddr(t22.permanentDelegate)}) — standard for regulated Token-2022 stablecoins like PYUSD.`,
          level: "warn", badge: "ISSUER (-4)",
        });
      } else {
        score -= 28;
        checks.push({
          title: "Token-2022 Permanent Delegate Active!",
          desc: `Delegate ${shortAddr(t22.permanentDelegate)} can transfer or burn tokens directly from ANY holder wallet without permission.`,
          level: "danger", badge: "DANGER (-28)",
        });
      }
    }
    if (t22.transferHookProgram) {
      score -= 14;
      checks.push({
        title: "Custom Token-2022 Transfer Hook",
        desc: `Program ${shortAddr(t22.transferHookProgram)} runs custom logic on every transfer — verify it cannot block selling.`,
        level: "warn", badge: "HOOK (-14)",
      });
    }
    if (t22.nonTransferable) {
      score -= 30;
      checks.push({
        title: "Non-Transferable (Soulbound) Token",
        desc: "Tokens cannot be transferred or sold once received.",
        level: "danger", badge: "LOCKED (-30)",
      });
    }
  }

  // 3. DEX Liquidity Depth (CoinGecko Onchain)
  if (totalLiquidityUsd >= 100_000) {
    checks.push({
      title: "Deep Solana DEX Liquidity",
      desc: `${fmtMoney(totalLiquidityUsd)} pooled across top Solana DEXs — low slippage risk.`,
      level: "safe", badge: "SAFE",
    });
  } else if (totalLiquidityUsd >= 20_000) {
    score -= 10;
    checks.push({
      title: "Moderate DEX Liquidity",
      desc: `${fmtMoney(totalLiquidityUsd)} in Solana DEX pools — large swaps may move price noticeably.`,
      level: "warn", badge: "CAUTION (-10)",
    });
  } else {
    score -= 20;
    checks.push({
      title: "Very Thin DEX Liquidity",
      desc: `Only ${fmtMoney(totalLiquidityUsd)} in DEX liquidity — high slippage and easy manipulation.`,
      level: "danger", badge: "LOW LIQ (-20)",
    });
  }

  // 3B. Liquidity-to-Market-Cap Ratio (inspired by Solscan Token Risk Signal)
  // Avoid false-positive penalty on CEX-dominant blue-chips ($2M+ verified DEX liquidity)
  const mcapVal = audit.market.mcap;
  const liqMcapRatio = (mcapVal && mcapVal > 0 && totalLiquidityUsd > 0) ? (totalLiquidityUsd / mcapVal) * 100 : null;
  if (!isStable && liqMcapRatio !== null && mcapVal >= 50_000) {
    if (liqMcapRatio < 1.0 && !(verified && totalLiquidityUsd >= 2_000_000)) {
      score -= 10;
      checks.push({
        title: `Thin Liquidity vs Market Cap (${liqMcapRatio.toFixed(2)}%)`,
        desc: `DEX liquidity is under 1% of Market Cap/FDV — exit liquidity is fragile relative to valuation.`,
        level: "warn", badge: "THIN RATIO (-10)",
      });
    } else if (liqMcapRatio >= 2.0) {
      checks.push({
        title: `Healthy Liquidity-to-MCap Ratio (${liqMcapRatio.toFixed(1)}%)`,
        desc: `Strong DEX pool backing (${liqMcapRatio.toFixed(1)}% of Market Cap) supports cleaner swap execution.`,
        level: "safe", badge: "HEALTHY",
      });
    }
  }

  // 4. Pool Age (CoinGecko Onchain — avoid false-positive on blue-chip tokens with newly rotated pools)
  const age = fmtAge(oldestPoolCreated);
  if (age.days !== null) {
    if (age.days >= 30 || (verified && totalLiquidityUsd >= 10_000_000)) {
      checks.push({
        title: age.days >= 30 ? `Established Liquidity Pool (${age.text} old)` : `Established Multi-Pool Token (${fmtMoney(totalLiquidityUsd)} liq)`,
        desc: age.days >= 30 ? "Pool has survived over 30 days on Solana DEXs." : "High-liquidity verified token with actively rotated DEX pools.",
        level: "safe", badge: "SAFE",
      });
    } else if (age.days >= 3) {
      score -= 8;
      checks.push({
        title: `Young Token Pool (${age.text} old)`,
        desc: "Launched recently — treat with extra caution until liquidity matures.",
        level: "warn", badge: "NEW (-8)",
      });
    } else {
      score -= 16;
      checks.push({
        title: `Brand-New Pool (${age.text} old)`,
        desc: "Created less than 3 days ago — newly launched pools carry the highest rug risk.",
        level: "danger", badge: "VERY NEW (-16)",
      });
    }
  }

  // 5. CoinGecko Verification & Sell Pressure
  if (verified) {
    checks.push({
      title: "Verified on CoinGecko",
      desc: "Indexed on CoinGecko main directory with live historical market tracking.",
      level: "safe", badge: "VERIFIED",
    });
  } else {
    score -= 12;
    checks.push({
      title: "Unlisted on CoinGecko Main Directory",
      desc: "Tracked on-chain only — double-check the exact contract address before swapping.",
      level: "warn", badge: "ONCHAIN ONLY (-12)",
    });
  }

  const totalTx = buys24h + sells24h;
  if (totalTx >= 20 && sells24h / totalTx > 0.72) {
    score -= 10;
    checks.push({
      title: "Heavy Sell Pressure Detected",
      desc: `${Math.round((sells24h / totalTx) * 100)}% of 24h DEX trades are sells (${sells24h} sells vs ${buys24h} buys).`,
      level: "danger", badge: "SELLOFF (-10)",
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let level = "safe", label = "LOW RISK", color = "#14f195", icon = "✓";
  let bannerTitle = "Safe to Swap? YES — Strong On-Chain Hygiene";
  let bannerSub = "Mint & Freeze checks passed with healthy Solana DEX liquidity. Always double-check slippage before confirming.";

  if (score < 45) {
    level = "danger"; label = "CRITICAL RISK"; color = "#fb7185"; icon = "✕";
    bannerTitle = "Safe to Swap? NO — High Rug-Pull Risk Detected";
    bannerSub = "Multiple critical red flags found (active Mint/Freeze authority, thin liquidity, or heavy selloff). Beginners should avoid swapping.";
  } else if (score < 78) {
    level = "warn"; label = "CAUTION"; color = "#f59e0b"; icon = "!";
    bannerTitle = "Safe to Swap? CAUTION — Review Warnings First";
    bannerSub = "Some caution flags detected (new pool, unlisted contract, or moderate liquidity). Only swap small amounts you can afford to lose.";
  }

  return { score, level, label, color, icon, bannerTitle, bannerSub, checks, age, liqMcapRatio };
}

// ---------- Sparkline SVG ----------
function renderSparkline(svgEl, prices, isUp) {
  if (!prices || prices.length < 2) {
    svgEl.innerHTML = `<text x="180" y="42" text-anchor="middle" fill="#64748b" font-size="12">7d chart available for CoinGecko-listed tokens</text>`;
    return;
  }
  const min = Math.min(...prices), max = Math.max(...prices), span = max - min || 1;
  const pts = prices.map((p, i) => `${((i / (prices.length - 1)) * 352 + 4).toFixed(1)},${(64 - ((p - min) / span) * 54).toFixed(1)}`).join(" ");
  const stroke = isUp ? "#14f195" : "#fb7185";
  svgEl.innerHTML = `
    <defs><linearGradient id="spGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${stroke}" stop-opacity="0.32" />
      <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0" />
    </linearGradient></defs>
    <polygon points="4,70 ${pts} 356,70" fill="url(#spGrad)" />
    <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round" />
  `;
}

// ---------- Render Token Audit ----------
function renderTokenAudit(audit) {
  state.lastAudit = audit;
  const res = scoreTokenAudit(audit);
  $("tokenResult").classList.remove("hidden");

  // Plain-English Consumer Banner
  const banner = $("consumerBanner");
  banner.className = `consumer-banner ${res.level}`;
  $("bannerIcon").textContent = res.icon;
  $("bannerTitle").textContent = res.bannerTitle;
  $("bannerSub").textContent = res.bannerSub;

  $("tkName").textContent = audit.name;
  $("tkSymbol").textContent = audit.symbol;
  const progEl = $("tkProgram");
  if (progEl) {
    const isT22 = audit.onChain.program === "spl-token-2022";
    progEl.textContent = isT22 ? "Token-2022" : "SPL Token";
    progEl.className = `pill ${isT22 ? "pill-warn" : "pill-info"}`;
  }
  $("tkMintShort").textContent = shortAddr(audit.mint);
  $("tkDataSource").textContent = audit.source;

  const icon = $("tkIcon");
  if (audit.icon) { icon.src = audit.icon; icon.style.display = "block"; }
  else { icon.style.display = "none"; }

  // Score Gauge
  const arc = $("gaugeArc");
  arc.style.stroke = res.color;
  arc.style.strokeDashoffset = (220 - (220 * res.score) / 100).toFixed(1);
  $("scoreValue").textContent = res.score;
  $("scoreValue").style.color = res.color;
  $("scoreLabel").textContent = res.label;
  $("scoreLabel").style.color = res.color;

  // Buy vs Sell Pressure Meter
  const { buys24h, sells24h } = audit.dex;
  const totTx = buys24h + sells24h;
  if (totTx > 0) {
    const buyPct = Math.round((buys24h / totTx) * 100);
    const sellPct = 100 - buyPct;
    $("pressureBuy").style.width = `${buyPct}%`;
    $("pressureSell").style.width = `${sellPct}%`;
    $("pressureCount").textContent = `${totTx.toLocaleString("en-US")} trades`;
    $("buyLabel").textContent = `Buys: ${buyPct}% (${buys24h.toLocaleString("en-US")})`;
    $("sellLabel").textContent = `Sells: ${sellPct}% (${sells24h.toLocaleString("en-US")})`;
  } else {
    $("pressureBuy").style.width = "50%";
    $("pressureSell").style.width = "50%";
    $("pressureCount").textContent = "No 24h DEX trades";
    $("buyLabel").textContent = "Buys: —";
    $("sellLabel").textContent = "Sells: —";
  }

  // Market & Liquidity Pulse
  $("mkPrice").textContent = fmtMoney(audit.market.price);
  const chgEl = $("mkChange");
  if (audit.market.change24h !== null) {
    chgEl.textContent = `${audit.market.change24h >= 0 ? "+" : ""}${audit.market.change24h.toFixed(2)}%`;
    chgEl.className = `kpi-val ${audit.market.change24h >= 0 ? "pos" : "neg"}`;
  } else { chgEl.textContent = "—"; chgEl.className = "kpi-val"; }
  $("mkCap").textContent = fmtMoney(audit.market.mcap);
  $("mkVol").textContent = fmtMoney(audit.market.vol24h);
  $("mkDexLiq").textContent = fmtMoney(audit.dex.totalLiquidityUsd);
  if ($("mkLiqRatio")) {
    $("mkLiqRatio").textContent = res.liqMcapRatio !== null ? `${res.liqMcapRatio.toFixed(res.liqMcapRatio < 1 ? 2 : 1)}% of MCap` : "";
  }
  if ($("btnSolscanToken")) {
    const isDemo = audit.mint === "RugDemo9xK2pL4mN8vQ1zW7cR3tY5uH6bF8dS2eA1pX";
    $("btnSolscanToken").classList.toggle("hidden", isDemo);
    if (!isDemo) $("btnSolscanToken").href = `https://solscan.io/token/${encodeURIComponent(audit.mint)}`;
  }
  $("mkPoolAge").textContent = res.age.text;

  const sp = audit.market.sparkline;
  $("sparkRange").textContent = sp.length >= 2 ? `${fmtMoney(Math.min(...sp))} – ${fmtMoney(Math.max(...sp))}` : "—";
  renderSparkline($("sparkSvg"), sp, (audit.market.change24h ?? 0) >= 0);

  // Plain-English Checks
  const safeCount = res.checks.filter((c) => c.level === "safe").length;
  $("checksSummary").textContent = `${safeCount}/${res.checks.length} Safe Signals`;
  $("checksList").innerHTML = res.checks.map((c) => `
    <div class="check-item">
      <div>
        <div class="check-title">${escHtml(c.title)}</div>
        <div class="check-desc">${escHtml(c.desc)}</div>
      </div>
      <span class="pill pill-${escHtml(c.level)}">${escHtml(c.badge)}</span>
    </div>
  `).join("");

  // Top Solana DEX Liquidity Pools
  const maxLiq = Math.max(1, ...audit.dex.pools.map((p) => p.liquidityUsd));
  $("poolsBadge").textContent = `${audit.dex.pools.length} Live Pools`;
  $("poolsList").innerHTML = audit.dex.pools.length
    ? audit.dex.pools.map((p) => {
      const pAge = fmtAge(p.createdAt).text;
      const pct = Math.min(100, (p.liquidityUsd / maxLiq) * 100).toFixed(1);
      return `
        <div class="pool-item">
          <div class="pool-top">
            <strong>${escHtml(p.name)}</strong>
            <span class="pill pill-info">${escHtml(p.dex)}</span>
          </div>
          <div class="pool-stats">
            <span>Liq: <strong>${fmtMoney(p.liquidityUsd)}</strong></span>
            <span>24h Vol: <strong>${fmtMoney(p.vol24hUsd)}</strong></span>
            <span>Age: <strong>${escHtml(pAge)}</strong></span>
            <span>24h: <span class="pos">${p.buys}B</span> / <span class="neg">${p.sells}S</span></span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }).join("")
    : `<p class="muted">No active Solana DEX pools indexed for this mint.</p>`;
}

// ---------- Tab 2: Live Trending Solana Tokens (CoinGecko Onchain) ----------
async function loadTrendingSolana() {
  setStatus("trendingStatus", "Loading live trending Solana pools from CoinGecko Onchain API...");
  try {
    const data = await onchainFetch("/networks/solana/trending_pools?include=base_token&page=1");
    const pools = (data?.data || []).slice(0, 12);
    const tokenMap = {};
    (data?.included || []).forEach((t) => { if (t.type === "token") tokenMap[t.id] = t.attributes; });

    $("trendingGrid").innerHTML = pools.map((p) => {
      const a = p.attributes || {};
      const baseRel = p.relationships?.base_token?.data?.id || "";
      const mint = baseRel.replace(/^solana_/, "");
      const tMeta = tokenMap[baseRel] || {};
      const chg = Number(a.price_change_percentage?.h24 || 0);
      const liq = Number(a.reserve_in_usd || 0);
      const tx = a.transactions?.h24 || {};
      const age = fmtAge(a.pool_created_at);
      const quickFlag = age.days !== null && age.days < 3
        ? `<span class="pill pill-danger">New (${age.text})</span>`
        : liq < 25000
          ? `<span class="pill pill-warn">Low Liq</span>`
          : `<span class="pill pill-safe">${age.text}</span>`;

      const safeSym = escHtml(tMeta.symbol || (a.name || "").split("/")[0].trim());
      const safeName = escHtml(a.name || "Solana Pool");
      const safeMint = escHtml(mint);
      return `
        <div class="trend-card">
          <div class="trend-head">
            <div>
              <div class="trend-name">${safeSym}</div>
              <div class="muted">${safeName}</div>
            </div>
            ${quickFlag}
          </div>
          <div class="trend-stats">
            <div class="trend-stat-box"><span class="kpi-label">Price</span><strong>${fmtMoney(Number(a.base_token_price_usd || 0))}</strong></div>
            <div class="trend-stat-box"><span class="kpi-label">24h Change</span><strong class="${chg >= 0 ? "pos" : "neg"}">${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%</strong></div>
            <div class="trend-stat-box"><span class="kpi-label">DEX Liquidity</span><strong>${fmtMoney(liq)}</strong></div>
            <div class="trend-stat-box"><span class="kpi-label">24h Buys / Sells</span><strong><span class="pos">${Number(tx.buys || 0)}</span> / <span class="neg">${Number(tx.sells || 0)}</span></strong></div>
          </div>
          <button class="btn-primary" data-audit-mint="${safeMint}" style="width:100%;padding:9px 12px;font-size:13px;">Audit Safety →</button>
        </div>
      `;
    }).join("");

    $("trendingGrid").querySelectorAll("button[data-audit-mint]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mint = btn.getAttribute("data-audit-mint");
        switchTab("token");
        $("mintInput").value = mint;
        runTokenScan(mint);
      });
    });

    state.trendingLoaded = true;
    setStatus("trendingStatus", "");
  } catch (err) {
    setStatus("trendingStatus", `Could not load trending Solana pools: ${err.message}`, true);
  }
}

// ---------- Smart Token Query Resolver (Base58 Mint OR Name / Ticker via CoinGecko Onchain Search) ----------
async function resolveTokenQuery(rawInput) {
  const q = (rawInput || "").trim();
  if (!q) throw new Error("Please enter a Solana token mint address or ticker symbol.");
  if (q === "DEMO_RISKY_TOKEN") return { mint: "DEMO_RISKY_TOKEN", resolvedLabel: null };

  // 1. Instant 0ms match on canonical Solana tickers or names
  const cleanTicker = q.toUpperCase().replace(/^\$/, "");
  if (PROTECTED_TICKERS[cleanTicker]) {
    return { mint: PROTECTED_TICKERS[cleanTicker][0], resolvedLabel: cleanTicker };
  }
  for (const [mintAddr, meta] of Object.entries(KNOWN_TOKENS)) {
    if (meta.name.toLowerCase() === q.toLowerCase()) {
      return { mint: mintAddr, resolvedLabel: meta.symbol };
    }
  }

  // 2. Direct Solana Base58 Mint Address (32-44 chars)
  if (isBase58Mint(q)) return { mint: q, resolvedLabel: null };

  // 3. Long-Tail Solana Token Discovery via CoinGecko Onchain Pool Search
  const searchRes = await onchainFetch(`/search/pools?query=${encodeURIComponent(q.replace(/^\$/, ""))}&network=solana`);
  const pools = searchRes?.data || [];
  if (!pools.length) {
    throw new Error(`No Solana DEX token found matching "${q}". Try pasting the exact SPL mint address.`);
  }
  const ranked = pools
    .map((p) => {
      const a = p.attributes || {};
      const baseSym = (a.name || "").split("/")[0].trim().toUpperCase();
      const baseId = p.relationships?.base_token?.data?.id || "";
      const mint = baseId.replace(/^solana_/, "");
      const liq = Number(a.reserve_in_usd || 0);
      const exactSym = baseSym === cleanTicker ? 1 : 0;
      return { mint, baseSym, liq, exactSym };
    })
    .filter((x) => isBase58Mint(x.mint))
    .sort((a, b) => b.exactSym - a.exactSym || b.liq - a.liq);

  if (!ranked.length) {
    throw new Error(`Could not resolve a valid Solana SPL mint for "${q}".`);
  }
  return { mint: ranked[0].mint, resolvedLabel: ranked[0].baseSym || cleanTicker };
}

// ---------- Tab 3: Wallet Health Inspector + Read-Only Phantom/Solflare Connect ----------
async function connectSolanaWallet() {
  const provider = window.phantom?.solana || window.solana || window.solflare;
  if (!provider) {
    switchTab("wallet");
    setStatus("walletStatus", "No Phantom or Solflare browser extension detected — paste any public Solana address below to inspect read-only!", false);
    return;
  }
  try {
    const resp = await provider.connect();
    const pubkey = (resp?.publicKey || provider.publicKey)?.toString();
    if (!pubkey) return;
    state.connectedWallet = pubkey;
    const btn = $("btnConnectWallet");
    btn.textContent = `Connected: ${shortAddr(pubkey)}`;
    btn.classList.add("connected");
    switchTab("wallet");
    $("walletInput").value = pubkey;
    inspectWallet(pubkey);
  } catch (err) {
    setStatus("walletStatus", `Wallet connection cancelled: ${err.message}`, true);
  }
}

function renderWalletData(w) {
  state.lastWallet = w;
  if ($("btnSolscanWallet")) {
    $("btnSolscanWallet").href = `https://solscan.io/account/${encodeURIComponent(w.addr)}`;
  }
  const solUsdVal = state.solPrices.usd ? w.sol * state.solPrices.usd : null;
  const totalPortfolioUsd = (solUsdVal || 0) + w.trackedSplUsd;

  $("wlSol").textContent = `${w.sol.toFixed(4)} SOL`;
  $("wlUsd").textContent = solUsdVal !== null ? fmtMoney(solUsdVal) : "—";
  if ($("wlTotalUsd")) {
    $("wlTotalUsd").textContent = (solUsdVal !== null || w.trackedSplUsd > 0) ? fmtMoney(totalPortfolioUsd) : "—";
  }
  $("wlCount").textContent = `${w.tokens.length} active (${w.rawAcctCount} total)`;

  const unverifiedCount = w.tokens.filter((t) => !t.verified).length;
  const badge = $("wlBadge");
  if (unverifiedCount === 0) {
    badge.textContent = "CLEAN WALLET"; badge.className = "pill pill-safe";
    $("wlSummary").textContent = `Wallet holds ${w.sol.toFixed(4)} SOL and ${w.tokens.length} CoinGecko-verified SPL token(s). No unknown dust tokens detected.`;
  } else {
    badge.textContent = `${unverifiedCount} UNVERIFIED SPL`; badge.className = "pill pill-warn";
    $("wlSummary").textContent = `Valued top holdings via CoinGecko Onchain API and flagged ${unverifiedCount} unverified/dust SPL token(s) out of ${w.tokens.length} active balances. Click any row to run a full Mint/Freeze & Token-2022 safety audit.`;
  }

  $("wlTokens").innerHTML = w.tokens.length ? `
    <table>
      <thead><tr><th>Token</th><th>Mint Address</th><th>Balance</th><th>Est. Value</th><th>Status / Action</th></tr></thead>
      <tbody>
        ${w.tokens.slice(0, 25).map((t) => {
          const label = t.symbol ? `${t.symbol}${t.name && t.name !== t.symbol ? ` (${t.name})` : ""}` : "Unknown SPL";
          const pillCls = t.verified ? "pill-safe" : t.dexListed ? "pill-info" : "pill-warn";
          const pillTxt = t.verified ? "Verified (Audit →)" : t.dexListed ? "DEX Only (Audit →)" : "Unverified (Audit →)";
          return `
            <tr class="clickable" data-inspect-mint="${escHtml(t.mint)}">
              <td><strong>${escHtml(label)}</strong>${t.isT22 ? ` <span class="pill pill-warn" style="font-size:10px;padding:1px 6px;">T22</span>` : ""}</td>
              <td class="mono">${escHtml(shortAddr(t.mint))}</td>
              <td class="mono">${t.amt.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
              <td class="mono"><strong>${t.usdVal !== null ? fmtMoney(t.usdVal) : "—"}</strong></td>
              <td><span class="pill ${pillCls}">${pillTxt}</span></td>
            </tr>
          `;
        }).join("")}
      </tbody>
    </table>
  ` : `<p class="muted">No active SPL token balances found in this wallet.</p>`;

  $("wlTokens").querySelectorAll("tr[data-inspect-mint]").forEach((row) => {
    row.addEventListener("click", () => {
      const mint = row.getAttribute("data-inspect-mint");
      switchTab("token");
      $("mintInput").value = mint;
      runTokenScan(mint);
    });
  });
}

async function inspectWallet(addr) {
  const cleanAddr = (addr || "").trim();
  if (!isBase58Mint(cleanAddr)) {
    return setStatus("walletStatus", "Please paste a valid Solana wallet public key (32–44 base58 characters).", true);
  }
  setStatus("walletStatus", `Fetching live SOL balance, SPL/Token-2022 holdings & CoinGecko prices for ${shortAddr(cleanAddr)}...`);
  $("walletResult").classList.add("hidden");
  try {
    const [balRes, tokRes, t22Res] = await Promise.all([
      solanaRpc("getBalance", [cleanAddr]),
      solanaRpc("getTokenAccountsByOwner", [
        cleanAddr,
        { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
        { encoding: "jsonParsed" },
      ]).catch(() => ({ value: [] })),
      solanaRpc("getTokenAccountsByOwner", [
        cleanAddr,
        { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" },
        { encoding: "jsonParsed" },
      ]).catch(() => ({ value: [] })),
    ]);

    const sol = (balRes.value || 0) / 1e9;
    const splList = (tokRes.value || []).map((a) => ({ a, isT22: false }));
    const t22List = (t22Res.value || []).map((a) => ({ a, isT22: true }));
    const rawAcctCount = splList.length + t22List.length;

    // Aggregate balances per mint (handles multiple token accounts for the same mint!)
    const byMint = new Map();
    for (const { a, isT22 } of [...splList, ...t22List]) {
      const inf = a.account?.data?.parsed?.info;
      const amt = Number(inf?.tokenAmount?.uiAmount || 0);
      const mint = inf?.mint || "";
      if (!mint || amt <= 0) continue;
      const prev = byMint.get(mint);
      if (prev) prev.amt += amt;
      else byMint.set(mint, { mint, amt, isT22, known: KNOWN_TOKENS[mint] || null });
    }

    const prelim = [...byMint.values()].sort((a, b) => (b.known ? 1 : 0) - (a.known ? 1 : 0) || b.amt - a.amt);

    // Batch-enrich top 25 holdings in 1 CoinGecko Onchain Multi-Token API call!
    const topMints = prelim.slice(0, 25).map((t) => t.mint);
    const ocByMint = {};
    if (topMints.length > 0) {
      const multi = await onchainFetch(`/networks/solana/tokens/multi/${topMints.join(",")}`).catch(() => null);
      for (const item of multi?.data || []) {
        const at = item.attributes || {};
        if (at.address) {
          ocByMint[at.address] = {
            symbol: (at.symbol || "").toUpperCase(),
            name: at.name || "",
            priceUsd: at.price_usd ? Number(at.price_usd) : null,
            cgId: at.coingecko_coin_id || null,
            liqUsd: Number(at.total_reserve_in_usd || 0),
          };
        }
      }
    }

    let trackedSplUsd = 0;
    const enriched = prelim.map((t) => {
      const oc = ocByMint[t.mint];
      const symbol = t.known?.symbol || oc?.symbol || "";
      const name = t.known?.name || oc?.name || "";
      const verified = Boolean(t.known || oc?.cgId);
      const dexListed = Boolean(oc && oc.liqUsd > 100);
      // Avoid spam-token fake-FDV inflation: only count USD value when verified or pool has >= $5k real DEX liquidity
      const reliablePrice = oc?.priceUsd && (verified || oc.liqUsd >= 5000) ? oc.priceUsd : null;
      const usdVal = reliablePrice !== null ? t.amt * reliablePrice : null;
      if (usdVal !== null) trackedSplUsd += usdVal;
      return { ...t, symbol, name, verified, dexListed, usdVal };
    }).sort((a, b) => (b.usdVal || -1) - (a.usdVal || -1) || (b.verified ? 1 : 0) - (a.verified ? 1 : 0) || b.amt - a.amt);

    renderWalletData({ addr: cleanAddr, sol, rawAcctCount, tokens: enriched, trackedSplUsd });
    setStatus("walletStatus", "");
    $("walletResult").classList.remove("hidden");
  } catch (err) {
    setStatus("walletStatus", `Wallet scan error: ${err.message}`, true);
  }
}

// ---------- Tab 4: Pre-Swap Risk Compare ----------
function renderCompareCards(pair) {
  state.lastCompare = pair;
  const { aA, aB } = pair;
  const sA = scoreTokenAudit(aA), sB = scoreTokenAudit(aB);
  const renderCard = (a, s, tag) => {
    const isT22 = a.onChain.program === "spl-token-2022";
    const taxBps = a.onChain.t22?.transferFeeBps || 0;
    const taxTxt = isT22 ? `${(taxBps / 100).toFixed(2)}% (T22)` : "0% (SPL)";
    return `
      <div class="card">
        <div class="card-head">
          <h3>${escHtml(tag)}: ${escHtml(a.name)} (${escHtml(a.symbol)})</h3>
          <span class="pill" style="background:${s.color}22;color:${s.color}">${s.score}/100 &bull; ${escHtml(s.label)}</span>
        </div>
        <div class="kpi-grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">
          <div class="kpi"><span class="kpi-label">Price</span><strong class="kpi-val">${fmtMoney(a.market.price)}</strong></div>
          <div class="kpi"><span class="kpi-label">DEX Liquidity</span><strong class="kpi-val">${fmtMoney(a.dex.totalLiquidityUsd)}</strong></div>
          <div class="kpi"><span class="kpi-label">Mint Authority</span><strong class="kpi-val ${a.onChain.mintAuthority ? "neg" : "pos"}">${a.onChain.mintAuthority ? "ACTIVE" : "Renounced"}</strong></div>
          <div class="kpi"><span class="kpi-label">Freeze Authority</span><strong class="kpi-val ${a.onChain.freezeAuthority ? "neg" : "pos"}">${a.onChain.freezeAuthority ? "ACTIVE" : "Disabled"}</strong></div>
          <div class="kpi"><span class="kpi-label">Transfer Tax</span><strong class="kpi-val ${taxBps > 0 ? "neg" : "pos"}">${escHtml(taxTxt)}</strong></div>
          <div class="kpi"><span class="kpi-label">Pool Age &bull; 24h B/S</span><strong class="kpi-val">${escHtml(s.age.text)} &bull; ${a.dex.buys24h}/${a.dex.sells24h}</strong></div>
        </div>
        <p class="verdict-box">${escHtml(s.bannerTitle)}</p>
      </div>
    `;
  };
  $("compareResult").innerHTML = renderCard(aA, sA, "Token A") + renderCard(aB, sB, "Token B");
}

async function runCompare() {
  const rawA = $("cmpA").value, rawB = $("cmpB").value;
  setStatus("compareStatus", "Resolving tokens & running side-by-side Solana RPC + CoinGecko Onchain comparison...");
  $("compareResult").classList.add("hidden");
  try {
    const [rA, rB] = await Promise.all([resolveTokenQuery(rawA), resolveTokenQuery(rawB)]);
    const [aA, aB] = await Promise.all([fetchTokenAudit(rA.mint), fetchTokenAudit(rB.mint)]);
    renderCompareCards({ aA, aB });
    setStatus("compareStatus", "");
    $("compareResult").classList.remove("hidden");
  } catch (err) {
    setStatus("compareStatus", `Comparison failed: ${err.message}`, true);
  }
}

// ---------- UI Wiring ----------
function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  if (name === "trending" && !state.trendingLoaded) loadTrendingSolana();
}

async function runTokenScan(mintOrQuery) {
  const clean = (mintOrQuery || "").trim();
  if (!clean) return setStatus("tokenStatus", "Please paste a Solana token address or type a token name / ticker.", true);
  $("btnScanToken").disabled = true;
  setStatus("tokenStatus", `Checking "${shortAddr(clean)}" on Solana RPC + CoinGecko Onchain API...`);
  try {
    const { mint, resolvedLabel } = await resolveTokenQuery(clean);
    if (mint !== clean && mint !== "DEMO_RISKY_TOKEN") {
      $("mintInput").value = mint;
      setStatus("tokenStatus", `Resolved "${clean}" → ${resolvedLabel ? `${resolvedLabel} ` : ""}(${shortAddr(mint)}). Auditing safety...`);
    }
    const audit = await fetchTokenAudit(mint);
    renderTokenAudit(audit);
    setStatus("tokenStatus", "");
  } catch (err) {
    setStatus("tokenStatus", `Scan failed: ${err.message}`, true);
  } finally {
    $("btnScanToken").disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("fiatSelect").value = state.fiat;
  loadSolTicker();

  $("fiatSelect").addEventListener("change", (e) => {
    state.fiat = e.target.value;
    localStorage.setItem("sollens_fiat", state.fiat);
    renderSolTicker();
    if (state.lastAudit) renderTokenAudit(state.lastAudit);
    if (state.lastWallet) renderWalletData(state.lastWallet);
    if (state.lastCompare) renderCompareCards(state.lastCompare);
    if (state.trendingLoaded) loadTrendingSolana();
  });

  $("btnConnectWallet").addEventListener("click", connectSolanaWallet);
  $("btnRefreshTrending").addEventListener("click", loadTrendingSolana);

  document.querySelectorAll(".tab").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.dataset.tab))
  );

  $("btnScanToken").addEventListener("click", () => runTokenScan($("mintInput").value));
  $("mintInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runTokenScan($("mintInput").value); });

  document.querySelectorAll(".chip[data-mint]").forEach((btn) =>
    btn.addEventListener("click", () => { $("mintInput").value = btn.dataset.mint; runTokenScan(btn.dataset.mint); })
  );

  $("btnScanWallet").addEventListener("click", () => { const a = $("walletInput").value.trim(); if (a) inspectWallet(a); });
  $("walletInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { const a = $("walletInput").value.trim(); if (a) inspectWallet(a); } });
  document.querySelectorAll(".chip[data-addr]").forEach((btn) =>
    btn.addEventListener("click", () => { $("walletInput").value = btn.dataset.addr; inspectWallet(btn.dataset.addr); })
  );

  $("btnCompare").addEventListener("click", runCompare);
  $("cmpA").addEventListener("keydown", (e) => { if (e.key === "Enter") runCompare(); });
  $("cmpB").addEventListener("keydown", (e) => { if (e.key === "Enter") runCompare(); });
  document.querySelectorAll(".chip[data-cmp-a]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("cmpA").value = btn.getAttribute("data-cmp-a");
      $("cmpB").value = btn.getAttribute("data-cmp-b");
      runCompare();
    })
  );

  // 1-Click "Compare vs USDC" from current Token Safety Audit
  if ($("btnCompareCurrent")) {
    $("btnCompareCurrent").addEventListener("click", () => {
      const target = state.lastAudit?.mint === "RugDemo9xK2pL4mN8vQ1zW7cR3tY5uH6bF8dS2eA1pX"
        ? "DEMO_RISKY_TOKEN"
        : (state.lastAudit?.mint || $("mintInput").value.trim());
      if (!target) return;
      switchTab("compare");
      $("cmpA").value = "USDC";
      $("cmpB").value = target;
      runCompare();
    });
  }

  // 1-Click Shareable Audit Link (?mint=...)
  $("btnShareLink").addEventListener("click", async () => {
    const mint = state.lastAudit?.mint === "RugDemo9xK2pL4mN8vQ1zW7cR3tY5uH6bF8dS2eA1pX"
      ? "DEMO_RISKY_TOKEN"
      : (state.lastAudit?.mint || $("mintInput").value.trim());
    if (!mint) return;
    const baseUrl = location.origin.startsWith("http") ? `${location.origin}${location.pathname}` : "https://sollens-scanner.vercel.app/";
    const shareUrl = `${baseUrl}?mint=${encodeURIComponent(mint)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      $("btnShareLink").textContent = "Link Copied! ✓";
      setTimeout(() => { $("btnShareLink").textContent = "Share Audit Link"; }, 2200);
    } catch {
      window.prompt("Copy shareable SolLens audit link:", shareUrl);
    }
  });

  // 1-Click Shareable Wallet Link (?wallet=...)
  if ($("btnShareWallet")) {
    $("btnShareWallet").addEventListener("click", async () => {
      const addr = state.lastWallet?.addr || $("walletInput").value.trim();
      if (!addr) return;
      const baseUrl = location.origin.startsWith("http") ? `${location.origin}${location.pathname}` : "https://sollens-scanner.vercel.app/";
      const shareUrl = `${baseUrl}?wallet=${encodeURIComponent(addr)}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        $("btnShareWallet").textContent = "Link Copied! ✓";
        setTimeout(() => { $("btnShareWallet").textContent = "Share Wallet Link"; }, 2200);
      } catch {
        window.prompt("Copy shareable SolLens wallet link:", shareUrl);
      }
    });
  }

  // API Settings Modal
  $("btnApiSettings").addEventListener("click", () => {
    $("cgApiKey").value = state.cgKey; $("cgPlan").value = state.cgPlan; $("rpcEndpoint").value = state.rpcUrl;
    $("apiModal").classList.remove("hidden");
  });
  $("btnCloseModal").addEventListener("click", () => $("apiModal").classList.add("hidden"));
  $("btnSaveKey").addEventListener("click", () => {
    state.cgKey = $("cgApiKey").value.trim(); state.cgPlan = $("cgPlan").value;
    state.rpcUrl = $("rpcEndpoint").value.trim() || DEFAULT_RPCS[0];
    localStorage.setItem("sollens_cg_key", state.cgKey);
    localStorage.setItem("sollens_cg_plan", state.cgPlan);
    localStorage.setItem("sollens_rpc", state.rpcUrl);
    $("apiModal").classList.add("hidden");
    memCache.clear();
    loadSolTicker();
    if (state.lastAudit) runTokenScan(state.lastAudit.mint);
  });
  $("btnClearKey").addEventListener("click", () => {
    state.cgKey = ""; state.cgPlan = "demo"; state.rpcUrl = DEFAULT_RPCS[0];
    localStorage.removeItem("sollens_cg_key"); localStorage.removeItem("sollens_cg_plan"); localStorage.removeItem("sollens_rpc");
    $("cgApiKey").value = ""; $("cgPlan").value = "demo"; $("rpcEndpoint").value = DEFAULT_RPCS[0];
    $("apiModal").classList.add("hidden");
  });

  // Deep-link support (?mint=... or ?wallet=...) or default JUP auto-scan
  const urlParams = new URLSearchParams(location.search);
  const qMint = urlParams.get("mint");
  const qWallet = urlParams.get("wallet");
  if (qWallet) {
    switchTab("wallet");
    $("walletInput").value = qWallet;
    inspectWallet(qWallet);
  } else {
    const startMint = qMint || "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    $("mintInput").value = startMint;
    runTokenScan(startMint);
  }

  // Optional Auto-Demos (?demo=2 CoinGecko 105s, ?demo=3 Race Update #2 60s, ?demo=4 Race Update #3 62s)
  if (urlParams.get("demo") === "2") {
    initHackathonDemo();
  } else if (urlParams.get("demo") === "3") {
    initRaceUpdate2Demo();
  } else if (urlParams.get("demo") === "4") {
    initRaceUpdate3Demo();
  }
});

function initHackathonDemo() {
  // Staggered pre-warm (avoids free-tier 429 burst while keeping every click instant!)
  setTimeout(() => onchainFetch("/networks/solana/trending_pools?include=base_token&page=1").catch(() => {}), 1500);
  setTimeout(() => fetchTokenAudit("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v").catch(() => {}), 4500);

  const subs = [
    [500,   7500,  "Meet SolLens — a plain-English Solana pre-swap safety scanner powered by CoinGecko API and Solana Mainnet RPC."],
    [7800,  14800, "For newcomers to Solana, checking Mint Authority, Freeze Authority, and pool liquidity on raw explorers is confusing."],
    [15200, 24500, "SolLens translates live on-chain data into one clear answer: Safe to Swap? Here Jupiter scores 100 Low Risk with 3 live Solana DEX pools."],
    [24800, 33800, "CoinGecko powers live prices, 7-day charts, 24-hour buy versus sell pressure, and instant multi-currency FX like Indonesian Rupiah or USD."],
    [34200, 43500, "Now look what happens on a high-risk rug-pull profile: SolLens flags active Mint and Freeze authority, thin liquidity, and heavy sell pressure."],
    [43800, 51800, "Zero crypto jargon — beginners immediately see a red Do Not Swap warning before they risk a single dollar."],
    [52200, 61500, "Next is Trending on Solana, powered live by CoinGecko Onchain API — streaming the top 12 trending Solana DEX pools in real time."],
    [61800, 71500, "With one click on Audit Safety, SolLens runs a live Mint, Freeze, pool-age, and liquidity audit on any trending memecoin or DeFi token."],
    [72000, 80500, "In Wallet Health, users can connect Phantom or Solflare read-only — zero signing — or inspect any public Solana address."],
    [80800, 88000, "SolLens values live SOL holdings via CoinGecko and flags unverified SPL tokens so you can audit every holding in one click."],
    [88500, 97500, "Finally, Pre-Swap Compare puts two tokens side by side — cleanly separating regulated USDC at 88 Low Risk from a 0 Critical Risk rug token."],
    [97800, 105000, "Try SolLens live today at sollens-scanner.vercel.app — powered by CoinGecko API and Solana. Thanks for watching!"],
  ];

  const overlay = document.createElement("div");
  overlay.className = "demo-overlay";
  overlay.innerHTML = `
    <div class="demo-box">
      <h2>SolLens v2 — Auto-Demo CoinGecko Hackathon (105 Detik)</h2>
      <p>
        1. Tekan <strong>F11</strong> agar Chrome Fullscreen.<br/>
        2. Klik <strong>REC</strong> di Filmora (Webcam &amp; Mic OFF).<br/>
        3. Tekan <strong>SPASI</strong> — lepas tangan 105 detik! Semua fitur v2 (JUP, Multi-Fiat IDR/USD, Rug-Pull, Trending Solana 1-Klik Audit, Wallet Health, Pre-Swap Compare) &amp; subtitle Inggris jalan otomatis presisi!
      </p>
      <label class="demo-opts">
        <input type="checkbox" id="chkDemoSubs2" checked />
        <span>Tampilkan subtitle Inggris otomatis di layar (sinkron pas 105 detik)</span>
      </label>
      <button class="btn-primary btn-lg" id="btnStartDemo2" style="width:100%;">Mulai Demo Hackathon 105 Detik (SPASI)</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const subBar = document.createElement("div");
  subBar.className = "demo-sub-bar";
  subBar.innerHTML = `<span class="demo-sub-pill" id="demoSubText2"></span>`;
  document.body.appendChild(subBar);

  let started = false;
  const clearHi = () => document.querySelectorAll(".demo-highlight").forEach((el) => el.classList.remove("demo-highlight"));
  const hi = (sel) => { clearHi(); const el = document.querySelector(sel); if (el) el.classList.add("demo-highlight"); };

  function runChoreography() {
    if (started) return;
    started = true;
    const showSubs = document.getElementById("chkDemoSubs2").checked;
    overlay.remove();
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (showSubs) {
      subs.forEach(([sMs, eMs, text]) => {
        setTimeout(() => { document.getElementById("demoSubText2").textContent = text; subBar.classList.add("visible"); }, sMs);
        setTimeout(() => { subBar.classList.remove("visible"); }, eMs);
      });
    }

    // 0:00 - 0:24: JUP Safe to Swap banner + Gauge + DEX Pools
    setTimeout(() => hi("#consumerBanner"), 1500);
    setTimeout(() => hi(".market-card"), 15500);
    setTimeout(() => { hi(".holders-card"); window.scrollTo({ top: 320, behavior: "smooth" }); }, 19500);

    // 0:24.8 - 0:33.8: Multi-Currency Live FX (USD -> IDR -> USD) + Buy/Sell Pressure!
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("fiatSelect").value = "idr";
      $("fiatSelect").dispatchEvent(new Event("change"));
      hi("#fiatSelect");
    }, 25500);
    setTimeout(() => hi(".pressure-box"), 29000);
    setTimeout(() => {
      $("fiatSelect").value = "usd";
      $("fiatSelect").dispatchEvent(new Event("change"));
    }, 32800);

    // 0:34.2 - 0:51.8: Simulate Rug-Pull Token (dramatic red banner + red flags!)
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "DEMO_RISKY_TOKEN";
      runTokenScan("DEMO_RISKY_TOKEN");
    }, 34200);
    setTimeout(() => hi("#consumerBanner"), 35500);
    setTimeout(() => { hi(".checks-card"); window.scrollTo({ top: 300, behavior: "smooth" }); }, 43800);

    // 0:52.2 - 1:11.5: Trending on Solana tab -> 1-Click Audit Safety on #1 trending token!
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("trending");
    }, 52200);
    setTimeout(() => {
      const firstBtn = document.querySelector("#trendingGrid button[data-audit-mint]");
      if (firstBtn) firstBtn.click();
    }, 61800);
    setTimeout(() => { window.scrollTo({ top: 260, behavior: "smooth" }); }, 67000);

    // 1:12.0 - 1:28.0: Wallet Health Inspector + Phantom/Solflare Connect highlight
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("wallet");
      hi("#btnConnectWallet");
      $("walletInput").value = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";
      inspectWallet("86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY");
    }, 72000);
    setTimeout(() => { clearHi(); window.scrollTo({ top: 280, behavior: "smooth" }); }, 81000);

    // 1:28.5 - 1:37.5: Pre-Swap Compare (USDC 88 vs Rug Token 0)
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("compare");
      $("cmpA").value = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
      $("cmpB").value = "DEMO_RISKY_TOKEN";
      runCompare();
    }, 88500);
    setTimeout(() => hi("#compareResult"), 92000);

    // 1:37.8 - 1:45.0: Closing shot on clean JUP dashboard
    setTimeout(() => {
      clearHi();
      switchTab("token");
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
      runTokenScan("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
    }, 97800);

    // 1:45.3: Done cue
    setTimeout(() => {
      clearHi();
      subBar.classList.remove("visible");
      const toast = document.createElement("div");
      toast.className = "demo-done-toast";
      toast.textContent = "DEMO HACKATHON SELESAI (105d) — Tekan F9 untuk Stop Filmora!";
      document.body.appendChild(toast);
    }, 105300);
  }

  document.getElementById("btnStartDemo2").addEventListener("click", runChoreography);
  document.addEventListener("keydown", (e) => {
    if (!started && e.code === "Space") { e.preventDefault(); runChoreography(); }
  });
}

function initRaceUpdate2Demo() {
  // Staggered pre-warm for instant clicks during 60s Race Update #2 recording
  setTimeout(() => fetchTokenAudit("2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo").catch(() => {}), 1500);
  setTimeout(() => onchainFetch("/networks/solana/trending_pools?include=base_token&page=1").catch(() => {}), 3800);

  const subs = [
    [500,   9000,  "Hey builders! Race Update #2 for SolLens — since Update #1, I deployed live on Vercel and shipped our Token-2022 milestone!"],
    [9300,  20800, "SolLens now inspects live Solana Token-2022 extensions — here PayPal USD shows 0% Transfer Fee, regulated Permanent Delegate, and 3 live Orca pools."],
    [21100, 32000, "On a malicious Token-2022 mint, SolLens flags a hidden 10% Transfer Tax and active Permanent Delegate before a beginner ever swaps."],
    [32300, 44000, "Real bug I hit in production: CoinGecko Pro threw HTTP 400 because a default browser header overrode our Vercel Pro env config — fixed cleanly!"],
    [44300, 52800, "Builder lesson: never let default client headers override server env secrets. I also added 1-click Share Audit Links for any Solana mint."],
    [53100, 60000, "Next up: joining the Dec 21 Solscan API workshop to add wallet trade history. Try it live at sollens-scanner.vercel.app! @SuperteamVN @solana"],
  ];

  const overlay = document.createElement("div");
  overlay.className = "demo-overlay";
  overlay.innerHTML = `
    <div class="demo-box">
      <h2>SolLens v2.5 — Race Update #2 Auto-Demo (60 Detik)</h2>
      <p>
        1. Tekan <strong>F11</strong> agar Chrome Fullscreen.<br/>
        2. Klik <strong>REC</strong> di Filmora (Webcam &amp; Mic OFF).<br/>
        3. Tekan <strong>SPASI</strong> — lepas tangan 60 detik! Otomatis demo <strong>PYUSD Token-2022 → Rug Tax 10% → Trending Solana → Share Audit Link</strong> + subtitle Inggris sinkron!
      </p>
      <label class="demo-opts">
        <input type="checkbox" id="chkDemoSubs3" checked />
        <span>Tampilkan subtitle Inggris otomatis di layar (sinkron pas 60 detik)</span>
      </label>
      <button class="btn-primary btn-lg" id="btnStartDemo3" style="width:100%;">Mulai Race Update #2 — 60 Detik (SPASI)</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const subBar = document.createElement("div");
  subBar.className = "demo-sub-bar";
  subBar.innerHTML = `<span class="demo-sub-pill" id="demoSubText3"></span>`;
  document.body.appendChild(subBar);

  let started = false;
  const clearHi = () => document.querySelectorAll(".demo-highlight").forEach((el) => el.classList.remove("demo-highlight"));
  const hi = (sel) => { clearHi(); const el = document.querySelector(sel); if (el) el.classList.add("demo-highlight"); };

  function runChoreography() {
    if (started) return;
    started = true;
    const showSubs = document.getElementById("chkDemoSubs3").checked;
    overlay.remove();
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (showSubs) {
      subs.forEach(([sMs, eMs, text]) => {
        setTimeout(() => { document.getElementById("demoSubText3").textContent = text; subBar.classList.add("visible"); }, sMs);
        setTimeout(() => { subBar.classList.remove("visible"); }, eMs);
      });
    }

    // 0:00 - 0:09: Intro on JUP live dashboard + highlight badge
    setTimeout(() => hi("#cgTierBadge"), 1200);
    setTimeout(() => hi("#consumerBanner"), 5000);

    // 0:09.3 - 0:20.8: PYUSD Token-2022 live scan!
    setTimeout(() => {
      clearHi();
      $("mintInput").value = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";
      runTokenScan("2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo");
    }, 9300);
    setTimeout(() => { hi("#tkProgram"); }, 11800);
    setTimeout(() => { hi(".checks-card"); window.scrollTo({ top: 300, behavior: "smooth" }); }, 14500);

    // 0:21.1 - 0:32.0: Simulate Rug-Pull Token (Token-2022 10% Transfer Tax + Permanent Delegate!)
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "DEMO_RISKY_TOKEN";
      runTokenScan("DEMO_RISKY_TOKEN");
    }, 21100);
    setTimeout(() => { hi(".checks-card"); window.scrollTo({ top: 320, behavior: "smooth" }); }, 24000);

    // 0:32.3 - 0:44.0: Trending on Solana (live CoinGecko Onchain pools while explaining Pro HTTP 400 bug fix!)
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("trending");
    }, 32300);
    setTimeout(() => { window.scrollTo({ top: 220, behavior: "smooth" }); }, 38000);

    // 0:44.3 - 0:52.8: Back to JUP + highlight Share Audit Link button!
    setTimeout(() => {
      clearHi();
      switchTab("token");
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
      runTokenScan("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
    }, 44300);
    setTimeout(() => { hi("#btnShareLink"); }, 47500);

    // 0:53.1 - 1:00.0: Clean closing shot
    setTimeout(() => { clearHi(); hi("#consumerBanner"); }, 53500);

    // 1:00.3: Done toast
    setTimeout(() => {
      clearHi();
      subBar.classList.remove("visible");
      const toast = document.createElement("div");
      toast.className = "demo-done-toast";
      toast.textContent = "RACE UPDATE #2 SELESAI (60d) — Tekan F9 untuk Stop Filmora!";
      document.body.appendChild(toast);
    }, 60300);
  }

  document.getElementById("btnStartDemo3").addEventListener("click", runChoreography);
  document.addEventListener("keydown", (e) => {
    if (!started && e.code === "Space") { e.preventDefault(); runChoreography(); }
  });
}

function initRaceUpdate3Demo() {
  // Staggered pre-warm for instant clicks during 62s Race Update #3 recording
  setTimeout(() => fetchTokenAudit("orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE").catch(() => {}), 1200);
  setTimeout(() => onchainFetch("/search/pools?query=ORCA&network=solana").catch(() => {}), 2600);

  const subs = [
    [500,   9800,  "Hey builders! Race Update #3 for SolLens — after joining the Dec 21 Solscan API workshop, I shipped SolLens v2.7 live on Vercel!"],
    [10100, 21200, "First, long-tail ticker search: type ORCA instead of a raw mint, and SolLens checks clean metadata, Liquidity-to-Market-Cap ratio, and links straight to Solscan."],
    [21500, 32200, "Inspired by Solscan's Token Risk Signal demo, SolLens now catches hidden Unicode and fake checkmark spoofing alongside 10% Token-2022 transfer tax and active authorities."],
    [32500, 43200, "In Wallet Health, SolLens now batch-values top 25 SPL and Token-2022 holdings via CoinGecko Onchain, showing combined SOL plus SPL portfolio value with 1-click sharing."],
    [43500, 53800, "Real bug I fixed: Solana's mainnet RPC rejected Origin headers while PublicNode required them — solved with per-upstream 3-node failover plus custom Pre-Swap Compare!"],
    [54100, 61500, "Next up: Dec 30 Demo Day prep workshop! Try SolLens v2.7 live at sollens-scanner.vercel.app. @SuperteamVN @solscanofficial @solana"],
  ];

  const overlay = document.createElement("div");
  overlay.className = "demo-overlay";
  overlay.innerHTML = `
    <div class="demo-box">
      <h2>SolLens v2.7 — Race Update #3 Auto-Demo (62 Detik)</h2>
      <p>
        1. Tekan <strong>F11</strong> agar Chrome Fullscreen.<br/>
        2. Klik <strong>REC</strong> di Filmora (Webcam &amp; Mic OFF).<br/>
        3. Tekan <strong>SPASI</strong> — lepas tangan 62 detik! Otomatis demo <strong>Ticker Search ORCA + Liq/MCap + Solscan ↗ → Unicode Spoof Check → Wallet Health Portfolio → Custom Compare JUP vs ORCA</strong> + subtitle Inggris sinkron!
      </p>
      <label class="demo-opts">
        <input type="checkbox" id="chkDemoSubs4" checked />
        <span>Tampilkan subtitle Inggris otomatis di layar (sinkron pas 62 detik)</span>
      </label>
      <button class="btn-primary btn-lg" id="btnStartDemo4" style="width:100%;">Mulai Race Update #3 — 62 Detik (SPASI)</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const subBar = document.createElement("div");
  subBar.className = "demo-sub-bar";
  subBar.innerHTML = `<span class="demo-sub-pill" id="demoSubText4"></span>`;
  document.body.appendChild(subBar);

  let started = false;
  const clearHi = () => document.querySelectorAll(".demo-highlight").forEach((el) => el.classList.remove("demo-highlight"));
  const hi = (sel) => { clearHi(); const el = document.querySelector(sel); if (el) el.classList.add("demo-highlight"); };

  function runChoreography() {
    if (started) return;
    started = true;
    const showSubs = document.getElementById("chkDemoSubs4").checked;
    overlay.remove();
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (showSubs) {
      subs.forEach(([sMs, eMs, text]) => {
        setTimeout(() => { document.getElementById("demoSubText4").textContent = text; subBar.classList.add("visible"); }, sMs);
        setTimeout(() => { subBar.classList.remove("visible"); }, eMs);
      });
    }

    // 0:00 - 0:09.8: Intro on live SolLens v2.7 JUP dashboard
    setTimeout(() => hi("#cgTierBadge"), 1200);
    setTimeout(() => hi("#consumerBanner"), 5200);

    // 0:10.1 - 0:21.2: Type "ORCA" ticker search -> live audit + Liq/MCap ratio + Solscan ↗ button!
    setTimeout(() => {
      clearHi();
      $("mintInput").value = "ORCA";
      hi("#mintInput");
      runTokenScan("ORCA");
    }, 10100);
    setTimeout(() => { hi("#btnSolscanToken"); }, 14500);
    setTimeout(() => { hi(".market-card"); window.scrollTo({ top: 180, behavior: "smooth" }); }, 17500);

    // 0:21.5 - 0:32.2: Rug Simulation -> shows Unicode/Checkmark SPOOF CHARS (-22) + 10% Token-2022 Tax!
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "DEMO_RISKY_TOKEN";
      runTokenScan("DEMO_RISKY_TOKEN");
    }, 21500);
    setTimeout(() => { hi(".checks-card"); window.scrollTo({ top: 310, behavior: "smooth" }); }, 24500);

    // 0:32.5 - 0:43.2: Wallet Health multi-token SOL+SPL valuation + Share Wallet Link + Solscan ↗
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("wallet");
      $("walletInput").value = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";
      inspectWallet("86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY");
    }, 32500);
    setTimeout(() => { hi("#btnShareWallet"); window.scrollTo({ top: 220, behavior: "smooth" }); }, 38000);

    // 0:43.5 - 0:53.8: Custom Pre-Swap Compare (JUP vs ORCA) while explaining RPC Origin failover bug fix!
    setTimeout(() => {
      clearHi();
      window.scrollTo({ top: 0, behavior: "smooth" });
      switchTab("compare");
      $("cmpA").value = "JUP";
      $("cmpB").value = "ORCA";
      runCompare();
    }, 43500);
    setTimeout(() => { hi("#compareResult"); }, 47500);

    // 0:54.1 - 1:01.5: Clean closing shot on live JUP dashboard
    setTimeout(() => {
      clearHi();
      switchTab("token");
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("mintInput").value = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
      runTokenScan("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
    }, 54100);
    setTimeout(() => hi("#consumerBanner"), 56800);

    // 1:01.8: Done toast
    setTimeout(() => {
      clearHi();
      subBar.classList.remove("visible");
      const toast = document.createElement("div");
      toast.className = "demo-done-toast";
      toast.textContent = "RACE UPDATE #3 SELESAI (62d) — Tekan F9 untuk Stop Filmora!";
      document.body.appendChild(toast);
    }, 61800);
  }

  document.getElementById("btnStartDemo4").addEventListener("click", runChoreography);
  document.addEventListener("keydown", (e) => {
    if (!started && e.code === "Space") { e.preventDefault(); runChoreography(); }
  });
}
