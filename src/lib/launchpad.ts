import type { CatalogToken } from "../api.js";
import { VERIFIED_FLAP_ADDR_SET } from "./bnbCatalogSeeds.js";

export type OriginLaunchpad = "fourmeme" | "flap" | null;
export type BnbVenueFilter = NonNullable<OriginLaunchpad> | "all" | "pancakeswap";
type Market = Pick<CatalogToken, "address" | "venue" | "bondingProgressPct">;

const LAUNCHPADS = {
  fourmeme: { label: "Four.meme", icon: "/logos/fourmeme.png", strokeColor: "#22c55e" },
  flap: { label: "Flap", icon: "/logos/flap.png", strokeColor: "#a855f7" },
} as const;

const PANCAKESWAP = { label: "PancakeSwap", icon: "/logos/pancakeswap.png" } as const;

function originOf(token: Market): OriginLaunchpad {
  const address = token.address.toLowerCase();
  const venue = token.venue?.toLowerCase() ?? "";
  // Explicit Flap identity takes precedence over the generic progress field.
  if (venue.includes("flap") || VERIFIED_FLAP_ADDR_SET.has(address)) return "flap";
  if (venue.includes("four") || /(?:4444|ffff)$/.test(address)) return "fourmeme";
  if (/(?:7777|8888)$/.test(address)) return "flap";
  return token.bondingProgressPct !== undefined ? "fourmeme" : null;
}

export function resolveLaunchpad(token: Market) {
  const originLaunchpad = originOf(token);
  const origin = originLaunchpad ? LAUNCHPADS[originLaunchpad] : null;
  const pct = token.bondingProgressPct;
  const isBonding = typeof pct === "number" && Number.isFinite(pct) && pct < 100;
  const execution = isBonding && originLaunchpad === "fourmeme" ? LAUNCHPADS.fourmeme : PANCAKESWAP;
  return {
    originLaunchpad,
    isBonding,
    isGraduated: originLaunchpad !== null && !isBonding,
    curvePct: isBonding ? Math.max(0, pct) : null,
    // Origin launchpad metadata (null for native/DEX tokens — DEXs are never launchpads)
    launchpadLabel: origin?.label ?? null,
    launchpadIcon: origin?.icon ?? null,
    strokeColor: origin?.strokeColor ?? "#2a2f36",
    // Current execution venue (DEX or active bonding curve)
    executionVenue: execution.label,
    executionIcon: execution.icon,
    // Convenience aliases for venue filtering & search
    badgeLabel: origin?.label ?? execution.label,
    badgeIcon: origin?.icon ?? execution.icon,
  };
}

export function matchesBnbVenue(token: Market, filter: BnbVenueFilter): boolean {
  return filter === "all" || (originOf(token) ?? "pancakeswap") === filter;
}

export function matchesTokenQuery(token: CatalogToken, query: string): boolean {
  if (!query) return true;
  const { launchpadLabel, executionVenue } = resolveLaunchpad(token);
  return [token.symbol, token.name, token.address, token.chain, launchpadLabel ?? "", executionVenue]
    .some((field) => field.toLowerCase().includes(query));
}

// Stable partition preserves the user's ranking within each group.
export function prioritizeCurves<T extends Market>(tokens: T[], filter: BnbVenueFilter): T[] {
  if (filter !== "fourmeme") return tokens;
  const active: T[] = [];
  const graduated: T[] = [];
  for (const token of tokens) {
    (resolveLaunchpad(token).isBonding ? active : graduated).push(token);
  }
  return [...active, ...graduated];
}

// Expand past shared vanity suffixes (e.g. ffff) until contracts are distinct.
type TokenId = Pick<CatalogToken, "address" | "symbol">;

export function contractTail(token: TokenId, catalog: readonly TokenId[]): string | null {
  const address = token.address.toLowerCase();
  const peers = catalog.filter((t) => t.symbol === token.symbol && t.address.toLowerCase() !== address);
  if (!peers.length) return null;
  let length = 4;
  while (length < address.length && peers.some((t) => t.address.toLowerCase().endsWith(address.slice(-length)))) {
    length += 2;
  }
  return address.slice(-length);
}
