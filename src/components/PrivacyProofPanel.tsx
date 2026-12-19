import { deriveFarAccount, deriveFreshWallet, type SovereignScanReport } from "@unrlzd/blindfill";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import { hexToBytes, scanBnbWallets } from "../lib/api";
import {
  BSCSCAN_ADDR_PREFIX,
  BSC_PUBLIC_RPCS,
  PHALA_TRUST_CENTER_URL,
} from "../lib/constants";
import { formatTokenRaw, formatUserError, shortAddr } from "../lib/format";
import { buildRecoveryKitJson } from "../lib/storage";
import type {
  AttestationReport,
  AuthSession,
  BnbPosition,
  EvaluatedAttestation,
  SolverHealth,
} from "../lib/types";

function CopyBtn(props: { readonly value: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  async function handleCopy() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(props.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable
    }
  }
  return (
    <button
      type="button"
      className="inline-action"
      onClick={() => void handleCopy()}
      aria-label={`Copy ${props.label}`}
      title={`Copy ${props.label}`}
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
}

export function PrivacyProofPanel(props: {
  readonly session: AuthSession | null;
  readonly health: SolverHealth | null;
  readonly attestation: AttestationReport | null;
  readonly evaluated: EvaluatedAttestation | null;
  readonly positions: readonly BnbPosition[];
  readonly walletIndex: number;
  readonly lastSignedPayload: string | null;
  readonly useDirectRpc: boolean;
  readonly onToggleDirectRpc: (direct: boolean) => void;
  readonly onRefreshAttestation: () => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [scanReport, setScanReport] = useState<SovereignScanReport | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [payloadOpen, setPayloadOpen] = useState(false);

  const latestTxPosition = props.positions[0] ?? null;
  const att = props.attestation;
  const ev = props.evaluated;

  const derivedPreview = useMemo(() => {
    if (!props.session?.rootHex) return null;
    try {
      const rootBytes = hexToBytes(props.session.rootHex);
      const far = deriveFarAccount(rootBytes);
      const count = Math.max(4, Math.min(8, props.walletIndex + 2));
      const wallets = Array.from({ length: count }, (_, idx) => deriveFreshWallet(rootBytes, "bnb", idx));
      return { farAccountId: far.account.accountId, wallets };
    } catch {
      return null;
    }
  }, [props.session?.rootHex, props.walletIndex]);

  const trustUrl = ev?.verificationUrl ?? PHALA_TRUST_CENTER_URL;
  const appId = att?.appId ?? "Unavailable";
  const mrtd = att?.measurementSha384 ?? "Unavailable";
  const composeHash = att?.composeHash ?? "Unavailable";
  const rtmr3 = ev?.rtmr3Value ?? att?.rtmrs?.rtmr3 ?? att?.rtmrs?.["3"] ?? "Unavailable";
  const rawQuoteBytes = ev?.rawQuoteBytes ?? (att?.rawQuoteHex ? Math.floor(att.rawQuoteHex.replace(/^0x/, "").length / 2) : 0);

  async function handleScan() {
    if (!props.session) return;
    setScanning(true);
    setScanError(null);
    try {
      const maxIndex = Math.max(6, props.walletIndex + 4);
      const report = await scanBnbWallets(props.session.rootHex, {
        maxIndex,
        useDirectRpc: props.useDirectRpc,
      });
      setScanReport(report);
    } catch (err) {
      setScanError(formatUserError(err).message);
    } finally {
      setScanning(false);
    }
  }

  function handleDownloadRecoveryKit() {
    if (!props.session || typeof document === "undefined") return;
    const json = buildRecoveryKitJson(
      props.session,
      Math.max(10, props.walletIndex + 5),
      props.positions,
    );
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `blindfill-bnb-recovery-${shortAddr(props.session.farAccountId, 6, 4)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const prettyPayload = useMemo(() => {
    if (!props.lastSignedPayload) return null;
    try {
      return JSON.stringify(JSON.parse(props.lastSignedPayload), null, 2);
    } catch {
      return props.lastSignedPayload;
    }
  }, [props.lastSignedPayload]);

  return (
    <main className="proof-page" aria-label="Privacy proof and attestation">
      <div className="proof-head">
        <div>
          <h1 className="proof-title">Privacy Proof</h1>
          <p className="proof-sub">
            Compare what public BSC observers see against what stays confidential inside NEAR Intents, inspect pinned Intel TDX measurements, and verify derived W_i wallets directly from your browser.
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={props.onRefreshAttestation}>
          <RefreshCw size={13} aria-hidden="true" />
          <span>Refresh Attestation</span>
        </button>
      </div>

      {/* Side-by-side comparison */}
      <section className="proof-split" aria-label="Public vs confidential boundary">
        <div className="proof-card">
          <div className="proof-card-head">
            <h2 className="proof-card-title">
              <Eye size={15} aria-hidden="true" />
              <span>What Public BSC Sees</span>
            </h2>
            <span className="mono-tag">On-chain chainId 56</span>
          </div>
          <ul className="proof-list">
            <li>
              <span className="proof-list-k">Sender</span>
              <span className="proof-list-v num">
                {props.health?.bnbSolverAddress ? (
                  <a
                    href={`${BSCSCAN_ADDR_PREFIX}${props.health.bnbSolverAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-action"
                  >
                    <span>Solver {shortAddr(props.health.bnbSolverAddress, 6, 4)}</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                ) : (
                  "BlindFill Solver float wallet"
                )}
              </span>
            </li>
            <li>
              <span className="proof-list-k">Recipient</span>
              <span className="proof-list-v">
                {latestTxPosition
                  ? `Fresh unlinkable W_${latestTxPosition.walletIndex} (${shortAddr(latestTxPosition.walletAddressW, 6, 4)})`
                  : "Fresh unlinkable wallet W_i (zero prior tx history)"}
              </span>
            </li>
            <li>
              <span className="proof-list-k">Link to trader wallet</span>
              <span className="proof-list-v">None on public BSC</span>
            </li>
            <li>
              <span className="proof-list-k">Visible swap route</span>
              <span className="proof-list-v">Four.meme TokenManager2 or PancakeSwap V2/V3</span>
            </li>
            <li>
              <span className="proof-list-k">Latest live tx</span>
              <span className="proof-list-v num">
                {latestTxPosition ? (
                  <a
                    href={latestTxPosition.sellExplorerUrl ?? latestTxPosition.buyExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-action"
                  >
                    <span>
                      {latestTxPosition.sellTxHash
                        ? `Sell ${shortAddr(latestTxPosition.sellTxHash, 6, 4)}`
                        : `Buy ${shortAddr(latestTxPosition.buyTxHash, 6, 4)}`}
                    </span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                ) : (
                  "Execute a buy to link a live BscScan tx"
                )}
              </span>
            </li>
          </ul>
        </div>

        <div className="proof-card">
          <div className="proof-card-head">
            <h2 className="proof-card-title">
              <EyeOff size={15} aria-hidden="true" />
              <span>What Stays Confidential</span>
            </h2>
            <span className="mono-tag">intents.far rail</span>
          </div>
          <ul className="proof-list">
            <li>
              <span className="proof-list-k">Clearing leg</span>
              <span className="proof-list-v">CONFIDENTIAL_INTENTS transfer on intents.far</span>
            </li>
            <li>
              <span className="proof-list-k">Trader identity</span>
              <span className="proof-list-v">Off public BSC; no add_public_key link</span>
            </li>
            <li>
              <span className="proof-list-k">Private USDC balance</span>
              <span className="proof-list-v">Held inside your self-custodial intents.far account</span>
            </li>
            <li>
              <span className="proof-list-k">Resting Solver custody</span>
              <span className="proof-list-v num">$0.00 (transient fill window only)</span>
            </li>
            <li>
              <span className="proof-list-k">Layer-1 relay disclosure</span>
              <span className="proof-list-v">
                1Click relay &amp; intents.far shard observe Layer-1 legs
              </span>
            </li>
          </ul>
        </div>
      </section>

      {/* Intel TDX Attestation */}
      <section className="proof-card" aria-label="Intel TDX attestation">
        <div className="proof-card-head">
          <h2 className="proof-card-title">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Intel TDX Attestation</span>
          </h2>
          <div className="proof-controls">
            <span className="mono-tag">
              {ev ? (ev.isLiveTdx ? (ev.verified ? "Live TDX" : "TDX Mismatch") : "Non-TEE") : "Loading"}
            </span>
            <a href={trustUrl} target="_blank" rel="noreferrer" className="btn-ghost sm">
              <span>Verify on Phala Trust Center</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="hash-grid">
          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>App ID</span>
              <CopyBtn value={appId} label="App ID" />
            </div>
            <span className="hash-val">{appId}</span>
          </div>

          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>MRTD {ev ? (ev.mrtdMatches ? "(Matches pin)" : "(Differs)") : ""}</span>
              <CopyBtn value={mrtd} label="MRTD" />
            </div>
            <span className="hash-val">{mrtd}</span>
          </div>

          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>composeHash {ev ? (ev.composeMatches ? "(Matches pin)" : "(Differs)") : ""}</span>
              <CopyBtn value={composeHash} label="composeHash" />
            </div>
            <span className="hash-val">{composeHash}</span>
          </div>

          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>RTMR3 {ev ? (ev.rtmr3Matches ? "(Matches pin)" : "(Differs)") : ""}</span>
              <CopyBtn value={rtmr3} label="RTMR3" />
            </div>
            <span className="hash-val">{rtmr3}</span>
          </div>

          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>Raw DCAP quote size</span>
              {att?.rawQuoteHex && <CopyBtn value={att.rawQuoteHex} label="raw DCAP quote hex" />}
            </div>
            <span className="hash-val">
              {rawQuoteBytes > 0 ? `${rawQuoteBytes.toLocaleString()} bytes` : "Unavailable"}
            </span>
          </div>

          <div className="hash-cell">
            <div className="hash-cell-head">
              <span>Structural check</span>
            </div>
            <span className="hash-val">
              {ev?.check
                ? ev.check.ok
                  ? "report_data binding ok"
                  : ev.check.reason ?? "Binding check failed"
                : att?.disclosure ?? "Awaiting live attestation response"}
            </span>
          </div>
        </div>

        <p className="proof-sub" style={{ fontSize: 11.5, margin: 0 }}>
          Browser check validates structural fields (<span className="num">mode</span>, pinned <span className="num">MRTD</span>, and <span className="num">report_data</span> binding). Full hardware DCAP quote signature verification runs via Phala Trust Center or a caller-provided DCAP verifier.
        </p>
      </section>

      {/* Zero-Custody Fresh Wallet Inspector */}
      <section className="proof-card" aria-label="Zero-custody fresh wallet inspector">
        <div className="proof-card-head">
          <h2 className="proof-card-title">Zero-Custody Fresh Wallet Inspector</h2>
          <div className="proof-controls">
            <div className="seg-mini" role="tablist" aria-label="RPC scan transport">
              <button
                type="button"
                role="tab"
                aria-selected={!props.useDirectRpc}
                className={`seg-mini-btn${!props.useDirectRpc ? " active" : ""}`}
                onClick={() => props.onToggleDirectRpc(false)}
              >
                Proxy RPC
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={props.useDirectRpc}
                className={`seg-mini-btn${props.useDirectRpc ? " active" : ""}`}
                onClick={() => props.onToggleDirectRpc(true)}
              >
                Direct Public BSC RPC
              </button>
            </div>
            <button
              type="button"
              className="btn-paper"
              disabled={!props.session || scanning}
              onClick={() => void handleScan()}
            >
              {scanning ? <Loader2 size={13} className="spin" aria-hidden="true" /> : null}
              <span>{scanning ? "Scanning..." : "Scan Wallets"}</span>
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={!props.session}
              onClick={handleDownloadRecoveryKit}
            >
              <Download size={13} aria-hidden="true" />
              <span>Download Recovery Kit</span>
            </button>
          </div>
        </div>

        <div className="ticket-note" style={{ fontSize: 11.5 }}>
          Transport: <span className="num">{props.useDirectRpc ? BSC_PUBLIC_RPCS[0] : "/api/v1/rpc-proxy/bnb"}</span>. Derivation runs 100% locally via <span className="num">@unrlzd/blindfill</span> (<span className="num">deriveFarAccount</span> + <span className="num">deriveFreshWallet</span>, path <span className="num">m/44'/60'/0'/0/i</span>).
        </div>

        {scanError && <div className="form-error">{scanError}</div>}

        {!derivedPreview ? (
          <div className="empty-state">
            <span>Sign in with Judge Demo or Private Beta to inspect derived W_0..W_n addresses and download your recovery kit.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Index</th>
                  <th>Derivation Path</th>
                  <th>BSC Address (W_i)</th>
                  <th className="num-col">On-chain BNB</th>
                </tr>
              </thead>
              <tbody>
                {derivedPreview.wallets.map((w) => {
                  const found = scanReport?.nonZeroWallets.find(
                    (item) => item.chain === "bnb" && item.index === w.index,
                  );
                  return (
                    <tr key={w.index}>
                      <td className="num">W_{w.index}</td>
                      <td className="num" style={{ color: "var(--text-2)" }}>{w.path}</td>
                      <td className="num">
                        <a
                          href={`${BSCSCAN_ADDR_PREFIX}${w.address}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-action"
                        >
                          <span>{shortAddr(w.address, 8, 6)}</span>
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      </td>
                      <td className="num-col num">
                        {found
                          ? `${formatTokenRaw(found.nativeBalanceRaw, 18)} ${found.nativeSymbol}`
                          : scanReport
                            ? "0 BNB"
                            : "Not scanned"}
                      </td>
                    </tr>
                  );
                })}
                {(scanReport?.nonZeroWallets ?? [])
                  .filter(
                    (item) =>
                      item.chain === "bnb" &&
                      !derivedPreview.wallets.some((w) => w.index === item.index),
                  )
                  .map((item) => (
                    <tr key={`extra-${item.index}`}>
                      <td className="num">W_{item.index}</td>
                      <td className="num" style={{ color: "var(--text-2)" }}>{`m/44'/60'/0'/0/${item.index}`}</td>
                      <td className="num">
                        <a
                          href={`${BSCSCAN_ADDR_PREFIX}${item.address}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-action"
                        >
                          <span>{shortAddr(item.address, 8, 6)}</span>
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      </td>
                      <td className="num-col num">
                        {`${formatTokenRaw(item.nativeBalanceRaw, 18)} ${item.nativeSymbol}`}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="trace-box">
          <button
            type="button"
            className="trace-toggle"
            onClick={() => setPayloadOpen((o) => !o)}
            aria-expanded={payloadOpen}
          >
            <span>Last Signed intents.far JSON Payload</span>
            {payloadOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
          {payloadOpen && (
            <div style={{ padding: 10, borderTop: "1px solid var(--border)" }}>
              {prettyPayload ? (
                <pre className="code-pre">{prettyPayload}</pre>
              ) : (
                <span className="trace-step-detail">No intents.far payload signed in this session yet.</span>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
