import { describe, expect, it } from "vitest";
import type { AttestationReport } from "@unrlzd/blindfill";
import liveReportJson from "./fixtures/live-attestation.json";
import { evaluateLiveAttestation } from "../src/api";
import {
  PHALA_TRUST_CENTER_URL,
  PINNED_TDX_APP_ID,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR3,
} from "../src/lib/constants";
import { summarizeAttestationFailure } from "../src/lib/useVerifiedAttestation";
import { inspect } from "../src/proof/report";

const LIVE_REPORT = liveReportJson as AttestationReport;

function flipHexByte(hex: string, byteOffset: number, xor = 0xff): string {
  const clean = hex.replace(/^0x/i, "");
  const bytes = Uint8Array.from(clean.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
  bytes[byteOffset] = (bytes[byteOffset] ?? 0) ^ xor;
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function allChecksOk(ok: Record<"chip" | "closed" | "code" | "keys", boolean>): boolean {
  return ok.chip && ok.closed && ok.code && ok.keys;
}

describe("Real Intel-root TDX attestation verifier (inspect + evaluateLiveAttestation)", () => {
  it("passes ALL 4 checks on the real live attestation from solver.unrealized.trade", async () => {
    const evalRes = evaluateLiveAttestation(LIVE_REPORT);
    expect(evalRes.verified).toBe(true);
    expect(evalRes.mrtdMatches).toBe(true);
    expect(evalRes.composeMatches).toBe(true);
    expect(evalRes.rtmr3Matches).toBe(true);
    expect(evalRes.verificationUrl).toBe(PHALA_TRUST_CENTER_URL);

    const report = await inspect(LIVE_REPORT);
    expect(report.ok).toEqual({
      chip: true,
      closed: true,
      code: true,
      keys: true,
    });
    expect(report.mrtd).toBe(PINNED_TDX_MRTD);
    expect(report.rtmr3).toBe(PINNED_TDX_RTMR3);
    expect(report.bound).toBe(report.worked);
  });

  it("rejects dummy/forged rawQuoteHex even when all self-reported JSON fields match pins", async () => {
    const forged: AttestationReport = {
      ...LIVE_REPORT,
      rawQuoteHex: "aa".repeat(5010),
    };
    const report = await inspect(forged);
    expect(report.ok.chip).toBe(false);
    expect(report.ok.code).toBe(false);
    expect(report.ok.keys).toBe(false);
    expect(allChecksOk(report.ok)).toBe(false);
  });

  it("rejects tampered quote body, TD signature, QE signature, and PCK certificate bytes", async () => {
    // Flip a byte in quote header/body (covered by TD ECDSA signature)
    const badBody = await inspect({ ...LIVE_REPORT, rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 100) });
    expect(badBody.ok.chip).toBe(false);

    // Flip a byte in TD quote signature [636..700)
    const badTdSig = await inspect({ ...LIVE_REPORT, rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 640) });
    expect(badTdSig.ok.chip).toBe(false);

    // Flip a byte in QE report signature [1154..1218)
    const badQeSig = await inspect({ ...LIVE_REPORT, rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 1160) });
    expect(badQeSig.ok.chip).toBe(false);

    // Flip a byte in embedded PEM cert chain
    const badCert = await inspect({ ...LIVE_REPORT, rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 1500, 0x01) });
    expect(badCert.ok.chip).toBe(false);
  });

  it("rejects debug bit ON in tdAttributes, debug bit ON in qeReport, and non-zero trailing garbage", async () => {
    const tdDebug = await inspect({
      ...LIVE_REPORT,
      rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 168, 0x01),
    });
    expect(tdDebug.ok.closed).toBe(false);
    expect(tdDebug.ok.chip).toBe(false);

    const qeDebug = await inspect({
      ...LIVE_REPORT,
      rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 770 + 48, 0x02),
    });
    expect(qeDebug.ok.closed).toBe(false);
    expect(qeDebug.ok.chip).toBe(false);

    const trailingGarbage = await inspect({
      ...LIVE_REPORT,
      rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 5005, 0x42),
    });
    expect(trailingGarbage.ok.chip).toBe(false);
  });

  it("rejects tampered composeHash, appId, measurementSha384, RTMR3, mode, teeVerified, and reportDataHex", async () => {
    const badCompose = await inspect({ ...LIVE_REPORT, composeHash: "aa".repeat(32) });
    expect(badCompose.ok.code).toBe(false);

    const badAppId = await inspect({ ...LIVE_REPORT, appId: "00".repeat(20) });
    expect(badAppId.ok.code).toBe(false);

    const badMrtdMeta = await inspect({ ...LIVE_REPORT, measurementSha384: "ff".repeat(48) });
    expect(badMrtdMeta.ok.code).toBe(false);

    const badRtmr3Meta = await inspect({
      ...LIVE_REPORT,
      rtmrs: { ...LIVE_REPORT.rtmrs, rtmr3: "bb".repeat(48) },
    });
    expect(badRtmr3Meta.ok.code).toBe(false);

    for (const [label, offset, metaKey] of [
      ["rtmr0", 376, "rtmr0"],
      ["rtmr1", 424, "rtmr1"],
      ["rtmr2", 472, "rtmr2"],
    ] as const) {
      const badMeta = await inspect({
        ...LIVE_REPORT,
        rtmrs: { ...LIVE_REPORT.rtmrs, [metaKey]: "cc".repeat(48) },
      });
      expect(badMeta.ok.code, `${label} metadata`).toBe(false);
      const badQuote = await inspect({
        ...LIVE_REPORT,
        rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, offset, 0x01),
      });
      expect(badQuote.ok.code, `${label} quote byte`).toBe(false);
    }

    const migratableBit = await inspect({
      ...LIVE_REPORT,
      rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 171, 0x20),
    });
    expect(migratableBit.ok.closed).toBe(false);

    const badTlsBoundary = await inspect({
      ...LIVE_REPORT,
      tlsPubkeySha256: `${LIVE_REPORT.tlsPubkeySha256}${(LIVE_REPORT.solverFarId ?? "").slice(0, 2)}`,
      solverFarId: (LIVE_REPORT.solverFarId ?? "").slice(2),
    });
    expect(badTlsBoundary.ok.keys).toBe(false);

    const badMode = await inspect({ ...LIVE_REPORT, mode: "phase1-non-tee" });
    expect(badMode.ok.code).toBe(false);

    const badTeeFlag = await inspect({ ...LIVE_REPORT, teeVerified: false });
    expect(badTeeFlag.ok.code).toBe(false);

    const badReportDataMeta = await inspect({ ...LIVE_REPORT, reportDataHex: "00".repeat(64) });
    expect(badReportDataMeta.ok.keys).toBe(false);

    const badSolverFar = await inspect({ ...LIVE_REPORT, solverFarId: "00".repeat(32) });
    expect(badSolverFar.ok.keys).toBe(false);

    const badQuoteReportDataTail = await inspect({
      ...LIVE_REPORT,
      rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 605, 0x01),
    });
    expect(badQuoteReportDataTail.ok.keys).toBe(false);
    expect(badQuoteReportDataTail.ok.chip).toBe(false);
  });

  it("rejects expired or not-yet-valid PCK certificates", async () => {
    const farFuture = Date.UTC(2040, 0, 1);
    const expired = await (inspect as (a: AttestationReport, nowMs?: number) => Promise<Awaited<ReturnType<typeof inspect>>>)(
      LIVE_REPORT,
      farFuture,
    );
    expect(expired.ok.chip).toBe(false);

    const beforeIssued = Date.UTC(2020, 0, 1);
    const notYetValid = await (inspect as (a: AttestationReport, nowMs?: number) => Promise<Awaited<ReturnType<typeof inspect>>>)(
      LIVE_REPORT,
      beforeIssued,
    );
    expect(notYetValid.ok.chip).toBe(false);
  });

  it("rejects malformed/non-hex/truncated quotes without throwing", async () => {
    const nonHex = await inspect({ ...LIVE_REPORT, rawQuoteHex: "zz".repeat(5010) });
    expect(allChecksOk(nonHex.ok)).toBe(false);
    expect(nonHex.ok.chip).toBe(false);

    const oddLen = await inspect({ ...LIVE_REPORT, rawQuoteHex: "abc" });
    expect(allChecksOk(oddLen.ok)).toBe(false);

    const truncated = await inspect({ ...LIVE_REPORT, rawQuoteHex: LIVE_REPORT.rawQuoteHex!.slice(0, 400) });
    expect(allChecksOk(truncated.ok)).toBe(false);
    expect(truncated.ok.closed).toBe(false);
  });

  it("validates evaluateLiveAttestation pins and blocks non-Phala verificationUrl origins", () => {
    const badMrtd = evaluateLiveAttestation({ ...LIVE_REPORT, measurementSha384: "ff".repeat(48) });
    expect(badMrtd.verified).toBe(false);
    expect(badMrtd.mrtdMatches).toBe(false);

    const badCompose = evaluateLiveAttestation({ ...LIVE_REPORT, composeHash: "aa".repeat(32) });
    expect(badCompose.verified).toBe(false);
    expect(badCompose.composeMatches).toBe(false);

    const badRtmr3 = evaluateLiveAttestation({ ...LIVE_REPORT, rtmrs: { rtmr3: "bb".repeat(48) } });
    expect(badRtmr3.verified).toBe(false);
    expect(badRtmr3.rtmr3Matches).toBe(false);

    const missingRtmr3 = evaluateLiveAttestation({ ...LIVE_REPORT, rtmrs: null });
    expect(missingRtmr3.verified).toBe(false);

    const altRtmr3 = evaluateLiveAttestation({ ...LIVE_REPORT, rtmrs: { "3": PINNED_TDX_RTMR3 } });
    expect(altRtmr3.verified).toBe(true);
    expect(altRtmr3.rtmr3Matches).toBe(true);

    expect(PINNED_TDX_APP_ID).toBe("61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(PINNED_TDX_COMPOSE_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(PINNED_TDX_COMPOSE_HASH).toBe(LIVE_REPORT.composeHash);

    for (const url of [
      "https://trust.phala.com.evil.example/app/123",
      "http://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
      "javascript:alert(1)",
    ]) {
      expect(evaluateLiveAttestation({ ...LIVE_REPORT, verificationUrl: url }).verificationUrl, url).toBeNull();
    }
  });

  it("summarizes failure reasons accurately for every badge surface", async () => {
    expect(summarizeAttestationFailure(null, false)).toBe("Missing raw DCAP quote");
    expect(summarizeAttestationFailure(null, true)).toBe("Quote unreadable");

    const badSig = await inspect({ ...LIVE_REPORT, rawQuoteHex: flipHexByte(LIVE_REPORT.rawQuoteHex!, 640) });
    expect(summarizeAttestationFailure(badSig, true)).toBe("Hardware signature invalid");

    const badCompose = await inspect({ ...LIVE_REPORT, composeHash: "aa".repeat(32) });
    expect(summarizeAttestationFailure(badCompose, true)).toBe("Running code or release pin mismatch");

    const badKeys = await inspect({ ...LIVE_REPORT, solverFarId: "00".repeat(32) });
    expect(summarizeAttestationFailure(badKeys, true)).toBe("Bound key hash mismatch");
  });
});
