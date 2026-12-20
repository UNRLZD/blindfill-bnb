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
import { resolveLaunchpad } from "./lib/launchpad.js";
import { loginBetaInvite as loginBetaInviteCore } from "./lib/api.js";
import {
  VERIFIED_FLAP_ADDRS,
  VERIFIED_FLAP_ADDR_SET,
  VERIFIED_PCS_MEME_ADDRS,
} from "./lib/bnbCatalogSeeds.js";
import { validateBnbQuoteOverhead, validateBnbSellSteps } from "./lib/limits.js";
import type { AuthSession } from "./lib/types.js";
import { formatUserError } from "./lib/formatError.js";

export const DEFAULT_SOLVER_URL = "/api";
export const PINNED_TDX_MRTD =
  "2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70";
export const PINNED_TDX_COMPOSE_HASH =
  "bce3bb41f637beced97f9f33f2e59c35f6a73205cf245ded0ff6893af4f6b4ea";
export const PINNED_TDX_RTMR3 =
  "3011aa5a0eb8ba476b2bc29291deac7ee1e23ad8c2e842e8a1937d4f277cbadb2566005e3b505ab5ea92098079fdeaaa";
const rawEnvSolverUrl = (import.meta.env.VITE_SOLVER_URL as string | undefined)?.trim();
export const SOLVER_URL = (rawEnvSolverUrl && rawEnvSolverUrl.length > 0 ? rawEnvSolverUrl : DEFAULT_SOLVER_URL).replace(
  /\/+$/,
  "",
);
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

const BROWSER_GECKO_TF_MAP: Readonly<Record<CandleTimeframe, { path: string; aggregate: number }>> = {
  "1m": { path: "minute", aggregate: 1 },
  "5m": { path: "minute", aggregate: 5 },
  "15m": { path: "minute", aggregate: 15 },
  "1H": { path: "hour", aggregate: 1 },
  "4H": { path: "hour", aggregate: 4 },
  "1D": { path: "day", aggregate: 1 },
};

async function fetchBrowserBscCandles(
  address: string,
  tf: CandleTimeframe,
  signal?: AbortSignal,
): Promise<CandleBar[]> {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return [];
  const spec = BROWSER_GECKO_TF_MAP[tf] ?? BROWSER_GECKO_TF_MAP["5m"];
  try {
    const poolsRes = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/bsc/tokens/${encodeURIComponent(address.toLowerCase())}/pools?page=1`,
      { headers: { accept: "application/json" }, signal },
    );
    if (!poolsRes.ok) return [];
    const poolsJson = (await poolsRes.json()) as { data?: Array<{ attributes?: { address?: string } }> };
    const poolAddr = poolsJson?.data?.[0]?.attributes?.address;
    if (!poolAddr || !/^0x[0-9a-f]{40}$/i.test(poolAddr)) return [];
    const ohlcvRes = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/bsc/pools/${encodeURIComponent(poolAddr)}/ohlcv/${spec.path}?aggregate=${spec.aggregate}&limit=150`,
      { headers: { accept: "application/json" }, signal },
    );
    if (!ohlcvRes.ok) return [];
    const ohlcvJson = (await ohlcvRes.json()) as { data?: { attributes?: { ohlcv_list?: number[][] } } };
    const list = ohlcvJson?.data?.attributes?.ohlcv_list ?? [];
    const out: CandleBar[] = [];
    for (const row of list) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const [t, o, h, l, c, v] = row;
      if (
        typeof t === "number" && typeof o === "number" && typeof h === "number" &&
        typeof l === "number" && typeof c === "number" && o > 0 && h > 0 && l > 0 && c > 0
      ) {
        out.push({ t, o, h, l, c, v: typeof v === "number" && v >= 0 ? v : 0 });
      }
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  } catch {
    return [];
  }
}

export async function fetchCandles(
  chain: ChainId,
  address: string,
  tf: CandleTimeframe,
  signal?: AbortSignal,
): Promise<CandleBar[]> {
  try {
    const url = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=${encodeURIComponent(tf)}`;
    const r = await fetch(url, { signal });
    if (r.ok) {
      const j: unknown = await r.json();
      const bars = normalizeCandles(j);
      if (bars.length > 0) return bars;
    }
    if (tf === "15m") {
      const fallbackUrl = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=5m`;
      const fr = await fetch(fallbackUrl, { signal });
      if (fr.ok) {
        const fj: unknown = await fr.json();
        const agg = aggregateCandles(normalizeCandles(fj), 900);
        if (agg.length > 0) return agg;
      }
    }
    if (tf === "4H" || tf === "1D") {
      const fallbackUrl = `${SOLVER_URL}/v1/candles?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}&tf=1H`;
      const fr = await fetch(fallbackUrl, { signal });
      if (fr.ok) {
        const fj: unknown = await fr.json();
        const agg = aggregateCandles(normalizeCandles(fj), tf === "4H" ? 14_400 : 86_400);
        if (agg.length > 0) return agg;
      }
    }
    if (chain === "bnb") {
      return await fetchBrowserBscCandles(address, tf, signal);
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
  try {
    const r = await fetch(`${SOLVER_URL}/healthz`, { signal });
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

async function fetchBrowserBscInsights(
  address: string,
  signal?: AbortSignal,
): Promise<TokenInsightsResponse | null> {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return null;
  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/bsc/${encodeURIComponent(address)}`, {
      headers: { accept: "application/json" },
      signal,
    });
    if (!r.ok) return null;
    const raw = (await r.json()) as unknown;
    const pairs = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { pairs?: unknown }).pairs)
        ? (raw as { pairs: unknown[] }).pairs
        : [];
    const bscPairs = pairs.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object" && (item as Record<string, unknown>).chainId === "bsc"),
    );
    if (bscPairs.length === 0) return null;
    bscPairs.sort(
      (a, b) =>
        Number((b.liquidity as { usd?: number } | undefined)?.usd ?? 0) -
        Number((a.liquidity as { usd?: number } | undefined)?.usd ?? 0),
    );
    const top = bscPairs[0]!;
    const tx24 = (top.txns as { h24?: { buys?: number; sells?: number } } | undefined)?.h24;
    const buys = toNonNegNumber(tx24?.buys);
    const sells = toNonNegNumber(tx24?.sells);
    const vol24 = toNonNegNumber((top.volume as { h24?: number } | undefined)?.h24);
    const totalTx = buys + sells;
    // The pair feed reports aggregate USD volume and directional counts.
    const buyVolUsd = totalTx > 0 ? (vol24 * buys) / totalTx : 0;
    const sellVolUsd = totalTx > 0 ? Math.max(0, vol24 - buyVolUsd) : 0;
    const pc = top.priceChange as { m5?: number; h1?: number; h4?: number; h24?: number } | undefined;
    const info = top.info as {
      websites?: Array<{ url?: string }>;
      socials?: Array<{ type?: string; url?: string }>;
    } | undefined;
    return {
      changes: {
        m5: toFiniteOrNull(pc?.m5),
        h1: toFiniteOrNull(pc?.h1),
        h4: toFiniteOrNull(pc?.h4),
        h24: toFiniteOrNull(pc?.h24),
      },
      activity24h: { buys, sells, buyVolUsd, sellVolUsd, estimatedVolume: true, buyers: 0, sellers: 0 },
      security: { passedCount: 0, watchCount: 0, checks: [] },
      socials: {
        website: cleanHref(info?.websites?.[0]?.url),
        twitter: cleanHref(info?.socials?.find((s) => s.type === "twitter")?.url),
        telegram: cleanHref(info?.socials?.find((s) => s.type === "telegram")?.url),
        explorerUrl: `https://bscscan.com/token/${address}`,
      },
      recentTrades: [],
      holders: null,
      createdAtMs: toFiniteOrNull(top.pairCreatedAt),
    };
  } catch {
    return null;
  }
}

async function fetchBrowserBscTrades(
  address: string,
  signal?: AbortSignal,
): Promise<TokenRecentTrade[]> {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return [];
  try {
    const poolsRes = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/bsc/tokens/${encodeURIComponent(address.toLowerCase())}/pools?page=1`,
      { headers: { accept: "application/json" }, signal },
    );
    if (!poolsRes.ok) return [];
    const poolsJson = (await poolsRes.json()) as { data?: Array<{ attributes?: { address?: string } }> };
    const poolAddr = poolsJson?.data?.[0]?.attributes?.address?.trim();
    if (!poolAddr || !/^0x[0-9a-f]{40}$/i.test(poolAddr)) return [];
    const tradesRes = await fetch(
      `https://api.geckoterminal.com/api/v2/networks/bsc/pools/${encodeURIComponent(poolAddr)}/trades?trade_volume_in_usd_greater_than=0`,
      { headers: { accept: "application/json" }, signal },
    );
    if (!tradesRes.ok) return [];
    const j = (await tradesRes.json()) as {
      data?: Array<{
        id?: string;
        attributes?: {
          kind?: string;
          volume_in_usd?: string;
          from_token_amount?: string;
          to_token_amount?: string;
          price_from_in_usd?: string;
          price_to_in_usd?: string;
          tx_hash?: string;
          tx_from_address?: string;
          block_timestamp?: string;
        };
      }>;
    };
    const out: TokenRecentTrade[] = [];
    for (const item of (j.data ?? []).slice(0, 40)) {
      const a = item.attributes;
      if (!a) continue;
      const side: "buy" | "sell" = a.kind === "sell" ? "sell" : "buy";
      const amountUsd = Number(a.volume_in_usd ?? 0);
      const priceUsd = Number(side === "buy" ? (a.price_to_in_usd ?? a.price_from_in_usd ?? 0) : (a.price_from_in_usd ?? a.price_to_in_usd ?? 0));
      const rawAmt = Number(side === "buy" ? (a.to_token_amount ?? 0) : (a.from_token_amount ?? 0));
      const tokenAmount = rawAmt > 0 ? rawAmt : (priceUsd > 0 ? amountUsd / priceUsd : 0);
      const timeMs = a.block_timestamp ? Date.parse(a.block_timestamp) : Date.now();
      if (!Number.isFinite(amountUsd) || amountUsd <= 0 || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;
      const txHash = a.tx_hash?.trim() ?? "";
      out.push({
        id: item.id ?? (txHash ? `${txHash}-${side}` : `gt-${timeMs}-${out.length}`),
        side,
        priceUsd,
        amountUsd,
        tokenAmount: Number.isFinite(tokenAmount) && tokenAmount > 0 ? tokenAmount : 0,
        maker: a.tx_from_address?.trim() ?? "",
        timeMs: Number.isFinite(timeMs) ? timeMs : Date.now(),
        txUrl: txHash ? `https://bscscan.com/tx/${txHash}` : undefined,
      });
    }
    out.sort((a, b) => b.timeMs - a.timeMs);
    return out;
  } catch {
    return [];
  }
}

export async function fetchTokenInsights(
  chain: ChainId,
  address: string,
  signal?: AbortSignal,
): Promise<TokenInsightsResponse | null> {
  let result: TokenInsightsResponse | null = null;
  try {
    const url = `${SOLVER_URL}/v1/token-insights?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`;
    const r = await fetch(url, { signal });
    if (r.ok) {
      const j: unknown = await r.json();
      result = normalizeTokenInsights(j);
    }
  } catch {
    // A network error or invalid JSON can also leave the solver without insights.
  }
  if (!result && chain === "bnb" && !signal?.aborted) {
    result = await fetchBrowserBscInsights(address, signal);
  }
  if (result && result.recentTrades.length === 0 && chain === "bnb" && !signal?.aborted) {
    const liveTrades = await fetchBrowserBscTrades(address, signal);
    if (liveTrades.length > 0) {
      return { ...result, recentTrades: liveTrades };
    }
  }
  return result;
}

export async function fetchTickers(signal?: AbortSignal): Promise<TickerQuote[]> {
  try {
    const r = await fetch(`${SOLVER_URL}/v1/tickers`, { signal });
    if (!r.ok) return [];
    const j: unknown = await r.json();
    return normalizeTickers(j).filter((t) => t.symbol === "BNB" || t.symbol === "NEAR");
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
      "This invite code is already linked to a different browser session (each browser/site needs its own unused code).",
    );
  }
  return {
    ...raw,
    ...invitePatch,
    disposableRootHex: localSeed.rootHex,
    farAccountId: respFarId || localSeed.farAccountId,
  };
}

export async function loginInvite(inviteCode: string): Promise<DemoAuthSession> {
  const trimmed = inviteCode.trim();
  const localSeed = await getOrCreateBrowserDemoSeed(trimmed);
  const r = await fetch(`${SOLVER_URL}/v1/demo/login`, {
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
  return {
    ...resolveDemoLoginSession(j, localSeed, trimmed),
    authMode: "demo_code",
  };
}

export async function loginBetaInvite(inviteCode: string, rootHex?: string): Promise<DemoAuthSession> {
  const auth = await loginBetaInviteCore(inviteCode, rootHex);
  return {
    authMode: "beta_invite",
    sessionToken: auth.sessionToken,
    inviteId: auth.inviteId,
    inviteCode: inviteCode.trim(),
    disposableRootHex: auth.rootHex,
    farAccountId: auth.farAccountId,
    budgetCapUsd: auth.budgetCapUsd ?? 0,
    maxSwapUsd: auth.maxSwapUsd,
    remainingUsd: auth.remainingUsd ?? 0,
    fundedNote: auth.fundedNote,
    isFoundingBeta: auth.isFoundingBeta,
    kolId: auth.kolId,
    expiresAtMs: auth.expiresAtMs,
  };
}

async function fetchBrowserSeedTokens(): Promise<CatalogToken[]> {
  try {
    const seeds = [...VERIFIED_FLAP_ADDRS, ...VERIFIED_PCS_MEME_ADDRS];
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/bsc/${seeds.join(",")}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!r.ok) return [];
    const raw = (await r.json()) as unknown;
    const pairs = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { pairs?: unknown }).pairs)
        ? (raw as { pairs: unknown[] }).pairs
        : [];
    const best = new Map<string, Record<string, unknown>>();
    for (const item of pairs) {
      if (!item || typeof item !== "object") continue;
      const p = item as Record<string, unknown>;
      if (p.chainId !== "bsc") continue;
      if (String(p.dexId ?? "").toLowerCase() !== "pancakeswap") continue;
      const base = p.baseToken as { address?: string } | undefined;
      const addr = base?.address?.trim().toLowerCase();
      if (!addr || !/^0x[0-9a-f]{40}$/i.test(addr)) continue;
      const liq = Number((p.liquidity as { usd?: number } | undefined)?.usd ?? 0);
      const isFlap = VERIFIED_FLAP_ADDR_SET.has(addr);
      if (liq < (isFlap ? 5_000 : 50_000)) continue;
      const prev = best.get(addr);
      const prevLiq = Number((prev?.liquidity as { usd?: number } | undefined)?.usd ?? 0);
      if (!prev || liq > prevLiq) best.set(addr, p);
    }
    const out: CatalogToken[] = [];
    for (const [addr, p] of best) {
      const base = p.baseToken as { symbol?: string; name?: string } | undefined;
      const priceUsd = Number(p.priceUsd ?? 0);
      if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;
      const sym = base?.symbol?.trim() || "TOKEN";
      const isFlap = VERIFIED_FLAP_ADDR_SET.has(addr);
      const rawImg = (p.info as { imageUrl?: string } | undefined)?.imageUrl?.trim();
      const icon = rawImg && rawImg.startsWith("https://") && !rawImg.includes("missing.png") ? rawImg : undefined;
      if (!icon) continue;
      out.push({
        chain: "bnb",
        address: addr,
        symbol: sym,
        name: base?.name?.trim() || sym,
        decimals: 18,
        priceUsd,
        liquidityUsd: Number((p.liquidity as { usd?: number } | undefined)?.usd ?? 0),
        vol24hUsd: Number((p.volume as { h24?: number } | undefined)?.h24 ?? 0),
        mcapUsd: Number(p.marketCap ?? p.fdv ?? 0),
        change5mPct: Number((p.priceChange as { m5?: number } | undefined)?.m5 ?? 0),
        change24hPct: Number((p.priceChange as { h24?: number } | undefined)?.h24 ?? 0),
        icon,
        venue: isFlap ? "Flap" : "PancakeSwap",
        verifiedPool: isFlap,
        executable: true,
      });
    }
    out.sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
    return out;
  } catch {
    return [];
  }
}

function mergeCatalogTokens(base: readonly CatalogToken[], extra: readonly CatalogToken[]): CatalogToken[] {
  const byAddr = new Map<string, CatalogToken>();
  for (const t of base) {
    byAddr.set(t.address.toLowerCase(), t);
  }
  for (const e of extra) {
    const key = e.address.toLowerCase();
    const cur = byAddr.get(key);
    if (!cur) {
      byAddr.set(key, e);
    } else if (e.icon && !cur.icon) {
      byAddr.set(key, { ...cur, icon: e.icon });
    }
  }
  return Array.from(byAddr.values()).slice(0, 96);
}

const BROWSER_EXCLUDED_SYMBOLS = new Set(["WBNB", "BNB", "USDT", "USDC", "BUSD", "USD1", "FDUSD", "WETH", "ETH", "BTCB"]);

async function fetchBrowserGeckoBscPools(): Promise<CatalogToken[]> {
  const endpoints = [
    "https://api.geckoterminal.com/api/v2/networks/bsc/trending_pools?include=base_token&page=1",
    "https://api.geckoterminal.com/api/v2/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=1",
    "https://api.geckoterminal.com/api/v2/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=2",
    "https://api.geckoterminal.com/api/v2/networks/bsc/dexes/four-meme/pools?include=base_token&page=1",
  ];
  const pages = await Promise.all(
    endpoints.map((u) =>
      fetch(u, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5_000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ),
  );
  const out: CatalogToken[] = [];
  const seen = new Set<string>();
  const seenSym = new Set<string>();
  for (const j of pages) {
    if (!j || typeof j !== "object") continue;
    const rec = j as {
      data?: Array<{
        attributes?: {
          base_token_price_usd?: string;
          reserve_in_usd?: string;
          fdv_usd?: string;
          market_cap_usd?: string | null;
          volume_usd?: { h24?: string };
          price_change_percentage?: { m5?: string; h24?: string };
        };
        relationships?: { base_token?: { data?: { id?: string } }; dex?: { data?: { id?: string } } };
      }>;
      included?: Array<{
        id?: string;
        type?: string;
        attributes?: { address?: string; name?: string; symbol?: string; decimals?: number; image_url?: string | null };
      }>;
    };
    const tokMap = new Map<string, { address: string; symbol: string; name: string; decimals: number; icon?: string }>();
    for (const inc of rec.included ?? []) {
      if (inc.type !== "token" || !inc.id || !inc.attributes?.address) continue;
      const addr = inc.attributes.address.trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/i.test(addr)) continue;
      const rawImg = inc.attributes.image_url?.trim();
      const icon = rawImg && rawImg.startsWith("https://") && !rawImg.includes("missing.png") ? rawImg : undefined;
      tokMap.set(inc.id, {
        address: addr,
        symbol: inc.attributes.symbol?.trim() || "TOKEN",
        name: inc.attributes.name?.trim() || inc.attributes.symbol?.trim() || "Token",
        decimals: typeof inc.attributes.decimals === "number" ? inc.attributes.decimals : 18,
        icon,
      });
    }
    for (const pool of rec.data ?? []) {
      const baseId = pool.relationships?.base_token?.data?.id;
      if (!baseId) continue;
      const tok = tokMap.get(baseId);
      if (!tok || !tok.icon || seen.has(tok.address)) continue;
      const symKey = tok.symbol.toUpperCase();
      if (BROWSER_EXCLUDED_SYMBOLS.has(symKey) || seenSym.has(symKey)) continue;
      const priceUsd = Number(pool.attributes?.base_token_price_usd ?? 0);
      const liquidityUsd = Number(pool.attributes?.reserve_in_usd ?? 0);
      if (!Number.isFinite(priceUsd) || priceUsd <= 0 || !Number.isFinite(liquidityUsd) || liquidityUsd < 2_000) continue;
      const dexId = (pool.relationships?.dex?.data?.id ?? "").toLowerCase();
      const venue = dexId.includes("four")
        ? "Four.meme"
        : VERIFIED_FLAP_ADDR_SET.has(tok.address)
          ? "Flap"
          : "PancakeSwap";
      seen.add(tok.address);
      seenSym.add(symKey);
      out.push({
        chain: "bnb",
        address: tok.address,
        symbol: tok.symbol,
        name: tok.name,
        decimals: tok.decimals,
        priceUsd,
        liquidityUsd,
        vol24hUsd: Number(pool.attributes?.volume_usd?.h24 ?? 0),
        mcapUsd: Number(pool.attributes?.market_cap_usd ?? pool.attributes?.fdv_usd ?? 0),
        change5mPct: Number(pool.attributes?.price_change_percentage?.m5 ?? 0),
        change24hPct: Number(pool.attributes?.price_change_percentage?.h24 ?? 0),
        icon: tok.icon,
        venue,
        verifiedPool: venue === "Four.meme" || venue === "Flap",
        executable: true,
      });
    }
  }
  return out;
}

async function enrichMissingFourMemeIconsBrowser(tokens: readonly CatalogToken[]): Promise<CatalogToken[]> {
  const missing = tokens.filter((t) => !t.icon);
  if (missing.length === 0) return [...tokens];

  const iconByAddr = new Map<string, string>();
  const dsAddrs = missing.slice(0, 30).map((t) => t.address.toLowerCase());
  const fmTargets = missing
    .filter((t) => resolveLaunchpad(t).originLaunchpad === "fourmeme" || t.address.toLowerCase().endsWith("4444") || t.address.toLowerCase().endsWith("ffff"))
    .slice(0, 16);

  await Promise.all([
    dsAddrs.length > 0
      ? fetch(`https://api.dexscreener.com/tokens/v1/bsc/${dsAddrs.join(",")}`, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(4_000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((raw) => {
            const pairs = Array.isArray(raw) ? raw : (raw as { pairs?: unknown[] } | null)?.pairs ?? [];
            for (const item of pairs) {
              if (!item || typeof item !== "object") continue;
              const p = item as { chainId?: string; baseToken?: { address?: string }; info?: { imageUrl?: string } };
              if (p.chainId !== "bsc") continue;
              const addr = p.baseToken?.address?.trim().toLowerCase();
              const img = p.info?.imageUrl?.trim();
              if (addr && img && img.startsWith("https://") && !img.includes("missing.png") && !iconByAddr.has(addr)) {
                iconByAddr.set(addr, img);
              }
            }
          })
          .catch(() => {})
      : Promise.resolve(),
    ...fmTargets.map(async (t) => {
      try {
        const r = await fetch(
          `https://four.meme/meme-api/v1/private/token/get/v2?address=${encodeURIComponent(t.address)}`,
          { headers: { accept: "application/json" }, signal: AbortSignal.timeout(4_000) },
        );
        if (!r.ok) return;
        const j = (await r.json()) as { data?: { image?: string } };
        const img = j?.data?.image?.trim();
        if (img && img.startsWith("https://") && !img.includes("missing.png")) {
          iconByAddr.set(t.address.toLowerCase(), img);
        }
      } catch {
        // Ignore individual lookup errors
      }
    }),
  ]);

  const enriched = iconByAddr.size === 0
    ? [...tokens]
    : tokens.map((t) => (t.icon ? t : { ...t, icon: iconByAddr.get(t.address.toLowerCase()) }));
  const withIcons = enriched.filter((t) => Boolean(t.icon));
  return withIcons.length >= 40 ? withIcons : enriched;
}

export async function fetchCatalog(): Promise<CatalogToken[]> {
  let rows: CatalogToken[] = [];
  try {
    const enriched = await fetch(`${SOLVER_URL}/bnb-catalog`);
    if (enriched.ok) {
      const ej = (await enriched.json()) as { tokens?: CatalogToken[] };
      rows = (ej.tokens ?? [])
        .filter((t) => t.chain === "bnb")
        .map((t) => ({ ...t, executable: t.executable ?? true }));
    }
  } catch {
    // Fall back to direct solver /v1/tokens below
  }
  if (rows.length === 0) {
    const r = await fetch(`${SOLVER_URL}/v1/tokens`);
    if (!r.ok) throw new Error(`Token catalog HTTP ${r.status}`);
    const j = (await r.json()) as { tokens: CatalogToken[] };
    rows = (j.tokens ?? [])
      .filter((t) => t.chain === "bnb")
      .map((t) => ({ ...t, executable: t.executable ?? true }));
  }
  const hasFlap = rows.some((t) => t.venue === "Flap");
  if (rows.length < 65 || !hasFlap) {
    const [browserSeeds, geckoBsc] = await Promise.all([
      fetchBrowserSeedTokens(),
      rows.length < 65 ? fetchBrowserGeckoBscPools() : Promise.resolve([]),
    ]);
    const extra = [...browserSeeds, ...geckoBsc];
    if (extra.length > 0) {
      rows = mergeCatalogTokens(rows, extra);
    }
  }
  return enrichMissingFourMemeIconsBrowser(rows);
}

const DEXSCREENER_TOKENS_URL = "https://api.dexscreener.com/latest/dex/tokens";
const DEXSCREENER_CHUNK_SIZE = 30;
const DEXSCREENER_MIN_LIQUIDITY_USD = 500;
const DEXSCREENER_TIMEOUT_MS = 8_000;
const DEXSCREENER_CHAIN_ID: Record<ChainId, string> = {
  solana: "solana",
  base: "base",
  robinhood: "robinhood",
  near: "near",
  bnb: "bsc",
};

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
 * Fetches live USD spot prices for open holdings that have rotated off the 30-token trending catalog.
 * Strictly validates chainId + baseToken.address (case-sensitive on Solana) and selects the highest-liquidity pool.
 */
export async function fetchOffCatalogSpotPrices(
  tokens: ReadonlyArray<{ readonly chain: ChainId; readonly address: string }>,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const requested = new Map<string, { readonly key: string; readonly chain: ChainId; readonly address: string }>();
  const uniqueAddresses: string[] = [];
  const seenQueryAddrs = new Set<string>();

  for (const item of tokens) {
    const address = typeof item.address === "string" ? item.address.trim() : "";
    if (!address) continue;
    const key = `${item.chain}:${address.toLowerCase()}`;
    if (!requested.has(key)) {
      requested.set(key, { key, chain: item.chain, address });
    }
    const queryKey = item.chain === "solana" ? address : address.toLowerCase();
    if (!seenQueryAddrs.has(queryKey)) {
      seenQueryAddrs.add(queryKey);
      uniqueAddresses.push(address);
    }
  }

  if (requested.size === 0 || uniqueAddresses.length === 0) return {};

  // Index requested tokens by `${dexChainId}:${addressLower}` for O(1) lookup per pair
  const byChainAndAddrLower = new Map<
    string,
    Array<{ readonly key: string; readonly chain: ChainId; readonly address: string }>
  >();
  for (const req of requested.values()) {
    const lookupKey = `${DEXSCREENER_CHAIN_ID[req.chain]}:${req.address.toLowerCase()}`;
    const list = byChainAndAddrLower.get(lookupKey);
    if (list) list.push(req);
    else byChainAndAddrLower.set(lookupKey, [req]);
  }

  const best = new Map<string, { readonly priceUsd: number; readonly liquidityUsd: number; readonly volume24h: number }>();

  for (let i = 0; i < uniqueAddresses.length; i += DEXSCREENER_CHUNK_SIZE) {
    if (signal?.aborted) break;
    const chunk = uniqueAddresses.slice(i, i + DEXSCREENER_CHUNK_SIZE);
    const url = `${DEXSCREENER_TOKENS_URL}/${chunk.map((a) => encodeURIComponent(a)).join(",")}`;
    const timed = createTimedFetchSignal(signal, DEXSCREENER_TIMEOUT_MS);
    try {
      const r = await fetch(url, { signal: timed.signal });
      if (!r.ok) continue;
      const raw: unknown = await r.json();
      const pairs =
        raw && typeof raw === "object" && Array.isArray((raw as { pairs?: unknown }).pairs)
          ? (raw as { pairs: unknown[] }).pairs
          : null;
      if (!pairs) continue;

      for (const item of pairs) {
        if (!item || typeof item !== "object") continue;
        const pair = item as Record<string, unknown>;
        const pairChain = typeof pair.chainId === "string" ? pair.chainId : "";
        const baseTok =
          pair.baseToken && typeof pair.baseToken === "object"
            ? (pair.baseToken as Record<string, unknown>)
            : null;
        const baseAddr = typeof baseTok?.address === "string" ? baseTok.address.trim() : "";
        if (!pairChain || !baseAddr) continue;

        const candidates = byChainAndAddrLower.get(`${pairChain}:${baseAddr.toLowerCase()}`);
        if (!candidates) continue;

        const priceUsd = Number(pair.priceUsd);
        if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;

        const liqObj =
          pair.liquidity && typeof pair.liquidity === "object"
            ? (pair.liquidity as Record<string, unknown>)
            : null;
        const volObj =
          pair.volume && typeof pair.volume === "object"
            ? (pair.volume as Record<string, unknown>)
            : null;
        const rawLiq = Number(liqObj?.usd ?? 0);
        const rawVol = Number(volObj?.h24 ?? 0);
        const liquidityUsd = Number.isFinite(rawLiq) && rawLiq > 0 ? rawLiq : 0;
        if (liquidityUsd < DEXSCREENER_MIN_LIQUIDITY_USD) continue;
        const volume24h = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 0;

        for (const req of candidates) {
          if (pairChain !== DEXSCREENER_CHAIN_ID[req.chain]) continue;
          const addrMatches =
            req.chain === "solana"
              ? baseAddr === req.address
              : baseAddr.toLowerCase() === req.address.toLowerCase();
          if (!addrMatches) continue;

          const prev = best.get(req.key);
          if (
            !prev ||
            liquidityUsd > prev.liquidityUsd ||
            (liquidityUsd === prev.liquidityUsd && volume24h > prev.volume24h)
          ) {
            best.set(req.key, { priceUsd, liquidityUsd, volume24h });
          }
        }
      }
    } catch {
      // Rate-limited, offline, timed out, or aborted -> degrade gracefully without crashing UI
      continue;
    } finally {
      timed.cleanup();
    }
  }

  const out: Record<string, number> = {};
  for (const [k, entry] of best) {
    out[k] = entry.priceUsd;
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
  const r = await fetch(`${SOLVER_URL}/v1/attestation`);
  if (!r.ok) throw new Error(`Attestation HTTP ${r.status}`);
  return (await r.json()) as AttestationReport;
}

export async function fetchRebalanceQuotes(): Promise<RebalanceRoute[]> {
  const r = await fetch(`${SOLVER_URL}/v1/rebalance-quotes`);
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
    baseUrl: `${SOLVER_URL}/v1/rail`,
    headers: sessionAuthHeaders(session),
  });
  await rail.authenticate(far.account, (p) => far.signRawPayload(p));
  const bals = await rail.getPrivateBalance(far.account);
  const hit = bals.find((b) => b.tokenId === FAR_USDC || b.tokenId.endsWith(`:${FAR_USDC}`));
  return Number(hit?.available ?? 0) / 1_000_000;
}

async function isBnbWalletEmpty(address: string): Promise<boolean | null> {
  try {
    const rpcUrl = `${SOLVER_URL}/v1/rpc-proxy/bnb`;
    const balRes = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
      signal: AbortSignal.timeout(3_500),
    });
    if (!balRes.ok) return null;
    const balJson = (await balRes.json()) as { result?: string };
    if (typeof balJson.result !== "string") return null;
    return BigInt(balJson.result) === 0n;
  } catch {
    return null;
  }
}

const ORACLE_CACHE_TTL_MS = 20_000;
const independentBnbSpotCache = new Map<string, { priceUsd: number; fetchedAtMs: number }>();

async function getIndependentBnbSpotUsd(address: string, fallbackPriceUsd: number): Promise<number | null> {
  const key = address.toLowerCase();
  const cached = independentBnbSpotCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < ORACLE_CACHE_TTL_MS) {
    return cached.priceUsd;
  }
  try {
    const spots = await fetchOffCatalogSpotPrices([{ chain: "bnb", address }], AbortSignal.timeout(2_500));
    const independent = spots[`bnb:${key}`];
    if (typeof independent === "number" && Number.isFinite(independent) && independent > 0) {
      independentBnbSpotCache.set(key, { priceUsd: independent, fetchedAtMs: Date.now() });
      return independent;
    }
  } catch {
    // Fall back to catalog spot when DexScreener is unreachable or token is pre-graduation Four.meme
  }
  return Number.isFinite(fallbackPriceUsd) && fallbackPriceUsd > 0 ? fallbackPriceUsd : null;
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
    return fetch(input, { ...init, headers: merged });
  };
  return new BlindFillClient({
    solverUrl: SOLVER_URL,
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
  let w = deriveFreshWallet(root, "bnb", walletIndex);
  // Skip already-used W_i addresses (e.g. after clearing browser storage or switching devices).
  for (let probe = 0; probe < 12; probe++) {
    const empty = await isBnbWalletEmpty(w.address);
    if (empty === null || empty) break;
    walletIndex += 1;
    w = deriveFreshWallet(root, "bnb", walletIndex);
  }
  const rail = new ConfidentialIntentsRail({
    baseUrl: `${SOLVER_URL}/v1/rail`,
    headers: sessionAuthHeaders(session),
  });
  const client = createBlindFillClient(session, token);

  const steps: TraceStep[] = [];
  const t0 = performance.now();
  steps.push({
    step: "derive-w",
    label: `Derived fresh 0-history BNB wallet W_${walletIndex}`,
    ms: Math.round(performance.now() - t0),
    detail: `${w.address} (${w.path})`,
  });
  cb.onTraceUpdate([...steps]);

  const tQ = performance.now();
  const quote = await client.quote({
    chain: "bnb",
    side: "buy",
    tokenIn: FAR_USDC,
    tokenOut: token.address,
    amountIn: String(Math.round(usdAmount * 1_000_000)),
    slippageBps: effectiveSlippageBps,
    userFarId: far.account.accountId,
    builderCode: "unrlzd-bnb",
    builderFeeBps: 0,
  });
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
      if (tokKey !== FAR_USDC) {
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
  const fill = await client.fill({
    quoteId: quote.quoteId,
    recipientW: w.address,
    signedPaymentIntent: signed,
    depositAddress: depAddress,
    userFarId: far.account.accountId,
  });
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
}): Promise<SolverFillResponse> {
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

  const fill = await client.submitSell({
    quoteId: prep.quoteId,
    chain: position.chain,
    userFarId: far.account.accountId,
    walletAddressW: w.address,
    signedPayload,
  });
  cb.onTraceUpdate([...steps, ...fill.traceSteps]);
  return fill;
}
