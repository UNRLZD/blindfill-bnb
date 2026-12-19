import type {
  AttestationReport,
  SolverFillResponse,
  SolverQuoteResponse,
  TraceStep,
} from "@unrlzd/blindfill";

export interface FeeBreakdownSummary {
  readonly mode: "terminal" | "partner_sdk" | "demo";
  readonly isDiscounted: boolean;
  readonly headlineFeeBps: number;
  readonly totalFeeBps: number;
  readonly protocolFeeBps: number;
  readonly terminalFeeBps: number;
  readonly kolShareBps: number;
  readonly partnerMarkupBps: number;
  readonly totalFeeUsd: number;
}

export type AuthMode = "demo_code" | "beta_invite";

export interface AuthSession {
  readonly mode: AuthMode;
  readonly sessionToken: string;
  readonly inviteId: string;
  readonly inviteCode?: string;
  /** Local browser-only root seed hex (32 bytes = 64 hex chars). Never sent to the server. */
  readonly rootHex: string;
  readonly farAccountId: string;
  readonly maxSwapUsd: number;
  readonly budgetCapUsd?: number;
  readonly remainingUsd?: number;
  readonly isFoundingBeta?: boolean;
  readonly kolId?: string;
  readonly fundedNote?: string;
  readonly expiresAtMs?: number;
}

export interface BnbToken {
  readonly chain: "bnb";
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly venue: string;
  readonly verifiedPool: boolean;
  readonly priceUsd: number;
  readonly liquidityUsd: number;
  readonly vol24hUsd?: number;
  readonly mcapUsd?: number;
  readonly change5mPct?: number;
  readonly change24hPct?: number;
  readonly icon?: string;
  readonly bondingProgressPct?: number;
  /** True when the token is on the live BlindFill solver execution allowlist. */
  readonly executable: boolean;
  /** True when discovered via live BEP-20 contract paste rather than /v1/tokens. */
  readonly isCustomLookup?: boolean;
}

export interface BnbPosition {
  readonly id: string;
  readonly tokenAddress: string;
  readonly tokenSymbol: string;
  readonly decimals: number;
  readonly walletIndex: number;
  readonly walletAddressW: string;
  readonly walletPublicKeyW: string;
  readonly amountRaw: string;
  readonly initialAmountRaw: string;
  readonly usdSpent: number;
  readonly initialUsdSpent: number;
  readonly buyTxHash: string;
  readonly buyExplorerUrl: string;
  readonly solverChainAddress: string;
  readonly buyMs: number;
  readonly openedAtMs: number;
  readonly sold: boolean;
  readonly sellTxHash?: string;
  readonly sellExplorerUrl?: string;
  readonly sellMs?: number;
  readonly creditedUsd?: number;
  readonly realizedUsd?: number;
  readonly venue?: string;
}

export type CandleTimeframe = "1m" | "5m" | "15m" | "1H" | "4H" | "1D";

export interface CandleBar {
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number;
}

export interface TickerQuote {
  readonly symbol: string;
  readonly priceUsd: number;
  readonly change24hPct: number;
}

export interface TokenSecurityCheck {
  readonly id: string;
  readonly label: string;
  readonly status: "pass" | "watch" | "fail";
  readonly detail?: string;
}

export interface TokenRecentTrade {
  readonly id: string;
  readonly side: "buy" | "sell";
  readonly priceUsd: number;
  readonly amountUsd: number;
  readonly tokenAmount: number;
  readonly maker: string;
  readonly timeMs: number;
  readonly txUrl?: string;
}

export interface TokenInsights {
  readonly changes: {
    readonly m5: number | null;
    readonly h1: number | null;
    readonly h4: number | null;
    readonly h24: number | null;
  };
  readonly activity24h: {
    readonly buys: number;
    readonly sells: number;
    readonly buyVolUsd: number;
    readonly sellVolUsd: number;
    readonly buyers: number;
    readonly sellers: number;
  };
  readonly security: {
    readonly passedCount: number;
    readonly watchCount: number;
    readonly checks: readonly TokenSecurityCheck[];
  };
  readonly socials: {
    readonly website: string | null;
    readonly twitter: string | null;
    readonly telegram: string | null;
    readonly explorerUrl: string | null;
  };
  readonly recentTrades: readonly TokenRecentTrade[];
  readonly holders: number | null;
  readonly createdAtMs: number | null;
}

export interface SettlementHealth {
  readonly status: "ok" | "unavailable";
  readonly reason: string | null;
  readonly sinceMs: number | null;
  readonly lastCheckedMs: number | null;
}

export interface SolverHealth {
  readonly ok: boolean;
  readonly paused: boolean;
  readonly mode: string;
  readonly solverFarId: string;
  readonly bnbSolverAddress: string | null;
  readonly maxInstantBuyUsdBnb: number | null;
  readonly maxInstantSellUsd: number | null;
  readonly settlementHealth: SettlementHealth | null;
}

export interface TokenStreamEvent {
  readonly candles?: readonly CandleBar[];
  readonly candle?: CandleBar;
  readonly priceUsd?: number;
  readonly trades?: readonly TokenRecentTrade[];
  readonly settlementHealth?: SettlementHealth;
}

export interface EvaluatedAttestation {
  readonly isLiveTdx: boolean;
  readonly verified: boolean;
  readonly check: { readonly ok: boolean; readonly reason?: string } | null;
  readonly rawQuoteBytes: number;
  readonly verificationUrl: string | null;
  readonly mrtdMatches: boolean;
  readonly composeMatches: boolean;
  readonly rtmr3Matches: boolean;
  readonly rtmr3Value: string | null;
}

export interface BetaRailAssetOption {
  readonly id: string;
  readonly symbol: string;
  readonly label: string;
  readonly assetId: string;
  readonly decimals: number;
  readonly chain: "bsc" | "near" | "solana" | "base";
}

export interface BetaRailQuote {
  readonly depositAddress: string;
  readonly amountIn: string;
  readonly amountInFormatted: string;
  readonly amountOut: string;
  readonly amountOutFormatted: string;
  readonly minAmountOut: string;
  readonly timeEstimateSec: number;
  readonly expiresAt?: string;
  readonly quoteId?: string;
  readonly recipientAddress?: string;
}

export interface BetaWithdrawResult {
  readonly depositAddress: string;
  readonly intentHash?: string;
  readonly status: string;
  readonly expectedOutFormatted: string;
  readonly timeEstimateSec: number;
}

export interface ExecutionCallbacks {
  onTraceUpdate(steps: TraceStep[], rawSignedPayload?: string): void;
  onWalletAttempted?(index: number): void;
  onPosition?(pos: BnbPosition): void;
}

export interface BuyExecutionResult {
  readonly fill: SolverFillResponse;
  readonly quote: SolverQuoteResponse;
  readonly position: BnbPosition;
  readonly signedPayload: string;
  readonly feeBreakdown?: FeeBreakdownSummary;
}

export type ExecMode = "direct" | "split";

export type { AttestationReport, SolverFillResponse, SolverQuoteResponse, TraceStep };
