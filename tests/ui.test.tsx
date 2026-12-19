import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/constants", () => ({
  SOLVER_API_BASE: "/api",
  BSC_CHAIN_ID: 56,
  FAR_USDC: "nep141:usdc.far",
  BNB_NATIVE_ASSET: "nep141:bnb.omft.near",
  BSC_USDC_ASSET: "nep141:bsc-usdc.omft.near",
  FOURMEME_MANAGER_V2: "0x5c952063c7fc8610FFDB798152D69F0B9550762b",
  FOURMEME_HELPER_3: "0xF251F83e40a78868FcfA3FA4599Dad6494E46034",
  PCS_V2_ROUTER: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
  PCS_V3_SMART_ROUTER: "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4",
  BSC_MULTICALL3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  PINNED_TDX_APP_ID: "61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
  PINNED_TDX_MRTD: "2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70",
  PINNED_TDX_COMPOSE_HASH: "032648fcc52a9d824dd3c5bc2caba885d11edc849be930522c6065c4171fdba8",
  PINNED_TDX_RTMR3: "rtmr3-pin-placeholder",
  PHALA_TRUST_CENTER_URL: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
  BSC_PUBLIC_RPCS: ["https://bsc-rpc.publicnode.com"],
  BSCSCAN_TX_PREFIX: "https://bscscan.com/tx/",
  BSCSCAN_TOKEN_PREFIX: "https://bscscan.com/token/",
  BSCSCAN_ADDR_PREFIX: "https://bscscan.com/address/",
  BETA_DEPOSIT_ASSETS: [],
  BETA_WITHDRAW_ASSETS: [],
}));

vi.mock("../src/lib/format", () => ({
  isValidEvmAddress: (addr: string) => /^0x[0-9a-fA-F]{40}$/.test(addr),
  shortAddr: (val: string, head = 6, tail = 4) => `${val.slice(0, head)}...${val.slice(-tail)}`,
  formatUsd: (n: number | null | undefined, digits = 2) => (n == null ? "—" : `$${n.toFixed(digits)}`),
  formatPriceUsd: (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(4)}`),
  formatCompactUsd: (n: number | null | undefined) => (n == null ? "—" : `$${Math.round(n)}`),
  formatPct: (n: number | null | undefined) => (n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`),
  formatTokenRaw: (raw: string) => raw,
  formatBnbEquiv: (usd: number, bnbPriceUsd: number | null) =>
    bnbPriceUsd ? `${(usd / bnbPriceUsd).toFixed(4)} BNB` : "—",
  formatUserError: (err: unknown) => ({ message: err instanceof Error ? err.message : String(err) }),
  relativeTime: () => "2s",
}));

vi.mock("../src/lib/api", () => ({
  hexToBytes: (hex: string) => new Uint8Array(hex.length / 2),
  bytesToHex: () => "",
  generateLocalRootHex: () => "a".repeat(64),
  logoProxyUrl: (url: string) => `/api/v1/logo-proxy?url=${encodeURIComponent(url)}`,
  loginDemoInvite: vi.fn(),
  loginBetaInvite: vi.fn(),
  scanBnbWallets: vi.fn(),
}));

vi.mock("../src/lib/storage", () => ({
  loadSavedBetaRootHex: () => null,
  saveBetaRootHex: vi.fn(),
  buildRecoveryKitJson: () => "{}",
}));

import { AccessGate } from "../src/components/AccessGate";
import { PrivacyProofPanel } from "../src/components/PrivacyProofPanel";
import { TokenStrip } from "../src/components/TokenStrip";
import { TopBar } from "../src/components/TopBar";
import type { BnbToken, EvaluatedAttestation } from "../src/lib/types";

const SAMPLE_TOKENS: readonly BnbToken[] = [
  {
    chain: "bnb",
    address: "0x1111111111111111111111111111111111111111",
    symbol: "🛡️",
    name: "Shield Guard",
    decimals: 18,
    venue: "Four.meme",
    verifiedPool: true,
    priceUsd: 0.0025,
    liquidityUsd: 42000,
    change24hPct: 14.5,
    bondingProgressPct: 68.4,
    executable: true,
  },
  {
    chain: "bnb",
    address: "0x2222222222222222222222222222222222222222",
    symbol: "PASTE",
    name: "Read Only Token",
    decimals: 18,
    venue: "PancakeSwap",
    verifiedPool: false,
    priceUsd: 0.015,
    liquidityUsd: 12000,
    change24hPct: -4.2,
    executable: false,
    isCustomLookup: true,
  },
];

describe("UNRLZD BlindFill BNB UI", () => {
  it("renders TopBar with official BNB logo, live ticker, TDX chip, and Sign In CTA", () => {
    const html = renderToStaticMarkup(
      <TopBar
        view="trade"
        onChangeView={() => {}}
        bnbTicker={{ symbol: "BNB", priceUsd: 642.5, change24hPct: 2.34 }}
        session={null}
        farUsdc={null}
        evaluatedAttestation={{
          isLiveTdx: true,
          verified: true,
          check: { ok: true },
          rawQuoteBytes: 5010,
          verificationUrl: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          mrtdMatches: true,
          composeMatches: true,
          rtmr3Matches: true,
          rtmr3Value: "rtmr3-pin-placeholder",
        }}
        onOpenAuth={() => {}}
        onDisconnect={() => {}}
        onOpenRailDrawer={() => {}}
      />,
    );

    expect(html).toContain("/chains/bnb.svg");
    expect(html).toContain("/brand/wordmark-white.svg");
    expect(html).toContain("BlindFill BNB");
    expect(html).toContain("$642.50");
    expect(html).toContain("+2.34%");
    expect(html).toContain("TDX Pins OK");
    expect(html).toContain("Sign In");
  });

  it("renders TokenStrip with Four.meme curve progress, emoji symbol 🛡️, and read-only tag", () => {
    const html = renderToStaticMarkup(
      <TokenStrip
        tokens={SAMPLE_TOKENS}
        selectedAddress={SAMPLE_TOKENS[0]!.address}
        loading={false}
        onSelectToken={() => {}}
        onLookupAddress={async () => ({ ok: false })}
      />,
    );

    expect(html).toContain("Four.meme");
    expect(html).toContain("PancakeSwap");
    expect(html).toContain("🛡️");
    expect(html).toContain("68.4%");
    expect(html).toContain("is-emoji");
    expect(html).toContain("Read-only");
    expect(html).toContain("Off solver allowlist");
  });

  it("renders PrivacyProofPanel with side-by-side labels, Phala Trust Center link, and TDX pins", () => {
    const evaluated: EvaluatedAttestation = {
      isLiveTdx: true,
      verified: true,
      check: { ok: true },
      rawQuoteBytes: 5010,
      verificationUrl: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
      mrtdMatches: true,
      composeMatches: true,
      rtmr3Matches: true,
      rtmr3Value: "rtmr3-pin-placeholder",
    };

    const html = renderToStaticMarkup(
      <PrivacyProofPanel
        session={null}
        health={null}
        attestation={{
          mode: "phase2-intel-tdx",
          teeVerified: true,
          appId: "61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          measurementSha384: "2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70",
          composeHash: "032648fcc52a9d824dd3c5bc2caba885d11edc849be930522c6065c4171fdba8",
          rtmrs: { rtmr3: "rtmr3-pin-placeholder" },
          reportDataHex: "00".repeat(64),
          tlsPubkeySha256: "11".repeat(32),
          verificationUrl: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          solverFarId: "solver_far",
          chainAddresses: { near: "", solana: "", base: "", robinhood: "", bnb: "" },
          disclosure: "Live enclave",
        }}
        evaluated={evaluated}
        positions={[]}
        walletIndex={0}
        lastSignedPayload={null}
        useDirectRpc={false}
        onToggleDirectRpc={() => {}}
        onRefreshAttestation={() => {}}
      />,
    );

    expect(html).toContain("What Public BSC Sees");
    expect(html).toContain("What Stays Confidential");
    expect(html).toContain("Verify on Phala Trust Center");
    expect(html).toContain("https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(html).toContain("61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(html).toContain("2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70");
    expect(html).toContain("032648fcc52a9d824dd3c5bc2caba885d11edc849be930522c6065c4171fdba8");
    expect(html).toContain("5,010 bytes");
    expect(html).toContain("Download Recovery Kit");
    expect(html).toContain("disabled");
  });

  it("renders AccessGate with Judge Demo, Private Beta, and Continue Read-Only", () => {
    const html = renderToStaticMarkup(
      <AccessGate
        open={true}
        settlementHealth={null}
        onClose={() => {}}
        onAuthenticated={() => {}}
      />,
    );

    expect(html).toContain("Judge Demo");
    expect(html).toContain("Private Beta");
    expect(html).toContain("Continue Read-Only");
    expect(html).toContain("$10");
    expect(html).toContain("$2");
  });
});
