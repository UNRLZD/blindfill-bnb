import { useEffect, useMemo, useState } from "react";
import { ChevronsLeft, ChevronsRight, Loader2, Search, Star } from "lucide-react";
import type { CatalogToken } from "../api.js";
import {
  VENUE_FILTER_OPTIONS,
  matchesBnbVenue,
  resolveExactDexName,
  resolveSafeTokenIconSrc,
  resolveTokenSymbolGlyph,
  type BnbVenueFilter,
} from "../components/TokenFeedRail.js";
import { lookupBep20Token } from "../lib/api.js";
import { CHAIN_META, formatCompactUsd, formatTokenPrice, formatTriPct } from "./format.js";

type SortTab = "trending" | "gainers" | "volume" | "watchlist";

const SORT_TABS: readonly { id: SortTab; label: string }[] = [
  { id: "trending", label: "Trending" },
  { id: "gainers", label: "Gainers" },
  { id: "volume", label: "Volume" },
  { id: "watchlist", label: "Watchlist" },
];

const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

export function MvpTokenAvatar(props: {
  readonly token: CatalogToken;
  readonly size?: number;
  readonly showChain?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const size = props.size ?? 34;
  const ch = CHAIN_META[props.token.chain];
  const dotSize = size >= 36 ? 14 : 13;
  const iconSrc = resolveSafeTokenIconSrc(props.token.icon);
  const { glyph, isEmoji } = resolveTokenSymbolGlyph(props.token.symbol);

  useEffect(() => {
    setBroken(false);
  }, [iconSrc]);

  return (
    <span className="mvp-avatar" style={{ width: size, height: size }}>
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
        <span className={`mvp-avatar-mono ${isEmoji ? "is-emoji" : ""}`}>{glyph}</span>
      )}
      {props.showChain !== false && (
        <img src={ch.icon} alt={ch.short} className="mvp-avatar-chain" width={dotSize} height={dotSize} />
      )}
    </span>
  );
}

export function TokenFeedBody(props: {
  readonly catalog: readonly CatalogToken[];
  readonly selectedKey: string;
  readonly tickFlash: Readonly<Record<string, "up" | "down">>;
  readonly query: string;
  readonly onQueryChange: (q: string) => void;
  readonly watchlist: ReadonlySet<string>;
  readonly onToggleWatch: (key: string) => void;
  readonly onSelectToken: (t: CatalogToken) => void;
}) {
  const [sortTab, setSortTab] = useState<SortTab>("trending");
  const [venueFilter, setVenueFilter] = useState<BnbVenueFilter>("all");
  const [lookupToken, setLookupToken] = useState<CatalogToken | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const trimmedQuery = props.query.trim();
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
      const key = `${t.chain}:${t.address.toLowerCase()}`;
      if (sortTab === "watchlist" && !props.watchlist.has(key)) return false;
      if (!matchesBnbVenue(t, venueFilter)) return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q) ||
        resolveExactDexName(t.chain, t.venue).toLowerCase().includes(q)
      );
    });

    let sorted = list;
    if (sortTab === "gainers") {
      sorted = [...list].sort((a, b) => (b.change24hPct ?? -9999) - (a.change24hPct ?? -9999));
    } else if (sortTab === "volume") {
      sorted = [...list].sort((a, b) => (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
    }

    if (lookupToken && !sorted.some((t) => t.address.toLowerCase() === lookupToken.address.toLowerCase())) {
      return [lookupToken, ...sorted];
    }
    return sorted;
  }, [props.catalog, trimmedQuery, sortTab, venueFilter, props.watchlist, lookupToken]);

  return (
    <>
      {/* Sort Tabs */}
      <div className="mvp-rail-sorts" role="tablist" aria-label="Sort tokens">
        {SORT_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={sortTab === tab.id}
            className={`mvp-rail-sort-btn ${sortTab === tab.id ? "active" : ""}`}
            onClick={() => setSortTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* BNB Venue Filter Pills */}
      <div className="mvp-rail-chains" role="tablist" aria-label="Filter by BNB venue">
        {VENUE_FILTER_OPTIONS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={venueFilter === f.id}
            className={`mvp-rail-chain-btn ${venueFilter === f.id ? "active" : ""}`}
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

      {/* Search / Paste BEP-20 Input */}
      <div className="mvp-rail-search">
        <Search size={13} strokeWidth={2} />
        <input
          type="text"
          placeholder="Symbol or 0x BEP-20 address"
          value={props.query}
          onChange={(e) => props.onQueryChange(e.target.value)}
          aria-label="Filter BNB tokens or paste 0x BEP-20 address"
        />
        {props.query && (
          <button
            type="button"
            className="mvp-rail-search-clear"
            onClick={() => props.onQueryChange("")}
            aria-label="Clear filter"
          >
            ×
          </button>
        )}
      </div>

      {/* Token Rows */}
      <div className="mvp-rail-list">
        {lookupBusy && (
          <div className="mvp-rail-empty">
            <Loader2 size={13} className="spin" aria-hidden="true" /> Looking up BEP-20 contract...
          </div>
        )}
        {!lookupBusy && filtered.length === 0 ? (
          <div className="mvp-rail-empty">
            {sortTab === "watchlist"
              ? "Star tokens to build your watchlist."
              : props.catalog.length === 0
                ? "Loading BNB catalog..."
                : "No matching BNB tokens"}
          </div>
        ) : (
          filtered.map((t) => {
            const key = `${t.chain}:${t.address.toLowerCase()}`;
            const active = key === props.selectedKey;
            const flash = props.tickFlash[key];
            const starred = props.watchlist.has(key);
            const tri = formatTriPct(t.change24hPct);
            const curvePct =
              typeof t.bondingProgressPct === "number" &&
              Number.isFinite(t.bondingProgressPct) &&
              t.bondingProgressPct < 100
                ? Math.max(0, Math.min(100, t.bondingProgressPct))
                : null;
            const primaryMetric =
              t.mcapUsd && t.mcapUsd > 0
                ? { val: formatCompactUsd(t.mcapUsd), unit: "MC" }
                : { val: formatCompactUsd(t.vol24hUsd), unit: "VOL" };

            return (
              <div
                key={key}
                className={`mvp-tok-row ${active ? "selected" : ""} ${flash ? `flash-${flash}` : ""}`}
              >
                <button
                  type="button"
                  className="mvp-tok-row-main"
                  onClick={() => props.onSelectToken(t)}
                >
                  <div className="mvp-tok-left">
                    <MvpTokenAvatar token={t} size={32} />
                    <div className="mvp-tok-meta">
                      <div className="mvp-tok-sym-row">
                        <span className="mvp-tok-sym">{t.symbol}</span>
                        {t.executable === false && <span className="tok-readonly-tag">Read-only</span>}
                      </div>
                      <div className="mvp-tok-price num">
                        <span>{formatTokenPrice(t.priceUsd)}</span>
                        {curvePct !== null && (
                          <span className="tok-curve-chip" title="Four.meme bonding curve progress">
                            {curvePct.toFixed(1)}%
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
                  <div className="mvp-tok-right num">
                    <div className="mvp-tok-mc">
                      <span>{primaryMetric.val}</span>
                      <span className="mvp-tok-mc-unit">{primaryMetric.unit}</span>
                    </div>
                    <div className={`mvp-tok-chg ${tri.cls}`}>{tri.text}</div>
                  </div>
                </button>
                <button
                  type="button"
                  className={`mvp-tok-star ${starred ? "on" : ""}`}
                  aria-label={starred ? `Unstar ${t.symbol}` : `Star ${t.symbol}`}
                  aria-pressed={starred}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onToggleWatch(key);
                  }}
                >
                  <Star size={12} fill={starred ? "currentColor" : "none"} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

export function RetractableRail(props: {
  readonly catalog: readonly CatalogToken[];
  readonly selectedKey: string;
  readonly tickFlash: Readonly<Record<string, "up" | "down">>;
  readonly query: string;
  readonly onQueryChange: (q: string) => void;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly watchlist: ReadonlySet<string>;
  readonly onToggleWatch: (key: string) => void;
  readonly onSelectToken: (t: CatalogToken) => void;
}) {
  return (
    <aside
      className={`mvp-rail ${props.collapsed ? "is-collapsed" : "is-expanded"}`}
      aria-label="BNB tokens feed"
      data-testid="mvp-rail"
    >
      {props.collapsed ? (
        <>
          <button
            type="button"
            className="mvp-rail-expand-btn"
            onClick={props.onToggleCollapsed}
            title="Expand token rail"
            aria-label="Expand token rail"
            data-testid="rail-expand-btn"
          >
            <ChevronsRight size={16} />
          </button>

          <div className="mvp-rail-slim-list">
            {props.catalog.map((t) => {
              const key = `${t.chain}:${t.address.toLowerCase()}`;
              const active = key === props.selectedKey;
              const flash = props.tickFlash[key];
              const tri = formatTriPct(t.change24hPct);
              const tip = `${t.symbol} (BNB Chain) · ${formatTokenPrice(t.priceUsd)} · ${tri.text}`;
              return (
                <button
                  key={key}
                  type="button"
                  className={`mvp-slim-row ${active ? "selected" : ""} ${flash ? `flash-${flash}` : ""}`}
                  title={tip}
                  aria-label={tip}
                  onClick={() => props.onSelectToken(t)}
                >
                  <MvpTokenAvatar token={t} size={32} />
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div className="mvp-rail-head">
            <span className="mvp-rail-title">BNB Markets</span>
            <button
              type="button"
              className="mvp-rail-collapse-btn"
              onClick={props.onToggleCollapsed}
              title="Collapse token rail"
              aria-label="Collapse token rail"
              data-testid="rail-collapse-btn"
            >
              <ChevronsLeft size={16} />
            </button>
          </div>

          <TokenFeedBody
            catalog={props.catalog}
            selectedKey={props.selectedKey}
            tickFlash={props.tickFlash}
            query={props.query}
            onQueryChange={props.onQueryChange}
            watchlist={props.watchlist}
            onToggleWatch={props.onToggleWatch}
            onSelectToken={props.onSelectToken}
          />
        </>
      )}
    </aside>
  );
}
