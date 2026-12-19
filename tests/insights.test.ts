import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTokenInsights, normalizeTokenInsights } from "../src/api";
import { VERIFIED_FLAP_ADDRS } from "../src/lib/bnbCatalogSeeds";

const address = VERIFIED_FLAP_ADDRS[0]!;
afterEach(() => vi.unstubAllGlobals());

describe("BNB insights fallback", () => {
  it("recognizes missing insights without turning missing fields into zeroes", () => {
    expect(normalizeTokenInsights({ insights: null })).toBeNull();
    expect(normalizeTokenInsights({ insights: {} })).toBeNull();
    expect(normalizeTokenInsights({ changes: { h1: 0 } })?.changes.h1).toBe(0);
  });

  it("loads Flap insights from the most liquid BSC pair after a null response", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ insights: null }))
      .mockResolvedValueOnce(Response.json([
        { chainId: "bsc", liquidity: { usd: 100 } },
        {
          chainId: "bsc", liquidity: { usd: 1000 },
          priceChange: { h1: 5, h4: 8, h6: 12 },
          txns: { h24: { buys: 3, sells: 1 } }, volume: { h24: 400 },
          info: { websites: [{ url: "https://example.com/" }], socials: [{ type: "twitter", url: "https://x.com/test" }] },
        },
      ]));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    const result = await fetchTokenInsights("bnb", address, signal);
    expect(fetchMock).toHaveBeenNthCalledWith(2, "https://api.dexscreener.com/tokens/v1/bsc/" + address, expect.objectContaining({ signal }));
    expect(result).toMatchObject({
      changes: { h1: 5, h4: 8 },
      activity24h: { buys: 3, sells: 1, buyVolUsd: 300, sellVolUsd: 100, estimatedVolume: true },
      socials: { website: "https://example.com/", twitter: "https://x.com/test" },
    });
  });

  it("does not invent equal flows or relabel a six-hour price change", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ insights: null }))
      .mockResolvedValueOnce(Response.json([{ chainId: "bsc", priceChange: { h6: 6 }, volume: { h24: 800 } }])));
    expect(await fetchTokenInsights("bnb", address)).toMatchObject({
      changes: { h4: null }, activity24h: { buyVolUsd: 0, sellVolUsd: 0 },
    });
  });
});
