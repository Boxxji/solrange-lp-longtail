import type {
  LpSimulationResult,
  OhlcvCandle,
  ScenarioPoint,
  SolanaPoolOverview,
} from "./types";

export function inferFeeTierBps(dex: string, poolName: string): number {
  const lowerDex = dex.toLowerCase();
  const lowerName = poolName.toLowerCase();
  const explicitMatch = lowerName.match(/(\d+(?:\.\d+)?)\s*%/);
  if (explicitMatch) {
    const bps = Math.round(Number(explicitMatch[1]) * 100);
    if (bps >= 1 && bps <= 500) return bps;
  }
  const stables = ["usdc", "usdt", "pyusd", "usdg", "usds"];
  const parts = lowerName.split("/").map((p) => p.trim().split(/\s+/)[0] ?? "");
  if (parts.length >= 2 && stables.includes(parts[0]) && stables.includes(parts[1])) {
    return 1; // 0.01% stable-stable tier
  }
  const isMajorSolStable =
    parts.length >= 2 &&
    ((parts[0] === "sol" && stables.includes(parts[1])) ||
      (stables.includes(parts[0]) && parts[1] === "sol"));
  if (isMajorSolStable) {
    if (lowerDex.includes("orca") || lowerDex.includes("raydium-clmm")) return 4; // 0.04% flagship SOL/USDC CLMM
    if (lowerDex.includes("meteora")) return 10; // 0.10% Meteora DLMM SOL/USDC
  }
  if (lowerDex.includes("orca")) return 30; // 0.30% Whirlpool standard
  if (lowerDex.includes("meteora")) return 20; // 0.20% Meteora DLMM standard
  if (lowerDex.includes("raydium-clmm")) return 25;
  if (lowerDex.includes("raydium")) return 25;
  if (lowerDex.includes("pumpswap")) return 25;
  return 30;
}

export function estimateSlippageBps(
  tradeUsd: number,
  reserveUsd: number,
  feeTierBps: number,
): number {
  if (reserveUsd <= 0 || tradeUsd <= 0) return 10_000;
  const sideReserve = reserveUsd / 2;
  const priceImpactPct = (tradeUsd / (sideReserve + tradeUsd)) * 100;
  return Math.round(priceImpactPct * 100 + feeTierBps);
}

export function computeBasisBps(
  poolPriceUsd: number,
  globalRefPriceUsd: number | null,
): number | null {
  if (!globalRefPriceUsd || globalRefPriceUsd <= 0 || poolPriceUsd <= 0) {
    return null;
  }
  return Math.round(((poolPriceUsd - globalRefPriceUsd) / globalRefPriceUsd) * 10_000);
}

export function computeRealizedAnnualVolPct(candles: OhlcvCandle[]): number | null {
  if (candles.length < 3) return null;
  const sorted = [...candles].sort((a, b) => a.timestampSec - b.timestampSec);
  const logReturns: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].close;
    const curr = sorted[i].close;
    if (prev > 0 && curr > 0) {
      logReturns.push(Math.log(curr / prev));
    }
  }
  if (logReturns.length < 2) return null;
  const mean = logReturns.reduce((s, r) => s + r, 0) / logReturns.length;
  const variance =
    logReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (logReturns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(365) * 100;
}

export function computeClmmPosition(params: {
  p0: number;
  pLower: number;
  pUpper: number;
  depositUsd: number;
  pTarget: number;
}): {
  capitalEfficiencyX: number;
  baseAllocationPct: number;
  quoteAllocationPct: number;
  hodlValueUsd: number;
  lpValueUsd: number;
  impermanentLossPct: number;
} {
  const { p0, pLower, pUpper, depositUsd, pTarget } = params;
  const sqrtP0 = Math.sqrt(p0);
  const sqrtPa = Math.sqrt(pLower);
  const sqrtPb = Math.sqrt(pUpper);

  // Full range when pLower == 0 or pUpper == Infinity
  if (pLower <= 0 || !Number.isFinite(pUpper)) {
    const k = pTarget / p0;
    const hodlValueUsd = depositUsd * 0.5 * (k + 1);
    const lpValueUsd = depositUsd * Math.sqrt(k);
    const impermanentLossPct = ((lpValueUsd - hodlValueUsd) / hodlValueUsd) * 100;
    return {
      capitalEfficiencyX: 1,
      baseAllocationPct: 50,
      quoteAllocationPct: 50,
      hodlValueUsd,
      lpValueUsd,
      impermanentLossPct,
    };
  }

  const denom = 2 * sqrtP0 - p0 / sqrtPb - sqrtPa;
  const L = depositUsd / denom;
  const x0 = L * (1 / sqrtP0 - 1 / sqrtPb);
  const y0 = L * (sqrtP0 - sqrtPa);
  const baseAllocationPct = ((x0 * p0) / depositUsd) * 100;
  const quoteAllocationPct = (y0 / depositUsd) * 100;
  const capitalEfficiencyX = (2 * sqrtP0) / denom;

  const hodlValueUsd = x0 * pTarget + y0;
  let lpValueUsd: number;
  if (pTarget <= pLower) {
    const xOut = L * (1 / sqrtPa - 1 / sqrtPb);
    lpValueUsd = xOut * pTarget;
  } else if (pTarget >= pUpper) {
    lpValueUsd = L * (sqrtPb - sqrtPa);
  } else {
    const sqrtP1 = Math.sqrt(pTarget);
    lpValueUsd = L * (2 * sqrtP1 - pTarget / sqrtPb - sqrtPa);
  }

  const impermanentLossPct =
    hodlValueUsd > 0 ? ((lpValueUsd - hodlValueUsd) / hodlValueUsd) * 100 : 0;

  return {
    capitalEfficiencyX,
    baseAllocationPct,
    quoteAllocationPct,
    hodlValueUsd,
    lpValueUsd,
    impermanentLossPct,
  };
}

export function simulateLpPosition(params: {
  pool: SolanaPoolOverview;
  candles: OhlcvCandle[];
  depositUsd: number;
  rangeWidthPct: number; // 0 = Full Range, else 2..80
  horizonDays: number;
  feeTierBps?: number;
  apiMode: string;
}): LpSimulationResult {
  const { pool, candles, depositUsd, horizonDays, apiMode } = params;
  const feeTierBps = params.feeTierBps ?? pool.estimatedFeeTierBps;
  const widthPct = params.rangeWidthPct <= 0 ? 0 : Math.min(85, Math.max(2, params.rangeWidthPct));
  const p0 = pool.basePriceUsd;

  const priceLower = widthPct === 0 ? 0 : p0 * (1 - widthPct / 100);
  const priceUpper = widthPct === 0 ? Number.POSITIVE_INFINITY : p0 * (1 + widthPct / 100);

  const sortedCandles = [...candles].sort((a, b) => a.timestampSec - b.timestampSec);
  const historicalMinPrice =
    sortedCandles.length > 0 ? Math.min(...sortedCandles.map((c) => c.low)) : null;
  const historicalMaxPrice =
    sortedCandles.length > 0 ? Math.max(...sortedCandles.map((c) => c.high)) : null;

  // Compute historical in-range fraction over the last N daily candles
  let historicalInRangePct = 100;
  if (widthPct > 0 && sortedCandles.length > 0) {
    let inRangeWeight = 0;
    for (const c of sortedCandles) {
      // If entire candle [low, high] stays inside [priceLower, priceUpper], full credit;
      // otherwise measure exact overlap fraction of the candle's high-low span.
      if (c.low >= priceLower && c.high <= priceUpper) {
        inRangeWeight += 1;
      } else if (c.high > priceLower && c.low < priceUpper) {
        const span = Math.max(c.high - c.low, 1e-12);
        const overlap = Math.min(c.high, priceUpper) - Math.max(c.low, priceLower);
        inRangeWeight += Math.max(0, Math.min(1, overlap / span));
      }
    }
    historicalInRangePct = (inRangeWeight / sortedCandles.length) * 100;
  }

  const realizedAnnualVolPct = computeRealizedAnnualVolPct(sortedCandles);

  const atSpot = computeClmmPosition({
    p0,
    pLower: priceLower,
    pUpper: priceUpper,
    depositUsd,
    pTarget: p0,
  });

  // Cap effective fee multiplier at 12x to avoid unrealistic narrow-tick extrapolation
  const effectiveMultiplier = Math.min(12, atSpot.capitalEfficiencyX);
  const dailyPoolFeesUsd = pool.volume24hUsd * (feeTierBps / 10_000);
  const baseDailyYieldRatio =
    pool.reserveUsd > 0 ? dailyPoolFeesUsd / (pool.reserveUsd + depositUsd) : 0;
  const inRangeFraction = historicalInRangePct / 100;
  const estimatedActiveAprPct =
    baseDailyYieldRatio * 365 * 100 * effectiveMultiplier * inRangeFraction;
  const estimatedHorizonFeesUsd =
    depositUsd * baseDailyYieldRatio * horizonDays * effectiveMultiplier * inRangeFraction;

  const moves = [-40, -25, -15, -5, 0, 5, 15, 25, 40];
  const scenarios: ScenarioPoint[] = moves.map((movePct) => {
    const targetPrice = p0 * (1 + movePct / 100);
    const inRange =
      widthPct === 0 || (targetPrice >= priceLower && targetPrice <= priceUpper);
    const res = computeClmmPosition({
      p0,
      pLower: priceLower,
      pUpper: priceUpper,
      depositUsd,
      pTarget: targetPrice,
    });
    // Adjust fee credit if target price drifts out of range (linear time-in-range approximation)
    const feeScale = inRange
      ? 1
      : widthPct > 0
        ? Math.max(0.15, Math.min(0.85, widthPct / Math.max(Math.abs(movePct), 1)))
        : 1;
    const scenarioFees = estimatedHorizonFeesUsd * feeScale;
    const ilUsd = res.lpValueUsd - res.hodlValueUsd;
    const netPnlVsHodlUsd = scenarioFees + ilUsd;
    return {
      movePct,
      targetPrice,
      inRange,
      hodlValueUsd: res.hodlValueUsd,
      lpValueWithoutFeesUsd: res.lpValueUsd,
      impermanentLossPct: res.impermanentLossPct,
      impermanentLossUsd: ilUsd,
      estimatedFeesUsd: scenarioFees,
      netPnlVsHodlUsd,
      netTotalValueUsd: res.lpValueUsd + scenarioFees,
    };
  });

  // Approximate symmetrical breakeven move where |IL| == estimatedHorizonFeesUsd
  let breakevenMovePct: number | null = null;
  for (let m = 1; m <= 95; m += 1) {
    const res = computeClmmPosition({
      p0,
      pLower: priceLower,
      pUpper: priceUpper,
      depositUsd,
      pTarget: p0 * (1 + m / 100),
    });
    const ilAbs = Math.abs(res.lpValueUsd - res.hodlValueUsd);
    if (ilAbs >= estimatedHorizonFeesUsd) {
      breakevenMovePct = m;
      break;
    }
  }

  const riskNotes: string[] = [];
  if (widthPct > 0 && historicalInRangePct < 55) {
    riskNotes.push(
      `Tight range: only ${historicalInRangePct.toFixed(0)}% of the last ${sortedCandles.length} daily candles stayed inside ±${widthPct}%. Expect frequent rebalancing.`,
    );
  }
  if (realizedAnnualVolPct !== null && realizedAnnualVolPct > 90) {
    riskNotes.push(
      `High 30d realized volatility (${realizedAnnualVolPct.toFixed(0)}% annualized) increases impermanent loss risk on narrow bands.`,
    );
  }
  if (pool.reserveUsd < 250_000) {
    riskNotes.push(
      `Smaller pool TVL ($${Math.round(pool.reserveUsd).toLocaleString()}): your deposit adds meaningful share, and exit slippage on $10k is ${(pool.slippage10kBps / 100).toFixed(2)}%.`,
    );
  }
  if (pool.basisBps !== null && Math.abs(pool.basisBps) >= 50) {
    riskNotes.push(
      `Pool price diverges ${pool.basisBps > 0 ? "+" : ""}${pool.basisBps} bps from CoinGecko global reference — watch for arbitrage rebalancing immediately after deposit.`,
    );
  }
  if (riskNotes.length === 0) {
    riskNotes.push(
      `Balanced parameters: ${historicalInRangePct.toFixed(0)}% historical time-in-range with ${effectiveMultiplier.toFixed(2)}x CLMM capital efficiency.`,
    );
  }

  const riskRating: LpSimulationResult["riskRating"] =
    widthPct === 0 || (historicalInRangePct >= 80 && pool.reserveUsd >= 500_000)
      ? "CONSERVATIVE"
      : historicalInRangePct < 55 || pool.reserveUsd < 100_000
        ? "AGGRESSIVE"
        : "BALANCED";

  return {
    pool,
    depositUsd,
    rangeWidthPct: widthPct,
    horizonDays,
    feeTierBps,
    priceLower,
    priceUpper: Number.isFinite(priceUpper) ? priceUpper : p0 * 1000,
    capitalEfficiencyX: effectiveMultiplier,
    baseAllocationPct: atSpot.baseAllocationPct,
    quoteAllocationPct: atSpot.quoteAllocationPct,
    historicalCandlesCount: sortedCandles.length,
    historicalInRangePct,
    realizedAnnualVolPct,
    historicalMinPrice,
    historicalMaxPrice,
    estimatedActiveAprPct,
    estimatedHorizonFeesUsd,
    breakevenMovePct,
    riskRating,
    riskNotes,
    scenarios,
    candles: sortedCandles,
    attribution: {
      text: "Data by Coingecko API",
      url: "https://www.coingecko.com/en/api",
      apiMode,
    },
  };
}
