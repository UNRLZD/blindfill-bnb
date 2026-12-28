import { describe, expect, it } from "vitest";
import { formatUserError as formatErrPrimary, markPaymentSentError } from "../src/lib/formatError";
import { formatUserError as formatErrLib } from "../src/lib/format";

const IMPLEMENTATIONS = [
  ["src/lib/formatError.ts", formatErrPrimary],
  ["src/lib/format.ts", formatErrLib],
] as const;

describe.each(IMPLEMENTATIONS)("formatUserError (%s)", (_name, formatUserError) => {
  it("allows 'no funds were moved' on guaranteed pre-send failures", () => {
    const net = formatUserError(new Error("Failed to fetch"));
    expect(net.message.toLowerCase()).toContain("no funds were moved");

    const expired = formatUserError(new Error("Quote expired"));
    expect(expired.message.toLowerCase()).toContain("no funds were moved");
  });

  it("NEVER says 'no funds were moved' when connection drops or times out after payment was sent", () => {
    const postSendErrors = [
      Object.assign(new Error("Failed to fetch"), { paymentSent: true }),
      Object.assign(new Error("NetworkError when attempting to fetch resource."), { paymentSent: true }),
      Object.assign(new Error("Load failed"), { paymentSent: true }),
      Object.assign(new Error("Request timed out"), { name: "TimeoutError", paymentSent: true }),
      Object.assign(new Error("HTTP 502 Bad Gateway"), { status: 502, paymentSent: true }),
      Object.assign(new Error("Unexpected end of JSON input"), { paymentSent: true }),
      Object.assign(new Error("NEAR Intents private settlement is temporarily unavailable"), {
        code: "SETTLEMENT_UNAVAILABLE",
        status: 503,
        paymentSent: true,
      }),
    ];

    for (const err of postSendErrors) {
      const res = formatUserError(err);
      expect(res.message.toLowerCase(), err.message).not.toContain("no funds were moved");
      expect(res.message.toLowerCase(), err.message).toMatch(/balance|positions|wallet scan/);
      expect(res.message.toLowerCase(), err.message).toMatch(/before retrying|unknown/);
    }
  });

  it("preserves explicit solver-confirmed 'refunded' notices clearly", () => {
    const cases = [
      Object.assign(new Error("Swap reverted on BSC; your USDC payment was refunded."), {
        code: "REFUNDED",
        paymentSent: true,
      }),
      Object.assign(new Error("DEX fill failed after deposit — funds refunded automatically."), {
        paymentSent: true,
      }),
      new Error("Insufficient liquidity; payment refunded to intents.far."),
      Object.assign(new Error("Upstream 502 after swap failure, deposit refunded"), {
        status: 502,
        paymentSent: true,
      }),
    ];

    for (const err of cases) {
      const res = formatUserError(err);
      expect(res.message.toLowerCase(), err.message).toContain("refunded");
    }
  });

  it("does NOT claim refunded or no-funds-moved on explicit non-refunded failures", () => {
    const cases = [
      Object.assign(new Error("A crash after BUY_STARTED is not auto-refunded; contact operator."), {
        paymentSent: true,
      }),
      Object.assign(new Error("Fill failed and payment could not be refunded automatically."), {
        paymentSent: true,
      }),
    ];

    for (const err of cases) {
      const res = formatUserError(err);
      const lower = res.message.toLowerCase();
      expect(lower, err.message).not.toContain("no funds were moved");
      expect(lower, err.message).toMatch(/not (?:be )?(?:auto-)?refunded/);
    }
  });

  it("markPaymentSentError preserves solver code/stage/status while setting paymentSent=true", () => {
    const original = Object.assign(new Error("Failed to fetch"), {
      code: "NETWORK_ERROR",
      stage: "solver",
      status: 502,
    });
    const wrapped = markPaymentSentError(original);
    const res = formatUserError(wrapped);
    expect(res.code).toBe("NETWORK_ERROR");
    expect(res.stage).toBe("solver");
    expect(res.message.toLowerCase()).not.toContain("no funds were moved");
    expect(res.message.toLowerCase()).toContain("wallet scan");
  });

  it("blocks double-formatted 'No funds were moved' and false 'refunded':false JSON", () => {
    const doubleFormatted = markPaymentSentError(
      Object.assign(
        new Error("Trade request could not be completed. No funds were moved — please try again."),
        { code: "SOLVER_ERROR", stage: "solver", status: 500 },
      ),
    );
    expect(formatUserError(doubleFormatted).message.toLowerCase()).not.toContain("no funds were moved");

    const fakeRefundJson = new Error('HTTP 500: {"error":"fill failed","refunded":false}');
    expect(formatUserError(fakeRefundJson).message.toLowerCase()).not.toMatch(/was refunded/);
    expect(formatUserError(fakeRefundJson).code).not.toBe("REFUNDED");

    const delayedRefunds = new Error("Refunds are delayed");
    expect(formatUserError(delayedRefunds).code).not.toBe("REFUNDED");
  });

  it("sanitizes raw pre-sign local check errors and imt hashes so raw internal strings never spill in UI", () => {
    const res = formatUserError(
      new Error(
        'Local check refused unexpected token "imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a1234567890abcdef12:nep141:usdc" in private payment intent',
      ),
    );
    expect(res.code).toBe("LOCAL_SAFETY_CHECK");
    expect(res.stage).toBe("vault");
    expect(res.message).not.toContain("imt:");
    expect(res.message).toContain("No funds were moved");

    const strayHash = formatUserError(
      new Error("Unexpected upstream ref imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a1234567890abcdef12:foo"),
    );
    expect(strayHash.message).not.toContain("51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a");
  });
});
