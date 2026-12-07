import { describe, expect, it } from "vitest";
import { handleRequest } from "../src/index";
import {
  computeBasisBps,
  computeClmmPosition,
  computeRealizedAnnualVolPct,
  estimateSlippageBps,
  simulateLpPosition,
} from "../src/math";
import type { OhlcvCandle, SolanaPoolOverview } from "../src/types";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const SAMPLE_POOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

function makePool(overrides: Partial<SolanaPoolOverview> = {}): SolanaPoolOverview {
  return {
    address: SAMPLE_POOL,
    name: "SOL / USDC",
    dex: "orca",
    baseSymbol: "SOL",
    quoteSymbol: "USDC",
    baseMint: SOL_MINT,
    basePriceUsd: 100,
    reserveUsd: 10_000_000,
    volume24hUsd: 20_000_000,
    estimatedFeeTierBps: 30,
    rawFeeAprPct: 219,
    createdAt: "2023-01-01T00:00:00Z",
    priceChange24hPct: 1.5,
    slippage1kBps: 32,
    slippage10kBps: 50,
    slippage50kBps: 129,
    globalRefPriceUsd: 100,
    basisBps: 0,
    ...overrides,
  };
}

function makeStableCandles(count = 30, price = 100, swing = 5): OhlcvCandle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = price + Math.sin(i / 2) * swing;
    return {
      timestampSec: 1_794_000_000 + i * 86_400,
      open: close - 1,
      high: close + 2,
      low: close - 2,
      close,
      volumeUsd: 15_000_000,
    };
  });
}

describe("SolRange CLMM & Execution Mathematics", () => {
  it("computes exact 0% IL at spot and negative concentrated IL on price move", () => {
    const atSpot = computeClmmPosition({
      p0: 100,
      pLower: 85,
      pUpper: 115,
      depositUsd: 10_000,
      pTarget: 100,
    });
    expect(atSpot.impermanentLossPct).toBeCloseTo(0, 6);
    expect(atSpot.capitalEfficiencyX).toBeGreaterThan(10);
    expect(atSpot.baseAllocationPct + atSpot.quoteAllocationPct).toBeCloseTo(100, 6);

    const movedUp = computeClmmPosition({
      p0: 100,
      pLower: 85,
      pUpper: 115,
      depositUsd: 10_000,
      pTarget: 120,
    });
    // Out of upper range: strictly negative IL vs HODL, steeper than full-range IL
    const fullRangeUp = computeClmmPosition({
      p0: 100,
      pLower: 0,
      pUpper: Number.POSITIVE_INFINITY,
      depositUsd: 10_000,
      pTarget: 120,
    });
    expect(movedUp.impermanentLossPct).toBeLessThan(fullRangeUp.impermanentLossPct);
    expect(fullRangeUp.impermanentLossPct).toBeLessThan(0);
  });

  it("computes exact full-range Uniswap v2 IL formula (-5.72% on 2x move)", () => {
    const doubled = computeClmmPosition({
      p0: 100,
      pLower: 0,
      pUpper: Number.POSITIVE_INFINITY,
      depositUsd: 10_000,
      pTarget: 200,
    });
    // 2*sqrt(2)/(1+2) - 1 = -0.057190958... => -5.719%
    expect(doubled.impermanentLossPct).toBeCloseTo(-5.719, 2);
  });

  it("computes slippage, global reference basis, and realized annual volatility", () => {
    expect(estimateSlippageBps(10_000, 1_000_000, 30)).toBe(226);
    expect(computeBasisBps(100.5, 100)).toBe(50);
    expect(computeBasisBps(99.0, 100)).toBe(-100);
    const vol = computeRealizedAnnualVolPct(makeStableCandles(30, 100, 6));
    expect(vol).not.toBeNull();
    expect(vol!).toBeGreaterThan(20);
  });

  it("backtests 30d OHLCV in-range percentage and flags tight out-of-range bands", () => {
    const candles = makeStableCandles(30, 100, 18); // ranges ~80..120
    const tightSim = simulateLpPosition({
      pool: makePool(),
      candles,
      depositUsd: 5000,
      rangeWidthPct: 5,
      horizonDays: 30,
      apiMode: "coingecko_geckoterminal_public",
    });
    const wideSim = simulateLpPosition({
      pool: makePool(),
      candles,
      depositUsd: 5000,
      rangeWidthPct: 35,
      horizonDays: 30,
      apiMode: "coingecko_geckoterminal_public",
    });
    expect(tightSim.historicalInRangePct).toBeLessThan(wideSim.historicalInRangePct);
    expect(wideSim.historicalInRangePct).toBeCloseTo(100, 1);
    expect(tightSim.riskRating).toBe("AGGRESSIVE");
    expect(wideSim.riskRating).toBe("CONSERVATIVE");
    expect(wideSim.attribution.text).toBe("Data by Coingecko API");
  });
});

describe("SolRange Worker HTTP Routes", () => {
  const mockFetcher: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes(`/pools/${SAMPLE_POOL}/ohlcv/day`)) {
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              ohlcv_list: makeStableCandles(15, 100, 5).map((c) => [
                c.timestampSec,
                c.open,
                c.high,
                c.low,
                c.close,
                c.volumeUsd,
              ]),
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes(`/pools/${SAMPLE_POOL}`)) {
      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              address: SAMPLE_POOL,
              name: "SOL / USDC",
              base_token_price_usd: "100",
              reserve_in_usd: "10000000",
              volume_usd: { h24: "20000000" },
              price_change_percentage: { h24: "1.2" },
              pool_created_at: "2023-01-01T00:00:00Z",
            },
            relationships: {
              dex: { data: { id: "orca" } },
              base_token: { data: { id: `solana_${SOL_MINT}` } },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ error: "not mocked" }), { status: 404 });
  };

  it("renders HTML UI with Data by Coingecko API attribution and runs /api/simulate", async () => {
    const htmlRes = await handleRequest(new Request("https://solrange.example.dev/"), {}, mockFetcher);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain("Data by Coingecko API");

    const simRes = await handleRequest(
      new Request(`https://solrange.example.dev/api/simulate?pool=${SAMPLE_POOL}&deposit=5000&rangeWidthPct=15&days=30`),
      {},
      mockFetcher,
    );
    expect(simRes.status).toBe(200);
    const body = (await simRes.json()) as {
      estimatedActiveAprPct: number;
      scenarios: unknown[];
      attribution: { text: string };
    };
    expect(body.estimatedActiveAprPct).toBeGreaterThan(0);
    expect(body.scenarios.length).toBe(9);
    expect(body.attribution.text).toBe("Data by Coingecko API");
  });

  it("recovers gracefully with HTTP 200 on /api/pools and /api/simulate when public GeckoTerminal returns 429", async () => {
    const rateLimitedFetcher: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.geckoterminal.com")) {
        return new Response(JSON.stringify({ error: "rate limited" }), { status: 429 });
      }
      if (url.includes("api.dexscreener.com/tokens/v1/solana/")) {
        return new Response(
          JSON.stringify([
            {
              chainId: "solana",
              dexId: "orca",
              pairAddress: SAMPLE_POOL,
              baseToken: { address: SOL_MINT, name: "Wrapped SOL", symbol: "SOL" },
              quoteToken: { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", name: "USD Coin", symbol: "USDC" },
              priceUsd: "150",
              liquidity: { usd: 14_000_000 },
              volume: { h24: 60_000_000 },
              priceChange: { h24: 1.5 },
              pairCreatedAt: Date.now() - 200 * 86_400_000,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("api.dexscreener.com/latest/dex/pairs/solana/")) {
        return new Response(
          JSON.stringify({
            pair: {
              chainId: "solana",
              dexId: "orca",
              pairAddress: SAMPLE_POOL,
              baseToken: { address: SOL_MINT, name: "Wrapped SOL", symbol: "SOL" },
              quoteToken: { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", name: "USD Coin", symbol: "USDC" },
              priceUsd: "150",
              liquidity: { usd: 14_000_000 },
              volume: { h24: 60_000_000 },
              priceChange: { h24: 1.5 },
              pairCreatedAt: Date.now() - 200 * 86_400_000,
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/simple/token_price/solana")) {
        return new Response(JSON.stringify({ [SOL_MINT]: { usd: 150.1 } }), { status: 200 });
      }
      if (url.includes("/market_chart")) {
        const now = Date.now();
        const prices = Array.from({ length: 15 }, (_, i) => [
          now - (15 - i) * 86_400_000,
          145 + (i % 5) * 2,
        ]);
        return new Response(JSON.stringify({ prices }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "not mocked" }), { status: 404 });
    };

    const poolsRes = await handleRequest(
      new Request(`https://solrange.example.dev/api/pools?mint=${SOL_MINT}`),
      {},
      rateLimitedFetcher,
    );
    expect(poolsRes.status).toBe(200);
    const poolsBody = (await poolsRes.json()) as {
      pools: SolanaPoolOverview[];
      apiMode: string;
      attribution: { text: string };
    };
    expect(poolsBody.pools.length).toBe(1);
    expect(poolsBody.apiMode).toBe("coingecko_api_v3_plus_dex_fallback");
    expect(poolsBody.attribution.text).toBe("Data by Coingecko API");

    const simRes = await handleRequest(
      new Request(`https://solrange.example.dev/api/simulate?pool=${SAMPLE_POOL}&deposit=5000&rangeWidthPct=15&days=30`),
      {},
      rateLimitedFetcher,
    );
    expect(simRes.status).toBe(200);
    const simBody = (await simRes.json()) as {
      historicalCandlesCount: number;
      attribution: { apiMode: string; text: string };
    };
    expect(simBody.historicalCandlesCount).toBeGreaterThanOrEqual(10);
    expect(simBody.attribution.text).toBe("Data by Coingecko API");
  });
});

describe.runIf(process.env.LIVE_E2E === "1")("Live Solana CoinGecko OHLCV E2E", () => {
  it("compares live SOL pools and simulates a 30-day OHLCV range on Raydium/Orca", async () => {
    const poolsRes = await handleRequest(
      new Request(`https://solrange-lp-longtail.boxxon.workers.dev/api/pools?mint=${SOL_MINT}`),
      {},
    );
    expect(poolsRes.status).toBe(200);
    const poolsBody = (await poolsRes.json()) as { pools: SolanaPoolOverview[] };
    expect(poolsBody.pools.length).toBeGreaterThan(0);
    const topPool = poolsBody.pools[0];

    const simRes = await handleRequest(
      new Request(
        `https://solrange-lp-longtail.boxxon.workers.dev/api/simulate?pool=${topPool.address}&deposit=5000&rangeWidthPct=15&days=30`,
      ),
      {},
    );
    expect(simRes.status).toBe(200);
    const sim = (await simRes.json()) as {
      historicalCandlesCount: number;
      historicalInRangePct: number;
      estimatedActiveAprPct: number;
      realizedAnnualVolPct: number | null;
      attribution: { text: string };
    };
    console.log(
      `[LIVE SOLRANGE] pool=${topPool.name} (${topPool.dex}) candles=${sim.historicalCandlesCount} inRange=${sim.historicalInRangePct.toFixed(1)}% activeAPR=${sim.estimatedActiveAprPct.toFixed(1)}% vol=${sim.realizedAnnualVolPct?.toFixed(0)}%`,
    );
    expect(sim.historicalCandlesCount).toBeGreaterThanOrEqual(7);
    expect(sim.attribution.text).toBe("Data by Coingecko API");
  });
});
