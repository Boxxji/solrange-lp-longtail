export const SOLRANGE_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect width="128" height="128" rx="28" fill="#0A0E1A"/>
  <rect x="20" y="42" width="88" height="44" rx="8" fill="#38BDF8" fill-opacity="0.16" stroke="#38BDF8" stroke-width="3" stroke-dasharray="6 4"/>
  <path d="M22 86L42 64L58 72L76 48L94 58L108 38" stroke="#34D399" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

export function renderSolRangeHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>SolRange — Solana CLMM LP Planner & Slippage/Basis Terminal</title>
  <meta name="description" content="Compare Raydium, Orca & Meteora pools, backtest CLMM ranges on 30d CoinGecko OHLCV history, and simulate fee APR vs concentrated impermanent loss on Solana. Data by Coingecko API." />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <style>
    :root {
      --bg: #060911;
      --surface: #0d1424;
      --surface-2: #141d31;
      --border: #22304d;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --green: #10b981;
      --red: #ef4444;
      --amber: #f59e0b;
      --cyan: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top right, #0f1f3a 0%, var(--bg) 52%);
      color: var(--text); min-height: 100vh; line-height: 1.5;
    }
    .wrap { max-width: 1080px; margin: 0 auto; padding: 22px 18px 64px; }
    header {
      display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
      padding-bottom: 16px; border-bottom: 1px solid var(--border); margin-bottom: 22px;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-size: 1.2rem; font-weight: 800; letter-spacing: -0.02em; }
    .brand img { width: 32px; height: 32px; }
    .cg-badge {
      padding: 6px 12px; border-radius: 999px; background: var(--surface); border: 1px solid var(--border);
      color: #86efac; text-decoration: none; font-size: 0.82rem; font-weight: 600;
    }
    .cg-badge:hover { border-color: var(--green); }
    .hero h1 { margin: 0 0 6px; font-size: clamp(1.45rem, 3vw, 2.05rem); letter-spacing: -0.03em; }
    .hero p { margin: 0 0 18px; color: var(--muted); }
    .bar { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    input, select {
      background: var(--surface); color: var(--text); border: 1px solid var(--border);
      border-radius: 10px; padding: 11px 14px; font-size: 0.92rem; outline: none;
    }
    input[type="text"] { flex: 1; min-width: 240px; }
    input:focus, select:focus { border-color: var(--cyan); }
    .btn {
      padding: 11px 18px; border-radius: 10px; border: none; cursor: pointer; font-weight: 700; font-size: 0.9rem;
      background: linear-gradient(135deg, #38bdf8, #10b981); color: #041016;
    }
    .btn-sec {
      padding: 9px 13px; border-radius: 9px; border: 1px solid var(--border); background: var(--surface-2);
      color: var(--text); cursor: pointer; font-weight: 600; font-size: 0.83rem;
    }
    .btn-sec:hover { border-color: var(--cyan); }
    .pills { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 18px; }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
      padding: 18px; margin-bottom: 16px;
    }
    .card h2, .card h3 { margin: 0 0 10px; }
    .controls {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 14px;
    }
    .ctrl label { display: block; font-size: 0.76rem; color: var(--muted); text-transform: uppercase; margin-bottom: 4px; }
    .ctrl input, .ctrl select { width: 100%; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .kpi { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 11px 13px; }
    .kpi label { display: block; color: var(--muted); font-size: 0.73rem; text-transform: uppercase; margin-bottom: 3px; }
    .kpi strong { font-size: 1.04rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; }
    tr.pool-row { cursor: pointer; }
    tr.pool-row:hover { background: rgba(56, 189, 248, 0.08); }
    tr.pool-row.selected { background: rgba(16, 185, 129, 0.14); }
    .pos { color: var(--green); font-weight: 700; }
    .neg { color: var(--red); font-weight: 700; }
    .warn { color: var(--amber); font-weight: 700; }
    .muted { color: var(--muted); }
    .tag { display: inline-block; padding: 3px 8px; border-radius: 6px; font-size: 0.73rem; font-weight: 800; }
    .tag-CONSERVATIVE { background: rgba(16,185,129,0.16); color: var(--green); }
    .tag-BALANCED { background: rgba(56,189,248,0.16); color: var(--cyan); }
    .tag-AGGRESSIVE { background: rgba(239,68,68,0.16); color: var(--red); }
    .risk-list { margin: 8px 0 0; padding-left: 18px; color: #cbd5e1; font-size: 0.88rem; }
    .chart-box { background: #070b14; border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-bottom: 16px; }
    footer {
      margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--border);
      display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; font-size: 0.82rem; color: var(--muted);
    }
    footer a { color: #86efac; text-decoration: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">
        <img src="/icon.svg" alt="SolRange" />
        <span>SolRange</span>
      </div>
      <a class="cg-badge" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by Coingecko API</a>
    </header>

    <div class="hero">
      <h1>Solana CLMM LP Planner, 30-Day Range Backtester &amp; Slippage Monitor</h1>
      <p>Compare Raydium, Orca &amp; Meteora pools side-by-side, backtest concentrated price bands against real 30-day CoinGecko OHLCV history, and measure fee yield vs. impermanent loss.</p>
    </div>

    <div class="bar">
      <input id="mint-input" type="text" value="So11111111111111111111111111111111111111112" placeholder="Paste Solana token mint address..." />
      <button class="btn" onclick="loadPools()">Compare Pools</button>
      <button class="btn-sec" onclick="connectWalletSizing()">Size from Phantom / Solflare</button>
    </div>

    <div class="pills">
      <span class="muted" style="font-size:0.82rem">Presets:</span>
      <button class="btn-sec" onclick="pickMint('So11111111111111111111111111111111111111112')">SOL</button>
      <button class="btn-sec" onclick="pickMint('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')">JUP</button>
      <button class="btn-sec" onclick="pickMint('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')">BONK</button>
      <button class="btn-sec" onclick="pickMint('HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3')">PYTH</button>
      <button class="btn-sec" onclick="pickMint('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R')">RAY</button>
    </div>

    <div id="status" class="muted" style="margin-bottom:12px"></div>
    <div id="wallet-banner"></div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <h3 style="margin:0">1. Cross-DEX Pool Comparison &amp; Execution Slippage (Click a pool to simulate)</h3>
        <span class="muted" style="font-size:0.78rem">Data by Coingecko API</span>
      </div>
      <div style="overflow:auto">
        <table>
          <thead>
            <tr>
              <th>Pool / DEX</th>
              <th>Pool Price</th>
              <th>Global Basis</th>
              <th>TVL</th>
              <th>24h Volume</th>
              <th>Raw Fee APR</th>
              <th>Slippage (\$1k / \$10k / \$50k)</th>
            </tr>
          </thead>
          <tbody id="pools-tbody">
            <tr><td colspan="7" class="muted">Loading Solana pools...</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <h3 style="margin:0">2. Concentrated Liquidity (CLMM) Range Simulator &amp; 30-Day OHLCV Backtest</h3>
        <span id="sim-pool-label" class="muted" style="font-size:0.84rem">Select a pool above</span>
      </div>
      <div class="controls">
        <div class="ctrl">
          <label>Deposit Size (USD)</label>
          <input id="deposit-usd" type="number" min="10" step="100" value="5000" onchange="runSim()" />
        </div>
        <div class="ctrl">
          <label>CLMM Range Width</label>
          <select id="range-width" onchange="runSim()">
            <option value="5">±5% (Ultra Tight)</option>
            <option value="10">±10% (Tight)</option>
            <option value="15" selected>±15% (Balanced)</option>
            <option value="25">±25% (Wide)</option>
            <option value="40">±40% (Defensive)</option>
            <option value="0">Full Range (V2)</option>
          </select>
        </div>
        <div class="ctrl">
          <label>Holding Horizon</label>
          <select id="horizon-days" onchange="runSim()">
            <option value="7">7 Days</option>
            <option value="30" selected>30 Days</option>
            <option value="90">90 Days</option>
          </select>
        </div>
        <div class="ctrl" style="display:flex;align-items:end">
          <button class="btn" style="width:100%" onclick="runSim()">Recalculate</button>
        </div>
      </div>

      <div id="sim-root" class="muted">Select any pool above to run the 30-day OHLCV range backtest.</div>
    </div>

    <footer>
      <div>SolRange — Built for Solana × CoinGecko Long Tail Hackathon (Trading &amp; Financial Markets Track, Dec 2026).</div>
      <div><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by Coingecko API</a> · Solana Mainnet RPC</div>
    </footer>
  </div>

  <script>
    let currentPools = [];
    let selectedPoolAddr = null;

    function fmtUsd(v) {
      if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
      const sign = v < 0 ? "-" : "";
      const abs = Math.abs(v);
      if (abs >= 1e9) return sign + "$" + (abs / 1e9).toFixed(2) + "B";
      if (abs >= 1e6) return sign + "$" + (abs / 1e6).toFixed(2) + "M";
      if (abs >= 1e3) return sign + "$" + (abs / 1e3).toFixed(1) + "K";
      if (abs >= 1) return sign + "$" + abs.toFixed(2);
      return sign + "$" + abs.toFixed(5);
    }

    function fmtPrice(v) {
      if (!v || !Number.isFinite(v)) return "N/A";
      if (v >= 1) return "$" + v.toFixed(3);
      if (v >= 0.001) return "$" + v.toFixed(5);
      return "$" + v.toExponential(3);
    }

    function esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }

    function pickMint(mint) {
      document.getElementById("mint-input").value = mint;
      loadPools();
    }

    async function loadPools() {
      const mint = document.getElementById("mint-input").value.trim();
      const status = document.getElementById("status");
      status.textContent = "Fetching live Solana DEX pools & global CoinGecko reference price...";
      const res = await fetch("/api/pools?mint=" + encodeURIComponent(mint));
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || "Failed to load pools.";
        return;
      }
      status.textContent = "";
      currentPools = data.pools || [];
      renderPoolsTable();
      if (currentPools.length > 0) {
        selectPool(currentPools[0].address);
      }
    }

    function renderPoolsTable() {
      const tbody = document.getElementById("pools-tbody");
      if (!currentPools.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="muted">No Solana DEX pools found for this mint.</td></tr>';
        return;
      }
      tbody.innerHTML = currentPools.slice(0, 8).map(p => {
        const basisStr = p.basisBps === null ? "—" : (p.basisBps > 0 ? "+" : "") + p.basisBps + " bps";
        const basisCls = p.basisBps !== null && Math.abs(p.basisBps) >= 50 ? "warn" : "muted";
        return \`
          <tr class="pool-row \${p.address === selectedPoolAddr ? 'selected' : ''}" onclick="selectPool('\${esc(p.address)}')">
            <td><strong>\${esc(p.name)}</strong><div class="muted" style="font-size:0.74rem">\${esc(p.dex)} · \${(p.estimatedFeeTierBps/100).toFixed(2)}% fee</div></td>
            <td>\${fmtPrice(p.basePriceUsd)}</td>
            <td class="\${basisCls}">\${basisStr}</td>
            <td>\${fmtUsd(p.reserveUsd)}</td>
            <td>\${fmtUsd(p.volume24hUsd)}</td>
            <td class="pos">\${p.rawFeeAprPct.toFixed(1)}%</td>
            <td>\${(p.slippage1kBps/100).toFixed(2)}% / \${(p.slippage10kBps/100).toFixed(2)}% / \${(p.slippage50kBps/100).toFixed(2)}%</td>
          </tr>
        \`;
      }).join("");
    }

    function selectPool(addr) {
      selectedPoolAddr = addr;
      renderPoolsTable();
      runSim();
    }

    function renderChartSvg(candles, pLower, pUpper, p0) {
      if (!candles || candles.length < 2) return '<div class="muted">Insufficient OHLCV history for chart.</div>';
      const W = 760, H = 200, pad = 24;
      const prices = candles.flatMap(c => [c.low, c.high]);
      if (pLower > 0 && Number.isFinite(pUpper)) prices.push(pLower, pUpper);
      const minP = Math.min(...prices) * 0.97;
      const maxP = Math.max(...prices) * 1.03;
      const span = Math.max(maxP - minP, 1e-12);
      const x = i => pad + (i / (candles.length - 1)) * (W - pad * 2);
      const y = p => H - pad - ((p - minP) / span) * (H - pad * 2);

      const line = candles.map((c, i) => (i === 0 ? "M" : "L") + x(i).toFixed(1) + "," + y(c.close).toFixed(1)).join(" ");
      const bandTop = pLower > 0 && Number.isFinite(pUpper) ? y(pUpper) : pad;
      const bandBot = pLower > 0 && Number.isFinite(pUpper) ? y(pLower) : H - pad;
      const bandH = Math.max(2, bandBot - bandTop);

      return \`
        <svg viewBox="0 0 \${W} \${H}" style="width:100%;height:auto;display:block">
          <rect x="\${pad}" y="\${bandTop.toFixed(1)}" width="\${W - pad * 2}" height="\${bandH.toFixed(1)}" fill="rgba(16,185,129,0.14)" stroke="rgba(16,185,129,0.55)" stroke-dasharray="5 4" />
          <line x1="\${pad}" y1="\${y(p0).toFixed(1)}" x2="\${W - pad}" y2="\${y(p0).toFixed(1)}" stroke="rgba(56,189,248,0.5)" stroke-dasharray="3 3" />
          <path d="\${line}" fill="none" stroke="#38bdf8" stroke-width="2.5" />
          <text x="\${pad + 6}" y="\${Math.max(14, bandTop - 4).toFixed(1)}" fill="#86efac" font-size="11">Upper: \${fmtPrice(pUpper)}</text>
          <text x="\${pad + 6}" y="\${Math.min(H - 6, bandBot + 13).toFixed(1)}" fill="#86efac" font-size="11">Lower: \${pLower > 0 ? fmtPrice(pLower) : "0 (Full Range)"}</text>
          <text x="\${W - pad - 155}" y="16" fill="#94a3b8" font-size="11">30d OHLCV · Data by Coingecko API</text>
        </svg>
      \`;
    }

    async function runSim() {
      if (!selectedPoolAddr) return;
      const deposit = Number(document.getElementById("deposit-usd").value) || 5000;
      const width = Number(document.getElementById("range-width").value);
      const days = Number(document.getElementById("horizon-days").value) || 30;
      const root = document.getElementById("sim-root");
      root.innerHTML = '<div class="muted">Fetching 30-day CoinGecko OHLCV candles &amp; running CLMM simulation...</div>';
      const url = \`/api/simulate?pool=\${encodeURIComponent(selectedPoolAddr)}&deposit=\${deposit}&rangeWidthPct=\${width}&days=\${days}\`;
      const res = await fetch(url);
      const s = await res.json();
      if (!res.ok) {
        root.innerHTML = '<div class="neg">' + esc(s.error || "Simulation failed") + '</div>';
        return;
      }
      document.getElementById("sim-pool-label").textContent = s.pool.name + " (" + s.pool.dex + ")";
      const rows = (s.scenarios || []).map(sc => \`
        <tr>
          <td><strong>\${sc.movePct > 0 ? "+" : ""}\${sc.movePct}%</strong> (\${fmtPrice(sc.targetPrice)})</td>
          <td>\${sc.inRange ? '<span class="pos">In Range</span>' : '<span class="warn">Out of Range</span>'}</td>
          <td>\${fmtUsd(sc.hodlValueUsd)}</td>
          <td class="neg">\${sc.impermanentLossPct.toFixed(2)}% (\${fmtUsd(sc.impermanentLossUsd)})</td>
          <td class="pos">+\${fmtUsd(sc.estimatedFeesUsd)}</td>
          <td class="\${sc.netPnlVsHodlUsd >= 0 ? 'pos' : 'neg'}">\${sc.netPnlVsHodlUsd >= 0 ? '+' : ''}\${fmtUsd(sc.netPnlVsHodlUsd)}</td>
          <td><strong>\${fmtUsd(sc.netTotalValueUsd)}</strong></td>
        </tr>
      \`).join("");

      root.innerHTML = \`
        <div class="kpis">
          <div class="kpi"><label>Estimated Active APR</label><strong class="pos">\${s.estimatedActiveAprPct.toFixed(1)}%</strong></div>
          <div class="kpi"><label>Est. \${s.horizonDays}d Fee Income</label><strong class="pos">+\${fmtUsd(s.estimatedHorizonFeesUsd)}</strong></div>
          <div class="kpi"><label>30d Historical In-Range</label><strong>\${s.historicalInRangePct.toFixed(1)}% (\${s.historicalCandlesCount}d)</strong></div>
          <div class="kpi"><label>Capital Efficiency</label><strong>\${s.capitalEfficiencyX.toFixed(2)}x</strong></div>
          <div class="kpi"><label>30d Realized Vol</label><strong>\${s.realizedAnnualVolPct !== null ? s.realizedAnnualVolPct.toFixed(0) + "% ann." : "N/A"}</strong></div>
          <div class="kpi"><label>Risk Profile</label><span class="tag tag-\${esc(s.riskRating)}">\${esc(s.riskRating)}</span></div>
        </div>

        <div class="chart-box">
          \${renderChartSvg(s.candles, s.priceLower, s.priceUpper, s.pool.basePriceUsd)}
        </div>

        <div style="margin-bottom:14px">
          <strong>Risk &amp; Allocation Notes</strong> (Deposit split: \${s.baseAllocationPct.toFixed(1)}% \${esc(s.pool.baseSymbol)} / \${s.quoteAllocationPct.toFixed(1)}% \${esc(s.pool.quoteSymbol)}\${s.breakevenMovePct ? ' · Breakeven move ≈ ±' + s.breakevenMovePct + '%' : ''})
          <ul class="risk-list">\${(s.riskNotes || []).map(n => '<li>' + esc(n) + '</li>').join("")}</ul>
        </div>

        <div style="overflow:auto">
          <table>
            <thead>
              <tr>
                <th>Price Move</th>
                <th>Band Status</th>
                <th>HODL Value</th>
                <th>Concentrated IL</th>
                <th>Est. Fees (\${s.horizonDays}d)</th>
                <th>Net vs HODL</th>
                <th>Total LP Value</th>
              </tr>
            </thead>
            <tbody>\${rows}</tbody>
          </table>
        </div>
      \`;
    }

    async function connectWalletSizing() {
      const provider = window.phantom?.solana || window.solana;
      let addr = "";
      if (provider) {
        const resp = await provider.connect();
        addr = resp.publicKey.toString();
      } else {
        addr = prompt("Paste a Solana wallet address (read-only) to size your LP deposit:") || "";
      }
      if (!addr.trim()) return;
      const res = await fetch("/api/wallet-sizing?address=" + encodeURIComponent(addr.trim()));
      const w = await res.json();
      if (!res.ok) {
        alert(w.error || "Unable to read wallet balances.");
        return;
      }
      if (w.suggestedLpDepositUsd >= 10) {
        document.getElementById("deposit-usd").value = Math.round(w.suggestedLpDepositUsd);
        runSim();
      }
      document.getElementById("wallet-banner").innerHTML = \`
        <div class="card" style="padding:12px 16px;border-color:var(--cyan)">
          <strong>Wallet Connected (Read-Only):</strong> \${esc(w.wallet.slice(0, 6))}...\${esc(w.wallet.slice(-4))} ·
          \${w.solBalance.toFixed(3)} SOL + \${w.usdcBalance.toFixed(2)} USDC (Liquid: \${fmtUsd(w.totalLiquidUsd)} · Suggested LP size: \${fmtUsd(w.suggestedLpDepositUsd)})
        </div>
      \`;
    }

    loadPools();
  </script>
</body>
</html>`;
}
