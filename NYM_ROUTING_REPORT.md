# BlindFill BNB × Nym Mixnet — Live Routing & Verification Report

**HackQuest BNB Chain Privacy Hackathon — Nym Track ($10,000: "Network Privacy for Wallets, Apps and Agents")**  
**Date:** 2026-12-29  
**Live App:** https://bnb.unrealized.trade  
**CLI Package:** `@unrlzd/blindfill@latest` (`>=0.2.5`, with optional peer `@nymproject/mix-fetch@3.1.2`)  
**Frozen Enclave:** Phala Cloud Intel TDX App ID `61efc8efa1af05aded750b9ad0f7ca27e4601a3d` ([Phala Trust Center](https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d), pin manifest [`UNRLZD/blindfill/deploy/phala/enclave-pin.json`](https://github.com/UNRLZD/blindfill/blob/main/deploy/phala/enclave-pin.json)) — **zero enclave changes or redeploys**.

---

## 1. Summary

BlindFill BNB stacks **Layer 0 network privacy (Nym 3-hop Sphinx Mixnet)** directly underneath Layer 1 private settlement (`intents.far`) and Layer 2 fresh-wallet execution (`W_k` on Four.meme, PancakeSwap, and Flap):

- **Strict lazy loading:** `@nymproject/mix-fetch@3.1.2` (`@nymproject/mix-tunnel@0.3.7`) lives in a separate dynamic Vite chunk (`dist-BsUB5PFk.js`, `17.6 MiB` raw / `6.43 MB` gzip — well under Cloudflare Pages' `25 MiB` per-asset limit). Cold page load downloads **0 bytes** of Nym WASM and adds **0 ms** to default trading.
- **No `COEP: require-corp` required:** `mix-fetch@3.1.2` uses non-shared WASM buffers, preserving third-party DexScreener, CoinGecko, Four.meme, and Flap token images cleanly.
- **Fail-closed `MixGuard`:** When Nym mode is enabled (`connecting`, `ready`, or `error`), every sensitive call enforces `https:`, rejects literal IPv4/IPv6/numeric/userinfo hosts, enforces an explicit hostname allowlist, forces `redirect: "error"`, locks toggles during active trades/settlement watches, and throws `MixGuardBypassBlockedError` instead of ever falling back to clearnet `fetch()`.
- **Direct-to-enclave exit routing:** Allowlisted `/api/...` solver requests rewrite straight to `https://solver.unrealized.trade/...` over Nym, bypassing Cloudflare Pages entirely so trade metadata never hits the edge proxy either.
- **Zero-bloat CLI (`--nym`):** Core `@unrlzd/blindfill` SDK stays **`12.5 KB` gzipped** (`34.7 KB` raw; limit `100 KB`). `@nymproject/mix-fetch@3.1.2` is an optional peer dependency loaded strictly when `--nym` is passed.

---

## 2. Live Mainnet Measurements (Clearnet vs. Nym 3-Hop Mixnet)

Measured on 2026-12-29 against live Nym mainnet (auto-discovered `621–622` live IPR exit candidates), live `https://solver.unrealized.trade`, and live BNB Smart Chain mainnet (`https://bsc-rpc.publicnode.com`).

### A. Browser (`https://bnb.unrealized.trade` via headless Playwright Chromium under production CSP)

| Metric | Clearnet Baseline | Live Nym 3-Hop Mixnet | Result |
| --- | --- | --- | --- |
| Cold-load Nym WASM bytes | `0 bytes` | `0 bytes` (lazy-loaded on click) | Verified (`initialNymChunkBytes: 0`) |
| Console / Page / CSP errors | `0` | `0` console, `0` page, `0` CSP | Verified under Cloudflare Pages CSP |
| Nym Tunnel Handshake | — | `10,381 ms` – `11,097 ms` | Live Web Worker + blob WASM |
| Source IP (`api.ipify.org`) | `171.225.x.x` (`471 ms`) | `128.127.180.61` / `85.17.180.165` | Distinct Nym Exit IPR confirmed |
| Enclave Attestation (`11.6 KB` DCAP Quote) | `1,013 ms` | `9,657 ms` – `10,368 ms` | `HTTP 200`, Intel TDX verified |
| Sensitive clearnet leaks after Nym Ready | — | `0` | `clearnetSensitiveAfterNymReady: []` |
| Viewport overflow (Desktop `1440×900` / Mobile `390×844`) | `0 px` | `0 px` / `0 px` | Verified with Retina screenshots |

### B. CLI (`@unrlzd/blindfill --chain=bnb --nym`) & BSC Wallet Scan

| Metric | Clearnet Baseline | Live Nym 3-Hop Mixnet | Result |
| --- | --- | --- | --- |
| CLI `--nym` Handshake (`setupMixTunnel`) | — | `9,523 ms` (`1.71 s` IPR connect) | Live Nym mainnet (`621` IPR candidates) |
| CLI Source IP (`api.ipify.org`) | `171.225.x.x` (`471 ms`) | `172.245.232.205` (`8,473 ms`) | Distinct Nym Exit IPR confirmed |
| CLI Full Binary TDX DCAP Quote v4 Verification | Verified (`tls.connect`) | Verified over `mixFetch` | `clientVerifiedQuote=true`, `intelRootCa=true`, `rtmr3Pinned=true`, `composeHashPinned=true`, `mrtdPinned=true` |
| CLI Login Route (`/v1/demo/login`) | Clearnet HTTPS | Routed over Nym (`MixGuard`) | Solver replied `"Invalid invite code..."` for dummy probe code |
| CLI Clean Exit (`wasmtimer` guard) | Normal exit | `[smolmix] tunnel shut down`, `EXIT=1` | No 3-hour Node 22 hang |
| `scanDerivedWallets` (`3` BSC wallets, `https://bsc-rpc.publicnode.com`) | `212 ms` (`eth_blockNumber`) | `12,189 ms` (`exitIp: 77.90.35.21`, handshake `9,910 ms`) | `3` derived wallets scanned cleanly via Nym |

---

## 3. Exact Routing Scope (Fail-Closed vs. Public Edge)

| Traffic Category | Route When Nym is **ON** | Clearnet Fallback |
| --- | --- | --- |
| Auth (`/v1/demo/login`, `/v1/beta/challenge`, `/v1/beta/verify`) | `mixFetch` -> `https://solver.unrealized.trade/...` | **Blocked** (`MixGuardBypassBlockedError`) |
| Enclave attestation (`/v1/attestation`), rebalance quotes (`/v1/rebalance-quotes`), health (`/healthz`) | `mixFetch` -> `https://solver.unrealized.trade/...` | **Blocked** |
| Trading quotes, buys, sells (`/v1/quote`, `/v1/fill`, `/v1/sell-prepare`, `/v1/sell-submit`) | `mixFetch` -> `https://solver.unrealized.trade/...` | **Blocked** |
| Fill settlement watch (non-streaming) | `mixFetch` polling `GET /v1/fills/:quoteId` every `3.5 s` (SSE aborted if toggled) | **Blocked** (zero clearnet SSE) |
| Private cash balance & payment intents (`/v1/rail/*`, `free.rpc.fastnear.com`) | `mixFetch` -> Solver / FastNEAR | **Blocked** |
| Off-catalog held token spot prices (`/api/bsc-spot`) & pasted `0x` BEP-20 lookups (`/api/bsc-token-lookup`) | `mixFetch` -> `https://bnb.unrealized.trade/api/bsc-spot` / `.../api/bsc-token-lookup` | **Blocked** |
| BSC wallet recovery scan (`Zero-Custody -> Nym Mixnet`) | `mixFetch` -> `https://bsc-rpc.publicnode.com` | **Blocked** |
| Public market catalog, chart candles, tickers, token insights, UI assets | Fast clearnet edge (`bnb.unrealized.trade/api/...`) | Intentional for 60 FPS public charting |

---

## 4. Automated Fail-Closed & Negative-Control Tests

- **`blindfill-bnb` (`tests/nym-transport.test.ts` + full Vitest suite: `101/101` passing across `12` files):**
  - Blocks `http://`, `file://`, `data:`, `javascript:` protocols with `MixGuardBypassBlockedError`.
  - Blocks literal IPv4, numeric/hex IPv4 (`2130706433`, `0x7f000001`), literal IPv6 (`[::1]`), and embedded `user:pass@` userinfo URLs.
  - Blocks unallowlisted hostnames (`evil.example`, `api.dexscreener.com`, lookalike subdomains).
  - Verifies `/api/v1/*` allowlist rewrites directly to `https://solver.unrealized.trade/...`, rejects path traversal (`/api/v1/../admin/secret`), and forces `redirect: "error"`.
  - Verifies `status === "connecting"` and `status === "error"` throw `MixGuardBypassBlockedError` and invoke `globalThis.fetch` **0 times**.
  - Verifies `waitForSellCreditSettled` polls `GET /v1/fills/:quoteId` over `mixFetch` (never SSE `/events`) when Nym is active.
  - Verifies `fetchOffCatalogSpotPrices` (`/api/bsc-spot`) and custom `0x` `lookupBep20Token` (`/api/bsc-token-lookup` + `/v1/rpc-proxy/bnb`) route strictly through `mixFetch` (0 clearnet calls).
  - Verifies trade lock refuses connect/disconnect while a trade or settlement watch is active.
  - Verifies `Request` GET does not read a body and `init.headers` replaces `Request.headers` cleanly.
  - Verifies `Visibility` removes `"ip"` from `Solver`'s visible fields when Nym is active.
- **`@unrlzd/blindfill` CLI (`scripts/try-invite.test.mjs`: `26/26` passing):**
  - Parses `--nym` / `--nym-ipr`, rejects `--nym-ipr` without `--nym`, rejects `--via-proxy` combined with `--nym`, rejects `http://` solver under `--nym`.
  - Enforces fail-closed `CliMixGuard` (`0` clearnet `fetch` calls when tunnel is not ready) and routes `@nymproject/mix-tunnel` diagnostics to `stderr` so `--nym --json` emits pure parseable JSON on `stdout`.
  - Fails closed with the exact `npx -y -p @nymproject/mix-fetch@3.1.2 -p @unrlzd/blindfill@latest blindfill ...` command when the optional peer package is missing.
  - Core SDK size check unchanged: `raw=34.7 KB, gzip=12.5 KB` (limit `100.0 KB`).

---

## 5. Known Tradeoffs & Honest Limitations

1. **Public market data stays on edge:** Charts, catalog listings, ticker tape, and token logos intentionally stay on fast clearnet edge so browsing stays instant while sensitive identity, quote, fill, settlement, and wallet-scan calls route over Nym.
2. **CLI TLS binding under `--nym`:** Direct TCP `tls.connect` SPKI socket inspection is skipped under `--nym` so the client does not leak its real IP to `solver.unrealized.trade`. End-to-end TLS uses rustls WebPKI inside the Nym tunnel (`tlsBinding: "webpki-over-nym-tunnel"`), and the full binary Intel TDX DCAP Quote v4 (Intel SGX Root CA, debug off, pinned `MRTD`, `composeHash`, `RTMR3`, and `report_data`) is still cryptographically verified client-side over `mixFetch`.
3. **Browser reconnect after disconnect:** Because `@nymproject/mix-tunnel@0.3.7` WASM cannot be re-initialized after `disconnectMixTunnel()`, clicking **Disconnect** sets `needsReload: true` and presents a clean one-click **Reload & Reconnect** action.
4. **Occasional exit-node TCP variance:** Public Nym IPR exits can occasionally return transient `IO error: TCP connection failed` (observed once in 6 live probes). In fail-closed mode, errors surface visibly and **never** downgrade silently to clearnet.
