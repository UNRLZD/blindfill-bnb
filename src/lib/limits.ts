import { ALLOWED_BNB_ROUTERS, BSC_CHAIN_ID } from "./constants";
import { isValidEvmAddress } from "./format";
import type { BnbPosition, ExecMode } from "./types";

export const BNB_LEG_OVERHEAD_USD = 0.16;
export const BNB_MAX_SAFE_OVERHEAD_USD = 0.28;
export const SPREAD_BUFFER_RATE = 0.0035;
export const MIN_STEALTH_SPLIT_USD = 0.8;
export const MIN_STEALTH_SLICE_USD = 0.4;

export const DEFAULT_BUY_SLIPPAGE_BPS = 300;
export const DEFAULT_SELL_SLIPPAGE_BPS = 500;
export const MIN_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 2500;
export const SLIPPAGE_PRESETS_BPS = [100, 300, 500, 1000] as const;

const MAX_NON_SWEEP_VALUE_WEI = 100_000_000_000_000n; // 0.0001 BNB
const MAX_SWEEP_VALUE_WEI = 5_000_000_000_000_000_000n; // 5 BNB
const MAX_BNB_SELL_STEPS = 5;
const SEL_ERC20_APPROVE = "0x095ea7b3";
const SEL_FOURMEME_SELL = "0x3e11741f";
const SEL_PCS_V2_SWAP_EXACT_TOKENS = "0x791ac947";
const SEL_PCS_V3_MULTICALL = "0xac9650d8";
const SEL_PCS_V3_EXACT_INPUT_SINGLE = "0x04e45aaf";
const SEL_PCS_V3_UNWRAP_WETH9 = "0x49404b7c";
const PCS_ROUTER_ADDRESS_THIS_LOWER = "0x0000000000000000000000000000000000000002";
const FOURMEME_TM2_LOWER = "0x5c952063c7fc8610ffdb798152d69f0b9550762b";
const PCS_V2_LOWER = "0x10ed43c718714eb63d5aa57b78b54704e256024e";
const PCS_V3_LOWER = "0x13f4ea83d0bd40e75c8222255bc855a974568dd4";

function decodeMulticallBytesArray(dataHex: string): string[] | null {
  if (!dataHex.startsWith(SEL_PCS_V3_MULTICALL)) return null;
  const body = dataHex.slice(10);
  if (body.length < 128 || body.length % 2 !== 0) return null;
  const readWord = (byteOffset: number): bigint | null => {
    const start = byteOffset * 2;
    if (start < 0 || start + 64 > body.length) return null;
    try {
      return BigInt(`0x${body.slice(start, start + 64)}`);
    } catch {
      return null;
    }
  };
  const arrOffset = readWord(0);
  if (arrOffset === null || arrOffset > 1024n) return null;
  const arrBase = Number(arrOffset);
  const countBig = readWord(arrBase);
  if (countBig === null || countBig < 1n || countBig > 4n) return null;
  const count = Number(countBig);
  const elemBase = arrBase + 32;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const relOffset = readWord(elemBase + i * 32);
    if (relOffset === null || relOffset > 8192n) return null;
    const itemPos = elemBase + Number(relOffset);
    const byteLenBig = readWord(itemPos);
    if (byteLenBig === null || byteLenBig > 4096n) return null;
    const byteLen = Number(byteLenBig);
    const dataStart = (itemPos + 32) * 2;
    const dataEnd = dataStart + byteLen * 2;
    if (dataEnd > body.length) return null;
    out.push(`0x${body.slice(dataStart, dataEnd)}`);
  }
  return out;
}

function wordToAddress(dataHex: string, wordIndex: number): string | null {
  const start = 10 + wordIndex * 64;
  if (dataHex.length < start + 64) return null;
  const word = dataHex.slice(start, start + 64);
  if (!/^0{24}[0-9a-f]{40}$/.test(word)) return null;
  return `0x${word.slice(24)}`;
}

function wordToBigInt(dataHex: string, wordIndex: number): bigint | null {
  const start = 10 + wordIndex * 64;
  if (dataHex.length < start + 64) return null;
  try {
    return BigInt(`0x${dataHex.slice(start, start + 64)}`);
  } catch {
    return null;
  }
}

export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface EffectiveMaxBuyResult {
  readonly effectiveMaxUsd: number;
  readonly cappedByBalance: boolean;
  readonly cappedBy: "balance" | "solver" | "session" | null;
  readonly overheadEstimateUsd: number;
}

export interface EvmSellStepLike {
  readonly stepId?: string;
  readonly to: string;
  readonly value: string;
  readonly data?: string;
}

export function clampSlippageBps(bps: number, fallback = DEFAULT_BUY_SLIPPAGE_BPS): number {
  if (!Number.isFinite(bps)) return fallback;
  return Math.round(Math.min(MAX_SLIPPAGE_BPS, Math.max(MIN_SLIPPAGE_BPS, bps)));
}

export function formatSlippagePct(bps: number): string {
  const pct = clampSlippageBps(bps) / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`;
}

export function computeEffectiveMaxBuyUsd(params: {
  readonly maxSwapUsd: number;
  readonly solverMaxInstantUsd?: number | null;
  readonly farUsdc: number | null;
  readonly execMode: ExecMode;
}): EffectiveMaxBuyResult {
  const safeMaxSwap = Number.isFinite(params.maxSwapUsd) && params.maxSwapUsd > 0 ? params.maxSwapUsd : 0;
  const hasSolverCap =
    typeof params.solverMaxInstantUsd === "number" &&
    Number.isFinite(params.solverMaxInstantUsd) &&
    params.solverMaxInstantUsd > 0;
  const solverCap = hasSolverCap ? params.solverMaxInstantUsd! : Number.POSITIVE_INFINITY;
  const legs = params.execMode === "split" ? 2 : 1;
  const fixedLegOverhead = legs * BNB_LEG_OVERHEAD_USD;

  let baseMax = Math.min(safeMaxSwap, solverCap);
  let baseCapSource: "solver" | "session" = hasSolverCap && solverCap < safeMaxSwap ? "solver" : "session";

  if (params.farUsdc === null || !Number.isFinite(params.farUsdc)) {
    return {
      effectiveMaxUsd: baseMax,
      cappedByBalance: false,
      cappedBy: baseMax < safeMaxSwap ? "solver" : baseMax > 0 ? baseCapSource : null,
      overheadEstimateUsd: Number((fixedLegOverhead + baseMax * SPREAD_BUFFER_RATE).toFixed(4)),
    };
  }

  const rawMax = (params.farUsdc - fixedLegOverhead) / (1 + SPREAD_BUFFER_RATE);
  const floored = Math.floor(Math.max(0, rawMax) * 100) / 100;
  const cappedByBalance = floored < baseMax;
  const effectiveMaxUsd = cappedByBalance ? floored : baseMax;

  return {
    effectiveMaxUsd,
    cappedByBalance,
    cappedBy: cappedByBalance ? "balance" : baseCapSource,
    overheadEstimateUsd: Number((fixedLegOverhead + effectiveMaxUsd * SPREAD_BUFFER_RATE).toFixed(4)),
  };
}

export function validateBuyRequest(params: {
  readonly usdAmount: number;
  readonly maxSwapUsd: number;
  readonly solverMaxInstantUsd?: number | null;
  readonly farUsdc: number | null;
  readonly execMode: ExecMode;
}): ValidationResult {
  const { usdAmount, maxSwapUsd, solverMaxInstantUsd, farUsdc, execMode } = params;
  if (!Number.isFinite(usdAmount) || usdAmount <= 0) {
    return { ok: false, reason: "Enter a positive USDC amount." };
  }

  const limits = computeEffectiveMaxBuyUsd({ maxSwapUsd, solverMaxInstantUsd, farUsdc, execMode });

  if (execMode === "split" && usdAmount < MIN_STEALTH_SPLIT_USD) {
    if (farUsdc !== null && Number.isFinite(farUsdc) && limits.effectiveMaxUsd < MIN_STEALTH_SPLIT_USD) {
      const neededMin = MIN_STEALTH_SPLIT_USD * (1 + SPREAD_BUFFER_RATE) + 2 * BNB_LEG_OVERHEAD_USD;
      return {
        ok: false,
        reason: `Not enough private USDC for Stealth Split: $${farUsdc.toFixed(2)} available (need ≈ $${neededMin.toFixed(2)} incl. refundable overhead). Try Direct mode.`,
      };
    }
    return { ok: false, reason: "Stealth Split requires at least $0.80" };
  }

  if (usdAmount > limits.effectiveMaxUsd + 1e-9) {
    if (limits.cappedBy === "balance" && farUsdc !== null) {
      return {
        ok: false,
        reason: `Not enough private USDC: $${farUsdc.toFixed(2)} available (max $${limits.effectiveMaxUsd.toFixed(2)} incl. refundable BNB gas overhead)`,
      };
    }
    if (limits.cappedBy === "solver") {
      return { ok: false, reason: `Live BNB float instant limit is $${limits.effectiveMaxUsd.toFixed(2)} per order.` };
    }
    return { ok: false, reason: `Max swap is $${maxSwapUsd.toFixed(2)} per order.` };
  }

  if (Number.isFinite(maxSwapUsd) && usdAmount > maxSwapUsd + 1e-9) {
    return { ok: false, reason: `Max swap is $${maxSwapUsd.toFixed(2)} per order.` };
  }

  return { ok: true };
}

export type StealthSplitFitResult =
  | { readonly ok: true; readonly maxSplits: number }
  | { readonly ok: false; readonly reason: string; readonly neededUsd?: number };

export function computeFittingStealthSplits(params: {
  readonly totalUsd: number;
  readonly availableUsdc?: number | null;
}): StealthSplitFitResult {
  if (!Number.isFinite(params.totalUsd) || params.totalUsd < MIN_STEALTH_SPLIT_USD) {
    return {
      ok: false,
      reason: "Stealth Split needs at least $0.80 ($0.40 minimum per slice)",
    };
  }
  const maxAllowedSplits = Math.min(3, Math.floor(params.totalUsd / MIN_STEALTH_SLICE_USD + 1e-9));
  if (maxAllowedSplits < 2) {
    return {
      ok: false,
      reason: "Stealth Split needs at least $0.80 ($0.40 minimum per slice)",
    };
  }

  const avail = params.availableUsdc;
  if (avail === null || avail === undefined || !Number.isFinite(avail)) {
    return { ok: true, maxSplits: maxAllowedSplits };
  }

  for (let k = maxAllowedSplits; k >= 2; k--) {
    const requiredUsd = params.totalUsd * (1 + SPREAD_BUFFER_RATE) + k * BNB_LEG_OVERHEAD_USD;
    if (requiredUsd <= avail + 0.005) {
      return { ok: true, maxSplits: k };
    }
  }

  const neededTwo = params.totalUsd * (1 + SPREAD_BUFFER_RATE) + 2 * BNB_LEG_OVERHEAD_USD;
  return {
    ok: false,
    neededUsd: neededTwo,
    reason: `Not enough private USDC for 2-wallet Stealth Split ($${avail.toFixed(2)} available, need ≈ $${neededTwo.toFixed(2)} incl. refundable overhead). Try a smaller amount or Direct mode.`,
  };
}

export function computeSellSliceRaw(
  amountRaw: string,
  pct: number,
): {
  readonly rawTotal: bigint;
  readonly sellRaw: bigint;
  readonly remainingRaw: bigint;
  readonly effectivePct: number;
  readonly isFull: boolean;
} {
  let rawTotal = 0n;
  try {
    rawTotal = BigInt(amountRaw || "0");
  } catch {
    rawTotal = 0n;
  }
  const safePct = Number.isFinite(pct) ? pct : 100;
  const effectivePct = Math.max(1, Math.min(100, Math.round(safePct)));
  if (rawTotal <= 0n) {
    return { rawTotal: 0n, sellRaw: 0n, remainingRaw: 0n, effectivePct, isFull: true };
  }
  const sellRaw = effectivePct >= 100 ? rawTotal : (rawTotal * BigInt(effectivePct)) / 100n;
  const remainingRaw = rawTotal - sellRaw;
  const isFull = effectivePct >= 100 || remainingRaw <= 0n;
  return { rawTotal, sellRaw, remainingRaw: isFull ? 0n : remainingRaw, effectivePct, isFull };
}

export function applySellFillToPosition(
  pos: BnbPosition,
  pct: number,
  fill: {
    readonly txHash: string;
    readonly explorerUrl: string;
    readonly settlementMs: number;
    readonly creditedUsd?: number;
  },
): { readonly updated: BnbPosition; readonly isFull: boolean; readonly effectivePct: number } {
  const { rawTotal, remainingRaw, effectivePct, isFull } = computeSellSliceRaw(pos.amountRaw, pct);
  const addedCredited = Number.isFinite(fill.creditedUsd) ? (fill.creditedUsd ?? 0) : 0;
  const prevCredited = pos.creditedUsd ?? 0;
  const prevRealized = pos.realizedUsd ?? prevCredited;
  const initialUsdSpent = pos.initialUsdSpent ?? pos.usdSpent;
  const initialAmountRaw = pos.initialAmountRaw ?? pos.amountRaw;

  if (isFull) {
    return {
      isFull: true,
      effectivePct,
      updated: {
        ...pos,
        initialUsdSpent,
        initialAmountRaw,
        amountRaw: "0",
        usdSpent: initialUsdSpent,
        sold: true,
        sellTxHash: fill.txHash,
        sellExplorerUrl: fill.explorerUrl,
        sellMs: fill.settlementMs,
        creditedUsd: prevCredited + addedCredited,
        realizedUsd: prevRealized + addedCredited,
      },
    };
  }

  const keptRatio = rawTotal > 0n ? Number(remainingRaw) / Number(rawTotal) : Math.max(0, 1 - effectivePct / 100);
  const remainingCostUsd = Math.max(0, pos.usdSpent * keptRatio);

  return {
    isFull: false,
    effectivePct,
    updated: {
      ...pos,
      initialUsdSpent,
      initialAmountRaw,
      amountRaw: remainingRaw.toString(),
      usdSpent: remainingCostUsd,
      sold: false,
      sellTxHash: fill.txHash,
      sellExplorerUrl: fill.explorerUrl,
      sellMs: fill.settlementMs,
      creditedUsd: prevCredited + addedCredited,
      realizedUsd: prevRealized + addedCredited,
    },
  };
}

/**
 * Verifies a BNB buy quote's total USDC cost stays within
 * `min(requestedUsd, maxSwapUsd) * 1.02 + $0.28`.
 * Allows ~$0.18 refundable BNB gas dust (0.00035 BNB) plus up to 1.50% buy fee and spread
 * across both small judge demo swaps ($1-$2) and larger private beta tickets ($10+).
 */
export function validateBnbQuoteOverhead(
  quotePayAmountUsd: number,
  requestedUsd: number,
  maxSwapUsd: number,
): ValidationResult {
  if (
    !Number.isFinite(quotePayAmountUsd) ||
    !Number.isFinite(requestedUsd) ||
    !Number.isFinite(maxSwapUsd) ||
    quotePayAmountUsd <= 0 ||
    requestedUsd <= 0 ||
    maxSwapUsd <= 0
  ) {
    return { ok: false, reason: "Quote contains invalid USD amounts." };
  }
  const safeBaseUsd = Math.min(requestedUsd, maxSwapUsd);
  const maxSafePayUsd = safeBaseUsd * 1.02 + BNB_MAX_SAFE_OVERHEAD_USD;
  if (quotePayAmountUsd > maxSafePayUsd + 1e-9) {
    return {
      ok: false,
      reason: `Quote payAmount $${quotePayAmountUsd.toFixed(3)} exceeds safe BNB cap $${maxSafePayUsd.toFixed(3)}`,
    };
  }
  return { ok: true };
}

/**
 * Strict non-custodial client-side guard executed before signing any BNB sell step locally:
 * - solverChainAddress must match attested position solver address (if non-empty)
 * - chainId must equal 56 (BSC Mainnet)
 * - step count must be 1..5
 * - sweep / sweep-bonus steps must target receivedSolverChainAddress with empty/`0x` data and <= 5 BNB
 * - non-sweep steps must send <= 0.0001 BNB and target either tokenAddress or an allowlisted BNB router
 */
export function validateBnbSellSteps(params: {
  readonly chainId: number;
  readonly tokenAddress: string;
  readonly expectedSolverChainAddress?: string;
  readonly receivedSolverChainAddress?: string;
  readonly maxApproveRaw?: bigint;
  readonly steps: readonly EvmSellStepLike[];
}): ValidationResult {
  const expectedSolver = params.expectedSolverChainAddress?.trim().toLowerCase() ?? "";
  const receivedSolver = params.receivedSolverChainAddress?.trim().toLowerCase() ?? "";

  if (!isValidEvmAddress(expectedSolver) || !isValidEvmAddress(receivedSolver) || receivedSolver !== expectedSolver) {
    return {
      ok: false,
      reason: `Refusing BNB sell with solverChainAddress "${params.receivedSolverChainAddress ?? ""}" != attested position solver "${params.expectedSolverChainAddress ?? ""}"`,
    };
  }

  if (params.chainId !== BSC_CHAIN_ID) {
    return { ok: false, reason: `Refusing BNB sell with unexpected chainId ${params.chainId} (expected 56)` };
  }

  if (!Array.isArray(params.steps) || params.steps.length === 0 || params.steps.length > MAX_BNB_SELL_STEPS) {
    return {
      ok: false,
      reason: `Refusing BNB sell with unexpected step count ${Array.isArray(params.steps) ? params.steps.length : 0}`,
    };
  }

  const tokenLower = params.tokenAddress.trim().toLowerCase();
  if (!isValidEvmAddress(tokenLower)) {
    return { ok: false, reason: `Refusing BNB sell for invalid token address ${params.tokenAddress}` };
  }

  let primarySweepCount = 0;
  let bonusSweepCount = 0;

  for (const step of params.steps) {
    let val: bigint;
    try {
      val = BigInt(step.value);
    } catch {
      return { ok: false, reason: `Refusing BNB sell step with invalid value "${step.value}"` };
    }
    if (val < 0n) {
      return { ok: false, reason: `Refusing BNB sell step with negative value "${step.value}"` };
    }

    const targetLower = typeof step.to === "string" ? step.to.trim().toLowerCase() : "";
    if (!isValidEvmAddress(targetLower)) {
      return { ok: false, reason: `Refusing BNB sell step targeting invalid address "${step.to}"` };
    }

    const dataLower = (step.data ?? "0x").trim().toLowerCase();
    const isSweep = step.stepId === "sweep" || step.stepId === "sweep-bonus";

    if (isSweep) {
      if (step.stepId === "sweep") {
        primarySweepCount += 1;
        if (primarySweepCount > 1) return { ok: false, reason: "Refusing BNB sell with duplicate sweep step" };
      } else {
        bonusSweepCount += 1;
        if (bonusSweepCount > 2) return { ok: false, reason: "Refusing BNB sell with excessive sweep-bonus steps" };
      }
      if (targetLower !== receivedSolver) {
        return { ok: false, reason: `Refusing unverified BNB sweep step to ${step.to}` };
      }
      if (dataLower !== "" && dataLower !== "0x") {
        return { ok: false, reason: "Refusing BNB sweep step containing calldata" };
      }
      if (val > MAX_SWEEP_VALUE_WEI) {
        return { ok: false, reason: `Refusing BNB sweep step exceeding 5 BNB limit (${step.value})` };
      }
      continue;
    }

    if (val > MAX_NON_SWEEP_VALUE_WEI) {
      return { ok: false, reason: `Refusing BNB sell step with unexpectedly large value ${step.value}` };
    }

    const selector = dataLower.slice(0, 10);
    if (targetLower === tokenLower) {
      if (selector !== SEL_ERC20_APPROVE) {
        return { ok: false, reason: `Refusing non-approve call (${selector || "empty"}) on token contract` };
      }
      const spender = wordToAddress(dataLower, 0);
      const approveAmt = wordToBigInt(dataLower, 1);
      if (!spender || !ALLOWED_BNB_ROUTERS.has(spender)) {
        return { ok: false, reason: `Refusing ERC-20 approve to unallowlisted spender ${spender ?? "invalid"}` };
      }
      if (approveAmt === null || (params.maxApproveRaw !== undefined && approveAmt > params.maxApproveRaw)) {
        return { ok: false, reason: "Refusing ERC-20 approve exceeding requested sell amount" };
      }
      continue;
    }

    if (!ALLOWED_BNB_ROUTERS.has(targetLower)) {
      return { ok: false, reason: `Refusing BNB sell step targeting unallowlisted contract ${step.to}` };
    }

    if (targetLower === FOURMEME_TM2_LOWER) {
      if (selector !== SEL_FOURMEME_SELL) {
        return { ok: false, reason: `Refusing unexpected Four.meme selector ${selector}` };
      }
      const sellTok = wordToAddress(dataLower, 0);
      const sellAmt = wordToBigInt(dataLower, 1);
      if (sellTok !== tokenLower || sellAmt === null || (params.maxApproveRaw !== undefined && sellAmt > params.maxApproveRaw)) {
        return { ok: false, reason: "Refusing Four.meme sellToken targeting mismatched token or amount" };
      }
      continue;
    }

    if (targetLower === PCS_V2_LOWER) {
      if (selector !== SEL_PCS_V2_SWAP_EXACT_TOKENS) {
        return { ok: false, reason: `Refusing unexpected PancakeSwap V2 selector ${selector}` };
      }
      const sellAmt = wordToBigInt(dataLower, 0);
      const recipient = wordToAddress(dataLower, 3);
      if (recipient !== receivedSolver) {
        return { ok: false, reason: `Refusing PancakeSwap V2 swap recipient ${recipient ?? "invalid"} != solver` };
      }
      if (sellAmt === null || (params.maxApproveRaw !== undefined && sellAmt > params.maxApproveRaw)) {
        return { ok: false, reason: "Refusing PancakeSwap V2 swap exceeding requested sell amount" };
      }
      continue;
    }

    if (targetLower === PCS_V3_LOWER) {
      if (selector !== SEL_PCS_V3_MULTICALL) {
        return { ok: false, reason: `Refusing unexpected PancakeSwap V3 selector ${selector}` };
      }
      const calls = decodeMulticallBytesArray(dataLower);
      if (!calls || calls.length !== 2) {
        return { ok: false, reason: "Refusing PancakeSwap V3 multicall with unexpected subcall structure" };
      }
      const [swapCall, unwrapCall] = calls;
      if (!swapCall || !unwrapCall) {
        return { ok: false, reason: "Refusing malformed PancakeSwap V3 multicall" };
      }
      if (swapCall.slice(0, 10) !== SEL_PCS_V3_EXACT_INPUT_SINGLE) {
        return { ok: false, reason: `Refusing PancakeSwap V3 subcall 0 selector ${swapCall.slice(0, 10)}` };
      }
      const v3TokenIn = wordToAddress(swapCall, 0);
      const v3SwapRecipient = wordToAddress(swapCall, 3);
      const v3AmountIn = wordToBigInt(swapCall, 4);
      if (v3TokenIn !== tokenLower) {
        return { ok: false, reason: `Refusing PancakeSwap V3 exactInputSingle tokenIn ${v3TokenIn ?? "invalid"}` };
      }
      if (v3SwapRecipient !== PCS_ROUTER_ADDRESS_THIS_LOWER && v3SwapRecipient !== receivedSolver) {
        return { ok: false, reason: `Refusing PancakeSwap V3 exactInputSingle recipient ${v3SwapRecipient ?? "invalid"}` };
      }
      if (v3AmountIn === null || (params.maxApproveRaw !== undefined && v3AmountIn > params.maxApproveRaw)) {
        return { ok: false, reason: "Refusing PancakeSwap V3 swap exceeding requested sell amount" };
      }
      if (unwrapCall.slice(0, 10) !== SEL_PCS_V3_UNWRAP_WETH9) {
        return { ok: false, reason: `Refusing PancakeSwap V3 subcall 1 selector ${unwrapCall.slice(0, 10)}` };
      }
      const unwrapRecipient = wordToAddress(unwrapCall, 1);
      if (unwrapRecipient !== receivedSolver) {
        return { ok: false, reason: `Refusing PancakeSwap V3 unwrapWETH9 recipient ${unwrapRecipient ?? "invalid"} != solver` };
      }
      continue;
    }
  }

  return { ok: true };
}
