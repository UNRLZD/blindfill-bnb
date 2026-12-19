import { afterEach, describe, expect, it, vi } from "vitest";
import { b58Decode, deriveFarAccount, deriveFreshWallet } from "@unrlzd/blindfill";
import {
  bytesToHex,
  executePrivateBuy,
  fetchBnbTokens,
  hexToBytes,
  loginBetaInvite,
  loginDemoInvite,
  lookupBep20Token,
  scanBnbWallets,
} from "../src/lib/api";
import { FAR_USDC, FOURMEME_MANAGER_V2 } from "../src/lib/constants";
import { formatPriceUsd, formatTokenRaw, formatUserError, isValidEvmAddress } from "../src/lib/format";
import { buildRecoveryKitJson } from "../src/lib/storage";
import type { BnbToken } from "../src/lib/types";

function encodeAbiString(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const offset = "0".repeat(62) + "20";
  const len = bytes.length.toString(16).padStart(64, "0");
  const dataHex = bytesToHex(bytes).padEnd(Math.ceil(bytes.length / 32) * 64, "0");
  return `0x${offset}${len}${dataHex}`;
}

function encodeFourMemeInfo(opts: {
  version: bigint;
  manager: string;
  quote: string;
  funds: bigint;
  maxFunds: bigint;
  liquidityAdded: boolean;
}): string {
  const w = (n: bigint) => n.toString(16).padStart(64, "0");
  const addrWord = (a: string) => a.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
  const words = [
    w(opts.version),
    addrWord(opts.manager),
    addrWord(opts.quote),
    w(0n),
    w(100n),
    w(0n),
    w(0n),
    w(0n),
    w(0n),
    w(opts.funds),
    w(opts.maxFunds),
    w(opts.liquidityAdded ? 1n : 0n),
  ];
  return `0x${words.join("")}`;
}

async function verifyEd25519Raw(pubKeyB58: string, message: string, sigPrefixed: string): Promise<boolean> {
  const pubRaw = b58Decode(pubKeyB58.replace(/^ed25519:/, ""));
  const sigRaw = b58Decode(sigPrefixed.replace(/^ed25519:/, ""));
  const spkiPrefix = hexToBytes("302a300506032b6570032100");
  const spki = new Uint8Array(spkiPrefix.length + pubRaw.length);
  spki.set(spkiPrefix, 0);
  spki.set(pubRaw, spkiPrefix.length);
  const key = await globalThis.crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
  const msgBytes = new TextEncoder().encode(message);
  return globalThis.crypto.subtle.verify({ name: "Ed25519" }, key, sigRaw as BufferSource, msgBytes);
}

describe("BlindFill BNB API & client cryptography", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("filters /v1/tokens strictly to chain==='bnb' and preserves bondingProgressPct", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          tokens: [
            { chain: "solana", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", decimals: 6, priceUsd: 0.5, liquidityUsd: 100000, venue: "Jupiter", verifiedPool: true },
            { chain: "bnb", address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82", symbol: "CAKE", name: "PancakeSwap", decimals: 18, priceUsd: 1.47, liquidityUsd: 17000000, venue: "PancakeSwap", verifiedPool: true },
            { chain: "bnb", address: "0x1234567890123456789012345678901234567890", symbol: "MEME", name: "FourMeme", decimals: 18, priceUsd: 0.0001, liquidityUsd: 20000, venue: "Four.meme", verifiedPool: true, bondingProgressPct: 72.5 },
            { chain: "base", address: "0x940181a94a35a4569e4529a3cdfb74e38fd98631", symbol: "AERO", name: "Aerodrome", decimals: 18, priceUsd: 1.2, liquidityUsd: 500000, venue: "Aerodrome", verifiedPool: true },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const tokens = await fetchBnbTokens();
    expect(tokens).toHaveLength(2);
    expect(tokens.every((t) => t.chain === "bnb" && t.executable)).toBe(true);
    expect(tokens[1]?.bondingProgressPct).toBe(72.5);
  });

  it("returns catalog hits immediately and falls back to read-only Four.meme RPC + DexScreener for pasted BEP-20", async () => {
    const catalog: BnbToken[] = [
      {
        chain: "bnb",
        address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
        symbol: "CAKE",
        name: "PancakeSwap",
        decimals: 18,
        venue: "PancakeSwap",
        verifiedPool: true,
        priceUsd: 1.5,
        liquidityUsd: 1000000,
        executable: true,
      },
    ];
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const hit = await lookupBep20Token("0x0E09FaBB73Bd3ade0a17ECC321fD13a19e81CE82", catalog);
    expect(hit?.symbol).toBe("CAKE");
    expect(hit?.executable).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    const customAddr = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    fetchSpy.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("dexscreener.com")) {
        return new Response(
          JSON.stringify({
            pairs: [
              {
                chainId: "bsc",
                dexId: "fourmeme",
                baseToken: { address: customAddr, symbol: "TST", name: "Test Meme" },
                priceUsd: "0.00042",
                liquidity: { usd: 15000 },
                volume: { h24: 48000 },
                marketCap: 420000,
                priceChange: { m5: 5.5, h24: 24.1 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { params: Array<{ data: string }> };
      const data = body.params[0]?.data ?? "";
      let result = "0x";
      if (data === "0x95d89b41") result = encodeAbiString("TST");
      else if (data === "0x06fdde03") result = encodeAbiString("Test Meme");
      else if (data === "0x313ce567") result = `0x${(18).toString(16).padStart(64, "0")}`;
      else if (data.startsWith("0x1f69565f")) {
        result = encodeFourMemeInfo({
          version: 2n,
          manager: FOURMEME_MANAGER_V2,
          quote: "0x0000000000000000000000000000000000000000",
          funds: 600n,
          maxFunds: 1000n,
          liquidityAdded: false,
        });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
    });

    const found = await lookupBep20Token(customAddr, catalog);
    expect(found).not.toBeNull();
    expect(found?.chain).toBe("bnb");
    expect(found?.symbol).toBe("TST");
    expect(found?.venue).toBe("Four.meme");
    expect(found?.bondingProgressPct).toBe(60);
    expect(found?.executable).toBe(false);
    expect(found?.isCustomLookup).toBe(true);
    expect(found?.priceUsd).toBeCloseTo(0.00042, 8);
  });

  it("never sends local rootHex in loginDemoInvite", async () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    let sentBody = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sentBody = String(init?.body ?? "");
      const parsed = JSON.parse(sentBody) as { clientFarAccountId: string };
      return new Response(
        JSON.stringify({
          sessionToken: "sess_demo_1",
          inviteId: "inv_1",
          farAccountId: parsed.clientFarAccountId,
          budgetCapUsd: 4,
          maxSwapUsd: 2,
          remainingUsd: 4,
        }),
        { status: 200 },
      );
    });

    const session = await loginDemoInvite("DEMO-TEST-CODE", storage);
    expect(session.mode).toBe("demo_code");
    expect(session.rootHex).toMatch(/^[0-9a-f]{64}$/);
    expect(sentBody).not.toContain(session.rootHex);
    expect(sentBody).not.toContain("disposableRootHex");
    expect(session.farAccountId).toBe(deriveFarAccount(hexToBytes(session.rootHex)).account.accountId);
  });

  it("supports legacy 128-hex server-issued demo codes after verifying farAccountId", async () => {
    const legacyRoot = "ab".repeat(64);
    const legacyFar = deriveFarAccount(hexToBytes(legacyRoot)).account.accountId;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          sessionToken: "sess_demo_legacy",
          inviteId: "inv_legacy",
          disposableRootHex: legacyRoot,
          farAccountId: legacyFar,
          budgetCapUsd: 10,
          maxSwapUsd: 5,
          remainingUsd: 0,
        }),
        { status: 200 },
      ),
    );
    const session = await loginDemoInvite("LEGACY-DEMO-CODE", null);
    expect(session.rootHex).toBe(legacyRoot);
    expect(session.farAccountId).toBe(legacyFar);
    expect(session.maxSwapUsd).toBe(5);
  });

  it("signs beta auth challenge with valid Ed25519 signature and never transmits rootHex", async () => {
    const rootHex = "42".repeat(32);
    const expectedFar = deriveFarAccount(hexToBytes(rootHex));
    const challenge = `blindfill-beta-auth:v1:beta-abc:${expectedFar.account.accountId}:${"ab".repeat(32)}:${Date.now() + 60_000}`;
    let challengeBody = "";
    let verifyBody = "";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/beta/challenge")) {
        challengeBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            challengeId: "chl_123",
            inviteId: "beta-abc",
            farAccountId: expectedFar.account.accountId,
            challenge,
            expiresAtMs: Date.now() + 60_000,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/beta/verify")) {
        verifyBody = String(init?.body ?? "");
        const parsed = JSON.parse(verifyBody) as { challengeId: string; signature: string };
        expect(parsed.challengeId).toBe("chl_123");
        expect(await verifyEd25519Raw(expectedFar.account.publicKey, challenge, parsed.signature)).toBe(true);
        return new Response(
          JSON.stringify({
            sessionToken: "sess_beta_99",
            inviteId: "beta-abc",
            farAccountId: expectedFar.account.accountId,
            maxSwapUsd: 250,
            isFoundingBeta: true,
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const session = await loginBetaInvite("BETA-CODE-XYZ", rootHex);
    expect(session.mode).toBe("beta_invite");
    expect(session.isFoundingBeta).toBe(true);
    expect(session.maxSwapUsd).toBe(250);
    expect("disposableRootHex" in session).toBe(false);
    expect(challengeBody).not.toContain(rootHex);
    expect(verifyBody).not.toContain(rootHex);
  });

  it("refuses JSON or transfer-intent payloads passed as a beta login challenge (P0)", async () => {
    const rootHex = "42".repeat(32);
    const expectedFar = deriveFarAccount(hexToBytes(rootHex));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          challengeId: "chl_evil",
          inviteId: "beta-abc",
          farAccountId: expectedFar.account.accountId,
          challenge: JSON.stringify({ verifying_contract: "intents.far", intents: [{ intent: "transfer" }] }),
          expiresAtMs: Date.now() + 60_000,
        }),
        { status: 200 },
      ),
    );
    await expect(loginBetaInvite("BETA-CODE-XYZ", rootHex)).rejects.toThrow(/challenge/i);
  });

  it("injects x-beta-token header on BlindFillClient quote and fill calls under @unrlzd/blindfill 0.2.0", async () => {
    const rootHex = "55".repeat(32);
    const far = deriveFarAccount(hexToBytes(rootHex));
    const w0 = deriveFreshWallet(hexToBytes(rootHex), "bnb", 0);
    const depAddr = "dep_solver_123";
    const payAmount = "1195000";
    const unsignedPayload = JSON.stringify({
      signer_id: far.account.accountId,
      verifying_contract: "intents.far",
      deadline: new Date(Date.now() + 600_000).toISOString(),
      intents: [{ intent: "transfer", receiver_id: depAddr, tokens: { [FAR_USDC]: payAmount } }],
    });

    const seenAuth: Array<{ url: string; beta: string | null; demo: string | null }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      if (url.endsWith("/v1/quote") || url.endsWith("/v1/fill")) {
        seenAuth.push({ url, beta: hdrs.get("x-beta-token"), demo: hdrs.get("x-demo-token") });
      }
      if (url.endsWith("/v1/rpc-proxy/bnb")) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x0" }), { status: 200 });
      }
      if (url.includes("api.dexscreener.com")) {
        return new Response(
          JSON.stringify({
            pairs: [
              {
                chainId: "bsc",
                baseToken: { address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82" },
                priceUsd: "1.0",
                liquidity: { usd: 500_000 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/quote")) {
        return new Response(
          JSON.stringify({
            quoteId: "q_bnb_1",
            chain: "bnb",
            side: "buy",
            tokenIn: FAR_USDC,
            tokenOut: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
            solverFarId: "solver_far",
            solverChainAddress: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
            payAsset: FAR_USDC,
            payAmount,
            payAmountUsd: 1.195,
            depositAddress: depAddr,
            unsignedPaymentPayload: unsignedPayload,
            expectedOut: "1000000000000000000",
            minAmountOut: "970000000000000000",
            expectedOutUsd: 1.0,
            solverSpreadBps: 150,
            builderFeeBps: 0,
            refundableOverhead: { nativeAmount: "350000000000000", nativeSymbol: "BNB", usdEstimate: 0.18, description: "gas" },
            gasIncluded: true,
            expiresAtMs: Date.now() + 15_000,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/fill")) {
        return new Response(
          JSON.stringify({
            fillId: "fill_bnb_1",
            status: "FILLED",
            chain: "bnb",
            txHash: "0x" + "ab".repeat(32),
            explorerUrl: "https://bscscan.com/tx/0x" + "ab".repeat(32),
            deliveredAmount: "1000000000000000000",
            settlementMs: 1100,
            solverChainAddress: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
            recipientW: w0.address,
            traceSteps: [],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await executePrivateBuy({
      session: {
        mode: "beta_invite",
        sessionToken: "beta-secret-token",
        inviteId: "beta-1",
        rootHex,
        farAccountId: far.account.accountId,
        maxSwapUsd: 100,
      },
      token: {
        chain: "bnb",
        address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
        symbol: "CAKE",
        name: "PancakeSwap",
        decimals: 18,
        venue: "PancakeSwap",
        verifiedPool: true,
        priceUsd: 1.0,
        liquidityUsd: 1_000_000,
        executable: true,
      },
      usdAmount: 1.0,
      walletIndex: 0,
      cb: { onTraceUpdate: () => {} },
    });

    expect(result.position.id).toBe("fill_bnb_1");
    expect(seenAuth).toHaveLength(2);
    expect(seenAuth.every((x) => x.beta === "beta-secret-token" && x.demo === null)).toBe(true);
  });

  it("scans only BNB chain wallets and respects proxy vs direct RPC mode", async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      calledUrls.push(String(input));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x0" }), { status: 200 });
    };
    const rootHex = "07".repeat(32);

    const proxied = await scanBnbWallets(rootHex, { maxIndex: 2, useDirectRpc: false, fetchFn: mockFetch });
    expect(proxied.allDerivedCount).toBe(2);
    expect(calledUrls.every((u) => u.endsWith("/v1/rpc-proxy/bnb"))).toBe(true);

    calledUrls.length = 0;
    await scanBnbWallets(rootHex, { maxIndex: 2, useDirectRpc: true, fetchFn: mockFetch });
    expect(calledUrls.every((u) => u === "https://bsc-rpc.publicnode.com")).toBe(true);
  });

  it("formats values safely and strips inviteCode/sessionToken from recovery kit JSON", () => {
    expect(isValidEvmAddress("0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82")).toBe(true);
    expect(isValidEvmAddress("not-an-address")).toBe(false);
    expect(formatTokenRaw("1234567890000000000", 18, 4)).toBe("1.2345");
    expect(formatPriceUsd(0.00001234)).toBe("$0.0{4}1234");
    expect(formatUserError("HTTP 502 from 1click generate-intent").stage).toBe("vault");

    const kit = buildRecoveryKitJson(
      {
        mode: "beta_invite",
        sessionToken: "super-secret-bearer",
        inviteId: "beta-1",
        inviteCode: "RAW-INVITE-CODE",
        rootHex: "11".repeat(32),
        farAccountId: "22".repeat(32),
        maxSwapUsd: 100,
      },
      3,
      [],
    );
    expect(kit).not.toContain("RAW-INVITE-CODE");
    expect(kit).not.toContain("super-secret-bearer");
    expect(kit).toContain("11".repeat(32));
  });
});
