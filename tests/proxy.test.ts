import { afterEach, describe, expect, it, vi } from "vitest";
import { isAllowedProxyRequest, onRequest } from "../functions/api/[[path]]";

const ALLOWED_GET = [
  "/healthz",
  "/v1/attestation",
  "/v1/rebalance-quotes",
  "/v1/tokens",
  "/v1/candles",
  "/v1/tickers",
  "/v1/token-insights",
  "/v1/stream",
  "/v1/logo-proxy",
  "/v1/rail/v0/status",
  "/v1/rail/v0/account/balances",
] as const;

const ALLOWED_POST = [
  "/v1/demo/login",
  "/v1/beta/challenge",
  "/v1/beta/verify",
  "/v1/quote",
  "/v1/fill",
  "/v1/sell-prepare",
  "/v1/sell-submit",
  "/v1/rpc-proxy/bnb",
  "/v1/rail/v0/auth/authenticate",
  "/v1/rail/v0/account/balances",
  "/v1/rail/v0/quote",
  "/v1/rail/v0/generate-intent",
  "/v1/rail/v0/submit-intent",
] as const;

const BLOCKED_ROUTES: ReadonlyArray<readonly [string, string]> = [
  ["GET", "/v1/admin/telemetry"],
  ["GET", "/v1/admin/invites"],
  ["POST", "/v1/admin/beta-invites"],
  ["POST", "/v1/admin/beta-invites/revoke"],
  ["POST", "/v1/demo/pause"],
  ["GET", "/v1/demo/pause"],
  ["POST", "/v1/rpc-proxy/near"],
  ["POST", "/v1/rpc-proxy/solana"],
  ["POST", "/v1/rpc-proxy/base"],
  ["POST", "/v1/rpc-proxy/robinhood"],
  ["GET", "/v1/rpc-proxy/bnb"],
  ["POST", "/v1/rebalance-quotes"],
  ["DELETE", "/v1/tokens"],
  ["PUT", "/v1/quote"],
  ["OPTIONS", "/v1/tokens"],
  ["POST", "/healthz"],
  ["GET", "/v1/quote"],
  ["GET", "/v1/tokens/../admin/telemetry"],
  ["GET", "/v1/tokens%2f..%2fadmin%2ftelemetry"],
  ["POST", "/v1/rpc-proxy%2fbnb"],
  ["GET", "/v1//tokens"],
  ["GET", "/v1/tokens/"],
  ["GET", "/v1/tokens\\admin"],
  ["GET", "/v1/tokens?foo=bar"],
  ["GET", "/v1/tokens#frag"],
];

describe("Cloudflare Pages edge proxy allowlist", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("allows every documented GET and POST route", () => {
    for (const p of ALLOWED_GET) {
      expect(isAllowedProxyRequest("GET", p), `GET ${p}`).toBe(true);
      expect(isAllowedProxyRequest("get", p), `get ${p}`).toBe(true);
    }
    for (const p of ALLOWED_POST) {
      expect(isAllowedProxyRequest("POST", p), `POST ${p}`).toBe(true);
      expect(isAllowedProxyRequest("post", p), `post ${p}`).toBe(true);
    }
  });

  it("blocks admin, pause, non-BNB RPC, wrong methods, and traversal attempts", () => {
    for (const [method, path] of BLOCKED_ROUTES) {
      expect(isAllowedProxyRequest(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("rejects blocked routes and raw encoded traversal inside onRequest without calling upstream", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const badUrls = [
      "https://bnb.unrealized.trade/api/v1/admin/telemetry",
      "https://bnb.unrealized.trade/api/v1/demo/pause",
      "https://bnb.unrealized.trade/api/v1/rpc-proxy/solana",
      "https://bnb.unrealized.trade/api/v1/rpc-proxy/near",
      "https://bnb.unrealized.trade/api/v1/rpc-proxy/base",
      "https://bnb.unrealized.trade/api/v1/rpc-proxy/robinhood",
      "https://bnb.unrealized.trade/api/v1/tokens/../admin/telemetry",
      "https://bnb.unrealized.trade/api/v1/tokens%2F..%2Fadmin%2Ftelemetry",
      "https://bnb.unrealized.trade/api/v1/tokens%2e%2e/admin/invites",
    ];

    for (const url of badUrls) {
      const res = await onRequest({
        request: new Request(url, { method: url.includes("rpc-proxy") || url.includes("pause") ? "POST" : "GET" }),
      });
      expect(res.status, url).toBe(403);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("strips unsafe headers, forwards only allowlisted headers and cf-connecting-ip, and disables redirects", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-encoding": "gzip",
          "content-length": "999",
        },
      });
    });

    const req = new Request("https://bnb.unrealized.trade/api/v1/quote?test=1", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer jwt-tok",
        "x-demo-token": "demo-tok",
        "x-beta-token": "beta-tok",
        accept: "application/json",
        "last-event-id": "42",
        "cf-connecting-ip": "203.0.113.7",
        host: "evil.example",
        origin: "https://evil.example",
        cookie: "session=secret",
        referer: "https://evil.example/page",
        "x-admin-token": "founder-secret",
        "x-forwarded-for": "1.2.3.4",
      },
      body: JSON.stringify({ chain: "bnb" }),
    });

    const res = await onRequest({ request: req });
    expect(res.status).toBe(200);
    expect(capturedUrl).toBe("https://solver.unrealized.trade/v1/quote?test=1");
    expect(capturedInit?.redirect).toBe("manual");

    const hdrs = new Headers(capturedInit?.headers);
    expect(hdrs.get("content-type")).toBe("application/json");
    // authorization is strictly scoped to /v1/rail/v0/account/balances, stripped elsewhere
    expect(hdrs.get("authorization")).toBeNull();
    expect(hdrs.get("x-demo-token")).toBe("demo-tok");
    expect(hdrs.get("x-beta-token")).toBe("beta-tok");
    expect(hdrs.get("accept")).toBe("application/json");
    expect(hdrs.get("last-event-id")).toBe("42");
    expect(hdrs.get("x-forwarded-for")).toBe("203.0.113.7");

    // Verify authorization IS forwarded on /v1/rail/v0/account/balances
    await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/rail/v0/account/balances", {
        method: "GET",
        headers: { authorization: "Bearer jwt-tok" },
      }),
    });
    expect(new Headers(capturedInit?.headers).get("authorization")).toBe("Bearer jwt-tok");

    expect(hdrs.get("host")).toBeNull();
    expect(hdrs.get("origin")).toBeNull();
    expect(hdrs.get("cookie")).toBeNull();
    expect(hdrs.get("referer")).toBeNull();
    expect(hdrs.get("x-admin-token")).toBeNull();

    // Never forward mismatched content-encoding/content-length after fetch decompression
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("streams SSE responses directly with anti-buffering headers", async () => {
    const sseChunk = 'event: tick\ndata: {"priceUsd":1.23}\n\n';
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sseChunk));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    );

    const res = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/fills/sq_test_1/events"),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(await res.text()).toBe(sseChunk);

    const standby = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/stream?chain=bnb&address=0x1&tf=5m"),
    });
    expect(standby.status).toBe(200);
    expect(standby.headers.get("x-accel-buffering")).toBe("no");
    expect(await standby.text()).toBe(": standby\n\n");
  });

  it("rejects oversized POST payloads with 413 and returns 502 when upstream fails", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("connect ECONNREFUSED"));
    const huge = new Uint8Array(262_145).fill(97);
    const tooBigRes = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: huge,
      }),
    });
    expect(tooBigRes.status).toBe(413);
    expect(fetchSpy).not.toHaveBeenCalled();

    const downRes = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/healthz"),
    });
    expect(downRes.status).toBe(502);
  });

  it("blocks mutating RPC methods, rejects SVG/HTML logo-proxy payloads, and enforces sandbox CSP", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<svg onload=alert(1)></svg>", {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }),
    );

    const mutatingRpc = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/rpc-proxy/bnb", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: ["0x01"] }),
      }),
    });
    expect(mutatingRpc.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();

    const disallowedLogo = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/v1/logo-proxy?url=https%3A%2F%2Fevil.test%2Fx.svg"),
    });
    expect(disallowedLogo.status).toBe(403);

    const badSvgLogo = await onRequest({
      request: new Request(
        "https://bnb.unrealized.trade/api/v1/logo-proxy?url=https%3A%2F%2Fstatic.four.meme%2Fmarket%2Fx.svg",
      ),
    });
    expect(badSvgLogo.status).toBe(502);

    fetchSpy.mockResolvedValueOnce(
      new Response("ok", { status: 200, headers: { "content-type": "text/plain" } }),
    );
    const okRes = await onRequest({
      request: new Request("https://bnb.unrealized.trade/api/healthz"),
    });
    expect(okRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");

    fetchSpy.mockResolvedValueOnce(
      new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );
    const fmLogo = await onRequest({
      request: new Request(
        "https://bnb.unrealized.trade/api/v1/logo-proxy?url=https%3A%2F%2Fstatic.four.meme%2Fmarket%2Fsample.png",
      ),
    });
    expect(fmLogo.status).toBe(200);
    expect(fmLogo.headers.get("content-type")).toBe("image/png");
    expect(fmLogo.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });
});
