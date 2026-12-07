import {
  fetchGlobalCoinPriceUsd,
  fetchPoolDetailsAndOhlcv,
  fetchTokenPoolsForComparison,
} from "./coingecko";
import { simulateLpPosition } from "./math";
import { fetchWalletLpLiquidity, isValidSolanaAddress } from "./solana";
import type { Env, WalletSizingInfo } from "./types";
import { renderSolRangeHtml, SOLRANGE_ICON_SVG } from "./ui";

const JSON_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, max-age=30",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: JSON_HEADERS,
  });
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,OPTIONS",
      },
    });
  }

  if (path === "/health") {
    return jsonResponse({
      status: "ok",
      service: "solrange-lp-longtail",
      apiMode: env.COINGECKO_API_KEY
        ? "coingecko_pro_onchain"
        : "coingecko_geckoterminal_public",
      attribution: "Data by Coingecko API",
    });
  }

  if (path === "/icon.svg") {
    return new Response(SOLRANGE_ICON_SVG, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  if (path === "/api/pools") {
    const mint = (url.searchParams.get("mint") || "").trim();
    if (!isValidSolanaAddress(mint)) {
      return jsonResponse({ error: "Invalid Solana Base58 token mint." }, 400);
    }
    try {
      const data = await fetchTokenPoolsForComparison(mint, env, fetcher);
      if (!data) {
        return jsonResponse({ error: "No pools found for this Solana mint." }, 404);
      }
      return jsonResponse({
        ...data,
        attribution: {
          text: "Data by Coingecko API",
          url: "https://www.coingecko.com/en/api",
        },
      });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Failed to load pools" },
        502,
      );
    }
  }

  if (path === "/api/simulate") {
    const poolAddr = (url.searchParams.get("pool") || "").trim();
    if (!isValidSolanaAddress(poolAddr)) {
      return jsonResponse({ error: "Invalid Solana Base58 pool address." }, 400);
    }
    const depositUsd = Math.max(
      10,
      Math.min(10_000_000, Number(url.searchParams.get("deposit")) || 5000),
    );
    const rawWidth = url.searchParams.get("rangeWidthPct");
    const rangeWidthPct =
      rawWidth !== null && Number.isFinite(Number(rawWidth))
        ? Number(rawWidth)
        : 15;
    const horizonDays = Math.max(
      1,
      Math.min(365, Number(url.searchParams.get("days")) || 30),
    );
    const feeOverride = url.searchParams.get("feeBps");
    const feeTierBps =
      feeOverride !== null && Number(feeOverride) >= 1 && Number(feeOverride) <= 500
        ? Number(feeOverride)
        : undefined;

    try {
      const fetched = await fetchPoolDetailsAndOhlcv(poolAddr, env, fetcher, 30);
      if (!fetched || fetched.pool.basePriceUsd <= 0) {
        return jsonResponse({ error: "Pool not found or price unavailable." }, 404);
      }
      const sim = simulateLpPosition({
        pool: fetched.pool,
        candles: fetched.candles,
        depositUsd,
        rangeWidthPct,
        horizonDays,
        feeTierBps,
        apiMode: fetched.apiMode,
      });
      return jsonResponse(sim);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Simulation error" },
        502,
      );
    }
  }

  if (path === "/api/wallet-sizing") {
    const wallet = (url.searchParams.get("address") || "").trim();
    if (!isValidSolanaAddress(wallet)) {
      return jsonResponse({ error: "Invalid Solana Base58 wallet address." }, 400);
    }
    try {
      const [{ solBalance, usdcBalance }, solPriceUsd] = await Promise.all([
        fetchWalletLpLiquidity(wallet, env, fetcher),
        fetchGlobalCoinPriceUsd("solana", env, fetcher),
      ]);
      const solUsd = solPriceUsd ? solBalance * solPriceUsd : 0;
      const totalLiquidUsd = solUsd + usdcBalance;
      // Reserve 0.05 SOL for gas fees and suggest up to 80% of remaining liquid capital
      const gasReserveUsd = solPriceUsd ? 0.05 * solPriceUsd : 0;
      const suggestedLpDepositUsd = Math.max(
        0,
        (totalLiquidUsd - gasReserveUsd) * 0.8,
      );
      const out: WalletSizingInfo = {
        wallet,
        solBalance,
        usdcBalance,
        solPriceUsd,
        totalLiquidUsd,
        suggestedLpDepositUsd,
        attribution: {
          text: "Data by Coingecko API",
          url: "https://www.coingecko.com/en/api",
        },
      };
      return jsonResponse(out);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Wallet sizing failed" },
        502,
      );
    }
  }

  if (path === "/") {
    return new Response(renderSolRangeHtml(), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      },
    });
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
