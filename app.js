// SolLens — Live Solana RPC + CoinGecko Token & Wallet Safety Scanner
// Zero dependencies, 100% client-side, read-only (no wallet signing required).

const DEFAULT_RPCS = [
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
];

// Known CoinGecko IDs for quick-scan tokens (fallback if contract endpoint is rate-limited)
const KNOWN_TOKENS = {
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter" },
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": { id: "bonk", symbol: "BONK", name: "Bonk" },
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": { id: "dogwifcoin", symbol: "WIF", name: "dogwifhat" },
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": { id: "raydium", symbol: "RAY", name: "Raydium" },
  "So11111111111111111111111111111111111111112": { id: "solana", symbol: "WSOL", name: "Wrapped SOL" },
};

const state = {
  solUsd: 0,
  cgKey: localStorage.getItem("sollens_cg_key") || "",
  cgPlan: localStorage.getItem("sollens_cg_plan") || "demo",
  rpcUrl: localStorage.getItem("sollens_rpc") || DEFAULT_RPCS[0],
};

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const shortAddr = (a) => (a && a.length > 12 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a || "—");
const fmtUsd = (n) => {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.001) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(7)}`;
};
const fmtNum = (n) => {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
};

function setStatus(elId, msg, isErr = false) {
  const el = $(elId);
  if (!msg) { el.classList.add("hidden"); return; }
  el.textContent = msg;
  el.classList.toggle("error", isErr);
  el.classList.remove("hidden");
}

// ---------- Solana RPC via Local Proxy (avoids browser Origin 403) + Direct Fallback ----------
async function solanaRpc(method, params) {
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  // 1. Try local server proxy first (when served via server.py)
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
  // 2. Direct fallback (for static hosting like GitHub Pages/Vercel)
  const endpoints = [state.rpcUrl, ...DEFAULT_RPCS.filter((u) => u !== state.rpcUrl)];
  let lastErr = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || "RPC error");
      return { value: json.result?.value ?? json.result, rpc: new URL(url).hostname };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("All Solana RPC endpoints failed");
}

// ---------- CoinGecko API Helper (cached proxy + direct fallback) ----------
const cgMemCache = new Map();
async function cgFetch(path) {
  const cacheKey = `${state.cgPlan}:${path}`;
  const cached = cgMemCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 90_000) return cached.data;

  // Try local cached proxy first
  if (location.protocol.startsWith("http")) {
    try {
      const res = await fetch(`/api/cg${path}`, {
        headers: { "X-Cg-Plan": state.cgPlan, "X-Cg-Key": state.cgKey },
      });
      if (res.ok) {
        const data = await res.json();
        cgMemCache.set(cacheKey, { ts: Date.now(), data });
        return data;
      }
    } catch {}
  }

  const base = state.cgPlan === "pro" && state.cgKey
    ? "https://pro-api.coingecko.com/api/v3"
    : "https://api.coingecko.com/api/v3";
  const headers = { Accept: "application/json" };
  if (state.cgKey) {
    headers[state.cgPlan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = state.cgKey;
  }
  const res = await fetch(`${base}${path}`, { headers });
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const data = await res.json();
  cgMemCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

// ---------- Live SOL Price Ticker ----------
async function loadSolTicker() {
  try {
    const data = await cgFetch("/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true");
    const price = data?.solana?.usd;
    const chg = data?.solana?.usd_24h_change;
    if (price) {
      state.solUsd = price;
      $("solPrice").textContent = `$${price.toFixed(2)}`;
      const d = $("solChange");
      d.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
      d.className = `delta ${chg >= 0 ? "pos" : "neg"}`;
    }
  } catch {
    $("solPrice").textContent = "Online";
  }
}

// ---------- Simulated High-Risk Rug Token (for Demo / Education) ----------
function getSimulatedRugAudit() {
  return {
    mint: "RugDemo9xK2pL4mN8vQ1zW7cR3tY5uH6bF8dS2eA1pX",
    name: "MoonSafeInu (Simulated Rug-Pull)",
    symbol: "RUGSIM",
    icon: "",
    source: "Simulated Education Case",
    onChain: {
      mintAuthority: "7xDangerMintAuth1111111111111111111111111111",
      freezeAuthority: "9zHoneypotFreeze2222222222222222222222222222",
      decimals: 6,
      supply: 1_000_000_000,
      topHolders: [
        { address: "DevWallet1111111111111111111111111111111111", uiAmount: 540_000_000, pct: 54.0 },
        { address: "Insider222222222222222222222222222222222222", uiAmount: 195_000_000, pct: 19.5 },
        { address: "Insider333333333333333333333333333333333333", uiAmount: 112_000_000, pct: 11.2 },
        { address: "Pool444444444444444444444444444444444444444", uiAmount: 48_000_000, pct: 4.8 },
        { address: "Wallet5555555555555555555555555555555555555", uiAmount: 21_000_000, pct: 2.1 },
      ],
    },
    market: {
      verified: false,
      price: 0.0000412,
      change24h: -68.4,
      mcap: 41200,
      vol24h: 320,
      sparkline: [0.00018, 0.00024, 0.00021, 0.00015, 0.00009, 0.000055, 0.0000412],
    },
  };
}

// ---------- Core Token Safety Audit ----------
async function fetchTokenAudit(mint) {
  if (mint === "DEMO_RISKY_TOKEN") return getSimulatedRugAudit();

  // 1. Live Solana RPC: Mint Account + Largest Holders in parallel
  const [acctRes, holdRes] = await Promise.all([
    solanaRpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]),
    solanaRpc("getTokenLargestAccounts", [mint]).catch(() => ({ value: [] })),
  ]);

  const parsed = acctRes.value?.data?.parsed;
  if (!parsed || parsed.type !== "mint") {
    throw new Error("Address is not a valid Solana SPL Token Mint on Mainnet.");
  }
  const info = parsed.info;
  const decimals = info.decimals ?? 0;
  const supply = Number(info.supply || 0) / Math.pow(10, decimals);

  const rawHolders = Array.isArray(holdRes.value) ? holdRes.value.slice(0, 5) : [];
  const topHolders = rawHolders.map((h) => {
    const amt = Number(h.uiAmount ?? (Number(h.amount || 0) / Math.pow(10, decimals)));
    return {
      address: h.address,
      uiAmount: amt,
      pct: supply > 0 ? (amt / supply) * 100 : 0,
    };
  });

  // 2. Live CoinGecko Market Data (Contract endpoint + known ID fallback)
  let cg = null;
  try {
    cg = await cgFetch(`/coins/solana/contract/${mint}`);
  } catch {
    const known = KNOWN_TOKENS[mint];
    if (known) {
      try {
        cg = await cgFetch(`/coins/${known.id}?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=true`);
      } catch { cg = null; }
    }
  }

  // Fetch 7-day sparkline if missing
  let spark = cg?.market_data?.sparkline_7d?.price || [];
  if (!spark.length && cg?.id) {
    try {
      const chart = await cgFetch(`/coins/${cg.id}/market_chart?vs_currency=usd&days=7`);
      spark = (chart?.prices || []).map((p) => p[1]);
    } catch { spark = []; }
  }

  const knownMeta = KNOWN_TOKENS[mint];
  return {
    mint,
    name: cg?.name || knownMeta?.name || `SPL Token (${shortAddr(mint)})`,
    symbol: (cg?.symbol || knownMeta?.symbol || "SPL").toUpperCase(),
    icon: cg?.image?.small || cg?.image?.thumb || "",
    source: `RPC: ${acctRes.rpc}`,
    onChain: {
      mintAuthority: info.mintAuthority || null,
      freezeAuthority: info.freezeAuthority || null,
      decimals,
      supply,
      topHolders,
    },
    market: cg ? {
      verified: true,
      price: cg.market_data?.current_price?.usd ?? null,
      change24h: cg.market_data?.price_change_percentage_24h ?? null,
      mcap: cg.market_data?.market_cap?.usd ?? null,
      vol24h: cg.market_data?.total_volume?.usd ?? null,
      sparkline: spark,
    } : {
      verified: false,
      price: null, change24h: null, mcap: null, vol24h: null, sparkline: [],
    },
  };
}

// ---------- Deterministic Transparent Safety Scoring (0-100) ----------
function scoreTokenAudit(audit) {
  let score = 100;
  const checks = [];
  const { mintAuthority, freezeAuthority, topHolders } = audit.onChain;
  const { verified, mcap, vol24h } = audit.market;
  const isStable = ["USDC", "USDT"].includes(audit.symbol);

  // Check 1: Mint Authority (30 pts)
  if (!mintAuthority) {
    checks.push({
      title: "Mint Authority Renounced",
      desc: "Mint authority is null — nobody can print unlimited new tokens.",
      level: "safe", badge: "PASS (+0)",
    });
  } else if (isStable) {
    score -= 8;
    checks.push({
      title: "Regulated Issuer Mint Authority",
      desc: `Active mint authority (${shortAddr(mintAuthority)}) — standard for regulated stablecoins.`,
      level: "warn", badge: "NOTE (-8)",
    });
  } else {
    score -= 32;
    checks.push({
      title: "Active Mint Authority Detected",
      desc: `Owner ${shortAddr(mintAuthority)} can mint infinite supply and dilute holders.`,
      level: "danger", badge: "HIGH RISK (-32)",
    });
  }

  // Check 2: Freeze Authority (28 pts)
  if (!freezeAuthority) {
    checks.push({
      title: "Freeze Authority Disabled",
      desc: "Freeze authority is null — token accounts cannot be frozen (no honeypot freeze).",
      level: "safe", badge: "PASS (+0)",
    });
  } else if (isStable) {
    score -= 8;
    checks.push({
      title: "Issuer Freeze Authority Active",
      desc: `Compliance freeze authority (${shortAddr(freezeAuthority)}) — normal for fiat-backed stablecoins.`,
      level: "warn", badge: "NOTE (-8)",
    });
  } else {
    score -= 28;
    checks.push({
      title: "Freeze Authority Active (Honeypot Risk)",
      desc: `Authority ${shortAddr(freezeAuthority)} can freeze buyer wallets and block selling.`,
      level: "danger", badge: "HIGH RISK (-28)",
    });
  }

  // Check 3: Top-5 Holder Concentration (20 pts)
  const top5 = topHolders.reduce((acc, h) => acc + h.pct, 0);
  if (top5 === 0) {
    checks.push({
      title: "Holder Distribution",
      desc: "Top holder data unavailable from RPC.",
      level: "info", badge: "INFO",
    });
  } else if (top5 < 35) {
    checks.push({
      title: "Healthy Holder Distribution",
      desc: `Top 5 accounts hold ${top5.toFixed(1)}% of total supply.`,
      level: "safe", badge: "PASS (+0)",
    });
  } else if (top5 < 65) {
    score -= 10;
    checks.push({
      title: "Moderate Whale / Vault Concentration",
      desc: `Top 5 accounts hold ${top5.toFixed(1)}% of supply (may include CEX/DEX liquidity vaults).`,
      level: "warn", badge: "CAUTION (-10)",
    });
  } else {
    score -= 22;
    checks.push({
      title: "Extreme Top-5 Concentration",
      desc: `Top 5 accounts control ${top5.toFixed(1)}% of total supply — major dump risk.`,
      level: "danger", badge: "HIGH RISK (-22)",
    });
  }

  // Check 4: CoinGecko Verification & Liquidity (20 pts)
  if (verified) {
    checks.push({
      title: "Verified on CoinGecko",
      desc: "Token contract is indexed and tracked on CoinGecko with live market feeds.",
      level: "safe", badge: "PASS (+0)",
    });
  } else {
    score -= 15;
    checks.push({
      title: "Unlisted on CoinGecko",
      desc: "No verified CoinGecko contract profile found — verify contract carefully before swapping.",
      level: "danger", badge: "UNVERIFIED (-15)",
    });
  }

  const ratio = mcap && vol24h ? (vol24h / mcap) * 100 : null;
  if (ratio !== null) {
    if (ratio >= 1) {
      checks.push({
        title: "Active Market Liquidity",
        desc: `24h Volume / Market Cap ratio is ${ratio.toFixed(2)}% — healthy trading depth.`,
        level: "safe", badge: "PASS (+0)",
      });
    } else {
      score -= 8;
      checks.push({
        title: "Thin Trading Activity",
        desc: `24h Volume / Market Cap ratio is only ${ratio.toFixed(2)}% — high slippage risk.`,
        level: "warn", badge: "LOW LIQ (-8)",
      });
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let label = "LOW RISK", color = "#14f195", verdict = "Strong on-chain hygiene and verified CoinGecko liquidity. Safe baseline for normal DeFi usage.";
  if (score < 45) {
    label = "CRITICAL RISK"; color = "#fb7185";
    verdict = "Multiple high-severity red flags detected (mint/freeze authority or extreme concentration). Avoid swapping unless fully audited.";
  } else if (score < 75) {
    label = "MODERATE CAUTION"; color = "#f59e0b";
    verdict = "Some caution flags detected (centralized authority, concentration, or unverified market feed). Review the checks before proceeding.";
  }

  return { score, label, color, verdict, checks, top5, ratio };
}

// ---------- Render Sparkline SVG ----------
function renderSparkline(svgEl, prices, isUp) {
  if (!prices || prices.length < 2) {
    svgEl.innerHTML = `<text x="180" y="42" text-anchor="middle" fill="#64748b" font-size="12">7d chart unavailable</text>`;
    return;
  }
  const min = Math.min(...prices), max = Math.max(...prices);
  const span = max - min || 1;
  const pts = prices.map((p, i) => {
    const x = (i / (prices.length - 1)) * 352 + 4;
    const y = 64 - ((p - min) / span) * 54;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const stroke = isUp ? "#14f195" : "#fb7185";
  const area = `4,70 ${pts} 356,70`;
  svgEl.innerHTML = `
    <defs>
      <linearGradient id="spGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${stroke}" stop-opacity="0.32" />
        <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0" />
      </linearGradient>
    </defs>
    <polygon points="${area}" fill="url(#spGrad)" />
    <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round" />
  `;
}

// ---------- Render Token Audit ----------
function renderTokenAudit(audit) {
  const res = scoreTokenAudit(audit);
  $("tokenResult").classList.remove("hidden");

  $("tkName").textContent = audit.name;
  $("tkSymbol").textContent = audit.symbol;
  $("tkMintShort").textContent = shortAddr(audit.mint);
  $("tkDataSource").textContent = audit.source;

  const icon = $("tkIcon");
  if (audit.icon) { icon.src = audit.icon; icon.style.display = "block"; }
  else { icon.style.display = "none"; }

  // Gauge animation (arc length ~220)
  const arc = $("gaugeArc");
  arc.style.stroke = res.color;
  arc.style.strokeDashoffset = (220 - (220 * res.score) / 100).toFixed(1);
  $("scoreValue").textContent = res.score;
  $("scoreValue").style.color = res.color;
  $("scoreLabel").textContent = res.label;
  $("scoreLabel").style.color = res.color;
  $("verdictText").textContent = res.verdict;

  // CoinGecko market card
  const cgBadge = $("cgVerified");
  cgBadge.textContent = audit.market.verified ? "CoinGecko Verified" : "Unverified";
  cgBadge.className = `pill ${audit.market.verified ? "pill-safe" : "pill-danger"}`;

  $("mkPrice").textContent = fmtUsd(audit.market.price);
  const chgEl = $("mkChange");
  if (audit.market.change24h !== null) {
    chgEl.textContent = `${audit.market.change24h >= 0 ? "+" : ""}${audit.market.change24h.toFixed(2)}%`;
    chgEl.className = `kpi-val ${audit.market.change24h >= 0 ? "pos" : "neg"}`;
  } else { chgEl.textContent = "—"; chgEl.className = "kpi-val"; }
  $("mkCap").textContent = fmtUsd(audit.market.mcap);
  $("mkVol").textContent = fmtUsd(audit.market.vol24h);
  $("mkRatio").textContent = res.ratio !== null ? `${res.ratio.toFixed(2)}%` : "—";
  $("mkSupply").textContent = fmtNum(audit.onChain.supply);

  const sp = audit.market.sparkline;
  $("sparkRange").textContent = sp.length >= 2 ? `${fmtUsd(Math.min(...sp))} – ${fmtUsd(Math.max(...sp))}` : "—";
  renderSparkline($("sparkSvg"), sp, (audit.market.change24h ?? 0) >= 0);

  // Checks list
  const passCount = res.checks.filter((c) => c.level === "safe").length;
  $("checksSummary").textContent = `${passCount}/${res.checks.length} Checks Passed`;
  $("checksList").innerHTML = res.checks.map((c) => `
    <div class="check-item">
      <div>
        <div class="check-title">${c.title}</div>
        <div class="check-desc">${c.desc}</div>
      </div>
      <span class="pill pill-${c.level}">${c.badge}</span>
    </div>
  `).join("");

  // Top 5 Holders
  const top5Badge = $("top5Pct");
  if (audit.onChain.topHolders.length) {
    top5Badge.textContent = `Top 5: ${res.top5.toFixed(1)}%`;
    top5Badge.className = `pill ${res.top5 < 35 ? "pill-safe" : res.top5 < 65 ? "pill-warn" : "pill-danger"}`;
  } else {
    top5Badge.textContent = "Custom RPC Optional";
    top5Badge.className = "pill pill-info";
  }

  $("holdersList").innerHTML = audit.onChain.topHolders.length
    ? audit.onChain.topHolders.map((h, idx) => `
      <div class="holder-row">
        <div class="holder-meta">
          <span class="mono">#${idx + 1} ${shortAddr(h.address)}</span>
          <span><strong>${h.pct.toFixed(2)}%</strong> <span class="muted">(${fmtNum(h.uiAmount)})</span></span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, h.pct).toFixed(1)}%"></div></div>
      </div>
    `).join("")
    : `<p class="muted">Free public Solana RPCs throttle <code>getTokenLargestAccounts</code>. Paste any free Helius/QuickNode RPC in <strong>API Key</strong> for live whale bars, or click <strong>Simulate Rug-Pull Token</strong> to preview concentration alerts.</p>`;
}

// ---------- Wallet Inspector ----------
async function inspectWallet(addr) {
  setStatus("walletStatus", `Fetching live SOL balance & SPL token accounts for ${shortAddr(addr)}...`);
  $("walletResult").classList.add("hidden");
  try {
    const [balRes, tokRes] = await Promise.all([
      solanaRpc("getBalance", [addr]),
      solanaRpc("getTokenAccountsByOwner", [
        addr,
        { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
        { encoding: "jsonParsed" },
      ]).catch(() => ({ value: [] })),
    ]);

    const sol = (balRes.value || 0) / 1e9;
    const solVal = state.solUsd ? sol * state.solUsd : null;
    const rawAccts = tokRes.value || [];
    const tokens = rawAccts.map((a) => {
      const inf = a.account?.data?.parsed?.info;
      const amt = Number(inf?.tokenAmount?.uiAmount || 0);
      const mint = inf?.mint || "";
      const known = KNOWN_TOKENS[mint];
      return { mint, amt, known, state: inf?.state || "initialized" };
    }).filter((t) => t.amt > 0).sort((a, b) => (b.known ? 1 : 0) - (a.known ? 1 : 0) || b.amt - a.amt);

    $("wlSol").textContent = `${sol.toFixed(4)} SOL`;
    $("wlUsd").textContent = solVal !== null ? fmtUsd(solVal) : "—";
    $("wlCount").textContent = `${tokens.length} active (${rawAccts.length} total)`;

    const unverifiedCount = tokens.filter((t) => !t.known).length;
    const badge = $("wlBadge");
    if (unverifiedCount === 0) {
      badge.textContent = "CLEAN WALLET"; badge.className = "pill pill-safe";
      $("wlSummary").textContent = `Wallet holds ${sol.toFixed(4)} SOL and ${tokens.length} known verified SPL token(s). No unknown dust tokens detected.`;
    } else {
      badge.textContent = `${unverifiedCount} UNVERIFIED SPL`; badge.className = "pill pill-warn";
      $("wlSummary").textContent = `Detected ${unverifiedCount} unverified SPL token(s) out of ${tokens.length} active holdings. Click any row below to inspect its on-chain Mint & Freeze authority before interacting.`;
    }

    $("wlTokens").innerHTML = tokens.length ? `
      <table>
        <thead><tr><th>Token</th><th>Mint Address</th><th>Balance</th><th>Status</th></tr></thead>
        <tbody>
          ${tokens.slice(0, 20).map((t) => `
            <tr class="clickable" data-inspect-mint="${t.mint}">
              <td><strong>${t.known ? `${t.known.symbol} (${t.known.name})` : "Unknown SPL"}</strong></td>
              <td class="mono">${shortAddr(t.mint)}</td>
              <td class="mono">${fmtNum(t.amt)}</td>
              <td><span class="pill ${t.known ? "pill-safe" : "pill-warn"}">${t.known ? "Known" : "Inspect →"}</span></td>
            </tr>
          `).join("")}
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

    setStatus("walletStatus", "");
    $("walletResult").classList.remove("hidden");
  } catch (err) {
    setStatus("walletStatus", `Wallet scan error: ${err.message}`, true);
  }
}

// ---------- Pre-Swap Risk Compare ----------
async function runCompare() {
  const mA = $("cmpA").value;
  const mB = $("cmpB").value;
  setStatus("compareStatus", "Running side-by-side Solana RPC + CoinGecko safety comparison...");
  $("compareResult").classList.add("hidden");
  try {
    const [aA, aB] = await Promise.all([fetchTokenAudit(mA), fetchTokenAudit(mB)]);
    const sA = scoreTokenAudit(aA), sB = scoreTokenAudit(aB);
    const renderCard = (a, s, tag) => `
      <div class="card">
        <div class="card-head">
          <h3>${tag}: ${a.name} (${a.symbol})</h3>
          <span class="pill" style="background:${s.color}22;color:${s.color}">${s.score}/100 &bull; ${s.label}</span>
        </div>
        <div class="kpi-grid" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">
          <div class="kpi"><span class="kpi-label">Price</span><strong class="kpi-val">${fmtUsd(a.market.price)}</strong></div>
          <div class="kpi"><span class="kpi-label">Market Cap</span><strong class="kpi-val">${fmtUsd(a.market.mcap)}</strong></div>
          <div class="kpi"><span class="kpi-label">Mint Authority</span><strong class="kpi-val ${a.onChain.mintAuthority ? "neg" : "pos"}">${a.onChain.mintAuthority ? "ACTIVE" : "Renounced"}</strong></div>
          <div class="kpi"><span class="kpi-label">Freeze Authority</span><strong class="kpi-val ${a.onChain.freezeAuthority ? "neg" : "pos"}">${a.onChain.freezeAuthority ? "ACTIVE" : "Disabled"}</strong></div>
          <div class="kpi"><span class="kpi-label">Top-5 Holders</span><strong class="kpi-val">${s.top5.toFixed(1)}%</strong></div>
          <div class="kpi"><span class="kpi-label">CoinGecko</span><strong class="kpi-val ${a.market.verified ? "pos" : "neg"}">${a.market.verified ? "Verified" : "Unlisted"}</strong></div>
        </div>
        <p class="verdict-box">${s.verdict}</p>
      </div>
    `;
    $("compareResult").innerHTML = renderCard(aA, sA, "Token A") + renderCard(aB, sB, "Token B");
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
}

async function runTokenScan(mint) {
  const clean = (mint || "").trim();
  if (!clean) return setStatus("tokenStatus", "Please paste a Solana SPL Token Mint address.", true);
  $("btnScanToken").disabled = true;
  setStatus("tokenStatus", `Auditing ${shortAddr(clean)} on Solana RPC + CoinGecko...`);
  try {
    const audit = await fetchTokenAudit(clean);
    renderTokenAudit(audit);
    setStatus("tokenStatus", "");
  } catch (err) {
    setStatus("tokenStatus", `Scan failed: ${err.message}`, true);
  } finally {
    $("btnScanToken").disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadSolTicker();

  document.querySelectorAll(".tab").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.dataset.tab))
  );

  $("btnScanToken").addEventListener("click", () => runTokenScan($("mintInput").value));
  $("mintInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runTokenScan($("mintInput").value); });

  document.querySelectorAll(".chip[data-mint]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("mintInput").value = btn.dataset.mint;
      runTokenScan(btn.dataset.mint);
    })
  );

  $("btnScanWallet").addEventListener("click", () => {
    const addr = $("walletInput").value.trim();
    if (addr) inspectWallet(addr);
  });
  document.querySelectorAll(".chip[data-addr]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("walletInput").value = btn.dataset.addr;
      inspectWallet(btn.dataset.addr);
    })
  );

  $("btnCompare").addEventListener("click", runCompare);

  // API Settings Modal
  $("btnApiSettings").addEventListener("click", () => {
    $("cgApiKey").value = state.cgKey;
    $("cgPlan").value = state.cgPlan;
    $("rpcEndpoint").value = state.rpcUrl;
    $("apiModal").classList.remove("hidden");
  });
  $("btnCloseModal").addEventListener("click", () => $("apiModal").classList.add("hidden"));
  $("btnSaveKey").addEventListener("click", () => {
    state.cgKey = $("cgApiKey").value.trim();
    state.cgPlan = $("cgPlan").value;
    state.rpcUrl = $("rpcEndpoint").value.trim() || DEFAULT_RPCS[0];
    localStorage.setItem("sollens_cg_key", state.cgKey);
    localStorage.setItem("sollens_cg_plan", state.cgPlan);
    localStorage.setItem("sollens_rpc", state.rpcUrl);
    $("apiModal").classList.add("hidden");
    loadSolTicker();
  });
  $("btnClearKey").addEventListener("click", () => {
    state.cgKey = ""; state.cgPlan = "demo"; state.rpcUrl = DEFAULT_RPCS[0];
    localStorage.removeItem("sollens_cg_key");
    localStorage.removeItem("sollens_cg_plan");
    localStorage.removeItem("sollens_rpc");
    $("cgApiKey").value = ""; $("cgPlan").value = "demo"; $("rpcEndpoint").value = DEFAULT_RPCS[0];
    $("apiModal").classList.add("hidden");
  });

  // Auto-scan JUP on startup so the UI looks alive immediately!
  $("mintInput").value = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  runTokenScan("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
});
