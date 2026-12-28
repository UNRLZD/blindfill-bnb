const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

import { formatUserError as formatUserErrorShared, type ErrorStage, type FormattedUserError } from "./formatError";

export type { ErrorStage, FormattedUserError };

export function isValidEvmAddress(addr: string | null | undefined): boolean {
  return typeof addr === "string" && EVM_ADDR_RE.test(addr.trim());
}

export function shortAddr(addr: string, head = 6, tail = 4): string {
  const clean = typeof addr === "string" ? addr.trim() : "";
  if (!clean) return "";
  if (clean.length <= head + tail + 1) return clean;
  return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

export function formatUsd(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return "$0.00";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPriceUsd(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return "$0.00";
  if (price >= 1_000) {
    return `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (price >= 1) return `$${price.toFixed(price >= 100 ? 2 : 4).replace(/\.?0+$/, (m) => (m.startsWith(".") ? ".00" : ""))}`;
  if (price >= 0.01) return `$${price.toFixed(4)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  const expStr = price.toExponential(3);
  const [mantissa, expPart] = expStr.split("e-");
  const zeros = expPart ? Math.max(0, Number(expPart) - 1) : 0;
  if (zeros >= 4 && mantissa) {
    const digits = mantissa.replace(".", "");
    return `$0.0{${zeros}}${digits}`;
  }
  return `$${price.toFixed(8).replace(/0+$/, "")}`;
}

export function formatCompactUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val === 0) return "$0";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 1e4 ? 1 : 2)}K`;
  if (abs >= 1) return `${sign}$${abs.toFixed(0)}`;
  return `${sign}$${abs.toFixed(2)}`;
}

export function formatPct(val: number | null | undefined, signed = true): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const prefix = signed && val > 0 ? "+" : "";
  const abs = Math.abs(val);
  const decimals = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return `${prefix}${val.toFixed(decimals)}%`;
}

export function formatTokenRaw(raw: string | bigint, decimals: number, maxFrac = 4): string {
  let amount: bigint;
  try {
    amount = typeof raw === "bigint" ? raw : BigInt(raw || "0");
  } catch {
    return "0";
  }
  if (amount === 0n) return "0";
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const safeDec = Math.max(0, Math.min(36, Math.floor(decimals)));
  const safeMaxFrac = Math.max(0, Math.min(safeDec, Math.floor(maxFrac)));
  const base = 10n ** BigInt(safeDec);
  const whole = abs / base;
  const fracRem = abs % base;
  const wholeFormatted = whole.toLocaleString("en-US");
  if (safeMaxFrac === 0 || fracRem === 0n) {
    return `${negative ? "-" : ""}${wholeFormatted}`;
  }
  const fracPadded = fracRem.toString().padStart(safeDec, "0");
  const trimmed = fracPadded.slice(0, safeMaxFrac).replace(/0+$/, "");
  if (!trimmed) {
    if (whole === 0n) return `${negative ? "-" : ""}<0.${"0".repeat(Math.max(0, safeMaxFrac - 1))}1`;
    return `${negative ? "-" : ""}${wholeFormatted}`;
  }
  return `${negative ? "-" : ""}${wholeFormatted}.${trimmed}`;
}

export function formatBnbEquiv(usd: number, bnbPriceUsd: number | null | undefined): string {
  if (!Number.isFinite(usd) || bnbPriceUsd === null || bnbPriceUsd === undefined || !Number.isFinite(bnbPriceUsd) || bnbPriceUsd <= 0 || usd <= 0) {
    return "0 BNB";
  }
  const bnb = usd / bnbPriceUsd;
  if (bnb >= 10) return `${bnb.toFixed(2)} BNB`;
  if (bnb >= 0.1) return `${bnb.toFixed(3)} BNB`;
  if (bnb >= 0.001) return `${bnb.toFixed(4)} BNB`;
  return `${bnb.toFixed(6)} BNB`;
}

export function relativeTime(tsMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return "—";
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatUserError(err: unknown): FormattedUserError {
  return formatUserErrorShared(err);
}
