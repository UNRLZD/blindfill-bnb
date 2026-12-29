import {
  VERIFIED_FLAP_ADDRS,
  VERIFIED_FLAP_ADDR_SET,
  VERIFIED_FOURMEME_ICON_FALLBACKS,
  VERIFIED_PCS_MEME_ADDRS,
} from "../../src/lib/bnbCatalogSeeds";
import { fetchExternalJsonWithBackoff, fetchGeckoJson, type GeckoEnv } from "./_gecko";

const DEXSCREENER_BSC_TOKENS_URL = "https://api.dexscreener.com/tokens/v1/bsc";
const FOURMEME_TOKEN_URL = "https://four.meme/meme-api/v1/private/token/get/v2?address=";
const FOURMEME_HELPER_3 = "0xF251F83e40a78868FcfA3FA4599Dad6494E46034";
const SELECTOR_GET_TOKEN_INFO = "0x1f69565f";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const BSC_PUBLIC_RPCS = [
  "https://bsc-rpc.publicnode.com",
  "https://bsc-dataseed.binance.org",
] as const;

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

function optNonZeroNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? n : undefined;
}

function optNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function cleanIconUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return undefined;
  if (/missing\.png/i.test(trimmed)) return undefined;
  return trimmed;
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
    const dexId = (pool.relationships?.dex?.data?.id ?? "").toLowerCase();
    const isFourMemeDex = dexId.includes("four");
    if (priceUsd <= 0 || liquidityUsd < (isFourMemeDex ? 1_000 : 2_000)) continue;

    let venue = "PancakeSwap";
    if (isFourMemeDex) venue = "Four.meme";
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
      change5mPct: optNum(pool.attributes?.price_change_percentage?.m5),
      change24hPct: optNonZeroNum(pool.attributes?.price_change_percentage?.h24),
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
    fetchExternalJsonWithBackoff<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
      "dexscreener",
      `${DEXSCREENER_BSC_TOKENS_URL}/${allSeeds.join(",")}`,
      { timeoutMs: 5_500 },
    ),
    fetchExternalJsonWithBackoff<{ pairs?: DexScreenerPair[] }>(
      "dexscreener",
      "https://api.dexscreener.com/latest/dex/search?q=fourmeme",
      { timeoutMs: 4_500 },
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
      change5mPct: optNum(p.priceChange?.m5),
      change24hPct: optNonZeroNum(p.priceChange?.h24),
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
  const j = await fetchExternalJsonWithBackoff<{ data?: { image?: string } }>(
    "fourmeme",
    `${FOURMEME_TOKEN_URL}${encodeURIComponent(address)}`,
    {
      headers: {
        accept: "application/json",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      },
      timeoutMs: 4_000,
    },
  );
  return cleanIconUrl(j?.data?.image);
}

async function enrichTokensMetadata(
  tokens: EnrichedBnbToken[],
  env?: GeckoEnv,
): Promise<EnrichedBnbToken[]> {
  // Enrich BOTH missing icons AND missing/zero 24h changes (e.g. solver returning 0 for CAKE/ASTER/NENE)
  const needsEnrich = tokens.filter((t) => !t.icon || t.change24hPct === undefined || t.change24hPct === 0);
  if (needsEnrich.length === 0) return tokens;

  const iconByAddr = new Map<string, string>();
  const change24ByAddr = new Map<string, { value: number; liq: number }>();
  const change5mByAddr = new Map<string, { value: number; liq: number }>();
  const addrs = needsEnrich.map((t) => t.address);

  // 1. Batch DexScreener + CoinGecko Pro /tokens/multi lookups (28 addrs/batch)
  const chunks: string[][] = [];
  for (let i = 0; i < addrs.length; i += 28) chunks.push(addrs.slice(i, i + 28));

  const missingIconAddrs = new Set(tokens.filter((t) => !t.icon).map((t) => t.address));
  const [dsResps, cgResps] = await Promise.all([
    Promise.all(
      chunks.map((c) =>
        fetchExternalJsonWithBackoff<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(
          "dexscreener",
          `${DEXSCREENER_BSC_TOKENS_URL}/${c.join(",")}`,
          { timeoutMs: 4_000 },
        ),
      ),
    ),
    Promise.all(
      chunks
        .filter((c) => c.some((a) => missingIconAddrs.has(a)))
        .map((c) =>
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
      if (!addr) continue;
      const img = cleanIconUrl(p.info?.imageUrl);
      if (img && !iconByAddr.has(addr)) iconByAddr.set(addr, img);
      const liq = num(p.liquidity?.usd);
      const h24 = optNonZeroNum(p.priceChange?.h24);
      if (h24 !== undefined) {
        const prev = change24ByAddr.get(addr);
        if (!prev || liq > prev.liq) change24ByAddr.set(addr, { value: h24, liq });
      }
      const m5 = optNum(p.priceChange?.m5);
      if (m5 !== undefined) {
        const prev = change5mByAddr.get(addr);
        if (!prev || liq > prev.liq) change5mByAddr.set(addr, { value: m5, liq });
      }
    }
  }
  for (const cg of cgResps) {
    for (const item of cg?.data ?? []) {
      const addr = item.attributes?.address?.trim().toLowerCase();
      const img = cleanIconUrl(item.attributes?.image_url);
      if (addr && img && !iconByAddr.has(addr)) iconByAddr.set(addr, img);
    }
  }

  // 2. Four.meme API lookup for any remaining Four.meme / 4444 / ffff tokens missing icons
  const stillMissingFm = tokens
    .filter(
      (t) =>
        !t.icon &&
        !iconByAddr.has(t.address) &&
        (t.venue === "Four.meme" || t.address.endsWith("4444") || t.address.endsWith("ffff")),
    )
    .slice(0, 24);

  if (stillMissingFm.length > 0) {
    const fmResults = await Promise.all(
      stillMissingFm.map(async (t) => ({ addr: t.address, icon: await fetchFourMemeIcon(t.address) })),
    );
    for (const r of fmResults) {
      if (r.icon) iconByAddr.set(r.addr, r.icon);
    }
  }

  return tokens.map((t) => {
    const nextIcon = t.icon ?? iconByAddr.get(t.address);
    const enrichedH24 = t.change24hPct !== undefined && t.change24hPct !== 0
      ? t.change24hPct
      : change24ByAddr.get(t.address)?.value;
    const enrichedM5 = t.change5mPct !== undefined ? t.change5mPct : change5mByAddr.get(t.address)?.value;
    const { change24hPct: _oldH24, ...rest } = t;
    return {
      ...rest,
      icon: nextIcon,
      ...(enrichedM5 !== undefined ? { change5mPct: enrichedM5 } : {}),
      ...(enrichedH24 !== undefined ? { change24hPct: enrichedH24 } : {}),
    };
  });
}

async function fetchFourMemeCurveStates(
  tokens: readonly EnrichedBnbToken[],
): Promise<Map<string, { readonly isActiveCurve: boolean; readonly bondingProgressPct: number }>> {
  const candidates = tokens
    .filter(
      (t) =>
        t.bondingProgressPct === undefined &&
        (t.venue === "Four.meme" || t.address.endsWith("4444") || t.address.endsWith("ffff")),
    )
    .slice(0, 24);
  const out = new Map<string, { readonly isActiveCurve: boolean; readonly bondingProgressPct: number }>();
  if (candidates.length === 0) return out;

  const batch = candidates.map((t, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: "eth_call",
    params: [
      {
        to: FOURMEME_HELPER_3,
        data: `${SELECTOR_GET_TOKEN_INFO}${t.address.slice(2).toLowerCase().padStart(64, "0")}`,
      },
      "latest",
    ],
  }));

  for (const rpcUrl of BSC_PUBLIC_RPCS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_500);
    try {
      const r = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(batch),
        signal: controller.signal,
      });
      if (!r.ok) continue;
      const rows = (await r.json()) as unknown;
      if (!Array.isArray(rows)) continue;
      for (const item of rows) {
        const id = typeof item?.id === "number" ? item.id : 0;
        const tok = candidates[id - 1];
        const raw = typeof item?.result === "string" ? item.result : "";
        if (!tok || !raw.startsWith("0x")) continue;
        const clean = raw.slice(2);
        if (clean.length < 12 * 64) continue;
        const word = (idx: number): bigint => BigInt(`0x${clean.slice(idx * 64, (idx + 1) * 64)}`);
        const version = word(0);
        const managerHex = `0x${clean.slice(1 * 64 + 24, 2 * 64)}`.toLowerCase();
        if (version !== 2n || managerHex === ZERO_ADDRESS) continue;
        const funds = word(9);
        const maxFunds = word(10);
        const liquidityAdded = word(11) !== 0n;
        const bondingProgressPct = liquidityAdded
          ? 100
          : maxFunds > 0n
            ? Math.min(99.9, Number((funds * 10_000n) / maxFunds) / 100)
            : 0;
        out.set(tok.address, {
          isActiveCurve: !liquidityAdded,
          bondingProgressPct,
        });
      }
      return out;
    } catch {
      // Try next public BSC RPC
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}

export async function buildEnrichedBnbCatalog(env?: GeckoEnv): Promise<EnrichedBnbToken[]> {
  const [seedBatch, trend1, trend2, vol1, vol2, vol3, vol4, vol5, fm1, fm2, fm3, fm4] = await Promise.all([
    fetchSeedBatch(env),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/trending_pools?include=base_token&page=1", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/trending_pools?include=base_token&page=2", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=1", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=2", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=3", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=4", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/pools?include=base_token&sort=h24_volume_usd_desc&page=5", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/dexes/four-meme/pools?include=base_token&page=1", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/dexes/four-meme/pools?include=base_token&page=2", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/dexes/four-meme/pools?include=base_token&page=3", env, 4_500),
    fetchGeckoJson<GeckoPoolResponse>("/networks/bsc/dexes/four-meme/pools?include=base_token&page=4", env, 4_500),
  ]);

  const byAddr = new Map<string, EnrichedBnbToken>();
  const seenDiscoveredSym = new Set<string>();

  // Only promote Four.meme pools that carry a verified real logo (zero grey monogram placeholders)
  const fmPoolsWithLogos = [
    ...parseGeckoPools(fm1),
    ...parseGeckoPools(fm2),
    ...parseGeckoPools(fm3),
    ...parseGeckoPools(fm4),
  ].filter((t) => Boolean(t.icon) || Boolean(VERIFIED_FOURMEME_ICON_FALLBACKS[t.address]));
  const geckoExtra = [
    ...parseGeckoPools(trend1),
    ...parseGeckoPools(trend2),
    ...parseGeckoPools(vol1),
    ...parseGeckoPools(vol2),
    ...parseGeckoPools(vol3),
    ...parseGeckoPools(vol4),
    ...parseGeckoPools(vol5),
  ];

  // Lead All/Trending with flagship verified BNB markets (BLIQ + PancakeSwap + Flap), then logo'd Four.meme curves & broad pools
  for (const extra of [...seedBatch.fourmeme, ...seedBatch.pcs, ...seedBatch.flap, ...fmPoolsWithLogos, ...geckoExtra]) {
    if (byAddr.has(extra.address)) {
      const cur = byAddr.get(extra.address)!;
      const nextIcon = cur.icon ?? extra.icon;
      const nextH24 = cur.change24hPct !== undefined && cur.change24hPct !== 0
        ? cur.change24hPct
        : extra.change24hPct;
      const nextM5 = cur.change5mPct !== undefined ? cur.change5mPct : extra.change5mPct;
      if (nextIcon !== cur.icon || nextH24 !== cur.change24hPct || nextM5 !== cur.change5mPct) {
        const { change24hPct: _old, ...rest } = cur;
        byAddr.set(extra.address, {
          ...rest,
          icon: nextIcon,
          ...(nextM5 !== undefined ? { change5mPct: nextM5 } : {}),
          ...(nextH24 !== undefined ? { change24hPct: nextH24 } : {}),
        });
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

  const candidateList = Array.from(byAddr.values());
  const [enrichedAll, curveStates] = await Promise.all([
    enrichTokensMetadata(candidateList, env),
    fetchFourMemeCurveStates(candidateList),
  ]);

  const clean = enrichedAll
    .map((t) => {
      const withIcon = t.icon ? t : { ...t, icon: VERIFIED_FOURMEME_ICON_FALLBACKS[t.address] };
      const curve = curveStates.get(t.address);
      if (!curve) return withIcon;
      return {
        ...withIcon,
        ...(curve.isActiveCurve ? { venue: "Four.meme", verifiedPool: true } : {}),
        bondingProgressPct: curve.bondingProgressPct,
      };
    })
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
  const cacheKey = new Request("https://bnb.unrealized.trade/api/bnb-catalog?v=12", { method: "GET" });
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
