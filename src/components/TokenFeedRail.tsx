import { useEffect, useMemo, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { ChainId } from "@unrlzd/blindfill";
import { logoProxyUrl, type CatalogToken } from "../api.js";
import { lookupBep20Token } from "../lib/api.js";
import "../styles/poc.css";

export type BnbVenueFilter = "all" | "fourmeme" | "pancakeswap" | "flap";

export const CHAIN_META: Record<ChainId, { label: string; short: string; icon: string; dexName: string }> = {
  solana: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  base: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  robinhood: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  near: { label: "NEAR Intents", short: "NEAR", icon: "/chains/near.svg", dexName: "NEAR Intents" },
  bnb: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
};

const GENERIC_DEX_PLACEHOLDER_RE = /\b(?:SOL|BASE|HOOD|BNB|NEAR|Robinhood|Base|Solana)\s+DEX\b/i;
const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

export function isFourMemeToken(t: CatalogToken): boolean {
  return (
    t.venue.toLowerCase().includes("four") ||
    (typeof t.bondingProgressPct === "number" && Number.isFinite(t.bondingProgressPct) && t.bondingProgressPct < 100)
  );
}

export function isFlapToken(t: CatalogToken): boolean {
  return !isFourMemeToken(t) && t.venue.toLowerCase().includes("flap");
}

export function matchesBnbVenue(t: CatalogToken, filter: BnbVenueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "fourmeme") return isFourMemeToken(t);
  if (filter === "flap") return isFlapToken(t);
  return !isFourMemeToken(t) && !isFlapToken(t);
}

export function resolveVenueLogo(venue?: string): string {
  const v = (venue ?? "").toLowerCase();
  if (v.includes("four")) return "/logos/fourmeme.png";
  if (v.includes("flap")) return "/logos/flap.png";
  return "/logos/pancakeswap.png";
}

export function resolveTokenSymbolGlyph(symbol: string): { readonly glyph: string; readonly isEmoji: boolean } {
  const chars = Array.from((symbol || "?").trim());
  const first = chars[0] ?? "?";
  const isEmoji = /\p{Extended_Pictographic}/u.test(first);
  if (isEmoji) {
    // Include trailing variation selector (FE0F) if present, e.g. 🛡️
    const second = chars[1];
    const glyph = second === "\uFE0F" ? `${first}${second}` : first;
    return { glyph, isEmoji: true };
  }
  return { glyph: chars.slice(0, 2).join("").toUpperCase(), isEmoji: false };
}

export function resolveSafeTokenIconSrc(icon: string | undefined): string | null {
  if (!icon) return null;
  const trimmed = icon.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return logoProxyUrl(trimmed);
  return null;
}

export function resolveExactDexName(chain: ChainId, venue?: string): string {
  const trimmed = venue?.trim() ?? "";
  if (trimmed && !GENERIC_DEX_PLACEHOLDER_RE.test(trimmed) && trimmed.toUpperCase() !== "DEX") {
    return trimmed;
  }
  return CHAIN_META[chain].dexName;
}

export function resolveStepperDexLabel(chain: ChainId, venue?: string): string {
  const exact = resolveExactDexName(chain, venue);
  if (exact.includes("·")) {
    const tail = exact.split("·").pop()?.trim();
    if (tail) return tail;
  }
  return exact;
}

export const VENUE_FILTER_OPTIONS: readonly { id: BnbVenueFilter; label: string; icon?: string }[] = [
  { id: "all", label: "All" },
  { id: "fourmeme", label: "Four.meme", icon: "/logos/fourmeme.png" },
  { id: "pancakeswap", label: "PancakeSwap", icon: "/logos/pancakeswap.png" },
  { id: "flap", label: "Flap", icon: "/logos/flap.png" },
];

export function formatCompactUsd(n: number | undefined): string {
  if (!n || !Number.isFinite(n) || n <= 0) return "-";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

const SUB_DIGITS = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"];
const toSubscript = (n: number) => String(n).split("").map((c) => SUB_DIGITS[Number(c)] ?? c).join("");

export function formatTokenPrice(p: number | undefined): string {
  if (!p || !Number.isFinite(p) || p <= 0) return "-";
  if (p >= 1000) return `$${p.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (p >= 100) return `$${p.toFixed(2)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.01) return `$${p.toFixed(4)}`;
  if (p >= 0.0001) return `$${p.toFixed(6)}`;
  const exp = p.toExponential(3);
  const [mantissa, expPart] = exp.split("e-");
  const zeros = Number(expPart) - 1;
  const sig = (mantissa ?? "").replace(".", "").slice(0, 4);
  if (zeros >= 3 && zeros <= 12) return `$0.0${toSubscript(zeros)}${sig}`;
  return `$${p.toFixed(8)}`;
}

export function formatPct(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v) || Math.abs(v) < 0.005) return "0.0%";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)}%`;
}

export function formatTriPct(v: number | undefined): { text: string; cls: "pos" | "neg" | "flat" } {
  if (v === undefined || !Number.isFinite(v) || Math.abs(v) < 0.05) {
    return { text: "0.0%", cls: "flat" };
  }
  const abs = Math.abs(v).toFixed(v >= 100 || v <= -100 ? 1 : 2);
  return v > 0 ? { text: `▲ ${abs}%`, cls: "pos" } : { text: `▼ ${abs}%`, cls: "neg" };
}

export function TokenAvatar(props: { readonly token: CatalogToken; readonly size?: number }) {
  const [broken, setBroken] = useState(false);
  const size = props.size ?? 32;
  const ch = CHAIN_META[props.token.chain];
  const dotSize = size >= 36 ? 14 : 12;
  const iconSrc = resolveSafeTokenIconSrc(props.token.icon);
  const { glyph, isEmoji } = resolveTokenSymbolGlyph(props.token.symbol);

  useEffect(() => {
    setBroken(false);
  }, [iconSrc]);

  return (
    <span className="tok-avatar" style={{ width: size, height: size }}>
      {iconSrc && !broken ? (
        <img
          src={iconSrc}
          alt={props.token.symbol}
          width={size}
          height={size}
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        <span className={`tok-monogram ${isEmoji ? "is-emoji" : ""}`}>{glyph}</span>
      )}
      <img src={ch.icon} alt={ch.short} className="tok-chain-dot" width={dotSize} height={dotSize} />
    </span>
  );
}

export function TokenFeedRail(props: {
  readonly catalog: readonly CatalogToken[];
  readonly selectedKey: string;
  readonly tickFlash: Readonly<Record<string, "up" | "down">>;
  readonly lastUpdatedSec: number;
  readonly query?: string;
  readonly onQueryChange?: (q: string) => void;
  readonly onSelectToken: (t: CatalogToken) => void;
}) {
  const [venueFilter, setVenueFilter] = useState<BnbVenueFilter>("all");
  const [localQuery, setLocalQuery] = useState("");
  const [lookupToken, setLookupToken] = useState<CatalogToken | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const query = props.query !== undefined ? props.query : localQuery;
  const setQuery = props.onQueryChange ?? setLocalQuery;

  const trimmedQuery = query.trim();
  const isPastedBep20 = EVM_ADDR_RE.test(trimmedQuery);
  const catalogMatchForPaste = useMemo(
    () =>
      isPastedBep20
        ? props.catalog.find((t) => t.address.toLowerCase() === trimmedQuery.toLowerCase()) ?? null
        : null,
    [isPastedBep20, props.catalog, trimmedQuery],
  );

  useEffect(() => {
    if (!isPastedBep20 || catalogMatchForPaste) {
      setLookupToken(null);
      setLookupBusy(false);
      return;
    }
    const ctrl = new AbortController();
    setLookupBusy(true);
    void lookupBep20Token(trimmedQuery, props.catalog as never, ctrl.signal)
      .then((found) => {
        if (ctrl.signal.aborted) return;
        setLookupToken(found ? { ...found } : null);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLookupToken(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLookupBusy(false);
      });
    return () => ctrl.abort();
  }, [isPastedBep20, catalogMatchForPaste, trimmedQuery, props.catalog]);

  const filtered = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const list = props.catalog.filter((t) => {
      if (!matchesBnbVenue(t, venueFilter)) return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q) ||
        resolveExactDexName(t.chain, t.venue).toLowerCase().includes(q)
      );
    });
    if (lookupToken && !list.some((t) => t.address.toLowerCase() === lookupToken.address.toLowerCase())) {
      return [lookupToken, ...list];
    }
    return list;
  }, [props.catalog, venueFilter, trimmedQuery, lookupToken]);

  return (
    <aside className="rail-pane" aria-label="BNB tokens list">
      <div className="rail-head">
        <span className="rail-title">BNB Markets</span>
      </div>

      <div className="rail-filters" role="tablist" aria-label="Venue filter">
        {VENUE_FILTER_OPTIONS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={venueFilter === f.id}
            className={`rail-filter-btn ${venueFilter === f.id ? "active" : ""}`}
            onClick={() => setVenueFilter(f.id)}
          >
            {f.icon && (
              <img
                src={f.icon}
                alt=""
                width={13}
                height={13}
                className="venue-pill-ico"
              />
            )}
            <span>{f.label}</span>
          </button>
        ))}
      </div>

      <div className="rail-search-wrap">
        <Search className="rail-search-ico" size={13} strokeWidth={2} aria-hidden="true" />
        <input
          className="rail-search-input"
          type="text"
          placeholder="Symbol or 0x BEP-20..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter BNB tokens or paste 0x BEP-20 address"
        />
        {query && (
          <button className="rail-search-clear" type="button" onClick={() => setQuery("")} aria-label="Clear filter">
            <X size={13} strokeWidth={2} />
          </button>
        )}
      </div>

      <div className="rail-list">
        {lookupBusy && (
          <div className="rail-empty">
            <Loader2 size={13} className="spin" aria-hidden="true" /> Looking up BEP-20 contract...
          </div>
        )}
        {!lookupBusy && filtered.length === 0 ? (
          <div className="rail-empty">
            {props.catalog.length === 0 ? "Loading..." : "No matching BNB tokens"}
          </div>
        ) : (
          filtered.map((t) => {
            const key = `${t.chain}:${t.address.toLowerCase()}`;
            const active = key === props.selectedKey;
            const flash = props.tickFlash[key];
            const tri = formatTriPct(t.change24hPct);
            const curvePct =
              typeof t.bondingProgressPct === "number" &&
              Number.isFinite(t.bondingProgressPct) &&
              t.bondingProgressPct < 100
                ? Math.max(0, Math.min(100, t.bondingProgressPct))
                : null;
            const primaryMetric = t.mcapUsd && t.mcapUsd > 0
              ? { val: formatCompactUsd(t.mcapUsd), unit: "MC" }
              : { val: formatCompactUsd(t.vol24hUsd), unit: "VOL" };

            return (
              <button
                key={key}
                type="button"
                className={`tok-row ${active ? "selected" : ""} ${flash ? `flash-${flash}` : ""}`}
                onClick={() => props.onSelectToken(t)}
              >
                <div className="tok-left">
                  <TokenAvatar token={t} size={32} />
                  <div className="tok-meta">
                    <div className="tok-sym-row">
                      <span className="tok-sym">{t.symbol}</span>
                      {t.executable === false && <span className="tok-readonly-tag">Read-only</span>}
                    </div>
                    <div className="tok-price-sub num">
                      <span>{formatTokenPrice(t.priceUsd)}</span>
                      {curvePct !== null && (
                        <span className="tok-curve-chip" title="Four.meme bonding curve progress">
                          {curvePct.toFixed(1)}% curve
                        </span>
                      )}
                    </div>
                    {curvePct !== null && (
                      <div className="tok-curve-bar" aria-label={`Bonding curve ${curvePct.toFixed(1)}%`}>
                        <span className="tok-curve-fill" style={{ width: `${curvePct}%` }} />
                      </div>
                    )}
                  </div>
                </div>
                <div className="tok-right num">
                  <div className="tok-mc">
                    <span>{primaryMetric.val}</span>
                    <span className="tok-mc-unit">{primaryMetric.unit}</span>
                  </div>
                  <div className={`tok-chg ${tri.cls}`}>{tri.text}</div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
