# SolLens — Solana Token & Wallet Safety Scanner

**SolLens** is a lightweight, zero-dependency pre-swap safety scanner for the Solana ecosystem that combines **live Solana Mainnet RPC on-chain checks** with **CoinGecko market intelligence**.

Built in public for **Superteam Vietnam Build Station: Winter Challenge (`#RaceUpdates`)** and the **CoinGecko Long Tail Hackathon (Consumer Apps)**.

## Features
- **Live On-Chain SPL Token Audit (Solana RPC):**
  - Verifies whether `mintAuthority` is renounced (flags infinite-minting risks).
  - Verifies whether `freezeAuthority` is disabled (flags honeypot freeze risks, with regulated stablecoin awareness).
  - Computes **Top-5 Holder Concentration %** via `getTokenLargestAccounts`.
- **CoinGecko Market Pulse:**
  - Live USD price, 24h change, market cap, 24h trading volume, Volume-to-MCap liquidity ratio, verification status, and 7-day SVG price sparkline.
  - Supports CoinGecko Public API out-of-the-box, plus optional Demo/Pro API Key configuration in-browser.
- **Wallet Health Inspector:**
  - Inspects live SOL balance (valued in USD via CoinGecko) and SPL token accounts (`getTokenAccountsByOwner`), highlighting unverified tokens with 1-click deep safety audit.
- **Pre-Swap Risk Compare:**
  - Side-by-side safety score and red-flag comparison between two tokens before swapping.
- **Read-Only & Zero-Signing:** Never requests private keys or wallet signatures.

## Quick Start (Local)
```bash
python server.py
# Open http://127.0.0.1:8765 in your browser
```

## Architecture & Builder Takeaways
- **Resilient Public RPC Fallback:** Public Solana RPC endpoints frequently return HTTP 429 during bursts; SolLens automatically fails over across multiple RPC nodes (`api.mainnet-beta.solana.com` -> `solana-rpc.publicnode.com`) and gracefully degrades if market APIs rate-limit.
- **Zero Build Bloat:** Pure HTML/CSS/ES6 JavaScript (< 30 KB total) — loads instantly on desktop and mobile browsers without bundlers.
