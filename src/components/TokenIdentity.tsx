import { useState } from "react";
import { logoProxyUrl, type CatalogToken } from "../api.js";
import { contractTail, resolveLaunchpad } from "../lib/launchpad.js";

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
  if (/^\/[^/\\]/.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return logoProxyUrl(trimmed);
  return null;
}

type TokenProps = { readonly token: CatalogToken };

function curveLabel(pct: number) {
  if (pct > 0 && pct < 0.1) return "<0.1%";
  return pct > 99.9 ? ">99.9%" : `${pct.toFixed(1)}%`;
}

export function TokenAvatar({ token, size = 32 }: TokenProps & { readonly size?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = resolveSafeTokenIconSrc(token.icon);
  const { glyph, isEmoji } = resolveTokenSymbolGlyph(token.symbol);
  const {
    launchpadIcon,
    launchpadLabel,
    strokeColor,
    curvePct,
    isGraduated,
    executionVenue,
  } = resolveLaunchpad(token);

  const launchpadTitle = launchpadLabel
    ? curvePct !== null
      ? `${launchpadLabel} · Bonding Curve ${curveLabel(curvePct)}`
      : isGraduated
        ? `${launchpadLabel} · Graduated to ${executionVenue}`
        : launchpadLabel
    : undefined;
  const avatarTitle = launchpadTitle ?? `BNB Chain · ${executionVenue}`;

  const badge = size >= 40 ? 16 : size >= 32 ? 14 : 12;
  const radius = Math.round(size * 0.24);
  const inset = curvePct !== null ? 3 : 1;
  const side = size - 2;
  const r = radius - 1;
  const straight = side - 2 * r;
  const perimeter = 4 * straight + 2 * Math.PI * r;
  const arc = curvePct ? perimeter * Math.max(4, curvePct) / 100 : 0;

  return (
    <span className="tok-avatar" style={{ width: size, height: size, borderRadius: radius }} title={avatarTitle}>
      <span className="tok-face" style={{ inset, borderRadius: radius - inset }}>
        {src && src !== failedSrc ? (
          <img src={src} alt="" loading="lazy" onError={() => setFailedSrc(src)} />
        ) : (
          <span className={`tok-monogram ${isEmoji ? "is-emoji" : ""}`}>{glyph}</span>
        )}
      </span>
      {curvePct !== null && (
        <svg className="tok-ring" width={size} height={size} fill="none" strokeWidth={2} aria-hidden="true">
          <rect x={1} y={1} width={side} height={side} rx={r} ry={r} stroke="#252a30" />
          {/* SVG starts at the left tangent of the top edge and runs clockwise. */}
          {arc > 0 && (
            <rect
              x={1} y={1} width={side} height={side} rx={r} ry={r}
              stroke={strokeColor} pathLength={perimeter}
              strokeDasharray={`${arc} ${perimeter - arc}`}
              strokeDashoffset={-straight / 2}
              style={{ filter: `drop-shadow(0 0 1px ${strokeColor}66)` }}
            />
          )}
        </svg>
      )}
      {launchpadIcon && launchpadLabel && (
        <img
          className="tok-origin"
          src={launchpadIcon}
          alt={launchpadLabel}
          title={launchpadTitle}
          width={badge}
          height={badge}
        />
      )}
      <img
        className="tok-chain"
        src="/chains/bnb.svg"
        alt="BNB Chain"
        title="BNB Chain"
        width={badge}
        height={badge}
      />
    </span>
  );
}

export function ContractTail({ token, catalog }: TokenProps & { readonly catalog: readonly CatalogToken[] }) {
  const tail = contractTail(token, catalog);
  return tail ? <span className="tok-tail num" title={token.address}>·{tail}</span> : null;
}

export function CurveChip({ token }: TokenProps) {
  const { curvePct, strokeColor, launchpadLabel } = resolveLaunchpad(token);
  if (curvePct === null) return null;
  const label = curveLabel(curvePct);
  return (
    <span className="tok-curve-chip num" title={`${launchpadLabel ?? "Bonding"} · ${label} curve`} style={{ color: strokeColor }}>
      {label}
    </span>
  );
}

export function VenueStatus({ token }: TokenProps) {
  const {
    launchpadLabel,
    launchpadIcon,
    curvePct,
    strokeColor,
    isGraduated,
    executionIcon,
    executionVenue,
  } = resolveLaunchpad(token);
  return (
    <span className="tok-venue">
      {launchpadIcon && launchpadLabel && (
        <span className="tok-brand"><img src={launchpadIcon} alt="" width={14} height={14} />{launchpadLabel}</span>
      )}
      {curvePct !== null && (
        <>
          <span>· Bonding Curve ·</span>
          <span className="tok-progress num" style={{ color: strokeColor }}>
            {curveLabel(curvePct)}
            <span className="tok-progress-track" aria-hidden="true">
              <span style={{ width: `${curvePct}%` }} />
            </span>
          </span>
        </>
      )}
      {(!launchpadLabel || launchpadLabel !== executionVenue) && (
        <>
          {launchpadLabel && <span>{isGraduated ? "· Graduated →" : "→"}</span>}
          <span className="tok-brand"><img src={executionIcon} alt="" width={14} height={14} />{executionVenue}</span>
        </>
      )}
    </span>
  );
}
