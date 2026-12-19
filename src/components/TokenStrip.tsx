import { Loader2, Search } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { formatCompactUsd, formatPct, formatPriceUsd, isValidEvmAddress } from "../lib/format";
import type { BnbToken } from "../lib/types";
import { TokenAvatar, isFourMemeVenue, isPancakeVenue, venueBadgeLabel } from "./TokenAvatar";

export type VenueFilter = "all" | "fourmeme" | "pancake";

export function TokenStrip(props: {
  readonly tokens: readonly BnbToken[];
  readonly selectedAddress: string | null;
  readonly loading: boolean;
  readonly onSelectToken: (token: BnbToken) => void;
  readonly onLookupAddress: (address: string) => Promise<{ ok: boolean; token?: BnbToken; error?: string }>;
}) {
  const [filter, setFilter] = useState<VenueFilter>("all");
  const [query, setQuery] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupNote, setLookupNote] = useState<string | null>(null);

  const trimmed = query.trim();
  const isCaQuery = isValidEvmAddress(trimmed);

  const filtered = useMemo(() => {
    const q = trimmed.toLowerCase();
    return props.tokens.filter((t) => {
      if (filter === "fourmeme" && !isFourMemeVenue(t.venue)) return false;
      if (filter === "pancake" && !isPancakeVenue(t.venue)) return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q)
      );
    });
  }, [props.tokens, filter, trimmed]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!trimmed) return;
    if (!isValidEvmAddress(trimmed)) {
      setLookupNote("Enter a valid 0x BEP-20 contract address to look up.");
      return;
    }
    setLookingUp(true);
    setLookupNote(null);
    const res = await props.onLookupAddress(trimmed);
    setLookingUp(false);
    if (!res.ok) {
      setLookupNote(res.error ?? "Contract lookup failed.");
      return;
    }
    if (res.token && !res.token.executable) {
      setLookupNote(
        `${res.token.symbol} loaded in read-only mode (not yet on the BlindFill solver allowlist).`,
      );
    } else {
      setLookupNote(null);
    }
    setQuery("");
  }

  return (
    <aside className="token-strip" aria-label="BNB tokens">
      <div className="strip-head">
        <form className="ca-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="ca-input-wrap">
            <Search size={13} className="ca-input-ico" aria-hidden="true" />
            <input
              type="text"
              className="input-mono with-ico"
              placeholder="Search or paste 0x... CA"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (lookupNote) setLookupNote(null);
              }}
              aria-label="Search token or paste BEP-20 contract address"
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          {isCaQuery && (
            <button type="submit" className="btn-paper" disabled={lookingUp}>
              {lookingUp ? <Loader2 size={13} className="spin" aria-hidden="true" /> : "Load"}
            </button>
          )}
        </form>

        {lookupNote && <div className="ca-feedback">{lookupNote}</div>}

        <div className="venue-tabs" role="tablist" aria-label="Filter by venue">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            className={`venue-tab${filter === "all" ? " active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "fourmeme"}
            className={`venue-tab${filter === "fourmeme" ? " active" : ""}`}
            onClick={() => setFilter("fourmeme")}
          >
            Four.meme
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "pancake"}
            className={`venue-tab${filter === "pancake" ? " active" : ""}`}
            onClick={() => setFilter("pancake")}
          >
            PancakeSwap
          </button>
        </div>
      </div>

      <div className="strip-list">
        {props.loading && props.tokens.length === 0 ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton-row">
              <div className="skel-box" style={{ width: 30, height: 30, borderRadius: 999, flexShrink: 0 }} />
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="skel-box" style={{ width: "55%", height: 11 }} />
                <div className="skel-box" style={{ width: "38%", height: 9 }} />
              </div>
              <div style={{ width: 52, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
                <div className="skel-box" style={{ width: "100%", height: 11 }} />
                <div className="skel-box" style={{ width: "70%", height: 9 }} />
              </div>
            </div>
          ))
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <span>No matching BNB tokens.</span>
            {isCaQuery ? (
              <span>Press Load to inspect this contract read-only.</span>
            ) : (
              <span>Paste any BEP-20 0x... contract address above.</span>
            )}
          </div>
        ) : (
          filtered.map((token) => {
            const selected =
              props.selectedAddress !== null &&
              token.address.toLowerCase() === props.selectedAddress.toLowerCase();
            const delta = token.change24hPct;
            const deltaClass =
              delta === undefined || !Number.isFinite(delta) || delta === 0
                ? "delta-flat"
                : delta > 0
                  ? "delta-pos"
                  : "delta-neg";
            const showCurve =
              isFourMemeVenue(token.venue) &&
              typeof token.bondingProgressPct === "number" &&
              Number.isFinite(token.bondingProgressPct);
            const curvePct = showCurve ? Math.max(0, Math.min(100, token.bondingProgressPct!)) : 0;

            return (
              <button
                key={token.address.toLowerCase()}
                type="button"
                className={`token-row${selected ? " selected" : ""}`}
                onClick={() => props.onSelectToken(token)}
              >
                <div className="token-row-top">
                  <div className="token-row-left">
                    <TokenAvatar icon={token.icon} symbol={token.symbol} />
                    <div className="tok-meta">
                      <div className="tok-sym-line">
                        <span className="tok-sym">{token.symbol}</span>
                        <span className="mono-tag">{venueBadgeLabel(token.venue)}</span>
                      </div>
                      <span className="tok-name">{token.name}</span>
                    </div>
                  </div>
                  <div className="tok-right num">
                    <span className="tok-price">{formatPriceUsd(token.priceUsd)}</span>
                    <span className={`tok-delta ${deltaClass}`}>
                      {delta !== undefined ? formatPct(delta) : "—"}
                    </span>
                  </div>
                </div>

                {showCurve ? (
                  <div className="curve-row" aria-label={`Bonding curve ${curvePct.toFixed(1)} percent`}>
                    <div className="curve-track">
                      <div className="curve-fill" style={{ width: `${curvePct}%` }} />
                    </div>
                    <span className="curve-pct num">{curvePct.toFixed(1)}%</span>
                  </div>
                ) : (
                  <div className="token-row-sub num">
                    <span>Liq {formatCompactUsd(token.liquidityUsd)}</span>
                    {token.vol24hUsd !== undefined ? (
                      <span>Vol {formatCompactUsd(token.vol24hUsd)}</span>
                    ) : (
                      <span>{token.venue}</span>
                    )}
                  </div>
                )}

                {!token.executable && (
                  <div className="token-row-sub">
                    <span>Off solver allowlist</span>
                    <span className="mono-tag">Read-only</span>
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
