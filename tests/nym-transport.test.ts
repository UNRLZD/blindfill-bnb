import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MixGuardBypassBlockedError,
  NYM_DIRECT_SOLVER_ORIGIN,
  _resetNymTransportForTest,
  _setNymTransportForTest,
  getActiveSolverBaseUrl,
  getNymState,
  nymGuardedFetch,
  privacyFetch,
  rewriteForNym,
  validateNymUrl,
} from "../src/lib/nymTransport";
import { fetchOffCatalogSpotPrices, waitForSellCreditSettled, type DemoAuthSession } from "../src/api";
import { nowOf } from "../src/look/TradeToast";

const TEST_SESSION: DemoAuthSession = {
  authMode: "demo_code",
  sessionToken: "tok-nym-test",
  inviteId: "inv-nym-1",
  disposableRootHex: "11".repeat(32),
  farAccountId: "a".repeat(64),
  budgetCapUsd: 5,
  maxSwapUsd: 2,
  remainingUsd: 5,
};

describe("Fail-closed MixGuard & NymMixTransport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    _resetNymTransportForTest();
  });

  it("blocks non-HTTPS protocols with MixGuardBypassBlockedError", () => {
    for (const bad of [
      "http://solver.unrealized.trade/v1/quote",
      "http://bsc-rpc.publicnode.com",
      "file:///etc/passwd",
      "data:text/plain,hello",
      "javascript:alert(1)",
    ]) {
      expect(() => validateNymUrl(bad)).toThrow(MixGuardBypassBlockedError);
    }
  });

  it("blocks literal IPv4, numeric/hex IP, IPv6, and userinfo URLs", () => {
    for (const bad of [
      "https://1.2.3.4/v1/quote",
      "https://127.0.0.1/healthz",
      "https://2130706433/healthz",
      "https://0x7f000001/healthz",
      "https://[::1]/healthz",
      "https://[2001:db8::1]/v1/quote",
      "https://user:pass@solver.unrealized.trade/v1/quote",
    ]) {
      expect(() => validateNymUrl(bad)).toThrow(MixGuardBypassBlockedError);
    }
  });

  it("blocks non-allowlisted hostnames", () => {
    for (const bad of [
      "https://evil.example/v1/quote",
      "https://solver.unrealized.trade.evil.example/v1/quote",
      "https://api.dexscreener.com/latest/dex/tokens/0x123",
    ]) {
      expect(() => validateNymUrl(bad)).toThrow(MixGuardBypassBlockedError);
    }
  });

  it("rewrites allowlisted /api/* paths directly to solver.unrealized.trade", () => {
    expect(rewriteForNym("/api/v1/quote")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/quote`);
    expect(rewriteForNym("/api/v1/fill")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/fill`);
    expect(rewriteForNym("/api/v1/fills/q123")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/fills/q123`);
    expect(rewriteForNym("/api/v1/rail/auth")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/rail/auth`);
    expect(rewriteForNym("/api/v1/rpc-proxy/bnb")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/rpc-proxy/bnb`);
    expect(rewriteForNym("/api/v1/attestation?x=1")).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/attestation?x=1`);
    expect(rewriteForNym("https://bnb.unrealized.trade/api/v1/demo/login")).toBe(
      `${NYM_DIRECT_SOLVER_ORIGIN}/v1/demo/login`,
    );
    // Unallowlisted /api path stays on bnb.unrealized.trade and does NOT jump to solver
    expect(rewriteForNym("/api/bnb-catalog")).toBe("https://bnb.unrealized.trade/api/bnb-catalog");
    // Path traversal normalizes away and does NOT rewrite to unallowlisted solver path
    expect(rewriteForNym("/api/v1/../admin/secret")).not.toContain("solver.unrealized.trade");
  });

  it("fails closed when status is connecting or error (0 clearnet fetch calls)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const status of ["connecting", "error"] as const) {
      _setNymTransportForTest({ status, mixFetch: null });
      expect(getActiveSolverBaseUrl("/api")).toBe(NYM_DIRECT_SOLVER_ORIGIN);
      await expect(nymGuardedFetch("/api/v1/quote", { method: "POST" })).rejects.toBeInstanceOf(
        MixGuardBypassBlockedError,
      );
      await expect(privacyFetch("/api/v1/demo/login", { method: "POST" })).rejects.toBeInstanceOf(
        MixGuardBypassBlockedError,
      );
      expect(getNymState().blockedClearnetAttempts).toBe(2);
    }

    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it("routes allowed requests through mixFetch with redirect:error and increments counters", async () => {
    const clearnetSpy = vi.spyOn(globalThis, "fetch");
    const mockMixFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    _setNymTransportForTest({
      status: "ready",
      mixFetch: mockMixFetch,
      exitIp: "217.118.194.67",
      handshakeMs: 9000,
    });

    const res = await privacyFetch("/api/v1/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chain: "bnb" }),
    });
    expect(res.ok).toBe(true);
    expect(clearnetSpy).toHaveBeenCalledTimes(0);
    expect(mockMixFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockMixFetch.mock.calls[0]!;
    expect(calledUrl).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/quote`);
    expect(calledInit?.redirect).toBe("error");
    expect(getNymState().routedRequests).toBe(1);

    await expect(privacyFetch("https://unallowlisted.example/secret")).rejects.toBeInstanceOf(
      MixGuardBypassBlockedError,
    );
    expect(clearnetSpy).toHaveBeenCalledTimes(0);
    expect(mockMixFetch).toHaveBeenCalledTimes(1);
    expect(getNymState().blockedClearnetAttempts).toBe(1);
  });

  it("uses globalThis.fetch when Nym is off", async () => {
    const clearnetSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    expect(getActiveSolverBaseUrl("/api")).toBe("/api");
    await privacyFetch("/api/v1/attestation");
    expect(clearnetSpy).toHaveBeenCalledTimes(1);
  });

  it("polls GET /v1/fills/:quoteId over mixFetch instead of SSE /events when Nym is active", async () => {
    const clearnetSpy = vi.spyOn(globalThis, "fetch");
    const mockMixFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/fills/quote-abc`);
      expect(String(input)).not.toContain("/events");
      return new Response(
        JSON.stringify({
          quoteId: "quote-abc",
          state: "CREDIT_SETTLED",
          events: [],
          updatedAtMs: Date.now(),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    _setNymTransportForTest({
      status: "ready",
      mixFetch: mockMixFetch,
      exitIp: "217.118.194.67",
    });

    const settled = await waitForSellCreditSettled(TEST_SESSION, "quote-abc", undefined, 5_000);
    expect(settled).toBe(true);
    expect(clearnetSpy).toHaveBeenCalledTimes(0);
    expect(mockMixFetch).toHaveBeenCalledTimes(1);
  });

  it("routes /api/bsc-spot held-token lookups through Nym (0 clearnet calls)", async () => {
    const clearnetSpy = vi.spyOn(globalThis, "fetch");
    _setNymTransportForTest({ status: "connecting", mixFetch: null });
    const blockedRes = await fetchOffCatalogSpotPrices([
      { chain: "bnb", address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82" },
    ]);
    expect(blockedRes).toEqual({});
    expect(clearnetSpy).toHaveBeenCalledTimes(0);

    const mockMixFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("https://bnb.unrealized.trade/api/bsc-spot?addresses=");
      return new Response(
        JSON.stringify({ prices: { "bnb:0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82": 1.75 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    _setNymTransportForTest({ status: "ready", mixFetch: mockMixFetch, exitIp: "217.118.194.67" });
    const okRes = await fetchOffCatalogSpotPrices([
      { chain: "bnb", address: "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82" },
    ]);
    expect(okRes).toEqual({ "bnb:0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82": 1.75 });
    expect(clearnetSpy).toHaveBeenCalledTimes(0);
    expect(mockMixFetch).toHaveBeenCalledTimes(1);
  });

  it("refuses connect/disconnect when tradeLocked is true", async () => {
    const { connectNymMixnet, disconnectNymMixnet } = await import("../src/lib/nymTransport");
    _setNymTransportForTest({ status: "ready", mixFetch: vi.fn(), tradeLocked: true });
    await expect(disconnectNymMixnet()).rejects.toBeInstanceOf(MixGuardBypassBlockedError);
    _setNymTransportForTest({ status: "off", mixFetch: null, tradeLocked: true });
    await expect(connectNymMixnet()).rejects.toBeInstanceOf(MixGuardBypassBlockedError);
  });

  it("handles Request GET without reading a body and replaces headers when init.headers is passed", async () => {
    const mockMixFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.body).toBeUndefined();
      const h = new Headers(init?.headers);
      expect(h.get("x-new")).toBe("1");
      expect(h.get("x-old")).toBeNull();
      return new Response("{}", { status: 200 });
    });
    _setNymTransportForTest({ status: "ready", mixFetch: mockMixFetch });
    const req = new Request("https://solver.unrealized.trade/healthz", {
      method: "GET",
      headers: { "x-old": "1" },
    });
    await nymGuardedFetch(req, { headers: { "x-new": "1" } });
    expect(mockMixFetch).toHaveBeenCalledTimes(1);
  });

  it("routes custom 0x BEP-20 lookup (/api/bsc-token-lookup + rpc-proxy) through Nym with 0 clearnet calls", async () => {
    const { lookupBep20Token } = await import("../src/lib/bnbLookup");
    const clearnetSpy = vi.spyOn(globalThis, "fetch");
    const targetAddr = "0x902f1ebef695c72f425bdeef544edafeea05ffff";

    const mockMixFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/bsc-token-lookup")) {
        expect(url).toBe(`https://bnb.unrealized.trade/api/bsc-token-lookup?address=${targetAddr}`);
        return new Response(
          JSON.stringify({
            pair: {
              priceUsd: 0.00012,
              liquidityUsd: 4200,
              vol24hUsd: 8800,
              mcapUsd: 120000,
              venue: "Four.meme",
              symbol: "CAPY",
              name: "Capybara",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      expect(url).toBe(`${NYM_DIRECT_SOLVER_ORIGIN}/v1/rpc-proxy/bnb`);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    _setNymTransportForTest({ status: "ready", mixFetch: mockMixFetch, exitIp: "217.118.194.67" });
    const found = await lookupBep20Token(targetAddr, []);
    expect(found?.symbol).toBe("CAPY");
    expect(found?.venue).toBe("Four.meme");
    expect(clearnetSpy).toHaveBeenCalledTimes(0);
    expect(mockMixFetch).toHaveBeenCalledTimes(5);
  });

  it("keeps trade toast step labels concise while the footer carries the Nym timing note", () => {
    expect(nowOf({ kind: "buy", step: "", dex: "PancakeSwap" })[0]).toBe("Making a new wallet");
    expect(nowOf({ kind: "buy", step: "derive-w", dex: "PancakeSwap" })[0]).toBe("Getting a price");
    expect(nowOf({ kind: "buy", step: "solver-quote", dex: "PancakeSwap" })[0]).toBe("Signing on this device");
    expect(nowOf({ kind: "buy", step: "local-sign", dex: "PancakeSwap" })[0]).toBe("Paying and buying on PancakeSwap");
    expect(nowOf({ kind: "sell", step: "", dex: "Four.meme" })[0]).toBe("Getting a price");
    expect(nowOf({ kind: "sell", step: "sell-sign", dex: "Four.meme" })[0]).toBe("Selling on Four.meme");
  });
});
