import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveFarAccount, deriveFreshWallet } from "@unrlzd/blindfill";
import {
  deriveImportedBrowserDemoSeed,
  executePrivateBuy,
  getOrCreateBrowserDemoSeed,
  hexToBytes,
  loginInvite,
  parseSessionRecoveryKey,
  persistBrowserDemoSeed,
} from "../src/api.js";
import { FAR_USDC } from "../src/lib/constants.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("cross-browser session key portability (Option B)", () => {
  it("parses raw 64-hex, 0x-prefixed hex, and Sovereign Recovery Kit JSON, rejecting malformed inputs", () => {
    const raw = "ab".repeat(32);
    expect(parseSessionRecoveryKey(raw)).toBe(raw);
    expect(parseSessionRecoveryKey(`  0x${raw.toUpperCase()}  `)).toBe(raw);
    expect(parseSessionRecoveryKey(JSON.stringify({ rootHex: raw }))).toBe(raw);
    expect(parseSessionRecoveryKey(JSON.stringify({ disposableRootHex: raw }))).toBe(raw);
    expect(parseSessionRecoveryKey("")).toBeNull();
    expect(parseSessionRecoveryKey("not-a-key")).toBeNull();
    expect(parseSessionRecoveryKey("aa".repeat(16))).toBeNull();
    expect(parseSessionRecoveryKey("{bad json")).toBeNull();
    expect(parseSessionRecoveryKey(JSON.stringify({ rootHex: "zz".repeat(32) }))).toBeNull();
  });

  it("derives identical farAccountId across browsers, persists cleanly, and never transmits rootHex on login", async () => {
    const mem1 = new Map<string, string>();
    const storage1 = {
      getItem: (k: string) => mem1.get(k) ?? null,
      setItem: (k: string, v: string) => void mem1.set(k, v),
    };
    const seedA = await getOrCreateBrowserDemoSeed("JUDGE-PORTABLE", storage1);

    // Second browser imports the copied session key (or JSON recovery kit)
    const imported = await deriveImportedBrowserDemoSeed(
      "JUDGE-PORTABLE",
      JSON.stringify({ schema: "unrlzd-blindfill-bnb-recovery-v1", rootHex: seedA.rootHex }),
    );
    expect(imported.farAccountId).toBe(seedA.farAccountId);
    expect(imported.storageKey).toBe(seedA.storageKey);

    const mem2 = new Map<string, string>();
    const storage2 = {
      getItem: (k: string) => mem2.get(k) ?? null,
      setItem: (k: string, v: string) => void mem2.set(k, v),
    };
    persistBrowserDemoSeed(imported, storage2);
    const reloaded = await getOrCreateBrowserDemoSeed("JUDGE-PORTABLE", storage2);
    expect(reloaded.farAccountId).toBe(seedA.farAccountId);

    // loginInvite with imported key sends ONLY public clientFarAccountId — never rootHex
    let sentBody = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          sessionToken: "tok_portable",
          inviteId: "inv_1",
          disposableRootHex: "",
          farAccountId: seedA.farAccountId,
          boundFarAccountId: seedA.farAccountId,
          budgetCapUsd: 10,
          maxSwapUsd: 5,
          remainingUsd: 8,
        }),
        { status: 200 },
      );
    });

    const session = await loginInvite("JUDGE-PORTABLE", seedA.rootHex);
    expect(session.farAccountId).toBe(seedA.farAccountId);
    expect(session.disposableRootHex).toBe(seedA.rootHex);
    expect(sentBody).toContain(seedA.farAccountId);
    expect(sentBody).not.toContain(seedA.rootHex);
  });

  it("accepts NEAR Confidential Intents imt:<hash>:<FAR_USDC> token keys in executePrivateBuy and refuses unexpected imt tokens", async () => {
    const rootHex = "77".repeat(32);
    const far = deriveFarAccount(hexToBytes(rootHex));
    const w0 = deriveFreshWallet(hexToBytes(rootHex), "bnb", 0);
    const depAddr = "dep_imt_solver_1";
    const payAmount = "1195000";
    const makePayload = (tokenKey: string) =>
      JSON.stringify({
        signer_id: far.account.accountId,
        verifying_contract: "intents.far",
        deadline: new Date(Date.now() + 600_000).toISOString(),
        intents: [{ intent: "transfer", receiver_id: depAddr, tokens: { [tokenKey]: payAmount } }],
      });

    const mockEndpoints = (tokenKey: string) =>
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith("/v1/rpc-proxy/bnb")) {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x0" }), { status: 200 });
        }
        if (url.endsWith("/v1/quote")) {
          return new Response(
            JSON.stringify({
              quoteId: "q_imt_1",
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
              unsignedPaymentPayload: makePayload(tokenKey),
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
              fillId: "fill_imt_1",
              status: "FILLED",
              chain: "bnb",
              txHash: "0x" + "cd".repeat(32),
              explorerUrl: "https://bscscan.com/tx/0x" + "cd".repeat(32),
              deliveredAmount: "1000000000000000000",
              settlementMs: 950,
              solverChainAddress: "0x02151d84EF543e4EcEF117a1a17A7Eaa9b424f52",
              recipientW: w0.address,
              traceSteps: [],
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

    const baseArgs = {
      session: {
        sessionToken: "demo_tok",
        inviteId: "inv_imt",
        disposableRootHex: rootHex,
        farAccountId: far.account.accountId,
        budgetCapUsd: 10,
        maxSwapUsd: 5,
        remainingUsd: 10,
      },
      token: {
        chain: "bnb" as const,
        address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
        symbol: "BLOB",
        name: "Blob",
        decimals: 18,
        venue: "PancakeSwap",
        verifiedPool: true,
        priceUsd: 1.0,
        liquidityUsd: 500_000,
        executable: true,
      },
      usdAmount: 1.0,
      walletIndex: 0,
      cb: { onTraceUpdate: () => {} },
    };

    const validImtKey = `imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a1234567890abcdef12:${FAR_USDC}`;
    mockEndpoints(validImtKey);
    const okRes = await executePrivateBuy(baseArgs);
    expect(okRes.position.id).toBe("fill_imt_1");

    vi.restoreAllMocks();
    const evilImtKey = "imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a1234567890abcdef12:nep141:evil.near";
    mockEndpoints(evilImtKey);
    await expect(executePrivateBuy(baseArgs)).rejects.toThrow(/unexpected/i);
  });
});
