# What Is New in BlindFill BNB

## Prior Work (Credited)

BlindFill BNB builds directly on UNRLZD's prior open SDK and Solver infrastructure in [`@unrlzd/blindfill`](https://www.npmjs.com/package/@unrlzd/blindfill) (`0.2.0`):

- **Client key derivation & signing (`@unrlzd/blindfill`):** Domain-separated SHA-512 root expansion, SLIP-0010 Ed25519 `intents.far` account derivation (`m/44'/397'/2'/0'/0'`), BIP-32 secp256k1 fresh EVM wallet derivation (`m/44'/60'/0'/0/i`), local EIP-1559 transaction signing, `verifyTransferIntentPayload`, and `scanDerivedWallets`.
- **Settlement rail & Solver core:** `ConfidentialIntentsRail` (1Click HTTP `intents.far` clearing), `BlindFillClient` quote validation, `FloatLedger` reservation/locking and HMAC-salted `deliveredPositions` closed-loop sell enforcement, `AutoRebalancer` single-flight float top-ups, and `inflight-obligations.json` crash journaling.
- **Intel TDX enclave deployment:** Live Phala Cloud `dstack` enclave (`App ID 61efc8efa1af05aded750b9ad0f7ca27e4601a3d`, `--no-dev-os`, `--no-public-logs`) with Let's Encrypt ACME TLS terminating inside the enclave (`dstack-ingress:2.8`) and public verification on `trust.phala.com`.
- **Prior chain executors:** NEAR (Rhea/Ref + NEP-366 gasless sells), Solana (Jupiter V0 + Jito), Base (`8453`), and Robinhood Chain (`4663`).

## Built New for BlindFill BNB

Everything below is new for this standalone BNB Chain & Four.meme release (`https://bnb.unrealized.trade`):

1. **BNB Chain execution (`chainId: 56`):** Added BSC support across `@unrlzd/blindfill` `0.2.0`, fresh `W_i` derivation on `chain: "bnb"`, BNB float budgeting, and BNB-specific leg overhead and gas-dust refund handling.
2. **Four.meme bonding-curve routing:** Integrated `TokenManager2` and `Helper3` quoting/execution for active Four.meme bonding curves, surfaced live `bondingProgressPct` in discovery and chart headers, and wired PancakeSwap V2 / V3 smart-router fallback for graduated and open-market pairs.
3. **Cloudflare Pages allowlisted edge proxy:** Added `functions/api/[[path]].ts` to forward strictly allowlisted `/api/*` solver routes under tight CSP headers (`public/_headers`) with zero solver secrets in the browser bundle.
4. **Strictly-BNB monochrome terminal UI:** Standalone Vite + React 19 app styled to the UNRLZD black-and-white design bar (`Schibsted Grotesk` + `Chivo Mono`, `#50e397` / `#f16a6a` reserved strictly for buy/sell CTAs, deltas, and candles), featuring:
   - `All` / `Four.meme` / `PancakeSwap` discovery with paste-any-BEP-20-CA read-only lookup
   - Live `klinecharts@10.0.3` candles across `1m / 5m / 15m / 1H / 4H / 1D` with 4s SSE updates
   - Instant Private Buy / Sell ticket with Direct vs Stealth Split toggle, slippage popover, transparent fee display (`1.50% / 0.50%`, or `1.20% / 0.40%` Founding Beta), and collapsible Execution Trace
   - Responsive mobile tab navigation (`Chart`, `Trade`, `Tokens`, `Privacy`) with zero horizontal overflow at `390×844`
5. **Dual Access Gate & self-funded beta drawer:** Judges land straight in read-only mode with live charts and TDX proof visible, then choose `Judge Demo` (`demo_code`, `$10` faucet / `$2` max swap) or `Private Beta` (`beta_invite`, Ed25519 challenge-response, local root seed create/import/backup, self-funded 1Click deposit/withdraw drawer at `$0` BlindFill fee).
6. **Privacy Proof Panel:** Dedicated side-by-side comparison of public BSC transactions versus confidential `intents.far` state, live pinned Intel TDX attestation inspector (`MRTD`, `composeHash`, `RTMR3`, `App ID`, raw DCAP quote bytes, Phala Trust Center link), Proxy vs Direct public BSC RPC toggle, interactive `W_0..W_n` wallet scanner, and downloadable recovery kit.
7. **Scoped verification & CI:** SSR component render tests (`tests/ui.test.tsx`), unit tests covering proxy allowlist/limits/sell guards/attestation/API, and `.github/workflows/ci.yml` running `pnpm typecheck`, `pnpm test`, `pnpm build`, and `gitleaks`.
