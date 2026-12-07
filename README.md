# SolRange — Solana CLMM LP Position Planner & Execution Slippage/Basis Terminal

> **Built for the Solana × CoinGecko API "Long Tail" Hackathon (Dec 1–15, 2026) — Trading & Financial Markets Track.**  
> **Data by [Coingecko API](https://www.coingecko.com/en/api)** · Live Solana Mainnet RPC wallet sizing.

SolRange helps Solana LPs and traders **compare Raydium, Orca, Meteora & PumpSwap pools side-by-side**, **backtest concentrated liquidity ranges (`±5%` to `±40%` or Full Range) against real 30-day CoinGecko OHLCV history**, and **stress-test Fee Yield vs. Concentrated Impermanent Loss (IL)** across 9 price-move scenarios (`-40%` to `+40%`) — alongside live constant-product execution slippage and global CoinGecko price basis monitoring.

- **Live Demo:** `https://solrange-lp-longtail.boxxon.workers.dev`

## Screenshots

![SolRange Solana CLMM Terminal & 30d CoinGecko OHLCV Range Chart](docs/screenshots/solrange-terminal.png)

![SolRange 9-Scenario IL vs Fees Stress Matrix & Anti-Spoof Pool Comparator](docs/screenshots/solrange-scenarios.png)

---

## How CoinGecko API Is Used

Supports both **CoinGecko Pro / Analyst API** (`x-cg-pro-api-key` via `COINGECKO_API_KEY` secret — zero keys committed) and public on-chain/GeckoTerminal Solana endpoints out-of-the-box:

1. **Cross-DEX Pool Discovery (`GET /networks/solana/tokens/{mint}?include=top_pools`)**: Fetches all active Solana pools across Raydium, Orca, Meteora, and PumpSwap with live reserves, 24h volume, and execution prices to rank raw Fee APR and compute `$1k / $10k / $50k` slippage in bps.
2. **30-Day Real OHLCV Range Backtesting (`GET /networks/solana/pools/{pool}/ohlcv/day?aggregate=1&limit=30`)**: Computes exact historical in-range percentage (measuring candle overlap against `[P_lower, P_upper]`), 30-day annualized realized volatility from daily log returns, and renders a live SVG price + active CLMM band chart.
3. **Global Reference Price Basis (`GET /simple/price?ids={coin_id}&vs_currencies=usd`)**: Compares each Solana DEX pool price against CoinGecko's global aggregated market price to surface arbitrage basis / premium in basis points.

Every screen and API response prominently displays **Data by Coingecko API**.

---

## How Solana Is Used

1. **Solana Mainnet DEX Pool Modeling**: Targets native Solana CLMM & AMM venues (Orca Whirlpools, Raydium CLMM/AMM, Meteora DLMM, PumpSwap) with venue-aware fee tier inference and Base58 address validation.
2. **Read-Only Solana Wallet LP Sizing (`getBalance` + `getTokenAccountsByOwner` for USDC)**: Connect Phantom/Solflare or paste any Solana public address to inspect live SOL + USDC balances on Solana Mainnet RPC and automatically size a gas-safe LP deposit in the simulator.

---

## Mathematical Transparency

- **Exact Concentrated Liquidity (CLMM) Accounting**: Computes exact initial base/quote token split $(x_0, y_0)$, capital efficiency multiplier $M = \frac{2\sqrt{P_0}}{2\sqrt{P_0} - P_0/\sqrt{P_b} - \sqrt{P_a}}$, and exact in-range / out-of-range LP value vs. HODL at every price move (verified against the exact Uniswap v2 full-range `-5.719%` IL benchmark on a `2x` move).
- **Zero Fake Yields**: Fee projections scale strictly by real pool 24h volume, real pool reserve + user deposit dilution, capped concentration multiplier, and measured 30-day historical time-in-range.

---

## Quick Start

```bash
git clone https://github.com/Boxxji/solrange-lp-longtail.git
cd solrange-lp-longtail
cp .env.example .env   # Optional: add COINGECKO_API_KEY
npm install
npm run typecheck
npm test               # Deterministic math & HTTP test suite
LIVE_E2E=1 npm test    # Optional live Solana Mainnet + CoinGecko OHLCV test
npm run dev
```

### Deploy to Cloudflare Workers

```bash
npx wrangler secret put COINGECKO_API_KEY   # Optional Analyst/Pro key
npm run deploy
```
