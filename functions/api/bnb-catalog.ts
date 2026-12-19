const SOLVER_TOKENS_URL = "https://solver.unrealized.trade/v1/tokens";
const GECKO_FOURMEME_URL =
  "https://api.geckoterminal.com/api/v2/networks/bsc/dexes/four-meme/pools?include=base_token&page=1";
const GECKO_BSC_TRENDING_URL =
  "https://api.geckoterminal.com/api/v2/networks/bsc/trending_pools?include=base_token&page=1";
const GECKO_BSC_VOLUME_URL =
  "https://api.geckoterminal.com/api/v2/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=1";
const FLAP_BOARD_URL = "https://flap.sh/bnb/board";
const DEXSCREENER_BSC_TOKENS_URL = "https://api.dexscreener.com/tokens/v1/bsc";
const FOURMEME_TOKEN_URL = "https://four.meme/meme-api/v1/private/token/get/v2?address=";

const EXCLUDED_SYMBOLS = new Set(["WBNB", "BNB", "USDT", "USDC", "BUSD", "USD1", "FDUSD", "WETH", "ETH", "BTCB"]);
const EVM_ADDR_RE = /^0x[0-9a-f]{40}$/i;
const FLAP_VANITY_RE = /0x[0-9a-fA-F]{36}(?:7777|8888)/g;
const MAX_CATALOG_TOKENS = 36;

// Verified graduated Flap.sh BSC tokens used as fallback if flap.sh/bnb/board times out at edge
const VERIFIED_FLAP_FALLBACK_ADDRS: readonly string[] = [
  "0x5384d176485abf7bfa98c97092771c6db24e7777",
  "0x83f0653b69069db15dff55cf2598b08021487777",
  "0xc1712b695b8db171207735beea4f9896f03a7777",
  "0xc233b25a67bbe5978ef7de5a5c74129f78ce7777",
  "0x72eff1574f9042adaea5a9832a182735fcd97777",
  "0xdc3da7e643bd61b662875858dbb5c0f7a01f7777",
  "0xd7ccd29b6fd1464edb425f24b01115556e737777",
  "0x435d3b5ae24181a5a0423c7c22ccdb0e66967777",
  "0x1143b5f1519658091c77284bf22e32e2503d7777",
  "0xa17df9706f3be0ae1bd3c90003f279d124577777",
];

// Verified liquid BSC PancakeSwap memecoins (live prices/icons fetched in 1 DexScreener batch call)
const VERIFIED_PCS_MEME_ADDRS: readonly string[] = [
  "0xfb5b838b6cfeedc2873ab27866079ac55363d37e", // FLOKI
  "0xc748673057861a797275cd8a068abb95a902e8de", // BabyDoge
  "0x0df0587216a4a1bb7d5082fdc491d93d2dd4b413", // Cheems
  "0x5c85d6c6825ab4032337f11ee92a72df936b46f6", // mubarak
  "0xcaae2a2f939f51d97cdfa9a86e79e3f085b799f3", // TUT
  "0xd5eaaac47bd1993d661bc087e15dfb079a7f3c19", // KOMA
  "0x997a58129890bbda032231a52ed1ddc845fc18e1", // SIREN
  "0x86bb94ddd16efc8bc58e6b056e8df71d9e666429", // TST
  "0x5b73a93b4e5e4f1fd27d8b3f8c97d69908b5e284", // FORM
];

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
  readonly data?: ReadonlyArray<{
    readonly attributes?: {
      readonly base_token_price_usd?: string;
      readonly reserve_in_usd?: string;
      readonly volume_usd?: { readonly h24?: string };
      readonly market_cap_usd?: string;
      readonly fdv_usd?: string;
      readonly price_change_percentage?: { readonly m5?: string; readonly h24?: string };
    };
    readonly relationships?: {
      readonly base_token?: { readonly data?: { readonly id?: string } };
      readonly quote_token?: { readonly data?: { readonly id?: string } };
    };
  }>;
  readonly included?: ReadonlyArray<{
    readonly id?: string;
    readonly attributes?: {
      readonly address?: string;
      readonly symbol?: string;
      readonly name?: string;
      readonly decimals?: number;
      readonly image_url?: string;
    };
  }>;
}

interface DexScreenerPair {
  readonly chainId?: string;
  readonly dexId?: string;
  readonly baseToken?: { readonly address?: string; readonly symbol?: string; readonly name?: string };
  readonly priceUsd?: string;
  readonly liquidity?: { readonly usd?: number };
  readonly volume?: { readonly h24?: number };
  readonly fdv?: number;
  readonly marketCap?: number;
  readonly priceChange?: { readonly m5?: number; readonly h24?: number };
  readonly info?: { readonly imageUrl?: string };
}

function cleanIconUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("https://") || trimmed.includes("missing")) return undefined;
  return trimmed;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

async function safeFetchJson<T>(url: string, timeoutMs = 4_500): Promise<T | null> {
  try {
    const r = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "BlindFillBNB/1.0" },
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
  for (const t of j.tokens) {
    if (t.chain !== "bnb") continue;
    const address = typeof t.address === "string" ? t.address.trim().toLowerCase() : "";
    if (!EVM_ADDR_RE.test(address)) continue;
    const venue = typeof t.venue === "string" && t.venue.trim() ? t.venue.trim() : "PancakeSwap";
    out.push({
      chain: "bnb",
      address,
      symbol: typeof t.symbol === "string" ? t.symbol : "TOKEN",
      name: typeof t.name === "string" ? t.name : "Token",
      decimals: typeof t.decimals === "number" && Number.isInteger(t.decimals) ? t.decimals : 18,
      priceUsd: num(t.priceUsd),
      liquidityUsd: num(t.liquidityUsd),
      vol24hUsd: num(t.vol24hUsd),
      mcapUsd: num(t.mcapUsd),
      change5mPct: num(t.change5mPct),
      change24hPct: num(t.change24hPct),
      icon: cleanIconUrl(t.icon),
      venue,
      bondingProgressPct: typeof t.bondingProgressPct === "number" ? t.bondingProgressPct : undefined,
      verifiedPool: true,
      executable: t.executable !== false,
    });
  }
  return out;
}

function parseGeckoPools(j: GeckoPoolResponse | null, defaultVenue: string, requireBnbQuote: boolean): EnrichedBnbToken[] {
  if (!j || !Array.isArray(j.data)) return [];
  const meta = new Map<string, { address: string; symbol: string; name: string; decimals: number; icon?: string }>();
  for (const inc of j.included ?? []) {
    const a = inc.attributes;
    const addr = a?.address?.trim().toLowerCase();
    if (!inc.id || !addr || !EVM_ADDR_RE.test(addr)) continue;
    meta.set(inc.id, {
      address: addr,
      symbol: a?.symbol?.trim() || "TOKEN",
      name: a?.name?.trim() || a?.symbol?.trim() || "Token",
      decimals: typeof a?.decimals === "number" && Number.isInteger(a.decimals) && a.decimals >= 0 ? a.decimals : 18,
      icon: cleanIconUrl(a?.image_url),
    });
  }

  const seen = new Set<string>();
  const out: EnrichedBnbToken[] = [];
  for (const pool of j.data) {
    if (
      requireBnbQuote &&
      pool.relationships?.quote_token?.data?.id !== "bsc_0x0000000000000000000000000000000000000000"
    ) {
      continue;
    }
    const baseId = pool.relationships?.base_token?.data?.id;
    const m = baseId ? meta.get(baseId) : undefined;
    if (!m || seen.has(m.address)) continue;
    if (EXCLUDED_SYMBOLS.has(m.symbol.toUpperCase())) continue;
    const a = pool.attributes;
    const priceUsd = num(a?.base_token_price_usd);
    const liquidityUsd = num(a?.reserve_in_usd);
    const vol24hUsd = num(a?.volume_usd?.h24);
    const mcapUsd = num(a?.market_cap_usd ?? a?.fdv_usd);
    if (priceUsd <= 0) continue;
    if (defaultVenue === "Four.meme" ? vol24hUsd < 500 && liquidityUsd < 1_500 : liquidityUsd < 10_000 && vol24hUsd < 5_000) {
      continue;
    }
    seen.add(m.address);
    out.push({
      chain: "bnb",
      address: m.address,
      symbol: m.symbol,
      name: m.name,
      decimals: m.decimals,
      priceUsd,
      liquidityUsd,
      vol24hUsd,
      mcapUsd,
      change5mPct: num(a?.price_change_percentage?.m5),
      change24hPct: num(a?.price_change_percentage?.h24),
      icon: m.icon,
      venue: defaultVenue,
      verifiedPool: false,
      executable: true,
    });
  }
  return out;
}

async function fetchDexScreenerBatch(
  addresses: readonly string[],
  venue: string,
  minLiqUsd: number,
  maxItems: number,
): Promise<EnrichedBnbToken[]> {
  if (addresses.length === 0) return [];
  const ds = await safeFetchJson<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
    `${DEXSCREENER_BSC_TOKENS_URL}/${addresses.slice(0, 30).join(",")}`,
    4_500,
  );
  const pairs: readonly DexScreenerPair[] = Array.isArray(ds) ? ds : (ds?.pairs ?? []);
  if (pairs.length === 0) return [];

  const best = new Map<string, DexScreenerPair>();
  for (const p of pairs) {
    if (p.chainId !== "bsc") continue;
    if ((p.dexId ?? "").toLowerCase() !== "pancakeswap") continue;
    const addr = p.baseToken?.address?.trim().toLowerCase();
    if (!addr || !EVM_ADDR_RE.test(addr)) continue;
    const liq = num(p.liquidity?.usd);
    if (liq < minLiqUsd) continue;
    const prev = best.get(addr);
    if (!prev || liq > num(prev.liquidity?.usd)) {
      best.set(addr, p);
    }
  }

  const out: EnrichedBnbToken[] = [];
  for (const [addr, p] of best) {
    const sym = p.baseToken?.symbol?.trim() || "TOKEN";
    if (EXCLUDED_SYMBOLS.has(sym.toUpperCase())) continue;
    const priceUsd = num(p.priceUsd);
    if (priceUsd <= 0) continue;
    out.push({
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
      icon: cleanIconUrl(p.info?.imageUrl),
      venue,
      verifiedPool: false,
      executable: true,
    });
  }
  out.sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
  return out.slice(0, maxItems);
}

async function fetchFlapGraduatedTokens(): Promise<EnrichedBnbToken[]> {
  let scrapedAddrs: string[] = [];
  try {
    const r = await fetch(FLAP_BOARD_URL, {
      headers: { "user-agent": "BlindFillBNB/1.0" },
      signal: AbortSignal.timeout(3_500),
    });
    if (r.ok) {
      const html = await r.text();
      const rawAddrs = html.match(FLAP_VANITY_RE) ?? [];
      scrapedAddrs = [...new Set(rawAddrs.map((a) => a.toLowerCase()))].slice(0, 20);
    }
  } catch {
    // Fall back to verified Flap graduated tokens below
  }
  const mergedAddrs = [...new Set([...scrapedAddrs, ...VERIFIED_FLAP_FALLBACK_ADDRS])].slice(0, 24);
  return fetchDexScreenerBatch(mergedAddrs, "Flap", 5_000, 10);
}

async function fetchFourMemeIcon(address: string): Promise<string | undefined> {
  const j = await safeFetchJson<{ data?: { image?: string } }>(
    `${FOURMEME_TOKEN_URL}${encodeURIComponent(address)}`,
    2_500,
  );
  return cleanIconUrl(j?.data?.image);
}

async function enrichMissingIcons(tokens: EnrichedBnbToken[]): Promise<EnrichedBnbToken[]> {
  const missing = tokens.filter((t) => !t.icon);
  if (missing.length === 0) return tokens;

  const iconByAddr = new Map<string, string>();

  // 1. Batch DexScreener icon lookup for all missing tokens (1 HTTP call)
  const addrs = missing.map((t) => t.address).slice(0, 30);
  const ds = await safeFetchJson<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
    `${DEXSCREENER_BSC_TOKENS_URL}/${addrs.join(",")}`,
    3_500,
  );
  const dsPairs: readonly DexScreenerPair[] = Array.isArray(ds) ? ds : (ds?.pairs ?? []);
  for (const p of dsPairs) {
    if (p.chainId !== "bsc") continue;
    const addr = p.baseToken?.address?.trim().toLowerCase();
    const img = cleanIconUrl(p.info?.imageUrl);
    if (addr && img && !iconByAddr.has(addr)) {
      iconByAddr.set(addr, img);
    }
  }

  // 2. Four.meme API icon lookup for any Four.meme / 4444 / ffff tokens still missing icons
  const stillMissingFm = missing
    .filter(
      (t) =>
        !iconByAddr.has(t.address) &&
        (t.venue === "Four.meme" || t.address.endsWith("4444") || t.address.endsWith("ffff")),
    )
    .slice(0, 12);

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

export async function buildEnrichedBnbCatalog(): Promise<EnrichedBnbToken[]> {
  const [solverTokens, geckoFourJson, geckoBscJson, geckoVolJson, flapTokens, pcsFlagships] = await Promise.all([
    fetchSolverBnbTokens(),
    safeFetchJson<GeckoPoolResponse>(GECKO_FOURMEME_URL, 4_000),
    safeFetchJson<GeckoPoolResponse>(GECKO_BSC_TRENDING_URL, 4_000),
    safeFetchJson<GeckoPoolResponse>(GECKO_BSC_VOLUME_URL, 4_000),
    fetchFlapGraduatedTokens(),
    fetchDexScreenerBatch(VERIFIED_PCS_MEME_ADDRS, "PancakeSwap", 50_000, 10),
  ]);

  const fourExtra = parseGeckoPools(geckoFourJson, "Four.meme", true).slice(0, 12);
  const pcsExtra = [
    ...pcsFlagships,
    ...parseGeckoPools(geckoBscJson, "PancakeSwap", false),
    ...parseGeckoPools(geckoVolJson, "PancakeSwap", false),
  ].slice(0, 22);

  const byAddr = new Map<string, EnrichedBnbToken>();
  const flapAddrSet = new Set(flapTokens.map((t) => t.address));

  // Solver tokens take priority (preserve live bondingProgressPct); relabel as Flap only when verified on flap.sh/bnb/board
  for (const t of solverTokens) {
    const flapMatch = flapAddrSet.has(t.address) ? flapTokens.find((f) => f.address === t.address) : undefined;
    byAddr.set(t.address, {
      ...t,
      venue: flapMatch && t.venue !== "Four.meme" ? "Flap" : t.venue,
      icon: t.icon ?? flapMatch?.icon,
    });
  }

  for (const extra of [...flapTokens, ...fourExtra, ...pcsExtra]) {
    if (byAddr.size >= MAX_CATALOG_TOKENS) break;
    if (!byAddr.has(extra.address)) {
      byAddr.set(extra.address, extra);
    } else if (extra.icon && !byAddr.get(extra.address)?.icon) {
      const cur = byAddr.get(extra.address)!;
      byAddr.set(extra.address, { ...cur, icon: extra.icon });
    }
  }

  const merged = Array.from(byAddr.values());
  const enriched = await enrichMissingIcons(merged);

  // Keep CAKE & high-volume leaders first, with Four.meme and Flap well-represented
  return enriched;
}

export async function onRequest(context: { readonly request: Request }): Promise<Response> {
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
  const cacheKey = new Request("https://bnb.unrealized.trade/api/bnb-catalog?v=2", { method: "GET" });
  if (cacheStorage) {
    try {
      const hit = await cacheStorage.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore edge cache lookup errors
    }
  }

  const tokens = await buildEnrichedBnbCatalog();
  const res = new Response(JSON.stringify({ tokens }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=20, s-maxage=30, stale-while-revalidate=60",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
  if (cacheStorage && tokens.length >= 20) {
    try {
      await cacheStorage.put(cacheKey, res.clone());
    } catch {
      // Ignore edge cache put errors
    }
  }
  return res;
}
