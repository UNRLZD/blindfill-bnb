import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveImportedBrowserDemoSeed,
  getOrCreateBrowserDemoSeed,
  loginInvite,
  parseSessionRecoveryKey,
  persistBrowserDemoSeed,
} from "../src/api.js";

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
});
