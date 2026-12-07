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
      headers: { Accept: "application/json", "x-cg-pro-api-key": apiKey },
      mode: "coingecko_pro_onchain",
    };
  }
  const pubBase = (
    env.COINGECKO_ONCHAIN_PUBLIC_BASE || "https://api.geckoterminal.com/api/v2"
  ).replace(/\/$/, "");
  return {
    baseUrl: pubBase,
    headers: { Accept: "application/json;version=20230302" },
    mode: "coingecko_geckoterminal_public",
  };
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
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers["x-cg-pro-api-key"] = apiKey;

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
    fetcher(
      `${baseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}?include=top_pools`,
      { headers },
    ),
    fetcher(
      `${baseUrl}/networks/solana/tokens/${encodeURIComponent(mint)}/pools?sort=h24_volume_usd_desc&page=1`,
      { headers },
    ).catch(() => null),
  ]);
  if (res.status === 404) return null;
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
  const [poolRes, ohlcvRes] = await Promise.all([
    fetcher(
      `${baseUrl}/networks/solana/pools/${encodeURIComponent(poolAddress)}`,
      { headers },
    ),
    fetcher(
      `${baseUrl}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/day?aggregate=1&limit=${Math.min(90, Math.max(7, limitDays))}`,
      { headers },
    ),
  ]);

  if (poolRes.status === 404) return null;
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
