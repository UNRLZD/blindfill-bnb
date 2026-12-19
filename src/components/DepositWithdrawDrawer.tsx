import { Check, Copy, Download, Loader2, RefreshCw, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  createBetaDepositQuote,
  createBetaWithdrawQuote,
  executeBetaWithdraw,
  fetchRailStatus,
} from "../lib/api";
import { BETA_DEPOSIT_ASSETS, BETA_WITHDRAW_ASSETS } from "../lib/constants";
import { formatUsd, formatUserError, isValidEvmAddress, shortAddr } from "../lib/format";
import { buildRecoveryKitJson } from "../lib/storage";
import type { AuthSession, BetaRailQuote, BetaWithdrawResult } from "../lib/types";

type DrawerTab = "deposit" | "withdraw";

function decimalToRaw(amountStr: string, decimals: number): string | null {
  const trimmed = amountStr.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  if (fracPart.length > decimals) return null;
  const padded = fracPart.padEnd(decimals, "0");
  const combined = `${wholePart}${padded}`.replace(/^0+/, "") || "0";
  return combined === "0" ? null : combined;
}

export function DepositWithdrawDrawer(props: {
  readonly open: boolean;
  readonly session: AuthSession | null;
  readonly farUsdc: number | null;
  readonly onClose: () => void;
  readonly onRefreshBalance: () => void;
}) {
  const [tab, setTab] = useState<DrawerTab>("deposit");
  const [depAssetIdx, setDepAssetIdx] = useState(0);
  const [depAmount, setDepAmount] = useState("");
  const [depRefundAddr, setDepRefundAddr] = useState("");
  const [depQuote, setDepQuote] = useState<BetaRailQuote | null>(null);
  const [depStatus, setDepStatus] = useState<string | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [wdAssetIdx, setWdAssetIdx] = useState(0);
  const [wdAmount, setWdAmount] = useState("");
  const [wdDestAddr, setWdDestAddr] = useState("");
  const [wdQuote, setWdQuote] = useState<BetaRailQuote | null>(null);
  const [wdResult, setWdResult] = useState<BetaWithdrawResult | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Poll deposit status while drawer is open and deposit quote exists
  useEffect(() => {
    if (!props.open || !props.session || !depQuote?.depositAddress) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetchRailStatus(props.session!, depQuote.depositAddress);
        if (!active) return;
        setDepStatus(res.status);
        if (res.status === "SUCCESS") {
          props.onRefreshBalance();
        }
      } catch {
        // Keep last status
      }
    };
    void poll();
    const id = setInterval(() => void poll(), 8_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [props.open, props.session, depQuote?.depositAddress, props.onRefreshBalance]);

  if (!props.open || !props.session || props.session.mode !== "beta_invite") return null;

  const depAsset = BETA_DEPOSIT_ASSETS[depAssetIdx] ?? BETA_DEPOSIT_ASSETS[0];
  const wdAsset = BETA_WITHDRAW_ASSETS[wdAssetIdx] ?? BETA_WITHDRAW_ASSETS[0];

  async function handleDepositQuote(e: FormEvent) {
    e.preventDefault();
    if (!depAsset || !props.session) return;
    const raw = decimalToRaw(depAmount, depAsset.decimals);
    if (!raw) {
      setError(`Enter a valid ${depAsset.symbol} amount.`);
      return;
    }
    if (!isValidEvmAddress(depRefundAddr.trim())) {
      setError("Enter a valid 0x BSC refund address.");
      return;
    }
    setBusy(true);
    setError(null);
    setDepStatus(null);
    try {
      const q = await createBetaDepositQuote(props.session, {
        asset: depAsset,
        amountRaw: raw,
        refundTo: depRefundAddr.trim(),
      });
      setDepQuote(q);
    } catch (err) {
      setError(formatUserError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewWithdraw(e: FormEvent) {
    e.preventDefault();
    if (!wdAsset || !props.session) return;
    const rawUsdc = decimalToRaw(wdAmount, 6);
    if (!rawUsdc) {
      setError("Enter a valid USDC amount.");
      return;
    }
    if (!isValidEvmAddress(wdDestAddr.trim())) {
      setError("Enter a valid 0x destination BSC address.");
      return;
    }
    setBusy(true);
    setError(null);
    setWdResult(null);
    try {
      const q = await createBetaWithdrawQuote(props.session, {
        asset: wdAsset,
        amountUsd: Number(wdAmount),
        recipientAddress: wdDestAddr.trim(),
      });
      setWdQuote(q);
    } catch (err) {
      setError(formatUserError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmWithdraw() {
    if (!wdAsset || !props.session) return;
    const rawUsdc = decimalToRaw(wdAmount, 6);
    if (!rawUsdc || !isValidEvmAddress(wdDestAddr.trim())) return;
    setBusy(true);
    setError(null);
    try {
      const res = await executeBetaWithdraw(props.session, {
        asset: wdAsset,
        amountUsd: Number(wdAmount),
        recipientAddress: wdDestAddr.trim(),
        quote: wdQuote ?? undefined,
      });
      setWdResult(res);
      setWdQuote(null);
      props.onRefreshBalance();
    } catch (err) {
      setError(formatUserError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy(val: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedAddr(true);
      setTimeout(() => setCopiedAddr(false), 1400);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rail-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="drawer-panel">
        <div className="modal-head">
          <div>
            <h2 id="rail-drawer-title" className="modal-title">Private Cash Rail</h2>
            <p className="modal-desc num">
              intents.far balance: {props.farUsdc !== null ? formatUsd(props.farUsdc, 2) : "—"} · $0 BlindFill fee
            </p>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn-icon" onClick={props.onRefreshBalance} aria-label="Refresh balance">
              <RefreshCw size={14} aria-hidden="true" />
            </button>
            <button type="button" className="btn-icon" onClick={props.onClose} aria-label="Close drawer">
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="view-switch" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "deposit"}
            className={`view-switch-btn${tab === "deposit" ? " active" : ""}`}
            onClick={() => {
              setTab("deposit");
              setError(null);
            }}
          >
            Deposit
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "withdraw"}
            className={`view-switch-btn${tab === "withdraw" ? " active" : ""}`}
            onClick={() => {
              setTab("withdraw");
              setError(null);
            }}
          >
            Withdraw
          </button>
        </div>

        {tab === "deposit" ? (
          <form onSubmit={(e) => void handleDepositQuote(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="ticket-kv" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <span className="kv-k" style={{ fontSize: 11.5 }}>
                Back up your root key before depositing real funds.
              </span>
              <button
                type="button"
                className="inline-action"
                data-testid="drawer-export-recovery-btn"
                onClick={() => {
                  if (!props.session) return;
                  const blob = new Blob([buildRecoveryKitJson(props.session)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `unrlzd-blindfill-bnb-recovery-${props.session.farAccountId.slice(0, 8)}.json`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                <Download size={12} aria-hidden="true" />
                Save Backup
              </button>
            </div>
            <div className="form-field">
              <label htmlFor="dep-asset-select" className="form-label">Origin asset</label>
              <select
                id="dep-asset-select"
                className="input-ui"
                value={depAssetIdx}
                onChange={(e) => {
                  setDepAssetIdx(Number(e.target.value));
                  setDepQuote(null);
                }}
              >
                {BETA_DEPOSIT_ASSETS.map((a, idx) => (
                  <option key={a.id} value={idx}>
                    {a.label} ({a.symbol})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="dep-amount" className="form-label">Amount ({depAsset?.symbol ?? "Asset"})</label>
              <input
                id="dep-amount"
                type="text"
                inputMode="decimal"
                className="input-mono"
                value={depAmount}
                onChange={(e) => {
                  setDepAmount(e.target.value);
                  setDepQuote(null);
                }}
                placeholder="0.05"
              />
            </div>

            <div className="form-field">
              <label htmlFor="dep-refund" className="form-label">Refund address (BSC)</label>
              <input
                id="dep-refund"
                type="text"
                className="input-mono"
                value={depRefundAddr}
                onChange={(e) => setDepRefundAddr(e.target.value)}
                placeholder="0x..."
                spellCheck={false}
              />
            </div>

            {error && <div className="form-error">{error}</div>}

            <button type="submit" className="btn-paper lg" disabled={busy}>
              {busy ? (
                <>
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                  <span>Quoting...</span>
                </>
              ) : (
                <span>Get Deposit Address</span>
              )}
            </button>

            {depQuote && (
              <div className="ticket-kv">
                <div className="kv-line">
                  <span className="kv-k">Send exactly</span>
                  <span className="kv-v num">{depQuote.amountInFormatted} {depAsset?.symbol}</span>
                </div>
                <div className="kv-line">
                  <span className="kv-k">Est. private USDC</span>
                  <span className="kv-v num">{depQuote.amountOutFormatted}</span>
                </div>
                <div className="kv-line">
                  <span className="kv-k">Status</span>
                  <span className="kv-v num">{depStatus ?? "Awaiting deposit"}</span>
                </div>
                <div className="addr-copy-box">
                  <span>{depQuote.depositAddress}</span>
                  <button
                    type="button"
                    className="inline-action"
                    onClick={() => void handleCopy(depQuote.depositAddress)}
                    aria-label="Copy deposit address"
                  >
                    {copiedAddr ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  </button>
                </div>
                <span style={{ fontSize: 11, color: "var(--text-3)" }}>
                  1Click settles directly into your self-custodial intents.far account ({shortAddr(props.session.farAccountId, 6, 4)}). BlindFill fee: $0.
                </span>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={(e) => void handlePreviewWithdraw(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="form-field">
              <label htmlFor="wd-asset-select" className="form-label">Destination asset</label>
              <select
                id="wd-asset-select"
                className="input-ui"
                value={wdAssetIdx}
                onChange={(e) => {
                  setWdAssetIdx(Number(e.target.value));
                  setWdQuote(null);
                }}
              >
                {BETA_WITHDRAW_ASSETS.map((a, idx) => (
                  <option key={a.id} value={idx}>
                    {a.label} ({a.symbol})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="wd-amount" className="form-label">Amount (USDC)</label>
              <input
                id="wd-amount"
                type="text"
                inputMode="decimal"
                className="input-mono"
                value={wdAmount}
                onChange={(e) => {
                  setWdAmount(e.target.value);
                  setWdQuote(null);
                }}
                placeholder="10.00"
              />
            </div>

            <div className="form-field">
              <label htmlFor="wd-dest" className="form-label">Destination BSC address</label>
              <input
                id="wd-dest"
                type="text"
                className="input-mono"
                value={wdDestAddr}
                onChange={(e) => {
                  setWdDestAddr(e.target.value);
                  setWdQuote(null);
                }}
                placeholder="0x..."
                spellCheck={false}
              />
            </div>

            {error && <div className="form-error">{error}</div>}

            {!wdQuote ? (
              <button type="submit" className="btn-paper lg" disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 size={14} className="spin" aria-hidden="true" />
                    <span>Quoting...</span>
                  </>
                ) : (
                  <span>Preview Withdraw Quote</span>
                )}
              </button>
            ) : (
              <div className="ticket-kv">
                <div className="kv-line">
                  <span className="kv-k">Spend</span>
                  <span className="kv-v num">{wdQuote.amountInFormatted} USDC</span>
                </div>
                <div className="kv-line">
                  <span className="kv-k">Est. received</span>
                  <span className="kv-v num">{wdQuote.amountOutFormatted} {wdAsset?.symbol}</span>
                </div>
                <div className="kv-line">
                  <span className="kv-k">ETA</span>
                  <span className="kv-v num">~{wdQuote.timeEstimateSec}s</span>
                </div>
                <button
                  type="button"
                  className="btn-paper lg"
                  disabled={busy}
                  onClick={() => void handleConfirmWithdraw()}
                >
                  {busy ? (
                    <>
                      <Loader2 size={14} className="spin" aria-hidden="true" />
                      <span>Submitting...</span>
                    </>
                  ) : (
                    <span>Sign &amp; Withdraw ($0 Fee)</span>
                  )}
                </button>
              </div>
            )}

            {wdResult && (
              <div className="ticket-kv">
                <div className="kv-line">
                  <span className="kv-k">Status</span>
                  <span className="kv-v num">{wdResult.status}</span>
                </div>
                <div className="kv-line">
                  <span className="kv-k">Expected out</span>
                  <span className="kv-v num">{wdResult.expectedOutFormatted} {wdAsset?.symbol}</span>
                </div>
                {wdResult.intentHash && (
                  <div className="kv-line">
                    <span className="kv-k">Intent hash</span>
                    <span className="kv-v num">{shortAddr(wdResult.intentHash, 8, 6)}</span>
                  </div>
                )}
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
