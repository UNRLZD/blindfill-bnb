import { describe, expect, it } from "vitest";
import {
  BNB_MAX_SAFE_OVERHEAD_USD,
  DEFAULT_BUY_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  MIN_SLIPPAGE_BPS,
  applySellFillToPosition,
  clampSlippageBps,
  computeEffectiveMaxBuyUsd,
  computeFittingStealthSplits,
  computeSellSliceRaw,
  formatSlippagePct,
  validateBnbQuoteOverhead,
  validateBuyRequest,
} from "../src/lib/limits";
import type { BnbPosition } from "../src/lib/types";

const BASE_POS: BnbPosition = {
  id: "fill_1",
  tokenAddress: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
  tokenSymbol: "CAKE",
  decimals: 18,
  walletIndex: 0,
  walletAddressW: "0x1111111111111111111111111111111111111111",
  walletPublicKeyW: "0x04" + "11".repeat(64),
  amountRaw: "1000000000000000000",
  initialAmountRaw: "1000000000000000000",
  usdSpent: 2,
  initialUsdSpent: 2,
  buyTxHash: "0x" + "aa".repeat(32),
  buyExplorerUrl: "https://bscscan.com/tx/0x" + "aa".repeat(32),
  solverChainAddress: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
  buyMs: 1200,
  openedAtMs: 1_700_000_000_000,
  sold: false,
  realizedUsd: 0,
};

describe("BNB trading limits and overhead guards", () => {
  it("allows up to 2% fee + $0.28 overhead on BNB buys and rejects inflated quotes", () => {
    expect(BNB_MAX_SAFE_OVERHEAD_USD).toBe(0.28);
    expect(validateBnbQuoteOverhead(1.18, 1.0, 10.0)).toEqual({ ok: true });
    expect(validateBnbQuoteOverhead(1.28, 1.0, 10.0)).toEqual({ ok: true });
    expect(validateBnbQuoteOverhead(1.5, 1.0, 10.0).ok).toBe(false);
    // Larger Private Beta ticket ($10 @ 1.50% buy fee + ~$0.18 gas dust = $10.33)
    expect(validateBnbQuoteOverhead(10.33, 10.0, 500.0)).toEqual({ ok: true });
    expect(validateBnbQuoteOverhead(10.75, 10.0, 500.0).ok).toBe(false);
    expect(validateBnbQuoteOverhead(5.5, 6.0, 5.0).ok).toBe(false);
    expect(validateBnbQuoteOverhead(Number.NaN, 1.0, 10.0).ok).toBe(false);
    expect(validateBnbQuoteOverhead(0, 1.0, 10.0).ok).toBe(false);
  });

  it("clamps and formats slippage bps within [50, 2500]", () => {
    expect(clampSlippageBps(10)).toBe(MIN_SLIPPAGE_BPS);
    expect(clampSlippageBps(9999)).toBe(MAX_SLIPPAGE_BPS);
    expect(clampSlippageBps(Number.NaN)).toBe(DEFAULT_BUY_SLIPPAGE_BPS);
    expect(formatSlippagePct(300)).toBe("3%");
    expect(formatSlippagePct(125)).toBe("1.25%");
  });

  it("computes effective max buy USD and validates direct vs stealth split requests", () => {
    const direct = computeEffectiveMaxBuyUsd({ maxSwapUsd: 10, farUsdc: 2.0, execMode: "direct" });
    expect(direct.cappedByBalance).toBe(true);
    expect(direct.effectiveMaxUsd).toBe(1.83);

    const split = computeEffectiveMaxBuyUsd({ maxSwapUsd: 10, farUsdc: 2.0, execMode: "split" });
    expect(split.effectiveMaxUsd).toBe(1.67);

    const unknownBal = computeEffectiveMaxBuyUsd({ maxSwapUsd: 10, farUsdc: null, execMode: "direct" });
    expect(unknownBal.effectiveMaxUsd).toBe(10);
    expect(unknownBal.cappedByBalance).toBe(false);

    expect(validateBuyRequest({ usdAmount: 0, maxSwapUsd: 10, farUsdc: 5, execMode: "direct" }).ok).toBe(false);
    expect(validateBuyRequest({ usdAmount: 0.5, maxSwapUsd: 10, farUsdc: 5, execMode: "split" }).ok).toBe(false);
    expect(validateBuyRequest({ usdAmount: 1.5, maxSwapUsd: 10, farUsdc: 2.0, execMode: "direct" })).toEqual({ ok: true });
    expect(validateBuyRequest({ usdAmount: 1.9, maxSwapUsd: 10, farUsdc: 2.0, execMode: "direct" }).ok).toBe(false);
    expect(validateBuyRequest({ usdAmount: 11, maxSwapUsd: 10, farUsdc: 20, execMode: "direct" }).ok).toBe(false);
  });

  it("fits stealth split count to available private USDC and BNB per-leg overhead", () => {
    expect(computeFittingStealthSplits({ totalUsd: 0.7, availableUsdc: 10 }).ok).toBe(false);
    expect(computeFittingStealthSplits({ totalUsd: 1.2, availableUsdc: 10 })).toEqual({ ok: true, maxSplits: 3 });
    expect(computeFittingStealthSplits({ totalUsd: 1.2, availableUsdc: 1.55 })).toEqual({ ok: true, maxSplits: 2 });
    expect(computeFittingStealthSplits({ totalUsd: 1.2, availableUsdc: 1.3 }).ok).toBe(false);
  });

  it("computes exact BigInt sell slices and updates partial/full position accounting", () => {
    const half = computeSellSliceRaw("1000000000000000001", 50);
    expect(half.sellRaw).toBe(500000000000000000n);
    expect(half.remainingRaw).toBe(500000000000000001n);
    expect(half.isFull).toBe(false);

    const p1 = applySellFillToPosition(BASE_POS, 50, {
      txHash: "0x" + "bb".repeat(32),
      explorerUrl: "https://bscscan.com/tx/0x" + "bb".repeat(32),
      settlementMs: 800,
      creditedUsd: 1.4,
    });
    expect(p1.isFull).toBe(false);
    expect(p1.updated.sold).toBe(false);
    expect(p1.updated.amountRaw).toBe("500000000000000000");
    expect(p1.updated.usdSpent).toBeCloseTo(1.0, 6);
    expect(p1.updated.creditedUsd).toBeCloseTo(1.4, 6);

    const p2 = applySellFillToPosition(p1.updated, 100, {
      txHash: "0x" + "cc".repeat(32),
      explorerUrl: "https://bscscan.com/tx/0x" + "cc".repeat(32),
      settlementMs: 700,
      creditedUsd: 1.6,
    });
    expect(p2.isFull).toBe(true);
    expect(p2.updated.sold).toBe(true);
    expect(p2.updated.amountRaw).toBe("0");
    expect(p2.updated.usdSpent).toBe(2);
    expect(p2.updated.realizedUsd).toBeCloseTo(3.0, 6);
  });
});
