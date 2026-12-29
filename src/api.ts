import {
  BlindFillClient,
  ConfidentialIntentsRail,
  SolverApiError,
  deriveFarAccount,
  deriveFreshWallet,
  planStealthSplit,
  signEvmTransaction,
  verifyTdxAttestation,
  verifyTransferIntentPayload,
  type AttestationReport,
  type ChainId,
  type SolverFillResponse,
  type SolverQuoteResponse,
  type TraceStep,
} from "@unrlzd/blindfill";
import {
  DEFAULT_BUY_SLIPPAGE_BPS,
  DEFAULT_SELL_SLIPPAGE_BPS,
  clampSlippageBps,
  computeFittingStealthSplits,
} from "./lib/buyLimits.js";
import {
  PINNED_TDX_APP_ID,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR0,
  PINNED_TDX_RTMR1,
  PINNED_TDX_RTMR2,
  PINNED_TDX_RTMR3,
} from "./lib/constants.js";
import { validateBnbQuoteOverhead, validateBnbSellSteps } from "./lib/limits.js";
import type { AuthSession } from "./lib/types.js";
import { formatUserError, markPaymentSentError } from "./lib/formatError.js";
import { RateLimitBackoff } from "./lib/backoff.js";
import { getActiveSolverBaseUrl, isNymActive, isNymReady, privacyFetch, subscribeNymState } from "./lib/nymTransport.js";

export {
  PINNED_TDX_APP_ID,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR0,
  PINNED_TDX_RTMR1,
  PINNED_TDX_RTMR2,
  PINNED_TDX_RTMR3,
};
const apiBackoff = new RateLimitBackoff();
export function _resetBrowserBackoffForTest(): void {
  apiBackoff.reset();
}
export const DEFAULT_SOLVER_URL = "/api";
const rawEnvSolverUrl = (import.meta.env.VITE_SOLVER_URL as string | undefined)?.trim();
export const SOLVER_URL = (rawEnvSolverUrl && rawEnvSolverUrl.length > 0 ? rawEnvSolverUrl : DEFAULT_SOLVER_URL).replace(
  /\/+$/,
  "",
);
function activeSolverUrl(): string {
  return getActiveSolverBaseUrl(SOLVER_URL);
}
const NYM_NEAR_RPC_URL = "https://free.rpc.fastnear.com";
export const FAR_USDC = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";

export interface DemoAuthSession {
  readonly authMode?: "demo_code" | "beta_invite";
  readonly sessionToken: string;
  readonly inviteId: string;
  readonly inviteCode?: string;
  readonly disposableRootHex: string;
  readonly farAccountId: string;
  readonly budgetCapUsd: number;
  readonly maxSwapUsd: number;
  readonly remainingUsd: number;
  readonly fundedNote?: string;
  readonly isFoundingBeta?: boolean;
  readonly kolId?: string;
  readonly expiresAtMs?: number;
}

export function sessionAuthHeaders(session: DemoAuthSession): Record<string, string> {
  return session.authMode === "beta_invite"
    ? { "x-beta-token": session.sessionToken }
    : { "x-demo-token": session.sessionToken };
}

export function toAuthSession(session: DemoAuthSession): AuthSession {
  return {
    mode: session.authMode === "beta_invite" ? "beta_invite" : "demo_code",
    sessionToken: session.sessionToken,
    inviteId: session.inviteId,
    inviteCode: session.inviteCode,
    rootHex: session.disposableRootHex,
    farAccountId: session.farAccountId,
    maxSwapUsd: session.maxSwapUsd,
    budgetCapUsd: session.budgetCapUsd,
    remainingUsd: session.remainingUsd,
    fundedNote: session.fundedNote,
    isFoundingBeta: session.isFoundingBeta,
    kolId: session.kolId,
    expiresAtMs: session.expiresAtMs,
  };
}

export interface CatalogToken {
  readonly chain: ChainId;
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly priceUsd: number;
  readonly liquidityUsd: number;
  readonly vol24hUsd?: number;
  readonly mcapUsd?: number;
  readonly change5mPct?: number;
  readonly change24hPct?: number;
  readonly icon?: string;
  readonly venue: string;
  readonly bondingProgressPct?: number;
  readonly verifiedPool?: boolean;
  readonly executable?: boolean;
  readonly isCustomLookup?: boolean;
}

export interface PositionRecord {
  readonly id: string;
  readonly chain: ChainId;
  readonly tokenAddress: string;
  readonly tokenSymbol: string;
  readonly decimals: number;
  readonly walletIndex: number;
  readonly walletAddressW: string;
  readonly walletPublicKeyW: string;
  readonly amountRaw: string;
  readonly usdSpent: number;
  readonly initialAmountRaw?: string;
  readonly initialUsdSpent?: number;
  readonly buyTxHash: string;
  readonly buyExplorerUrl: string;
  readonly solverChainAddress: string;
  readonly buyMs: number;
  readonly openedAtMs?: number;
  readonly sold: boolean;
  readonly sellTxHash?: string;
  readonly sellExplorerUrl?: string;
  readonly sellMs?: number;
  readonly creditedUsd?: number;
  readonly realizedUsd?: number;
}

export function computeSellSliceRaw(amountRaw: string, pct: number): {
  readonly rawTotal: bigint;
  readonly sellRaw: bigint;
  readonly remainingRaw: bigint;
  readonly effectivePct: number;
  readonly isFull: boolean;
} {
  const rawTotal = BigInt(amountRaw || "0");
  const effectivePct = Math.max(1, Math.min(100, Math.round(pct)));
  if (rawTotal <= 0n) {
    return { rawTotal: 0n, sellRaw: 0n, remainingRaw: 0n, effectivePct, isFull: true };
  }
  const sellRaw = effectivePct >= 100 ? rawTotal : (rawTotal * BigInt(effectivePct)) / 100n;
  const remainingRaw = rawTotal - sellRaw;
  const isFull = effectivePct >= 100 || remainingRaw <= 0n;
  return { rawTotal, sellRaw, remainingRaw: isFull ? 0n : remainingRaw, effectivePct, isFull };
}

export function applySellFillToPosition(
  pos: PositionRecord,
  pct: number,
  fill: {
    readonly txHash: string;
    readonly explorerUrl: string;
    readonly settlementMs: number;
    readonly creditedUsd?: number;
  },
): { readonly updated: PositionRecord; readonly isFull: boolean; readonly effectivePct: number } {
  const { rawTotal, remainingRaw, effectivePct, isFull } = computeSellSliceRaw(pos.amountRaw, pct);
  const addedCredited = fill.creditedUsd ?? 0;
  const prevCredited = pos.creditedUsd ?? 0;
  const prevRealized = pos.realizedUsd ?? prevCredited;
  const initialUsdSpent = pos.initialUsdSpent ?? pos.usdSpent;
  const initialAmountRaw = pos.initialAmountRaw ?? pos.amountRaw;

  if (isFull) {
    return {
      isFull: true,
      effectivePct,
      updated: {
        ...pos,
        initialUsdSpent,
        initialAmountRaw,
        amountRaw: "0",
        usdSpent: initialUsdSpent,
        sold: true,
        sellTxHash: fill.txHash,
        sellExplorerUrl: fill.explorerUrl,
        sellMs: fill.settlementMs,
        creditedUsd: prevCredited + addedCredited,
        realizedUsd: prevRealized + addedCredited,
      },
    };
  }

  const keptRatio = rawTotal > 0n ? Number(remainingRaw) / Number(rawTotal) : Math.max(0, 1 - effectivePct / 100);
  const remainingCostUsd = Math.max(0, pos.usdSpent * keptRatio);

  return {
    isFull: false,
    effectivePct,
    updated: {
      ...pos,
      initialUsdSpent,
      initialAmountRaw,
      amountRaw: remainingRaw.toString(),
      usdSpent: remainingCostUsd,
      sold: false,
      sellTxHash: fill.txHash,
      sellExplorerUrl: fill.explorerUrl,
      sellMs: fill.settlementMs,
      creditedUsd: prevCredited + addedCredited,
      realizedUsd: prevRealized + addedCredited,
    },
  };
}

export interface RebalanceRoute {
  readonly route: string;
  readonly provider: "relay" | "1click";
  readonly etaSec: number;
  readonly quoteMs: number;
  readonly inUsd: number;
  readonly outUsd: number;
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

export interface TokenInsightsResponse {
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
    readonly estimatedVolume?: boolean;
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

export function normalizeCandles(raw: unknown): CandleBar[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { candles?: unknown }).candles)
      ? (raw as { candles: unknown[] }).candles
      : [];
  const out: CandleBar[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawT = Number(rec.t);
    const o = Number(rec.o);
    const h = Number(rec.h);
    const l = Number(rec.l);
    const c = Number(rec.c);
    const v = Number(rec.v ?? 0);
    if (!Number.isFinite(rawT) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) {
      continue;
    }
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    const t = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
    out.push({ t, o, h, l, c, v: Number.isFinite(v) && v >= 0 ? v : 0 });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

export function normalizeTickers(raw: unknown): TickerQuote[] {
  const pushValid = (arr: TickerQuote[], sym: unknown, price: unknown, chg: unknown) => {
    const symbol = typeof sym === "string" ? sym.trim().toUpperCase() : "";
    const priceUsd = Number(price);
    const change24hPct = Number(chg ?? 0);
    if (symbol && Number.isFinite(priceUsd) && priceUsd > 0) {
      arr.push({ symbol, priceUsd, change24hPct: Number.isFinite(change24hPct) ? change24hPct : 0 });
    }
  };
  const out: TickerQuote[] = [];
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { tickers?: unknown }).tickers)
      ? (raw as { tickers: unknown[] }).tickers
      : null;
  if (list) {
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      pushValid(out, rec.symbol, rec.priceUsd ?? rec.price, rec.change24hPct ?? rec.change24h ?? rec.changePct);
    }
    return out;
  }
  if (raw && typeof raw === "object") {
    for (const [k, val] of Object.entries(raw as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const rec = val as Record<string, unknown>;
      pushValid(out, rec.symbol ?? k, rec.priceUsd ?? rec.price, rec.change24hPct ?? rec.change24h ?? rec.changePct);
    }
  }
  return out;
}

export function aggregateCandles(bars: readonly CandleBar[], bucketSec: number): CandleBar[] {
  if (bars.length === 0 || bucketSec <= 0) return [];
  const buckets = new Map<number, CandleBar>();
  for (const b of bars) {
    const key = Math.floor(b.t / bucketSec) * bucketSec;
    const prev = buckets.get(key);
    if (!prev) {
      buckets.set(key, { t: key, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    } else {
      buckets.set(key, {
        t: key,
        o: prev.o,
        h: Math.max(prev.h, b.h),
        l: Math.min(prev.l, b.l),
        c: b.c,
        v: prev.v + b.v,
      });
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.t - b.t);
}

export async function fetchCandles(
  chain: ChainId,
  address: string,
  tf: CandleTimeframe,
  signal?: AbortSignal,
): Promise<CandleBar[]> {
  const backoffKey = `candles:${chain}:${address.toLowerCase()}:${tf}`;
  if (apiBackoff.isBlocked(backoffKey) || apiBackoff.isBlocked("candles")) return [];
  try {
    const url = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=${encodeURIComponent(tf)}`;
    const r = await fetch(url, { signal });
    if (r.status === 429) {
      apiBackoff.recordRateLimit("candles", r.headers.get("retry-after"));
      apiBackoff.recordRateLimit(backoffKey, r.headers.get("retry-after"));
      return [];
    }
    if (r.ok) {
      apiBackoff.recordSuccess("candles");
      apiBackoff.recordSuccess(backoffKey);
      const j: unknown = await r.json();
      const bars = normalizeCandles(j);
      if (bars.length > 0) return bars;
    }
    if (tf === "15m") {
      const fallbackUrl = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=5m`;
      const fr = await fetch(fallbackUrl, { signal });
      if (fr.status === 429) {
        apiBackoff.recordRateLimit("candles", fr.headers.get("retry-after"));
        return [];
      }
      if (fr.ok) {
        const fj: unknown = await fr.json();
        const agg = aggregateCandles(normalizeCandles(fj), 900);
        if (agg.length > 0) return agg;
      }
    }
    if (tf === "4H" || tf === "1D") {
      const fallbackUrl = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=1H`;
      const fr = await fetch(fallbackUrl, { signal });
      if (fr.status === 429) {
        apiBackoff.recordRateLimit("candles", fr.headers.get("retry-after"));
        return [];
      }
      if (fr.ok) {
        const fj: unknown = await fr.json();
        const agg = aggregateCandles(normalizeCandles(fj), tf === "4H" ? 14_400 : 86_400);
        if (agg.length > 0) return agg;
      }
    }
    return [];
  } catch {
    return [];
  }
}

function toFiniteOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toNonNegNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function cleanHref(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export function logoProxyUrl(rawUrl: string): string {
  return `${SOLVER_URL}/v1/logo-proxy?url=${encodeURIComponent(rawUrl)}`;
}

export function normalizeRecentTrades(raw: unknown): TokenRecentTrade[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const out: TokenRecentTrade[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const tr = item as Record<string, unknown>;
    const rawSide = typeof tr.side === "string" ? tr.side.toLowerCase() : "";
    const side: "buy" | "sell" = rawSide === "sell" ? "sell" : "buy";
    const priceUsd = toNonNegNumber(tr.priceUsd ?? tr.price);
    const amountUsd = toNonNegNumber(tr.amountUsd ?? tr.usd);
    const tokenAmount = toNonNegNumber(tr.tokenAmount ?? tr.amount);
    const rawTime = Number(tr.timeMs ?? tr.timestamp ?? tr.ts);
    const timeMs =
      Number.isFinite(rawTime) && rawTime > 0 ? (rawTime < 1e12 ? rawTime * 1000 : rawTime) : Date.now();
    const maker = typeof tr.maker === "string" ? tr.maker : typeof tr.trader === "string" ? tr.trader : "";
    const txUrl = cleanHref(tr.txUrl ?? tr.explorerUrl) ?? undefined;
    const txHash = typeof tr.txHash === "string" ? tr.txHash : typeof tr.hash === "string" ? tr.hash : "";
    if (priceUsd <= 0 && amountUsd <= 0) continue;
    out.push({
      id: typeof tr.id === "string" && tr.id ? tr.id : txHash ? `${txHash}-${side}` : `tr-${timeMs}-${i}`,
      side,
      priceUsd,
      amountUsd,
      tokenAmount,
      maker,
      timeMs,
      txUrl,
    });
  }
  out.sort((a, b) => b.timeMs - a.timeMs);
  return out;
}

export interface SettlementHealth {
  readonly status: "ok" | "unavailable";
  readonly reason: string | null;
  readonly sinceMs: number | null;
  readonly lastCheckedMs: number | null;
}

export function normalizeSettlementHealth(raw: unknown): SettlementHealth | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (rec.status !== "ok" && rec.status !== "unavailable") return null;
  return {
    status: rec.status,
    reason: typeof rec.reason === "string" ? rec.reason : null,
    sinceMs: typeof rec.sinceMs === "number" && Number.isFinite(rec.sinceMs) ? rec.sinceMs : null,
    lastCheckedMs: typeof rec.lastCheckedMs === "number" && Number.isFinite(rec.lastCheckedMs) ? rec.lastCheckedMs : null,
  };
}

/**
 * Fetches advisory settlement health from solver `/healthz`.
 * Strictly fail-open: returns null on any network, HTTP, or parse failure.
 */
export async function fetchSettlementHealth(signal?: AbortSignal): Promise<SettlementHealth | null> {
  if (isNymActive() && !isNymReady()) return null;
  try {
    const r = await privacyFetch(`${activeSolverUrl()}/healthz`, { signal });
    if (!r.ok) return null;
    const j = (await r.json()) as { settlementHealth?: unknown };
    return normalizeSettlementHealth(j?.settlementHealth);
  } catch {
    return null;
  }
}

export interface TokenStreamEvent {
  readonly candles?: readonly CandleBar[];
  readonly candle?: CandleBar;
  readonly priceUsd?: number;
  readonly trades?: readonly TokenRecentTrade[];
  readonly settlementHealth?: SettlementHealth;
}

export function parseTokenStreamPayload(raw: unknown): TokenStreamEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const candles = Array.isArray(rec.candles) ? normalizeCandles(rec.candles) : undefined;
  const singleCandleRaw = rec.candle ?? rec.bar;
  const singleList = singleCandleRaw ? normalizeCandles([singleCandleRaw]) : [];
  const candle = singleList[0];
  const rawPrice = Number(rec.priceUsd ?? rec.price);
  const priceUsd = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : undefined;
  const tradesSource = rec.recentTrades ?? rec.trades ?? (rec.trade ? [rec.trade] : undefined);
  const trades = tradesSource ? normalizeRecentTrades(tradesSource) : undefined;
  const settlementHealth = normalizeSettlementHealth(rec.settlementHealth) ?? undefined;
  if (!candles?.length && !candle && priceUsd === undefined && !trades?.length && !settlementHealth) return null;
  return {
    candles: candles?.length ? candles : undefined,
    candle,
    priceUsd,
    trades: trades?.length ? trades : undefined,
    settlementHealth,
  };
}

export function subscribeTokenStream(
  chain: ChainId,
  address: string,
  tf: CandleTimeframe,
  onEvent: (ev: TokenStreamEvent) => void,
): () => void {
  if (typeof EventSource === "undefined") return () => {};
  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryMs = 3_000;

  const url = `${SOLVER_URL}/v1/stream?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=${encodeURIComponent(tf)}`;

  const handleRaw = (data: string) => {
    try {
      const parsed: unknown = JSON.parse(data);
      const ev = parseTokenStreamPayload(parsed);
      if (ev) onEvent(ev);
    } catch {}
  };

  const connect = () => {
    if (closed) return;
    try {
      es = new EventSource(url);
    } catch {
      return;
    }
    es.onopen = () => {
      retryMs = 3_000;
    };
    const listener = (e: MessageEvent<string>) => {
      if (typeof e.data === "string") handleRaw(e.data);
    };
    es.onmessage = listener;
    es.addEventListener("snapshot", listener);
    es.addEventListener("tick", listener);
    es.addEventListener("candle", listener);
    es.addEventListener("trade", listener);
    es.addEventListener("trades", listener);
    es.onerror = () => {
      es?.close();
      es = null;
      if (closed) return;
      retryTimer = setTimeout(() => {
        retryMs = Math.min(30_000, Math.round(retryMs * 1.8));
        connect();
      }, retryMs);
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    es?.close();
    es = null;
  };
}

export function normalizeTokenInsights(raw: unknown): TokenInsightsResponse | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const payload = "insights" in root ? root.insights : root;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const src = payload as Record<string, unknown>;
  if (!["changes", "activity24h", "security", "socials", "recentTrades", "holders", "createdAtMs"].some((key) => src[key] != null)) return null;

  const chRaw = (src.changes && typeof src.changes === "object" ? src.changes : {}) as Record<string, unknown>;
  const actRaw = (src.activity24h && typeof src.activity24h === "object" ? src.activity24h : {}) as Record<string, unknown>;
  const secRaw = (src.security && typeof src.security === "object" ? src.security : {}) as Record<string, unknown>;
  const socRaw = (src.socials && typeof src.socials === "object" ? src.socials : {}) as Record<string, unknown>;

  const checks: TokenSecurityCheck[] = [];
  if (Array.isArray(secRaw.checks)) {
    for (let i = 0; i < secRaw.checks.length; i++) {
      const item = secRaw.checks[i];
      if (!item || typeof item !== "object") continue;
      const c = item as Record<string, unknown>;
      const label = typeof c.label === "string" && c.label.trim() ? c.label.trim() : typeof c.name === "string" ? c.name.trim() : "";
      if (!label) continue;
      const rawStatus = typeof c.status === "string" ? c.status.toLowerCase() : "";
      let status: "pass" | "watch" | "fail" = "pass";
      if (rawStatus === "fail" || rawStatus === "danger" || rawStatus === "critical") status = "fail";
      else if (rawStatus === "watch" || rawStatus === "warn" || rawStatus === "warning" || c.pass === false || c.passed === false) status = "watch";
      const detail = typeof c.detail === "string" ? c.detail : typeof c.description === "string" ? c.description : undefined;
      checks.push({
        id: typeof c.id === "string" && c.id ? c.id : `chk-${i}`,
        label,
        status,
        detail,
      });
    }
  }

  const passedCount = toFiniteOrNull(secRaw.passedCount) ?? checks.filter((c) => c.status === "pass").length;
  const watchCount = toFiniteOrNull(secRaw.watchCount) ?? checks.filter((c) => c.status !== "pass").length;
  const recentTrades = normalizeRecentTrades(src.recentTrades);

  const rawCreated = toFiniteOrNull(src.createdAtMs);
  const createdAtMs = rawCreated !== null && rawCreated > 0 ? (rawCreated < 1e12 ? rawCreated * 1000 : rawCreated) : null;

  return {
    changes: {
      m5: toFiniteOrNull(chRaw.m5),
      h1: toFiniteOrNull(chRaw.h1),
      h4: toFiniteOrNull(chRaw.h4),
      h24: toFiniteOrNull(chRaw.h24),
    },
    activity24h: {
      buys: Math.round(toNonNegNumber(actRaw.buys)),
      sells: Math.round(toNonNegNumber(actRaw.sells)),
      buyVolUsd: toNonNegNumber(actRaw.buyVolUsd),
      sellVolUsd: toNonNegNumber(actRaw.sellVolUsd),
      buyers: Math.round(toNonNegNumber(actRaw.buyers)),
      sellers: Math.round(toNonNegNumber(actRaw.sellers)),
    },
    security: {
      passedCount,
      watchCount,
      checks,
    },
    socials: {
      website: cleanHref(socRaw.website),
      twitter: cleanHref(socRaw.twitter),
      telegram: cleanHref(socRaw.telegram),
      explorerUrl: cleanHref(socRaw.explorerUrl),
    },
    recentTrades,
    holders: toFiniteOrNull(src.holders),
    createdAtMs,
  };
}

export async function fetchTokenInsights(
  chain: ChainId,
  address: string,
  signal?: AbortSignal,
): Promise<TokenInsightsResponse | null> {
  if (apiBackoff.isBlocked("insights")) return null;
  try {
    const url = `${SOLVER_URL}/v1/token-insights?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`;
    const r = await fetch(url, { signal });
    if (r.status === 429) {
      apiBackoff.recordRateLimit("insights", r.headers.get("retry-after"));
      return null;
    }
    if (!r.ok) return null;
    apiBackoff.recordSuccess("insights");
    const j: unknown = await r.json();
    return normalizeTokenInsights(j);
  } catch {
    return null;
  }
}

export async function fetchTickers(signal?: AbortSignal): Promise<TickerQuote[]> {
  try {
    const r = await fetch(`${SOLVER_URL}/v1/tickers`, { signal });
    if (!r.ok) return [];
    const j: unknown = await r.json();
    return normalizeTickers(j);
  } catch {
    return [];
  }
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

const DEMO_SEED_PREFIX = "bf_demo_root_v2:";
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const SERVER_ROOT_HEX_RE = /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i;
const fallbackSeedMemory = new Map<string, string>();

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export interface BrowserDemoSeed {
  readonly storageKey: string;
  readonly rootHex: string;
  readonly farAccountId: string;
}

/**
 * Generates or loads a browser-local 32-byte demo seed keyed by SHA-256 of the trimmed invite code.
 * The root stays strictly in browser storage and is never transmitted to /v1/demo/login.
 */
export async function getOrCreateBrowserDemoSeed(
  inviteCode: string,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Promise<BrowserDemoSeed> {
  const trimmed = inviteCode.trim();
  const hash = await sha256Hex(trimmed);
  const storageKey = `${DEMO_SEED_PREFIX}${hash}`;
  const store = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;

  let rootHex: string | null = null;
  if (store) {
    try {
      const existing = store.getItem(storageKey);
      if (existing && HEX_64_RE.test(existing)) {
        rootHex = existing.toLowerCase();
      }
    } catch {
      // Storage blocked (e.g. strict incognito) -> fall through to same-tab memory map
    }
  }
  if (!rootHex) {
    const mem = fallbackSeedMemory.get(storageKey);
    if (mem && HEX_64_RE.test(mem)) {
      rootHex = mem.toLowerCase();
    }
  }

  if (!rootHex) {
    const raw = new Uint8Array(32);
    globalThis.crypto.getRandomValues(raw);
    rootHex = bytesToHex(raw);
    let persisted = false;
    if (store) {
      try {
        store.setItem(storageKey, rootHex);
        persisted = true;
      } catch {
        persisted = false;
      }
    }
    if (!persisted) {
      fallbackSeedMemory.set(storageKey, rootHex);
    }
  }

  const far = deriveFarAccount(hexToBytes(rootHex));
  return { storageKey, rootHex, farAccountId: far.account.accountId };
}

/**
 * Extracts a normalized 64-character lowercase hex browser seed from either raw hex
 * (optional 0x prefix) or a Sovereign Recovery Kit JSON export (`rootHex` / `disposableRootHex`).
 */
export function parseSessionRecoveryKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = trimmed.replace(/^0x/i, "");
  if (HEX_64_RE.test(direct)) return direct.toLowerCase();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const field of ["rootHex", "disposableRootHex"] as const) {
        const val = typeof parsed?.[field] === "string" ? parsed[field].trim().replace(/^0x/i, "") : "";
        if (HEX_64_RE.test(val)) return val.toLowerCase();
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function deriveImportedBrowserDemoSeed(
  inviteCode: string,
  rawKeyOrJson: string,
): Promise<BrowserDemoSeed> {
  const rootHex = parseSessionRecoveryKey(rawKeyOrJson);
  if (!rootHex) {
    throw new Error("Enter a valid 64-character session key or load a Sovereign Recovery Kit (.json).");
  }
  const hash = await sha256Hex(inviteCode.trim());
  const storageKey = `${DEMO_SEED_PREFIX}${hash}`;
  const far = deriveFarAccount(hexToBytes(rootHex));
  return { storageKey, rootHex, farAccountId: far.account.accountId };
}

export function persistBrowserDemoSeed(
  seed: BrowserDemoSeed,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const store = storage === undefined ? (typeof localStorage !== "undefined" ? localStorage : null) : storage;
  let persisted = false;
  if (store) {
    try {
      store.setItem(seed.storageKey, seed.rootHex);
      persisted = true;
    } catch {
      persisted = false;
    }
  }
  if (!persisted) {
    fallbackSeedMemory.set(seed.storageKey, seed.rootHex);
  }
}

export function resolveDemoLoginSession(
  raw: DemoAuthSession & { readonly boundFarAccountId?: string },
  localSeed: BrowserDemoSeed,
  inviteCode?: string,
): DemoAuthSession {
  const trimmedInvite = typeof inviteCode === "string" ? inviteCode.trim() : "";
  const resolvedInvite = trimmedInvite || (typeof raw.inviteCode === "string" ? raw.inviteCode.trim() : "");
  const invitePatch = resolvedInvite ? { inviteCode: resolvedInvite } : {};
  const serverRoot = typeof raw.disposableRootHex === "string" ? raw.disposableRootHex.trim() : "";
  if (SERVER_ROOT_HEX_RE.test(serverRoot)) {
    return {
      ...raw,
      ...invitePatch,
    };
  }
  const boundId = typeof raw.boundFarAccountId === "string" ? raw.boundFarAccountId.trim() : "";
  const respFarId = typeof raw.farAccountId === "string" ? raw.farAccountId.trim() : "";
  if (
    (boundId && boundId !== localSeed.farAccountId) ||
    (respFarId && respFarId !== localSeed.farAccountId)
  ) {
    throw new Error(
      "This invite code is already linked to a different browser session. Copy your session key from that browser's Zero-Custody tab and import it below.",
    );
  }
  return {
    ...raw,
    ...invitePatch,
    disposableRootHex: localSeed.rootHex,
    farAccountId: respFarId || localSeed.farAccountId,
  };
}

export async function loginInvite(inviteCode: string, recoveryKeyOrJson?: string): Promise<DemoAuthSession> {
  const trimmed = inviteCode.trim();
  const hasRecovery = Boolean(recoveryKeyOrJson && recoveryKeyOrJson.trim());
  const localSeed = hasRecovery
    ? await deriveImportedBrowserDemoSeed(trimmed, recoveryKeyOrJson!)
    : await getOrCreateBrowserDemoSeed(trimmed);
  const r = await privacyFetch(`${activeSolverUrl()}/v1/demo/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      inviteCode: trimmed,
      clientFarAccountId: localSeed.farAccountId,
    }),
  });
  const text = await r.text();
  let j: (DemoAuthSession & { error?: string; code?: string; stage?: string; boundFarAccountId?: string }) | null = null;
  try {
    j = text ? (JSON.parse(text) as DemoAuthSession & { error?: string; code?: string; stage?: string; boundFarAccountId?: string }) : null;
  } catch {
    j = null;
  }
  if (!r.ok || !j) {
    throw new SolverApiError(j?.error ?? `Login failed (${r.status}): ${text.slice(0, 200)}`, {
      status: r.status,
      code: typeof j?.code === "string" ? j.code : undefined,
      stage: typeof j?.stage === "string" ? j.stage : undefined,
    });
  }
  const resolved = resolveDemoLoginSession(j, localSeed, trimmed);
  // Persist imported recovery seed ONLY after the solver confirms the account matches this invite
  if (hasRecovery) {
    persistBrowserDemoSeed(localSeed);
  }
  return {
    ...resolved,
    authMode: "demo_code",
  };
}

function generateLocalRootHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loginBetaInvite(inviteCode: string, rootHex?: string): Promise<DemoAuthSession> {
  const trimmed = inviteCode.trim();
  if (!trimmed) throw new Error("Beta invite code is required");
  const candidateRoot = rootHex?.trim().toLowerCase() ?? "";
  if (candidateRoot && !/^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i.test(candidateRoot)) {
    throw new Error("Recovery root seed must be 64 or 128 hexadecimal characters");
  }
  const resolvedRootHex = candidateRoot || generateLocalRootHex();
  const far = deriveFarAccount(hexToBytes(resolvedRootHex));

  const chRes = await privacyFetch(`${activeSolverUrl()}/v1/beta/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      inviteCode: trimmed,
      farAccountId: far.account.accountId,
      publicKey: far.account.publicKey,
    }),
  });
  const chText = await chRes.text();
  let ch: {
    challengeId?: string;
    inviteId?: string;
    farAccountId?: string;
    challenge?: string;
    expiresAtMs?: number;
    error?: string;
  };
  try {
    ch = chText ? (JSON.parse(chText) as typeof ch) : {};
  } catch {
    throw new SolverApiError(`Beta challenge failed (${chRes.status})`, { status: chRes.status });
  }
  if (!chRes.ok || !ch.challengeId || !ch.challenge || !ch.farAccountId) {
    throw new SolverApiError(ch.error ?? `Beta challenge failed (${chRes.status})`, { status: chRes.status });
  }

  const expectedChallengeRe = /^blindfill-beta-auth:v1:[^:\s]+:([0-9a-f]{64}):[0-9a-f]{64}:(\d{13,})$/i;
  if (typeof ch.challenge !== "string" || ch.challenge.trim().startsWith("{")) {
    throw new Error("Refusing invalid beta login challenge payload");
  }
  const chMatch = expectedChallengeRe.exec(ch.challenge.trim());
  if (!chMatch) {
    throw new Error("Refusing unrecognized beta login challenge format");
  }
  const chAccount = chMatch[1]!.toLowerCase();
  const chExpiryMs = Number(chMatch[2]);
  if (
    chAccount !== far.account.accountId.toLowerCase() ||
    ch.farAccountId.trim().toLowerCase() !== far.account.accountId.toLowerCase()
  ) {
    throw new Error("Refusing beta login challenge for a different account");
  }
  if (!Number.isFinite(chExpiryMs) || chExpiryMs <= Date.now()) {
    throw new Error("Beta login challenge is already expired");
  }

  const signed = far.signRawPayload(ch.challenge.trim());
  const verRes = await privacyFetch(`${activeSolverUrl()}/v1/beta/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challengeId: ch.challengeId,
      signature: signed.signature,
    }),
  });
  const verText = await verRes.text();
  let sess: {
    sessionToken?: string;
    inviteId?: string;
    farAccountId?: string;
    maxSwapUsd?: number;
    isFoundingBeta?: boolean;
    kolId?: string;
    expiresAtMs?: number;
    error?: string;
  };
  try {
    sess = verText ? (JSON.parse(verText) as typeof sess) : {};
  } catch {
    throw new SolverApiError(`Beta verify failed (${verRes.status})`, { status: verRes.status });
  }
  if (!verRes.ok || !sess.sessionToken || !sess.inviteId || !sess.farAccountId) {
    throw new SolverApiError(sess.error ?? `Beta verify failed (${verRes.status})`, { status: verRes.status });
  }
  if (sess.farAccountId.trim().toLowerCase() !== far.account.accountId.toLowerCase()) {
    throw new Error("Beta session account mismatch");
  }

  return {
    authMode: "beta_invite",
    sessionToken: sess.sessionToken,
    inviteId: sess.inviteId,
    inviteCode: trimmed,
    disposableRootHex: resolvedRootHex,
    farAccountId: sess.farAccountId,
    budgetCapUsd: 0,
    maxSwapUsd: Number(sess.maxSwapUsd ?? 0),
    remainingUsd: 0,
    isFoundingBeta: Boolean(sess.isFoundingBeta),
    kolId: sess.kolId,
    expiresAtMs: sess.expiresAtMs,
  };
}

export async function fetchCatalog(): Promise<CatalogToken[]> {
  if (apiBackoff.isBlocked("catalog")) return [];
  let rows: CatalogToken[] = [];
  try {
    const enriched = await fetch(`${SOLVER_URL}/bnb-catalog`);
    if (enriched.status === 429) {
      apiBackoff.recordRateLimit("catalog", enriched.headers.get("retry-after"));
      return [];
    }
    if (enriched.ok) {
      apiBackoff.recordSuccess("catalog");
      const ej = (await enriched.json()) as { tokens?: CatalogToken[] };
      rows = (ej.tokens ?? [])
        .filter((t) => t.chain === "bnb")
        .map((t) => ({ ...t, executable: t.executable ?? true }));
    }
  } catch {
    // Fall back to /v1/tokens on our own proxy/solver endpoint below
  }
  if (rows.length === 0) {
    const r = await fetch(`${SOLVER_URL}/v1/tokens`);
    if (r.status === 429) {
      apiBackoff.recordRateLimit("catalog", r.headers.get("retry-after"));
      return [];
    }
    if (!r.ok) throw new Error(`Token catalog HTTP ${r.status}`);
    apiBackoff.recordSuccess("catalog");
    const j = (await r.json()) as { tokens: CatalogToken[] };
    rows = (j.tokens ?? [])
      .filter((t) => t.chain === "bnb")
      .map((t) => ({ ...t, executable: t.executable ?? true }));
  }
  return rows;
}

const SPOT_CHUNK_SIZE = 30;
const SPOT_TIMEOUT_MS = 8_000;

function createTimedFetchSignal(
  caller: AbortSignal | undefined,
  timeoutMs: number,
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (!caller) return { signal: timeoutSignal, cleanup: () => {} };
    if (typeof AbortSignal.any === "function") {
      return { signal: AbortSignal.any([caller, timeoutSignal]), cleanup: () => {} };
    }
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(caller?.reason);
  if (caller?.aborted) {
    ctrl.abort(caller.reason);
  } else {
    caller?.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      caller?.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Fetches live USD spot prices for open holdings that have rotated off the trending catalog.
 * Routes strictly through our own `/api/bsc-spot` edge proxy (no direct DexScreener browser calls)
 * with HTTP 429 exponential backoff.
 */
export async function fetchOffCatalogSpotPrices(
  tokens: ReadonlyArray<{ readonly chain: ChainId; readonly address: string }>,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  if (apiBackoff.isBlocked("spot")) return {};
  const uniqueAddrs: string[] = [];
  const seen = new Set<string>();

  for (const item of tokens) {
    if (item.chain !== "bnb") continue;
    const address = typeof item.address === "string" ? item.address.trim().toLowerCase() : "";
    if (!/^0x[0-9a-f]{40}$/i.test(address) || seen.has(address)) continue;
    seen.add(address);
    uniqueAddrs.push(address);
  }

  if (uniqueAddrs.length === 0) return {};

  const out: Record<string, number> = {};
  const spotBase = isNymActive() ? "https://bnb.unrealized.trade/api" : SOLVER_URL;
  for (let i = 0; i < uniqueAddrs.length; i += SPOT_CHUNK_SIZE) {
    if (signal?.aborted || apiBackoff.isBlocked("spot")) break;
    const chunk = uniqueAddrs.slice(i, i + SPOT_CHUNK_SIZE);
    const url = `${spotBase}/bsc-spot?addresses=${chunk.map((a) => encodeURIComponent(a)).join(",")}`;
    const timed = createTimedFetchSignal(signal, isNymActive() ? 20_000 : SPOT_TIMEOUT_MS);
    try {
      const r = await privacyFetch(url, { signal: timed.signal });
      if (r.status === 429) {
        apiBackoff.recordRateLimit("spot", r.headers.get("retry-after"));
        break;
      }
      if (!r.ok) continue;
      apiBackoff.recordSuccess("spot");
      const raw = (await r.json()) as { prices?: Record<string, unknown> };
      for (const [k, v] of Object.entries(raw?.prices ?? {})) {
        const price = Number(v);
        if (Number.isFinite(price) && price > 0) out[k] = price;
      }
    } catch {
      continue;
    } finally {
      timed.cleanup();
    }
  }
  return out;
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

export function evaluateLiveAttestation(
  attestation: AttestationReport | null | undefined,
): EvaluatedAttestation {
  if (!attestation) {
    return {
      isLiveTdx: false,
      verified: false,
      check: null,
      rawQuoteBytes: 0,
      verificationUrl: null,
      mrtdMatches: false,
      composeMatches: false,
      rtmr3Matches: false,
      rtmr3Value: null,
    };
  }
  const baseCheck = verifyTdxAttestation(attestation, [PINNED_TDX_MRTD]);
  const mrtdMatches =
    (attestation.measurementSha384?.trim().toLowerCase() ?? "") === PINNED_TDX_MRTD.toLowerCase();
  const composeMatches =
    (attestation.composeHash?.trim().toLowerCase() ?? "") === PINNED_TDX_COMPOSE_HASH.toLowerCase();
  const rawRtmr3 = attestation.rtmrs?.rtmr3 ?? attestation.rtmrs?.["3"] ?? null;
  const rtmr3Value = typeof rawRtmr3 === "string" && rawRtmr3.trim() ? rawRtmr3.trim().toLowerCase() : null;
  const rtmr3Matches = rtmr3Value === PINNED_TDX_RTMR3.toLowerCase();
  let check: { readonly ok: boolean; readonly reason?: string } = baseCheck;
  if (check.ok && !composeMatches) {
    check = { ok: false, reason: "TDX compose_hash does not match pinned enclave release" };
  } else if (check.ok && !rtmr3Matches) {
    check = { ok: false, reason: "TDX RTMR3 does not match pinned enclave runtime measurement" };
  }
  const rawHex = attestation.rawQuoteHex?.replace(/^0x/i, "").trim() ?? "";
  const rawQuoteBytes = rawHex.length > 0 ? Math.floor(rawHex.length / 2) : 0;
  const isLiveTdx = Boolean(attestation.teeVerified && attestation.mode === "phase2-intel-tdx");
  let verificationUrl: string | null = null;
  if (attestation.verificationUrl) {
    try {
      const parsed = new URL(attestation.verificationUrl.trim());
      if (parsed.protocol === "https:" && parsed.hostname === "trust.phala.com") {
        verificationUrl = parsed.toString();
      }
    } catch {
      verificationUrl = null;
    }
  }
  return {
    isLiveTdx,
    verified: isLiveTdx && check.ok,
    check,
    rawQuoteBytes,
    verificationUrl,
    mrtdMatches,
    composeMatches,
    rtmr3Matches,
    rtmr3Value,
  };
}

export async function fetchAttestation(): Promise<AttestationReport> {
  const r = await privacyFetch(`${activeSolverUrl()}/v1/attestation`);
  if (!r.ok) throw new Error(`Attestation HTTP ${r.status}`);
  return (await r.json()) as AttestationReport;
}

export async function fetchRebalanceQuotes(): Promise<RebalanceRoute[]> {
  const r = await privacyFetch(`${activeSolverUrl()}/v1/rebalance-quotes`);
  if (!r.ok) throw new Error(`Rebalance quotes HTTP ${r.status}`);
  const j = (await r.json()) as { routes: RebalanceRoute[] };
  return (j.routes ?? []).filter((route) => {
    const u = route.route.toUpperCase();
    return u.includes("BNB") || u.includes("BSC");
  });
}

export async function readFarUsdcBalance(session: DemoAuthSession): Promise<number> {
  const root = hexToBytes(session.disposableRootHex);
  const far = deriveFarAccount(root);
  const rail = new ConfidentialIntentsRail({
    baseUrl: `${activeSolverUrl()}/v1/rail`,
    nearRpcUrl: NYM_NEAR_RPC_URL,
    headers: sessionAuthHeaders(session),
    fetchFn: privacyFetch,
  });
  await rail.authenticate(far.account, (p) => far.signRawPayload(p));
  const bals = await rail.getPrivateBalance(far.account);
  const hit = bals.find((b) => b.tokenId === FAR_USDC || b.tokenId.endsWith(`:${FAR_USDC}`));
  return Number(hit?.available ?? 0) / 1_000_000;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Watches fill settlement status until `CREDIT_SETTLED` arrives.
 * - Nym OFF: low-latency SSE `/v1/fills/:quoteId/events`.
 * - Nym ON:  non-streaming `GET /v1/fills/:quoteId` polling over `mixFetch`
 *            (never opens a clearnet SSE socket!).
 */
export async function waitForSellCreditSettled(
  session: DemoAuthSession,
  quoteId: string,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<boolean> {
  if (!quoteId) return false;
  const nymMode = isNymActive();
  const effectiveTimeoutMs = timeoutMs ?? (nymMode ? 45_000 : 16_000);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) return false;
    signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), effectiveTimeoutMs);
  if (nymMode) {
    try {
      const url = `${activeSolverUrl()}/v1/fills/${encodeURIComponent(quoteId)}`;
      const deadline = Date.now() + effectiveTimeoutMs;
      while (!ctrl.signal.aborted && Date.now() < deadline) {
        try {
          const r = await privacyFetch(url, {
            method: "GET",
            headers: sessionAuthHeaders(session),
            signal: ctrl.signal,
          });
          if (r.ok) {
            const snap = (await r.json()) as {
              state?: string;
              fill?: { creditStatus?: string };
              events?: Array<{ state?: string; fill?: { creditStatus?: string } }>;
            };
            if (snap.state === "CREDIT_SETTLED") return true;
            if (snap.state === "FILLED" && snap.fill?.creditStatus === "settled") return true;
            if (
              Array.isArray(snap.events) &&
              snap.events.some(
                (ev) =>
                  ev.state === "CREDIT_SETTLED" ||
                  (ev.state === "FILLED" && ev.fill?.creditStatus === "settled"),
              )
            ) {
              return true;
            }
            if (snap.state === "FAILED" || snap.state === "CANCELLED" || snap.state === "EXPIRED") {
              return false;
            }
          }
        } catch {
          if (ctrl.signal.aborted) return false;
        }
        await sleepAbortable(3_500, ctrl.signal);
      }
      return false;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      ctrl.abort();
    }
  }
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let switchedToNym = false;
  const unsubNym = subscribeNymState(() => {
    if (isNymActive()) {
      switchedToNym = true;
      ctrl.abort();
    }
  });
  try {
    const r = await fetch(`${SOLVER_URL}/v1/fills/${encodeURIComponent(quoteId)}/events`, {
      method: "GET",
      headers: {
        accept: "text/event-stream",
        ...sessionAuthHeaders(session),
      },
      signal: ctrl.signal,
    });
    if (!r.ok || !r.body) return false;
    reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          const ev = JSON.parse(raw) as { state?: string; fill?: { creditStatus?: string } };
          if (ev.state === "CREDIT_SETTLED") return true;
          if (ev.state === "FILLED" && ev.fill?.creditStatus === "settled") return true;
        } catch {
          // ignore malformed SSE line
        }
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    unsubNym();
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
    ctrl.abort();
    try {
      await reader?.cancel().catch(() => {});
    } catch {}
    try {
      reader?.releaseLock();
    } catch {}
    if (switchedToNym && !signal?.aborted) {
      return waitForSellCreditSettled(session, quoteId, signal, 45_000);
    }
  }
}

const PREWARM_WALLET_TTL_MS = 90_000;
const prewarmedEmptyBnbWallets = new Map<string, { readonly walletIndex: number; readonly address: string; readonly at: number }>();

export function _resetPrewarmedWalletsForTest(): void {
  prewarmedEmptyBnbWallets.clear();
}

/** Warms the keep-alive HTTPS connection to the Solver on mount (saves ~700 ms cold TLS on first Buy). */
export function prewarmSolverConnection(): void {
  if (isNymActive() || typeof fetch !== "function") return;
  void fetch(`${SOLVER_URL}/healthz`, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(4_000) }).catch(
    () => {},
  );
}

async function isBnbWalletEmpty(address: string): Promise<boolean | null> {
  try {
    const rpcUrl = `${activeSolverUrl()}/v1/rpc-proxy/bnb`;
    const balRes = await privacyFetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
      signal: AbortSignal.timeout(isNymActive() ? 20_000 : 3_500),
    });
    if (!balRes.ok) return null;
    const balJson = (await balRes.json()) as { result?: string };
    if (typeof balJson.result !== "string") return null;
    return BigInt(balJson.result) === 0n;
  } catch {
    return null;
  }
}

/**
 * Background pre-probe for the next 0-history BNB wallet W_i so clicking Buy resolves in 0 ms
 * instead of waiting ~300–600 ms on a serial RPC loop.
 */
export async function prewarmNextBnbWalletIndex(rootHex: string, startIndex: number): Promise<number | null> {
  if (!rootHex || !Number.isInteger(startIndex) || startIndex < 0) return null;
  const cacheKey = `${rootHex.slice(0, 16)}:${startIndex}`;
  const existing = prewarmedEmptyBnbWallets.get(cacheKey);
  if (existing && Date.now() - existing.at < PREWARM_WALLET_TTL_MS) {
    return existing.walletIndex;
  }
  try {
    const root = hexToBytes(rootHex);
    let idx = startIndex;
    for (let probe = 0; probe < 12; probe++) {
      const w = deriveFreshWallet(root, "bnb", idx);
      const empty = await isBnbWalletEmpty(w.address);
      if (empty === null) return null;
      if (empty) {
        prewarmedEmptyBnbWallets.set(cacheKey, { walletIndex: idx, address: w.address, at: Date.now() });
        return idx;
      }
      idx += 1;
    }
  } catch {
    // Non-fatal: Buy path falls back to inline probe cleanly
  }
  return null;
}

const ORACLE_CACHE_TTL_MS = 20_000;
const independentBnbSpotCache = new Map<string, { priceUsd: number; fetchedAtMs: number }>();
const independentBnbSpotInflight = new Map<string, Promise<number | null>>();

async function getIndependentBnbSpotUsd(address: string, fallbackPriceUsd: number): Promise<number | null> {
  const key = address.toLowerCase();
  const cached = independentBnbSpotCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < ORACLE_CACHE_TTL_MS) {
    return cached.priceUsd;
  }
  const existing = independentBnbSpotInflight.get(key);
  if (existing) return existing;
  const run = (async () => {
    try {
      // Routes through privacyFetch -> Nym Mixnet when active (zero clearnet token leak)
      const spots = await fetchOffCatalogSpotPrices(
        [{ chain: "bnb", address }],
        AbortSignal.timeout(isNymActive() ? 20_000 : 2_500),
      );
      const independent = spots[`bnb:${key}`];
      if (typeof independent === "number" && Number.isFinite(independent) && independent > 0) {
        independentBnbSpotCache.set(key, { priceUsd: independent, fetchedAtMs: Date.now() });
        return independent;
      }
    } catch {
      // Fall back to catalog spot when DexScreener is unreachable or token is pre-graduation Four.meme
    } finally {
      independentBnbSpotInflight.delete(key);
    }
    return Number.isFinite(fallbackPriceUsd) && fallbackPriceUsd > 0 ? fallbackPriceUsd : null;
  })();
  independentBnbSpotInflight.set(key, run);
  return run;
}

function createBlindFillClient(
  session: DemoAuthSession,
  token?: Pick<CatalogToken, "address" | "decimals" | "priceUsd">,
): BlindFillClient {
  const authHeaders = sessionAuthHeaders(session);
  const authedFetch: typeof fetch = (input, init) => {
    const merged = new Headers(init?.headers);
    for (const [k, v] of Object.entries(authHeaders)) {
      merged.set(k, v);
    }
    return privacyFetch(input, { ...init, headers: merged });
  };
  return new BlindFillClient({
    solverUrl: activeSolverUrl(),
    demoToken: session.authMode === "beta_invite" ? undefined : session.sessionToken,
    fetchFn: authedFetch,
    maxPriceDeviationBps: 1_500,
    priceOracle: token
      ? {
          getReferenceUsd: async (_c, tokAddr, rawAmt) => {
            if (tokAddr === FAR_USDC) return Number(rawAmt) / 1_000_000;
            if (tokAddr.toLowerCase() === token.address.toLowerCase()) {
              const spot = await getIndependentBnbSpotUsd(token.address, token.priceUsd);
              return spot ? (Number(rawAmt) / 10 ** token.decimals) * spot : null;
            }
            return null;
          },
        }
      : undefined,
  });
}

export interface LiveExecutionCallbacks {
  onTraceUpdate(steps: TraceStep[], rawSignedPayload?: string): void;
  onWalletAttempted?(index: number): void;
  onPosition?(pos: PositionRecord): void;
}

export async function executePrivateBuy(params: {
  readonly session: DemoAuthSession;
  readonly token: CatalogToken;
  readonly usdAmount: number;
  readonly walletIndex: number;
  readonly slippageBps?: number;
  readonly stealthSliceLabel?: string;
  readonly cb: LiveExecutionCallbacks;
}): Promise<{ fill: SolverFillResponse; quote: SolverQuoteResponse; position: PositionRecord; signedPayload: string }> {
  const { session, token, usdAmount, cb } = params;
  if (token.executable === false) {
    throw new Error(`${token.symbol} is read-only and not on the live BlindFill BNB execution allowlist.`);
  }
  const effectiveSlippageBps = clampSlippageBps(
    params.slippageBps ?? DEFAULT_BUY_SLIPPAGE_BPS,
    DEFAULT_BUY_SLIPPAGE_BPS,
  );
  const root = hexToBytes(session.disposableRootHex);
  const far = deriveFarAccount(root);
  let walletIndex = params.walletIndex;
  const cacheKey = `${session.disposableRootHex.slice(0, 16)}:${params.walletIndex}`;
  const prewarmed = prewarmedEmptyBnbWallets.get(cacheKey);
  let w = deriveFreshWallet(root, "bnb", walletIndex);
  let walletProbePromise: Promise<void>;
  if (prewarmed && Date.now() - prewarmed.at < PREWARM_WALLET_TTL_MS && prewarmed.walletIndex >= params.walletIndex) {
    walletIndex = prewarmed.walletIndex;
    w = deriveFreshWallet(root, "bnb", walletIndex);
    prewarmedEmptyBnbWallets.delete(cacheKey);
    // Overlap a fresh emptiness verification IN PARALLEL with client.quote() (0 ms added latency,
    // prevents cross-tab or CLI reuse of W_i inside the pre-warm window).
    walletProbePromise = (async () => {
      for (let probe = 0; probe < 12; probe++) {
        const empty = await isBnbWalletEmpty(w.address);
        if (empty === null || empty) break;
        walletIndex += 1;
        w = deriveFreshWallet(root, "bnb", walletIndex);
      }
    })();
  } else {
    // Run the empty-wallet probe in parallel with client.quote() since W_i is only needed at client.fill().
    walletProbePromise = (async () => {
      for (let probe = 0; probe < 12; probe++) {
        const empty = await isBnbWalletEmpty(w.address);
        if (empty === null || empty) break;
        walletIndex += 1;
        w = deriveFreshWallet(root, "bnb", walletIndex);
      }
    })();
  }
  const rail = new ConfidentialIntentsRail({
    baseUrl: `${activeSolverUrl()}/v1/rail`,
    nearRpcUrl: NYM_NEAR_RPC_URL,
    headers: sessionAuthHeaders(session),
    fetchFn: privacyFetch,
  });
  const client = createBlindFillClient(session, token);

  const steps: TraceStep[] = [];
  const t0 = performance.now();
  const tQ = performance.now();
  // Pre-warm independent BSC spot check concurrently with /v1/quote so Nym buys save an extra ~8-10s round-trip.
  const spotWarmPromise = getIndependentBnbSpotUsd(token.address, token.priceUsd).catch(() => null);
  const [quote] = await Promise.all([
    client.quote({
      chain: "bnb",
      side: "buy",
      tokenIn: FAR_USDC,
      tokenOut: token.address,
      amountIn: String(Math.round(usdAmount * 1_000_000)),
      slippageBps: effectiveSlippageBps,
      userFarId: far.account.accountId,
      builderCode: "unrlzd-bnb",
      builderFeeBps: 0,
    }),
    walletProbePromise,
    spotWarmPromise,
  ]);
  steps.push({
    step: "derive-w",
    label: `Derived fresh 0-history BNB wallet W_${walletIndex}`,
    ms: Math.round(performance.now() - t0),
    detail: `${w.address} (${w.path})`,
  });
  cb.onTraceUpdate([...steps]);
  const signedPayUsd = Number(BigInt(quote.payAmount)) / 1_000_000;
  if (!Number.isFinite(signedPayUsd) || Math.abs(signedPayUsd - quote.payAmountUsd) > 0.01) {
    throw new Error(
      `Quote payAmount ($${signedPayUsd.toFixed(4)}) does not match reported payAmountUsd ($${quote.payAmountUsd.toFixed(4)})`,
    );
  }
  const overheadCheck = validateBnbQuoteOverhead(signedPayUsd, usdAmount, session.maxSwapUsd);
  if (!overheadCheck.ok) {
    throw new Error(overheadCheck.reason);
  }
  steps.push({
    step: "solver-quote",
    label: "Solver quote & float reservation (15 s lock)",
    ms: Math.round(performance.now() - tQ),
    detail: `Pay $${quote.payAmountUsd.toFixed(3)} USDC incl. ${quote.refundableOverhead.nativeSymbol} overhead ($${quote.refundableOverhead.usdEstimate.toFixed(3)})`,
  });
  cb.onTraceUpdate([...steps]);

  let payloadToSign: string;
  let depAddress: string;
  let signPrepMs = 0;
  if (quote.depositAddress && quote.unsignedPaymentPayload) {
    depAddress = quote.depositAddress;
    payloadToSign = quote.unsignedPaymentPayload;
  } else {
    const unsigned = await rail.createPaymentIntent({
      from: far.account,
      toFarAccountId: quote.solverFarId,
      assetId: FAR_USDC,
      amount: quote.payAmount,
    });
    depAddress = unsigned.depositAddress;
    payloadToSign = unsigned.payload;
    signPrepMs = unsigned.quoteMs + unsigned.generateMs;
  }
  // Enforce recipient, signer, asset, and amount verification on BOTH payload paths before signing
  verifyTransferIntentPayload(payloadToSign, far.account.accountId, depAddress, FAR_USDC, quote.payAmount);

  const parsedPay = JSON.parse(payloadToSign) as {
    intents?: Array<{ receiver_id?: string; tokens?: Record<string, string> }>;
  };
  let movedTotal = 0n;
  for (const act of parsedPay.intents ?? []) {
    for (const [tokKey, v] of Object.entries(act.tokens ?? {})) {
      const imtMatch = /^imt:[a-zA-Z0-9_-]+:(.+)$/.exec(tokKey);
      if (tokKey !== FAR_USDC && imtMatch?.[1] !== FAR_USDC) {
        throw new Error(`Local check refused unexpected token "${tokKey}" in private payment intent`);
      }
      movedTotal += BigInt(v);
    }
  }
  if (movedTotal !== BigInt(quote.payAmount)) {
    throw new Error(`Local check refused mismatched intent total ${movedTotal} != ${quote.payAmount}`);
  }

  const signed = far.signRawPayload(payloadToSign);
  steps.push({
    step: "local-sign",
    label: "Verified & signed intents.far private payment locally on device",
    ms: signPrepMs,
    detail: `verifying_contract: intents.far · signer: ${far.account.accountId.slice(0, 10)}…`,
  });
  cb.onTraceUpdate([...steps], payloadToSign);

  cb.onWalletAttempted?.(walletIndex);
  // Pre-warm the next wallet index in the background so consecutive buys hit 0 ms wallet resolution.
  void prewarmNextBnbWalletIndex(session.disposableRootHex, walletIndex + 1);
  let fill: SolverFillResponse;
  try {
    fill = await client.fill({
      quoteId: quote.quoteId,
      recipientW: w.address,
      signedPaymentIntent: signed,
      depositAddress: depAddress,
      userFarId: far.account.accountId,
    });
  } catch (err) {
    // Once the signed payment has been dispatched, unknown/network errors must never claim "no funds were moved".
    throw markPaymentSentError(err);
  }
  const mergedSteps = [...steps, ...fill.traceSteps];
  cb.onTraceUpdate(mergedSteps, payloadToSign);

  const position: PositionRecord = {
    id: `${fill.fillId}`,
    chain: token.chain,
    tokenAddress: token.address,
    tokenSymbol: token.symbol,
    decimals: token.decimals,
    walletIndex,
    walletAddressW: w.address,
    walletPublicKeyW: w.publicKey,
    amountRaw: fill.deliveredAmount,
    initialAmountRaw: fill.deliveredAmount,
    usdSpent: usdAmount,
    initialUsdSpent: usdAmount,
    buyTxHash: fill.txHash,
    buyExplorerUrl: cleanHref(fill.explorerUrl) ?? `https://bscscan.com/tx/${fill.txHash}`,
    solverChainAddress: fill.solverChainAddress,
    buyMs: fill.settlementMs,
    openedAtMs: Date.now(),
    sold: false,
    realizedUsd: 0,
  };
  cb.onPosition?.(position);
  return { fill, quote, position, signedPayload: payloadToSign };
}

export async function executeStealthSplitBuy(params: {
  readonly session: DemoAuthSession;
  readonly token: CatalogToken;
  readonly totalUsd: number;
  readonly startWalletIndex: number;
  readonly availableUsdc?: number | null;
  readonly slippageBps?: number;
  readonly cb: LiveExecutionCallbacks;
}): Promise<{ positions: PositionRecord[]; nextIndex: number }> {
  const fit = computeFittingStealthSplits({
    totalUsd: params.totalUsd,
    availableUsdc: params.availableUsdc,
    chain: params.token.chain,
  });
  if (!fit.ok) {
    throw new Error(fit.reason);
  }
  const plan = planStealthSplit({
    totalAmount: BigInt(Math.round(params.totalUsd * 1_000_000)),
    minSplits: 2,
    maxSplits: fit.maxSplits,
    minStepDelayMs: 1_500,
    maxStepDelayMs: 3_500,
    startWalletIndex: params.startWalletIndex,
  });

  const positions: PositionRecord[] = [];
  let cursorIndex = params.startWalletIndex;
  for (let i = 0; i < plan.slices.length; i++) {
    const slice = plan.slices[i]!;
    if (slice.delayMs > 0) {
      const waitMs = slice.delayMs - (plan.slices[slice.sliceIndex - 1]?.delayMs ?? 0);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    const sliceUsd = Number(slice.amount) / 1_000_000;
    if (sliceUsd < 0.15) throw new Error(`Slice USD $${sliceUsd.toFixed(2)} too small`);
    const targetWalletIndex = Math.max(slice.walletIndex, cursorIndex);
    try {
      const res = await executePrivateBuy({
        session: params.session,
        token: params.token,
        usdAmount: sliceUsd,
        walletIndex: targetWalletIndex,
        slippageBps: params.slippageBps,
        cb: params.cb,
      });
      positions.push(res.position);
      cursorIndex = Math.max(cursorIndex + 1, res.position.walletIndex + 1);
    } catch (err) {
      const formatted = formatUserError(err);
      if (positions.length > 0) {
        throw new SolverApiError(
          `${positions.length} of ${plan.sliceCount} slices filled; slice ${i + 1} failed: ${formatted.message}`,
          { status: 400, code: formatted.code, stage: formatted.stage },
        );
      }
      throw err;
    }
  }
  return { positions, nextIndex: Math.max(params.startWalletIndex + plan.sliceCount, cursorIndex) };
}

export async function executePrivateSell(params: {
  readonly session: DemoAuthSession;
  readonly position: PositionRecord;
  readonly sellAmountRaw?: string;
  readonly slippageBps?: number;
  readonly cb: LiveExecutionCallbacks;
}): Promise<SolverFillResponse & { readonly sellQuoteId?: string }> {
  const { session, position, cb } = params;
  const effectiveSlippageBps = clampSlippageBps(
    params.slippageBps ?? DEFAULT_SELL_SLIPPAGE_BPS,
    DEFAULT_SELL_SLIPPAGE_BPS,
  );
  const amountIn = params.sellAmountRaw ?? position.amountRaw;
  const rawSell = BigInt(amountIn || "0");
  const rawAvail = BigInt(position.amountRaw || "0");
  if (rawSell <= 0n || rawSell > rawAvail) {
    throw new Error("Sell amount must be positive and within your held balance.");
  }
  const root = hexToBytes(session.disposableRootHex);
  const far = deriveFarAccount(root);
  const w = deriveFreshWallet(root, position.chain, position.walletIndex);
  const client = createBlindFillClient(session, {
    address: position.tokenAddress,
    decimals: position.decimals,
    priceUsd: 0,
  });

  const steps: TraceStep[] = [];
  const t0 = performance.now();
  const prep = await client.prepareSell({
    chain: position.chain,
    tokenAddress: position.tokenAddress,
    amountIn,
    walletAddressW: w.address,
    walletPublicKeyW: w.publicKey,
    slippageBps: effectiveSlippageBps,
    userFarId: far.account.accountId,
  });
  steps.push({
    step: "sell-prepare",
    label: `Solver prepared allowlisted ${position.chain.toUpperCase()} sell`,
    ms: Math.round(performance.now() - t0),
    detail: `Expected ≈ $${prep.expectedOutUsd.toFixed(3)} -> intents.far`,
  });
  cb.onTraceUpdate([...steps]);

  const tSign = performance.now();
  if (prep.signingPayload.kind !== "evm-steps") {
    throw new Error(`Refusing non-BNB sell signing payload kind "${prep.signingPayload.kind}" on BNB Chain terminal.`);
  }
  const { chainId, steps: evmSteps } = prep.signingPayload;
  const sellCheck = validateBnbSellSteps({
    chainId,
    tokenAddress: position.tokenAddress,
    expectedSolverChainAddress: position.solverChainAddress,
    receivedSolverChainAddress: prep.solverChainAddress,
    maxApproveRaw: rawSell,
    steps: evmSteps,
  });
  if (!sellCheck.ok) {
    throw new Error(sellCheck.reason);
  }
  const signedPayload: { kind: "evm-steps"; signedTxsHex: string[] } = {
    kind: "evm-steps",
    signedTxsHex: evmSteps.map((s) =>
      signEvmTransaction(
        {
          chainId,
          nonce: s.nonce,
          maxPriorityFeePerGas: BigInt(s.maxPriorityFeePerGas),
          maxFeePerGas: BigInt(s.maxFeePerGas),
          gasLimit: BigInt(s.gasLimit),
          to: s.to,
          value: BigInt(s.value),
          data: s.data,
        },
        w.privateKey,
      ),
    ),
  };

  steps.push({
    step: "sell-sign",
    label: `Signed locally with W_${position.walletIndex}`,
    ms: Math.round(performance.now() - tSign),
    detail: `Key ${w.address.slice(0, 12)}… never leaves this device`,
  });
  cb.onTraceUpdate([...steps]);

  let fill: SolverFillResponse;
  try {
    fill = await client.submitSell({
      quoteId: prep.quoteId,
      chain: position.chain,
      userFarId: far.account.accountId,
      walletAddressW: w.address,
      signedPayload,
    });
  } catch (err) {
    throw markPaymentSentError(err);
  }
  cb.onTraceUpdate([...steps, ...fill.traceSteps]);
  return { ...fill, sellQuoteId: prep.quoteId };
}
