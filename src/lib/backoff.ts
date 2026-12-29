/**
 * Shared HTTP 429 exponential backoff / circuit breaker + tiny TTL response cache.
 * Used by both Cloudflare Pages Functions (functions/api/*) and browser polling callers
 * so rate-limited upstreams are never hammered by idle tabs or bursty requests.
 */

export interface BackoffState {
  blockedUntilMs: number;
  failures: number;
}

const DEFAULT_BASE_MS = 15_000;
const DEFAULT_MAX_MS = 300_000;

export function parseRetryAfterMs(headerVal: string | null | undefined, nowMs = Date.now()): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (Number.isFinite(sec) && sec > 0) return Math.min(DEFAULT_MAX_MS, Math.ceil(sec * 1_000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs) && dateMs > nowMs) {
    return Math.min(DEFAULT_MAX_MS, dateMs - nowMs);
  }
  return null;
}

export class RateLimitBackoff {
  private readonly states = new Map<string, BackoffState>();

  isBlocked(key: string, nowMs = Date.now()): boolean {
    const st = this.states.get(key);
    return Boolean(st && nowMs < st.blockedUntilMs);
  }

  remainingMs(key: string, nowMs = Date.now()): number {
    const st = this.states.get(key);
    if (!st || nowMs >= st.blockedUntilMs) return 0;
    return st.blockedUntilMs - nowMs;
  }

  recordRateLimit(key: string, retryAfterHeader?: string | null, nowMs = Date.now()): number {
    const prev = this.states.get(key);
    const active = prev !== undefined && nowMs < prev.blockedUntilMs;
    const failures = active ? prev.failures : (prev?.failures ?? 0) + 1;
    const retryAfterMs = parseRetryAfterMs(retryAfterHeader, nowMs);
    const expMs = Math.min(DEFAULT_MAX_MS, DEFAULT_BASE_MS * 2 ** Math.min(failures - 1, 5));
    const waitMs = Math.max(retryAfterMs ?? 0, expMs);
    const blockedUntilMs = Math.max(active ? prev.blockedUntilMs : 0, nowMs + waitMs);
    this.states.set(key, { failures, blockedUntilMs });
    return blockedUntilMs - nowMs;
  }

  recordSuccess(key: string, nowMs = Date.now()): void {
    if (!this.isBlocked(key, nowMs)) {
      this.states.delete(key);
    }
  }

  reset(key?: string): void {
    if (key === undefined) this.states.clear();
    else this.states.delete(key);
  }
}

export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; freshUntilMs: number; staleUntilMs: number }>();

  constructor(
    private readonly freshTtlMs: number,
    private readonly staleTtlMs: number,
    private readonly maxEntries = 200,
  ) {}

  get(key: string, nowMs = Date.now()): { value: T; stale: boolean } | null {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (nowMs > hit.staleUntilMs) {
      this.entries.delete(key);
      return null;
    }
    return { value: hit.value, stale: nowMs > hit.freshUntilMs };
  }

  set(key: string, value: T, nowMs = Date.now()): void {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, {
      value,
      freshUntilMs: nowMs + this.freshTtlMs,
      staleUntilMs: nowMs + this.staleTtlMs,
    });
  }

  clear(): void {
    this.entries.clear();
  }
}
