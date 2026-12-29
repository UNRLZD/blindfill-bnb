import { useSyncExternalStore } from "react";

export const NYM_DIRECT_SOLVER_ORIGIN = "https://solver.unrealized.trade";

export const NYM_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  "solver.unrealized.trade",
  "bnb.unrealized.trade",
  "bsc-rpc.publicnode.com",
  "bsc-dataseed.binance.org",
  "bsc-dataseed.bnbchain.org",
  "free.rpc.fastnear.com",
  "api.ipify.org",
]);

const SOLVER_EXACT_PATHS: ReadonlySet<string> = new Set([
  "/v1/attestation",
  "/v1/demo/login",
  "/v1/quote",
  "/v1/fill",
  "/v1/sell-prepare",
  "/v1/sell-submit",
  "/v1/rpc-proxy/bnb",
  "/v1/rpc-proxy/near",
  "/v1/rebalance-quotes",
  "/healthz",
]);

const SOLVER_PREFIX_PATHS: readonly string[] = [
  "/v1/beta/",
  "/v1/fills/",
  "/v1/rail/",
];

const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_HOST_RE = /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*$/i;
const VALID_IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,45})$/i;
const NYM_HANDSHAKE_TIMEOUT_MS = 75_000;
const NYM_DISCONNECT_TIMEOUT_MS = 5_000;

export type NymTunnelStatus = "off" | "connecting" | "ready" | "error";

export interface NymTunnelSnapshot {
  readonly status: NymTunnelStatus;
  readonly exitIp: string | null;
  readonly handshakeMs: number | null;
  readonly attestationMs: number | null;
  readonly routedRequests: number;
  readonly blockedClearnetAttempts: number;
  readonly lastError: string | null;
  readonly connectedAt: number | null;
  readonly needsReload: boolean;
  readonly tradeLocked: boolean;
}

export class MixGuardBypassBlockedError extends Error {
  readonly code = "MIXGUARD_BYPASS_BLOCKED";

  constructor(message: string) {
    super(message);
    this.name = "MixGuardBypassBlockedError";
  }
}

interface MixFetchModuleLike {
  readonly setupMixTunnel: (opts?: { clientId?: string; preferredIpr?: string; connectTimeoutMs?: number }) => Promise<void>;
  readonly disconnectMixTunnel: () => Promise<void>;
  readonly getTunnelState?: () => Promise<{ state: string }>;
  readonly mixFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const INITIAL_SNAPSHOT: NymTunnelSnapshot = {
  status: "off",
  exitIp: null,
  handshakeMs: null,
  attestationMs: null,
  routedRequests: 0,
  blockedClearnetAttempts: 0,
  lastError: null,
  connectedAt: null,
  needsReload: false,
  tradeLocked: false,
};

let snapshot: NymTunnelSnapshot = INITIAL_SNAPSHOT;
let activeMixFetch: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null = null;
let activeDisconnect: (() => Promise<void>) | null = null;
let connectPromise: Promise<NymTunnelSnapshot> | null = null;
let connectGeneration = 0;
const listeners = new Set<() => void>();

function emit(patch: Partial<NymTunnelSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeNymState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getNymState(): NymTunnelSnapshot {
  return snapshot;
}

export function useNymState(): NymTunnelSnapshot {
  return useSyncExternalStore(subscribeNymState, getNymState, getNymState);
}

export function isNymActive(): boolean {
  return snapshot.status !== "off";
}

export function isNymReady(): boolean {
  return snapshot.status === "ready" && activeMixFetch !== null;
}

/** Pins Nym state during an active buy, sell, or settlement watch so transport cannot flip mid-trade. */
export function setNymTradeLocked(locked: boolean): void {
  if (snapshot.tradeLocked === locked) return;
  emit({ tradeLocked: locked });
}

export function getActiveSolverBaseUrl(defaultBaseUrl: string): string {
  return isNymActive() ? NYM_DIRECT_SOLVER_ORIGIN : defaultBaseUrl;
}

function isAllowlistedSolverPath(pathname: string): boolean {
  if (pathname.includes("..") || pathname.includes("\\")) return false;
  if (SOLVER_EXACT_PATHS.has(pathname)) return true;
  return SOLVER_PREFIX_PATHS.some((prefix) => pathname.startsWith(prefix));
}

function extractRawUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

/**
 * Normalizes allowlisted same-origin `/api/...` solver requests straight to
 * `https://solver.unrealized.trade/...` so Nym exits hit the sealed enclave
 * directly without routing trade metadata through Cloudflare Pages.
 */
export function rewriteForNym(input: RequestInfo | URL): string {
  const raw = extractRawUrl(input).trim();
  if (!raw) {
    throw new MixGuardBypassBlockedError("Blocked empty request URL while Nym Mixnet is active.");
  }

  if (raw.startsWith("/api/")) {
    const fakeBase = "https://bnb.unrealized.trade";
    let parsedRel: URL;
    try {
      parsedRel = new URL(raw, fakeBase);
    } catch {
      throw new MixGuardBypassBlockedError(`Blocked malformed relative URL under Nym Mixnet: ${raw}`);
    }
    const solverPath = parsedRel.pathname.slice("/api".length);
    if (isAllowlistedSolverPath(solverPath)) {
      return `${NYM_DIRECT_SOLVER_ORIGIN}${solverPath}${parsedRel.search}`;
    }
    return parsedRel.toString();
  }

  let parsedAbs: URL;
  try {
    parsedAbs = new URL(raw);
  } catch {
    throw new MixGuardBypassBlockedError(`Blocked non-HTTPS or relative URL under Nym Mixnet: ${raw}`);
  }

  const isLocalApiProxy =
    (parsedAbs.hostname === "bnb.unrealized.trade" ||
      (typeof window !== "undefined" && window.location?.origin === parsedAbs.origin)) &&
    parsedAbs.pathname.startsWith("/api/");

  if (isLocalApiProxy) {
    const solverPath = parsedAbs.pathname.slice("/api".length);
    if (isAllowlistedSolverPath(solverPath)) {
      return `${NYM_DIRECT_SOLVER_ORIGIN}${solverPath}${parsedAbs.search}`;
    }
  }

  return parsedAbs.toString();
}

/**
 * Strict fail-closed URL validator executed before every `mixFetch` call.
 * Blocks non-HTTPS protocols, literal IPv4/IPv6/numeric hosts, userinfo tricks,
 * and hostnames outside `NYM_ALLOWED_HOSTS`.
 */
export function validateNymUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new MixGuardBypassBlockedError(`MixGuard blocked malformed URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new MixGuardBypassBlockedError(
      `MixGuard blocked non-HTTPS protocol "${parsed.protocol}" (only https: is allowed over Nym).`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new MixGuardBypassBlockedError("MixGuard blocked URL containing embedded userinfo credentials.");
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new MixGuardBypassBlockedError("MixGuard blocked URL with empty hostname.");
  }

  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) {
    throw new MixGuardBypassBlockedError(`MixGuard blocked literal IPv6 host "${host}".`);
  }

  if (IPV4_LITERAL_RE.test(host) || NUMERIC_HOST_RE.test(host)) {
    throw new MixGuardBypassBlockedError(`MixGuard blocked literal IPv4/numeric host "${host}".`);
  }

  if (!NYM_ALLOWED_HOSTS.has(host)) {
    throw new MixGuardBypassBlockedError(
      `MixGuard blocked unallowlisted host "${host}" while Nym Mixnet is active.`,
    );
  }

  return parsed;
}

function recordBlockedAttempt(): void {
  emit({ blockedClearnetAttempts: snapshot.blockedClearnetAttempts + 1 });
}

function buildGuardedInit(input: RequestInfo | URL, init?: RequestInit): { init: RequestInit; method: string } {
  if (typeof Request !== "undefined" && input instanceof Request) {
    const method = (init?.method ?? input.method).toUpperCase();
    // Match native fetch(): init.headers replaces Request.headers when supplied.
    const headers = init?.headers !== undefined ? new Headers(init.headers) : new Headers(input.headers);
    return {
      method,
      init: {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : init?.body,
        signal: init?.signal !== undefined ? init.signal : input.signal,
        redirect: "error",
      },
    };
  }
  const method = (init?.method ?? "GET").toUpperCase();
  return {
    method,
    init: {
      ...init,
      redirect: "error",
    },
  };
}

/**
 * Sends a single request strictly over the live Nym 3-hop mixnet tunnel.
 * Throws `MixGuardBypassBlockedError` and NEVER falls back to clearnet `fetch()`.
 */
export async function nymGuardedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (snapshot.status !== "ready" || activeMixFetch === null) {
    recordBlockedAttempt();
    throw new MixGuardBypassBlockedError(
      snapshot.status === "connecting"
        ? "Nym Mixnet is still connecting — clearnet fallback blocked."
        : snapshot.status === "error"
          ? "Nym Mixnet tunnel errored — clearnet fallback blocked. Retry or disconnect Nym."
          : "Nym Mixnet tunnel is not ready — clearnet fallback blocked.",
    );
  }

  let validated: URL;
  try {
    const rewritten = rewriteForNym(input);
    validated = validateNymUrl(rewritten);
  } catch (err) {
    if (err instanceof MixGuardBypassBlockedError) {
      recordBlockedAttempt();
    }
    throw err;
  }

  const { init: guardedInit, method } = buildGuardedInit(input, init);
  if (
    typeof Request !== "undefined" &&
    input instanceof Request &&
    method !== "GET" &&
    method !== "HEAD" &&
    guardedInit.body === undefined &&
    input.body != null
  ) {
    const cloned = input.clone();
    guardedInit.body = await cloned.arrayBuffer();
  }

  emit({ routedRequests: snapshot.routedRequests + 1 });
  return activeMixFetch(validated.toString(), guardedInit);
}

/**
 * Transport switch for sensitive app traffic:
 * - Nym OFF  -> standard `globalThis.fetch`
 * - Nym ON   -> strict fail-closed `nymGuardedFetch` (zero clearnet fallback)
 */
export const privacyFetch: typeof fetch = (input, init) => {
  if (isNymActive()) {
    return nymGuardedFetch(input, init);
  }
  return globalThis.fetch(input, init);
};

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function probeExitAndAttestation(
  mixFetchFn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): Promise<{ readonly exitIp: string | null; readonly attestationMs: number; readonly probesSent: number }> {
  const ipUrl = validateNymUrl("https://api.ipify.org?format=json").toString();
  const attUrl = validateNymUrl(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/attestation`).toString();

  let exitIp: string | null = null;
  let attestationMs: number | null = null;
  let attestationOk = false;

  const attStart = performance.now();
  const [ipSettled, attSettled] = await Promise.allSettled([
    mixFetchFn(ipUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    }),
    mixFetchFn(attUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    }),
  ]);

  if (ipSettled.status === "fulfilled" && ipSettled.value.ok) {
    try {
      const json = (await ipSettled.value.json()) as { ip?: unknown };
      if (typeof json?.ip === "string" && VALID_IP_RE.test(json.ip.trim())) {
        exitIp = json.ip.trim();
      }
    } catch {
      exitIp = null;
    }
  }

  if (attSettled.status === "fulfilled" && attSettled.value.ok) {
    try {
      const attJson = (await attSettled.value.json()) as {
        mode?: unknown;
        teeVerified?: unknown;
        measurementSha384?: unknown;
      };
      if (
        attJson?.mode === "phase2-intel-tdx" &&
        attJson?.teeVerified === true &&
        typeof attJson?.measurementSha384 === "string" &&
        attJson.measurementSha384.length === 96
      ) {
        attestationMs = Math.round(performance.now() - attStart);
        attestationOk = true;
      }
    } catch {
      attestationOk = false;
    }
  }

  if (!attestationOk || attestationMs === null) {
    throw new Error("Nym tunnel connected, but Solver Intel TDX attestation probe failed. Retry connection.");
  }

  return { exitIp, attestationMs, probesSent: 2 };
}

/**
 * Lazily loads `@nymproject/mix-fetch` (0 KB on initial page load), connects a
 * 3-hop Sphinx mixnet tunnel, verifies Exit Gateway IP + sealed Solver attestation
 * over the tunnel, and flips the app into fail-closed Nym mode.
 */
export async function connectNymMixnet(opts?: { readonly preferredIpr?: string }): Promise<NymTunnelSnapshot> {
  if (snapshot.tradeLocked) {
    throw new MixGuardBypassBlockedError("Cannot toggle Nym Mixnet while a trade or settlement is in progress.");
  }
  if (snapshot.status === "ready" && activeMixFetch !== null) return snapshot;
  if (connectPromise) return connectPromise;

  if (snapshot.needsReload) {
    const msg = "Nym tunnel was stopped in this tab. Reload the page to start a fresh session.";
    emit({ lastError: msg });
    throw new MixGuardBypassBlockedError(msg);
  }

  const myGen = ++connectGeneration;
  emit({
    status: "connecting",
    lastError: null,
    exitIp: null,
    handshakeMs: null,
    attestationMs: null,
  });

  connectPromise = (async () => {
    try {
      const mod = (await import("@nymproject/mix-fetch")) as unknown as MixFetchModuleLike;
      if (myGen !== connectGeneration) {
        await withTimeout(mod.disconnectMixTunnel(), NYM_DISCONNECT_TIMEOUT_MS, "Nym disconnect").catch(() => {});
        return snapshot;
      }
      activeDisconnect = mod.disconnectMixTunnel;
      const t0 = performance.now();
      await withTimeout(
        mod.setupMixTunnel({
          clientId: "blindfill-bnb",
          connectTimeoutMs: 60_000,
          ...(opts?.preferredIpr ? { preferredIpr: opts.preferredIpr } : {}),
        }),
        NYM_HANDSHAKE_TIMEOUT_MS,
        "Nym Mixnet handshake",
      );
      if (myGen !== connectGeneration) {
        await withTimeout(mod.disconnectMixTunnel(), NYM_DISCONNECT_TIMEOUT_MS, "Nym disconnect").catch(() => {});
        return snapshot;
      }
      const handshakeMs = Math.round(performance.now() - t0);

      if (mod.getTunnelState) {
        const ts = await mod.getTunnelState();
        if (myGen !== connectGeneration) {
          await withTimeout(mod.disconnectMixTunnel(), NYM_DISCONNECT_TIMEOUT_MS, "Nym disconnect").catch(() => {});
          return snapshot;
        }
        if (ts.state !== "ready") {
          throw new Error(`Nym tunnel entered unexpected state "${ts.state}".`);
        }
      }

      const probe = await probeExitAndAttestation(mod.mixFetch);
      if (myGen !== connectGeneration) {
        await withTimeout(mod.disconnectMixTunnel(), NYM_DISCONNECT_TIMEOUT_MS, "Nym disconnect").catch(() => {});
        return snapshot;
      }
      activeMixFetch = mod.mixFetch;
      emit({
        status: "ready",
        exitIp: probe.exitIp,
        handshakeMs,
        attestationMs: probe.attestationMs,
        routedRequests: snapshot.routedRequests + probe.probesSent,
        connectedAt: Date.now(),
        lastError: null,
      });
      return snapshot;
    } catch (err) {
      if (myGen !== connectGeneration) return snapshot;
      activeMixFetch = null;
      const message = err instanceof Error ? err.message : String(err);
      emit({
        status: "error",
        lastError: message,
      });
      throw err;
    } finally {
      if (myGen === connectGeneration) {
        connectPromise = null;
      }
    }
  })();

  return connectPromise;
}

/**
 * Tears down the Nym Web Worker tunnel and returns the app to normal direct mode.
 * Because `@nymproject/mix-tunnel` WASM cannot be re-initialized after teardown,
 * `needsReload` is set to `true` so the UI offers a clean one-click reload to reconnect.
 */
export async function disconnectNymMixnet(): Promise<void> {
  if (snapshot.tradeLocked) {
    throw new MixGuardBypassBlockedError("Cannot disconnect Nym Mixnet while a trade or settlement is in progress.");
  }
  connectGeneration += 1;
  const disconnect = activeDisconnect;
  activeMixFetch = null;
  activeDisconnect = null;
  connectPromise = null;
  let tornDown = snapshot.needsReload;
  if (disconnect) {
    try {
      await withTimeout(disconnect(), NYM_DISCONNECT_TIMEOUT_MS, "Nym disconnect");
    } catch {
      // ignore teardown errors; worker is already stopped or unusable
    }
    tornDown = true;
  }
  snapshot = {
    ...INITIAL_SNAPSHOT,
    blockedClearnetAttempts: snapshot.blockedClearnetAttempts,
    needsReload: tornDown,
  };
  for (const listener of listeners) {
    listener();
  }
}

export function _setNymTransportForTest(params: {
  readonly status: NymTunnelStatus;
  readonly mixFetch?: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null;
  readonly exitIp?: string | null;
  readonly handshakeMs?: number | null;
  readonly attestationMs?: number | null;
  readonly needsReload?: boolean;
  readonly tradeLocked?: boolean;
}): void {
  activeMixFetch = params.mixFetch ?? null;
  snapshot = {
    ...INITIAL_SNAPSHOT,
    status: params.status,
    exitIp: params.exitIp ?? null,
    handshakeMs: params.handshakeMs ?? null,
    attestationMs: params.attestationMs ?? null,
    needsReload: params.needsReload ?? false,
    tradeLocked: params.tradeLocked ?? false,
  };
  for (const listener of listeners) {
    listener();
  }
}

export function _resetNymTransportForTest(): void {
  connectGeneration += 1;
  activeMixFetch = null;
  activeDisconnect = null;
  connectPromise = null;
  snapshot = INITIAL_SNAPSHOT;
  for (const listener of listeners) {
    listener();
  }
}
