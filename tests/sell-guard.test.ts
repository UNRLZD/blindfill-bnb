import { describe, expect, it } from "vitest";
import {
  FOURMEME_MANAGER_V2,
  PCS_V2_ROUTER,
  PCS_V3_SMART_ROUTER,
  RELAY_ROUTER_V3,
} from "../src/lib/constants";
import { validateBnbSellSteps } from "../src/lib/limits";

const SOLVER_ADDR = "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52";
const CAKE_CONTRACT = "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82";
const EVIL_ADDR = "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

function wordAddr(addr: string): string {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}
function wordUint(val: bigint): string {
  return val.toString(16).padStart(64, "0");
}
function encodeApprove(spender: string, amount: bigint): string {
  return `0x095ea7b3${wordAddr(spender)}${wordUint(amount)}`;
}
function encodeFourMemeSell(token: string, amount: bigint, minFunds: bigint): string {
  return `0x3e11741f${wordAddr(token)}${wordUint(amount)}${wordUint(minFunds)}`;
}
function encodePcsV2Sell(amountIn: bigint, amountOutMin: bigint, to: string): string {
  return `0x791ac947${wordUint(amountIn)}${wordUint(amountOutMin)}${wordUint(160n)}${wordAddr(to)}${wordUint(9999999999n)}`;
}
function padBytes(hexBody: string): string {
  const rem = hexBody.length % 64;
  return rem === 0 ? hexBody : hexBody + "0".repeat(64 - rem);
}
function encodePcsV3Multicall(tokenIn: string, amountIn: bigint, unwrapRecipient: string): string {
  const wbnb = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
  const routerThis = "0x0000000000000000000000000000000000000002";
  const swapCall =
    `04e45aaf${wordAddr(tokenIn)}${wordAddr(wbnb)}${wordUint(2500n)}${wordAddr(routerThis)}${wordUint(amountIn)}${wordUint(1n)}${wordUint(0n)}`;
  const unwrapCall = `49404b7c${wordUint(1n)}${wordAddr(unwrapRecipient)}`;
  const swapBytesLen = BigInt(swapCall.length / 2);
  const unwrapBytesLen = BigInt(unwrapCall.length / 2);
  const swapPadded = padBytes(swapCall);
  const unwrapPadded = padBytes(unwrapCall);
  const offset0 = 64n; // 2 * 32 bytes for element offsets
  const offset1 = offset0 + 32n + BigInt(swapPadded.length / 2);
  return (
    `0xac9650d8${wordUint(32n)}${wordUint(2n)}${wordUint(offset0)}${wordUint(offset1)}` +
    `${wordUint(swapBytesLen)}${swapPadded}${wordUint(unwrapBytesLen)}${unwrapPadded}`
  );
}

describe("validateBnbSellSteps non-custodial sell guard", () => {
  it("accepts valid Four.meme TM2 approve + sellToken + dust sweep steps", () => {
    const res = validateBnbSellSteps({
      chainId: 56,
      tokenAddress: CAKE_CONTRACT,
      expectedSolverChainAddress: SOLVER_ADDR,
      receivedSolverChainAddress: SOLVER_ADDR.toLowerCase(),
      maxApproveRaw: 1000n,
      steps: [
        { stepId: "approve", to: CAKE_CONTRACT, value: "0", data: encodeApprove(FOURMEME_MANAGER_V2, 1000n) },
        { stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: encodeFourMemeSell(CAKE_CONTRACT, 1000n, 1n) },
        { stepId: "sweep", to: SOLVER_ADDR, value: "350000000000000", data: "0x" },
      ],
    });
    expect(res).toEqual({ ok: true });
  });

  it("accepts allowlisted PancakeSwap v2, v3, and Relay v3 routers plus sweep-bonus", () => {
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 500n,
        steps: [
          { stepId: "approve", to: CAKE_CONTRACT, value: "0", data: encodeApprove(PCS_V2_ROUTER, 500n) },
          { stepId: "swap", to: PCS_V2_ROUTER, value: "0", data: encodePcsV2Sell(500n, 1n, SOLVER_ADDR) },
          { stepId: "sweep-bonus", to: SOLVER_ADDR, value: "5000000000000000000", data: "" },
        ],
      }),
    ).toEqual({ ok: true });

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 500n,
        steps: [
          {
            stepId: "swap",
            to: PCS_V3_SMART_ROUTER,
            value: "0",
            data: encodePcsV3Multicall(CAKE_CONTRACT, 500n, SOLVER_ADDR),
          },
        ],
      }),
    ).toEqual({ ok: true });

    // Rejects PancakeSwap V3 multicall when unwrapWETH9 recipient is spoofed to attacker
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 500n,
        steps: [
          {
            stepId: "swap",
            to: PCS_V3_SMART_ROUTER,
            value: "0",
            data: encodePcsV3Multicall(CAKE_CONTRACT, 500n, EVIL_ADDR),
          },
        ],
      }).ok,
    ).toBe(false);

    // Rejects bare/truncated PancakeSwap V3 multicall selector with no decoded inner calls
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "swap", to: PCS_V3_SMART_ROUTER, value: "0", data: "0xac9650d8" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "swap", to: RELAY_ROUTER_V3, value: "0", data: "0x1234" }],
      }),
    ).toEqual({ ok: true });
  });

  it("rejects transfer(attacker), approve(attacker), excessive approve, and spoofed router recipients (P0)", () => {
    // transfer(attacker, all) on token contract
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 1000n,
        steps: [{ stepId: "approve", to: CAKE_CONTRACT, value: "0", data: `0xa9059cbb${wordAddr(EVIL_ADDR)}${wordUint(1000n)}` }],
      }).ok,
    ).toBe(false);

    // approve(attacker)
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 1000n,
        steps: [{ stepId: "approve", to: CAKE_CONTRACT, value: "0", data: encodeApprove(EVIL_ADDR, 1000n) }],
      }).ok,
    ).toBe(false);

    // approve(router, > maxApproveRaw)
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 1000n,
        steps: [{ stepId: "approve", to: CAKE_CONTRACT, value: "0", data: encodeApprove(FOURMEME_MANAGER_V2, 1001n) }],
      }).ok,
    ).toBe(false);

    // PancakeSwap V2 recipient spoofed to EVIL_ADDR
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 500n,
        steps: [{ stepId: "swap", to: PCS_V2_ROUTER, value: "0", data: encodePcsV2Sell(500n, 1n, EVIL_ADDR) }],
      }).ok,
    ).toBe(false);

    // Four.meme sellToken targeting wrong token
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        maxApproveRaw: 1000n,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: encodeFourMemeSell(EVIL_ADDR, 1000n, 1n) }],
      }).ok,
    ).toBe(false);
  });

  it("rejects empty expectedSolverChainAddress, wrong chainId, and mismatched solverChainAddress", () => {
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: "",
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: encodeFourMemeSell(CAKE_CONTRACT, 1n, 1n) }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 8453,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: encodeFourMemeSell(CAKE_CONTRACT, 1n, 1n) }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: EVIL_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: encodeFourMemeSell(CAKE_CONTRACT, 1n, 1n) }],
      }).ok,
    ).toBe(false);
  });

  it("rejects duplicate sweep, spoofed sweep target, sweep with calldata, sweep > 5 BNB, and non-sweep value > 0.0001 BNB", () => {
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [
          { stepId: "sweep", to: SOLVER_ADDR, value: "100", data: "0x" },
          { stepId: "sweep", to: SOLVER_ADDR, value: "100", data: "0x" },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sweep", to: EVIL_ADDR, value: "100", data: "0x" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sweep", to: SOLVER_ADDR, value: "100", data: "0xabcdef" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sweep", to: SOLVER_ADDR, value: "5000000000000000001", data: "0x" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "100000000000001", data: encodeFourMemeSell(CAKE_CONTRACT, 1n, 1n) }],
      }).ok,
    ).toBe(false);
  });
});
