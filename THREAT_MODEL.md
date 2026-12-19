# Threat Model — BlindFill BNB

This document covers threat actors, trust boundaries, cryptographic guarantees, and honest residual risks for `bnb.unrealized.trade` and the BlindFill Solver on BNB Chain (`chainId: 56`).

## 1. Threat Actors

- **Public chain observer (Bubblemaps, Arkham, copy-bots):** Reads all BSC transactions, token holder graphs, timing, and amounts to cluster wallets and copy entries.
- **Curious or compromised host operator:** Controls the VPS/hypervisor outside the Intel TDX trust domain and tries to inspect Solver memory, inject code, or swap TLS certificates.
- **Malicious or buggy token / spoofed quote:** Attempts to drain funds via deceptive BEP-20 contracts, inflated quotes, honeypots, or mismatched routing payloads.
- **Network / proxy attacker:** Attempts SSRF, path traversal, open-proxy abuse against the edge proxy, or replay of signed intents / quotes / deposit addresses.
- **Passive RPC observer:** Logs client IP addresses alongside queried BSC wallet addresses to correlate a user's derived `W_i` accounts.

## 2. Trust Boundaries

```text
[User Device]
  - Holds 32-byte root seed, intents.far Ed25519 key, and W_i secp256k1 keys
  - Verifies quote fields, sell payload targets, and TDX structural bindings
       |
       | HTTPS (strict CSP, zero inline scripts)
       v
[Cloudflare Pages Edge Proxy: functions/api/[[path]].ts]
  - Forwards strictly allowlisted paths to solver.unrealized.trade
  - Rejects arbitrary hosts, methods, and non-allowlisted RPC methods
       |
       | HTTPS (Let's Encrypt ACME TLS terminated inside enclave via dstack-ingress:2.8)
       v
[Phala Cloud Intel TDX Enclave: App ID 61efc8efa1af05aded750b9ad0f7ca27e4601a3d]
  - Executes quotes, float locks, Four.meme/PancakeSwap buys, closed-loop sells
  - Transient inflight-obligations.json during fill window; unlinked on completion
  - HMAC-SHA256 salted deliveredPositions keys (no plaintext userFarId -> W_i table)
       |
       +--> [NEAR Confidential Intents / 1Click HTTP] (Layer 1 private USDC leg)
       +--> [Public BSC Chain: Four.meme / PancakeSwap] (Layer 2 public DEX leg)
```

## 3. What Public BSC Sees vs What Stays Confidential

| Surface | Public BSC Observer Sees | Stays Confidential |
| --- | --- | --- |
| Buy entry | Solver hot wallet calls Four.meme `TokenManager2` or PancakeSwap V2/V3 and delivers tokens + gas dust to fresh `W_i` | Trader identity, `intents.far` account ID, funding origin, and prior `W_j` wallets |
| Private cash | Zero public BSC transactions | Private `intents.far` USDC balance, deposit history, and builder/invite metadata |
| Sell exit | `W_i` approves and swaps back to Solver float; no link back to trader's deposit wallet | Net USDC credit to trader's `intents.far` account and gas-dust refund accounting |
| Custody at rest | Tokens sit directly in user-derived `W_i` | `$0` resting USDC custody held by UNRLZD; idle USDC remains self-custodial in `intents.far` |

## 4. Hardware Intel TDX Attestation & Binding

The production Solver runs inside a Phala Cloud Intel TDX enclave (`--no-dev-os`, `--no-public-logs`) verifiable at `https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d`.

- **Pinned measurements:**
  - `App ID`: `61efc8efa1af05aded750b9ad0f7ca27e4601a3d`
  - `MRTD`: `2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70`
  - `composeHash`: `032648fcc52a9d824dd3c5bc2caba885d11edc849be930522c6065c4171fdba8`
  - `RTMR3`: `1af3880e331a550c19c0bc81806778f787aaed4a68549dd2c2e22418ef7f27ab6d942eab78e6994111cde77af76bcb86`
  - `GHCR digest`: `ghcr.io/unrlzd/blindfill-solver@sha256:5e5bba576c7c4138b651c7193411bdab75ec5459448c2cc083649f8ffdff3435`
- **Hardware `report_data` binding:** `DstackAttestationProvider` binds `SHA256(tlsPubkeySha256 || solverFarId || canonicalChainAddrs)` for the enclave's live Let's Encrypt ACME TLS certificate into Intel TDX DCAP Quote v4 `report_data`.
- **Important client verification note:** `@unrlzd/blindfill`'s `verifyTdxAttestation()` validates structural fields (`mode`, pinned `MRTD`, `composeHash`, `RTMR3`, and `report_data` binding) inside the browser. Because browser HTTPS terminates at Cloudflare Pages before reaching the Solver enclave, the browser badge reads **TDX Pins OK** rather than claiming end-to-end cryptographic DCAP verification of each quote/fill. Full hardware DCAP quote-chain verification runs via Phala Trust Center (or a caller-supplied DCAP `tdxQuoteVerifier`).
- Non-TEE/local hosts report `mode: "phase1-non-tee"` and `teeVerified: false`.

## 5. Client-Side & Edge Controls

- **Local key isolation:** Device root seeds are generated and used strictly in the browser (`demo_code` stores a per-code disposable seed in `localStorage` for session recovery; `beta_invite` persistence is **off by default** and opt-in via "Remember in this browser"). Both `intents.far` Ed25519 signatures and `W_i` secp256k1 signatures run client-side. Private beta login strictly validates the exact `blindfill-beta-auth:v1:` challenge format, account ID, and expiry before signing — rejecting any JSON or intent payload.
- **Pre-sign intent & quote verification:** `executePrivateBuy` verifies `token.executable === true`, ties `BigInt(quote.payAmount)` directly to `quote.payAmountUsd` (within `$0.01`), applies the BNB overhead cap (`2% + $0.28`), runs DexScreener independent price sanity checks when available, and calls `verifyTransferIntentPayload()` before signing.
- **Client-side sell calldata guard & allowlist:** Before signing sells, `validateBnbSellSteps()` requires a non-empty attested `solverChainAddress`, `chainId === 56`, max 1 `sweep` / 2 `sweep-bonus` steps, and decodes calldata: token calls must be ERC-20 `approve(spender ∈ ALLOWED_BNB_ROUTERS, amount ≤ sellRaw)`; Four.meme `sellToken` must target the held token; PancakeSwap V2 swaps must route proceeds strictly to the Solver address.
- **Replay protection:** Single-use `consumedDeposits`, `consumedQuotes`, and `consumedTxHashes` persist atomically (`0600`) on the Solver.
- **Cloudflare Pages allowlist:** `functions/api/[[path]].ts` proxies only allowlisted BlindFill routes, inspects `/v1/rpc-proxy/bnb` bodies to permit only `eth_getBalance`, `eth_call`, and `eth_getTransactionCount`, forwards `authorization` solely on `/v1/rail/v0/account/balances`, enforces `image/{png,jpeg,webp,gif}` on `/v1/logo-proxy`, blocks redirects, and adds `Content-Security-Policy: default-src 'none'; sandbox` on all `/api/*` responses.
- **Content Security Policy:** `public/_headers` enforces `script-src 'self'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, and scoped `connect-src` (`style-src 'unsafe-inline'` supports runtime chart/toast styling; `img-src https:` permits token icon fallback URLs).

## 6. Residual Risks & Honest Limitations

1. **1Click Layer-1 relay visibility:** Layer-1 private transfers currently settle over `OneClickFarTransport` (1Click HTTP) rather than direct `SolverBusWsTransport` (pending NEAR Confidential Solver Slot approval). As a result, the `intents.far` shard committee, SHIELD screening, and the 1Click relay observe Layer-1 transfers.
2. **Post-`BUY_STARTED` manual recovery boundary:** During the ~2–5 s BSC fill window, transient refund metadata is written to `inflight-obligations.json` and unlinked immediately upon completion. Pre-broadcast failures refund automatically, whereas a crash after `BUY_STARTED` is intentionally *not* blind-refunded to prevent double-spend. Until the automated post-`BUY_STARTED` on-chain reconciler ships, mid-broadcast crashes require manual operator reconciliation.
3. **RPC network metadata:** Calling public BSC RPC nodes directly exposes the browser's IP address alongside scanned `W_i` addresses. Routing scans through `/api/v1/rpc-proxy/bnb` (default), a personal VPN, or a private RPC reduces IP clustering.
4. **Amount/timing & post-exit correlation:** Public chain observers still see swap sizes and block timestamps on BSC. **Stealth Split** splits eligible orders across multiple fresh `W_i` addresses with staggered timing, and users should avoid consolidating dust or tokens from multiple `W_i` wallets into a single public address.
5. **TDX side-channels & runtime stack:** Standard Intel TDX hardware side-channel limits apply. The Solver currently runs in TypeScript ahead of the planned static Rust enclave binary (`solver-rs`).
6. **External protocol & liquidity risk:** Four.meme bonding-curve graduation transitions, PancakeSwap liquidity/MEV/sandwich exposure, unverified BEP-20 contracts, and external RPC or 1Click outages sit outside BlindFill's control.
7. **Browser-side key exposure:** A compromised browser extension, malware, or physical device access can read any root seed stored in `localStorage`. Users holding meaningful beta balances should download their recovery kit and clear saved browser roots on shared machines.
