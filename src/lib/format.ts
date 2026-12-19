const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

export type ErrorStage = "vault" | "solver" | "dex" | "wallet" | "auth";

export interface FormattedUserError {
  readonly message: string;
  readonly code?: string;
  readonly stage?: ErrorStage;
}

const VALID_STAGES = new Set<ErrorStage>(["vault", "solver", "dex", "wallet", "auth"]);
const SETTLEMENT_UNAVAILABLE_COPY =
  "NEAR Intents private settlement is temporarily unavailable. No funds were moved. Please try again shortly.";
const DEX_PROVIDER_UNAVAILABLE_COPY =
  "DEX routing or BNB RPC provider is temporarily unavailable. Check your positions before retrying.";

const HTTP_429_RE = /\b(?:HTTP\s+|\(|status\s*=?\s*)429\b|\btoo many requests\b|\brate[\s-]?limit/i;
const UPSTREAM_5XX_RE = /\b(?:HTTP\s+|\(|status\s*=?\s*)(?:500|502|503|504|520|521|522|523|524)\b/i;
const HTML_DOC_RE = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<\/title>/i;
const CLOUDFLARE_DOWN_RE =
  /\b(?:cloudflare|web server is down|origin is unreachable|bad gateway|service unavailable|gateway time-?out)\b/i;
const QUOTING_UNAVAILABLE_RE = /quoting for this pair is not available/i;
const ONECLICK_CONTEXT_RE =
  /1click|intents\.far|private payment|private credit|generate-intent|submit-intent|deposit quote|withdraw quote|balance query/i;
const DEX_OR_RPC_CONTEXT_RE =
  /\b(?:relay|bnb|bsc|pancakeswap|four\.?meme|rpc|dex|eth_)\b/i;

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

function asErrorStage(value: unknown): ErrorStage | undefined {
  if (typeof value === "string" && VALID_STAGES.has(value as ErrorStage)) {
    return value as ErrorStage;
  }
  return undefined;
}

function redactClientSecrets(text: string): string {
  return text
    .replace(/(https?:\/\/)[^/@\s]+@/gi, "$1")
    .replace(/([?&](?:api[-_]?key|apikey|d?key|token|access[-_]?token|secret)=)[^&\s)'"]+/gi, "$1[REDACTED]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
}

function stripRawMarkupAndJson(input: string): string {
  let out = redactClientSecrets(input)
    .replace(/\r?\n\s+at\s+[\s\S]*$/g, "")
    .replace(/<!doctype[\s\S]*?>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  const firstBrace = out.indexOf("{");
  if (firstBrace !== -1) {
    const prefix = out.slice(0, firstBrace).trim();
    const tail = out.slice(firstBrace);
    let extracted = "";
    try {
      const parsed = JSON.parse(tail) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.message === "string" && parsed.message.trim()) {
          extracted = parsed.message.trim();
        } else if (typeof parsed.error === "string" && parsed.error.trim()) {
          extracted = parsed.error.trim();
        }
      }
    } catch {
      // Fall through to bracket stripping
    }
    if (extracted) {
      out = extracted;
    } else {
      out = `${prefix} ${tail.replace(/\{[^{}]*\}/g, " ")}`.replace(/\{[\s\S]*$/g, "").trim();
    }
  }

  return out
    .replace(/\bcorrelationId\s*[:=]\s*["']?[A-Za-z0-9_-]+["']?/gi, "")
    .replace(/\b1click\s+is\s+down\b/gi, "NEAR Intents private settlement is temporarily unavailable")
    .replace(/[:;,]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatUserError(err: unknown): FormattedUserError {
  const errObj = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  const incomingCode = typeof errObj?.code === "string" && errObj.code.trim() ? errObj.code.trim() : undefined;
  const incomingStage = asErrorStage(errObj?.stage);
  const incomingStatus = typeof errObj?.status === "number" ? errObj.status : undefined;

  const rawText = redactClientSecrets(
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : typeof errObj?.message === "string"
          ? errObj.message
          : typeof errObj?.error === "string"
            ? errObj.error
            : String(err ?? ""),
  ).trim();

  if (
    incomingCode &&
    incomingStage &&
    rawText &&
    !HTML_DOC_RE.test(rawText) &&
    !rawText.includes("{") &&
    !/correlationId/i.test(rawText) &&
    !/\b1click\s+is\s+down\b/i.test(rawText)
  ) {
    return { message: rawText.slice(0, 240), code: incomingCode, stage: incomingStage };
  }

  if (incomingCode === "CREDIT_PENDING" || /journaled for automatic recovery/i.test(rawText)) {
    return {
      message:
        rawText ||
        "On-chain sell succeeded, but private USDC credit is delayed while NEAR Intents recovers. Your credit is journaled for automatic recovery. Do not retry.",
      code: "CREDIT_PENDING",
      stage: "vault",
    };
  }
  if (incomingCode === "SETTLEMENT_PENDING" || /tracked for automatic recovery/i.test(rawText)) {
    return {
      message:
        rawText ||
        "Settlement confirmation is delayed while NEAR Intents recovers. Your transaction is tracked for automatic recovery. Do not retry.",
      code: "SETTLEMENT_PENDING",
      stage: "vault",
    };
  }
  if (/NEAR Intents private settlement is temporarily unavailable/i.test(rawText)) {
    return { message: rawText.slice(0, 240), code: incomingCode ?? "SETTLEMENT_UNAVAILABLE", stage: "vault" };
  }

  if (
    /(?:insufficient\s+(?:private\s+)?(?:usdc\s+)?balance|not enough\s+(?:private\s+)?(?:usdc|funds|balance)|intents\.far.*insufficient|balance\s+too\s+low)/i.test(
      rawText,
    ) &&
    !/on-chain\s+token\s+balance|INSUFFICIENT_SOLVER_FLOAT/i.test(rawText)
  ) {
    return {
      message: "Insufficient private USDC balance for this trade. Try a smaller amount or deposit funds.",
      code: incomingCode ?? "INSUFFICIENT_BALANCE",
      stage: incomingStage ?? "vault",
    };
  }

  if (/below minimum sell size/i.test(rawText)) {
    return {
      message: "Sell value is below the $0.05 minimum. Choose a larger sell percentage.",
      code: incomingCode ?? "MIN_SELL_SIZE",
      stage: incomingStage ?? "dex",
    };
  }
  if (/(?:amount is too low|below minimum|minimum amount|invalid (?:positive integer )?amount)/i.test(rawText)) {
    return {
      message: "Trade amount is too low or invalid. Enter a larger amount and try again.",
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "vault",
    };
  }

  const isGatewayOutageStatus =
    typeof incomingStatus === "number" &&
    (incomingStatus === 502 ||
      incomingStatus === 503 ||
      incomingStatus === 504 ||
      (incomingStatus >= 520 && incomingStatus <= 529));
  const hasUpstreamOutageSignal =
    isGatewayOutageStatus ||
    HTML_DOC_RE.test(rawText) ||
    CLOUDFLARE_DOWN_RE.test(rawText) ||
    (UPSTREAM_5XX_RE.test(rawText) && !HTTP_429_RE.test(rawText));

  if (
    incomingCode === "SETTLEMENT_UNAVAILABLE" ||
    QUOTING_UNAVAILABLE_RE.test(rawText) ||
    (ONECLICK_CONTEXT_RE.test(rawText) && hasUpstreamOutageSignal)
  ) {
    return { message: SETTLEMENT_UNAVAILABLE_COPY, code: "SETTLEMENT_UNAVAILABLE", stage: "vault" };
  }

  if (/failed to fetch|networkerror|load failed|network request failed|err_connection|econnrefused/i.test(rawText)) {
    return {
      message: "Could not reach the BlindFill solver. Check your connection and try again. No funds were moved.",
      code: incomingCode ?? "NETWORK_ERROR",
      stage: incomingStage ?? "solver",
    };
  }

  if (/insufficient\s+(?:bnb|bsc)\s+on-chain\s+token\s+balance/i.test(rawText)) {
    return {
      message: "Insufficient token balance in your fresh BNB wallet for this sell. Refresh and try a smaller amount.",
      code: incomingCode ?? "INSUFFICIENT_TOKEN_BALANCE",
      stage: incomingStage ?? "wallet",
    };
  }

  if (/invalid (?:beta )?invite/i.test(rawText)) {
    return {
      message: "Invalid invite code. Check your code and try again.",
      code: incomingCode ?? "INVALID_INVITE",
      stage: incomingStage ?? "auth",
    };
  }
  if (/already (?:bound|linked) to (?:another|a different)/i.test(rawText)) {
    return {
      message: "This invite code is already linked to another browser session. Import your saved recovery key.",
      code: incomingCode ?? "INVITE_BOUND",
      stage: incomingStage ?? "auth",
    };
  }
  if (/valid (?:demo|beta) session required|invalid or expired beta session|invalid demo session/i.test(rawText)) {
    return {
      message: "Your session expired. Re-enter your invite code to continue.",
      code: incomingCode ?? "AUTH_REQUIRED",
      stage: incomingStage ?? "auth",
    };
  }
  if (/solver paused|mode is (?:temporarily )?paused|paused by (?:operator|founder)/i.test(rawText)) {
    return {
      message: "Trading is temporarily paused for maintenance. No funds were moved.",
      code: incomingCode ?? "SOLVER_PAUSED",
      stage: incomingStage ?? "solver",
    };
  }
  if (/(?:demo|beta) (?:per-)?swap cap/i.test(rawText)) {
    const capMatch = rawText.match(/\$(\d+(?:\.\d+)?)/);
    const capNote = capMatch ? ` ($${capMatch[1]} max)` : "";
    return {
      message: `Trade exceeds the per-order limit${capNote}. Enter a smaller amount.`,
      code: incomingCode ?? "SWAP_CAP",
      stage: incomingStage ?? "auth",
    };
  }
  if (/(?:demo|beta) rate limit/i.test(rawText)) {
    return {
      message: "Hourly swap limit reached. Please try again shortly.",
      code: incomingCode ?? "RATE_LIMIT",
      stage: incomingStage ?? "auth",
    };
  }
  if (/external withdrawals are locked/i.test(rawText)) {
    return {
      message: "External withdrawals are locked in Demo Mode. Switch to Private Beta to withdraw.",
      code: incomingCode ?? "WITHDRAW_LOCKED",
      stage: incomingStage ?? "auth",
    };
  }

  if (/INSUFFICIENT_SOLVER_FLOAT|auto-paused below float floor|float not initialized/i.test(rawText)) {
    return {
      message: "Solver BNB float is temporarily rebalancing. Retry in about 1 minute.",
      code: incomingCode ?? "FLOAT_REBALANCING",
      stage: incomingStage ?? "solver",
    };
  }
  if (/quote expired|unknown or expired (?:sell )?quote/i.test(rawText)) {
    return {
      message: "Quote expired before execution. No funds were moved. Please try again.",
      code: incomingCode ?? "QUOTE_EXPIRED",
      stage: incomingStage ?? "solver",
    };
  }

  if (hasUpstreamOutageSignal) {
    if (DEX_OR_RPC_CONTEXT_RE.test(rawText)) {
      return {
        message: DEX_PROVIDER_UNAVAILABLE_COPY,
        code: incomingCode ?? "DEX_ROUTE_UNAVAILABLE",
        stage: incomingStage ?? "dex",
      };
    }
    return {
      message: "Service is temporarily unavailable. Check your positions before retrying.",
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "solver",
    };
  }

  if (
    /NO_ROUTES_FOUND|no (?:liquid )?(?:dex )?route|could not find any route|price impact|insufficient liquidity|slippage|minAmountOut|minOut|reverted|proceeds mismatch|credit mismatch|relay .* quote failed/i.test(
      rawText,
    )
  ) {
    return {
      message: "No liquid BNB route available at this size or slippage. Try a smaller amount or higher slippage.",
      code: incomingCode ?? "DEX_ROUTE_UNAVAILABLE",
      stage: incomingStage ?? "dex",
    };
  }

  if (/confirm timeout|timed?\s*out|timeout|aborterror|timeouterror|ETIMEDOUT|ECONNRESET|broadcast .* uncertain/i.test(rawText)) {
    return {
      message: "BNB network confirmation timed out. Check your positions before retrying.",
      code: incomingCode ?? "CHAIN_TIMEOUT",
      stage: incomingStage ?? "dex",
    };
  }

  const cleaned = stripRawMarkupAndJson(rawText);
  if (!cleaned || cleaned.length < 4 || /^HTTP\s+\d{3}$/i.test(cleaned) || /^Unexpected token/i.test(cleaned)) {
    return {
      message: "Trade request could not be completed. No funds were moved. Please try again.",
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "solver",
    };
  }
  return { message: cleaned.slice(0, 240), code: incomingCode, stage: incomingStage };
}
