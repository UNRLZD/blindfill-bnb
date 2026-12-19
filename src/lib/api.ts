import {
  BlindFillClient,
  ConfidentialIntentsRail,
  SolverApiError,
  deriveFarAccount,
  deriveFreshWallet,
  planStealthSplit,
  scanDerivedWallets,
  signEvmTransaction,
  verifyTdxAttestation,
  verifyTransferIntentPayload,
  type AttestationReport,
  type SolverQuoteResponse,
  type SovereignScanReport,
  type TraceStep,
} from "@unrlzd/blindfill";
import {
  BSC_PUBLIC_RPCS,
  FAR_USDC,
  FOURMEME_HELPER_3,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR3,
  SOLVER_API_BASE,
} from "./constants";
import { formatTokenRaw, formatUserError, isValidEvmAddress } from "./format";
import {
  DEFAULT_BUY_SLIPPAGE_BPS,
  DEFAULT_SELL_SLIPPAGE_BPS,
  clampSlippageBps,
  computeFittingStealthSplits,
  validateBnbQuoteOverhead,
  validateBnbSellSteps,
} from "./limits";
import type {
  AuthSession,
  BetaRailAssetOption,
  BetaRailQuote,
  BetaWithdrawResult,
  BnbPosition,
  BnbToken,
  BuyExecutionResult,
  CandleBar,
  CandleTimeframe,
  EvaluatedAttestation,
  ExecutionCallbacks,
  FeeBreakdownSummary,
  SettlementHealth,
  SolverHealth,
  TickerQuote,
  TokenInsights,
  TokenRecentTrade,
  TokenSecurityCheck,
  TokenStreamEvent,
} from "./types";

const DEMO_SEED_PREFIX = "bf_demo_root_v2:";
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const NATIVE_PLACEHOLDER_ADDRESS = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const DEXSCREENER_TOKENS_URL = "https://api.dexscreener.com/latest/dex/tokens";
const DEXSCREENER_TIMEOUT_MS = 8_000;
const BSC_RPC_TIMEOUT_MS = 5_000;

const SELECTOR_SYMBOL = "0x95d89b41";
const SELECTOR_NAME = "0x06fdde03";
const SELECTOR_DECIMALS = "0x313ce567";
const SELECTOR_GET_TOKEN_INFO = "0x1f69565f";

const fallbackSeedMemory = new Map<string, string>();

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").trim();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(clean)) {
    throw new Error("Invalid hexadecimal byte string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function generateLocalRootHex(): string {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  return bytesToHex(raw);
}

export function logoProxyUrl(rawUrl: string): string {
  return `${SOLVER_API_BASE}/v1/logo-proxy?url=${encodeURIComponent(rawUrl)}`;
}

function sessionAuthHeaders(session: AuthSession): Record<string, string> {
  return session.mode === "beta_invite"
    ? { "x-beta-token": session.sessionToken }
    : { "x-demo-token": session.sessionToken };
}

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
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function normalizeSettlementHealth(raw: unknown): SettlementHealth | null {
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

function normalizeCandles(raw: unknown): CandleBar[] {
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

function aggregateCandles(bars: readonly CandleBar[], bucketSec: number): CandleBar[] {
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

function normalizeTickers(raw: unknown): TickerQuote[] {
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

function normalizeRecentTrades(raw: unknown): TokenRecentTrade[] {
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

function normalizeTokenInsights(raw: unknown): TokenInsights | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const src = (root.insights && typeof root.insights === "object" ? root.insights : root) as Record<string, unknown>;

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
      const label =
        typeof c.label === "string" && c.label.trim()
          ? c.label.trim()
          : typeof c.name === "string"
            ? c.name.trim()
            : "";
      if (!label) continue;
      const rawStatus = typeof c.status === "string" ? c.status.toLowerCase() : "";
      let status: "pass" | "watch" | "fail" = "pass";
      if (rawStatus === "fail" || rawStatus === "danger" || rawStatus === "critical") status = "fail";
      else if (
        rawStatus === "watch" ||
        rawStatus === "warn" ||
        rawStatus === "warning" ||
        c.pass === false ||
        c.passed === false
      ) {
        status = "watch";
      }
      const detail =
        typeof c.detail === "string" ? c.detail : typeof c.description === "string" ? c.description : undefined;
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
    recentTrades: normalizeRecentTrades(src.recentTrades),
    holders: toFiniteOrNull(src.holders),
    createdAtMs,
  };
}

function parseTokenStreamPayload(raw: unknown): TokenStreamEvent | null {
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

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

async function getOrCreateDemoSeed(
  inviteCode: string,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Promise<{ readonly rootHex: string; readonly farAccountId: string }> {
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
      // Storage blocked -> fall through to in-memory map
    }
  }
  if (!rootHex) {
    const mem = fallbackSeedMemory.get(storageKey);
    if (mem && HEX_64_RE.test(mem)) {
      rootHex = mem.toLowerCase();
    }
  }
  if (!rootHex) {
    rootHex = generateLocalRootHex();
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
  return { rootHex, farAccountId: far.account.accountId };
}

function decodeAbiString(rawHex: string | null): string | null {
  if (!rawHex || !rawHex.startsWith("0x")) return null;
  const clean = rawHex.slice(2);
  if (clean.length < 64) return null;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  if (clean.length === 64) {
    // bytes32 fallback for non-standard legacy BEP-20 contracts
    const bytes = hexToBytes(clean);
    const end = bytes.indexOf(0);
    const slice = end >= 0 ? bytes.subarray(0, end) : bytes;
    const text = decoder.decode(slice).trim();
    return text || null;
  }
  if (clean.length < 128) return null;
  const offset = Number(BigInt(`0x${clean.slice(0, 64)}`));
  if (!Number.isSafeInteger(offset) || offset < 0) return null;
  const lenStart = offset * 2;
  if (clean.length < lenStart + 64) return null;
  const byteLen = Number(BigInt(`0x${clean.slice(lenStart, lenStart + 64)}`));
  if (!Number.isSafeInteger(byteLen) || byteLen <= 0 || byteLen > 1024) return null;
  const dataStart = lenStart + 64;
  if (clean.length < dataStart + byteLen * 2) return null;
  const text = decoder.decode(hexToBytes(clean.slice(dataStart, dataStart + byteLen * 2))).replace(/\0/g, "").trim();
  return text || null;
}

function decodeAbiUint8(rawHex: string | null): number | null {
  if (!rawHex || !/^0x[0-9a-fA-F]{1,64}$/.test(rawHex)) return null;
  const val = Number(BigInt(rawHex));
  return Number.isInteger(val) && val >= 0 && val <= 36 ? val : null;
}

function decodeFourMemeTokenInfo(rawHex: string | null): {
  readonly isFourMeme: boolean;
  readonly isActiveCurve: boolean;
  readonly bondingProgressPct?: number;
} {
  if (!rawHex || !rawHex.startsWith("0x")) {
    return { isFourMeme: false, isActiveCurve: false };
  }
  const clean = rawHex.slice(2);
  // 12 static 32-byte words = 768 hex chars
  if (clean.length < 12 * 64) {
    return { isFourMeme: false, isActiveCurve: false };
  }
  const word = (idx: number): bigint => BigInt(`0x${clean.slice(idx * 64, (idx + 1) * 64)}`);
  const version = word(0);
  const managerHex = `0x${clean.slice(1 * 64 + 24, 2 * 64)}`.toLowerCase();
  const funds = word(9);
  const maxFunds = word(10);
  const liquidityAdded = word(11) !== 0n;

  const isFourMeme = version > 0n && managerHex !== ZERO_ADDRESS;
  if (!isFourMeme) return { isFourMeme: false, isActiveCurve: false };
  const isActiveCurve = version === 2n && !liquidityAdded;
  const bondingProgressPct = liquidityAdded
    ? 100
    : maxFunds > 0n
      ? Math.min(100, Number((funds * 10_000n) / maxFunds) / 100)
      : 0;
  return { isFourMeme: true, isActiveCurve, bondingProgressPct };
}

async function ethCallBsc(to: string, data: string, callerSignal?: AbortSignal): Promise<string | null> {
  for (const rpcUrl of BSC_PUBLIC_RPCS) {
    const timed = createTimedFetchSignal(callerSignal, BSC_RPC_TIMEOUT_MS);
    try {
      const r = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to, data }, "latest"],
        }),
        signal: timed.signal,
      });
      if (!r.ok) continue;
      const j = (await r.json()) as { result?: unknown; error?: unknown };
      if (j.error || typeof j.result !== "string" || j.result === "0x") return null;
      return j.result;
    } catch {
      if (callerSignal?.aborted) return null;
      continue;
    } finally {
      timed.cleanup();
    }
  }
  return null;
}

interface DexPairMatch {
  readonly priceUsd: number;
  readonly liquidityUsd: number;
  readonly vol24hUsd: number;
  readonly mcapUsd: number;
  readonly change5mPct: number;
  readonly change24hPct: number;
  readonly venue: string;
  readonly symbol?: string;
  readonly name?: string;
  readonly icon?: string;
}

function mapDexIdToVenue(dexId: string): string {
  const lower = dexId.toLowerCase();
  if (lower.includes("four")) return "Four.meme";
  if (lower.includes("pancake")) return "PancakeSwap";
  if (lower.includes("uniswap")) return "Uniswap";
  return "BEP-20";
}

async function fetchDexScreenerBscPair(addrLower: string, callerSignal?: AbortSignal): Promise<DexPairMatch | null> {
  const timed = createTimedFetchSignal(callerSignal, DEXSCREENER_TIMEOUT_MS);
  try {
    const r = await fetch(`${DEXSCREENER_TOKENS_URL}/${encodeURIComponent(addrLower)}`, {
      signal: timed.signal,
    });
    if (!r.ok) return null;
    const raw = (await r.json()) as { pairs?: unknown };
    if (!Array.isArray(raw?.pairs)) return null;
    let best: DexPairMatch | null = null;
    for (const item of raw.pairs) {
      if (!item || typeof item !== "object") continue;
      const pair = item as Record<string, unknown>;
      if (pair.chainId !== "bsc") continue;
      const baseTok = pair.baseToken && typeof pair.baseToken === "object" ? (pair.baseToken as Record<string, unknown>) : null;
      const baseAddr = typeof baseTok?.address === "string" ? baseTok.address.trim().toLowerCase() : "";
      if (baseAddr !== addrLower) continue;
      const priceUsd = toNonNegNumber(pair.priceUsd);
      const liqObj = pair.liquidity && typeof pair.liquidity === "object" ? (pair.liquidity as Record<string, unknown>) : null;
      const volObj = pair.volume && typeof pair.volume === "object" ? (pair.volume as Record<string, unknown>) : null;
      const chObj =
        pair.priceChange && typeof pair.priceChange === "object" ? (pair.priceChange as Record<string, unknown>) : null;
      const infoObj = pair.info && typeof pair.info === "object" ? (pair.info as Record<string, unknown>) : null;
      const liquidityUsd = toNonNegNumber(liqObj?.usd);
      if (!best || liquidityUsd > best.liquidityUsd) {
        best = {
          priceUsd,
          liquidityUsd,
          vol24hUsd: toNonNegNumber(volObj?.h24),
          mcapUsd: toNonNegNumber(pair.marketCap ?? pair.fdv),
          change5mPct: toFiniteOrNull(chObj?.m5) ?? 0,
          change24hPct: toFiniteOrNull(chObj?.h24) ?? 0,
          venue: mapDexIdToVenue(typeof pair.dexId === "string" ? pair.dexId : ""),
          symbol: typeof baseTok?.symbol === "string" ? baseTok.symbol.trim() : undefined,
          name: typeof baseTok?.name === "string" ? baseTok.name.trim() : undefined,
          icon: cleanHref(infoObj?.imageUrl) ?? undefined,
        };
      }
    }
    return best;
  } catch {
    return null;
  } finally {
    timed.cleanup();
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<SolverHealth | null> {
  try {
    const r = await fetch(`${SOLVER_API_BASE}/healthz`, { signal });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      ok?: unknown;
      paused?: unknown;
      mode?: unknown;
      solverFarId?: unknown;
      chainAddresses?: { bnb?: unknown };
      limits?: { maxInstantBuyUsd?: { bnb?: unknown }; maxInstantSellUsd?: unknown };
      settlementHealth?: unknown;
    };
    return {
      ok: Boolean(j.ok),
      paused: Boolean(j.paused),
      mode: typeof j.mode === "string" ? j.mode : "unknown",
      solverFarId: typeof j.solverFarId === "string" ? j.solverFarId : "",
      bnbSolverAddress:
        typeof j.chainAddresses?.bnb === "string" && j.chainAddresses.bnb ? j.chainAddresses.bnb : null,
      maxInstantBuyUsdBnb: toFiniteOrNull(j.limits?.maxInstantBuyUsd?.bnb),
      maxInstantSellUsd: toFiniteOrNull(j.limits?.maxInstantSellUsd),
      settlementHealth: normalizeSettlementHealth(j.settlementHealth),
    };
  } catch {
    return null;
  }
}

export async function fetchBnbTokens(signal?: AbortSignal): Promise<BnbToken[]> {
  const r = await fetch(`${SOLVER_API_BASE}/v1/tokens`, { signal });
  if (!r.ok) throw new SolverApiError(`Token catalog HTTP ${r.status}`, { status: r.status });
  const j = (await r.json()) as { tokens?: unknown };
  const rawList = Array.isArray(j.tokens) ? j.tokens : [];
  const out: BnbToken[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    if (t.chain !== "bnb") continue;
    const address = typeof t.address === "string" ? t.address.trim() : "";
    if (!isValidEvmAddress(address)) continue;
    const bondingRaw = toFiniteOrNull(t.bondingProgressPct);
    out.push({
      chain: "bnb",
      address,
      symbol: typeof t.symbol === "string" ? t.symbol : "",
      name: typeof t.name === "string" ? t.name : "",
      decimals: typeof t.decimals === "number" && Number.isInteger(t.decimals) ? t.decimals : 18,
      venue: typeof t.venue === "string" && t.venue ? t.venue : "PancakeSwap",
      verifiedPool: Boolean(t.verifiedPool),
      priceUsd: toNonNegNumber(t.priceUsd),
      liquidityUsd: toNonNegNumber(t.liquidityUsd),
      vol24hUsd: toFiniteOrNull(t.vol24hUsd) ?? undefined,
      mcapUsd: toFiniteOrNull(t.mcapUsd) ?? undefined,
      change5mPct: toFiniteOrNull(t.change5mPct) ?? undefined,
      change24hPct: toFiniteOrNull(t.change24hPct) ?? undefined,
      icon: cleanHref(t.icon) ?? undefined,
      ...(bondingRaw !== null ? { bondingProgressPct: bondingRaw } : {}),
      executable: true,
    });
  }
  return out;
}

export async function lookupBep20Token(
  address: string,
  catalog: readonly BnbToken[],
  signal?: AbortSignal,
): Promise<BnbToken | null> {
  const trimmed = typeof address === "string" ? address.trim() : "";
  if (!isValidEvmAddress(trimmed)) return null;
  const addrLower = trimmed.toLowerCase();
  if (addrLower === ZERO_ADDRESS || addrLower === NATIVE_PLACEHOLDER_ADDRESS) return null;

  const hit = catalog.find((t) => t.chain === "bnb" && t.address.toLowerCase() === addrLower);
  if (hit) return hit;

  const paddedArg = addrLower.slice(2).padStart(64, "0");
  const [symbolHex, nameHex, decimalsHex, fourMemeHex, dexPair] = await Promise.all([
    ethCallBsc(addrLower, SELECTOR_SYMBOL, signal),
    ethCallBsc(addrLower, SELECTOR_NAME, signal),
    ethCallBsc(addrLower, SELECTOR_DECIMALS, signal),
    ethCallBsc(FOURMEME_HELPER_3, `${SELECTOR_GET_TOKEN_INFO}${paddedArg}`, signal),
    fetchDexScreenerBscPair(addrLower, signal),
  ]);

  const onChainSymbol = decodeAbiString(symbolHex);
  const onChainName = decodeAbiString(nameHex);
  const onChainDecimals = decodeAbiUint8(decimalsHex);
  const fm = decodeFourMemeTokenInfo(fourMemeHex);

  const symbol = onChainSymbol ?? dexPair?.symbol ?? "";
  if (!symbol && !fm.isFourMeme && !dexPair) return null;

  const venue = fm.isActiveCurve
    ? "Four.meme"
    : dexPair?.venue ?? (fm.isFourMeme ? "PancakeSwap" : "BEP-20");

  return {
    chain: "bnb",
    address: trimmed,
    symbol: symbol || "UNKNOWN",
    name: onChainName ?? dexPair?.name ?? (symbol || "BEP-20 Token"),
    decimals: onChainDecimals ?? 18,
    venue,
    verifiedPool: fm.isActiveCurve || Boolean(dexPair && dexPair.liquidityUsd >= 500),
    priceUsd: dexPair?.priceUsd ?? 0,
    liquidityUsd: dexPair?.liquidityUsd ?? 0,
    vol24hUsd: dexPair?.vol24hUsd,
    mcapUsd: dexPair?.mcapUsd,
    change5mPct: dexPair?.change5mPct,
    change24hPct: dexPair?.change24hPct,
    icon: dexPair?.icon,
    ...(fm.isFourMeme && fm.bondingProgressPct !== undefined ? { bondingProgressPct: fm.bondingProgressPct } : {}),
    executable: false,
    isCustomLookup: true,
  };
}

export async function fetchCandles(
  address: string,
  tf: CandleTimeframe,
  signal?: AbortSignal,
): Promise<CandleBar[]> {
  try {
    const url = `${SOLVER_API_BASE}/v1/candles?chain=bnb&address=${encodeURIComponent(address)}&tf=${encodeURIComponent(tf)}`;
    const r = await fetch(url, { signal });
    if (r.ok) {
      const bars = normalizeCandles(await r.json());
      if (bars.length > 0) return bars;
    }
    if (tf === "4H" || tf === "1D") {
      const fallbackUrl = `${SOLVER_API_BASE}/v1/candles?chain=bnb&address=${encodeURIComponent(address)}&tf=1H`;
      const fr = await fetch(fallbackUrl, { signal });
      if (!fr.ok) return [];
      return aggregateCandles(normalizeCandles(await fr.json()), tf === "4H" ? 14_400 : 86_400);
    }
    return [];
  } catch {
    return [];
  }
}

export async function fetchTokenInsights(
  address: string,
  signal?: AbortSignal,
): Promise<TokenInsights | null> {
  try {
    const url = `${SOLVER_API_BASE}/v1/token-insights?chain=bnb&address=${encodeURIComponent(address)}`;
    const r = await fetch(url, { signal });
    if (!r.ok) return null;
    return normalizeTokenInsights(await r.json());
  } catch {
    return null;
  }
}

export async function fetchBnbTicker(signal?: AbortSignal): Promise<TickerQuote | null> {
  try {
    const r = await fetch(`${SOLVER_API_BASE}/v1/tickers`, { signal });
    if (!r.ok) return null;
    const tickers = normalizeTickers(await r.json());
    return tickers.find((t) => t.symbol === "BNB") ?? null;
  } catch {
    return null;
  }
}

export function subscribeTokenStream(
  address: string,
  tf: CandleTimeframe,
  onEvent: (ev: TokenStreamEvent) => void,
): () => void {
  if (typeof EventSource === "undefined") return () => {};
  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryMs = 3_000;

  const url = `${SOLVER_API_BASE}/v1/stream?chain=bnb&address=${encodeURIComponent(address)}&tf=${encodeURIComponent(tf)}`;

  const handleRaw = (data: string) => {
    try {
      const ev = parseTokenStreamPayload(JSON.parse(data));
      if (ev) onEvent(ev);
    } catch {
      // Ignore malformed SSE frames
    }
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

export async function fetchAttestation(signal?: AbortSignal): Promise<AttestationReport> {
  const r = await fetch(`${SOLVER_API_BASE}/v1/attestation`, { signal });
  if (!r.ok) throw new SolverApiError(`Attestation HTTP ${r.status}`, { status: r.status });
  return (await r.json()) as AttestationReport;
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

async function parseSolverJson<T>(res: Response, fallbackMsg: string): Promise<T> {
  const text = await res.text();
  let j: (T & { error?: string; code?: string; stage?: string }) | null = null;
  try {
    j = text ? (JSON.parse(text) as T & { error?: string; code?: string; stage?: string }) : null;
  } catch {
    j = null;
  }
  if (!res.ok || !j) {
    throw new SolverApiError(j?.error ?? `${fallbackMsg} (${res.status}): ${text.slice(0, 200)}`, {
      status: res.status,
      code: typeof j?.code === "string" ? j.code : undefined,
      stage: typeof j?.stage === "string" ? j.stage : undefined,
    });
  }
  return j;
}

export async function loginDemoInvite(
  inviteCode: string,
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Promise<AuthSession> {
  const trimmed = inviteCode.trim();
  if (!trimmed) throw new Error("Invite code is required");
  const localSeed = await getOrCreateDemoSeed(trimmed, storage);
  const r = await fetch(`${SOLVER_API_BASE}/v1/demo/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      inviteCode: trimmed,
      clientFarAccountId: localSeed.farAccountId,
    }),
  });
  const j = await parseSolverJson<{
    sessionToken: string;
    inviteId: string;
    disposableRootHex?: string;
    farAccountId?: string;
    boundFarAccountId?: string;
    budgetCapUsd?: number;
    maxSwapUsd?: number;
    remainingUsd?: number;
    fundedNote?: string;
  }>(r, "Demo login failed");

  const respFarId = typeof j.farAccountId === "string" ? j.farAccountId.trim().toLowerCase() : "";
  const serverRoot = typeof j.disposableRootHex === "string" ? j.disposableRootHex.trim().toLowerCase() : "";
  if (/^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i.test(serverRoot)) {
    const serverFar = deriveFarAccount(hexToBytes(serverRoot)).account.accountId.toLowerCase();
    if (!respFarId || serverFar === respFarId) {
      return {
        mode: "demo_code",
        sessionToken: j.sessionToken,
        inviteId: j.inviteId,
        rootHex: serverRoot,
        farAccountId: serverFar,
        maxSwapUsd: Number(j.maxSwapUsd ?? 0),
        budgetCapUsd: j.budgetCapUsd,
        remainingUsd: j.remainingUsd,
        fundedNote: j.fundedNote,
      };
    }
  }

  const boundId = typeof j.boundFarAccountId === "string" ? j.boundFarAccountId.trim().toLowerCase() : "";
  if (
    (boundId && boundId !== localSeed.farAccountId.toLowerCase()) ||
    (respFarId && respFarId !== localSeed.farAccountId.toLowerCase())
  ) {
    throw new Error(
      "This invite code is already linked to a different browser session. Open it in the browser where you first redeemed it.",
    );
  }

  return {
    mode: "demo_code",
    sessionToken: j.sessionToken,
    inviteId: j.inviteId,
    rootHex: localSeed.rootHex,
    farAccountId: respFarId || localSeed.farAccountId,
    maxSwapUsd: Number(j.maxSwapUsd ?? 0),
    budgetCapUsd: j.budgetCapUsd,
    remainingUsd: j.remainingUsd,
    fundedNote: j.fundedNote,
  };
}

export async function loginBetaInvite(inviteCode: string, rootHex?: string): Promise<AuthSession> {
  const trimmed = inviteCode.trim();
  if (!trimmed) throw new Error("Beta invite code is required");
  const candidateRoot = rootHex?.trim().toLowerCase() ?? "";
  if (candidateRoot && !/^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i.test(candidateRoot)) {
    throw new Error("Recovery root seed must be 64 or 128 hexadecimal characters");
  }
  const resolvedRootHex = candidateRoot || generateLocalRootHex();
  const far = deriveFarAccount(hexToBytes(resolvedRootHex));

  const chRes = await fetch(`${SOLVER_API_BASE}/v1/beta/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      inviteCode: trimmed,
      farAccountId: far.account.accountId,
      publicKey: far.account.publicKey,
    }),
  });
  const ch = await parseSolverJson<{
    challengeId: string;
    inviteId: string;
    farAccountId: string;
    challenge: string;
    expiresAtMs: number;
  }>(chRes, "Beta challenge failed");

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
  const verRes = await fetch(`${SOLVER_API_BASE}/v1/beta/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challengeId: ch.challengeId,
      signature: signed.signature,
    }),
  });
  const sess = await parseSolverJson<{
    sessionToken: string;
    inviteId: string;
    farAccountId: string;
    maxSwapUsd: number;
    isFoundingBeta?: boolean;
    kolId?: string;
    expiresAtMs?: number;
  }>(verRes, "Beta verify failed");

  if (sess.farAccountId.trim().toLowerCase() !== far.account.accountId.toLowerCase()) {
    throw new Error("Beta session account mismatch");
  }

  return {
    mode: "beta_invite",
    sessionToken: sess.sessionToken,
    inviteId: sess.inviteId,
    rootHex: resolvedRootHex,
    farAccountId: sess.farAccountId,
    maxSwapUsd: Number(sess.maxSwapUsd ?? 0),
    isFoundingBeta: Boolean(sess.isFoundingBeta),
    kolId: sess.kolId,
    expiresAtMs: sess.expiresAtMs,
  };
}

export async function readFarUsdcBalance(session: AuthSession): Promise<number> {
  const far = deriveFarAccount(hexToBytes(session.rootHex));
  const rail = new ConfidentialIntentsRail({
    baseUrl: `${SOLVER_API_BASE}/v1/rail`,
    headers: sessionAuthHeaders(session),
  });
  await rail.authenticate(far.account, (p) => far.signRawPayload(p));
  const bals = await rail.getPrivateBalance(far.account);
  const hit = bals.find((b) => b.tokenId === FAR_USDC || b.tokenId.endsWith(`:${FAR_USDC}`));
  return Number(hit?.available ?? 0) / 1_000_000;
}

interface OneClickQuoteApiResponse {
  readonly correlationId?: string;
  readonly quote?: {
    readonly depositAddress?: string;
    readonly amountIn?: string;
    readonly amountInFormatted?: string;
    readonly amountOut?: string;
    readonly amountOutFormatted?: string;
    readonly minAmountOut?: string;
    readonly timeEstimate?: number;
    readonly deadline?: string;
  };
}

export async function createBetaDepositQuote(
  session: AuthSession,
  params: {
    readonly asset: BetaRailAssetOption;
    readonly amountRaw: string;
    readonly refundTo: string;
    readonly slippageBps?: number;
  },
): Promise<BetaRailQuote> {
  if (session.mode !== "beta_invite") {
    throw new Error("Self-funded deposits require a Private Beta session.");
  }
  if (!isValidEvmAddress(params.refundTo)) {
    throw new Error("Enter a valid BSC refund address (0x…).");
  }
  const far = deriveFarAccount(hexToBytes(session.rootHex));
  const r = await fetch(`${SOLVER_API_BASE}/v1/rail/v0/quote`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...sessionAuthHeaders(session),
    },
    body: JSON.stringify({
      dry: false,
      swapType: "EXACT_INPUT",
      slippageTolerance: params.slippageBps ?? 100,
      originAsset: params.asset.assetId,
      destinationAsset: FAR_USDC,
      amount: params.amountRaw,
      depositType: "ORIGIN_CHAIN",
      recipient: far.account.accountId,
      recipientType: "CONFIDENTIAL_INTENTS",
      refundTo: params.refundTo.trim(),
      refundType: "ORIGIN_CHAIN",
      deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
    }),
  });
  const data = await parseSolverJson<OneClickQuoteApiResponse>(r, "Deposit quote failed");
  const q = data.quote;
  if (!q?.depositAddress || !q.amountIn || !q.amountOut || !q.minAmountOut) {
    throw new Error("Deposit quote returned incomplete data.");
  }
  return {
    depositAddress: q.depositAddress,
    amountIn: q.amountIn,
    amountInFormatted: q.amountInFormatted ?? formatTokenRaw(q.amountIn, params.asset.decimals, 6),
    amountOut: q.amountOut,
    amountOutFormatted: q.amountOutFormatted ?? formatTokenRaw(q.amountOut, 6, 4),
    minAmountOut: q.minAmountOut,
    timeEstimateSec: q.timeEstimate ?? 25,
    expiresAt: q.deadline,
    quoteId: data.correlationId ?? q.depositAddress,
  };
}

export async function createBetaWithdrawQuote(
  session: AuthSession,
  params: {
    readonly asset: BetaRailAssetOption;
    readonly amountUsd: number;
    readonly recipientAddress: string;
    readonly slippageBps?: number;
  },
): Promise<BetaRailQuote> {
  if (session.mode !== "beta_invite") {
    throw new Error("External withdrawals are locked in Demo Mode.");
  }
  if (!isValidEvmAddress(params.recipientAddress)) {
    throw new Error("Enter a valid BSC destination address (0x…).");
  }
  if (!Number.isFinite(params.amountUsd) || params.amountUsd <= 0) {
    throw new Error("Enter a positive USDC withdrawal amount.");
  }
  const amountMicro = String(Math.round(params.amountUsd * 1_000_000));
  const far = deriveFarAccount(hexToBytes(session.rootHex));
  const r = await fetch(`${SOLVER_API_BASE}/v1/rail/v0/quote`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...sessionAuthHeaders(session),
    },
    body: JSON.stringify({
      dry: false,
      swapType: "EXACT_INPUT",
      slippageTolerance: params.slippageBps ?? 100,
      originAsset: FAR_USDC,
      destinationAsset: params.asset.assetId,
      amount: amountMicro,
      depositType: "CONFIDENTIAL_INTENTS",
      recipient: params.recipientAddress.trim(),
      recipientType: "DESTINATION_CHAIN",
      refundTo: far.account.accountId,
      refundType: "CONFIDENTIAL_INTENTS",
      deadline: new Date(Date.now() + 15 * 60_000).toISOString(),
    }),
  });
  const data = await parseSolverJson<OneClickQuoteApiResponse>(r, "Withdraw quote failed");
  const q = data.quote;
  if (!q?.depositAddress || !q.amountIn || !q.amountOut || !q.minAmountOut) {
    throw new Error("Withdraw quote returned incomplete data.");
  }
  return {
    depositAddress: q.depositAddress,
    amountIn: q.amountIn,
    amountInFormatted: q.amountInFormatted ?? formatTokenRaw(q.amountIn, 6, 4),
    amountOut: q.amountOut,
    amountOutFormatted: q.amountOutFormatted ?? formatTokenRaw(q.amountOut, params.asset.decimals, 6),
    minAmountOut: q.minAmountOut,
    timeEstimateSec: q.timeEstimate ?? 30,
    expiresAt: q.deadline,
    quoteId: data.correlationId ?? q.depositAddress,
    recipientAddress: params.recipientAddress.trim(),
  };
}

export async function executeBetaWithdraw(
  session: AuthSession,
  params: {
    readonly asset: BetaRailAssetOption;
    readonly amountUsd: number;
    readonly recipientAddress: string;
    readonly slippageBps?: number;
    readonly quote?: BetaRailQuote;
  },
): Promise<BetaWithdrawResult> {
  if (session.mode !== "beta_invite") {
    throw new Error("External withdrawals are locked in Demo Mode.");
  }
  const expectedAmountMicro = BigInt(Math.round(params.amountUsd * 1_000_000));
  if (expectedAmountMicro <= 0n) {
    throw new Error("Enter a positive USDC withdrawal amount.");
  }
  const far = deriveFarAccount(hexToBytes(session.rootHex));
  const quote =
    params.quote ??
    (await createBetaWithdrawQuote(session, {
      asset: params.asset,
      amountUsd: params.amountUsd,
      recipientAddress: params.recipientAddress,
      slippageBps: params.slippageBps,
    }));

  if (quote.recipientAddress && quote.recipientAddress.toLowerCase() !== params.recipientAddress.trim().toLowerCase()) {
    throw new Error("Withdraw quote destination does not match the current address. Re-quote first.");
  }
  if (quote.expiresAt && Number.isFinite(Date.parse(quote.expiresAt)) && Date.parse(quote.expiresAt) <= Date.now()) {
    throw new Error("Withdraw quote expired. Request a fresh quote.");
  }
  if (BigInt(quote.amountIn) !== expectedAmountMicro) {
    throw new Error(`Withdraw quote amount ${quote.amountIn} does not match requested ${expectedAmountMicro}.`);
  }

  const genRes = await fetch(`${SOLVER_API_BASE}/v1/rail/v0/generate-intent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...sessionAuthHeaders(session),
    },
    body: JSON.stringify({
      type: "swap_transfer",
      standard: "raw_ed25519",
      signerId: far.account.accountId,
      depositAddress: quote.depositAddress,
    }),
  });
  const genData = await parseSolverJson<{ intent?: { standard?: string; payload?: string } }>(
    genRes,
    "Withdraw generate-intent failed",
  );
  const payload = genData.intent?.payload;
  if (genData.intent?.standard !== "raw_ed25519" || typeof payload !== "string") {
    throw new Error("Withdraw generate-intent returned invalid payload.");
  }

  verifyTransferIntentPayload(payload, far.account.accountId, quote.depositAddress, FAR_USDC, quote.amountIn);
  const signed = far.signRawPayload(payload);

  const rail = new ConfidentialIntentsRail({
    baseUrl: `${SOLVER_API_BASE}/v1/rail`,
    headers: sessionAuthHeaders(session),
  });
  const sub = await rail.submitPaymentIntent(signed);

  return {
    depositAddress: quote.depositAddress,
    intentHash: sub.intentHash,
    status: "SUBMITTED",
    expectedOutFormatted: quote.amountOutFormatted,
    timeEstimateSec: quote.timeEstimateSec,
  };
}

export async function fetchRailStatus(
  session: AuthSession,
  depositAddress: string,
  signal?: AbortSignal,
): Promise<{
  readonly status: string;
  readonly intentHash?: string;
  readonly destinationTxHashes: readonly string[];
}> {
  const r = await fetch(
    `${SOLVER_API_BASE}/v1/rail/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`,
    {
      headers: sessionAuthHeaders(session),
      signal,
    },
  );
  const data = await parseSolverJson<{
    status?: string;
    swapDetails?: { destinationChainTxHashes?: Array<{ hash: string }>; intentHashes?: string[] };
  }>(r, "Rail status failed");
  return {
    status: data.status ?? "PENDING",
    intentHash: data.swapDetails?.intentHashes?.[0],
    destinationTxHashes: (data.swapDetails?.destinationChainTxHashes ?? []).map((x) => x.hash),
  };
}

async function fetchIndependentTokenSpotUsd(address: string, fallbackUsd: number): Promise<number | null> {
  try {
    const r = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(3_500),
    });
    if (r.ok) {
      const j = (await r.json()) as {
        pairs?: Array<{ chainId?: string; baseToken?: { address?: string }; priceUsd?: string; liquidity?: { usd?: number } }>;
      };
      const best = (j.pairs ?? [])
        .filter(
          (p) =>
            p.chainId === "bsc" &&
            p.baseToken?.address?.toLowerCase() === address.toLowerCase() &&
            Number(p.priceUsd) > 0,
        )
        .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0))[0];
      if (best?.priceUsd && Number.isFinite(Number(best.priceUsd)) && Number(best.priceUsd) > 0) {
        return Number(best.priceUsd);
      }
    }
  } catch {
    // Fall back to catalog snapshot if DexScreener is unreachable
  }
  return fallbackUsd > 0 ? fallbackUsd : null;
}

async function isBnbWalletEmpty(address: string): Promise<boolean | null> {
  try {
    const rpcUrl = `${SOLVER_API_BASE}/v1/rpc-proxy/bnb`;
    const [balRes, nonceRes] = await Promise.all([
      fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
        signal: AbortSignal.timeout(3_500),
      }),
      fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_getTransactionCount", params: [address, "latest"] }),
        signal: AbortSignal.timeout(3_500),
      }),
    ]);
    if (!balRes.ok || !nonceRes.ok) return null;
    const balJson = (await balRes.json()) as { result?: string };
    const nonceJson = (await nonceRes.json()) as { result?: string };
    if (typeof balJson.result !== "string" || typeof nonceJson.result !== "string") return null;
    return BigInt(balJson.result) === 0n && BigInt(nonceJson.result) === 0n;
  } catch {
    return null;
  }
}

function createBlindFillClientForSession(session: AuthSession, token?: BnbToken): BlindFillClient {
  // @unrlzd/blindfill@0.2.0 only natively forwards demoToken, so inject session auth headers
  // via fetchFn so beta_invite sessions always send x-beta-token on all solver endpoints.
  const authHeaders = sessionAuthHeaders(session);
  const authedFetch: typeof fetch = (input, init) => {
    const merged = new Headers(init?.headers);
    for (const [k, v] of Object.entries(authHeaders)) {
      merged.set(k, v);
    }
    return fetch(input, { ...init, headers: merged });
  };
  return new BlindFillClient({
    solverUrl: SOLVER_API_BASE,
    demoToken: session.mode === "demo_code" ? session.sessionToken : undefined,
    fetchFn: authedFetch,
    maxPriceDeviationBps: 1_500,
    priceOracle:
      token && token.priceUsd > 0
        ? {
            getReferenceUsd: async (_c, tokAddr, rawAmt) => {
              if (tokAddr === FAR_USDC) return Number(rawAmt) / 1_000_000;
              if (tokAddr.toLowerCase() === token.address.toLowerCase()) {
                const spot = await fetchIndependentTokenSpotUsd(token.address, token.priceUsd);
                if (spot === null) return null;
                return (Number(rawAmt) / 10 ** token.decimals) * spot;
              }
              return null;
            },
          }
        : undefined,
  });
}

export async function executePrivateBuy(params: {
  readonly session: AuthSession;
  readonly token: BnbToken;
  readonly usdAmount: number;
  readonly walletIndex: number;
  readonly slippageBps?: number;
  readonly cb: ExecutionCallbacks;
}): Promise<BuyExecutionResult> {
  const { session, token, usdAmount, cb } = params;
  if (!token.executable) {
    throw new Error(`${token.symbol} is not on the live BlindFill solver execution allowlist.`);
  }
  const effectiveSlippageBps = clampSlippageBps(
    params.slippageBps ?? DEFAULT_BUY_SLIPPAGE_BPS,
    DEFAULT_BUY_SLIPPAGE_BPS,
  );
  const root = hexToBytes(session.rootHex);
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
    baseUrl: `${SOLVER_API_BASE}/v1/rail`,
    headers: sessionAuthHeaders(session),
  });
  const client = createBlindFillClientForSession(session, token);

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
    verifyTransferIntentPayload(payloadToSign, far.account.accountId, depAddress, FAR_USDC, quote.payAmount);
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

  const parsedPay = JSON.parse(payloadToSign) as {
    intents?: Array<{ receiver_id?: string; tokens?: Record<string, string> }>;
  };
  let movedTotal = 0n;
  for (const act of parsedPay.intents ?? []) {
    for (const v of Object.values(act.tokens ?? {})) movedTotal += BigInt(v);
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
  cb.onTraceUpdate([...steps, ...fill.traceSteps], payloadToSign);

  const position: BnbPosition = {
    id: fill.fillId,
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
    buyExplorerUrl: fill.explorerUrl,
    solverChainAddress: fill.solverChainAddress,
    buyMs: fill.settlementMs,
    openedAtMs: Date.now(),
    sold: false,
    realizedUsd: 0,
    venue: token.venue,
  };
  cb.onPosition?.(position);
  const feeBreakdown = (quote as SolverQuoteResponse & { readonly feeBreakdown?: FeeBreakdownSummary }).feeBreakdown;
  return { fill, quote, position, signedPayload: payloadToSign, feeBreakdown };
}

export async function executeStealthSplitBuy(params: {
  readonly session: AuthSession;
  readonly token: BnbToken;
  readonly totalUsd: number;
  readonly startWalletIndex: number;
  readonly availableUsdc?: number | null;
  readonly slippageBps?: number;
  readonly cb: ExecutionCallbacks;
}): Promise<{ readonly positions: BnbPosition[]; readonly nextIndex: number }> {
  const fit = computeFittingStealthSplits({
    totalUsd: params.totalUsd,
    availableUsdc: params.availableUsdc,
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

  const positions: BnbPosition[] = [];
  for (let i = 0; i < plan.slices.length; i++) {
    const slice = plan.slices[i]!;
    if (slice.delayMs > 0) {
      const waitMs = slice.delayMs - (plan.slices[slice.sliceIndex - 1]?.delayMs ?? 0);
      await new Promise((r) => setTimeout(r, waitMs));
    }
    const sliceUsd = Number(slice.amount) / 1_000_000;
    if (sliceUsd < 0.15) throw new Error(`Slice USD $${sliceUsd.toFixed(2)} too small`);
    try {
      const res = await executePrivateBuy({
        session: params.session,
        token: params.token,
        usdAmount: sliceUsd,
        walletIndex: slice.walletIndex,
        slippageBps: params.slippageBps,
        cb: params.cb,
      });
      positions.push(res.position);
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
  return { positions, nextIndex: params.startWalletIndex + plan.sliceCount };
}

export async function executePrivateSell(params: {
  readonly session: AuthSession;
  readonly position: BnbPosition;
  readonly sellAmountRaw?: string;
  readonly slippageBps?: number;
  readonly cb: ExecutionCallbacks;
}): Promise<ReturnType<BlindFillClient["submitSell"]> extends Promise<infer R> ? R : never> {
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

  const root = hexToBytes(session.rootHex);
  const far = deriveFarAccount(root);
  const w = deriveFreshWallet(root, "bnb", position.walletIndex);
  const client = createBlindFillClientForSession(session);

  const steps: TraceStep[] = [];
  const t0 = performance.now();
  const prep = await client.prepareSell({
    chain: "bnb",
    tokenAddress: position.tokenAddress,
    amountIn,
    walletAddressW: w.address,
    walletPublicKeyW: w.publicKey,
    slippageBps: effectiveSlippageBps,
    userFarId: far.account.accountId,
  });
  steps.push({
    step: "sell-prepare",
    label: "Solver prepared allowlisted BNB sell",
    ms: Math.round(performance.now() - t0),
    detail: `Expected ≈ $${prep.expectedOutUsd.toFixed(3)} -> intents.far`,
  });
  cb.onTraceUpdate([...steps]);

  if (prep.signingPayload.kind !== "evm-steps") {
    throw new Error(`Refusing non-EVM sell payload kind "${prep.signingPayload.kind}" on BNB terminal`);
  }

  const sellCheck = validateBnbSellSteps({
    chainId: prep.signingPayload.chainId,
    tokenAddress: position.tokenAddress,
    expectedSolverChainAddress: position.solverChainAddress,
    receivedSolverChainAddress: prep.solverChainAddress,
    maxApproveRaw: rawSell,
    steps: prep.signingPayload.steps,
  });
  if (!sellCheck.ok) {
    throw new Error(sellCheck.reason);
  }

  const tSign = performance.now();
  const signedPayload = {
    kind: "evm-steps" as const,
    signedTxsHex: prep.signingPayload.steps.map((s) =>
      signEvmTransaction(
        {
          chainId: prep.signingPayload.kind === "evm-steps" ? prep.signingPayload.chainId : 56,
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
    chain: "bnb",
    userFarId: far.account.accountId,
    walletAddressW: w.address,
    signedPayload,
  });
  cb.onTraceUpdate([...steps, ...fill.traceSteps]);
  return fill;
}

export async function scanBnbWallets(
  rootHex: string,
  options: {
    readonly maxIndex?: number;
    readonly useDirectRpc?: boolean;
    readonly fetchFn?: typeof fetch;
  } = {},
): Promise<SovereignScanReport> {
  const cleanRoot = rootHex.trim();
  if (!/^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i.test(cleanRoot)) {
    throw new Error("Recovery root seed must be 64 or 128 hexadecimal characters");
  }
  const rpcUrl = options.useDirectRpc ? BSC_PUBLIC_RPCS[0] : `${SOLVER_API_BASE}/v1/rpc-proxy/bnb`;
  return scanDerivedWallets(hexToBytes(cleanRoot), {
    maxIndex: options.maxIndex ?? 5,
    chains: ["bnb"],
    rpcs: { bnb: rpcUrl },
    fetchFn: options.fetchFn,
  });
}
