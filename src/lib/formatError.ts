export type ErrorStage = "vault" | "solver" | "dex" | "wallet" | "auth";

export interface FormattedUserError {
  readonly message: string;
  readonly code?: string;
  readonly stage?: ErrorStage;
}

export const SETTLEMENT_UNAVAILABLE_COPY =
  "NEAR Intents private settlement is temporarily unavailable. No funds were moved — please try again shortly.";

export const DEX_PROVIDER_UNAVAILABLE_COPY =
  "DEX routing or network provider is temporarily unavailable. Check your positions before retrying.";

const VALID_STAGES = new Set<ErrorStage>(["vault", "solver", "dex", "wallet", "auth"]);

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
    .replace(/\bimt:[A-Za-z0-9_:-]{20,}\b/g, "[private-asset]")
    .replace(/\b0x[0-9a-f]{24,}\b/gi, (m) => `${m.slice(0, 8)}…${m.slice(-4)}`)
    .replace(/\b[0-9a-f]{40,}\b/gi, (m) => `${m.slice(0, 8)}…${m.slice(-4)}`)
    .replace(/\b1click\s+is\s+down\b/gi, "NEAR Intents private settlement is temporarily unavailable")
    .replace(/[:;,]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const HTTP_429_RE = /\b(?:HTTP\s+|\(|status\s*=?\s*)429\b|\btoo many requests\b|\brate[\s-]?limit/i;
const UPSTREAM_5XX_RE = /\b(?:HTTP\s+|\(|status\s*=?\s*)(?:500|502|503|504|520|521|522|523|524)\b/i;
const HTML_DOC_RE = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<\/title>/i;
const CLOUDFLARE_DOWN_RE = /\b(?:cloudflare|web server is down|origin is unreachable|bad gateway|service unavailable|gateway time-?out)\b/i;
const QUOTING_UNAVAILABLE_RE = /quoting for this pair is not available/i;
const ONECLICK_CONTEXT_RE = /1click|intents\.far|private payment|private credit|generate-intent|submit-intent|deposit quote|withdraw quote|balance query/i;
const DEX_OR_RPC_CONTEXT_RE = /\b(?:jupiter|relay|solana|base|robinhood|bnb|bsc|near|rhea|aerodrome|uniswap|pancakeswap|four\.?meme|rpc|dex|eth_|getBalance|getAccountInfo)\b/i;
const NEGATIVE_REFUND_RE =
  /(?:not|never|cannot|can't|couldn't|unable to|failed to|without)\s+(?:be\s+|been\s+)?(?:auto-?)?refund(?:ed|ing)?|\brefund\s+(?:failed|pending|delayed|error|unavailable)\b|\bno\s+refund\b|\bunrefunded\b|\bnon[- ]?refund/i;
const POSITIVE_REFUND_RE = /\brefunded\b|\brefund\s+(?:issued|sent|completed|confirmed|processed)\b/i;
const JSON_REFUND_TRUE_RE = /"refunded"\s*:\s*true\b/i;
const JSON_REFUND_FALSE_RE = /"refunded"\s*:\s*false\b/i;
const GUARANTEED_PRE_SEND_CODES = new Set([
  "DEMO_PAUSED",
  "SOLVER_PAUSED",
  "QUOTE_EXPIRED",
  "INVALID_INVITE",
  "DEMO_AUTH_REQUIRED",
  "AUTH_REQUIRED",
  "DEMO_SWAP_CAP",
  "SWAP_CAP",
  "DEMO_RATE_LIMIT",
  "RATE_LIMIT",
  "INSUFFICIENT_BALANCE",
  "INSUFFICIENT_SOLVER_FLOAT",
]);

export const POST_SEND_UNCERTAIN_COPY =
  "Connection dropped after your payment was sent. The outcome is unknown — check your balance, positions, and wallet scan before retrying.";

export const POST_SEND_TIMEOUT_COPY =
  "Request timed out after your payment was sent. The outcome is unknown — check your balance, positions, and wallet scan before retrying.";

export const POST_SEND_SETTLEMENT_INTERRUPTED_COPY =
  "Settlement response was interrupted after your payment was sent. The outcome is unknown — check your balance, positions, and wallet scan before retrying.";

export const POST_SEND_FALLBACK_COPY =
  "Unclear response after your payment was sent. The outcome is unknown — check your balance, positions, and wallet scan before retrying.";

/**
 * Tags an error thrown after signed payment or sell tx dispatch so formatUserError
 * never claims "No funds were moved" when settlement outcome is unknown.
 */
export function markPaymentSentError(err: unknown): Error {
  const errObj = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  if (errObj?.paymentSent === true && err instanceof Error) return err;
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err ?? "Unknown post-send error");
  const wrapped = new Error(message) as Error & {
    code?: string;
    stage?: string;
    status?: number;
    paymentSent: true;
  };
  if (err instanceof Error && err.name) wrapped.name = err.name;
  if (typeof errObj?.code === "string") wrapped.code = errObj.code;
  if (typeof errObj?.stage === "string") wrapped.stage = errObj.stage;
  if (typeof errObj?.status === "number") wrapped.status = errObj.status;
  wrapped.paymentSent = true;
  return wrapped;
}

/**
 * Formats any client, SDK (`SolverApiError`), fetch, or legacy upstream error into
 * a clean human-readable message with accurate hop `stage` attribution.
 * Never exposes raw JSON blobs, HTML documents, correlationIds, stack traces, or secrets.
 */
export function formatUserError(err: unknown): FormattedUserError {
  const errObj = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  const incomingCode = typeof errObj?.code === "string" && errObj.code.trim() ? errObj.code.trim() : undefined;
  const incomingStage = asErrorStage(errObj?.stage);
  const incomingStatus = typeof errObj?.status === "number" ? errObj.status : undefined;
  const paymentSent = errObj?.paymentSent === true;
  const errName = err instanceof Error ? err.name : typeof errObj?.name === "string" ? errObj.name : "";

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

  const finalize = (res: FormattedUserError): FormattedUserError => {
    if (
      paymentSent &&
      !isGuaranteedPreSendCode &&
      /no funds were moved/i.test(res.message) &&
      !POSITIVE_REFUND_RE.test(res.message)
    ) {
      return { ...res, message: POST_SEND_FALLBACK_COPY };
    }
    return res;
  };

  // If solver already classified with a known code & clean message, preserve code/stage while still guaranteeing zero raw markup
  // (and never let a post-send network/outage error bypass the post-send uncertainty guard unless explicitly refunded).
  const isGuaranteedPreSendCode = incomingCode ? GUARANTEED_PRE_SEND_CODES.has(incomingCode) : false;
  const cleanedRaw = stripRawMarkupAndJson(rawText);
  const explicitRefundFalse = JSON_REFUND_FALSE_RE.test(rawText) || NEGATIVE_REFUND_RE.test(cleanedRaw);
  const explicitRefundTrue =
    !explicitRefundFalse &&
    (incomingCode === "REFUNDED" || JSON_REFUND_TRUE_RE.test(rawText) || POSITIVE_REFUND_RE.test(cleanedRaw));
  const bypassFastPathForPostSend =
    paymentSent &&
    !isGuaranteedPreSendCode &&
    !explicitRefundTrue &&
    /failed to fetch|networkerror|load failed|no funds were moved|temporarily unavailable/i.test(rawText);
  if (
    !bypassFastPathForPostSend &&
    incomingCode &&
    incomingStage &&
    rawText &&
    !HTML_DOC_RE.test(rawText) &&
    !rawText.includes("{") &&
    !/correlationId/i.test(rawText) &&
    !/\b1click\s+is\s+down\b/i.test(rawText)
  ) {
    return finalize({
      message: rawText.slice(0, 240),
      code: incomingCode,
      stage: incomingStage,
    });
  }

  // Preserve post-move recovery / settlement notice messages with strict stage="vault" even when passed as plain strings
  if (incomingCode === "CREDIT_PENDING" || /journaled for automatic recovery/i.test(rawText)) {
    return {
      message:
        rawText ||
        "On-chain sell succeeded, but private USDC credit is delayed while NEAR Intents recovers. Your credit is journaled for automatic recovery — do not retry.",
      code: "CREDIT_PENDING",
      stage: "vault",
    };
  }
  if (incomingCode === "SETTLEMENT_PENDING" || /tracked for automatic recovery/i.test(rawText)) {
    return {
      message:
        rawText ||
        "Settlement confirmation is delayed while NEAR Intents recovers. Your transaction is tracked for automatic recovery — do not retry.",
      code: "SETTLEMENT_PENDING",
      stage: "vault",
    };
  }
  if (/NEAR Intents private settlement is temporarily unavailable/i.test(rawText)) {
    if (paymentSent && !explicitRefundTrue) {
      return {
        message: POST_SEND_SETTLEMENT_INTERRUPTED_COPY,
        code: incomingCode ?? "SETTLEMENT_UNAVAILABLE",
        stage: "vault",
      };
    }
    return finalize({
      message: rawText.slice(0, 240),
      code: incomingCode ?? "SETTLEMENT_UNAVAILABLE",
      stage: "vault",
    });
  }

  // 0. Explicit refund confirmation vs explicit non-refunded failure (check BEFORE generic outage/route rules)
  if (explicitRefundFalse) {
    const cleanedNeg = cleanedRaw;
    const hasCheckHint = /check your|contact operator/i.test(cleanedNeg);
    return {
      message: (
        hasCheckHint
          ? cleanedNeg
          : `${cleanedNeg || "Trade failed and payment was not refunded."} Check your balance, positions, and wallet scan before retrying.`
      ).slice(0, 240),
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "solver",
    };
  }
  if (explicitRefundTrue) {
    const cleanedRef = cleanedRaw;
    return {
      message: (
        POSITIVE_REFUND_RE.test(cleanedRef)
          ? cleanedRef
          : "Trade failed — your payment was refunded. Check your balance before retrying."
      ).slice(0, 240),
      code: incomingCode ?? "REFUNDED",
      stage: incomingStage ?? "solver",
    };
  }

  // 1. Insufficient private USDC balance
  if (
    /(?:insufficient\s+(?:private\s+)?(?:usdc\s+)?balance|not enough\s+(?:private\s+)?(?:usdc|funds|balance)|intents\.far.*insufficient|balance\s+too\s+low)/i.test(
      rawText,
    ) &&
    !/on-chain\s+token\s+balance|INSUFFICIENT_SOLVER_FLOAT/i.test(rawText)
  ) {
    return {
      message: "Insufficient private USDC balance for this trade. Try a smaller amount or sell an existing position.",
      code: incomingCode ?? "INSUFFICIENT_BALANCE",
      stage: incomingStage ?? "vault",
    };
  }

  // 1b. Minimum sell size & user-input amount validation errors (BEFORE settlement unavailability)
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

  // 1c. Local pre-sign payment safety check (before signing/sending — never leak raw imt/hex tokens)
  if (
    /^(?:Local check refused|Intent attempts to move unexpected asset|Intent signer_id mismatch|Unexpected verifying_contract|Refusing non-transfer)/i.test(
      rawText,
    )
  ) {
    return {
      message: "Local payment safety check blocked an unexpected quote payload. No funds were moved — please try again.",
      code: incomingCode ?? "LOCAL_SAFETY_CHECK",
      stage: "vault",
    };
  }

  // 2. Upstream NEAR Intents / 1Click unavailable — strictly requires explicit code, Quoting-unavailable,
  //    or 1Click/intents.far context alongside 5xx / HTML / Cloudflare outage (never misclassifies DEX/RPC 5xx!)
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
    return {
      message: paymentSent ? POST_SEND_SETTLEMENT_INTERRUPTED_COPY : SETTLEMENT_UNAVAILABLE_COPY,
      code: "SETTLEMENT_UNAVAILABLE",
      stage: "vault",
    };
  }

  // 3. Browser network / offline / fetch failure
  if (
    /failed to fetch|networkerror|load failed|network request failed|err_connection|econnrefused/i.test(rawText)
  ) {
    return {
      message: paymentSent
        ? POST_SEND_UNCERTAIN_COPY
        : "Could not reach the BlindFill solver. Check your connection and try again — no funds were moved.",
      code: incomingCode ?? "NETWORK_ERROR",
      stage: incomingStage ?? "solver",
    };
  }

  // 4. Insufficient on-chain token balance in fresh wallet W
  if (/insufficient\s+(?:solana|base|robinhood|bnb|near)\s+on-chain\s+token\s+balance/i.test(rawText)) {
    return {
      message: "Insufficient token balance in your fresh wallet for this sell. Refresh and try a smaller amount.",
      code: incomingCode ?? "INSUFFICIENT_TOKEN_BALANCE",
      stage: incomingStage ?? "wallet",
    };
  }

  // 5. Auth, invite, swap cap, hourly rate limit, pause, withdraw lock
  if (/invalid invite/i.test(rawText)) {
    return {
      message: "Invalid invite code. Check your code and try again.",
      code: incomingCode ?? "INVALID_INVITE",
      stage: incomingStage ?? "auth",
    };
  }
  if (/valid demo session required|unauthorized demo session|invalid demo session|intents\.far auth failed/i.test(rawText)) {
    return {
      message: "Your demo session expired. Re-enter your invite code to continue.",
      code: incomingCode ?? "DEMO_AUTH_REQUIRED",
      stage: incomingStage ?? "auth",
    };
  }
  if (/solver paused|demo mode is (?:temporarily )?paused|paused by (?:operator|founder)/i.test(rawText)) {
    return finalize({
      message: "Trading is temporarily paused for maintenance. No funds were moved.",
      code: incomingCode ?? "DEMO_PAUSED",
      stage: incomingStage ?? "solver",
    });
  }
  if (/demo (?:per-)?swap cap/i.test(rawText)) {
    const capMatch = rawText.match(/\$(\d+(?:\.\d+)?)/);
    const capNote = capMatch ? ` ($${capMatch[1]} max)` : "";
    return {
      message: `Trade exceeds the demo swap limit${capNote}. Enter a smaller amount.`,
      code: incomingCode ?? "DEMO_SWAP_CAP",
      stage: incomingStage ?? "auth",
    };
  }
  if (/demo rate limit/i.test(rawText)) {
    return {
      message: "Demo hourly swap limit reached. Please try again shortly.",
      code: incomingCode ?? "DEMO_RATE_LIMIT",
      stage: incomingStage ?? "auth",
    };
  }
  if (/external withdrawals are locked/i.test(rawText)) {
    return {
      message: "External withdrawals are locked in Demo Mode.",
      code: incomingCode ?? "WITHDRAW_LOCKED",
      stage: incomingStage ?? "auth",
    };
  }

  // 6. Solver float rebalancing
  if (/INSUFFICIENT_SOLVER_FLOAT|auto-paused below float floor|float not initialized/i.test(rawText)) {
    return {
      message: "Solver float on this chain is temporarily rebalancing. Try another chain or retry in 1 minute.",
      code: incomingCode ?? "FLOAT_REBALANCING",
      stage: incomingStage ?? "solver",
    };
  }

  // 7. Quote expired
  if (/quote expired|unknown or expired (?:sell )?quote/i.test(rawText)) {
    return finalize({
      message: "Quote expired before execution. No funds were moved — please try again.",
      code: incomingCode ?? "QUOTE_EXPIRED",
      stage: incomingStage ?? "solver",
    });
  }

  // 8. Non-1Click DEX / RPC or solver gateway 5xx / Cloudflare HTML (NEVER claim "No funds were moved")
  if (hasUpstreamOutageSignal) {
    if (paymentSent) {
      return {
        message: POST_SEND_SETTLEMENT_INTERRUPTED_COPY,
        code: incomingCode ?? (DEX_OR_RPC_CONTEXT_RE.test(rawText) ? "DEX_ROUTE_UNAVAILABLE" : "SOLVER_ERROR"),
        stage: incomingStage ?? (DEX_OR_RPC_CONTEXT_RE.test(rawText) ? "dex" : "solver"),
      };
    }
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

  // 9. Thin pool / high price impact / no DEX route / slippage exceeded
  if (
    /NO_ROUTES_FOUND|no (?:liquid )?(?:dex )?route|could not find any route|price impact|insufficient liquidity|slippage|minAmountOut|minOut|proceeds mismatch|credit mismatch|simulation rejected|failed to build solana swap route|relay .* quote failed|jupiter .* (?:400|404)|exceeds max transaction size|reverted/i.test(
      rawText,
    )
  ) {
    return {
      message: "No liquid DEX route available at this size or slippage. Try a smaller amount or higher slippage.",
      code: incomingCode ?? "DEX_ROUTE_UNAVAILABLE",
      stage: incomingStage ?? "dex",
    };
  }

  // 10. RPC timeout / confirmation timeout
  if (
    errName === "TimeoutError" ||
    errName === "AbortError" ||
    /confirm timeout|timed?\s*out|timeout|aborterror|timeouterror|blockhash not found|block height exceeded|ETIMEDOUT|ECONNRESET|broadcast .* uncertain/i.test(
      rawText,
    )
  ) {
    return {
      message: paymentSent
        ? POST_SEND_TIMEOUT_COPY
        : "Network confirmation timed out. Check your positions before retrying.",
      code: incomingCode ?? "CHAIN_TIMEOUT",
      stage: incomingStage ?? "dex",
    };
  }

  // 11. Clean fallback stripping any raw JSON, HTML, correlationId, or stack traces
  const cleaned = stripRawMarkupAndJson(rawText);
  if (
    paymentSent &&
    (!cleaned ||
      cleaned.length < 4 ||
      /^HTTP\s+\d{3}$/i.test(cleaned) ||
      /^Unexpected (?:token|end of JSON)/i.test(cleaned))
  ) {
    return {
      message: POST_SEND_FALLBACK_COPY,
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "solver",
    };
  }
  if (!cleaned || cleaned.length < 4 || /^HTTP\s+\d{3}$/i.test(cleaned) || /^Unexpected token/i.test(cleaned)) {
    return {
      message: "Trade request could not be completed. No funds were moved — please try again.",
      code: incomingCode ?? "SOLVER_ERROR",
      stage: incomingStage ?? "solver",
    };
  }

  return finalize({
    message: cleaned.slice(0, 240),
    code: incomingCode,
    stage: incomingStage,
  });
}
