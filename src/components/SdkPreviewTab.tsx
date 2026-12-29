import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Code2, Copy } from "lucide-react";
import { toast } from "sonner";
import type { AttestationReport } from "@unrlzd/blindfill";
import { evaluateLiveAttestation, type RebalanceRoute } from "../api.js";
import { useVerifiedAttestation } from "../lib/useVerifiedAttestation.js";
import { Pane } from "../look/Glass.js";
import { DotEnclaveRing, InteractiveNearDots } from "./UnrlzdDotArt.js";
import "../styles/poc.css";

const RAW_SNIPPET = `import { BlindFillClient, deriveFarAccount, deriveFreshWallet } from "@unrlzd/blindfill";
import { createMixFetch } from "@nymproject/mix-fetch"; // optional 3-hop Nym Mixnet

const fetchFn = await createMixFetch({ clientId: "my-bnb-app" }); // or standard fetch
const client = new BlindFillClient({ solverUrl: "https://solver.unrealized.trade", fetchFn });
const far = deriveFarAccount(deviceRoot);
const freshW = deriveFreshWallet(deviceRoot, "bnb", tradeIndex);

const quote = await client.quote({
  chain: "bnb", side: "buy", tokenIn: FAR_USDC, tokenOut: BEP20_TOKEN,
  amountIn: "2000000", slippageBps: 300,
  builderCode: "unrlzd-bnb", builderFeeBps: 0,
});

const fill = await client.fill({
  quoteId: quote.quoteId, recipientW: freshW.address,
  signedPaymentIntent: far.signRawPayload(quote.unsignedPaymentPayload),
  depositAddress: quote.depositAddress,
});`;

interface DestinationVenue {
  readonly name: string;
  readonly sub: string;
  readonly contract: string;
  readonly icon: string;
}

const BNB_VENUES: readonly DestinationVenue[] = [
  {
    name: "Four.meme Curve",
    sub: "TokenManager2 · Fresh wallet",
    contract: "0x5c95…762b",
    icon: "/logos/fourmeme.png",
  },
  {
    name: "PancakeSwap V2/V3",
    sub: "SmartRouter · Fresh wallet",
    contract: "0x13f4…68Dd4",
    icon: "/logos/pancakeswap.png",
  },
  {
    name: "Flap Graduated",
    sub: "Flap.sh → PCS · Fresh wallet",
    contract: "0xe2cE…9De0",
    icon: "/logos/flap.png",
  },
];

const LIVE_SPECS = [
  { label: "Nym Mixnet (Layer 0)", value: "Optional 3-hop Sphinx tunnel (@nymproject/mix-fetch, fail-closed)" },
  { label: "Enclave", value: "Attested Intel TDX Enclave (Phala dstack) live on mainnet" },
  { label: "Four.meme Curve", value: "TokenManager2 (0x5c95…762b) + Helper3 bonding-curve fills" },
  { label: "PancakeSwap & Flap", value: "V2/V3 SmartRouter for graduated Four.meme, Flap & BSC tokens" },
  { label: "Settlement", value: "$0.000 private intents.far fee · 0 public deposit links" },
  { label: "Sell Guards", value: "Local ABI decode of approve, sellToken, PCS V2 & V3 multicall" },
  { label: "Developer SDK", value: "@unrlzd/blindfill@0.2.5 (--nym CLI) + bottom-right AI / CLI dock" },
] as const;

const THREAT_MODEL_SPECS = [
  {
    label: "Funding Origin",
    value: "Hidden in intents.far. Zero public BSC link between deposit and W_k",
  },
  {
    label: "Layer-1 Relay",
    value: "1Click HTTP today (shard committee + relay see L1; Solver Bus WS next)",
  },
  {
    label: "On-Chain Tape",
    value: "Swap size and block time stay public on BSC. Use Stealth Split to fragment",
  },
  {
    label: "Attestation Scope",
    value: "Browser checks MRTD, composeHash & RTMR3; full DCAP chain on Phala Trust Center",
  },
  {
    label: "RPC Metadata",
    value: "Solver proxy default, Direct BSC optional, or Nym 3-hop Mixnet (hides IP from both)",
  },
  {
    label: "Resting Custody",
    value: "$0 user funds held by UNRLZD. Keys and recovery kit stay on your device",
  },
] as const;

const VERIFIED_MAINNET_PROOFS = [
  {
    label: "Four.meme Curve Buy (BLIQ · 12.7%)",
    meta: "5.63s · Block 140262889",
    icon: "/logos/fourmeme.png",
    txHash: "0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca",
  },
  {
    label: "Four.meme 100% Exit (BLIQ → USDC)",
    meta: "8.04s · 0 BLIQ left",
    icon: "/logos/fourmeme.png",
    txHash: "0x925919bd5f5a9317719fd6dfcec639e97dba9f84cec999bedba2e47cbc2d5690",
  },
  {
    label: "PancakeSwap Spot Buy (CAKE)",
    meta: "4.62s · Block 140262703",
    icon: "/logos/pancakeswap.png",
    txHash: "0x45c0e8fa637017e4964d568143e3e004d179c50f6dacc1a45d962c5c58b97fc6",
  },
  {
    label: "PancakeSwap 100% Exit (CAKE → USDC)",
    meta: "7.73s · 0 CAKE left",
    icon: "/logos/pancakeswap.png",
    txHash: "0xa35948039d6c57aa2d4cd27c5a58ec8c715657f96e92582dd587b59a9ca8a7d5",
  },
] as const;

function routeChainIcons(routeText: string): readonly string[] {
  const lower = routeText.toLowerCase();
  const icons: string[] = [];
  if (lower.includes("bnb") || lower.includes("bsc")) icons.push("/chains/bnb.svg");
  if (lower.includes("near")) icons.push("/logos/near-intents.jpg");
  if (lower.includes("usdc")) icons.push("/logos/usdc.svg");
  if (icons.length === 0) icons.push("/chains/bnb.svg");
  return icons.slice(0, 2);
}

function useNearDotsSize(): 88 | 112 | 148 {
  const resolveSize = (): 88 | 112 | 148 => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return 148;
    if (window.matchMedia("(max-width: 768px)").matches) return 88;
    if (window.matchMedia("(max-width: 1024px)").matches) return 112;
    return 148;
  };

  const [size, setSize] = useState<88 | 112 | 148>(resolveSize);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mqPhone = window.matchMedia("(max-width: 768px)");
    const mqTablet = window.matchMedia("(max-width: 1024px)");
    const update = () => {
      setSize(mqPhone.matches ? 88 : mqTablet.matches ? 112 : 148);
    };
    update();
    mqPhone.addEventListener("change", update);
    mqTablet.addEventListener("change", update);
    return () => {
      mqPhone.removeEventListener("change", update);
      mqTablet.removeEventListener("change", update);
    };
  }, []);

  return size;
}

export function SdkPreviewTab(props: {
  readonly attestation: AttestationReport | null;
  readonly attestationDown?: boolean;
  readonly rebalanceRoutes: readonly RebalanceRoute[];
}) {
  const [copied, setCopied] = useState(false);
  const nearDotsSize = useNearDotsSize();
  const attEval = evaluateLiveAttestation(props.attestation);
  const verifiedAtt = useVerifiedAttestation(props.attestation);
  const isTdxLive = attEval.verified && verifiedAtt.verified;
  const enclaveNodeLabel = isTdxLive
    ? "Live: Sealed Intel TDX"
    : props.attestation?.mode === "phase1-non-tee"
      ? "Phase 1: Non-TEE Preview"
      : !props.attestation
        ? props.attestationDown
          ? "No answer"
          : "Checking..."
        : verifiedAtt.checking
          ? "Checking..."
          : "Attestation Check Failed";

  function copySnippet() {
    navigator.clipboard?.writeText(RAW_SNIPPET).then(() => {
      setCopied(true);
      toast.success("@unrlzd/blindfill BNB snippet copied");
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  }

  return (
    <div className="sdk-stage glass">
      <Pane />
      <div className="ep-page sdk-page">
      {/* 1. Hero + Bespoke Technical Vector SVG Protocol Schematic (Strictly BNB Chain) */}
      <section className="ep-hero-full">

        <div className="ep-sdk-hero-top">
          <h1 className="ep-h1 ep-sdk-hero-title">
            Private trading on BNB Chain
          </h1>

          <div className="ep-sdk-hero-sculpture">
            <InteractiveNearDots size={nearDotsSize} showPlate={false} />
          </div>

          <p className="ep-lead ep-sdk-hero-lead">
            Trade Four.meme, PancakeSwap and Flap tokens from one NEAR Intents balance. Each trade settles into a fresh BSC wallet you control.
          </p>
        </div>

        {/* Desktop & Tablet Technical SVG Blueprint (BNB-Only) */}
        <div className="ep-svg-blueprint" aria-label="BlindFill BNB protocol architecture schematic">
          <svg
            viewBox="0 0 1120 340"
            className="ep-blueprint-svg"
            role="img"
            aria-label="Technical protocol diagram showing BNB/USDC funding and UNRLZD client routing through NEAR Confidential Intents and BlindFill Intel TDX Solver to Four.meme TokenManager2 and PancakeSwap V2/V3 on BNB Chain"
          >
            <defs>
              <radialGradient id="hubHalo" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.065" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </radialGradient>


              <marker id="arrSilver" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#d4d4d4" />
              </marker>
              <marker id="arrMono" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#a3a3a1" />
              </marker>
              <marker id="arrDim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#70706e" />
              </marker>
              <marker id="arrLeftDim" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 9 1.5 L 1.5 5 L 9 8.5 z" fill="#70706e" />
              </marker>

              <clipPath id="clipUsdc"><circle cx="42" cy="73" r="8" /></clipPath>
              <clipPath id="clipBnbIn"><circle cx="58" cy="73" r="8" /></clipPath>
              <clipPath id="clipNearIntents"><rect x="312" y="89" width="34" height="34" rx="7" /></clipPath>
            </defs>

            <circle cx="412" cy="170" r="142" fill="url(#hubHalo)" />

            {/* LEFT INGRESS BEZIER CURVES (x=224 -> x=290) */}
            <path d="M 224 85 C 260 85, 256 149, 290 153" fill="none" stroke="#424240" strokeWidth="1.25" markerEnd="url(#arrDim)" />
            <path d="M 224 170 L 290 170" fill="none" stroke="#525250" strokeWidth="1.25" markerEnd="url(#arrSilver)" />
            <path d="M 224 255 C 260 255, 256 191, 290 187" fill="none" stroke="#424240" strokeWidth="1.25" markerEnd="url(#arrDim)" />

            <path d="M 224 85 C 260 85, 256 149, 290 153" fill="none" stroke="#d4d4d4" strokeWidth="1.2" strokeOpacity="0.45" className="ep-svg-flow" />
            <path d="M 224 170 L 290 170" fill="none" stroke="#d4d4d4" strokeWidth="1.25" strokeOpacity="0.6" className="ep-svg-flow" />
            <path d="M 224 255 C 260 255, 256 191, 290 187" fill="none" stroke="#d4d4d4" strokeWidth="1.2" strokeOpacity="0.45" className="ep-svg-flow" />

            {/* LEFT INGRESS NODE 1: Private BNB / USDC Funding */}
            <rect x="20" y="51" width="204" height="68" rx="14" fill="rgba(244,244,242,0.06)" />
            <image href="/logos/usdc.svg" x="34" y="65" width="16" height="16" clipPath="url(#clipUsdc)" />
            <image href="/chains/bnb.svg" x="50" y="65" width="16" height="16" clipPath="url(#clipBnbIn)" />
            <text x="74" y="77" fill="#f4f4f2" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              Private USDC Vault
            </text>
            <text x="34" y="101" fill="#a3a3a1" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              Deposit BNB or USDC on BSC
            </text>

            {/* LEFT INGRESS NODE 2: UNRLZD Terminal & SDK */}
            <rect x="20" y="136" width="204" height="68" rx="14" fill="rgba(244,244,242,0.06)" />
            <image href="/brand/pfp-header.png" x="34" y="150" width="18" height="18" />
            <text x="58" y="163" fill="#f4f4f2" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              BlindFill BNB &amp; SDK
            </text>
            <text x="34" y="186" fill="#a3a3a1" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              Client-signed · local keys
            </text>

            {/* LEFT INGRESS NODE 3: Zero Gas Pre-Warming */}
            <rect x="20" y="221" width="204" height="68" rx="14" fill="rgba(244,244,242,0.06)" />
            <path d="M 41 236 L 35 245 H 41 L 39 252 L 47 242 H 41 Z" fill="#f4f4f2" />
            <text x="56" y="248" fill="#f4f4f2" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              Zero Gas Pre-Warming
            </text>
            <text x="34" y="271" fill="#a3a3a1" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              Refundable BNB gas dust incl.
            </text>

            {/* CENTER HUB: NEAR Confidential Intents */}
            <rect x="294" y="67" width="236" height="206" rx="18" fill="rgba(244,244,242,0.1)" />
            <image href="/logos/near-intents.jpg" x="312" y="89" width="34" height="34" clipPath="url(#clipNearIntents)" preserveAspectRatio="xMidYMid slice" />
            <text x="356" y="103" fill="#f4f4f2" fontSize="14" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="700">
              NEAR Confidential
            </text>
            <text x="356" y="120" fill="#f4f4f2" fontSize="14" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="700">
              Intents
            </text>
            <text x="312" y="146" fill="#b5b5b3" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif">
              intents.far private shard
            </text>
            <line x1="312" y1="161" x2="512" y2="161" stroke="rgba(255,255,255,0.1)" />
            <text x="312" y="185" fill="#f4f4f2" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif">
              $0.000 fee · 0 public txs
            </text>
            <text x="312" y="207" fill="#a3a3a1" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif">
              SHIELD screened · PBFT
            </text>
            <text x="312" y="229" fill="#a3a3a1" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              Unified private USDC vault
            </text>
            <text x="312" y="255" fill="#d4d4d2" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              Self-custodial clearing layer
            </text>

            {/* BIDIRECTIONAL SETTLEMENT BUS (x=530 -> x=628) */}
            <path d="M 530 153 L 625 153" fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="1.35" markerEnd="url(#arrSilver)" />
            <path d="M 530 153 L 625 153" fill="none" stroke="#f4f4f2" strokeWidth="1.4" strokeOpacity="0.68" className="ep-svg-flow" />
            <text x="579" y="141" textAnchor="middle" fill="#d4d4d2" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              intents.far pay
            </text>

            <path d="M 533 187 L 628 187" fill="none" stroke="#525250" strokeWidth="1.2" strokeDasharray="3 3" markerStart="url(#arrLeftDim)" />
            <text x="580" y="204" textAnchor="middle" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              sell credit
            </text>

            {/* MID-RIGHT NODE: BlindFill BNB Solver */}
            <rect x="630" y="79" width="202" height="182" rx="18" fill="rgba(244,244,242,0.1)" />
            <image href="/brand/pfp-header.png" x="646" y="97" width="22" height="22" />
            <text x="676" y="108" fill="#f4f4f2" fontSize="13.5" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="700">
              BlindFill Solver
            </text>
            <text x="676" y="123" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              BNB Chain (56) Router
            </text>
            <line x1="646" y1="139" x2="816" y2="139" stroke="rgba(255,255,255,0.09)" />
            <text x="646" y="161" fill="#e2e2e0" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif">
              Working BNB float execution
            </text>
            <text x="646" y="181" fill="#a3a3a1" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif">
              Atomic BSC DEX &amp; curve fills
            </text>
            <text x="646" y="201" fill="#a3a3a1" fontSize="11.5" fontFamily="Schibsted Grotesk, sans-serif">
              $0 resting user custody
            </text>
            <rect x="646" y="217" width="170" height="28" rx="14" fill="rgba(244,244,242,0.1)" />
            <text x="731" y="235" textAnchor="middle" fill="#c8c8c6" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              {enclaveNodeLabel}
            </text>

            {/* RIGHT EGRESS BEZIER FAN-OUT (x=832 -> x=894) */}
            <path d="M 832 136 C 864 136, 864 82, 894 82" fill="none" stroke="#525250" strokeWidth="1.25" markerEnd="url(#arrSilver)" />
            <path d="M 832 170 L 894 170" fill="none" stroke="#525250" strokeWidth="1.25" markerEnd="url(#arrSilver)" />
            <path d="M 832 204 C 864 204, 864 258, 894 258" fill="none" stroke="#767674" strokeWidth="1.25" strokeDasharray="4 4" markerEnd="url(#arrMono)" />

            <path d="M 832 136 C 864 136, 864 82, 894 82" fill="none" stroke="#d4d4d4" strokeWidth="1.25" strokeOpacity="0.6" className="ep-svg-flow" />
            <path d="M 832 170 L 894 170" fill="none" stroke="#d4d4d4" strokeWidth="1.25" strokeOpacity="0.6" className="ep-svg-flow" />

            {/* RIGHT DESTINATION 1: Four.meme TokenManager2 */}
            <rect x="898" y="47" width="202" height="70" rx="14" fill="rgba(244,244,242,0.06)" />
            <image href="/logos/fourmeme.png" x="910" y="64" width="20" height="20" />
            <text x="938" y="72" fill="#f4f4f2" fontSize="12.5" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              Four.meme Curve
            </text>
            <text x="938" y="90" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              TokenManager2 · Fresh wallet
            </text>
            <text x="938" y="105" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              0x5c95…762b
            </text>

            {/* RIGHT DESTINATION 2: PancakeSwap V2/V3 */}
            <rect x="898" y="135" width="202" height="70" rx="14" fill="rgba(244,244,242,0.06)" />
            <image href="/logos/pancakeswap.png" x="910" y="152" width="20" height="20" />
            <text x="938" y="160" fill="#f4f4f2" fontSize="12.5" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              PancakeSwap V2/V3
            </text>
            <text x="938" y="178" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              SmartRouter · Fresh wallet
            </text>
            <text x="938" y="193" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              Graduated &amp; Spot BEP-20
            </text>

            {/* RIGHT DESTINATION 3: Flap Graduated & Fresh wallet */}
            <rect x="898" y="223" width="202" height="70" rx="14" fill="rgba(244,244,242,0.06)" />
            <image href="/logos/flap.png" x="910" y="240" width="20" height="20" />
            <text x="938" y="248" fill="#f4f4f2" fontSize="12" fontFamily="Schibsted Grotesk, sans-serif" fontWeight="600">
              Flap → Fresh wallet
            </text>
            <text x="938" y="266" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              m/44&apos;/60&apos;/0&apos;/0/k · 0 prior txs
            </text>
            <text x="938" y="281" fill="#a3a3a1" fontSize="11" fontFamily="Schibsted Grotesk, sans-serif">
              Zero link to deposit source
            </text>
          </svg>
        </div>

        {/* Technical Mobile Vertical Architecture Blueprint (<= 959px) */}
        <div className="ep-hub-mobile" aria-label="BlindFill BNB flow summary">

          <div className="ep-hub-mob-inner">
            <div className="ep-hub-mob-card">
              <div className="ep-hub-mob-top">
                <span className="ep-logo-stack">
                  <img src="/logos/usdc.svg" alt="" width={16} height={16} />
                  <img src="/chains/bnb.svg" alt="" width={16} height={16} />
                </span>
                <span className="ep-hub-title">Private USDC Vault · BlindFill BNB</span>
              </div>
              <div className="ep-hub-sub num">Deposit BNB/USDC · Client-signed · Zero gas pre-warming</div>
            </div>

            <div className="ep-hub-mob-conn" aria-hidden="true">
              <span className="ep-hub-mob-rail" />
              <span className="ep-hub-mob-conn-lbl num">
                <ArrowDown size={11} strokeWidth={2.2} />
                <span>client-signed intent</span>
              </span>
            </div>

            <div className="ep-hub-mob-card is-core">
              <div className="ep-hub-mob-top">
                <img src="/logos/near-intents.jpg" alt="NEAR Intents" width={24} height={24} className="ep-logo-sq" />
                <div className="ep-hub-mob-core-meta">
                  <span className="ep-hub-core-name">NEAR Confidential Intents</span>
                  <span className="ep-hub-core-sub num">intents.far private shard</span>
                </div>
              </div>
              <div className="ep-hub-mob-specs num">
                <span>$0.000 fee · 0 public txs</span>
                <span>SHIELD screened · PBFT</span>
              </div>
            </div>

            <div className="ep-hub-mob-bus" aria-hidden="true">
              <div className="ep-hub-mob-bus-leg is-pay num">
                <span className="ep-hub-mob-rail is-bright" />
                <span className="ep-hub-mob-bus-lbl">
                  <ArrowDown size={11} strokeWidth={2.3} />
                  <span>intents.far pay</span>
                </span>
              </div>
              <div className="ep-hub-mob-bus-leg is-credit num">
                <span className="ep-hub-mob-rail is-dashed" />
                <span className="ep-hub-mob-bus-lbl">
                  <ArrowUp size={11} strokeWidth={2} />
                  <span>sell credit</span>
                </span>
              </div>
            </div>

            <div className="ep-hub-mob-card is-solver">
              <div className="ep-hub-mob-top">
                <img className="solver-face" src="/brand/pfp-header.png" alt="BlindFill" width={20} height={20} />
                <div className="ep-hub-mob-core-meta">
                  <span className="ep-hub-title">BlindFill BNB Solver</span>
                  <span className="ep-hub-sub num">Working BNB float · $0 resting custody</span>
                </div>
              </div>
              <div className="ep-hub-mob-enclave num">{enclaveNodeLabel}</div>
            </div>

            <div className="ep-hub-mob-conn" aria-hidden="true">
              <span className="ep-hub-mob-rail is-bright" />
              <span className="ep-hub-mob-conn-lbl num">
                <ArrowDown size={11} strokeWidth={2.2} />
                <span>atomic BSC swap → fresh wallet</span>
              </span>
            </div>

            <div className="ep-hub-mob-dest-grid">
              {BNB_VENUES.map((v) => (
                <div key={v.name} className="ep-hub-dest-tile">
                  <div className="ep-hub-dest-tile-top">
                    <img src={v.icon} alt={v.name} width={17} height={17} className="venue-pill-ico" />
                    <span className="ep-hub-title">{v.name}</span>
                  </div>
                  <div className="ep-hub-dest-tile-sub num">
                    <span>{v.sub}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Live Mainnet Proof Strip */}
      <section className="ep-proof-strip" aria-label="BNB mainnet metrics">
        <div className="ep-proof-metric">
          <div className="ep-proof-metric-top">
            <span className="ep-proof-num num">4.6-5.6s</span>
          </div>
          <div className="ep-proof-label">Private fill</div>
          <div className="ep-proof-sub">CAKE 4.62s, BLIQ 5.63s</div>
        </div>

        <div className="ep-proof-metric">
          <div className="ep-proof-metric-top">
            <span className="ep-proof-num num">$0.000</span>
          </div>
          <div className="ep-proof-label">Private settlement fee</div>
          <div className="ep-proof-sub num">intents.far shard transfer</div>
        </div>

        <div className="ep-proof-metric">
          <div className="ep-proof-metric-top">
            <span className="ep-proof-num num">0</span>
          </div>
          <div className="ep-proof-label">Public BSC wallet links</div>
          <div className="ep-proof-sub">A fresh wallet for every fill</div>
        </div>

        <div className="ep-proof-metric">
          <div className="ep-proof-metric-top">
            <span className="ep-proof-num num">3 venues</span>
          </div>
          <div className="ep-proof-label">Live on BNB Chain</div>
          <div className="ep-proof-sub">Four.meme, PancakeSwap, Flap</div>
        </div>
      </section>

      {/* 3. Architectural 2-Panel Comparison (Mainnet Execution vs Threat Model) */}
      <section className="ep-band">
        <div className="ep-band-head">
          <h2 className="ep-band-h2">BNB Chain execution &amp; threat model</h2>
          <a
            href="https://github.com/UNRLZD/blindfill-bnb/blob/main/THREAT_MODEL.md"
            target="_blank"
            rel="noopener noreferrer"
            className="ep-action-btn"
          >
            <span>Read THREAT_MODEL.md ↗</span>
          </a>
        </div>

        <div className="ep-spec-compare">
          <div className="ep-spec-panel">
            <div className="ep-spec-head">
              <div>
                <div className="ep-spec-title">Live Today on BNB Chain</div>
                <div className="ep-spec-sub">Attested Intel TDX Enclave (Phala dstack) + NEAR Intents</div>
              </div>
            </div>

            <div className="ep-spec-rows">
              {LIVE_SPECS.map((item) => (
                <div key={item.label} className="ep-spec-row">
                  <div className="ep-spec-k">
                    <Check size={14} className="ep-ico-light" strokeWidth={2.3} aria-hidden="true" />
                    <span>{item.label}</span>
                  </div>
                  <div className="ep-spec-v num">{item.value}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="ep-spec-panel is-future">
            <div className="ep-spec-head">
              <div className="ep-spec-head-enclave">
                <DotEnclaveRing size={44} className="ep-spec-enclave-mark" />
                <div>
                  <div className="ep-spec-title">What Stays Private &amp; Known Limits</div>
                  <div className="ep-spec-sub is-light">
                    What is hidden on BSC and what observers or relays still see
                  </div>
                </div>
              </div>
            </div>

            <div className="ep-spec-rows">
              {THREAT_MODEL_SPECS.map((item) => (
                <div key={item.label} className="ep-spec-row">
                  <div className="ep-spec-k">
                    <ArrowUpRight size={14} className="pos" strokeWidth={2.3} aria-hidden="true" />
                    <span>{item.label}</span>
                  </div>
                  <div className="ep-spec-v is-bright num">{item.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 3 Flat Editorial Pillars */}
        <div className="ep-pillars-grid">
          <article className="ep-pillar">
            <div className="ep-pillar-mark">
              <span className="ep-logo-stack">
                <img src="/logos/fourmeme.png" alt="Four.meme" width={18} height={18} className="venue-pill-ico" />
                <img src="/logos/pancakeswap.png" alt="PancakeSwap" width={18} height={18} className="venue-pill-ico" />
                <img src="/logos/flap.png" alt="Flap" width={18} height={18} className="venue-pill-ico" />
              </span>
              <span className="ep-pillar-meta num">BSC Mainnet (56)</span>
            </div>
            <div className="ep-pillar-title">Four.meme, PancakeSwap &amp; Flap</div>
            <p className="ep-pillar-copy">
              Routes into Four.meme TokenManager2 bonding curves, PancakeSwap V2/V3 pools, and graduated Flap tokens while keeping wallet links off public BSC trackers.
            </p>
          </article>

          <article className="ep-pillar">
            <div className="ep-pillar-mark">
              <img src="/logos/near-intents.jpg" alt="NEAR Intents" width={20} height={20} className="ep-logo-sq" />
              <span className="ep-pillar-meta num">intents.far Clearing</span>
            </div>
            <div className="ep-pillar-title">Zero-Link Private Settlement</div>
            <p className="ep-pillar-copy">
              Trader balances stay inside self-custodial NEAR Confidential Intents. The solver fills on BSC from shared working float so zero public link exists between your deposit and the fresh wallet.
            </p>
          </article>

          <article className="ep-pillar">
            <div className="ep-pillar-mark">
              <span className="ep-kv-left">
                <Code2 size={17} className="ep-ico-light" strokeWidth={2} aria-hidden="true" />
                <span className="num" style={{ fontSize: 11.5, color: "#d4d4d2" }}>@unrlzd/blindfill</span>
              </span>
              <span className="ep-state-text num">12.5 KB gzip</span>
            </div>
            <div className="ep-pillar-title">Open SDK Distribution</div>
            <p className="ep-pillar-copy">
              Any BNB wallet, Telegram bot, or terminal integrates private BSC execution in five lines of TypeScript with built-in client-side sell calldata guards and Builder Codes.
            </p>
          </article>
        </div>
      </section>

      {/* 4. Drop-In SDK Block + Live 1Click BNB Rebalance Routes */}
      <div className="ep-two-col">
        <section className="ep-pane">
          <div className="ep-pane-head">
            <span className="ep-pane-title">
              <span>@unrlzd/blindfill</span>
              <span className="ep-state-text num">12.5 KB gzip · MIT / Apache-2.0</span>
            </span>
            <button
              type="button"
              className={`ep-action-btn ${copied ? "is-copied" : ""}`}
              onClick={copySnippet}
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>

          <div className="ep-pane-body">
            <div className="ep-code-card">
              <div className="ep-code-chrome num">
                <span>private-bnb-fill.ts</span>
                <span>TypeScript</span>
              </div>
              <pre className="ep-code-pre num">
                <code>
                  <span className="syn-kw">import</span> {"{ "}
                  <span className="syn-fn">BlindFillClient</span>, <span className="syn-fn">deriveFarAccount</span>,{" "}
                  <span className="syn-fn">deriveFreshWallet</span> {"} "}
                  <span className="syn-kw">from</span> <span className="syn-str">&quot;@unrlzd/blindfill&quot;</span>;
                  {"\n"}
                  <span className="syn-kw">import</span> {"{ "}
                  <span className="syn-fn">createMixFetch</span> {"} "}
                  <span className="syn-kw">from</span> <span className="syn-str">&quot;@nymproject/mix-fetch&quot;</span>;
                  {"\n\n"}
                  <span className="syn-kw">const</span> fetchFn = <span className="syn-kw">await</span>{" "}
                  <span className="syn-fn">createMixFetch</span>({"{"} <span className="syn-key">clientId</span>:{" "}
                  <span className="syn-str">&quot;my-bnb-app&quot;</span> {"}"});
                  {"\n"}
                  <span className="syn-kw">const</span> client = <span className="syn-kw">new</span>{" "}
                  <span className="syn-fn">BlindFillClient</span>({"{"} <span className="syn-key">solverUrl</span>:{" "}
                  <span className="syn-str">&quot;https://solver.unrealized.trade&quot;</span>, fetchFn {"}"});
                  {"\n"}
                  <span className="syn-kw">const</span> far = <span className="syn-fn">deriveFarAccount</span>(deviceRoot);
                  {"\n"}
                  <span className="syn-kw">const</span> freshW = <span className="syn-fn">deriveFreshWallet</span>(deviceRoot,{" "}
                  <span className="syn-str">&quot;bnb&quot;</span>, tradeIndex);
                  {"\n\n"}
                  <span className="syn-kw">const</span> quote = <span className="syn-kw">await</span> client.
                  <span className="syn-fn">quote</span>({"{\n"}
                  {"  "}<span className="syn-key">chain</span>: <span className="syn-str">&quot;bnb&quot;</span>,{" "}
                  <span className="syn-key">side</span>: <span className="syn-str">&quot;buy&quot;</span>,{" "}
                  <span className="syn-key">tokenIn</span>: FAR_USDC, <span className="syn-key">tokenOut</span>: BEP20_TOKEN,
                  {"\n  "}<span className="syn-key">amountIn</span>: <span className="syn-str">&quot;2000000&quot;</span>,{" "}
                  <span className="syn-key">slippageBps</span>: <span className="syn-num">300</span>,
                  {"\n  "}<span className="syn-key">builderCode</span>: <span className="syn-str">&quot;unrlzd-bnb&quot;</span>,{" "}
                  <span className="syn-key">builderFeeBps</span>: <span className="syn-num">0</span>,
                  {"\n});\n\n"}
                  <span className="syn-kw">const</span> fill = <span className="syn-kw">await</span> client.
                  <span className="syn-fn">fill</span>({"{\n"}
                  {"  "}<span className="syn-key">quoteId</span>: quote.quoteId, <span className="syn-key">recipientW</span>: freshW.address,
                  {"\n  "}<span className="syn-key">signedPaymentIntent</span>: far.
                  <span className="syn-fn">signRawPayload</span>(quote.unsignedPaymentPayload),
                  {"\n  "}<span className="syn-key">depositAddress</span>: quote.depositAddress,
                  {"\n});"}
                </code>
              </pre>
            </div>

            <div className="ep-builder-note">
              <span>
                <strong>Builder Codes (feeBps)</strong> let BNB wallets, Telegram bots, and frontends integrate private execution with configurable revenue share (0 bps in BlindFill BNB).
              </span>
              <span className="ep-state-text is-bright num">0-100 bps</span>
            </div>
          </div>
        </section>

        <section className="ep-pane">
          <div className="ep-pane-head">
            <span className="ep-pane-title">
              <img src="/logos/near-intents.jpg" alt="" width={18} height={18} className="ep-logo-sq" />
              <span>Mainnet Receipts &amp; Live BNB Rebalance</span>
            </span>
            <span
              className={
                isTdxLive
                  ? "ep-state-text is-bright"
                  : props.attestation?.mode === "phase1-non-tee"
                    ? "ep-state-text is-neutral"
                    : "ep-state-text"
              }
            >
              {isTdxLive
                ? "Sealed Enclave (Verified)"
                : props.attestation?.mode === "phase1-non-tee"
                  ? "Phase 1 Non-TEE"
                  : !props.attestation
                    ? props.attestationDown
                      ? "No answer"
                      : "Checking..."
                    : verifiedAtt.checking
                      ? "Checking..."
                      : "Attestation Check Failed"}
            </span>
          </div>

          <div className="ep-pane-body">
            <div className="ep-kv-section">
              <div className="ep-kv-head">
                <span className="ep-kv-title">Mainnet BSC Receipts</span>
                <span className="muted-xs">BscScan · chainId 56</span>
              </div>
              <div className="ep-kv-list">
                {VERIFIED_MAINNET_PROOFS.map((proof) => (
                  <div key={proof.txHash} className="ep-kv-row">
                    <span className="ep-kv-left">
                      <img src={proof.icon} alt="" width={15} height={15} className="venue-pill-ico" />
                      <span>{proof.label}</span>
                    </span>
                    <a
                      href={`https://bscscan.com/tx/${proof.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ep-kv-val num"
                    >
                      {proof.meta} ↗
                    </a>
                  </div>
                ))}
              </div>
            </div>

            <div className="ep-kv-section">
              <div className="ep-kv-head">
                <span className="ep-kv-title">Live 1Click BNB Solver Rebalance Quotes</span>
                <span className="muted-xs">Async · Zero user wait</span>
              </div>
              {props.rebalanceRoutes.length > 0 ? (
                <div className="ep-kv-list">
                  {props.rebalanceRoutes.map((r) => {
                    const icons = routeChainIcons(r.route);
                    return (
                      <div key={r.route} className="ep-kv-row">
                        <span className="ep-kv-left">
                          <span className="ep-logo-stack">
                            {icons.map((src, i) => (
                              <img
                                key={`${r.route}-${i}`}
                                src={src}
                                alt=""
                                width={15}
                                height={15}
                              />
                            ))}
                          </span>
                          <span>{r.route}</span>
                        </span>
                        <span className="ep-kv-val num">
                          {r.etaSec}s · ${r.outUsd.toFixed(3)} / ${r.inUsd.toFixed(2)} ({r.provider})
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="muted-xs">Live BNB rebalance quotes loading from solver...</div>
              )}
            </div>

            <p className="ep-body-copy" style={{ marginTop: 18, marginBottom: 0 }}>
              {props.attestation?.disclosure ??
                "Solver BNB float rebalances asynchronously through NEAR Intents 1Click while live execution runs inside a hardware-attested Intel TDX enclave (Phala dstack)."}
            </p>
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}
