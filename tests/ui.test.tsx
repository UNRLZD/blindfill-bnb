import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR3,
  type CatalogToken,
  type DemoAuthSession,
} from "../src/api";
import { AgentCliDock, buildAgentCliSnippet } from "../src/components/AgentCliDock";
import { LoginModal } from "../src/components/LoginModal";
import { ModeSwitcher, MODE_DESCRIPTIONS } from "../src/components/ModeSwitcher";
import { SdkPreviewTab } from "../src/components/SdkPreviewTab";
import { TokenFeedRail } from "../src/components/TokenFeedRail";
import { ZeroCustodyInspector } from "../src/components/ZeroCustodyInspector";

const SAMPLE_TOKENS: readonly CatalogToken[] = [
  {
    chain: "bnb",
    address: "0x1111111111111111111111111111111111111111",
    symbol: "🛡️",
    name: "Shield Guard",
    decimals: 18,
    venue: "Four.meme",
    verifiedPool: true,
    priceUsd: 0.0025,
    liquidityUsd: 42_000,
    vol24hUsd: 88_000,
    mcapUsd: 210_000,
    change24hPct: 14.5,
    bondingProgressPct: 68.4,
    executable: true,
  },
  {
    chain: "bnb",
    address: "0x2222222222222222222222222222222222222222",
    symbol: "CAKE",
    name: "PancakeSwap Token",
    decimals: 18,
    venue: "PancakeSwap",
    verifiedPool: true,
    priceUsd: 2.15,
    liquidityUsd: 5_400_000,
    vol24hUsd: 1_200_000,
    mcapUsd: 620_000_000,
    change24hPct: -1.8,
    icon: "https://example.com/cake.png",
    executable: false,
    isCustomLookup: true,
  },
];

const SAMPLE_SESSION: DemoAuthSession = {
  authMode: "demo_code",
  sessionToken: "demo-tok-1",
  inviteId: "inv-bnb-1",
  inviteCode: "BNB-JUDGE-01",
  disposableRootHex: "11".repeat(32),
  farAccountId: "a".repeat(64),
  budgetCapUsd: 10,
  maxSwapUsd: 2,
  remainingUsd: 10,
};

describe("UNRLZD BlindFill BNB UI", () => {
  it("renders LoginModal strictly for BNB Judge Demo with zero Private Beta options", () => {
    const html = renderToStaticMarkup(
      <LoginModal open onClose={() => {}} onAuthenticated={() => {}} />,
    );

    expect(html).toContain("Sign in to trade privately");
    expect(html).toContain("Enter invite code");
    expect(html).toContain("/chains/bnb.svg");
    expect(html).toContain("Four.meme");
    expect(html).toContain("PancakeSwap");
    expect(html).not.toContain("Private Beta");
    expect(html).not.toContain("Remember in this browser");
    expect(html).not.toContain("/chains/sol");
    expect(html).not.toContain("/chains/base");
    expect(html).not.toContain("/chains/hood");

    const closedHtml = renderToStaticMarkup(
      <LoginModal open={false} onClose={() => {}} onAuthenticated={() => {}} />,
    );
    expect(closedHtml).toBe("");
  });

  it("renders ModeSwitcher with BNB MVP and POC descriptors", () => {
    const html = renderToStaticMarkup(<ModeSwitcher mode="mvp" onChange={() => {}} />);

    expect(html).toContain("MVP");
    expect(html).toContain("POC");
    expect(MODE_DESCRIPTIONS.mvp.body).toContain("BNB Chain");
    expect(MODE_DESCRIPTIONS.mvp.body).toContain("Four.meme");
    expect(MODE_DESCRIPTIONS.poc.body).toContain("BSC trackers");
    expect(MODE_DESCRIPTIONS.poc.body).toContain("Intel TDX");
  });

  it("renders AgentCliDock and builds strictly BNB CLI & AI Agent snippets", () => {
    const html = renderToStaticMarkup(
      <AgentCliDock inviteCode="BNB-JUDGE-01" disposableRootHex={"11".repeat(32)} />,
    );
    expect(html).toContain("AI / CLI");

    const cliVerify = buildAgentCliSnippet({
      target: "cli",
      scope: "verify",
      inviteCode: "BNB-JUDGE-01",
    });
    expect(cliVerify).toContain("@unrlzd/blindfill@0.2.0");
    expect(cliVerify).toContain("--chain=bnb");
    expect(cliVerify).toContain("--dry --json");

    const agentTrade = buildAgentCliSnippet({
      target: "agent",
      scope: "trade",
      inviteCode: "BNB-JUDGE-01",
      disposableRootHex: "11".repeat(32),
    });
    expect(agentTrade).toContain("--chain=bnb");
    expect(agentTrade).toContain("BscScan");

    // Self-funded Private Beta root key must NEVER be embedded into AI/CLI snippets
    const betaTrade = buildAgentCliSnippet({
      target: "cli",
      scope: "trade",
      inviteCode: "BETA-01",
      disposableRootHex: "99".repeat(32),
      isBetaSession: true,
    });
    expect(betaTrade).toContain("YOUR_BETA_ROOT_HEX");
    expect(betaTrade).not.toContain("99".repeat(32));
  });

  it("renders TokenFeedRail with 3 BNB venue tabs, Four.meme curve progress, emoji 🛡️, logo proxy, and Read-only tag", () => {
    const html = renderToStaticMarkup(
      <TokenFeedRail
        catalog={SAMPLE_TOKENS}
        selectedKey={`bnb:${SAMPLE_TOKENS[0]!.address}`}
        tickFlash={{}}
        lastUpdatedSec={2}
        onSelectToken={() => {}}
      />,
    );

    expect(html).toContain("All");
    expect(html).toContain("Four.meme");
    expect(html).toContain("PancakeSwap");
    expect(html).toContain("Flap");
    expect(html).toContain("/logos/fourmeme.png");
    expect(html).toContain("/logos/pancakeswap.png");
    expect(html).toContain("/logos/flap.png");
    expect(html).toContain("🛡️");
    expect(html).toContain("is-emoji");
    expect(html).toContain("68.4% curve");
    expect(html).toContain("Read-only");
    expect(html).toContain("/api/v1/logo-proxy?url=https%3A%2F%2Fexample.com%2Fcake.png");
    expect(html).not.toContain("/chains/sol");
  });

  it("renders ZeroCustodyInspector strictly for BNB Chain with Proxy/Direct RPC toggle and pinned TDX fields", () => {
    const html = renderToStaticMarkup(
      <ZeroCustodyInspector
        session={SAMPLE_SESSION}
        lastSignedPayload={null}
        walletIndex={1}
        attestation={{
          mode: "phase2-intel-tdx",
          teeVerified: true,
          appId: "61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          measurementSha384: PINNED_TDX_MRTD,
          composeHash: PINNED_TDX_COMPOSE_HASH,
          rtmrs: { rtmr3: PINNED_TDX_RTMR3 },
          reportDataHex: "00".repeat(64),
          tlsPubkeySha256: "11".repeat(32),
          verificationUrl: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          solverFarId: "solver_far",
          chainAddresses: { near: "", solana: "", base: "", robinhood: "", bnb: "0x3333333333333333333333333333333333333333" },
          rawQuoteHex: "aa".repeat(5010),
          disclosure: "Live Intel TDX enclave",
        }}
      />,
    );

    expect(html).toContain("BNB Chain Wallet #1");
    expect(html).toContain("Export Sovereign Recovery Kit (.json)");
    expect(html).toContain("Proxy RPC");
    expect(html).toContain("Direct BSC RPC");
    expect(html).toContain("RTMR3");
    expect(html).toContain("5,010 bytes");
    expect(html).toContain("https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(html).toContain("61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(html).toContain("/chains/bnb.svg");
    expect(html).not.toContain("/chains/sol");
    expect(html).not.toContain("/chains/base");
    expect(html).not.toContain("/chains/hood");
    expect(html).not.toContain("4 Chains");

    // Also verifies ZeroCustodyInspector renders live TDX attestation publicly when logged out
    const loggedOutHtml = renderToStaticMarkup(
      <ZeroCustodyInspector
        session={null}
        lastSignedPayload={null}
        walletIndex={0}
        attestation={{
          mode: "phase2-intel-tdx",
          teeVerified: true,
          appId: "61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          measurementSha384: PINNED_TDX_MRTD,
          composeHash: PINNED_TDX_COMPOSE_HASH,
          rtmrs: { rtmr3: PINNED_TDX_RTMR3 },
          reportDataHex: "00".repeat(64),
          tlsPubkeySha256: "11".repeat(32),
          verificationUrl: "https://trust.phala.com/app/61efc8efa1af05aded750b9ad0f7ca27e4601a3d",
          solverFarId: "solver_far",
          chainAddresses: { near: "", solana: "", base: "", robinhood: "", bnb: "0x3333333333333333333333333333333333333333" },
          rawQuoteHex: "aa".repeat(5010),
          disclosure: "Live Intel TDX enclave",
        }}
        onRequestLogin={() => {}}
      />,
    );
    expect(loggedOutHtml).toContain("Live Sealed Enclave");
    expect(loggedOutHtml).toContain("61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(loggedOutHtml).toContain("Login to Scan Derived BNB Chain Wallets");
    expect(loggedOutHtml).toContain("Threat Model");
  });

  it("renders Architecture & SDK tab with verified mainnet BSC receipts, honest threat model, and zero Solver Slot pitch copy", () => {
    const html = renderToStaticMarkup(
      <SdkPreviewTab
        attestation={null}
        rebalanceRoutes={[
          { route: "BNB -> NEAR USDC", provider: "1click", etaSec: 37, quoteMs: 420, inUsd: 0.65, outUsd: 0.644 },
        ]}
      />,
    );

    expect(html).toContain("Verified BNB Chain execution");
    expect(html).toContain("What Stays Private &amp; Known Limits");
    expect(html).toContain("0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca");
    expect(html).toContain("0x45c0e8fa637017e4964d568143e3e004d179c50f6dacc1a45d962c5c58b97fc6");
    expect(html).toContain("THREAT_MODEL.md");
    expect(html).not.toContain("SOLVER SLOT");
    expect(html).not.toContain("With NEAR Confidential Solver Slot");
  });
});
