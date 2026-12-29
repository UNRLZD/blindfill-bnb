import { useState } from "react";
import { Check, ChevronDown, Copy, Download } from "lucide-react";
import { toast } from "sonner";
import {
  deriveFarAccount,
  deriveFreshWallet,
  scanDerivedWallets,
  type AttestationReport,
  type SovereignScanReport,
} from "@unrlzd/blindfill";
import { evaluateLiveAttestation, hexToBytes, SOLVER_URL, toAuthSession, type DemoAuthSession } from "../api.js";
import { useVerifiedAttestation } from "../lib/useVerifiedAttestation.js";
import { BSC_PUBLIC_RPCS } from "../lib/constants.js";
import { connectNymMixnet, isNymActive, isNymReady, nymGuardedFetch, privacyFetch, useNymState } from "../lib/nymTransport.js";
import { buildRecoveryKitJson, loadUseDirectRpc, saveUseDirectRpc } from "../lib/storage.js";
import { Pane } from "../look/Glass.js";
import { DotLinkBreaker } from "./UnrlzdDotArt.js";
import "../styles/poc.css";

function shortHex(val: string, head = 14, tail = 10): string {
  if (val.length <= head + tail + 1) return val;
  return `${val.slice(0, head)}…${val.slice(-tail)}`;
}

function formatNativeRaw(raw: string, symbol: string): string {
  try {
    const units = BigInt(raw);
    if (units <= 0n) return "0";
    const decimals = symbol === "NEAR" ? 24 : symbol === "SOL" ? 9 : 18;
    const base = 10n ** BigInt(decimals);
    const whole = units / base;
    const frac = (units % base).toString().padStart(decimals, "0");
    const shown = frac.slice(0, 6).replace(/0+$/, "");
    if (whole === 0n && !shown) return "< 0.000001";
    return shown ? `${whole}.${shown}` : whole.toString();
  } catch {
    return raw;
  }
}

type RpcScanMode = "proxy" | "direct" | "nym";

export function ZeroCustodyInspector(props: {
  readonly session: DemoAuthSession | null;
  readonly lastSignedPayload: string | null;
  readonly walletIndex: number;
  readonly attestation?: AttestationReport | null;
  readonly attestationDown?: boolean;
  readonly onRequestLogin?: () => void;
}) {
  const nym = useNymState();
  const [scan, setScan] = useState<SovereignScanReport | null>(null);
  const [scanExitIp, setScanExitIp] = useState<string | null>(null);
  const [scanUsedNym, setScanUsedNym] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [rpcMode, setRpcMode] = useState<RpcScanMode>(() =>
    isNymActive() ? "nym" : loadUseDirectRpc() ? "direct" : "proxy",
  );
  const [showRaw, setShowRaw] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const root = props.session ? hexToBytes(props.session.disposableRootHex) : null;
  const far = root ? deriveFarAccount(root) : null;
  const bnbWallet = root ? deriveFreshWallet(root, "bnb", Math.max(0, props.walletIndex - 1)) : null;
  const maxIndex = Math.max(3, props.walletIndex + 1);
  const scanWallets = root ? Array.from({ length: maxIndex }, (_, i) => deriveFreshWallet(root, "bnb", i)) : [];

  function copyValue(key: string, val: string, label: string) {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedKey(key);
      toast.success(`${label} copied`);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
    }).catch(() => {});
  }

  function handleRpcMode(mode: RpcScanMode) {
    setRpcMode(mode);
    setScanError(null);
    if (mode === "proxy" || mode === "direct") {
      saveUseDirectRpc(mode === "direct");
    }
  }

  function exportRecoveryKit() {
    if (!props.session || !far) return;
    const blob = new Blob([buildRecoveryKitJson(toAuthSession(props.session), props.walletIndex)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `unrlzd-blindfill-bnb-recovery-${far.account.accountId.slice(0, 8)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Recovery kit downloaded locally");
  }

  async function runSovereignExitScan() {
    if (!root) {
      props.onRequestLogin?.();
      return;
    }
    setScanning(true);
    setScanError(null);
    setScanUsedNym(false);
    setScanExitIp(null);
    // the scan counts a wallet that got no answer as empty: note that, to say so
    let failed = false;
    try {
      let exitIpForScan: string | null = nym.exitIp;
      if (rpcMode === "nym") {
        if (!isNymReady()) {
          const connected = await connectNymMixnet();
          exitIpForScan = connected.exitIp;
        }
      }
      const useNymTransport = rpcMode === "nym" || isNymActive();
      const targetRpcUrl =
        rpcMode === "direct"
          ? BSC_PUBLIC_RPCS[0]
          : rpcMode === "nym"
            ? BSC_PUBLIC_RPCS[0]
            : `${SOLVER_URL}/v1/rpc-proxy/bnb`;
      const activeFetch = useNymTransport ? nymGuardedFetch : privacyFetch;
      const report = await scanDerivedWallets(root, {
        fetchFn: async (url, init) => {
          try {
            const res = await activeFetch(url, init);
            const parsed = (await res.clone().json()) as { error?: unknown; result?: unknown };
            if (!res.ok || "error" in parsed || typeof parsed?.result !== "string") failed = true;
            return res;
          } catch (err) {
            failed = true;
            throw err;
          }
        },
        maxIndex,
        chains: ["bnb"],
        rpcs: { bnb: targetRpcUrl },
      });
      setScan(failed ? null : report);
      setScanUsedNym(!failed && useNymTransport);
      setScanExitIp(!failed && useNymTransport ? exitIpForScan : null);
      if (failed) {
        setScanError(
          useNymTransport
            ? "BNB Chain did not answer every read over Nym Mixnet. Scan again."
            : "BNB Chain did not answer every read. Scan again.",
        );
      }
    } catch (err) {
      setScanError((err as Error).message);
    } finally {
      setScanning(false);
    }
  }

  const attestation = props.attestation ?? null;
  const attEval = evaluateLiveAttestation(attestation);
  const verifiedAtt = useVerifiedAttestation(attestation);
  const isVerifiedTdx = attEval.verified && verifiedAtt.verified;
  const isPhase1Preview = attestation?.mode === "phase1-non-tee";
  const hasTdxReport = Boolean(attestation && attestation.mode === "phase2-intel-tdx");
  const checkFailedReason =
    verifiedAtt.failureReason ?? (!attEval.check?.ok ? attEval.check?.reason ?? "Binding mismatch" : null);

  const copyBtn = (key: string, val: string, label: string, text = "Copy") => (
    <button
      type="button"
      className={`ep-action-btn ${copiedKey === key ? "is-copied" : ""}`}
      aria-label={`${text} ${label}`}
      onClick={() => copyValue(key, val, label)}
    >
      {copiedKey === key ? <Check size={12} /> : <Copy size={12} />}
      <span>{copiedKey === key ? "Copied" : text}</span>
    </button>
  );

  return (
    <div className="zc-stage">
      {/* who holds what */}
      <section className="zc-hold glass" aria-label="Non-custodial architecture">
        <Pane />
        <h1 className="ep-h1">Non-custodial by design</h1>
        <p className="ep-lead">
          Cash stays in your own NEAR Confidential Intents account, and every fill settles into a wallet only your key
          opens. If UNRLZD goes offline, your key still recovers both.
        </p>

        <div className="zc-art">
          <DotLinkBreaker variant="hero" className="ep-custody-breaker" />
        </div>

        <div className="zc-parts">
          <div>
            <h2>Client Key</h2>
            <p>Made and kept in this browser. It signs every payment here.</p>
          </div>
          <div>
            <h2>Derived Wallet</h2>
            <p>A new receiving address for every fill, with no history.</p>
          </div>
          <div>
            <h2>Direct Ownership</h2>
            <p>Tokens arrive in BNB Chain wallets you control.</p>
          </div>
        </div>

        <div className="zc-foot">
          <span className="zc-zero num">$0</span>
          <p>
            <strong>Resting Custody</strong>
            The solver fills from its own float and never holds your keys.
          </p>
        </div>
      </section>

      {/* the solver's report */}
      <section className="zc-tdx glass" data-testid="tdx-attestation-panel" aria-label="Solver Enclave Attestation">
        <Pane />
        <div className="zc-head">
          <h2 className="poc-col-title">{isVerifiedTdx ? "Live Sealed Enclave" : "Solver Enclave Attestation"}</h2>
          {isVerifiedTdx ? (
            <span className="ep-state-text is-bright">
              Intel TDX · Hardware signature &amp; pins verified
            </span>
          ) : isPhase1Preview ? (
            <span className="ep-state-text is-neutral">Phase 1 Non-TEE Mode</span>
          ) : !attestation ? (
            <span className="ep-state-text">{props.attestationDown ? "No answer" : "Loading"}</span>
          ) : verifiedAtt.checking ? (
            <span className="ep-state-text">Checking...</span>
          ) : (
            <span className="ep-state-text is-warn">Attestation Check Failed</span>
          )}
        </div>

        <div className="zc-scroll">
          {hasTdxReport && attestation ? (
            <>
              <dl className="zc-rows">
                <div>
                  <dt>MRTD</dt>
                  <dd className="num" title={attestation.measurementSha384 ?? undefined}>
                    {attestation.measurementSha384 ? shortHex(attestation.measurementSha384, 14, 10) : "Unavailable"}
                  </dd>
                  {attestation.measurementSha384 && copyBtn("tdx-mrtd", attestation.measurementSha384, "MRTD")}
                </div>
                <div>
                  <dt>Compose Hash</dt>
                  <dd className="num" title={attestation.composeHash ?? undefined}>
                    {attestation.composeHash ? shortHex(attestation.composeHash, 14, 10) : "Unavailable"}
                  </dd>
                  {attestation.composeHash && copyBtn("tdx-compose", attestation.composeHash, "Compose hash")}
                </div>
                <div>
                  <dt>RTMR3</dt>
                  <dd className="num" title={attEval.rtmr3Value ?? undefined}>
                    {attEval.rtmr3Value ? shortHex(attEval.rtmr3Value, 14, 10) : "Unavailable"}
                  </dd>
                  {attEval.rtmr3Value && copyBtn("tdx-rtmr3", attEval.rtmr3Value, "RTMR3")}
                </div>
                <div>
                  <dt>App ID</dt>
                  <dd className="num" title={attestation.appId ?? undefined}>
                    {attestation.appId ?? "Unavailable"}
                  </dd>
                  {attestation.appId && copyBtn("tdx-appid", attestation.appId, "App ID")}
                </div>
                <div className="is-long">
                  <dt>Pinned Enclave Check</dt>
                  <dd className={isVerifiedTdx ? undefined : verifiedAtt.checking ? undefined : "is-warn"}>
                    {isVerifiedTdx
                      ? "Matched · Intel-root DCAP signature, debug off, MRTD, compose_hash, RTMR3 & report_data"
                      : verifiedAtt.checking
                        ? "Verifying Intel-root DCAP quote signature chain..."
                        : `Failed · ${checkFailedReason ?? "Binding mismatch"}`}
                  </dd>
                </div>
                <div>
                  <dt>Raw DCAP Quote</dt>
                  <dd className="num">
                    {attEval.rawQuoteBytes > 0 ? `${attEval.rawQuoteBytes.toLocaleString("en-US")} bytes` : "Unavailable"}
                  </dd>
                  {attestation.rawQuoteHex &&
                    copyBtn("tdx-quote", attestation.rawQuoteHex, "Raw DCAP quote hex", "Copy Quote Hex")}
                </div>
              </dl>
              <div className="zc-tdx-foot">
                <a
                  href="https://github.com/UNRLZD/blindfill-bnb/blob/main/THREAT_MODEL.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ep-link-inline"
                  data-testid="tdx-threat-model-link"
                >
                  Threat Model ↗
                </a>
                {attEval.verificationUrl && (
                  <a
                    href={attEval.verificationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ep-link-inline"
                    data-testid="tdx-trust-center-link"
                  >
                    Verify full DCAP quote on Phala Trust Center ↗
                  </a>
                )}
              </div>
            </>
          ) : (
            <p className="zc-note">
              {attestation
                ? attestation.disclosure?.trim() || "Solver did not return a pinned Intel TDX attestation report."
                : props.attestationDown
                  ? "The solver did not answer. Its report cannot be checked right now."
                  : "Fetching live hardware attestation report from solver."}
            </p>
          )}
        </div>
      </section>

      {/* the addresses, made here */}
      <section className="zc-keys glass" aria-label="Client-side derivation">
        <Pane />
        <div className="zc-head">
          <h2 className="poc-col-title">Client-Side Derivation</h2>
        </div>
        <div className="zc-scroll">
          {far && bnbWallet ? (
            <ul className="zc-list">
              <li>
                <img src="/logos/near-intents.jpg" alt="" width={26} height={26} className="ep-logo-round" />
                <span className="zc-name">
                  Private NEAR Account
                  <small className="num">intents.far · ed25519</small>
                </span>
                <span className="zc-addr num">
                  {far.account.accountId.slice(0, 6)}…{far.account.accountId.slice(-4)}
                </span>
                {copyBtn("far", far.account.accountId, "Private NEAR account")}
              </li>
              <li>
                <img src="/chains/bnb.svg" alt="" width={26} height={26} />
                <span className="zc-name">
                  {`BNB Chain Wallet #${bnbWallet.index + 1}`}
                  <small className="num">{bnbWallet.path}</small>
                </span>
                <span className="zc-addr num">
                  {bnbWallet.address.slice(0, 6)}…{bnbWallet.address.slice(-4)}
                </span>
                {copyBtn("bnb-wallet", bnbWallet.address, "BNB Chain address")}
              </li>
            </ul>
          ) : (
            <>
              <ul className="zc-list">
                <li>
                  <img src="/logos/near-intents.jpg" alt="" width={26} height={26} className="ep-logo-round" />
                  <span className="zc-name">
                    Private NEAR Account
                    <small className="num">m/44'/397'/2'/0'/0'</small>
                  </span>
                </li>
                <li>
                  <img src="/chains/bnb.svg" alt="" width={26} height={26} />
                  <span className="zc-name">
                    A BNB Chain wallet per trade
                    <small className="num">m/44'/60'/0'/0/k</small>
                  </span>
                </li>
              </ul>
              <button
                type="button"
                className="zc-drawer-btn"
                data-testid="inspector-login-btn"
                onClick={props.onRequestLogin}
              >
                <span>Login to see your addresses</span>
                <ChevronDown size={15} strokeWidth={2} aria-hidden="true" style={{ transform: "rotate(-90deg)" }} />
              </button>
            </>
          )}

          {far && (
            <div className="zc-portability">
              <div className="zc-port-head">
                <strong>Session Backup</strong>
                <span>Move to another browser</span>
              </div>
              <div className="zc-port-btns">
                {props.session?.disposableRootHex && /^[0-9a-f]{64}$/i.test(props.session.disposableRootHex.trim()) && (
                  <button
                    type="button"
                    className={`zc-port-btn${copiedKey === "session-key" ? " is-copied" : ""}`}
                    data-testid="inspector-copy-session-key-btn"
                    onClick={() => copyValue("session-key", props.session!.disposableRootHex.trim(), "Session key (keep private)")}
                  >
                    {copiedKey === "session-key" ? (
                      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <Copy size={13} strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>{copiedKey === "session-key" ? "Copied" : "Copy Key"}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="zc-port-btn"
                  data-testid="inspector-export-recovery-btn"
                  onClick={exportRecoveryKit}
                >
                  <Download size={13} strokeWidth={2} aria-hidden="true" />
                  <span>Backup .json</span>
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            className="zc-drawer-btn"
            aria-expanded={showRaw}
            onClick={() => setShowRaw((v) => !v)}
          >
            <span>Last signed payment</span>
            <ChevronDown size={15} strokeWidth={2} aria-hidden="true" />
          </button>
          {showRaw && (
            <pre className="zc-raw num">
              {(() => {
                if (!props.lastSignedPayload) return "Make a trade to see the payment this browser signed.";
                try {
                  return JSON.stringify(JSON.parse(props.lastSignedPayload), null, 2);
                } catch {
                  return props.lastSignedPayload;
                }
              })()}
            </pre>
          )}
        </div>
      </section>

      {/* finding them again */}
      <section className="zc-find glass" aria-label="Sovereign recovery scanner">
        <Pane />
        <div className="zc-head">
          <h2 className="poc-col-title">Recovery Scanner</h2>
          <div className="ep-rpc-toggle" role="tablist" aria-label="BSC RPC source">
            <button
              type="button"
              role="tab"
              aria-selected={rpcMode === "proxy"}
              aria-label="Proxy RPC"
              title="Proxy RPC"
              className={`ep-rpc-btn ${rpcMode === "proxy" ? "active" : ""}`}
              onClick={() => handleRpcMode("proxy")}
            >
              Proxy
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rpcMode === "direct"}
              aria-label="Direct BSC RPC"
              title="Direct BSC RPC"
              className={`ep-rpc-btn ${rpcMode === "direct" ? "active" : ""}`}
              onClick={() => handleRpcMode("direct")}
            >
              Direct
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rpcMode === "nym"}
              aria-label="Nym Mixnet"
              title="Nym Mixnet"
              className={`ep-rpc-btn ${rpcMode === "nym" ? "active" : ""}`}
              data-testid="rpc-mode-nym"
              onClick={() => handleRpcMode("nym")}
            >
              Nym
            </button>
          </div>
        </div>
        <div className="zc-scroll">
          <ul className="zc-list" aria-label="BNB Chain recovery status">
            {scanWallets.map((w) => {
              const hit = scan?.nonZeroWallets.find((h) => h.index === w.index);
              return (
                <li key={w.index}>
                  <img src="/chains/bnb.svg" alt="" width={26} height={26} />
                  <span className="zc-name">
                    Wallet {w.index + 1}
                    <small className="num">
                      {w.address.slice(0, 6)}…{w.address.slice(-4)}
                    </small>
                  </span>
                  <span className={`zc-found ${hit ? "is-found" : ""}`} data-busy={scanning}>
                    {scanning
                      ? "Scanning"
                      : scan === null
                        ? "Not scanned"
                        : hit
                          ? `${formatNativeRaw(hit.nativeBalanceRaw, hit.nativeSymbol)} ${hit.nativeSymbol}`
                          : "Empty"}
                  </span>
                </li>
              );
            })}
            {!root &&
              Array.from({ length: maxIndex }, (_, k) => (
                <li key={k}>
                  <img src="/chains/bnb.svg" alt="" width={26} height={26} />
                  <span className="zc-name">
                    Wallet {k + 1}
                    <small className="num">{`m/44'/60'/0'/0/${k}`}</small>
                  </span>
                  <span className="zc-found">Not scanned</span>
                </li>
              ))}
          </ul>
        </div>
        <div className="zc-scan">
          <p className={scanError ? "zc-note is-warn" : "zc-note"} role={scanError ? "alert" : undefined} data-testid="zc-scan-note">
            {scanError ??
              (scan && !scanning
                ? scanUsedNym
                  ? `Checked ${scan.allDerivedCount} addresses via Nym${scanExitIp ? ` (Exit ${scanExitIp})` : ""}. ${scan.nonZeroWallets.length} hold a BNB balance.`
                  : `Checked ${scan.allDerivedCount} addresses. ${scan.nonZeroWallets.length} hold a BNB balance.`
                : rpcMode === "nym"
                  ? "Reads public BSC RPC through Nym 3-hop mixnet — neither BSC nodes nor our solver see your IP."
                  : rpcMode === "direct"
                    ? isNymActive()
                      ? "Direct BSC RPC is also routed over Nym while Mixnet is active."
                      : "Reads a public BSC node, which sees your IP and these wallets."
                    : "Reads through the solver, so public BSC nodes never see your IP.")}
          </p>
          <button type="button" className="ep-scan-cta" data-testid="zc-scan-cta" disabled={scanning} onClick={runSovereignExitScan}>
            {!props.session
              ? "Login to Scan Derived BNB Chain Wallets"
              : scanning
                ? rpcMode === "nym" && !isNymReady()
                  ? "Connecting Nym & scanning BNB wallets..."
                  : "Scanning BNB Chain wallets..."
                : "Scan Derived BNB Chain Wallets"}
          </button>
        </div>
      </section>
    </div>
  );
}
