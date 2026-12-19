import { useState } from "react";
import { logoProxyUrl } from "../lib/api";

const EMOJI_RE = /\p{Extended_Pictographic}/u;

export function isEmojiSymbol(symbol: string): boolean {
  return EMOJI_RE.test(symbol);
}

export function isFourMemeVenue(venue: string): boolean {
  return /four/i.test(venue);
}

export function isPancakeVenue(venue: string): boolean {
  return /pancake|pcs/i.test(venue);
}

export function venueBadgeLabel(venue: string, long = false): string {
  if (isFourMemeVenue(venue)) return long ? "Four.meme Bonding Curve" : "Four.meme";
  if (isPancakeVenue(venue)) return "PancakeSwap";
  return venue || "BSC";
}

function symbolFallbackText(symbol: string): string {
  const trimmed = symbol.trim();
  if (!trimmed) return "?";
  const chars = Array.from(trimmed);
  if (isEmojiSymbol(trimmed)) {
    return chars.slice(0, 2).join("");
  }
  return chars.slice(0, 3).join("").toUpperCase();
}

export function TokenAvatar(props: {
  readonly icon?: string;
  readonly symbol: string;
  readonly size?: "sm" | "md" | "lg";
}) {
  const [failed, setFailed] = useState(false);
  const emoji = isEmojiSymbol(props.symbol);
  const sizeClass = props.size === "lg" ? " lg" : props.size === "sm" ? " sm" : "";
  const showImg = Boolean(props.icon) && !failed;

  return (
    <span
      className={`tok-avatar${sizeClass}${!showImg && emoji ? " is-emoji" : ""}`}
      aria-hidden={showImg}
    >
      {showImg ? (
        <img
          src={logoProxyUrl(props.icon!)}
          alt={props.symbol}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{symbolFallbackText(props.symbol)}</span>
      )}
    </span>
  );
}
