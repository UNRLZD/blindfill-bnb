import {
  VERIFIED_FLAP_ADDRS,
  VERIFIED_FLAP_ADDR_SET,
  VERIFIED_FOURMEME_ICON_FALLBACKS,
  VERIFIED_PCS_MEME_ADDRS,
} from "../../src/lib/bnbCatalogSeeds";
import { fetchGeckoJson, type GeckoEnv } from "./_gecko";

const SOLVER_TOKENS_URL = "https://solver.unrealized.trade/v1/tokens";
const DEXSCREENER_BSC_TOKENS_URL = "https://api.dexscreener.com/tokens/v1/bsc";
const FOURMEME_TOKEN_URL = "https://four.meme/meme-api/v1/private/token/get/v2?address=";

const EXCLUDED_SYMBOLS = new Set(["WBNB", "BNB", "USDT", "USDC", "BUSD", "USD1", "FDUSD", "WETH", "ETH", "BTCB"]);
const EVM_ADDR_RE = /^0x[0-9a-f]{40}$/i;
const MAX_CATALOG_TOKENS = 96;

export interface EnrichedBnbToken {
  readonly chain: "bnb";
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
  readonly executable: boolean;
}

interface GeckoPoolResponse {
  data?: ReadonlyArray<{
    attributes?: {
      base_token_price_usd?: string;
      reserve_in_usd?: string;
      fdv_usd?: string;
      market_cap_usd?: string | null;
      volume_usd?: { h24?: string };
      price_change_percentage?: { m5?: string; h24?: string };
    };
    relationships?: {
      base_token?: { data?: { id?: string } };
      dex?: { data?: { id?: string } };
    };
  }>;
  included?: ReadonlyArray<{
    id?: string;
    type?: string;
    attributes?: {
      address?: string;
      name?: string;
      symbol?: string;
      decimals?: number;
      image_url?: string | null;
    };
  }>;
}

interface DexScreenerPair {
  chainId?: string;
  dexId?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  marketCap?: number;
  fdv?: number;
  priceChange?: { m5?: number; h24?: number };
  info?: { imageUrl?: string };
}

let lastGoodCatalog: EnrichedBnbToken[] = [];
let lastGoodCatalogAtMs = 0;

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function cleanIconUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return undefined;
  if (/missing\.png/i.test(trimmed)) return undefined;
  return trimmed;
}

async function safeFetchJson<T>(url: string, timeoutMs = 4_500): Promise<T | null> {
  try {
    const r = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

async function fetchSolverBnbTokens(): Promise<EnrichedBnbToken[]> {
  const j = await safeFetchJson<{ tokens?: ReadonlyArray<Record<string, unknown>> }>(SOLVER_TOKENS_URL, 5_000);
  if (!j?.tokens) return [];
  const out: EnrichedBnbToken[] = [];
  for (const raw of j.tokens) {
    if (raw.chain !== "bnb") continue;
    const address = typeof raw.address === "string" ? raw.address.trim().toLowerCase() : "";
    if (!EVM_ADDR_RE.test(address)) continue;
    out.push({
      chain: "bnb",
      address,
      symbol: typeof raw.symbol === "string" && raw.symbol.trim() ? raw.symbol.trim() : "TOKEN",
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Token",
      decimals: typeof raw.decimals === "number" && Number.isFinite(raw.decimals) ? raw.decimals : 18,
      priceUsd: num(raw.priceUsd),
      liquidityUsd: num(raw.liquidityUsd),
      vol24hUsd: raw.vol24hUsd != null ? num(raw.vol24hUsd) : undefined,
      mcapUsd: raw.mcapUsd != null ? num(raw.mcapUsd) : undefined,
      change5mPct: raw.change5mPct != null ? num(raw.change5mPct) : undefined,
      change24hPct: raw.change24hPct != null ? num(raw.change24hPct) : undefined,
      icon: cleanIconUrl(raw.icon),
      venue: typeof raw.venue === "string" && raw.venue.trim() ? raw.venue.trim() : "PancakeSwap",
      bondingProgressPct: typeof raw.bondingProgressPct === "number" ? raw.bondingProgressPct : undefined,
      verifiedPool: Boolean(raw.verifiedPool),
      executable: raw.executable !== false,
    });
  }
  return out;
}

function parseGeckoPools(j: GeckoPoolResponse | null): EnrichedBnbToken[] {
  if (!j?.data) return [];
  const tokenMap = new Map<
    string,
    { address: string; symbol: string; name: string; decimals: number; icon?: string }
  >();
  for (const inc of j.included ?? []) {
    if (inc.type !== "token" || !inc.id || !inc.attributes?.address) continue;
    const addr = inc.attributes.address.trim().toLowerCase();
    if (!EVM_ADDR_RE.test(addr)) continue;
    tokenMap.set(inc.id, {
      address: addr,
      symbol: inc.attributes.symbol?.trim() || "TOKEN",
      name: inc.attributes.name?.trim() || inc.attributes.symbol?.trim() || "Token",
      decimals: typeof inc.attributes.decimals === "number" ? inc.attributes.decimals : 18,
      icon: cleanIconUrl(inc.attributes.image_url),
    });
  }

  const out: EnrichedBnbToken[] = [];
  const seen = new Set<string>();
  for (const pool of j.data) {
    const baseId = pool.relationships?.base_token?.data?.id;
    if (!baseId) continue;
    const tok = tokenMap.get(baseId);
    if (!tok || seen.has(tok.address)) continue;
    if (EXCLUDED_SYMBOLS.has(tok.symbol.toUpperCase())) continue;

    const priceUsd = num(pool.attributes?.base_token_price_usd);
    const liquidityUsd = num(pool.attributes?.reserve_in_usd);
    if (priceUsd <= 0 || liquidityUsd < 2_000) continue;

    const dexId = (pool.relationships?.dex?.data?.id ?? "").toLowerCase();
    let venue = "PancakeSwap";
    if (dexId.includes("four")) venue = "Four.meme";
    else if (VERIFIED_FLAP_ADDR_SET.has(tok.address)) venue = "Flap";

    seen.add(tok.address);
    out.push({
      chain: "bnb",
      address: tok.address,
      symbol: tok.symbol,
      name: tok.name,
      decimals: tok.decimals,
      priceUsd,
      liquidityUsd,
      vol24hUsd: num(pool.attributes?.volume_usd?.h24),
      mcapUsd: num(pool.attributes?.market_cap_usd ?? pool.attributes?.fdv_usd),
      change5mPct: num(pool.attributes?.price_change_percentage?.m5),
      change24hPct: num(pool.attributes?.price_change_percentage?.h24),
      icon: tok.icon,
      venue,
      verifiedPool: venue === "Four.meme" || venue === "Flap",
      executable: true,
    });
  }
  return out;
}

async function fetchSeedBatch(env?: GeckoEnv): Promise<{ flap: EnrichedBnbToken[]; pcs: EnrichedBnbToken[]; fourmeme: EnrichedBnbToken[] }> {
  const BLIQ_ADDR = "0xb64228ebe88e610e7ae284c04ee0803e53dcffff";
  const allSeeds = [BLIQ_ADDR, ...VERIFIED_FLAP_ADDRS, ...VERIFIED_PCS_MEME_ADDRS];
  const [ds, dsFmSearch] = await Promise.all([
    safeFetchJson<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
      `${DEXSCREENER_BSC_TOKENS_URL}/${allSeeds.join(",")}`,
      5_500,
    ),
    safeFetchJson<{ pairs?: DexScreenerPair[] }>(
      "https://api.dexscreener.com/latest/dex/search?q=fourmeme",
      4_500,
    ),
  ]);
  const pairs: DexScreenerPair[] = [];
  if (ds) {
    if (Array.isArray(ds)) pairs.push(...ds);
    else if (Array.isArray(ds.pairs)) pairs.push(...ds.pairs);
  }
  const fmSearchPairs = Array.isArray(dsFmSearch?.pairs) ? dsFmSearch.pairs : [];

  const best = new Map<string, DexScreenerPair>();
  for (const p of [...pairs, ...fmSearchPairs]) {
    if (p.chainId !== "bsc") continue;
    const dex = (p.dexId ?? "").toLowerCase();
    const addr = p.baseToken?.address?.trim().toLowerCase();
    if (!addr || !EVM_ADDR_RE.test(addr)) continue;
    const isFourMemeDex = dex === "fourmeme";
    if (!isFourMemeDex && dex !== "pancakeswap") continue;
    const liq = num(p.liquidity?.usd);
    const isFlap = VERIFIED_FLAP_ADDR_SET.has(addr);
    if (!isFourMemeDex && liq < (isFlap ? 3_000 : 15_000)) continue;
    const prev = best.get(addr);
    if (!prev || liq > num(prev.liquidity?.usd) || (Boolean(p.info?.imageUrl) && !prev.info?.imageUrl)) {
      best.set(addr, p);
    }
  }

  const flap: EnrichedBnbToken[] = [];
  const pcs: EnrichedBnbToken[] = [];
  const fourmeme: EnrichedBnbToken[] = [];
  for (const [addr, p] of best) {
    const sym = p.baseToken?.symbol?.trim() || "TOKEN";
    if (EXCLUDED_SYMBOLS.has(sym.toUpperCase())) continue;
    const priceUsd = num(p.priceUsd);
    if (priceUsd <= 0) continue;
    const isFourMemeDex = (p.dexId ?? "").toLowerCase() === "fourmeme";
    const isFlap = !isFourMemeDex && VERIFIED_FLAP_ADDR_SET.has(addr);
    const icon = cleanIconUrl(p.info?.imageUrl);
    if (!icon) continue;
    const entry: EnrichedBnbToken = {
      chain: "bnb",
      address: addr,
      symbol: sym,
      name: p.baseToken?.name?.trim() || sym,
      decimals: 18,
      priceUsd,
      liquidityUsd: num(p.liquidity?.usd),
      vol24hUsd: num(p.volume?.h24),
      mcapUsd: num(p.marketCap ?? p.fdv),
      change5mPct: num(p.priceChange?.m5),
      change24hPct: num(p.priceChange?.h24),
      icon,
      venue: isFourMemeDex ? "Four.meme" : isFlap ? "Flap" : "PancakeSwap",
      verifiedPool: isFlap || isFourMemeDex,
      executable: true,
    };
    if (isFourMemeDex) fourmeme.push(entry);
    else if (isFlap) flap.push(entry);
    else pcs.push(entry);
  }

  // CoinGecko Pro fallback if DexScreener throttled the seed batch from Cloudflare Edge
  if (flap.length === 0 || pcs.length === 0) {
    const cg = await fetchGeckoJson<{
      data?: Array<{
        attributes?: {
          address?: string;
          symbol?: string;
          name?: string;
          decimals?: number;
          price_usd?: string;
          total_reserve_in_usd?: string;
          volume_usd?: { h24?: string };
          fdv_usd?: string;
          market_cap_usd?: string | null;
          image_url?: string | null;
        };
      }>;
    }>(`/networks/bsc/tokens/multi/${allSeeds.join(",")}`, env, 4_500);
    for (const item of cg?.data ?? []) {
      const a = item.attributes;
      const addr = a?.address?.trim().toLowerCase();
      if (!addr || !EVM_ADDR_RE.test(addr) || best.has(addr)) continue;
      const icon = cleanIconUrl(a?.image_url);
      const priceUsd = num(a?.price_usd);
      if (!icon || priceUsd <= 0) continue;
      const isFlap = VERIFIED_FLAP_ADDR_SET.has(addr);
      const isFm = addr === BLIQ_ADDR;
      const entry: EnrichedBnbToken = {
        chain: "bnb",
        address: addr,
        symbol: a?.symbol?.trim() || "TOKEN",
        name: a?.name?.trim() || a?.symbol?.trim() || "Token",
        decimals: typeof a?.decimals === "number" ? a.decimals : 18,
        priceUsd,
        liquidityUsd: num(a?.total_reserve_in_usd),
        vol24hUsd: num(a?.volume_usd?.h24),
        mcapUsd: num(a?.market_cap_usd ?? a?.fdv_usd),
        icon,
        venue: isFm ? "Four.meme" : isFlap ? "Flap" : "PancakeSwap",
        verifiedPool: isFlap || isFm,
        executable: true,
      };
      if (isFm) fourmeme.push(entry);
      else if (isFlap) flap.push(entry);
      else pcs.push(entry);
    }
  }

  fourmeme.sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
  flap.sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
  pcs.sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
  return { flap, pcs, fourmeme };
}

async function fetchFourMemeIcon(address: string): Promise<string | undefined> {
  try {
    const r = await fetch(`${FOURMEME_TOKEN_URL}${encodeURIComponent(address)}`, {
      headers: {
        accept: "application/json",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      },
      signal: AbortSignal.timeout(4_000),
    });
    if (!r.ok) return undefined;
    const j = (await r.json()) as { data?: { image?: string } };
    return cleanIconUrl(j?.data?.image);
  } catch {
    return undefined;
  }
}

async function enrichAllMissingIcons(
  tokens: EnrichedBnbToken[],
  env?: GeckoEnv,
): Promise<EnrichedBnbToken[]> {
  const missing = tokens.filter((t) => !t.icon);
  if (missing.length === 0) return tokens;

  const iconByAddr = new Map<string, string>();
  const addrs = missing.map((t) => t.address);

  // 1. Batch DexScreener + CoinGecko Pro /tokens/multi lookups (30 addrs/batch)
  const chunks: string[][] = [];
  for (let i = 0; i < addrs.length; i += 28) chunks.push(addrs.slice(i, i + 28));

  const [dsResps, cgResps] = await Promise.all([
    Promise.all(
      chunks.map((c) =>
        safeFetchJson<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
          `${DEXSCREENER_BSC_TOKENS_URL}/${c.join(",")}`,
          4_000,
        ),
      ),
    ),
    Promise.all(
      chunks.map((c) =>
        fetchGeckoJson<{ data?: Array<{ attributes?: { address?: string; image_url?: string | null } }> }>(
          `/networks/bsc/tokens/multi/${c.join(",")}`,
          env,
          4_000,
        ),
      ),
    ),
  ]);

  for (const ds of dsResps) {
    const pairs = Array.isArray(ds) ? ds : (ds?.pairs ?? []);
    for (const p of pairs) {
      if (p.chainId !== "bsc") continue;
      const addr = p.baseToken?.address?.trim().toLowerCase();
      const img = cleanIconUrl(p.info?.imageUrl);
      if (addr && img && !iconByAddr.has(addr)) iconByAddr.set(addr, img);
    }
  }
  for (const cg of cgResps) {
    for (const item of cg?.data ?? []) {
      const addr = item.attributes?.address?.trim().toLowerCase();
      const img = cleanIconUrl(item.attributes?.image_url);
      if (addr && img && !iconByAddr.has(addr)) iconByAddr.set(addr, img);
    }
  }

  // 2. Four.meme API lookup for any remaining Four.meme / 4444 / ffff tokens
  const stillMissingFm = missing
    .filter(
      (t) =>
        !iconByAddr.has(t.address) &&
        (t.venue === "Four.meme" || t.address.endsWith("4444") || t.address.endsWith("ffff")),
    )
    .slice(0, 16);

  if (stillMissingFm.length > 0) {
    const fmResults = await Promise.all(
      stillMissingFm.map(async (t) => ({ addr: t.address, icon: await fetchFourMemeIcon(t.address) })),
    );
    for (const r of fmResults) {
      if (r.icon) iconByAddr.set(r.addr, r.icon);
    }
  }

  if (iconByAddr.size === 0) return tokens;
  return tokens.map((t) => (t.icon ? t : { ...t, icon: iconByAddr.get(t.address) }));
}

export async function buildEnrichedBnbCatalog(env?: GeckoEnv): Promise<EnrichedBnbToken[]> {
  const [solverTokens, seedBatch, trend1, trend2, vol1, vol2, vol3, vol4, vol5, fm1] = await Promise.all([
    fetchSolverBnbTokens(),
    fetchSeedBatch(env),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/trending_pools?include=base_token&page=1", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/trending_pools?include=base_token&page=2", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=1", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=2", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=3", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=4", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=5", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/dexes/four-meme/pools?include=base_token&page=1", env, 4_500),
  ]);

  const byAddr = new Map<string, EnrichedBnbToken>();
  const seenDiscoveredSym = new Set<string>();

  for (const t of solverTokens) {
    byAddr.set(t.address, {
      ...t,
      icon: t.icon ?? VERIFIED_FOURMEME_ICON_FALLBACKS[t.address],
      venue: VERIFIED_FLAP_ADDR_SET.has(t.address) && t.venue !== "Four.meme" ? "Flap" : t.venue,
    });
  }

  const geckoExtra = [
    ...parseGeckoPools(trend1),
    ...parseGeckoPools(trend2),
    ...parseGeckoPools(vol1),
    ...parseGeckoPools(vol2),
    ...parseGeckoPools(vol3),
    ...parseGeckoPools(vol4),
    ...parseGeckoPools(vol5),
    ...parseGeckoPools(fm1),
  ];

  // Collect candidate extras (preferring verified Four.meme + Flap + PCS seeds first)
  for (const extra of [...seedBatch.fourmeme, ...seedBatch.flap, ...seedBatch.pcs, ...geckoExtra]) {
    if (byAddr.has(extra.address)) {
      if (extra.icon && !byAddr.get(extra.address)?.icon) {
        byAddr.set(extra.address, { ...byAddr.get(extra.address)!, icon: extra.icon });
      }
      continue;
    }
    const symKey = extra.symbol.trim().toUpperCase();
    if (seenDiscoveredSym.has(symKey)) continue;
    seenDiscoveredSym.add(symKey);
    const fallbackIcon = VERIFIED_FOURMEME_ICON_FALLBACKS[extra.address];
    byAddr.set(extra.address, extra.icon ? extra : { ...extra, icon: fallbackIcon });
    if (byAddr.size >= 140) break;
  }

  const enrichedAll = await enrichAllMissingIcons(Array.from(byAddr.values()), env);

  const clean = enrichedAll
    .map((t) => (t.icon ? t : { ...t, icon: VERIFIED_FOURMEME_ICON_FALLBACKS[t.address] }))
    .filter((t) => Boolean(t.icon))
    .slice(0, MAX_CATALOG_TOKENS);

  const hasFlap = clean.some((t) => t.venue === "Flap");
  const hasFourMeme = clean.some((t) => t.venue === "Four.meme" || /(?:4444|ffff)$/i.test(t.address));
  if (clean.length >= 50 && hasFlap && hasFourMeme) {
    lastGoodCatalog = clean;
    lastGoodCatalogAtMs = Date.now();
    return clean;
  }

  if (lastGoodCatalog.length >= 50 && Date.now() - lastGoodCatalogAtMs < 15 * 60_000) {
    return lastGoodCatalog;
  }
  return clean;
}

export async function onRequest(context: { readonly request: Request; readonly env?: GeckoEnv }): Promise<Response> {
  if (context.request.method.toUpperCase() !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  }

  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request("https://bnb.unrealized.trade/api/bnb-catalog?v=9", { method: "GET" });
  if (cacheStorage) {
    try {
      const hit = await cacheStorage.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore edge cache lookup errors
    }
  }

  const tokens = await buildEnrichedBnbCatalog(context.env);
  const hasFlap = tokens.some((t) => t.venue === "Flap");
  const hasFourMeme = tokens.some((t) => t.venue === "Four.meme" || /(?:4444|ffff)$/i.test(t.address));
  const isHealthy = tokens.length >= 50 && hasFlap && hasFourMeme;
  const cacheHeader = isHealthy
    ? "public, max-age=120, s-maxage=300, stale-while-revalidate=600"
    : "no-store";

  const res = new Response(JSON.stringify({ tokens }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheHeader,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
  if (cacheStorage && isHealthy) {
    try {
      await cacheStorage.put(cacheKey, res.clone());
    } catch {
      // Ignore edge cache put errors
    }
  }
  return res;
}
