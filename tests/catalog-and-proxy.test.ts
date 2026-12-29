import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEnrichedBnbCatalog } from "../functions/api/bnb-catalog";
import { onRequest } from "../functions/api/[[path]]";
import { _resetExternalGuardsForTest, fetchGeckoJson } from "../functions/api/_gecko";
import { RateLimitBackoff } from "../src/lib/backoff";
import {
  _resetBrowserBackoffForTest,
  fetchCandles,
  fetchCatalog,
  fetchOffCatalogSpotPrices,
} from "../src/api";
import { formatTriPct } from "../src/mvp/format";

afterEach(() => {
  _resetExternalGuardsForTest();
  _resetBrowserBackoffForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("formatTriPct unknown vs zero", () => {
  it("renders '--' for missing/undefined/null change24hPct and '0.0%' only for explicit ~0", () => {
    expect(formatTriPct(undefined)).toEqual({ text: "--", cls: "flat" });
    expect(formatTriPct(null)).toEqual({ text: "--", cls: "flat" });
    expect(formatTriPct(Number.NaN)).toEqual({ text: "--", cls: "flat" });
    expect(formatTriPct(0)).toEqual({ text: "0.0%", cls: "flat" });
    expect(formatTriPct(-2.61)).toEqual({ text: "▼ 2.61%", cls: "neg" });
  });
});

describe("Edge 429 backoff and catalog 24h change enrichment", () => {
  it("stops hammering GeckoTerminal after HTTP 429 until Retry-After/backoff window expires", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response("rate limited", { status: 429, headers: { "retry-after": "30" } }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const uniquePath = "/networks/bsc/pools?test_backoff=1";
    const first = await fetchGeckoJson(uniquePath);
    expect(first).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Within 30s backoff window: must NOT hit network again
    vi.advanceTimersByTime(10_000);
    const second = await fetchGeckoJson(uniquePath);
    expect(second).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // After backoff expires: retries once
    vi.advanceTimersByTime(25_000);
    fetchSpy.mockResolvedValueOnce(Response.json({ data: [{ ok: true }] }));
    const third = await fetchGeckoJson<{ data: Array<{ ok: boolean }> }>(uniquePath);
    expect(third?.data?.[0]?.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("enriches CAKE/ASTER/NENE 0 or missing change24hPct from DexScreener, and omits unknown values", async () => {
    const cakeAddr = "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82";
    const asterAddr = "0x000ae314e2a2172a039b26378814c252734f556a";
    const neneAddr = "0x1111111111111111111111111111111111111111";

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("solver.unrealized.trade/v1/tokens")) {
        return Response.json({
          tokens: [
            {
              chain: "bnb",
              address: cakeAddr,
              symbol: "CAKE",
              name: "PancakeSwap Token",
              decimals: 18,
              priceUsd: 1.5,
              liquidityUsd: 600_000,
              change24hPct: 0,
              icon: "https://cdn.dexscreener.com/cake.png",
              venue: "PancakeSwap",
              executable: true,
            },
            {
              chain: "bnb",
              address: asterAddr,
              symbol: "ASTER",
              name: "Aster",
              decimals: 18,
              priceUsd: 0.39,
              liquidityUsd: 95_000,
              change24hPct: 0,
              icon: "https://cdn.dexscreener.com/aster.png",
              venue: "PancakeSwap",
              executable: true,
            },
            {
              chain: "bnb",
              address: neneAddr,
              symbol: "NENE",
              name: "Nene",
              decimals: 18,
              priceUsd: 0.01,
              liquidityUsd: 10_000,
              change24hPct: 0,
              icon: "https://cdn.dexscreener.com/nene.png",
              venue: "Four.meme",
              executable: true,
            },
          ],
        });
      }
      if (url.includes("api.dexscreener.com/tokens/v1/bsc/")) {
        return Response.json([
          {
            chainId: "bsc",
            dexId: "pancakeswap",
            baseToken: { address: cakeAddr, symbol: "CAKE", name: "PancakeSwap Token" },
            priceUsd: "1.49",
            liquidity: { usd: 664_000 },
            priceChange: { m5: 0.03, h24: -2.61 },
            info: { imageUrl: "https://cdn.dexscreener.com/cake.png" },
          },
          {
            chainId: "bsc",
            dexId: "pancakeswap",
            baseToken: { address: asterAddr, symbol: "ASTER", name: "Aster" },
            priceUsd: "0.3886",
            liquidity: { usd: 95_000 },
            priceChange: { h24: -2.3 },
            info: { imageUrl: "https://cdn.dexscreener.com/aster.png" },
          },
        ]);
      }
      return Response.json({ data: [], included: [], pairs: [] });
    }));

    const tokens = await buildEnrichedBnbCatalog();
    const cake = tokens.find((t) => t.symbol === "CAKE");
    const aster = tokens.find((t) => t.symbol === "ASTER");
    const nene = tokens.find((t) => t.symbol === "NENE");

    expect(cake?.change24hPct).toBe(-2.61);
    expect(aster?.change24hPct).toBe(-2.3);
    // NENE has no verified non-zero market move -> must be omitted (undefined) so UI renders '--'
    expect(nene?.change24hPct).toBeUndefined();
  });

  it("proxies /api/bsc-spot and /api/bsc-token-lookup and falls back on solver 200 { insights: null }", async () => {
    const cakeAddr = "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("solver.unrealized.trade/v1/token-insights")) {
        return Response.json({ insights: null });
      }
      if (url.includes("api.dexscreener.com/tokens/v1/bsc/")) {
        return Response.json([
          {
            chainId: "bsc",
            dexId: "pancakeswap",
            baseToken: { address: cakeAddr, symbol: "CAKE", name: "PancakeSwap" },
            priceUsd: "1.49",
            liquidity: { usd: 500_000 },
            volume: { h24: 100_000 },
            txns: { h24: { buys: 30, sells: 10 } },
            priceChange: { h1: 2.5, h24: -2.61 },
          },
        ]);
      }
      return Response.json({ data: [] });
    }));

    const badSpot = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/bsc-spot?addresses=not-an-address"),
    });
    expect(badSpot.status).toBe(400);

    const spotRes = await onRequest({
      request: new Request(`https://bnb.unrealized.trade/api/bsc-spot?addresses=${cakeAddr}`),
    });
    expect(spotRes.status).toBe(200);
    expect(spotRes.headers.get("cache-control")).toContain("stale-while-revalidate");
    const spotJson = (await spotRes.json()) as { prices: Record<string, number> };
    expect(spotJson.prices[`bnb:${cakeAddr}`]).toBeCloseTo(1.49, 4);

    const lookupRes = await onRequest({
      request: new Request(`https://bnb.unrealized.trade/api/bsc-token-lookup?address=${cakeAddr}`),
    });
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as { pair: { priceUsd: number; change24hPct: number } | null };
    expect(lookupJson.pair?.priceUsd).toBeCloseTo(1.49, 4);
    expect(lookupJson.pair?.change24hPct).toBeCloseTo(-2.61, 4);

    const insRes = await onRequest({
      request: new Request(`https://bnb.unrealized.trade/api/v1/token-insights?chain=bnb&address=${cakeAddr}`),
    });
    expect(insRes.status).toBe(200);
    const insJson = (await insRes.json()) as { insights: { changes: { h24: number } } | null };
    expect(insJson.insights?.changes.h24).toBe(-2.61);
  });

  it("browser fetchCatalog, fetchCandles, and fetchOffCatalogSpotPrices stay strictly on /api/* and back off on 429", async () => {
    vi.useFakeTimers();
    const cakeAddr = "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82";
    const called: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      called.push(url);
      return new Response("rate limited", { status: 429, headers: { "retry-after": "20" } });
    }));

    expect(await fetchCatalog()).toEqual([]);
    expect(await fetchCatalog()).toEqual([]);
    expect(await fetchCandles("bnb", cakeAddr, "5m")).toEqual([]);
    expect(await fetchCandles("bnb", cakeAddr, "5m")).toEqual([]);
    expect(await fetchOffCatalogSpotPrices([{ chain: "bnb", address: cakeAddr }])).toEqual({});
    expect(await fetchOffCatalogSpotPrices([{ chain: "bnb", address: cakeAddr }])).toEqual({});

    expect(called.length).toBe(3);
    for (const url of called) {
      expect(url.startsWith("/api/"), url).toBe(true);
      expect(url).not.toMatch(/geckoterminal\.com|dexscreener\.com|four\.meme/i);
    }
  });

  it("returns uncached 502 (not empty 200) on DexScreener 5xx and keeps parallel 429s at one strike per window", async () => {
    const coldAddr = "0x2222222222222222222222222222222222222222";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream error", { status: 500 })));

    const spotErr = await onRequest({
      request: new Request(`https://bnb.unrealized.trade/api/bsc-spot?addresses=${coldAddr}`),
    });
    expect(spotErr.status).toBe(502);
    expect(spotErr.headers.get("cache-control")).toBe("no-store");

    const lookupErr = await onRequest({
      request: new Request(`https://bnb.unrealized.trade/api/bsc-token-lookup?address=${coldAddr}`),
    });
    expect(lookupErr.status).toBe(502);
    expect(lookupErr.headers.get("cache-control")).toBe("no-store");

    const b = new RateLimitBackoff();
    let lastWait = 0;
    for (let i = 0; i < 6; i++) {
      lastWait = b.recordRateLimit("gecko", "1", 1_000);
    }
    expect(lastWait).toBe(15_000);
    b.recordSuccess("gecko", 2_000);
    expect(b.isBlocked("gecko", 2_000)).toBe(true);
    b.recordSuccess("gecko", 20_000);
    expect(b.isBlocked("gecko", 20_000)).toBe(false);
  });

  it("surfaces logo'd live Four.meme pools before broad truncation, enriches Helper3 bondingProgressPct, and drops logo-less rows", async () => {
    const curveAddr = "0x0568f69036eeb1d28dc579df88b4c3d8f07effff";
    const noLogoAddr = "0x0bf1a540623e91e3e193ed222f930d3fb960ffff";
    const word = (n: bigint) => n.toString(16).padStart(64, "0");
    // version=2, manager=0x5c95...762b, funds=5000e18, maxFunds=8000e18 (62.5%), liquidityAdded=0
    const helper3Result =
      "0x" +
      [
        word(2n),
        "0000000000000000000000005c952063c7fc8610ffdb798152d69f0b9550762b",
        word(0n),
        word(0n),
        word(0n),
        word(0n),
        word(0n),
        word(0n),
        word(0n),
        word(5_000n * 10n ** 18n),
        word(8_000n * 10n ** 18n),
        word(0n),
      ].join("");

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/dexes/four-meme/pools?include=base_token&page=1")) {
        return Response.json({
          data: [
            {
              attributes: {
                base_token_price_usd: "0.00042",
                reserve_in_usd: "6500",
                volume_usd: { h24: "12000" },
                fdv_usd: "42000",
              },
              relationships: {
                base_token: { data: { id: `bsc_${curveAddr}` } },
                dex: { data: { id: "four-meme" } },
              },
            },
            {
              attributes: {
                base_token_price_usd: "0.00010",
                reserve_in_usd: "2500",
                volume_usd: { h24: "3000" },
                fdv_usd: "10000",
              },
              relationships: {
                base_token: { data: { id: `bsc_${noLogoAddr}` } },
                dex: { data: { id: "four-meme" } },
              },
            },
          ],
          included: [
            {
              id: `bsc_${curveAddr}`,
              type: "token",
              attributes: {
                address: curveAddr,
                symbol: "CURVE1",
                name: "Live Four.meme Curve",
                decimals: 18,
                image_url: "https://assets.geckoterminal.com/curve1.png",
              },
            },
            {
              id: `bsc_${noLogoAddr}`,
              type: "token",
              attributes: {
                address: noLogoAddr,
                symbol: "NOLOGO",
                name: "Missing Logo Curve",
                decimals: 18,
                image_url: null,
              },
            },
          ],
        });
      }
      if (url.includes("bsc-rpc.publicnode.com")) {
        return Response.json([{ jsonrpc: "2.0", id: 1, result: helper3Result }]);
      }
      return Response.json({ data: [], included: [], pairs: [] });
    }));

    const tokens = await buildEnrichedBnbCatalog();
    const curve = tokens.find((t) => t.address === curveAddr);
    expect(curve).toBeDefined();
    expect(curve?.venue).toBe("Four.meme");
    expect(curve?.icon).toBe("https://assets.geckoterminal.com/curve1.png");
    expect(curve?.bondingProgressPct).toBeCloseTo(62.5, 2);
    expect(tokens.find((t) => t.address === noLogoAddr)).toBeUndefined();
  });
});
