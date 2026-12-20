# Threat Model: BlindFill BNB

Public blockchains leak your wallet history on the first swap. On BNB Smart Chain (`chainId: 56`), buying a Four.meme or PancakeSwap token from a funded wallet links your deposit address to every trade that follows. BlindFill BNB breaks that link by keeping USDC inside NEAR Confidential Intents (`intents.far`) and delivering tokens into a fresh, zero-history BSC wallet (`W_k`) derived on your device.

Below is who can attack this setup, what each layer protects, and where the real limits sit today.

## 1. Threat Actors

- **Public chain trackers and copy-bots (Bubblemaps, GMGN, Cielo, Arkham).** They watch BSC blocks, holder graphs, funding edges, sizes, and timing to cluster wallets and copy entries.
- **Host or cloud operator.** Anyone controlling the VPS or hypervisor outside the Intel TDX enclave who tries to read solver memory, tamper with code, or swap TLS certificates.
- **Malicious token, spoofed quote, or tampered sell payload.** A bad contract or compromised server returning an inflated quote, an unallowlisted spender, or a swap that routes sell proceeds to an attacker.
- **Network or proxy abuser.** Someone probing the Cloudflare Pages proxy for SSRF, path traversal, admin endpoints, mutating RPC calls, or replay of signed intents.
- **Passive RPC observer.** A public BSC RPC provider logging your IP address alongside the `W_k` addresses your browser queries.

## 2. Trust Boundaries

```text
Browser / Device
  - Holds the 32-byte demo root seed, intents.far Ed25519 key, and W_k secp256k1 keys
  - Checks quote amounts, transfer intent fields, sell calldata ABI, and TDX pins locally
       |
       | HTTPS (script-src 'self', frame-ancestors 'none')
       v
Cloudflare Pages Edge Proxy (functions/api/[[path]].ts)
  - Forwards only allowlisted BlindFill GET/POST routes to solver.unrealized.trade
  - Blocks admin paths, non-BNB RPCs, redirects, non-image logos, and mutating RPC methods
  - Sets Content-Security-Policy: default-src 'none'; sandbox on all /api/* replies
       |
       | HTTPS (Let's Encrypt ACME TLS terminated inside the enclave via dstack-ingress:2.8)
       v
Phala Cloud Intel TDX Enclave (App ID 61efc8efa1af05aded750b9ad0f7ca27e4601a3d)
  - Quotes fills, locks float, executes Four.meme / PancakeSwap buys, credits closed-loop sells
  - Writes inflight-obligations.json only during the fill window, then deletes it on finish
  - Keys deliveredPositions with HMAC-SHA256 salt (no plaintext userFarId -> W_k table)
       |
       +--> NEAR Confidential Intents / 1Click HTTP (Layer 1 private USDC leg)
       +--> Public BNB Smart Chain (56): Four.meme / PancakeSwap (Layer 2 public DEX leg)
```

## 3. What Public BSC Sees vs What Stays Hidden

| Action | Public BSC Observer Sees | Hidden From Public BSC |
| --- | --- | --- |
| **Buy** | Solver float wallet calls Four.meme `TokenManager2` (`0x5c95…762b`) or PancakeSwap V2/V3 and sends tokens plus `0.00035 BNB` gas dust to fresh `W_k`. | Your identity, `intents.far` account ID, funding source, and prior `W_j` wallets. |
| **Idle cash** | Zero BSC transactions. | Your private `intents.far` USDC balance and transfer history. |
| **Sell** | `W_k` approves an allowlisted router and swaps back to the solver float. No link back to your deposit wallet. | Net USDC credited to your `intents.far` account and gas-dust refund math. |
| **Custody** | Tokens sit directly in your device-derived `W_k` (`m/44'/60'/0'/0/k`). | `$0` user funds held by UNRLZD. Idle USDC stays in your own `intents.far` account. |

## 4. Intel TDX Enclave Pinning

The live solver runs on Phala Cloud Intel TDX (`--no-dev-os`, `--no-public-logs`). Anyone can inspect the hardware quote at `https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d`.

- **Pinned values checked in `src/api.ts` (`evaluateLiveAttestation`) and tested in `tests/attestation.test.ts`:**
  - `App ID`: `61efc8efa1af05aded750b9ad0f7ca27e4601a3d`
  - `MRTD`: `2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70`
  - `composeHash`: `032648fcc52a9d824dd3c5bc2caba885d11edc849be930522c6065c4171fdba8`
  - `RTMR3`: `1af3880e331a550c19c0bc81806778f787aaed4a68549dd2c2e22418ef7f27ab6d942eab78e6994111cde77af76bcb86`
  - `GHCR digest`: `ghcr.io/unrlzd/blindfill-solver@sha256:5e5bba576c7c4138b651c7193411bdab75ec5459448c2cc083649f8ffdff3435`
- **Certificate binding.** `DstackAttestationProvider` hashes `tlsPubkeySha256 || solverFarId || canonicalChainAddrs` into Intel TDX DCAP Quote v4 `report_data` (`5,010` bytes live).
- **What the browser checks vs what Phala Trust Center checks.** In the browser, `@unrlzd/blindfill` checks that `mode === "phase2-intel-tdx"`, the pinned `MRTD`, `composeHash`, and `RTMR3` match, and `report_data` matches the enclave keys. Because Cloudflare Pages terminates HTTPS before forwarding to the enclave, full Intel DCAP certificate-chain verification happens on Phala Trust Center (or via a Node/CLI DCAP verifier). We label this directly in the UI rather than pretending the browser verifies the full DCAP chain.
- Local or non-TEE hosts report `mode: "phase1-non-tee"` and `teeVerified: false`.

## 5. Client and Edge Guards

- **Keys stay on your device.** Demo root seeds are created in the browser (`getOrCreateBrowserDemoSeed` in `src/api.ts`) and never sent to `/v1/demo/login`. Only the derived public `clientFarAccountId` is sent. Both `intents.far` Ed25519 signatures and `W_k` secp256k1 signatures run locally.
- **Pre-sign buy checks (`src/api.ts`, `src/lib/limits.ts`).** Before signing a buy, the client confirms `token.executable === true`, checks that `BigInt(quote.payAmount)` matches `quote.payAmountUsd` within `$0.01`, enforces the BNB overhead cap (`2% + $0.28`), checks DexScreener BSC spot when a pool is indexed (falling back to catalog price on pre-graduation Four.meme curves), runs `verifyTransferIntentPayload()` on every payment branch, and rejects any token other than `FAR_USDC`.
- **Local sell calldata decoding (`validateBnbSellSteps` in `src/lib/limits.ts`, tested in `tests/sell-guard.test.ts`).**
  - Rejects any non-`evm-steps` payload, requires `chainId === 56`, requires a non-empty `solverChainAddress` matching the buy fill, caps steps at `1..5`, and allows at most `1` `sweep` and `2` `sweep-bonus` steps (empty data, solver recipient only, `<= 5 BNB`).
  - Decodes every contract call before signing:
    - Token contract: only ERC-20 `approve(0x095ea7b3)` with `spender` in `ALLOWED_BNB_ROUTERS` and `amount <= sellRaw`.
    - Four.meme `TokenManager2` (`0x5c95…762b`): only `sellToken(0x3e11741f)` for the held token with `amount <= sellRaw`.
    - PancakeSwap V2 (`0x10ed…024e`): only `swapExactTokensForETHSupportingFeeOnTransferTokens(0x791ac947)` with `recipient == attestedSolver` and `amountIn <= sellRaw`.
    - PancakeSwap V3 SmartRouter (`0x13f4…68dd4`): only `multicall(0xac9650d8)` containing two calls: `exactInputSingle(0x04e45aaf)` (`tokenIn == heldToken`, `recipient` is router `ADDRESS_THIS` or `attestedSolver`, `amountIn <= sellRaw`) followed by `unwrapWETH9(0x49404b7c)` (`recipient == attestedSolver`).
- **Cloudflare Pages proxy (`functions/api/[[path]].ts`, tested in `tests/proxy.test.ts`).** Allowlists only required BlindFill GET/POST routes, blocks path traversal, encoded slashes, admin endpoints, and non-BNB RPC proxies, parses `/v1/rpc-proxy/bnb` bodies so only read-only `eth_getBalance` and `eth_call` pass, forwards `authorization` solely on `/v1/rail/v0/account/balances`, requires `image/{png,jpeg,webp,gif,avif}` on `/v1/logo-proxy`, blocks redirects, and sets `Content-Security-Policy: default-src 'none'; sandbox`.
- **Browser CSP (`public/_headers`).** Locks down `script-src 'self'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, and scoped `connect-src`.
- **Replay protection.** Single-use `consumedDeposits`, `consumedQuotes`, and `consumedTxHashes` persist atomically (`0600`) inside the enclave.

## 6. Known Limits and Residual Risks

1. **1Click Layer-1 relay visibility.** Private `intents.far` transfers currently run over `OneClickFarTransport` (1Click HTTP) instead of direct WebSocket clearing. The `intents.far` shard committee, SHIELD screening, and the 1Click relay can see Layer-1 transfers. Public BSC explorers and chain trackers still see no link.
2. **Swap size and timing on BSC.** Public observers still see trade amounts and block timestamps on BNB Chain. **Stealth Split** splits buys across 2 to 3 fresh `W_k` wallets with staggered delays. Do not consolidate tokens or leftover dust from multiple `W_k` wallets into one public address.
3. **Mid-broadcast crash window.** During the 2 to 5 second BSC fill window, temporary refund data sits in `inflight-obligations.json` and is deleted as soon as the fill finishes. Failures before broadcast refund automatically. A crash after `BUY_STARTED` is not auto-refunded (to avoid double-spend) and requires operator reconciliation until the automated on-chain reconciler ships.
4. **RPC IP metadata.** Using **Direct BSC RPC** in the `Zero-Custody` scanner sends your browser IP to public BSC nodes alongside the scanned `W_k` addresses. Default **Proxy RPC** (`/api/v1/rpc-proxy/bnb`) or a VPN avoids that leak.
5. **TDX side-channels and runtime.** Standard Intel TDX side-channel limits apply. The solver runs in TypeScript inside `dstack` today ahead of a planned static Rust binary.
6. **External protocol risk.** Four.meme graduation transitions, PancakeSwap liquidity/MEV, unverified BEP-20 hooks, and external RPC or 1Click outages sit outside BlindFill's control.
7. **Browser storage.** Demo seeds saved in `localStorage` can be read by a malicious browser extension or anyone with local access to your machine. Download your Recovery Kit (`.json`) in `POC -> Zero-Custody` and clear browser storage on shared devices.
