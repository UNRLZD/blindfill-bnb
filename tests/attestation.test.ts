import { describe, expect, it } from "vitest";
import type { AttestationReport } from "@unrlzd/blindfill";
import { bytesToHex, evaluateLiveAttestation } from "../src/lib/api";
import {
  PHALA_TRUST_CENTER_URL,
  PINNED_TDX_APP_ID,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR3,
} from "../src/lib/constants";

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

async function buildPinnedReport(overrides: Partial<AttestationReport> = {}): Promise<AttestationReport> {
  const tlsPubkeySha256 = "c902211857f722c8220df899d3a45937480ee9af1ed909013bd92bf2517a4809";
  const solverFarId = "2d39fe24bd5939b81ca7d4e290bc5ec842f175698c5aa1be965180e884281a70";
  const chainAddresses = {
    near: "87ea8fb0343f98d7ef9bd08bcd4e241c8b15821b46a91788b24c5f3ea12a6b6c",
    solana: "GLWAiWU726MQPCFGwZjFFGT2qADL39Wj2LJh6sSyBt6u",
    base: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
    robinhood: "0x9D5c87e2Ea18F5F2C7Cf509FDced53DE5536AD77",
    bnb: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
  } as const;
  const canonical = `near:${chainAddresses.near}|solana:${chainAddresses.solana}|base:${chainAddresses.base}|robinhood:${chainAddresses.robinhood}|bnb:${chainAddresses.bnb}`;
  const digest = await sha256Hex(`${tlsPubkeySha256}${solverFarId}${canonical}`);

  return {
    mode: "phase2-intel-tdx",
    teeVerified: true,
    measurementSha384: PINNED_TDX_MRTD,
    reportDataHex: `${digest}${"00".repeat(32)}`,
    tlsPubkeySha256,
    rawQuoteHex: "ab".repeat(5010),
    appId: PINNED_TDX_APP_ID,
    composeHash: PINNED_TDX_COMPOSE_HASH,
    verificationUrl: PHALA_TRUST_CENTER_URL,
    rtmrs: {
      rtmr0: "00".repeat(48),
      rtmr1: "11".repeat(48),
      rtmr2: "22".repeat(48),
      rtmr3: PINNED_TDX_RTMR3,
    },
    solverFarId,
    chainAddresses,
    disclosure: "Intel TDX Phala dstack enclave",
    ...overrides,
  };
}

describe("evaluateLiveAttestation", () => {
  it("accepts live pinned TDX report with rtmrs.rtmr3 or rtmrs['3']", async () => {
    const res = evaluateLiveAttestation(await buildPinnedReport());
    expect(res.isLiveTdx).toBe(true);
    expect(res.verified).toBe(true);
    expect(res.mrtdMatches).toBe(true);
    expect(res.composeMatches).toBe(true);
    expect(res.rtmr3Matches).toBe(true);
    expect(res.rtmr3Value).toBe(PINNED_TDX_RTMR3);
    expect(res.rawQuoteBytes).toBe(5010);
    expect(res.verificationUrl).toBe(PHALA_TRUST_CENTER_URL);

    const alt = evaluateLiveAttestation(await buildPinnedReport({ rtmrs: { "3": PINNED_TDX_RTMR3 } }));
    expect(alt.verified).toBe(true);
    expect(alt.rtmr3Matches).toBe(true);
  });

  it("rejects tampered MRTD, composeHash, RTMR3, and reportDataHex", async () => {
    const badMrtd = evaluateLiveAttestation(await buildPinnedReport({ measurementSha384: "ff".repeat(48) }));
    expect(badMrtd.verified).toBe(false);
    expect(badMrtd.mrtdMatches).toBe(false);

    const badCompose = evaluateLiveAttestation(await buildPinnedReport({ composeHash: "aa".repeat(32) }));
    expect(badCompose.verified).toBe(false);
    expect(badCompose.composeMatches).toBe(false);

    const badRtmr3 = evaluateLiveAttestation(await buildPinnedReport({ rtmrs: { rtmr3: "bb".repeat(48) } }));
    expect(badRtmr3.verified).toBe(false);
    expect(badRtmr3.rtmr3Matches).toBe(false);

    const missingRtmr3 = evaluateLiveAttestation(await buildPinnedReport({ rtmrs: null }));
    expect(missingRtmr3.verified).toBe(false);
    expect(missingRtmr3.rtmr3Matches).toBe(false);

    const badData = evaluateLiveAttestation(await buildPinnedReport({ reportDataHex: "00".repeat(64) }));
    expect(badData.verified).toBe(false);
  });

  it("rejects non-Phala verificationUrl origins and non-https schemes", async () => {
    const badUrls = [
      "https://trust.phala.com.evil.example/app/123",
      "http://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
      "javascript:alert(1)",
    ];
    for (const url of badUrls) {
      const res = evaluateLiveAttestation(await buildPinnedReport({ verificationUrl: url }));
      expect(res.verificationUrl, url).toBeNull();
    }
  });
});
