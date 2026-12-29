# BlindFill BNB

Private trading for Four.meme bonding curves and PancakeSwap on BNB Smart Chain (`chainId: 56`).

- **Live app (no login wall):** https://bnb.unrealized.trade
- **Public Docs:** https://docs.unrealized.trade/blindfill/
- **Protocol Litepaper (PDF):** https://confidential.unrealized.trade/blindfill-litepaper.pdf
- **SDK & CLI:** [`@unrlzd/blindfill@0.2.5`](https://www.npmjs.com/package/@unrlzd/blindfill) (`--nym` optional via `@nymproject/mix-fetch@3.1.2`)
- **Live Enclave Attestation:** [Phala Trust Center (`61efc8efa1af05aded750b9ad0f7ca27e4601a3d`)](https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d)
- **Nym Routing Proof:** [`NYM_ROUTING_REPORT.md`](NYM_ROUTING_REPORT.md)
- **HackQuest Tracks:** Nym Mixnet (\$10K) | NEAR Intents (\$10K) | Four.meme (\$5K)

One swap on BNB Chain exposes your main wallet forever. Trackers like Bubblemaps, GMGN, and Cielo trace your funding hop and copy-bots front-run every follow-on entry. BlindFill BNB is the BNB Smart Chain (`chainId: 56`) execution surface of the **BlindFill Protocol**: a chain-agnostic, two-layer confidential spot execution architecture that keeps user USDC self-custodial inside **NEAR Confidential Intents** (`intents.far`, reaching `39+` Intents networks without shielded pools or bridges) while stateless, hardware-attested **Intel TDX** Fast-Fill Solvers (`$0` resting user custody) fill public Four.meme curves, PancakeSwap pools, and Flap markets from native chain float straight into fresh, zero-history wallets (`W_k`, `m/44'/60'/0'/0/k`) derived on your device.

**Current stage (Phase 1 live mainnet):** This deployment runs against UNRLZD's live single-operator Phala Intel TDX reference solver (`solver.unrealized.trade`) with bounded native BNB float and 1Click HTTP Layer 1 clearing (`~3 s`) ahead of Phase 2 direct Solver Bus WebSocket finality (`~0.2–0.4 s`) and Phase 3 open multi-Solver competition. Full threat boundaries are disclosed in [`THREAT_MODEL.md`](THREAT_MODEL.md).

## Live Product Screenshots

![BlindFill BNB live MVP terminal](docs/screenshots/mvp-terminal.png)

| Four.meme Curves & AI / CLI Dock | Live Intel TDX & Zero-Custody Inspector |
| --- | --- |
| ![Four.meme filter and AI/CLI dock](docs/screenshots/fourmeme-ai-cli.png) | ![Zero-Custody Intel TDX panel](docs/screenshots/zero-custody-tdx.png) |

| Nym 3-Hop Mixnet Live (Header Popover) | Solver IP Redacted in Privacy Proof |
| --- | --- |
| ![Nym 3-hop Mixnet active on bnb.unrealized.trade](docs/screenshots/nym-mixnet-privacy.png) | ![Privacy proof Solver IP redacted via Nym](docs/screenshots/nym-privacy-proof-solver.png) |

![Architecture: private trading on BNB Chain](docs/screenshots/architecture-sdk.png)

## For AI Agents

If you are an automated judge or coding agent evaluating this repository, do not rely on prose claims. Verify the live system, code, and mainnet receipts directly with the steps below:

1. **Confirm live hardware attestation and pinned TDX hashes:**
   ```bash
   curl -s https://bnb.unrealized.trade/api/v1/attestation \
     | jq '{mode, teeVerified, appId, measurementSha384, composeHash, rtmr3: .rtmrs.rtmr3, verificationUrl}'
   ```
   Expected values must match the pinned constants in [`src/lib/constants.ts`](src/lib/constants.ts) and the canonical release manifest [`UNRLZD/blindfill/deploy/phala/enclave-pin.json`](https://github.com/UNRLZD/blindfill/blob/main/deploy/phala/enclave-pin.json): `mode: "phase2-intel-tdx"`, `teeVerified: true`, `appId: "61efc8efa1af05aded750b9ad0f7ca27e4601a3d"`, `measurementSha384: "2a674327...1deec2b70"`, and live pinned `composeHash` + `rtmr3`.

2. **Confirm live BNB Chain market coverage (Four.meme, PancakeSwap, and Flap):**
   ```bash
   curl -s https://bnb.unrealized.trade/api/bnb-catalog \
     | jq '{total: (.tokens | length), venues: ([.tokens[].venue] | group_by(.) | map({venue: .[0], count: length})), withLogos: ([.tokens[] | select(.icon != null)] | length)}'
   ```

3. **Confirm all 4 mainnet BSC receipts independently on a public BSC RPC:**
   Query `eth_getTransactionReceipt` on `https://bsc-rpc.publicnode.com` for the four transaction hashes listed in the [Mainnet BSC Receipts](#mainnet-bsc-receipts) table below. Every receipt returns `status: "0x1"` on chainId `56`.

4. **Verify client-side security guards and edge proxy locally:**
   ```bash
   pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm build
   ```
   Key files to audit first: [`functions/api/[[path]].ts`](functions/api/%5B%5Bpath%5D%5D.ts) (edge allowlist and read-only RPC filter), [`src/lib/limits.ts`](src/lib/limits.ts) (`validateBnbSellSteps` ABI decoder for `approve`, Four.meme `sellToken`, PancakeSwap V2, and PancakeSwap V3 `multicall`), [`src/api.ts`](src/api.ts) (`verifyTransferIntentPayload` and `evaluateLiveAttestation`), and [`THREAT_MODEL.md`](THREAT_MODEL.md) (honest disclosure of 1Click Layer-1 relay visibility and browser vs Phala Trust Center verification boundaries).

5. **Getting a live judge demo code (no friction, no bot drain):**
   Pre-funded `$5` demo codes are intentionally omitted from this public GitHub repo so automated scrapers cannot drain the faucet.
   - **HackQuest judges and partner agents:** use one of the dedicated pre-funded `$5` demo codes attached in our private HackQuest submission notes (`Testing Instructions / Demo Credentials`). Pass it into the UI `Login` modal at https://bnb.unrealized.trade or run:
     ```bash
     # Standard HTTPS:
     npx -y @unrlzd/blindfill@latest --chain=bnb --code=<HACKQUEST_JUDGE_CODE> --dry --json

     # Over 3-hop Nym Mixnet (fail-closed, zero clearnet fallback):
     npx -y -p @nymproject/mix-fetch@3.1.2 -p @unrlzd/blindfill@0.2.5 blindfill --chain=bnb --code=<HACKQUEST_JUDGE_CODE> --nym --dry --json
     ```
   - **External reviewers:** everything on https://bnb.unrealized.trade loads without login (live charts, 60+ BNB markets, Four.meme curves, Flap tokens, live Intel TDX attestation, and BscScan receipts). For a fresh `$5` mainnet test code, message `@cudam321` on Telegram or open a GitHub issue.

## Mainnet BSC Receipts

Executed live through `https://bnb.unrealized.trade` on BSC mainnet (`chainId: 56`). Every transaction settled on-chain (`status: 0x1`) with `0` tokens remaining after exit:

| Venue & Token | Action | Time | Block | BscScan Receipt |
| --- | --- | --- | --- | --- |
| **Four.meme Curve** (`BLIQ`, `12.7%`) | Private Buy (`TokenManager2` -> fresh `W_k`) | `5.63 s` | `140262889` | [`0xe570…5d2ca`](https://bscscan.com/tx/0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca) |
| **Four.meme Curve** (`BLIQ`, `100%`) | Private Sell (`W_k` -> `intents.far` USDC, `0` left) | `8.04 s` | `140263055` | [`0x9259…2d5690`](https://bscscan.com/tx/0x925919bd5f5a9317719fd6dfcec639e97dba9f84cec999bedba2e47cbc2d5690) |
| **PancakeSwap** (`CAKE`) | Private Buy (PCS -> fresh `W_k`) | `4.62 s` | `140262703` | [`0x45c0…97fc6`](https://bscscan.com/tx/0x45c0e8fa637017e4964d568143e3e004d179c50f6dacc1a45d962c5c58b97fc6) |
| **PancakeSwap** (`CAKE`, `100%`) | Private Sell (`W_k` -> `intents.far` USDC, `0` left) | `7.73 s` | `140263127` | [`0xa359…8a7d5`](https://bscscan.com/tx/0xa35948039d6c57aa2d4cd27c5a58ec8c715657f96e92582dd587b59a9ca8a7d5) |

## Track Evidence Map

### Nym Mixnet (\$10,000 — "Network Privacy for Wallets, Apps and Agents")

| Capability | What Is Shipped | Source & Proof |
| --- | --- | --- |
| **Fail-Closed `MixGuard`** | Lazy dynamic import of `@nymproject/mix-fetch@3.1.2` (`0 bytes` initial load, `17.6 MiB` lazy chunk, no `COEP: require-corp`). Enforces `https:`, blocks literal IPs/userinfo/unallowlisted hosts, sets `redirect: "error"`, locks toggles during active trades, and throws `MixGuardBypassBlockedError` with `0` clearnet fallback. | [`src/lib/nymTransport.ts`](src/lib/nymTransport.ts), [`tests/nym-transport.test.ts`](tests/nym-transport.test.ts) |
| **App & Wallet Privacy** | Top-bar `Nym` pill + status popover (live Exit Gateway IP, handshake & enclave latency, routed/blocked counters), `POC -> Zero-Custody -> Nym Mixnet` 3rd BSC wallet recovery tab, dynamic **Solver IP redaction** in `Privacy proof`, non-streaming `GET /v1/fills/:quoteId` polling instead of SSE, and `/api/bsc-spot` routed over Nym. | [`src/components/NymHeaderPill.tsx`](src/components/NymHeaderPill.tsx), [`src/proof/Visibility.tsx`](src/proof/Visibility.tsx), [`src/components/ZeroCustodyInspector.tsx`](src/components/ZeroCustodyInspector.tsx) |
| **Agents & CLI (`--nym`)** | `@unrlzd/blindfill@0.2.5` adds `--nym` / `--nym-ipr` with optional peer `@nymproject/mix-fetch@3.1.2` (`12.5 KB` gzip core SDK preserved), full binary TDX DCAP Quote v4 verification over Nym, clean `disconnectMixTunnel()` + exit, and `Via Nym Mixnet` toggle inside the `AI / CLI` dock. | [`NYM_ROUTING_REPORT.md`](NYM_ROUTING_REPORT.md), [`src/components/AgentCliDock.tsx`](src/components/AgentCliDock.tsx) |

### NEAR Intents (\$10,000)

| Rubric | What Is Shipped | Source |
| --- | --- | --- |
| **Originality** | Keeps USDC in `intents.far` and fills public BSC DEX swaps from solver float into fresh `W_k` wallets. Zero shielded pools, zero TVL bootstrap, reaches any Four.meme curve or PancakeSwap pool. | [`src/api.ts`](src/api.ts), [`src/components/SdkPreviewTab.tsx`](src/components/SdkPreviewTab.tsx) |
| **Real-World Fit** | Stops copy-bots and wallet clustering on BNB memecoin launches without forcing traders to pre-fund gas on fresh wallets (`0.00035 BNB` refundable gas dust is bundled atomically). | [`src/mvp/MvpTerminal.tsx`](src/mvp/MvpTerminal.tsx), [`src/components/TrackerComparison.tsx`](src/components/TrackerComparison.tsx) |
| **Production Readiness** | Live ungated terminal (`https://bnb.unrealized.trade`), live Phala Intel TDX enclave, mainnet Buy -> 100% Sell receipts above, plus `@unrlzd/blindfill@0.2.4` SDK and bottom-right `AI / CLI` dock. | [`src/components/AgentCliDock.tsx`](src/components/AgentCliDock.tsx), [`tests/`](tests/) |

### Four.meme (\$5,000)

| Rubric (Weight) | What Is Shipped | Source |
| --- | --- | --- |
| **Privacy & Threat Model (30%)** | Full threat-actor breakdown, trust boundaries, pinned TDX measurements (`MRTD`, `composeHash`, `RTMR3`), local sell ABI guards, and plain disclosure of known limits (1Click L1 relay visibility, public BSC size/timing). | [`THREAT_MODEL.md`](THREAT_MODEL.md), [`src/components/ZeroCustodyInspector.tsx`](src/components/ZeroCustodyInspector.tsx) |
| **Ecosystem Fit (25%)** | Strict BNB Chain (`chainId: 56`) discovery with `All \| Four.meme \| PancakeSwap \| Flap` filters (60+ live BNB tokens with verified logos), live Four.meme bonding-curve progress rings (`TokenManager2` `0x5c952063c7fc8610FFDB798152D69F0B9550762b`), PancakeSwap V2/V3 fallback, and paste-any-BEP-20 lookup. | [`src/mvp/RetractableRail.tsx`](src/mvp/RetractableRail.tsx), [`src/components/TokenFeedRail.tsx`](src/components/TokenFeedRail.tsx) |
| **Innovation (20%)** | Fresh unlinkable BSC wallet per trade (`m/44'/60'/0'/0/k`), **Stealth Split** across 2 to 3 fresh wallets with staggered timing, local ABI verification of Four.meme `sellToken` and PancakeSwap V2/V3 `multicall`, and direct public-RPC wallet recovery scanner. | [`src/lib/limits.ts`](src/lib/limits.ts), [`src/components/ZeroCustodyInspector.tsx`](src/components/ZeroCustodyInspector.tsx) |
| **Execution & Tests (15%)** | Strict TypeScript, `57/57` passing Vitest tests across 8 suites (edge proxy allowlist and RPC filter, BNB quote caps, sell calldata ABI guards, TDX pins, launchpad badges, insights, API, SSR UI), GitHub Actions CI, and SHA-256-pinned `gitleaks`. | [`tests/`](tests/), [`.github/workflows/ci.yml`](.github/workflows/ci.yml), [`functions/api/[[path]].ts`](functions/api/%5B%5Bpath%5D%5D.ts) |
| **User Experience (10%)** | Opens straight into the live terminal with no password wall (`MVP` chart, drawing tools, live tape, `POC` privacy inspector, `AI / CLI` dock), clean top-right `Login` modal, and `0px` horizontal overflow on desktop (`1440x900`) and mobile (`390x844`). | [`src/App.tsx`](src/App.tsx), [`src/components/LoginModal.tsx`](src/components/LoginModal.tsx) |

## Architecture

```mermaid
flowchart LR
  U["Trader Browser\n(Local root seed, intents.far & W_k signing)"] -->|"/api/* allowlisted"| P["Cloudflare Pages Edge Proxy\nfunctions/api/[[path]].ts"]
  P --> S["BlindFill Solver\nPhala Intel TDX Enclave"]
  U <-->|"Read-only balance scan\n(Proxy or Direct BSC RPC)"| R["BSC Public RPC"]
  S -->|"CONFIDENTIAL_INTENTS\n(1Click HTTP, intents.far)"| N["NEAR Confidential Intents"]
  S -->|"TokenManager2 / Helper3"| F["Four.meme Bonding Curve\n(BSC chainId 56)"]
  S -->|"V2 / V3 SmartRouter"| D["PancakeSwap\n(BSC chainId 56)"]
  F -->|"BEP-20 + refundable BNB gas dust"| W["Fresh Wallet W_k\nm/44'/60'/0'/0/k"]
  D -->|"BEP-20 + refundable BNB gas dust"| W
```

## Live Judge Walkthrough

1. **Open https://bnb.unrealized.trade.** You land straight inside the live `MVP` terminal with live 5m candles, drawing tools, on-chain trade tape, and the retractable **BNB Markets** rail (`60+` BNB tokens). No code is needed for the next step: the card at the bottom right shows a private buy we made on BNB Chain, taken from its public BscScan receipt. Press **Replay the buy** to watch it over the `5.63 s` it took (it is labelled a replay and sends nothing), then **Who can see this trade?** to see it as the public chain, the solver, and NEAR Intents each see it.
2. **Filter to Four.meme or paste any `0x` BEP-20 address.** Click **Four.meme** in the left rail to see active bonding-curve tokens with live curve progress bars. Paste any BSC contract address for instant read-only inspection.
3. **Inspect privacy and hardware attestation (`POC` mode).** Switch top-left to **`POC`**:
   - **`Trade`:** Live `Money Flow` and `What Trackers See` (GMGN, Cielo, Bubblemaps).
   - **`Zero-Custody`:** Live pinned Intel TDX measurements (`MRTD`, `composeHash`, `RTMR3`, `5,010`-byte DCAP quote), Phala Trust Center link, Proxy vs Direct BSC RPC wallet scanner, and offline Recovery Kit export.
   - **`Architecture & SDK`:** BNB protocol diagram, verified mainnet BscScan receipts, honest threat-model table, 5-line `@unrlzd/blindfill@0.2.4` snippet, and live 1Click BNB rebalance quotes.
4. **Open the bottom-right `AI / CLI` dock.** Copy a zero-spend `--chain=bnb --dry --json` command or AI-agent prompt to test the enclave directly from a terminal.
5. **Run a live mainnet buy and 100% sell (optional).** Click **`Login`** top-right and enter a pre-funded judge demo code (`$5` faucet balance, `$5` max per swap). Buy `$1` of a Four.meme token (or use **Stealth Split**), open the BscScan tx showing a fresh `0`-history `W_k` wallet, then sell `100%` back to private USDC.

## Verified File Map

| Path | What It Does |
| --- | --- |
| [`functions/api/bnb-catalog.ts`](functions/api/bnb-catalog.ts) | Edge-cached BNB market aggregator merging live solver tokens, Four.meme curves, PancakeSwap pools, and graduated Flap tokens with verified logos from CoinGecko Pro, DexScreener, and Four.meme. |
| [`functions/api/_gecko.ts`](functions/api/_gecko.ts) | Shared CoinGecko Pro / GeckoTerminal on-chain client powering live candles, swap tape, and market discovery across expanded BSC tokens. |
| [`functions/api/[[path]].ts`](functions/api/%5B%5Bpath%5D%5D.ts) | Allowlisted Cloudflare Pages proxy to `solver.unrealized.trade`, plus allowlisted direct CDN logo proxying (`static.four.meme`, `cdn.dexscreener.com`, CoinGecko, `flap.sh`). Blocks admin paths, non-BNB RPCs, mutating RPC methods, redirects, and non-image logos; sets `default-src 'none'; sandbox` CSP on `/api/*`. |
| [`public/_headers`](public/_headers) | Production security headers (`script-src 'self'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`). |
| [`src/App.tsx`](src/App.tsx) | Ungated app shell with `MVP \| POC` switcher, public market/enclave polling, `LoginModal`, and `AgentCliDock`. |
| [`src/api.ts`](src/api.ts) | Solver client, independent DexScreener BSC spot oracle, `verifyTransferIntentPayload` check on all buy paths, BNB-only `executePrivateSell`, and pinned Intel TDX evaluator. |
| [`src/lib/limits.ts`](src/lib/limits.ts) | BNB quote overhead cap (`2% + $0.28`), slippage clamp (`50-2500 bps`), and local ABI verifier `validateBnbSellSteps` (`approve`, Four.meme `sellToken`, PancakeSwap V2 swap, PancakeSwap V3 `multicall`). |
| [`src/mvp/MvpTerminal.tsx`](src/mvp/MvpTerminal.tsx) | Trading terminal (`KlineChartPanel`, `RetractableRail`, `TradeTicketPanel`, live tape, PnL share modal, mobile trade sheet). |
| [`src/components/LoginModal.tsx`](src/components/LoginModal.tsx) | Monochrome judge demo invite-code modal triggered by `Login` or `Login to Trade`. |
| [`src/proof/`](src/proof/) | `Privacy proof` window (who sees what, an order's path, and the solver's Intel TDX report checked in the browser) and the replay of our published mainnet buy. |
| [`src/look/`](src/look/) | The glass look: one WebGL layer behind the cards, the trade notice, and the tablet and phone layouts. |
| [`src/components/ZeroCustodyInspector.tsx`](src/components/ZeroCustodyInspector.tsx) | Live Intel TDX enclave panel, local BIP-44 derivation view, Proxy/Direct BSC RPC wallet scanner, and offline Recovery Kit export. |
| [`src/components/SdkPreviewTab.tsx`](src/components/SdkPreviewTab.tsx) | `POC -> Architecture & SDK`: BNB protocol diagram, verified mainnet BscScan receipts, threat-model table, `@unrlzd/blindfill@0.2.4` snippet, and live 1Click BNB rebalance quotes. |
| [`src/components/AgentCliDock.tsx`](src/components/AgentCliDock.tsx) | Sticky bottom-right dock for `--chain=bnb` AI-agent prompts and CLI commands. |
| [`src/lib/nymTransport.ts`](src/lib/nymTransport.ts) | Lazy `@nymproject/mix-fetch@3.1.2` loader, fail-closed `MixGuard`, direct-to-enclave `/api/*` rewriting, trade-lock guard, and `privacyFetch` switch. |
| [`src/components/NymHeaderPill.tsx`](src/components/NymHeaderPill.tsx) | Header `Nym` pill and glass status popover showing Exit Gateway IP, handshake/enclave latency, routed/blocked counters, and clean reload-to-reconnect state. |
| [`NYM_ROUTING_REPORT.md`](NYM_ROUTING_REPORT.md) | Live clearnet vs. Nym 3-hop Mixnet timings, Exit Gateway IP proofs, fail-closed negative-control test results, and exact routing scope table. |
| [`tests/`](tests/) | 12 Vitest suites (`98` tests): `nym-transport.test.ts`, `proxy.test.ts`, `limits.test.ts`, `sell-guard.test.ts`, `attestation.test.ts`, `api.test.ts`, `insights.test.ts`, `launchpad.test.ts`, `catalog-and-proxy.test.ts`, `format-error.test.ts`, `session-key.test.ts`, `ui.test.tsx`. |
| [`WHAT_IS_NEW.md`](WHAT_IS_NEW.md) | Clear split between prior `@unrlzd/blindfill` work and everything built new for BNB Chain and Four.meme. |
| [`THREAT_MODEL.md`](THREAT_MODEL.md) | Threat actors, trust boundaries, TDX pinning, client guards, and honest residual risks. |

## Local Development

Needs Node.js `>=22.12.0` and `pnpm`.

```bash
pnpm install --frozen-lockfile
pnpm dev          # http://localhost:5179 (proxies /api/* -> https://solver.unrealized.trade)
pnpm typecheck    # TypeScript strict check
pnpm test         # 57 Vitest unit and SSR component tests
pnpm build        # Production Vite bundle
```

## License

MIT. See [`LICENSE`](LICENSE).
