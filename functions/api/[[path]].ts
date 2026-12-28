import {
  fetchExternalJsonWithBackoff,
  fetchGeckoCandles,
  fetchGeckoTrades,
  isUpstreamRateLimited,
  upstreamRetryAfterSec,
  type GeckoEnv,
} from "./_gecko";

const UPSTREAM_ORIGIN = "https://solver.unrealized.trade";
const MAX_POST_BODY_BYTES = 262_144;

const ALLOWED_GET_PATHS: ReadonlySet<string> = new Set([
  "/healthz",
  "/v1/attestation",
  "/v1/rebalance-quotes",
  "/v1/tokens",
  "/v1/candles",
  "/v1/tickers",
  "/v1/token-insights",
  "/v1/stream",
  "/v1/logo-proxy",
  "/v1/rail/v0/status",
  // Required by @unrlzd/blindfill ConfidentialIntentsRail.getPrivateBalance (GET /v0/account/balances)
  "/v1/rail/v0/account/balances",
  // Edge-cached market data proxies (prevent direct browser hits & visitor-IP leaks)
  "/bsc-spot",
  "/bsc-token-lookup",
]);

const ALLOWED_POST_PATHS: ReadonlySet<string> = new Set([
  "/v1/demo/login",
  "/v1/beta/challenge",
  "/v1/beta/verify",
  "/v1/quote",
  "/v1/fill",
  "/v1/sell-prepare",
  "/v1/sell-submit",
  "/v1/rpc-proxy/bnb",
  "/v1/rail/v0/auth/authenticate",
  "/v1/rail/v0/account/balances",
  "/v1/rail/v0/quote",
  "/v1/rail/v0/generate-intent",
  "/v1/rail/v0/submit-intent",
]);

const FORWARDED_REQUEST_HEADERS: readonly string[] = [
  "content-type",
  "authorization",
  "x-demo-token",
  "x-beta-token",
  "accept",
  "last-event-id",
];

const FORWARDED_RESPONSE_HEADERS: readonly string[] = [
  "content-type",
  "cache-control",
  "x-content-type-options",
  "content-security-policy",
  "etag",
  "retry-after",
];

const UNSAFE_PATH_RE = /[\u0000-\u001f\u007f\s\\%?#]/;
const ALLOWED_LOGO_CONTENT_TYPE_RE = /^image\/(?:png|jpeg|webp|gif|avif)(?:\s*;|$)/i;
const DIRECT_LOGO_CDN_HOSTS: ReadonlySet<string> = new Set([
  "static.four.meme",
  "images.four.meme",
  "cdn.dexscreener.com",
  "dd.dexscreener.com",
  "coin-images.coingecko.com",
  "assets.coingecko.com",
  "assets.geckoterminal.com",
  "r2.flap.sh",
  "flap.sh",
  "tokens.pancakeswap.finance",
  "assets-cdn.trustwallet.com",
  "raw.githubusercontent.com",
  "s2.coinmarketcap.com",
  "ipfs.io",
  "arweave.net",
]);
const MAX_LOGO_BYTES = 512 * 1024;
const ALLOWED_BNB_RPC_METHODS: ReadonlySet<string> = new Set([
  "eth_getBalance",
  "eth_call",
]);
const EVM_ADDR_RE = /^0x[0-9a-f]{40}$/i;

async function fetchBscFallbackCandles(
  address: string,
  tf: string,
  env?: GeckoEnv,
): Promise<Array<{ t: number; o: number; h: number; l: number; c: number; v: number }>> {
  if (!EVM_ADDR_RE.test(address)) return [];
  return fetchGeckoCandles("bsc", address, tf, env);
}

interface DexScreenerPairRow {
  chainId?: string;
  dexId?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  marketCap?: number;
  fdv?: number;
  txns?: { h24?: { buys?: number; sells?: number } };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  pairCreatedAt?: number;
  info?: {
    imageUrl?: string;
    websites?: Array<{ url?: string }>;
    socials?: Array<{ type?: string; url?: string }>;
  };
}

function mapDexIdToVenue(dexId: string): string {
  const lower = dexId.toLowerCase();
  if (lower.includes("four")) return "Four.meme";
  if (lower.includes("pancake")) return "PancakeSwap";
  if (lower.includes("uniswap")) return "Uniswap";
  return "BEP-20";
}

async function fetchDexScreenerPairsEdge(addresses: readonly string[]): Promise<DexScreenerPairRow[] | null> {
  if (addresses.length === 0) return [];
  const raw = await fetchExternalJsonWithBackoff<DexScreenerPairRow[] | { pairs?: DexScreenerPairRow[] }>(
    "dexscreener",
    `https://api.dexscreener.com/tokens/v1/bsc/${addresses.map((a) => encodeURIComponent(a)).join(",")}`,
    { timeoutMs: 4_500 },
  );
  if (!raw) return null;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw.pairs) ? raw.pairs : [];
  return list.filter((p) => p?.chainId === "bsc");
}

async function handleBscSpot(search: string): Promise<Response> {
  const qs = new URLSearchParams(search.replace(/^\?/, ""));
  const rawAddrs = (qs.get("addresses") ?? "")
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  const validAddrs = [...new Set(rawAddrs.filter((a) => EVM_ADDR_RE.test(a)))].slice(0, 30);
  if (validAddrs.length === 0) {
    return jsonError(400, "Valid BSC addresses required");
  }

  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(`https://bnb.unrealized.trade/api/bsc-spot?addresses=${validAddrs.slice().sort().join(",")}`);
  if (cacheStorage) {
    try {
      const hit = await cacheStorage.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore edge cache read failures
    }
  }

  const bscPairs = await fetchDexScreenerPairsEdge(validAddrs);
  if (bscPairs === null && isUpstreamRateLimited("dexscreener")) {
    return new Response(JSON.stringify({ error: "Rate limited", prices: {} }), {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "retry-after": String(upstreamRetryAfterSec("dexscreener")),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  }
  if (bscPairs === null) {
    return jsonError(502, "Price provider unavailable");
  }

  const best = new Map<string, { priceUsd: number; liq: number; vol: number }>();
  for (const p of bscPairs ?? []) {
    const addr = p.baseToken?.address?.trim().toLowerCase();
    if (!addr || !validAddrs.includes(addr)) continue;
    const priceUsd = Number(p.priceUsd);
    const liq = Number(p.liquidity?.usd ?? 0);
    const vol = Number(p.volume?.h24 ?? 0);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0 || !Number.isFinite(liq) || liq < 500) continue;
    const prev = best.get(addr);
    if (!prev || liq > prev.liq || (liq === prev.liq && vol > prev.vol)) {
      best.set(addr, { priceUsd, liq, vol: Number.isFinite(vol) ? vol : 0 });
    }
  }
  const prices: Record<string, number> = {};
  for (const [addr, info] of best) {
    prices[`bnb:${addr}`] = info.priceUsd;
  }

  const res = new Response(JSON.stringify({ prices }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=120",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
  if (cacheStorage && bscPairs !== null) {
    try {
      await cacheStorage.put(cacheKey, res.clone());
    } catch {
      // Ignore edge cache put failures
    }
  }
  return res;
}

async function handleBscTokenLookup(search: string): Promise<Response> {
  const qs = new URLSearchParams(search.replace(/^\?/, ""));
  const addr = (qs.get("address") ?? "").trim().toLowerCase();
  if (!EVM_ADDR_RE.test(addr)) {
    return jsonError(400, "Valid BSC address required");
  }

  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(`https://bnb.unrealized.trade/api/bsc-token-lookup?address=${addr}`);
  if (cacheStorage) {
    try {
      const hit = await cacheStorage.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore edge cache read failures
    }
  }

  const bscPairs = await fetchDexScreenerPairsEdge([addr]);
  if (bscPairs === null && isUpstreamRateLimited("dexscreener")) {
    return new Response(JSON.stringify({ error: "Rate limited", pair: null }), {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "retry-after": String(upstreamRetryAfterSec("dexscreener")),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  }
  if (bscPairs === null) {
    return jsonError(502, "Price provider unavailable");
  }

  const matching = (bscPairs ?? []).filter((p) => p.baseToken?.address?.trim().toLowerCase() === addr);
  matching.sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));
  const top = matching[0];
  const pair = top
    ? {
        priceUsd: Number.isFinite(Number(top.priceUsd)) ? Number(top.priceUsd) : 0,
        liquidityUsd: Number.isFinite(Number(top.liquidity?.usd)) ? Number(top.liquidity?.usd) : 0,
        vol24hUsd: Number.isFinite(Number(top.volume?.h24)) ? Number(top.volume?.h24) : 0,
        mcapUsd: Number.isFinite(Number(top.marketCap ?? top.fdv)) ? Number(top.marketCap ?? top.fdv) : 0,
        ...(typeof top.priceChange?.m5 === "number" && Number.isFinite(top.priceChange.m5)
          ? { change5mPct: top.priceChange.m5 }
          : {}),
        ...(typeof top.priceChange?.h24 === "number" && Number.isFinite(top.priceChange.h24) && top.priceChange.h24 !== 0
          ? { change24hPct: top.priceChange.h24 }
          : {}),
        venue: mapDexIdToVenue(typeof top.dexId === "string" ? top.dexId : ""),
        symbol: top.baseToken?.symbol?.trim() || undefined,
        name: top.baseToken?.name?.trim() || undefined,
        icon: typeof top.info?.imageUrl === "string" && top.info.imageUrl.startsWith("https://")
          ? top.info.imageUrl.trim()
          : undefined,
      }
    : null;

  const res = new Response(JSON.stringify({ pair }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": pair
        ? "public, max-age=30, s-maxage=60, stale-while-revalidate=120"
        : "public, max-age=15, s-maxage=30",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
  if (cacheStorage && bscPairs !== null) {
    try {
      await cacheStorage.put(cacheKey, res.clone());
    } catch {
      // Ignore edge cache put failures
    }
  }
  return res;
}

async function fetchBscFallbackInsights(address: string, env?: GeckoEnv): Promise<Record<string, unknown> | null> {
  if (!EVM_ADDR_RE.test(address)) return null;
  try {
    const [bscPairsResp, recentTrades] = await Promise.all([
      fetchDexScreenerPairsEdge([address.toLowerCase()]),
      fetchGeckoTrades("bsc", address, env, 40),
    ]);
    const bscPairs = [...(bscPairsResp ?? [])];
    if (bscPairs.length === 0 && recentTrades.length === 0) return null;
    bscPairs.sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));
    const top = bscPairs[0];
    const buys = Number(top?.txns?.h24?.buys ?? 0);
    const sells = Number(top?.txns?.h24?.sells ?? 0);
    const vol24 = Number(top?.volume?.h24 ?? 0);
    const totalTx = buys + sells;
    const buyVolUsd = totalTx > 0 ? (vol24 * buys) / totalTx : 0;
    const sellVolUsd = totalTx > 0 ? Math.max(0, vol24 - buyVolUsd) : 0;
    const website = top?.info?.websites?.[0]?.url ?? null;
    const twitter = top?.info?.socials?.find((s) => s.type === "twitter")?.url ?? null;
    const telegram = top?.info?.socials?.find((s) => s.type === "telegram")?.url ?? null;
    return {
      insights: {
        changes: {
          m5: typeof top?.priceChange?.m5 === "number" ? top.priceChange.m5 : null,
          h1: typeof top?.priceChange?.h1 === "number" ? top.priceChange.h1 : null,
          h4: null,
          h24: typeof top?.priceChange?.h24 === "number" ? top.priceChange.h24 : null,
        },
        activity24h: { buys, sells, buyVolUsd, sellVolUsd, estimatedVolume: true, buyers: 0, sellers: 0 },
        security: { passedCount: 0, watchCount: 0, checks: [] },
        socials: {
          website,
          twitter,
          telegram,
          explorerUrl: `https://bscscan.com/token/${address}`,
        },
        recentTrades,
        holders: null,
        createdAtMs: typeof top?.pairCreatedAt === "number" ? top.pairCreatedAt : null,
      },
    };
  } catch {
    return null;
  }
}

export interface PagesFunctionContext {
  readonly request: Request;
  readonly params?: Readonly<Record<string, string | string[] | undefined>>;
  readonly env?: GeckoEnv;
}

function isCleanPathSyntax(path: string): boolean {
  if (!path || !path.startsWith("/")) return false;
  if (UNSAFE_PATH_RE.test(path)) return false;
  if (path.includes("..") || path.includes("//")) return false;
  try {
    if (decodeURIComponent(path) !== path) return false;
  } catch {
    return false;
  }
  const segments = path.split("/");
  for (const seg of segments) {
    if (seg === "." || seg === "..") return false;
  }
  return true;
}

/**
 * Pure allowlist gate for Cloudflare Pages `/api/*` -> `solver.unrealized.trade/*` proxy.
 * Blocks admin routes, demo pause, non-BNB RPC proxies, unsupported HTTP methods,
 * path traversals, and encoded slashes fail-closed.
 */
export function isAllowedProxyRequest(method: string, normalizedPath: string): boolean {
  if (typeof method !== "string" || typeof normalizedPath !== "string") return false;
  if (!isCleanPathSyntax(normalizedPath)) return false;

  const upper = method.toUpperCase();
  if (upper === "GET") return ALLOWED_GET_PATHS.has(normalizedPath);
  if (upper === "POST") return ALLOWED_POST_PATHS.has(normalizedPath);
  return false;
}

function extractRawUpstreamTarget(rawUrl: string): { path: string; search: string } | null {
  if (typeof rawUrl !== "string") return null;
  const match = /^https?:\/\/[^/?#]+(\/[^?#]*)(\?[^#]*)?(?:#.*)?$/i.exec(rawUrl);
  if (!match) return null;
  const rawPathname = match[1] ?? "";
  const rawSearch = match[2] ?? "";
  if (!rawPathname.startsWith("/api/")) return null;
  const upstreamPath = rawPathname.slice("/api".length);
  if (!isCleanPathSyntax(upstreamPath)) return null;
  return { path: upstreamPath, search: rawSearch };
}

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function buildUpstreamHeaders(incoming: Headers, targetPath: string): Headers {
  const out = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    if (name === "authorization" && targetPath !== "/v1/rail/v0/account/balances") continue;
    const val = incoming.get(name);
    if (val !== null && val !== "") {
      out.set(name, val);
    }
  }
  const cfIp = incoming.get("cf-connecting-ip")?.trim();
  if (cfIp) {
    out.set("x-forwarded-for", cfIp);
  }
  return out;
}

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request } = context;
  const method = request.method.toUpperCase();
  const target = extractRawUpstreamTarget(request.url);
  if (!target || !isAllowedProxyRequest(method, target.path)) {
    return jsonError(403, "Forbidden");
  }

  // Edge-cached market proxies (no upstream solver call, zero visitor-IP leaks)
  if (method === "GET" && target.path === "/bsc-spot") {
    return handleBscSpot(target.search);
  }
  if (method === "GET" && target.path === "/bsc-token-lookup") {
    return handleBscTokenLookup(target.search);
  }

  // Serve allowlisted public token-CDN logos directly from the Cloudflare edge
  if (method === "GET" && target.path === "/v1/logo-proxy") {
    const rawLogoParam = new URLSearchParams(target.search.replace(/^\?/, "")).get("url")?.trim() ?? "";
    let directLogoUrl: URL | null = null;
    try {
      const parsed = new URL(rawLogoParam);
      if (
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        (!parsed.port || parsed.port === "443") &&
        DIRECT_LOGO_CDN_HOSTS.has(parsed.hostname.toLowerCase())
      ) {
        directLogoUrl = parsed;
      }
    } catch {
      directLogoUrl = null;
    }
    if (directLogoUrl) {
      try {
        const imgRes = await fetch(directLogoUrl.toString(), {
          redirect: "manual",
          headers: { accept: "image/png,image/webp,image/jpeg,image/gif,*/*;q=0.5" },
        });
        if (imgRes.status >= 300 && imgRes.status < 400) {
          return jsonError(502, "Unexpected logo redirect");
        }
        if (!imgRes.ok) {
          return jsonError(502, "Logo upstream error");
        }
        const ct = imgRes.headers.get("content-type") ?? "";
        if (!ALLOWED_LOGO_CONTENT_TYPE_RE.test(ct)) {
          return jsonError(502, "Unsupported image content type");
        }
        const declaredImgLen = imgRes.headers.get("content-length");
        if (declaredImgLen !== null) {
          const parsedImgLen = Number(declaredImgLen);
          if (!Number.isFinite(parsedImgLen) || parsedImgLen <= 0 || parsedImgLen > MAX_LOGO_BYTES) {
            return jsonError(502, "Logo size out of bounds");
          }
        }
        const buf = await imgRes.arrayBuffer();
        if (buf.byteLength === 0 || buf.byteLength > MAX_LOGO_BYTES) {
          return jsonError(502, "Logo size out of bounds");
        }
        return new Response(buf, {
          status: 200,
          headers: {
            "content-type": ct,
            "cache-control": "public, max-age=86400, immutable",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
          },
        });
      } catch {
        return jsonError(502, "Logo CDN unreachable");
      }
    }
  }

  let body: ArrayBuffer | undefined;
  if (method === "POST") {
    const declaredLen = request.headers.get("content-length");
    if (declaredLen !== null) {
      const parsedLen = Number(declaredLen);
      if (!Number.isFinite(parsedLen) || parsedLen < 0 || parsedLen > MAX_POST_BODY_BYTES) {
        return jsonError(413, "Payload too large");
      }
    }
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_POST_BODY_BYTES) {
      return jsonError(413, "Payload too large");
    }
    if (buf.byteLength > 0) {
      if (target.path === "/v1/rpc-proxy/bnb") {
        let parsedRpc: { method?: unknown } | null = null;
        try {
          parsedRpc = JSON.parse(new TextDecoder().decode(buf)) as { method?: unknown };
        } catch {
          return jsonError(400, "Invalid JSON-RPC payload");
        }
        const rpcMethod = typeof parsedRpc?.method === "string" ? parsedRpc.method : "";
        if (!ALLOWED_BNB_RPC_METHODS.has(rpcMethod)) {
          return jsonError(403, `RPC method not permitted (${rpcMethod || "missing"})`);
        }
      }
      body = buf;
    } else if (target.path === "/v1/rpc-proxy/bnb") {
      return jsonError(400, "Empty JSON-RPC payload");
    }
  }

  const upstreamUrl = `${UPSTREAM_ORIGIN}${target.path}${target.search}`;
  const upstreamHeaders = buildUpstreamHeaders(request.headers, target.path);

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body,
      redirect: "manual",
    });
  } catch {
    return jsonError(502, "Upstream solver unreachable");
  }

  const outHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const val = upstreamRes.headers.get(name);
    if (val !== null && val !== "") {
      outHeaders.set(name, val);
    }
  }
  outHeaders.set("x-content-type-options", "nosniff");
  outHeaders.set("content-security-policy", "default-src 'none'; sandbox");

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    return jsonError(502, "Unexpected upstream redirect");
  }

  if (target.path === "/v1/logo-proxy" && upstreamRes.ok) {
    const ct = upstreamRes.headers.get("content-type") ?? "";
    if (!ALLOWED_LOGO_CONTENT_TYPE_RE.test(ct)) {
      return jsonError(502, "Unsupported image content type");
    }
  }

  if (target.path === "/v1/stream") {
    if (upstreamRes.ok) {
      if (!outHeaders.has("content-type")) {
        outHeaders.set("content-type", "text/event-stream; charset=utf-8");
      }
      outHeaders.set("cache-control", "no-cache, no-transform");
      outHeaders.set("x-accel-buffering", "no");
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: outHeaders,
      });
    }
    if (upstreamRes.status === 404) {
      // Non-solver BSC tokens (e.g. Flap / pasted BEP-20) gracefully fall back to REST polling without 404 console spam
      return new Response(": standby\n\n", {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
        },
      });
    }
  }

  // Edge fallback for live BSC candles & token insights on expanded Flap / PancakeSwap / pasted BEP-20 tokens
  if (method === "GET" && target.path === "/v1/candles") {
    const qs = new URLSearchParams(target.search.replace(/^\?/, ""));
    const chain = (qs.get("chain") ?? "").toLowerCase();
    const addr = qs.get("address")?.trim() ?? "";
    const tf = qs.get("tf")?.trim() ?? "5m";
    if (chain === "bnb" && EVM_ADDR_RE.test(addr)) {
      let needFallback = !upstreamRes.ok;
      let upstreamText: string | null = null;
      if (upstreamRes.ok) {
        upstreamText = await upstreamRes.text();
        try {
          const parsed = JSON.parse(upstreamText) as { candles?: unknown[] };
          if (!Array.isArray(parsed.candles) || parsed.candles.length === 0) {
            needFallback = true;
          }
        } catch {
          needFallback = true;
        }
      }
      if (needFallback) {
        const fallbackBars = await fetchBscFallbackCandles(addr, tf, context.env);
        if (fallbackBars.length === 0 && isUpstreamRateLimited("gecko")) {
          return new Response(JSON.stringify({ candles: [], error: "Rate limited" }), {
            status: 429,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "retry-after": String(upstreamRetryAfterSec("gecko")),
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
              "content-security-policy": "default-src 'none'; sandbox",
            },
          });
        }
        return new Response(JSON.stringify({ candles: fallbackBars }), {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": fallbackBars.length > 0
              ? "public, max-age=15, s-maxage=30, stale-while-revalidate=60"
              : "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
          },
        });
      }
      return new Response(upstreamText, { status: upstreamRes.status, headers: outHeaders });
    }
  }

  if (method === "GET" && target.path === "/v1/token-insights") {
    const qs = new URLSearchParams(target.search.replace(/^\?/, ""));
    const chain = (qs.get("chain") ?? "").toLowerCase();
    const addr = qs.get("address")?.trim() ?? "";
    if (chain === "bnb" && EVM_ADDR_RE.test(addr)) {
      if (upstreamRes.status === 404 || !upstreamRes.ok) {
        const fallbackInsights = await fetchBscFallbackInsights(addr, context.env);
        if (!fallbackInsights && (isUpstreamRateLimited("dexscreener") || isUpstreamRateLimited("gecko"))) {
          return new Response(JSON.stringify({ insights: null, error: "Rate limited" }), {
            status: 429,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "retry-after": String(
                Math.max(upstreamRetryAfterSec("dexscreener"), upstreamRetryAfterSec("gecko")),
              ),
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
              "content-security-policy": "default-src 'none'; sandbox",
            },
          });
        }
        return new Response(JSON.stringify(fallbackInsights ?? { insights: null }), {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": fallbackInsights
              ? "public, max-age=20, s-maxage=30, stale-while-revalidate=60"
              : "no-store",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
          },
        });
      }
      // Solver returned 200: if insights is null/empty OR recentTrades is empty, enrich on the edge
      const rawText = await upstreamRes.text();
      try {
        const parsed = JSON.parse(rawText) as { insights?: Record<string, unknown> | null; recentTrades?: unknown[] };
        const rec = "insights" in parsed ? parsed.insights : parsed;
        if (!rec || typeof rec !== "object" || Object.keys(rec).length === 0) {
          const fallbackInsights = await fetchBscFallbackInsights(addr, context.env);
          if (!fallbackInsights && (isUpstreamRateLimited("dexscreener") || isUpstreamRateLimited("gecko"))) {
            return new Response(JSON.stringify({ insights: null, error: "Rate limited" }), {
              status: 429,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "retry-after": String(
                  Math.max(upstreamRetryAfterSec("dexscreener"), upstreamRetryAfterSec("gecko")),
                ),
                "cache-control": "no-store",
                "x-content-type-options": "nosniff",
                "content-security-policy": "default-src 'none'; sandbox",
              },
            });
          }
          return new Response(JSON.stringify(fallbackInsights ?? { insights: null }), {
            status: 200,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": fallbackInsights
                ? "public, max-age=20, s-maxage=30, stale-while-revalidate=60"
                : "no-store",
              "x-content-type-options": "nosniff",
              "content-security-policy": "default-src 'none'; sandbox",
            },
          });
        }
        const trades = Array.isArray((rec as Record<string, unknown>).recentTrades)
          ? (rec as Record<string, unknown>).recentTrades as unknown[]
          : [];
        if (trades.length === 0) {
          const liveTrades = await fetchGeckoTrades("bsc", addr, context.env, 40);
          if (liveTrades.length > 0) {
            (rec as Record<string, unknown>).recentTrades = liveTrades;
            outHeaders.delete("etag");
            return new Response(JSON.stringify(parsed), { status: 200, headers: outHeaders });
          }
        }
      } catch {
        // Fall through with original text
      }
      return new Response(rawText, { status: upstreamRes.status, headers: outHeaders });
    }
  }

  if (target.path !== "/v1/logo-proxy" && !outHeaders.has("cache-control")) {
    outHeaders.set("cache-control", "no-store");
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: outHeaders,
  });
}
