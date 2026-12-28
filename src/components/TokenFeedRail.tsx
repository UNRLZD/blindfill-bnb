import { useEffect, useMemo, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { ChainId } from "@unrlzd/blindfill";
import { Pane } from "../look/Glass.js";
import type { CatalogToken } from "../api.js";
import { ContractTail, CurveChip, TokenAvatar } from "./TokenIdentity.js";
import { matchesBnbVenue, matchesTokenQuery, prioritizeCurves, type BnbVenueFilter } from "../lib/launchpad.js";
import { lookupBep20Token } from "../lib/bnbLookup.js";
import "../styles/poc.css";

export { matchesBnbVenue, type BnbVenueFilter } from "../lib/launchpad.js";
export { TokenAvatar } from "./TokenIdentity.js";

export const CHAIN_META: Record<ChainId, { label: string; short: string; icon: string; dexName: string }> = {
  solana: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  base: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  robinhood: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
  near: { label: "NEAR Intents", short: "NEAR", icon: "/logos/near-intents.jpg", dexName: "NEAR Intents" },
  bnb: { label: "BNB Chain", short: "BNB", icon: "/chains/bnb.svg", dexName: "Four.meme / PCS / Flap" },
};

const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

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
      return matchesBnbVenue(t, venueFilter) && matchesTokenQuery(t, q);
    });
    if (
      lookupToken && matchesBnbVenue(lookupToken, venueFilter) &&
      !list.some((t) => t.address.toLowerCase() === lookupToken.address.toLowerCase())
    ) {
      list.unshift(lookupToken);
    }
    return prioritizeCurves(list, venueFilter);
  }, [props.catalog, venueFilter, trimmedQuery, lookupToken]);

  return (
    <aside className="rail-pane glass" aria-label="BNB tokens list">
      <Pane />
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
                      <ContractTail token={t} catalog={props.catalog} />
                      <CurveChip token={t} />
                    </div>
                    <div className="tok-price-sub num">
                      <span>{formatTokenPrice(t.priceUsd)}</span>
                      {t.executable === false && <span className="tok-readonly-tag">Read-only</span>}
                    </div>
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
