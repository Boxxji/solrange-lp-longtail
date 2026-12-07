import { computeBasisBps, estimateSlippageBps, inferFeeTierBps } from "./math";
import type { Env, OhlcvCandle, SolanaPoolOverview } from "./types";

function parseNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const UA = "SolRange/1.0 (+https://github.com/Boxxji/solrange-lp-longtail)";

function getOnchainConfig(env: Env): {
  baseUrl: string;
  headers: Record<string, string>;
  mode: string;
} {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (apiKey) {
    const proBase = (
      env.COINGECKO_PRO_BASE || "https://pro-api.coingecko.com/api/v3"
    ).replace(/\/$/, "");
    return {
      baseUrl: `${proBase}/onchain`,
      headers: {
        Accept: "application/json",
        "User-Agent": UA,
        "x-cg-pro-api-key": apiKey,
      },
      mode: "coingecko_pro_onchain",
    };
  }
  const pubBase = (
    env.COINGECKO_ONCHAIN_PUBLIC_BASE || "https://api.geckoterminal.com/api/v2"
  ).replace(/\/$/, "");
  return {
    baseUrl: pubBase,
    headers: { Accept: "application/json;version=20230302", "User-Agent": UA },
    mode: "coingecko_geckoterminal_public",
  };
}

function getCoinGeckoV3Headers(env: Env): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": UA };
  const proKey = env.COINGECKO_API_KEY?.trim();
  const demoKey = env.COINGECKO_DEMO_API_KEY?.trim();
  if (proKey) headers["x-cg-pro-api-key"] = proKey;
  else if (demoKey) headers["x-cg-demo-api-key"] = demoKey;
  return headers;
}

export async function fetchGlobalCoinPriceUsd(
  coingeckoCoinId: string | null,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<number | null> {
  if (!coingeckoCoinId) return null;
  const apiKey = env.COINGECKO_API_KEY?.trim();
  const base = apiKey
    ? (env.COINGECKO_PRO_BASE || "https://pro-api.coingecko.com/api/v3").replace(
        /\/$/,
        "",
      )
    : (env.COINGECKO_API_BASE || "https://api.coingecko.com/api/v3").replace(
        /\/$/,
        "",
      );
  const headers = getCoinGeckoV3Headers(env);

  try {
    const res = await fetcher(
      `${base}/simple/price?ids=${encodeURIComponent(coingeckoCoinId)}&vs_currencies=usd`,
      { headers },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, { usd?: number }>;
    return parseNum(json[coingeckoCoinId]?.usd);
  } catch {
    return null;
  }
}

async function fetchWithEdgeCacheAndRetry(
  url: string,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  ttlSeconds = 120,
): Promise<Response> {
  const useDefaultFetcher = fetcher === fetch;
  const edgeCache =
    useDefaultFetcher &&
    typeof caches !== "undefined" &&
    "default" in caches
      ? (caches as unknown as { default: Cache }).default
      : null;

  const cacheReq = edgeCache
    ? new Request(url, { method: "GET", headers: { Accept: headers.Accept ?? "application/json" } })
    : null;

  if (edgeCache && cacheReq) {
    try {
      const cached = await edgeCache.match(cacheReq);
      if (cached) return cached;
    } catch {
      // Ignore cache errors outside Workers runtime.
    }
  }

  let res = await fetcher(url, { headers });
  if (res.status === 429 || res.status === 503) {
    await new Promise((r) => setTimeout(r, 300));
    res = await fetcher(url, { headers });
  }

  if (edgeCache && cacheReq && res.ok) {
    try {
      const toCache = new Response(res.clone().body, {
        status: res.status,
        headers: {
          "content-type": res.headers.get("content-type") ?? "application/json",
          "cache-control": `public, max-age=${ttlSeconds}`,
        },
      });
      await edgeCache.put(cacheReq, toCache);
    } catch {
      // Ignore cache write errors.
    }
  }
  return res;
}

function buildDailyCandlesFromPrices(prices: number[][], limitDays: number): OhlcvCandle[] {
  const buckets = new Map<number, number[]>();
  for (const row of prices) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const tsMs = Number(row[0]);
    const price = Number(row[1]);
    if (!Number.isFinite(tsMs) || !Number.isFinite(price) || price <= 0) continue;
    const daySec = Math.floor(tsMs / 86_400_000) * 86_400;
    const arr = buckets.get(daySec) ?? [];
    arr.push(price);
    buckets.set(daySec, arr);
  }
  const candles: OhlcvCandle[] = [];
  for (const [daySec, arr] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
    candles.push({
      timestampSec: daySec,
      open: arr[0],
      high: Math.max(...arr),
      low: Math.min(...arr),
      close: arr[arr.length - 1],
      volumeUsd: 0,
    });
  }
  return candles.slice(-limitDays);
}

const KRAKEN_PAIRS: Record<string, string> = {
  SOL: "SOLUSD",
  WSOL: "SOLUSD",
  JUP: "JUPUSD",
  BONK: "BONKUSD",
  RAY: "RAYUSD",
  WIF: "WIFUSD",
  JTO: "JTOUSD",
  PYTH: "PYTHUSD",
  USDC: "USDCUSD",
};

async function fetchKrakenDailyOhlc(
  symbol: string,
  fetcher: typeof fetch,
  limitDays: number,
): Promise<OhlcvCandle[]> {
  const pair = KRAKEN_PAIRS[symbol.toUpperCase()];
  if (!pair) return [];
  try {
    const res = await fetchWithEdgeCacheAndRetry(
      `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=1440`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      300,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { result?: Record<string, unknown> };
    const key = Object.keys(json.result ?? {}).find((k) => k !== "last");
    if (!key) return [];
    const rows = json.result?.[key];
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r): r is unknown[] => Array.isArray(r) && r.length >= 7)
      .slice(-limitDays)
      .map((r) => ({
        timestampSec: Number(r[0]),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volumeUsd: Number(r[6]) * Number(r[4]),
      }))
      .filter((c) => Number.isFinite(c.close) && c.close > 0);
  } catch {
    return [];
  }
}

async function fetchRaydiumPoolsFallback(
  mint: string,
  fetcher: typeof fetch,
): Promise<{
  tokenSymbol: string;
  tokenName: string;
  coingeckoCoinId: string | null;
  globalRefPriceUsd: number | null;
  pools: SolanaPoolOverview[];
  apiMode: string;
} | null> {
  const [priceRes, poolsRes] = await Promise.all([
    fetchWithEdgeCacheAndRetry(
      `https://api-v3.raydium.io/mint/price?mints=${encodeURIComponent(mint)}`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      60,
    ).catch(() => null),
    fetchWithEdgeCacheAndRetry(
      `https://api-v3.raydium.io/pools/info/mint?mint1=${encodeURIComponent(mint)}&poolType=all&poolSortField=volume24h&sortType=desc&pageSize=12&page=1`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      90,
    ).catch(() => null),
  ]);

  let refPrice: number | null = null;
  if (priceRes && priceRes.ok) {
    try {
      const pj = (await priceRes.json()) as { data?: Record<string, string | number> };
      refPrice = parseNum(pj.data?.[mint]);
    } catch {
      refPrice = null;
    }
  }

  let rawPools: Array<Record<string, unknown>> = [];
  if (poolsRes && poolsRes.ok) {
    try {
      const lj = (await poolsRes.json()) as {
        data?: { data?: Array<Record<string, unknown>> };
      };
      if (Array.isArray(lj.data?.data)) rawPools = lj.data.data;
    } catch {
      rawPools = [];
    }
  }
  if (rawPools.length === 0) return null;

  let tokenSymbol = "TOKEN";
  let tokenName = "Solana Token";
  const pools: SolanaPoolOverview[] = [];

  for (const p of rawPools) {
    const mintA = (p.mintA ?? {}) as Record<string, unknown>;
    const mintB = (p.mintB ?? {}) as Record<string, unknown>;
    const addr = String(p.id ?? "");
    if (!addr) continue;
    const mintAAddr = String(mintA.address ?? "");
    const mintBAddr = String(mintB.address ?? "");
    const matched = mintAAddr === mint ? mintA : mintBAddr === mint ? mintB : null;
    if (matched) {
      const sym = String(matched.symbol ?? tokenSymbol);
      tokenSymbol = sym === "WSOL" ? "SOL" : sym;
      tokenName = String(matched.name ?? tokenName);
    }
    const baseSym = String(mintA.symbol ?? "BASE") === "WSOL" ? "SOL" : String(mintA.symbol ?? "BASE");
    const quoteSym = String(mintB.symbol ?? "USDC") === "WSOL" ? "SOL" : String(mintB.symbol ?? "USDC");
    const name = `${baseSym} / ${quoteSym}`;
    const dex = String(p.type ?? "").toLowerCase().includes("concentrated")
      ? "raydium-clmm"
      : "raydium";
    const tvl = parseNum(p.tvl) ?? 0;
    const day = (p.day ?? {}) as Record<string, unknown>;
    const vol24 = parseNum(day.volume) ?? 0;
    const rawFeeRate = parseNum(p.feeRate);
    const feeTierBps =
      rawFeeRate !== null && rawFeeRate > 0
        ? Math.max(1, Math.round(rawFeeRate * 10_000))
        : inferFeeTierBps(dex, name);
    const basePriceUsd =
      mintAAddr === mint && refPrice ? refPrice : parseNum(p.price) ?? refPrice ?? 0;
    const rawFeeAprPct =
      tvl > 0 ? ((vol24 * (feeTierBps / 10_000) * 365) / tvl) * 100 : 0;

    pools.push({
      address: addr,
      name,
      dex,
      baseSymbol: baseSym,
      quoteSymbol: quoteSym,
      baseMint: mintAAddr,
      basePriceUsd,
      reserveUsd: tvl,
      volume24hUsd: vol24,
      estimatedFeeTierBps: feeTierBps,
      rawFeeAprPct,
      createdAt: null,
      priceChange24hPct: null,
      slippage1kBps: estimateSlippageBps(1_000, tvl, feeTierBps),
      slippage10kBps: estimateSlippageBps(10_000, tvl, feeTierBps),
      slippage50kBps: estimateSlippageBps(50_000, tvl, feeTierBps),
      globalRefPriceUsd: mintAAddr === mint ? refPrice : null,
      basisBps: mintAAddr === mint ? computeBasisBps(basePriceUsd, refPrice) : null,
    });
  }

  let filtered = pools.filter((p) => p.reserveUsd >= 1_000);
  if (filtered.length === 0) filtered = pools;
  const qualityScore = (p: SolanaPoolOverview): number => {
    const tvlVol = Math.sqrt(Math.max(p.reserveUsd, 0) * Math.max(p.volume24hUsd, 1));
    return p.baseMint === mint ? tvlVol * 100 : tvlVol;
  };
  filtered.sort((a, b) => qualityScore(b) - qualityScore(a));

  return {
    tokenSymbol,
    tokenName,
    coingeckoCoinId: null,
    globalRefPriceUsd: refPrice,
    pools: filtered.slice(0, 12),
    apiMode: "raydium_v3_fallback",
  };
}

async function fetchPoolsFallbackOn429(
  mint: string,
  env: Env,
  fetcher: typeof fetch,
): Promise<{
  tokenSymbol: string;
  tokenName: string;
  coingeckoCoinId: string | null;
  globalRefPriceUsd: number | null;
  pools: SolanaPoolOverview[];
  apiMode: string;
} | null> {
  const cgBase = (env.COINGECKO_API_BASE || "https://api.coingecko.com/api/v3").replace(/\/$/, "");
  const [dexRes, cgPriceRes] = await Promise.all([
    fetchWithEdgeCacheAndRetry(
      `https://api.dexscreener.com/tokens/v1/solana/${encodeURIComponent(mint)}`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      90,
    ).catch(() => null),
    fetchWithEdgeCacheAndRetry(
      `${cgBase}/simple/token_price/solana?contract_addresses=${encodeURIComponent(mint)}&vs_currencies=usd`,
      getCoinGeckoV3Headers(env),
      fetcher,
      120,
    ).catch(() => null),
  ]);

  let globalRefPriceUsd: number | null = null;
  if (cgPriceRes && cgPriceRes.ok) {
    try {
      const pJson = (await cgPriceRes.json()) as Record<string, { usd?: number }>;
      globalRefPriceUsd =
        parseNum(pJson[mint]?.usd) ?? parseNum(pJson[mint.toLowerCase()]?.usd);
    } catch {
      globalRefPriceUsd = null;
    }
  }

  let dexPairs: Array<Record<string, unknown>> = [];
  if (dexRes && dexRes.ok) {
    try {
      const parsed = await dexRes.json();
      if (Array.isArray(parsed)) {
        dexPairs = parsed.filter(
          (p): p is Record<string, unknown> =>
            Boolean(p) && typeof p === "object" && (p as Record<string, unknown>).chainId === "solana",
        );
      }
    } catch {
      dexPairs = [];
    }
  }
  if (dexPairs.length === 0) {
    return fetchRaydiumPoolsFallback(mint, fetcher);
  }

  let tokenSymbol = "TOKEN";
  let tokenName = "Solana Token";
  const pools: SolanaPoolOverview[] = [];
  for (const p of dexPairs) {
    const base = (p.baseToken ?? {}) as Record<string, unknown>;
    const quote = (p.quoteToken ?? {}) as Record<string, unknown>;
    const liq = (p.liquidity ?? {}) as Record<string, unknown>;
    const vol = (p.volume ?? {}) as Record<string, unknown>;
    const chg = (p.priceChange ?? {}) as Record<string, unknown>;
    const baseMint = String(base.address ?? "");
    if (baseMint === mint) {
      tokenSymbol = String(base.symbol ?? tokenSymbol);
      tokenName = String(base.name ?? tokenName);
    }
    const address = String(p.pairAddress ?? "");
    if (!address) continue;
    const dex = String(p.dexId ?? "solana-dex");
    const baseSymbol = String(base.symbol ?? "BASE");
    const quoteSymbol = String(quote.symbol ?? "USDC");
    const name = `${baseSymbol} / ${quoteSymbol}`;
    const basePriceUsd = parseNum(p.priceUsd) ?? globalRefPriceUsd ?? 0;
    const reserveUsd = parseNum(liq.usd) ?? 0;
    const volume24hUsd = parseNum(vol.h24) ?? 0;
    const feeTierBps = inferFeeTierBps(dex, name);
    const rawFeeAprPct =
      reserveUsd > 0 ? ((volume24hUsd * (feeTierBps / 10_000) * 365) / reserveUsd) * 100 : 0;
    const createdMs = parseNum(p.pairCreatedAt);

    pools.push({
      address,
      name,
      dex,
      baseSymbol,
      quoteSymbol,
      baseMint,
      basePriceUsd,
      reserveUsd,
      volume24hUsd,
      estimatedFeeTierBps: feeTierBps,
      rawFeeAprPct,
      createdAt: createdMs ? new Date(createdMs).toISOString() : null,
      priceChange24hPct: parseNum(chg.h24),
      slippage1kBps: estimateSlippageBps(1_000, reserveUsd, feeTierBps),
      slippage10kBps: estimateSlippageBps(10_000, reserveUsd, feeTierBps),
      slippage50kBps: estimateSlippageBps(50_000, reserveUsd, feeTierBps),
      globalRefPriceUsd: baseMint === mint ? globalRefPriceUsd : null,
      basisBps: baseMint === mint ? computeBasisBps(basePriceUsd, globalRefPriceUsd) : null,
    });
  }

  let filtered = pools.filter((p) => p.reserveUsd >= 1_000);
  if (filtered.length === 0) filtered = pools;
  const qualityScore = (p: SolanaPoolOverview): number => {
    const tvlVol = Math.sqrt(Math.max(p.reserveUsd, 0) * Math.max(p.volume24hUsd, 1));
    return p.baseMint === mint ? tvlVol * 100 : tvlVol;
  };
  filtered.sort((a, b) => qualityScore(b) - qualityScore(a));

  return {
    tokenSymbol,
    tokenName,
    coingeckoCoinId: null,
    globalRefPriceUsd,
    pools: filtered.slice(0, 12),
    apiMode: "coingecko_api_v3_plus_dex_fallback",
  };
}

async function fetchPoolAndOhlcvFallbackOn429(
  poolAddress: string,
  env: Env,
  fetcher: typeof fetch,
  limitDays: number,
): Promise<{ pool: SolanaPoolOverview; candles: OhlcvCandle[]; apiMode: string } | null> {
  const cgBase = (env.COINGECKO_API_BASE || "https://api.coingecko.com/api/v3").replace(/\/$/, "");
  const [dexRes, rayRes] = await Promise.all([
    fetchWithEdgeCacheAndRetry(
      `https://api.dexscreener.com/latest/dex/pairs/solana/${encodeURIComponent(poolAddress)}`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      90,
    ).catch(() => null),
    fetchWithEdgeCacheAndRetry(
      `https://api-v3.raydium.io/pools/info/ids?ids=${encodeURIComponent(poolAddress)}`,
      { Accept: "application/json", "User-Agent": UA },
      fetcher,
      90,
    ).catch(() => null),
  ]);

  let pool: SolanaPoolOverview | null = null;
  let apiMode = "coingecko_api_v3_plus_dex_fallback";

  if (dexRes && dexRes.ok) {
    try {
      const dexJson = (await dexRes.json()) as {
        pair?: Record<string, unknown>;
        pairs?: Array<Record<string, unknown>>;
      };
      const p = dexJson.pair ?? dexJson.pairs?.[0];
      if (p) {
        const base = (p.baseToken ?? {}) as Record<string, unknown>;
        const quote = (p.quoteToken ?? {}) as Record<string, unknown>;
        const liq = (p.liquidity ?? {}) as Record<string, unknown>;
        const vol = (p.volume ?? {}) as Record<string, unknown>;
        const chg = (p.priceChange ?? {}) as Record<string, unknown>;
        const baseMint = String(base.address ?? "");
        const dex = String(p.dexId ?? "solana-dex");
        const baseSymbol = String(base.symbol ?? "BASE");
        const quoteSymbol = String(quote.symbol ?? "USDC");
        const name = `${baseSymbol} / ${quoteSymbol}`;
        const basePriceUsd = parseNum(p.priceUsd) ?? 0;
        const reserveUsd = parseNum(liq.usd) ?? 0;
        const volume24hUsd = parseNum(vol.h24) ?? 0;
        const feeTierBps = inferFeeTierBps(dex, name);
        const rawFeeAprPct =
          reserveUsd > 0 ? ((volume24hUsd * (feeTierBps / 10_000) * 365) / reserveUsd) * 100 : 0;
        const createdMs = parseNum(p.pairCreatedAt);
        pool = {
          address: String(p.pairAddress ?? poolAddress),
          name,
          dex,
          baseSymbol,
          quoteSymbol,
          baseMint,
          basePriceUsd,
          reserveUsd,
          volume24hUsd,
          estimatedFeeTierBps: feeTierBps,
          rawFeeAprPct,
          createdAt: createdMs ? new Date(createdMs).toISOString() : null,
          priceChange24hPct: parseNum(chg.h24),
          slippage1kBps: estimateSlippageBps(1_000, reserveUsd, feeTierBps),
          slippage10kBps: estimateSlippageBps(10_000, reserveUsd, feeTierBps),
          slippage50kBps: estimateSlippageBps(50_000, reserveUsd, feeTierBps),
          globalRefPriceUsd: null,
          basisBps: null,
        };
      }
    } catch {
      pool = null;
    }
  }

  if (!pool && rayRes && rayRes.ok) {
    try {
      const rj = (await rayRes.json()) as { data?: Array<Record<string, unknown> | null> };
      const rp = rj.data?.find((x): x is Record<string, unknown> => Boolean(x));
      if (rp) {
        const mintA = (rp.mintA ?? {}) as Record<string, unknown>;
        const mintB = (rp.mintB ?? {}) as Record<string, unknown>;
        const baseMint = String(mintA.address ?? "");
        const baseSymbol = String(mintA.symbol ?? "BASE") === "WSOL" ? "SOL" : String(mintA.symbol ?? "BASE");
        const quoteSymbol = String(mintB.symbol ?? "USDC") === "WSOL" ? "SOL" : String(mintB.symbol ?? "USDC");
        const name = `${baseSymbol} / ${quoteSymbol}`;
        const dex = String(rp.type ?? "").toLowerCase().includes("concentrated") ? "raydium-clmm" : "raydium";
        const reserveUsd = parseNum(rp.tvl) ?? 0;
        const day = (rp.day ?? {}) as Record<string, unknown>;
        const volume24hUsd = parseNum(day.volume) ?? 0;
        const rawFeeRate = parseNum(rp.feeRate);
        const feeTierBps =
          rawFeeRate !== null && rawFeeRate > 0
            ? Math.max(1, Math.round(rawFeeRate * 10_000))
            : inferFeeTierBps(dex, name);
        const basePriceUsd = parseNum(rp.price) ?? 0;
        const rawFeeAprPct =
          reserveUsd > 0 ? ((volume24hUsd * (feeTierBps / 10_000) * 365) / reserveUsd) * 100 : 0;
        pool = {
          address: String(rp.id ?? poolAddress),
          name,
          dex,
          baseSymbol,
          quoteSymbol,
          baseMint,
          basePriceUsd,
          reserveUsd,
          volume24hUsd,
          estimatedFeeTierBps: feeTierBps,
          rawFeeAprPct,
          createdAt: null,
          priceChange24hPct: null,
          slippage1kBps: estimateSlippageBps(1_000, reserveUsd, feeTierBps),
          slippage10kBps: estimateSlippageBps(10_000, reserveUsd, feeTierBps),
          slippage50kBps: estimateSlippageBps(50_000, reserveUsd, feeTierBps),
          globalRefPriceUsd: null,
          basisBps: null,
        };
        apiMode = "raydium_v3_plus_ohlc_fallback";
      }
    } catch {
      pool = null;
    }
  }

  if (!pool) return null;

  // Pull real 30d historical prices from CoinGecko API v3 market_chart (or Kraken daily OHLC if CF-blocked)
  let candles: OhlcvCandle[] = [];
  if (pool.baseMint) {
    const chartUrl =
      pool.baseMint === "So11111111111111111111111111111111111111112"
        ? `${cgBase}/coins/solana/market_chart?vs_currency=usd&days=${limitDays}`
        : `${cgBase}/coins/solana/contract/${encodeURIComponent(pool.baseMint)}/market_chart?vs_currency=usd&days=${limitDays}`;
    const chartRes = await fetchWithEdgeCacheAndRetry(
      chartUrl,
      getCoinGeckoV3Headers(env),
      fetcher,
      300,
    ).catch(() => null);
    if (chartRes && chartRes.ok) {
      try {
        const cJson = (await chartRes.json()) as { prices?: number[][] };
        if (Array.isArray(cJson.prices)) {
          candles = buildDailyCandlesFromPrices(cJson.prices, limitDays);
        }
      } catch {
        candles = [];
      }
    }
  }

  if (candles.length < 3) {
    candles = await fetchKrakenDailyOhlc(pool.baseSymbol, fetcher, limitDays);
  }

  return { pool, candles, apiMode };
}

export async function fetchTokenPoolsForComparison(
  mint: string,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<{
  tokenSymbol: string;
  tokenName: string;
  coingeckoCoinId: string | null;
  globalRefPriceUsd: number | null;
  pools: SolanaPoolOverview[];
  apiMode: string;
} | null> {
  const { baseUrl, headers, mode } = getOnchainConfig(env);
  const [res, volPoolsRes] = await Promise.all([
    fetchWithEdgeCacheAndRetry(
      `${baseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}?include=top_pools`,
      headers,
      fetcher,
      120,
    ),
    fetchWithEdgeCacheAndRetry(
      `${baseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?sort=h24_volume_usd_desc&page=1`,
      headers,
      fetcher,
      120,
    ).catch(() => null),
  ]);
  if (res.status === 404) return null;
  if (res.status === 429 || res.status === 503 || res.status === 403) {
    const fallback = await fetchPoolsFallbackOn429(mint, env, fetcher);
    if (fallback) return fallback;
  }
  if (!res.ok) throw new Error(`CoinGecko API HTTP ${res.status}`);

  type RawPoolItem = {
    type?: string;
    attributes?: Record<string, unknown>;
    relationships?: Record<string, { data?: { id?: string } }>;
  };

  const json = (await res.json()) as {
    data?: { attributes?: Record<string, unknown> };
    included?: RawPoolItem[];
  };
  const tAttr = json.data?.attributes;
  if (!tAttr) return null;

  const extraPools: RawPoolItem[] = [];
  if (volPoolsRes && volPoolsRes.ok) {
    try {
      const vpJson = (await volPoolsRes.json()) as { data?: RawPoolItem[] };
      if (Array.isArray(vpJson.data)) extraPools.push(...vpJson.data);
    } catch {
      // Optional enrichment; proceed with included top_pools.
    }
  }

  const tokenSymbol = String(tAttr.symbol ?? "TOKEN");
  const tokenName = String(tAttr.name ?? "Solana Token");
  const coingeckoCoinId =
    typeof tAttr.coingecko_coin_id === "string" ? tAttr.coingecko_coin_id : null;
  const globalRefPriceUsd =
    (await fetchGlobalCoinPriceUsd(coingeckoCoinId, env, fetcher)) ??
    parseNum(tAttr.price_usd);

  const byAddress = new Map<string, SolanaPoolOverview>();
  for (const item of [...(json.included ?? []), ...extraPools]) {
    if ((item.type && item.type !== "pool") || !item.attributes) continue;
    const attr = item.attributes;
    const address = String(attr.address ?? "");
    if (!address || byAddress.has(address)) continue;
    const dex = item.relationships?.dex?.data?.id ?? "solana-dex";
    const name = String(attr.name ?? `${tokenSymbol} Pool`);
    const parts = name.split("/").map((p) => p.trim());
    const basePriceUsd =
      parseNum(attr.base_token_price_usd) ??
      parseNum(attr.token_price_usd) ??
      globalRefPriceUsd ??
      0;
    const reserveUsd = parseNum(attr.reserve_in_usd) ?? 0;
    const vol = (attr.volume_usd ?? {}) as Record<string, unknown>;
    const volume24hUsd = parseNum(vol.h24) ?? 0;
    const pct = (attr.price_change_percentage ?? {}) as Record<string, unknown>;
    const feeTierBps = inferFeeTierBps(dex, name);
    const rawFeeAprPct =
      reserveUsd > 0
        ? ((volume24hUsd * (feeTierBps / 10_000) * 365) / reserveUsd) * 100
        : 0;

    const baseId = item.relationships?.base_token?.data?.id ?? `solana_${mint}`;
    const baseMint = baseId.replace(/^solana_/, "");

    byAddress.set(address, {
      address,
      name,
      dex,
      baseSymbol: parts[0] || tokenSymbol,
      quoteSymbol: (parts[1] || "USDC").split(" ")[0],
      baseMint,
      basePriceUsd,
      reserveUsd,
      volume24hUsd,
      estimatedFeeTierBps: feeTierBps,
      rawFeeAprPct,
      createdAt:
        typeof attr.pool_created_at === "string" ? attr.pool_created_at : null,
      priceChange24hPct: parseNum(pct.h24),
      slippage1kBps: estimateSlippageBps(1_000, reserveUsd, feeTierBps),
      slippage10kBps: estimateSlippageBps(10_000, reserveUsd, feeTierBps),
      slippage50kBps: estimateSlippageBps(50_000, reserveUsd, feeTierBps),
      globalRefPriceUsd: baseMint === mint ? globalRefPriceUsd : null,
      basisBps:
        baseMint === mint ? computeBasisBps(basePriceUsd, globalRefPriceUsd) : null,
    });
  }

  let pools = Array.from(byAddress.values());
  // If GeckoTerminal volPoolsRes was rate-limited and top_pools only contained
  // quote-paired spam (zero pools where requested mint is base), enrich via fallback.
  if (!pools.some((p) => p.baseMint === mint)) {
    const fb = await fetchPoolsFallbackOn429(mint, env, fetcher);
    if (fb) {
      for (const fp of fb.pools) {
        if (!byAddress.has(fp.address)) byAddress.set(fp.address, fp);
      }
      pools = Array.from(byAddress.values());
    }
  }
  // Filter out dust/wash pools (<$1,000 TVL) whenever deeper pools exist.
  const nonDust = pools.filter((p) => p.reserveUsd >= 1_000);
  if (nonDust.length > 0) pools = nonDust;

  // Anti-spoof ranking: prioritize pools where the requested mint is the base token,
  // then rank by geometric mean of TVL and 24h volume (resists both fake $1B zero-vol
  // one-sided CLMM pools and $0.001 reserve wash-traded PumpSwap pools).
  const qualityScore = (p: SolanaPoolOverview): number => {
    const tvlVol = Math.sqrt(Math.max(p.reserveUsd, 0) * Math.max(p.volume24hUsd, 1));
    return p.baseMint === mint ? tvlVol * 100 : tvlVol;
  };
  pools.sort((a, b) => qualityScore(b) - qualityScore(a));
  pools = pools.slice(0, 12);

  return {
    tokenSymbol,
    tokenName,
    coingeckoCoinId,
    globalRefPriceUsd,
    pools,
    apiMode: mode,
  };
}

export async function fetchPoolDetailsAndOhlcv(
  poolAddress: string,
  env: Env,
  fetcher: typeof fetch = fetch,
  limitDays = 30,
): Promise<{ pool: SolanaPoolOverview; candles: OhlcvCandle[]; apiMode: string } | null> {
  const { baseUrl, headers, mode } = getOnchainConfig(env);
  const clampedDays = Math.min(90, Math.max(7, limitDays));
  const [poolRes, ohlcvRes] = await Promise.all([
    fetchWithEdgeCacheAndRetry(
      `${baseUrl}/networks/solana/pools/${encodeURIComponent(poolAddress)}`,
      headers,
      fetcher,
      120,
    ),
    fetchWithEdgeCacheAndRetry(
      `${baseUrl}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/day?aggregate=1&limit=${clampedDays}`,
      headers,
      fetcher,
      300,
    ),
  ]);

  if (poolRes.status === 404) return null;
  if (poolRes.status === 429 || poolRes.status === 503 || poolRes.status === 403) {
    const fallback = await fetchPoolAndOhlcvFallbackOn429(
      poolAddress,
      env,
      fetcher,
      clampedDays,
    );
    if (fallback) return fallback;
  }
  if (!poolRes.ok) throw new Error(`CoinGecko pool API HTTP ${poolRes.status}`);

  const pJson = (await poolRes.json()) as {
    data?: {
      attributes?: Record<string, unknown>;
      relationships?: Record<string, { data?: { id?: string } }>;
    };
  };
  const attr = pJson.data?.attributes;
  if (!attr) return null;

  const dex = pJson.data?.relationships?.dex?.data?.id ?? "solana-dex";
  const baseMint = (
    pJson.data?.relationships?.base_token?.data?.id ?? ""
  ).replace(/^solana_/, "");
  const name = String(attr.name ?? "Solana Pool");
  const parts = name.split("/").map((p) => p.trim());
  const basePriceUsd = parseNum(attr.base_token_price_usd) ?? 0;
  const reserveUsd = parseNum(attr.reserve_in_usd) ?? 0;
  const vol = (attr.volume_usd ?? {}) as Record<string, unknown>;
  const volume24hUsd = parseNum(vol.h24) ?? 0;
  const pct = (attr.price_change_percentage ?? {}) as Record<string, unknown>;
  const feeTierBps = inferFeeTierBps(dex, name);
  const rawFeeAprPct =
    reserveUsd > 0
      ? ((volume24hUsd * (feeTierBps / 10_000) * 365) / reserveUsd) * 100
      : 0;

  let candles: OhlcvCandle[] = [];
  if (ohlcvRes.ok) {
    const oJson = (await ohlcvRes.json()) as {
      data?: { attributes?: { ohlcv_list?: number[][] } };
    };
    const list = oJson.data?.attributes?.ohlcv_list ?? [];
    candles = list
      .filter((row) => Array.isArray(row) && row.length >= 6)
      .map((row) => ({
        timestampSec: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volumeUsd: Number(row[5]),
      }));
  } else if (baseMint) {
    // Partial-429 fallback: pull real 30d history from CoinGecko API v3 market_chart
    const cgBase = (env.COINGECKO_API_BASE || "https://api.coingecko.com/api/v3").replace(/\/$/, "");
    const chartUrl =
      baseMint === "So11111111111111111111111111111111111111112"
        ? `${cgBase}/coins/solana/market_chart?vs_currency=usd&days=${clampedDays}`
        : `${cgBase}/coins/solana/contract/${encodeURIComponent(baseMint)}/market_chart?vs_currency=usd&days=${clampedDays}`;
    const chartRes = await fetchWithEdgeCacheAndRetry(
      chartUrl,
      { Accept: "application/json" },
      fetcher,
      300,
    ).catch(() => null);
    if (chartRes && chartRes.ok) {
      try {
        const cJson = (await chartRes.json()) as { prices?: number[][] };
        if (Array.isArray(cJson.prices)) {
          candles = buildDailyCandlesFromPrices(cJson.prices, clampedDays);
        }
      } catch {
        candles = [];
      }
    }
  }

  return {
    pool: {
      address: String(attr.address ?? poolAddress),
      name,
      dex,
      baseSymbol: parts[0] || "BASE",
      quoteSymbol: (parts[1] || "USDC").split(" ")[0],
      baseMint,
      basePriceUsd,
      reserveUsd,
      volume24hUsd,
      estimatedFeeTierBps: feeTierBps,
      rawFeeAprPct,
      createdAt:
        typeof attr.pool_created_at === "string" ? attr.pool_created_at : null,
      priceChange24hPct: parseNum(pct.h24),
      slippage1kBps: estimateSlippageBps(1_000, reserveUsd, feeTierBps),
      slippage10kBps: estimateSlippageBps(10_000, reserveUsd, feeTierBps),
      slippage50kBps: estimateSlippageBps(50_000, reserveUsd, feeTierBps),
      globalRefPriceUsd: null,
      basisBps: null,
    },
    candles,
    apiMode: mode,
  };
}
