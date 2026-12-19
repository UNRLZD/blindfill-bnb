# BlindFill BNB

Private spot trading for BNB Chain and Four.meme bonding curves. Trades clear through NEAR Confidential Intents (`intents.far`) and execute via a Phala Cloud Intel TDX enclave (`solver.unrealized.trade`) into fresh, device-derived BSC wallets (`W_i`).

**Live terminal:** [https://bnb.unrealized.trade](https://bnb.unrealized.trade)

**HackQuest tracks:**
- NEAR Intents ($10K)
- Four.meme ($5K)

## Architecture

```mermaid
flowchart LR
  U["Trader Browser\n(Device root seed, local signing)"] -->|"/api/* allowlisted"| P["Cloudflare Pages Edge Proxy\nfunctions/api/[[path]].ts"]
  P --> S["BlindFill Solver\nPhala Intel TDX Enclave"]
  U <-->|"Read-only balance scan\n(Proxy or Direct BSC RPC)"| R["BSC Public RPC"]
  S -->|"CONFIDENTIAL_INTENTS\n(1Click HTTP, intents.far)"| N["NEAR Confidential Intents"]
  S -->|"TokenManager2 / Helper3"| F["Four.meme Bonding Curve\n(BSC chainId 56)"]
  S -->|"V2 / V3 fallback"| D["PancakeSwap\n(BSC chainId 56)"]
  F -->|"Tokens + gas dust"| W["Fresh Wallet W_i\nm/44'/60'/0'/0/i"]
  D -->|"Tokens + gas dust"| W
```

## Quickstart

Requirements: Node.js `>=22.12.0` and `pnpm`.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Local dev server listens on `http://localhost:5179` and proxies `/api/*` to `https://solver.unrealized.trade`.

### Verification commands

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Judge Test Guide

1. **Read-only inspection (no sign-in required):** Open [https://bnb.unrealized.trade](https://bnb.unrealized.trade). Live BNB tokens, Four.meme bonding curve progress, `klinecharts` candles, and the **Privacy Proof** tab load immediately without a login wall.
2. **Paste any BEP-20 contract:** Enter any `0x...` address in the token strip lookup bar. Off-allowlist tokens render live read-only market data and clearly show why solver execution is disabled.
3. **Judge Demo (`demo_code`):** Click **Sign In → Judge Demo** and enter your judge code. Demo sessions include a `$10` faucet balance and `$2` max swap cap with zero wallet funding required.
4. **Private Beta (`beta_invite`):** Click **Sign In → Private Beta** to test Ed25519 challenge-response auth with a locally generated or imported 32-byte root seed (never transmitted to the server), plus self-funded 1Click deposits and withdrawals (`$0` BlindFill fee).
5. **Execute a private buy & sell:** Pick an executable BNB token, buy `$1` or `$2` (or toggle **Stealth Split** when size allows), expand the inline **Execution Trace** for step timings and BscScan links, then switch to **Sell** and exit `100%` to verify the untaxed BNB gas-dust refund note.
6. **Verify Privacy Proof & TDX attestation:** Open **Privacy Proof** to compare **What Public BSC Sees** against **What Stays Confidential**, inspect live `MRTD`, `composeHash`, `RTMR3`, `App ID`, and raw DCAP quote bytes, open the Phala Trust Center link, and run **Scan Wallets** against either Proxy RPC or Direct Public BSC RPC.

## Key Files

- `src/components/TopBar.tsx` — navigation, live BNB ticker, TDX proof shortcut, auth trigger
- `src/components/TokenStrip.tsx` — `All` / `Four.meme` / `PancakeSwap` filter, BEP-20 CA lookup, bonding curve bars
- `src/components/CandleChart.tsx` — `klinecharts@10.0.3` live chart with 4s SSE updates
- `src/components/TradeTicket.tsx` — instant buy/sell, slippage popover, Stealth Split toggle, Execution Trace
- `src/components/PositionsTabs.tsx` — open/closed positions, live trades, token security checks
- `src/components/PrivacyProofPanel.tsx` — public-vs-confidential split, TDX pins, fresh `W_i` scanner
- `src/components/AccessGate.tsx` — `demo_code` and `beta_invite` modal with read-only bypass
- `src/components/DepositWithdrawDrawer.tsx` — self-funded 1Click deposit and withdraw flows
- `WHAT_IS_NEW.md` — prior `@unrlzd/blindfill` credit and new BNB Chain additions
- `THREAT_MODEL.md` — threat actors, trust boundaries, TDX binding, and residual risks

## License

MIT. See [`LICENSE`](LICENSE).
