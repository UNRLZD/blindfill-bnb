import { useState } from "react";
import { Check, Copy, Cpu, Download, KeyRound, ShieldCheck, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  deriveFarAccount,
  deriveFreshWallet,
  scanDerivedWallets,
  type AttestationReport,
  type SovereignScanReport,
} from "@unrlzd/blindfill";
import { evaluateLiveAttestation, hexToBytes, SOLVER_URL, toAuthSession, type DemoAuthSession } from "../api.js";
import { BSC_PUBLIC_RPCS } from "../lib/constants.js";
import { buildRecoveryKitJson, loadUseDirectRpc, saveUseDirectRpc } from "../lib/storage.js";
import { DotLinkBreaker, HalftoneDotField } from "./UnrlzdDotArt.js";
import "../styles/poc.css";

function shortHex(val: string, head = 14, tail = 10): string {
  if (val.length <= head + tail + 1) return val;
  return `${val.slice(0, head)}…${val.slice(-tail)}`;
}

export function ZeroCustodyInspector(props: {
  readonly session: DemoAuthSession | null;
  readonly lastSignedPayload: string | null;
  readonly walletIndex: number;
  readonly attestation?: AttestationReport | null;
  readonly onRequestLogin?: () => void;
}) {
  const [scan, setScan] = useState<SovereignScanReport | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [useDirectRpc, setUseDirectRpc] = useState<boolean>(() => loadUseDirectRpc());
  const [showRaw, setShowRaw] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const root = props.session ? hexToBytes(props.session.disposableRootHex) : null;
  const far = root ? deriveFarAccount(root) : null;
  const bnbWallet = root ? deriveFreshWallet(root, "bnb", Math.max(0, props.walletIndex - 1)) : null;

  function copyValue(key: string, val: string, label: string) {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedKey(key);
      toast.success(`${label} copied`);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
    }).catch(() => {});
  }

  function handleRpcMode(direct: boolean) {
    setUseDirectRpc(direct);
    saveUseDirectRpc(direct);
  }

  async function runSovereignExitScan() {
    if (!root) {
      props.onRequestLogin?.();
      return;
    }
    setScanning(true);
    setScanError(null);
    try {
      const rpcUrl = useDirectRpc ? BSC_PUBLIC_RPCS[0] : `${SOLVER_URL}/v1/rpc-proxy/bnb`;
      const report = await scanDerivedWallets(root, {
        maxIndex: Math.max(3, props.walletIndex + 1),
        chains: ["bnb"],
        rpcs: { bnb: rpcUrl },
      });
      setScan(report);
    } catch (err) {
      setScanError((err as Error).message);
    } finally {
      setScanning(false);
    }
  }

  const bnbHits = scan ? scan.nonZeroWallets.filter((w) => w.chain === "bnb").length : 0;
  const attestation = props.attestation ?? null;
  const attEval = evaluateLiveAttestation(attestation);

  return (
    <div className="ep-page">
      {/* Institutional Hero + Flat Hairline Custody Schematic */}
      <section className="ep-hero">
        <HalftoneDotField variant="header" focalX={0.78} focalY={0.44} opacity={0.85} className="ep-hero-halftone" />

        <div className="ep-hero-copy">
          <h1 className="ep-h1">Non-custodial by design</h1>
          <p className="ep-lead">
            User capital stays in self-custodial NEAR Confidential Intents accounts, and every BNB Chain fill across Four.meme TokenManager2 and PancakeSwap V2/V3 settles directly into deterministic client-derived BSC wallets. Even under complete UNRLZD infrastructure downtime, traders retain sovereign recovery over public BSC RPCs with zero custodial balance-sheet liability.
          </p>

          <div className="ep-hero-kpis">
            <div>
              <div className="ep-kpi-val num">$0</div>
              <div className="ep-kpi-lbl">User funds held by UNRLZD</div>
            </div>
            <div>
              <div className="ep-kpi-val">Client-Only</div>
              <div className="ep-kpi-lbl">BIP-44 m/44&apos;/60&apos;/0&apos;/0/k derivation</div>
            </div>
            <div>
              <div className="ep-kpi-val num">BSC 56</div>
              <div className="ep-kpi-lbl">Four.meme &amp; PancakeSwap V2/V3</div>
            </div>
          </div>
        </div>

        {/* Flat 3-Column Custody Boundary Schematic + Interactive Halftone Link-Breaker */}
        <div className="ep-custody-schematic" aria-label="Non-custodial architecture schematic">
          <div className="ep-custody-breaker-stage">
            <DotLinkBreaker variant="hero" className="ep-custody-breaker" />
            <div className="ep-custody-breaker-vignette" aria-hidden="true" />
          </div>

          <div className="ep-custody-cols">
            <div className="ep-custody-col">
              <div className="ep-custody-col-head">
                <span className="ep-custody-col-title">
                  <KeyRound size={14} className="ep-ico-mono" aria-hidden="true" />
                  <span>Client Key</span>
                </span>
                <span className="ep-state-text num">01</span>
              </div>
              <div className="ep-custody-col-copy">
                Root seed stays strictly on your device and signs private intents.far transfers locally.
              </div>
              <div className="ep-custody-marks">
                <img src="/logos/near-intents.jpg" alt="NEAR Intents" width={16} height={16} className="ep-logo-sq" />
                <img src="/logos/usdc.svg" alt="USDC" width={16} height={16} />
              </div>
            </div>

            <div className="ep-custody-col">
              <div className="ep-custody-col-head">
                <span className="ep-custody-col-title">
                  <Wallet size={14} className="ep-ico-mono" aria-hidden="true" />
                  <span>Derived W</span>
                </span>
                <span className="ep-state-text num">02</span>
              </div>
              <div className="ep-custody-col-copy">
                Deterministic m/44&apos;/60&apos;/0&apos;/0/k recipient address generated per BNB fill with zero prior history.
              </div>
              <div className="ep-custody-marks">
                <span className="ep-state-text num">Public address only</span>
              </div>
            </div>

            <div className="ep-custody-col">
              <div className="ep-custody-col-head">
                <span className="ep-custody-col-title">
                  <ShieldCheck size={14} className="ep-ico-mono" aria-hidden="true" />
                  <span>Direct Ownership</span>
                </span>
                <span className="ep-state-text num">03</span>
              </div>
              <div className="ep-custody-col-copy">
                BEP-20 tokens settle directly on BNB Chain (chainId 56) into client-owned addresses with zero operator lock-in.
              </div>
              <div className="ep-custody-marks">
                <img src="/chains/bnb.svg" alt="BNB Chain" width={15} height={15} />
                <img src="/logos/fourmeme.png" alt="Four.meme" width={15} height={15} className="venue-pill-ico" />
                <img src="/logos/pancakeswap.png" alt="PancakeSwap" width={15} height={15} className="venue-pill-ico" />
                <img src="/logos/flap.png" alt="Flap" width={15} height={15} className="venue-pill-ico" />
                <span className="ep-state-text num">Four.meme · PCS · Flap</span>
              </div>
            </div>
          </div>

          <div className="ep-custody-foot">
            <span>BlindFill Solver fills from its own BNB working float and receives only signed intents plus public recipient W.</span>
            <strong className="num">$0 Resting Custody</strong>
          </div>
        </div>
      </section>

      {/* Live Hardware Enclave Attestation Band */}
      <section
        className="ep-tdx-band"
        data-testid="tdx-attestation-panel"
        aria-label="Live Sealed Enclave"
      >
        <div className="ep-tdx-head">
          <span className="ep-pane-title">
            <Cpu size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>
              {attEval.isLiveTdx ? "Live Sealed Enclave" : "Solver Enclave Attestation"}
            </span>
          </span>
          <div className="ep-tdx-head-r">
            {attEval.isLiveTdx ? (
              <span className={`ep-state-text ${attEval.check?.ok ? "is-bright" : "is-warn"}`}>
                {attEval.check?.ok ? "Intel TDX · MRTD, compose & RTMR3 pinned" : "Attestation Check Failed"}
              </span>
            ) : attestation?.mode === "phase1-non-tee" ? (
              <span className="ep-state-text is-neutral">Phase 1 Non-TEE Mode</span>
            ) : attestation ? (
              <span className="ep-state-text is-warn">Unverified</span>
            ) : (
              <span className="ep-state-text">Loading</span>
            )}
            {attEval.isLiveTdx && attEval.verificationUrl && (
              <a
                href={attEval.verificationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ep-action-btn ep-tdx-verify-link"
                data-testid="tdx-trust-center-link"
              >
                <span>Verify full DCAP quote on Phala Trust Center ↗</span>
              </a>
            )}
            <a
              href="https://github.com/UNRLZD/blindfill-bnb/blob/main/THREAT_MODEL.md"
              target="_blank"
              rel="noopener noreferrer"
              className="ep-action-btn"
              data-testid="tdx-threat-model-link"
            >
              <span>Threat Model ↗</span>
            </a>
          </div>
        </div>

        {attEval.isLiveTdx && attestation ? (
          <div className="ep-tdx-body">
            <div className="ep-tdx-grid">
              <div className="ep-tdx-row">
                <span className="ep-tdx-k">MRTD</span>
                <div className="ep-tdx-v">
                  <span className="ep-tdx-val num" title={attestation.measurementSha384 ?? undefined}>
                    {attestation.measurementSha384 ? shortHex(attestation.measurementSha384, 14, 10) : "Unavailable"}
                  </span>
                  {attestation.measurementSha384 && (
                    <button
                      type="button"
                      className={`ep-action-btn ${copiedKey === "tdx-mrtd" ? "is-copied" : ""}`}
                      onClick={() => copyValue("tdx-mrtd", attestation.measurementSha384!, "MRTD")}
                    >
                      {copiedKey === "tdx-mrtd" ? <Check size={10} /> : <Copy size={10} />}
                      <span>{copiedKey === "tdx-mrtd" ? "Copied" : "Copy"}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="ep-tdx-row">
                <span className="ep-tdx-k">Compose Hash</span>
                <div className="ep-tdx-v">
                  <span className="ep-tdx-val num" title={attestation.composeHash ?? undefined}>
                    {attestation.composeHash ? shortHex(attestation.composeHash, 14, 10) : "Unavailable"}
                  </span>
                  {attestation.composeHash && (
                    <button
                      type="button"
                      className={`ep-action-btn ${copiedKey === "tdx-compose" ? "is-copied" : ""}`}
                      onClick={() => copyValue("tdx-compose", attestation.composeHash!, "Compose hash")}
                    >
                      {copiedKey === "tdx-compose" ? <Check size={10} /> : <Copy size={10} />}
                      <span>{copiedKey === "tdx-compose" ? "Copied" : "Copy"}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="ep-tdx-row">
                <span className="ep-tdx-k">RTMR3</span>
                <div className="ep-tdx-v">
                  <span className="ep-tdx-val num" title={attEval.rtmr3Value ?? undefined}>
                    {attEval.rtmr3Value ? shortHex(attEval.rtmr3Value, 14, 10) : "Unavailable"}
                  </span>
                  {attEval.rtmr3Value && (
                    <button
                      type="button"
                      className={`ep-action-btn ${copiedKey === "tdx-rtmr3" ? "is-copied" : ""}`}
                      onClick={() => copyValue("tdx-rtmr3", attEval.rtmr3Value!, "RTMR3")}
                    >
                      {copiedKey === "tdx-rtmr3" ? <Check size={10} /> : <Copy size={10} />}
                      <span>{copiedKey === "tdx-rtmr3" ? "Copied" : "Copy"}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="ep-tdx-row">
                <span className="ep-tdx-k">App ID</span>
                <div className="ep-tdx-v">
                  <span className="ep-tdx-val ep-tdx-appid num" title={attestation.appId ?? undefined}>
                    {attestation.appId ?? "Unavailable"}
                  </span>
                  {attestation.appId && (
                    <button
                      type="button"
                      className={`ep-action-btn ${copiedKey === "tdx-appid" ? "is-copied" : ""}`}
                      onClick={() => copyValue("tdx-appid", attestation.appId!, "App ID")}
                    >
                      {copiedKey === "tdx-appid" ? <Check size={10} /> : <Copy size={10} />}
                      <span>{copiedKey === "tdx-appid" ? "Copied" : "Copy"}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="ep-tdx-row">
                <span className="ep-tdx-k">Pinned Enclave Check</span>
                <div className="ep-tdx-v">
                  <span className={`ep-tdx-val num ${attEval.check?.ok ? "is-bright" : "is-warn"}`}>
                    {attEval.check?.ok
                      ? "Matched · pinned MRTD, compose_hash, RTMR3, and report_data binding (verify Intel DCAP cert chain on Phala Trust Center)"
                      : `Failed · ${attEval.check?.reason ?? "Binding mismatch"}`}
                  </span>
                </div>
              </div>

              <div className="ep-tdx-row">
                <span className="ep-tdx-k">Raw DCAP Quote</span>
                <div className="ep-tdx-v">
                  <span className="ep-tdx-val num">
                    {attEval.rawQuoteBytes > 0 ? `${attEval.rawQuoteBytes.toLocaleString("en-US")} bytes` : "Unavailable"}
                  </span>
                  {attestation.rawQuoteHex && (
                    <button
                      type="button"
                      className={`ep-action-btn ${copiedKey === "tdx-quote" ? "is-copied" : ""}`}
                      onClick={() => copyValue("tdx-quote", attestation.rawQuoteHex!, "Raw DCAP quote hex")}
                    >
                      {copiedKey === "tdx-quote" ? <Check size={10} /> : <Copy size={10} />}
                      <span>{copiedKey === "tdx-quote" ? "Copied" : "Copy Quote Hex"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {attestation.disclosure && (
              <div className="ep-tdx-foot">{attestation.disclosure}</div>
            )}
          </div>
        ) : (
          <div className="ep-tdx-fallback">
            {attestation
              ? attestation.disclosure?.trim() ||
                "Solver did not return a pinned Intel TDX attestation report."
              : "Fetching live hardware attestation report from solver."}
          </div>
        )}
      </section>

      {/* Balanced 2-Column Workspace */}
      <div className="ep-two-col">
        <section className="ep-pane">
          <div className="ep-pane-head">
            <span className="ep-pane-title">
              <KeyRound size={15} strokeWidth={1.9} aria-hidden="true" />
              <span>Client-Side Derivation</span>
            </span>
            <span className="ep-state-text is-neutral">Client-side only</span>
          </div>

          <div className="ep-pane-body">
            <p className="ep-body-copy">
              Each BNB order derives a deterministic secp256k1 child address locally from the session root. Private key material never leaves the browser or touches solver infrastructure.
            </p>

            {props.session && far && bnbWallet ? (
              <>
                <div className="ep-key-table">
                  <div className="ep-key-row">
                    <div className="ep-key-left">
                      <img src="/logos/near-intents.jpg" alt="" width={18} height={18} className="ep-logo-sq" />
                      <div>
                        <div className="ep-key-name">Private NEAR Account</div>
                        <div className="ep-key-path num">intents.far · ed25519</div>
                      </div>
                    </div>
                    <div className="ep-key-right">
                      <span className="ep-key-addr num">
                        {far.account.accountId.slice(0, 10)}…{far.account.accountId.slice(-6)}
                      </span>
                      <button
                        type="button"
                        className={`ep-action-btn ${copiedKey === "far" ? "is-copied" : ""}`}
                        onClick={() => copyValue("far", far.account.accountId, "Private NEAR account")}
                      >
                        {copiedKey === "far" ? <Check size={10} /> : <Copy size={10} />}
                        <span>{copiedKey === "far" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="ep-key-row">
                    <div className="ep-key-left">
                      <img src="/chains/bnb.svg" alt="" width={18} height={18} />
                      <div>
                        <div className="ep-key-name">BNB Chain Wallet #{bnbWallet.index + 1}</div>
                        <div className="ep-key-path num">{bnbWallet.path}</div>
                      </div>
                    </div>
                    <div className="ep-key-right">
                      <span className="ep-key-addr num">
                        {bnbWallet.address.slice(0, 10)}…{bnbWallet.address.slice(-6)}
                      </span>
                      <button
                        type="button"
                        className={`ep-action-btn ${copiedKey === "bnb-wallet" ? "is-copied" : ""}`}
                        onClick={() => copyValue("bnb-wallet", bnbWallet.address, "BNB Chain address")}
                      >
                        {copiedKey === "bnb-wallet" ? <Check size={10} /> : <Copy size={10} />}
                        <span>{copiedKey === "bnb-wallet" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="ep-drawer-wrap">
                  <button
                    type="button"
                    className="ep-drawer-btn"
                    data-testid="inspector-export-recovery-btn"
                    onClick={() => {
                      if (!props.session) return;
                      const blob = new Blob(
                        [buildRecoveryKitJson(toAuthSession(props.session), props.walletIndex)],
                        { type: "application/json" },
                      );
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `unrlzd-blindfill-bnb-recovery-${far.account.accountId.slice(0, 8)}.json`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                      toast.success("Recovery kit downloaded locally");
                    }}
                  >
                    <span>Export Sovereign Recovery Kit (.json)</span>
                    <span className="muted-xs num">Offline backup</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="ep-drawer-wrap">
                <button
                  type="button"
                  className="ep-drawer-btn"
                  data-testid="inspector-login-btn"
                  onClick={props.onRequestLogin}
                >
                  <span>Sign in with a demo invite code to inspect derived keys</span>
                  <span className="muted-xs num">Login</span>
                </button>
              </div>
            )}

            <div className="ep-drawer-wrap">
              <button
                type="button"
                className="ep-drawer-btn"
                onClick={() => setShowRaw((v) => !v)}
              >
                <span>Inspect Last Locally Signed Intent Payload</span>
                <span className="muted-xs num">{showRaw ? "Hide" : "Show"}</span>
              </button>

              {showRaw && (
                <div className="ep-drawer-panel">
                  <div className="ep-drawer-meta num">
                    <span>verifying_contract: intents.far</span>
                    <span>{props.lastSignedPayload ? "Verified locally" : "Awaiting trade"}</span>
                  </div>
                  <pre className="ep-code-plain num">
                    {(() => {
                      if (!props.lastSignedPayload) {
                        return "Execute a BNB fill in Trade or MVP to inspect the signed JSON intent created on the client.";
                      }
                      try {
                        return JSON.stringify(JSON.parse(props.lastSignedPayload), null, 2);
                      } catch {
                        return props.lastSignedPayload;
                      }
                    })()}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="ep-pane">
          <div className="ep-pane-head">
            <span className="ep-pane-title">
              <Download size={15} strokeWidth={1.9} aria-hidden="true" />
              <span>Sovereign Recovery Scanner</span>
            </span>
            <div className="ep-rpc-toggle" role="tablist" aria-label="BSC RPC source">
              <button
                type="button"
                role="tab"
                aria-selected={!useDirectRpc}
                className={`ep-rpc-btn ${!useDirectRpc ? "active" : ""}`}
                onClick={() => handleRpcMode(false)}
              >
                Proxy RPC
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={useDirectRpc}
                className={`ep-rpc-btn ${useDirectRpc ? "active" : ""}`}
                onClick={() => handleRpcMode(true)}
              >
                Direct BSC RPC
              </button>
            </div>
          </div>

          <div className="ep-pane-body">
            <p className="ep-body-copy">
              Verify independent recovery directly against live BNB Chain (chainId 56) state via same-origin proxy or direct public BSC RPC with zero server permission or operator dependency.
            </p>

            {/* Single-Chain BNB Recovery Card */}
            <div className="ep-chain-matrix is-single" aria-label="BNB Chain recovery status">
              <div className={`ep-chain-cell ${scan !== null ? "is-verified" : ""}`}>
                <div className="ep-chain-cell-l">
                  <img src="/chains/bnb.svg" alt="" width={18} height={18} />
                  <div>
                    <div className="ep-chain-cell-name">BNB Chain (chainId 56)</div>
                    <div className="ep-chain-cell-sub num">
                      {scan !== null
                        ? `${bnbHits} active balance${bnbHits === 1 ? "" : "s"}`
                        : useDirectRpc
                          ? "Direct public BSC RPC ready"
                          : "Same-origin /api/v1/rpc-proxy/bnb ready"}
                    </div>
                  </div>
                </div>
                <span className={`ep-state-text ${scan !== null ? "is-bright" : ""}`}>
                  {scan !== null ? "Verified" : "Ready"}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="ep-scan-cta"
              disabled={scanning}
              onClick={runSovereignExitScan}
            >
              <ShieldCheck size={16} strokeWidth={2.1} aria-hidden="true" />
              <span>
                {!props.session
                  ? "Login to Scan Derived BNB Chain Wallets"
                  : scanning
                    ? "Scanning BNB Chain wallets..."
                    : "Scan Derived BNB Chain Wallets"}
              </span>
            </button>

            {scanError && <div className="err-banner">{scanError}</div>}

            {scan && (
              <div className="ep-scan-box">
                <div className="ep-scan-summary num">
                  <span>Scanned {scan.allDerivedCount} derived BNB addresses</span>
                  <strong className="paper-text">{scan.nonZeroWallets.length} active found</strong>
                </div>
                {scan.nonZeroWallets.length === 0 ? (
                  <div className="muted-xs" style={{ marginTop: 8 }}>
                    All scanned BNB wallets are swept clean with zero stranded BNB balances.
                  </div>
                ) : (
                  <div className="ep-kv-list" style={{ marginTop: 10 }}>
                    {scan.nonZeroWallets.map((hit) => (
                      <div key={`${hit.chain}-${hit.index}`} className="ep-kv-row num">
                        <span className="ep-kv-left">
                          <img src="/chains/bnb.svg" alt="" width={14} height={14} />
                          <span>
                            W#{hit.index + 1} · {hit.address.slice(0, 10)}…
                          </span>
                        </span>
                        <span className="ep-kv-val">
                          {hit.nativeBalanceRaw} {hit.nativeSymbol}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="ep-exit-notes">
              <div className="ep-exit-note">
                <Check size={13} className="ep-ico-mono" strokeWidth={2.2} aria-hidden="true" />
                <span>Standard BIP-44 Ethereum/BSC derivation (m/44&apos;/60&apos;/0&apos;/0/k) recoverable in any BSC wallet.</span>
              </div>
              <div className="ep-exit-note">
                <Check size={13} className="ep-ico-mono" strokeWidth={2.2} aria-hidden="true" />
                <span>Zero timelocks, server whitelists, or operator co-signatures required to recover funds.</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
