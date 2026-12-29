# What Is New in BlindFill BNB

BlindFill BNB builds on top of UNRLZD's open SDK and Intel TDX solver. Here is the exact split between prior work and what was built new for BNB Chain and Four.meme.

## Prior Work (Credited)

- **Key derivation and signing (`@unrlzd/blindfill`):** SHA-512 root expansion, SLIP-0010 Ed25519 `intents.far` derivation (`m/44'/397'/2'/0'/0'`), BIP-32 secp256k1 wallet derivation (`m/44'/60'/0'/0/k`), local EIP-1559 transaction signing, `verifyTransferIntentPayload`, and `scanDerivedWallets`.
- **Settlement rail and solver core:** `ConfidentialIntentsRail` (1Click HTTP `intents.far` clearing), `BlindFillClient`, `FloatLedger` float locks, HMAC-salted `deliveredPositions` closed-loop sell enforcement, `AutoRebalancer`, and `inflight-obligations.json` crash journaling.
- **Intel TDX enclave host:** Phala Cloud `dstack` enclave (`App ID 61efc8efa1af05aded750b9ad0f7ca27e4601a3d`, `--no-dev-os`, `--no-public-logs`) with Let's Encrypt ACME TLS inside the enclave (`dstack-ingress:2.8`).
- **Prior chain executors:** NEAR (Rhea/Ref and NEP-366 gasless sells), Solana (Jupiter V0 and Jito), Base (`8453`), and Robinhood Chain (`4663`).

## Built New for BlindFill BNB

1. **BNB Smart Chain (`chainId: 56`) in `@unrlzd/blindfill` and the live enclave.**
   Added `"bnb"` across the SDK, CLI (`--chain=bnb`), solver float ledger, and live Phala TDX enclave (pinned in `deploy/phala/enclave-pin.json`). Parameterized BSC gas pricing and bundled refundable `0.00035 BNB` gas dust atomically into fresh `W_k` wallets so traders do not need to pre-fund gas.
2. **Four.meme bonding-curve and PancakeSwap V2/V3 routing.**
   Wired Four.meme `TokenManager2` (`0x5c952063c7fc8610FFDB798152D69F0B9550762b`) and `TokenManagerHelper3` (`0xF251F83e40a78868FcfA3FA4599Dad6494E46034`) for active bonding-curve quotes, buys, sells, and on-chain `bondingProgressPct` batch enrichment in `functions/api/bnb-catalog.ts`. Added PancakeSwap V2 and V3 SmartRouter routing for graduated and open-market BEP-20 tokens.
3. **Layer 0 Nym 3-hop Mixnet privacy (`src/lib/nymTransport.ts` and CLI `--nym`).**
   Integrated lazy-loaded `@nymproject/mix-fetch@3.1.2` (`0 bytes` initial load, no `COEP: require-corp`) behind a fail-closed `MixGuard` that rewrites sensitive auth, attestation, quote, fill, sell, and `intents.far` traffic directly to `https://solver.unrealized.trade` (zero clearnet fallback), switches settlement watches from SSE to `mixFetch` polling (`GET /v1/fills/:quoteId`), routes `/api/bsc-spot` and custom `0x` `/api/bsc-token-lookup` calls over Nym, adds a 3rd `Nym Mixnet` tab to `POC -> Zero-Custody` wallet recovery, dynamically redacts `Solver` IP visibility in `Privacy proof`, and adds optional `--nym` / `--nym-ipr` support to `@unrlzd/blindfill` while keeping core SDK size at `12.5 KB` gzipped.
4. **Local BNB sell calldata ABI verification (`src/lib/limits.ts`).**
   Before signing any sell locally, the browser decodes every step: ERC-20 `approve` spender and amount, Four.meme `sellToken` token and amount, PancakeSwap V2 swap recipient and amount, and PancakeSwap V3 `multicall` (`exactInputSingle` plus `unwrapWETH9` recipient). Buy paths verify `verifyTransferIntentPayload`, `FAR_USDC`-only totals, BNB overhead caps, and independent DexScreener BSC spot prices when indexed.
5. **Hardened Cloudflare Pages edge proxy (`functions/api/[[path]].ts`).**
   Allowlists only required BlindFill routes to `solver.unrealized.trade`. It blocks admin endpoints, pause routes, non-BNB RPC proxies, redirects, and non-image logos. For `/v1/rpc-proxy/bnb`, it parses the JSON-RPC body so only `eth_getBalance` and `eth_call` pass. It forwards `authorization` only on `/v1/rail/v0/account/balances`, and sets `default-src 'none'; sandbox` on every `/api/*` reply.
6. **Ungated BNB-only `MVP | POC` trading terminal (`https://bnb.unrealized.trade`).**
   Opens straight into `60+` live BNB markets with a clean top-right `Login` modal for pre-funded judge demo codes (`$5` faucet, `$5` max swap) and a native liquid-glass `Nym` header pill + status popover. Includes `All | Four.meme | PancakeSwap | Flap` discovery, live Four.meme bonding-curve progress rings, paste-any-`0x` BEP-20 lookup, `klinecharts@10.0.3` 5m candles with drawing tools, live on-chain swap tape, Direct and Stealth Split execution, `POC -> Zero-Custody` with live TDX pins and `Proxy | Direct | Nym Mixnet` BSC wallet recovery, `POC -> Architecture & SDK` with clickable mainnet BscScan receipts, and the bottom-right `AI / CLI` dock (`--chain=bnb`, optional `--nym`).
7. **Automated tests, CI, live proofs, and mainnet receipts.**
   Expanded to `101/101` passing Vitest tests across `12` suites (`tests/{nym-transport,proxy,limits,sell-guard,attestation,api,insights,launchpad,catalog-and-proxy,format-error,session-key,ui}.test.*`), `26/26` CLI tests in `UNRLZD/blindfill`, GitHub Actions CI with SHA-256-verified `gitleaks v8.30.1`, live Playwright + CLI Nym routing proofs (`NYM_ROUTING_REPORT.md`), and live mainnet Buy -> 100% Sell receipts on both Four.meme (`BLIQ`) and PancakeSwap (`CAKE`).
