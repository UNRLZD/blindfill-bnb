import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  normalizeTokenInsights,
  PINNED_TDX_COMPOSE_HASH,
  PINNED_TDX_MRTD,
  PINNED_TDX_RTMR3,
  type CatalogToken,
  type DemoAuthSession,
} from "../src/api";
import { AgentCliDock, buildAgentCliSnippet } from "../src/components/AgentCliDock";
import { LoginModal } from "../src/components/LoginModal";
import { ModeSwitcher, MODE_DESCRIPTIONS } from "../src/components/ModeSwitcher";
import { NymHeaderPill } from "../src/components/NymHeaderPill";
import { SdkPreviewTab } from "../src/components/SdkPreviewTab";
import { TokenAvatar, VenueStatus } from "../src/components/TokenIdentity";
import { TokenPickerSheet } from "../src/mvp/TokenPickerSheet";
import { TokenInfoSections, VisualFillStepper } from "../src/mvp/TradeTicketPanel";
import { TokenFeedRail } from "../src/components/TokenFeedRail";
import { ZeroCustodyInspector } from "../src/components/ZeroCustodyInspector";
import { MAINNET_BUY, MainnetBuy } from "../src/proof/MainnetBuy";
import { Visibility } from "../src/proof/Visibility";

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
    expect(cliVerify).toContain("@unrlzd/blindfill@latest");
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

    const cliNymVerify = buildAgentCliSnippet({
      target: "cli",
      scope: "verify",
      inviteCode: "BNB-JUDGE-01",
      viaNym: true,
    });
    expect(cliNymVerify).toContain("--nym");
    expect(cliNymVerify).toContain("--dry --json");

    const agentNymTrade = buildAgentCliSnippet({
      target: "agent",
      scope: "trade",
      inviteCode: "BNB-JUDGE-01",
      disposableRootHex: "11".repeat(32),
      viaNym: true,
    });
    expect(agentNymTrade).toContain("--nym");
    expect(agentNymTrade).toContain("Nym Mixnet");
  });

  it("renders NymHeaderPill cleanly in default off state", () => {
    const html = renderToStaticMarkup(<NymHeaderPill />);
    expect(html).toContain("Nym");
    expect(html).toContain('data-testid="nym-header-pill"');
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
    expect(html).toContain("Copy Key");
    expect(html).toContain("Backup .json");
    expect(html).toContain("Proxy RPC");
    expect(html).toContain("Direct BSC RPC");
    expect(html).toContain("Nym Mixnet");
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
    // Unverified dummy rawQuoteHex MUST NEVER render "Live Sealed Enclave" or "Verified" before inspect() passes
    expect(loggedOutHtml).not.toContain("Live Sealed Enclave");
    expect(loggedOutHtml).not.toContain("Verified");
    expect(loggedOutHtml).toContain("Solver Enclave Attestation");
    expect(loggedOutHtml).toContain("61efc8efa1af05aded750b9ad0f7ca27e4601a3d");
    expect(loggedOutHtml).toContain("Login to Scan Derived BNB Chain Wallets");
    expect(loggedOutHtml).toContain("Threat Model");
  });

  it("never renders 'Sealed Enclave (Verified)' or 'Live: Sealed Intel TDX' in SdkPreviewTab on a forged quote", () => {
    const html = renderToStaticMarkup(
      <SdkPreviewTab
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
          disclosure: "Forged report",
        }}
        rebalanceRoutes={[]}
      />,
    );
    expect(html).not.toContain("Sealed Enclave (Verified)");
    expect(html).not.toContain("Live: Sealed Intel TDX");
    expect(html).toContain("Checking...");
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

    expect(html).toContain("BNB Chain execution");
    expect(html).toContain("Nym Mixnet");
    expect(html).toContain("/logos/nym.svg");
    expect(html).toContain("What Stays Private &amp; Known Limits");
    expect(html).toContain("Mainnet BSC Receipts");
    expect(html).not.toContain("2-RPC");
    expect(html).toContain("0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca");
    expect(html).toContain("0x45c0e8fa637017e4964d568143e3e004d179c50f6dacc1a45d962c5c58b97fc6");
    expect(html).toContain("THREAT_MODEL.md");
    expect(html).not.toContain("SOLVER SLOT");
    expect(html).not.toContain("With NEAR Confidential Solver Slot");
  });
});

describe("Token identity and market data", () => {
  const curve = { ...SAMPLE_TOKENS[0]!, bondingProgressPct: 1.9 };
  const spot = SAMPLE_TOKENS[1]!;

  it("starts at top center and uses the actual rounded perimeter for the minimum arc", () => {
    const html = renderToStaticMarkup(<TokenAvatar token={curve} size={32} />);
    const perimeter = 4 * (30 - 2 * 7) + 2 * Math.PI * 7;
    const dash = html.match(/stroke-dasharray="([^"]+)"/)?.[1]?.split(" ").map(Number);
    expect(dash?.[0]).toBeCloseTo(perimeter * 0.04);
    expect(dash?.[1]).toBeCloseTo(perimeter * 0.96);
    expect(html).toContain('stroke-dashoffset="-8"');
    expect(html).toContain('stroke="#252a30"');
    expect(html).toContain('stroke="#22c55e"');
    expect(html).toContain("Four.meme · Bonding Curve 1.9%");
    expect(html).toContain('class="tok-origin" src="/logos/fourmeme.png"');
    expect(html).toContain('class="tok-chain" src="/chains/bnb.svg"');
    // Native DEX tokens (PancakeSwap) must NOT render a launchpad origin badge on the avatar
    const spotAvatar = renderToStaticMarkup(<TokenAvatar token={spot} size={32} />);
    expect(spotAvatar).toContain('class="tok-chain" src="/chains/bnb.svg"');
    expect(spotAvatar).not.toContain("tok-origin");
    expect(spotAvatar).not.toContain("/logos/pancakeswap.png");
  });

  it("renders a track without an arc for zero progress and no ring after graduation", () => {
    const zero = renderToStaticMarkup(<TokenAvatar token={{ ...curve, bondingProgressPct: 0 }} />);
    expect(zero).toContain("tok-ring");
    expect(zero).not.toContain("stroke-dasharray");
    const token = { ...spot, address: "0x5384d176485abf7bfa98c97092771c6db24e7777" };
    const avatar = renderToStaticMarkup(<TokenAvatar token={token} size={40} />);
    expect(avatar).not.toContain("tok-ring");
    expect(avatar).toContain("Flap · Graduated to PancakeSwap");
    const status = renderToStaticMarkup(<VenueStatus token={token} />);
    expect(status).toContain("/logos/flap.png");
    expect(status).toContain("Graduated →");
    expect(status).toContain("/logos/pancakeswap.png");
  });

  it("keeps the same contract identifiers in the POC rail and MVP picker", () => {
    const catalog = ["76ffff", "acffff"].map((tail) => ({
      ...spot, symbol: "WAJ", address: "0x" + "a".repeat(34) + tail,
    }));
    const common = { catalog, selectedKey: "", tickFlash: {}, onSelectToken: () => {} };
    const rail = renderToStaticMarkup(<TokenFeedRail {...common} lastUpdatedSec={0} />);
    const picker = renderToStaticMarkup(
      <TokenPickerSheet
        {...common} open onClose={() => {}} query="" onQueryChange={() => {}}
        watchlist={new Set()} onToggleWatch={() => {}}
      />,
    );
    for (const html of [rail, picker]) {
      expect(html).toContain("·76ffff");
      expect(html).toContain("·acffff");
      expect(html).toContain("Four.meme · Graduated to PancakeSwap");
      expect(html).not.toContain("tok-curve-bar");
    }
  });

  it("omits absent flows even with catalog volume and keeps genuine one-sided flows", () => {
    const about = (activity24h: Record<string, number>) => renderToStaticMarkup(
      <TokenInfoSections token={spot} insights={normalizeTokenInsights({ activity24h })} />,
    );
    expect(about({})).not.toContain("mvp-pressure-track");
    const oneSide = about({ buys: 8, buyVolUsd: 250 });
    expect(oneSide).toContain("buys");
    expect(oneSide).toContain("buy vol");
    expect(oneSide).not.toContain("buyers");
    expect(oneSide).not.toContain("mvp-pressure-sell");
    expect(about({ sellers: 1 })).toContain("mvp-pressure-sell");
  });
});

describe("the published mainnet buy, for a visitor without a code", () => {
  it("links to its BscScan receipt, the one in the README, and offers the replay", () => {
    const html = renderToStaticMarkup(<MainnetBuy />);
    expect(html).toContain(MAINNET_BUY.url);
    expect(MAINNET_BUY.url).toContain("0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca");
    expect(html).toContain("Replay the buy");
    expect(html).toContain("Made by us");
  });

  it("stands in the privacy window until there is a trade of your own", () => {
    const html = renderToStaticMarkup(<Visibility trade={{ farAccountId: null, farUsdc: null, positions: [] }} />);
    expect(html).toContain("Our mainnet buy");
    expect(html).toContain(MAINNET_BUY.symbol);
    expect(html).not.toContain("Latest trade");
  });

  it("redacts Solver IP address when Nym Mixnet is active", async () => {
    const React = await import("react");
    // Render with Nym off vs Nym on and assert Nym disclosure appears in Solver copy
    const htmlNymOn = renderToStaticMarkup(
      React.createElement(Visibility, {
        trade: { farAccountId: null, farUsdc: null, positions: [] },
        nymActive: true,
        nymExitIp: "217.118.194.67",
      }),
    );
    expect(htmlNymOn).toContain("Solver");
    expect(htmlNymOn).toContain("IP address");

    // Direct source check via component output on Solver tab isn't clickable in SSR,
    // so assert the component builds Solver copy when toggled or test buildParties:
    const { buildParties } = await import("../src/proof/Visibility");
    const offSolver = buildParties(false, null).find((p) => p.name === "Solver")!;
    const onSolver = buildParties(true, "217.118.194.67").find((p) => p.name === "Solver")!;
    expect(offSolver.sees).toContain("ip");
    expect(onSolver.sees).not.toContain("ip");
    expect(onSolver.note).toContain("217.118.194.67");
  });
});

describe("the trade path", () => {
  it("stays on the form between trades, every stop by name", () => {
    const html = renderToStaticMarkup(
      <VisualFillStepper
        idle
        running={false}
        error={null}
        steps={[]}
        lastExec={null}
        chainMeta={{ label: "BNB Chain", short: "BNB", icon: "/chains/bnb.png" }}
        dexLabel="PancakeSwap"
        dexLogo="/logos/pancakeswap.png"
        onInspectInPoc={() => {}}
      >
        OPTION
      </VisualFillStepper>,
    );
    expect([...html.matchAll(/mvp-hop-lbl">([^<]+)</g)].map((m) => m[1])).toEqual([
      "Private cash",
      "Solver",
      "PancakeSwap",
      "New wallet",
    ]);
    expect(html).toContain("OPTION");
  });
});
