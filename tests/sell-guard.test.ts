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

describe("validateBnbSellSteps non-custodial sell guard", () => {
  it("accepts valid Four.meme TM2 approve + sell + dust sweep steps", () => {
    const res = validateBnbSellSteps({
      chainId: 56,
      tokenAddress: CAKE_CONTRACT,
      expectedSolverChainAddress: SOLVER_ADDR,
      receivedSolverChainAddress: SOLVER_ADDR.toLowerCase(),
      steps: [
        { stepId: "approve", to: CAKE_CONTRACT, value: "0", data: "0x095ea7b3" },
        { stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: "0x3e11741f" },
        { stepId: "sweep", to: SOLVER_ADDR, value: "350000000000000", data: "0x" },
      ],
    });
    expect(res).toEqual({ ok: true });
  });

  it("accepts allowlisted PancakeSwap v2, v3, and Relay v3 routers plus sweep-bonus", () => {
    for (const router of [PCS_V2_ROUTER, PCS_V3_SMART_ROUTER, RELAY_ROUTER_V3]) {
      const res = validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [
          { stepId: "swap", to: router, value: "0", data: "0x1234" },
          { stepId: "sweep-bonus", to: SOLVER_ADDR, value: "5000000000000000000", data: "" },
        ],
      });
      expect(res, router).toEqual({ ok: true });
    }
  });

  it("rejects wrong chainId and mismatched or missing solverChainAddress", () => {
    expect(
      validateBnbSellSteps({
        chainId: 8453,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: "0x3e11741f" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: EVIL_ADDR,
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: "0x3e11741f" }],
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: "",
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "0", data: "0x3e11741f" }],
      }).ok,
    ).toBe(false);
  });

  it("rejects empty or >5 step arrays and unallowlisted router targets", () => {
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [],
      }).ok,
    ).toBe(false);

    const sixSteps = Array.from({ length: 6 }, () => ({
      stepId: "sell",
      to: FOURMEME_MANAGER_V2,
      value: "0",
      data: "0x",
    }));
    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: sixSteps,
      }).ok,
    ).toBe(false);

    expect(
      validateBnbSellSteps({
        chainId: 56,
        tokenAddress: CAKE_CONTRACT,
        expectedSolverChainAddress: SOLVER_ADDR,
        receivedSolverChainAddress: SOLVER_ADDR,
        steps: [{ stepId: "sell", to: EVIL_ADDR, value: "0", data: "0x1234" }],
      }).ok,
    ).toBe(false);
  });

  it("rejects spoofed sweep target, sweep with calldata, sweep > 5 BNB, and non-sweep value > 0.0001 BNB", () => {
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
        steps: [{ stepId: "sell", to: FOURMEME_MANAGER_V2, value: "100000000000001", data: "0x3e11741f" }],
      }).ok,
    ).toBe(false);
  });
});
