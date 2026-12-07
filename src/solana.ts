import type { Env } from "./types";

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export function isValidSolanaAddress(value: string): boolean {
  return BASE58_RE.test(value.trim());
}

async function rpcCall<T>(
  env: Env,
  method: string,
  params: unknown[],
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const rpcUrl = (
    env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com"
  ).trim();
  const res = await fetcher(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
  const json = (await res.json()) as {
    result?: T;
    error?: { code: number; message: string };
  };
  if (json.error) throw new Error(`Solana RPC error: ${json.error.message}`);
  if (json.result === undefined) throw new Error("Empty Solana RPC result");
  return json.result;
}

export async function fetchWalletLpLiquidity(
  wallet: string,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<{ solBalance: number; usdcBalance: number }> {
  const [balRes, usdcRes] = await Promise.all([
    rpcCall<{ value: number }>(env, "getBalance", [wallet], fetcher),
    rpcCall<{
      value: Array<{
        account: {
          data: {
            parsed?: {
              info?: { tokenAmount?: { uiAmount?: number | null } };
            };
          };
        };
      }>;
    }>(
      env,
      "getTokenAccountsByOwner",
      [wallet, { mint: USDC_MINT }, { encoding: "jsonParsed" }],
      fetcher,
    ).catch(() => ({ value: [] })),
  ]);

  const usdcBalance = (usdcRes.value ?? []).reduce(
    (sum, acc) => sum + (acc.account?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0),
    0,
  );

  return {
    solBalance: (balRes.value || 0) / 1e9,
    usdcBalance,
  };
}
