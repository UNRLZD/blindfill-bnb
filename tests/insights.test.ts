import { afterEach, describe, expect, it, vi } from "vitest";
import { _resetBrowserBackoffForTest, fetchTokenInsights, normalizeTokenInsights } from "../src/api";
import { VERIFIED_FLAP_ADDRS } from "../src/lib/bnbCatalogSeeds";

const address = VERIFIED_FLAP_ADDRS[0]!;
afterEach(() => {
  _resetBrowserBackoffForTest();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("BNB insights proxy & 429 backoff", () => {
  it("recognizes missing insights without turning missing fields into zeroes", () => {
    expect(normalizeTokenInsights({ insights: null })).toBeNull();
    expect(normalizeTokenInsights({ insights: {} })).toBeNull();
    expect(normalizeTokenInsights({ changes: { h1: 0 } })?.changes.h1).toBe(0);
  });

  it("NEVER calls DexScreener or GeckoTerminal directly from the browser on null/error insights", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ insights: null }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const result = await fetchTokenInsights("bnb", address, signal);
    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `/api/v1/token-insights?chain=bnb&address=${encodeURIComponent(address)}`,
    );
  });

  it("backs off on HTTP 429 and stops polling until Retry-After expires", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("rate limited", { status: 429, headers: { "retry-after": "25" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchTokenInsights("bnb", address)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(20_000);
    expect(await fetchTokenInsights("bnb", address)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10_000);
    fetchMock.mockResolvedValueOnce(Response.json({ insights: { changes: { h1: 4.2 } } }));
    const res = await fetchTokenInsights("bnb", address);
    expect(res?.changes.h1).toBe(4.2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
