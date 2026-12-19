import { describe, expect, it } from "vitest";
import { contractTail, matchesBnbVenue, prioritizeCurves, resolveLaunchpad } from "../src/lib/launchpad";

const cake = { address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", venue: "PancakeSwap" };
const waj = { ...cake, symbol: "WAJ", address: "0x" + "2".repeat(34) + "76FFFF" };

describe("BNB launchpad identity", () => {
  it("distinguishes a live curve from the venue it graduates to", () => {
    expect(resolveLaunchpad({ ...cake, bondingProgressPct: 24.9 })).toMatchObject({
      originLaunchpad: "fourmeme", isBonding: true, isGraduated: false, curvePct: 24.9,
      executionVenue: "Four.meme", badgeLabel: "Four.meme", badgeIcon: "/logos/fourmeme.png", strokeColor: "#22c55e",
    });
    expect(resolveLaunchpad({ ...cake, venue: "Four.meme Bonding Curve", bondingProgressPct: 0 }).isBonding).toBe(true);
  });

  it.each([100, 101, NaN, Infinity])("preserves origin for non-bonding progress of %s", (bondingProgressPct) => {
    expect(resolveLaunchpad({ ...cake, bondingProgressPct })).toMatchObject({
      originLaunchpad: "fourmeme", isBonding: false, isGraduated: true, executionVenue: "PancakeSwap",
    });
  });

  it("retains the Four.meme badge for graduated WAJ and 4444 contracts", () => {
    expect(resolveLaunchpad(waj)).toMatchObject({
      originLaunchpad: "fourmeme", isBonding: false, isGraduated: true,
      badgeIcon: "/logos/fourmeme.png", executionVenue: "PancakeSwap", executionIcon: "/logos/pancakeswap.png",
    });
    expect(matchesBnbVenue({ ...cake, address: cake.address.slice(0, -4) + "4444" }, "fourmeme")).toBe(true);
  });

  it.each(["7777", "8888"])("keeps Flap identity after graduation for %s contracts", (suffix) => {
    const token = { ...cake, address: cake.address.slice(0, -4) + suffix };
    expect(resolveLaunchpad(token)).toMatchObject({
      originLaunchpad: "flap", isBonding: false, isGraduated: true,
      executionVenue: "PancakeSwap", badgeLabel: "Flap", badgeIcon: "/logos/flap.png", strokeColor: "#a855f7",
    });
    expect(matchesBnbVenue(token, "flap")).toBe(true);
  });

  it("uses violet for explicit Flap curves", () => {
    expect(resolveLaunchpad({ ...cake, venue: "Flap", bondingProgressPct: 12 })).toMatchObject({
      originLaunchpad: "flap", isBonding: true, strokeColor: "#a855f7", executionVenue: "PancakeSwap",
    });
  });

  it("treats native CAKE as PancakeSwap spot", () => {
    expect(resolveLaunchpad(cake)).toMatchObject({
      originLaunchpad: null, isBonding: false, isGraduated: false, executionVenue: "PancakeSwap",
      badgeLabel: "PancakeSwap", badgeIcon: "/logos/pancakeswap.png", strokeColor: "#2a2f36",
    });
    expect(matchesBnbVenue(cake, "pancakeswap")).toBe(true);
  });

  it("keeps active curves ahead of graduates without disturbing ranking in either group", () => {
    const curve = { ...cake, bondingProgressPct: 1.9 };
    const second = { ...waj, bondingProgressPct: 24.9 };
    const graduated = { ...cake, venue: "Four.meme" };
    const tokens = [waj, curve, cake, graduated, second];
    const filtered = tokens.filter((t) => matchesBnbVenue(t, "fourmeme"));
    expect(prioritizeCurves(filtered, "fourmeme")).toEqual([curve, second, waj, graduated]);
    expect(prioritizeCurves(tokens, "all")).toEqual(tokens);
  });

  it("disambiguates shared ffff tails and ignores distinct symbols", () => {
    const other = { ...waj, address: "0x" + "1".repeat(34) + "acffff" };
    const unique = { ...cake, symbol: "CAKE" };
    const list = [waj, other, unique];
    expect(list.map((t) => contractTail(t, list))).toEqual(["76ffff", "acffff", null]);
  });
});
