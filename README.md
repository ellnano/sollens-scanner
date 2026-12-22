# SolLens — Plain-English Solana Pre-Swap Safety & Wallet Inspector

**Live App:** https://sollens-scanner.vercel.app/  
**GitHub Repo:** https://github.com/ellnano/sollens-scanner

**SolLens** is a zero-signing, beginner-friendly consumer web app for Solana that answers one simple question before you swap: **"Is this token safe?"**

It combines **live Solana Mainnet RPC security checks** (`Mint Authority`, `Freeze Authority`, SPL wallet holdings) with **CoinGecko Market & Onchain Solana DEX APIs** (live DEX liquidity depth, pool age, 24h Buy vs Sell pressure, trending Solana pools, 7-day price charts, and multi-currency fiat FX in USD/IDR/EUR/SGD).

> Data Attribution: Market, historical, multi-fiat, and Solana Onchain DEX data are **[Powered by CoinGecko API](https://www.coingecko.com/en/api)**.

---

## Built During the Hackathon (Dec 1, 2026 Onwards)
This project was designed, built from scratch, and shipped starting **December 8, 2026** for the **CoinGecko Long Tail Hackathon (Consumer Apps)** and documented in public for **Superteam Vietnam Build Station: Winter Challenge (`#RaceUpdates`)**.

---

## Key Features
- **Search by Any Token Name, Ticker, or Mint Address:** Type any long-tail Solana token name or ticker (e.g. `ORCA`, `POPCAT`, `PYUSD`, `JUP`) or paste a 44-character SPL mint address — SolLens resolves the highest-liquidity Solana pool via CoinGecko Onchain Search automatically.
- **Plain-English "Safe to Swap?" Consumer Verdict + Anti-Spoofing Guard:** Translates complex on-chain flags into a clear traffic-light banner (`YES`, `CAUTION`, `NO — High Rug-Pull Risk`), strictly verifies regulated stablecoins (`USDC`, `USDT`, `PYUSD`) by canonical Mainnet contract address, flags counterfeit ticker impersonation (`FAKE TICKER`), and detects hidden zero-width Unicode, homoglyph, and fake-checkmark metadata spoofing (`SPOOF CHARS`).
- **Live Onchain Solana DEX Liquidity, Liq/MCap Ratio & Pool Age:** Displays top Solana DEX pools (Raydium, Orca, Meteora, etc.), total DEX liquidity, **Liquidity-to-Market-Cap ratio** risk check, pool age warnings (`< 3 days` flagged as brand-new pool risk), a **24h Buy vs Sell Pressure** bar, and 1-click **Solscan ↗** explorer deep-links.
- **Trending on Solana (1-Click Safety Triage):** Streams live trending Solana pools from CoinGecko Onchain API with 1-click **"Audit Safety →"** on every token.
- **Read-Only Wallet Health Inspector + Multi-Token Valuation:** Connect Phantom or Solflare (read-only, zero signing) or paste any public Solana address to value SOL + top 25 SPL/Token-2022 holdings in 1 batch CoinGecko Onchain call, flag unverified airdrop dust, and audit any token in 1 click.
- **Any-Token Pre-Swap Risk Compare:** Compare *any* two long-tail Solana tokens side-by-side (by mint address or ticker symbol, or 1-click **"Compare vs USDC"**) across Mint/Freeze authority, Token-2022 transfer tax, DEX liquidity, pool age, and 24h buy/sell pressure.
- **Token-2022 Security Extension Audit (`spl-token-2022`):** Detects Token-2022 transfer fee taxes (`transferFeeConfig`), `permanentDelegate` (ability to pull/burn holder tokens without consent), `transferHook` programs, `nonTransferable` locks, and on-chain `tokenMetadata` (including PayPal USD `PYUSD` support and Token-2022 wallet holdings).
- **1-Click Shareable Audit & Wallet Links:** Share any token or wallet check via `?mint=<MINT>` or `?wallet=<ADDRESS>` directly with friends before swapping.
- **Multi-Currency Fiat Switcher (`USD / IDR / EUR / SGD`):** Live FX conversion powered by CoinGecko `/simple/price` across token audits, trending pools, wallet portfolios, and comparisons.

---

## How CoinGecko API is Used
CoinGecko data drives the core risk scoring, trending discovery, and consumer pricing experience across both local (`server.py`) and Vercel serverless (`/api/cg`, `/api/onchain`) proxies:

| Endpoint | Purpose in SolLens |
| :--- | :--- |
| `GET /api/v3/simple/price?ids=solana&vs_currencies=usd,idr,eur,sgd&include_24hr_change=true` | Live SOL ticker + multi-currency FX conversion across prices, liquidity, and wallet SOL balance. |
| `GET /api/v3/coins/solana/contract/{mint}` & `/coins/{id}` | Market verification status, live price, 24h change, market cap, 24h volume, token icon, and 7-day sparkline. |
| `GET /api/v3/coins/{id}/market_chart?vs_currency=usd&days=7` | 7-day historical SVG price chart fallback. |
| `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` *(Pro `/api/v3/onchain/...` or public GeckoTerminal v2)* | Live Solana DEX liquidity depth, top pools, pool creation timestamps (Pool Age risk check), and 24h Buy vs Sell trade counts. |
| `GET /onchain/search/pools?query={query}&network=solana` | Resolves plain-English token names and ticker symbols (e.g. `ORCA`, `POPCAT`) to their highest-liquidity Solana Mainnet SPL mint address. |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Batch-enriches up to 25 SPL & Token-2022 wallet holdings in a single request with live USD prices, token symbols, names, liquidity depth, and CoinGecko verification status. |
| `GET /onchain/networks/solana/trending_pools?include=base_token&page=1` | Powers the **Trending on Solana** live discovery tab with 1-click safety audits. |

Supports **CoinGecko Analyst / Pro API Keys** (`pro-api.coingecko.com`) via environment variables (`.env` / Vercel) or optional in-browser **API Key** settings modal, and works out-of-the-box with public endpoints.

---

## How Solana is Used
- **Direct Solana Mainnet RPC (`getAccountInfo` with `jsonParsed`):** Audits live SPL Token Mint accounts to check whether `mintAuthority` is renounced and `freezeAuthority` is disabled (with issuer-aware handling for regulated stablecoins like USDC).
- **Live Wallet Portfolio Inspection (`getBalance` & `getTokenAccountsByOwner`):** Reads real-time SOL balance and SPL token accounts for any public Solana address via resilient multi-RPC proxy failover (`api.mainnet-beta.solana.com` → `solana-rpc.publicnode.com`).
- **Read-Only Solana Wallet Connect:** Integrates `window.phantom.solana` / `window.solflare` so users can connect their wallet in 1 click to inspect their own portfolio with zero transaction signing.

---

## Setup & Run Locally
Requires **Python 3.10+** (zero npm packages or build steps required!).

```bash
# 1. Clone the repository
git clone https://github.com/ellnano/sollens-scanner.git
cd sollens-scanner

# 2. (Optional) Configure your CoinGecko Demo/Analyst API Key
cp .env.example .env
# Edit .env and add COINGECKO_API_KEY and COINGECKO_PLAN=pro (optional; never commit .env!)

# 3. Start the local SolLens server
python server.py

# 4. Open in your browser
# http://127.0.0.1:8765
```

### Deploy to Vercel (Serverless Live App)
Includes `vercel.json` and `/api/solana-rpc.js`, `/api/cg.js`, `/api/onchain.js`:
1. Import `ellnano/sollens-scanner` on Vercel.
2. *(Optional)* Add `COINGECKO_API_KEY` and `COINGECKO_PLAN` (`pro` or `demo`) in Vercel Environment Variables.
3. Click **Deploy** — zero build command needed!

---

## Screenshots
Captured live from **https://sollens-scanner.vercel.app/**:

### 1. Token Safety Check — Plain-English "Safe to Swap?" Verdict + CoinGecko Onchain DEX Pools
![Token Safety Check — JUP](screenshots/token-safety-jup.png)

### 2. Trending on Solana — Live CoinGecko Onchain Pools with 1-Click Safety Triage
![Trending on Solana](screenshots/trending-solana.png)

### 3. Rug-Pull Simulation — Critical Red-Flag Breakdown (Mint/Freeze/Low Liquidity/Selloff)
![Rug-Pull Simulation](screenshots/rug-pull-simulation.png)

### 4. Wallet Health Inspector — Live SOL Valuation + 1-Click SPL Token Audit
![Wallet Health Inspector](screenshots/wallet-health.png)
