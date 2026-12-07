export interface Env {
  COINGECKO_API_KEY?: string;
  COINGECKO_DEMO_API_KEY?: string;
  SOLANA_RPC_URL?: string;
  COINGECKO_API_BASE?: string;
  COINGECKO_ONCHAIN_PUBLIC_BASE?: string;
  COINGECKO_PRO_BASE?: string;
}

export interface OhlcvCandle {
  timestampSec: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface SolanaPoolOverview {
  address: string;
  name: string;
  dex: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseMint: string;
  basePriceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  estimatedFeeTierBps: number;
  rawFeeAprPct: number;
  createdAt: string | null;
  priceChange24hPct: number | null;
  slippage1kBps: number;
  slippage10kBps: number;
  slippage50kBps: number;
  globalRefPriceUsd: number | null;
  basisBps: number | null;
}

export interface ScenarioPoint {
  movePct: number;
  targetPrice: number;
  inRange: boolean;
  hodlValueUsd: number;
  lpValueWithoutFeesUsd: number;
  impermanentLossPct: number;
  impermanentLossUsd: number;
  estimatedFeesUsd: number;
  netPnlVsHodlUsd: number;
  netTotalValueUsd: number;
}

export interface LpSimulationResult {
  pool: SolanaPoolOverview;
  depositUsd: number;
  rangeWidthPct: number; // e.g. 15 means [-15%, +15%], 0 means Full Range
  horizonDays: number;
  feeTierBps: number;
  priceLower: number;
  priceUpper: number;
  capitalEfficiencyX: number;
  baseAllocationPct: number;
  quoteAllocationPct: number;
  historicalCandlesCount: number;
  historicalInRangePct: number;
  realizedAnnualVolPct: number | null;
  historicalMinPrice: number | null;
  historicalMaxPrice: number | null;
  estimatedActiveAprPct: number;
  estimatedHorizonFeesUsd: number;
  breakevenMovePct: number | null;
  riskRating: "CONSERVATIVE" | "BALANCED" | "AGGRESSIVE";
  riskNotes: string[];
  scenarios: ScenarioPoint[];
  candles: OhlcvCandle[];
  attribution: {
    text: string;
    url: string;
    apiMode: string;
  };
}

export interface WalletSizingInfo {
  wallet: string;
  solBalance: number;
  usdcBalance: number;
  solPriceUsd: number | null;
  totalLiquidUsd: number;
  suggestedLpDepositUsd: number;
  attribution: {
    text: string;
    url: string;
  };
}
