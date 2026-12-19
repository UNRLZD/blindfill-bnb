import type { CatalogToken } from "../api.js";
import { VERIFIED_FLAP_ADDR_SET } from "./bnbCatalogSeeds.js";

export type OriginLaunchpad = "fourmeme" | "flap" | null;
export type BnbVenueFilter = NonNullable<OriginLaunchpad> | "all" | "pancakeswap";
type Market = Pick<CatalogToken, "address" | "venue" | "bondingProgressPct">;

const brands = {
  fourmeme: { badgeLabel: "Four.meme", badgeIcon: "/logos/fourmeme.png", strokeColor: "#22c55e" },
  flap: { badgeLabel: "Flap", badgeIcon: "/logos/flap.png", strokeColor: "#a855f7" },
  pancakeswap: { badgeLabel: "PancakeSwap", badgeIcon: "/logos/pancakeswap.png", strokeColor: "#2a2f36" },
} as const;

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
  const pct = token.bondingProgressPct;
  const isBonding = typeof pct === "number" && Number.isFinite(pct) && pct < 100;
  const execution = isBonding && originLaunchpad === "fourmeme" ? brands.fourmeme : brands.pancakeswap;
  return {
    originLaunchpad,
    isBonding,
    isGraduated: originLaunchpad !== null && !isBonding,
    curvePct: isBonding ? Math.max(0, pct) : null,
    executionVenue: execution.badgeLabel,
    executionIcon: execution.badgeIcon,
    ...brands[originLaunchpad ?? "pancakeswap"],
  };
}

export function matchesBnbVenue(token: Market, filter: BnbVenueFilter): boolean {
  return filter === "all" || (originOf(token) ?? "pancakeswap") === filter;
}

export function matchesTokenQuery(token: CatalogToken, query: string): boolean {
  if (!query) return true;
  const { badgeLabel, executionVenue } = resolveLaunchpad(token);
  return [token.symbol, token.name, token.address, token.chain, badgeLabel, executionVenue]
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
