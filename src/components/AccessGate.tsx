import { Download, Info, KeyRound, Loader2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { generateLocalRootHex, loginBetaInvite, loginDemoInvite } from "../lib/api";
import { formatUserError } from "../lib/format";
import { loadSavedBetaRootHex, saveBetaRootHex } from "../lib/storage";
import type { AuthMode, AuthSession, SettlementHealth } from "../lib/types";

export function AccessGate(props: {
  readonly open: boolean;
  readonly settlementHealth: SettlementHealth | null;
  readonly onClose: () => void;
  readonly onAuthenticated: (session: AuthSession) => void;
}) {
  const [mode, setMode] = useState<AuthMode>("demo_code");
  const [code, setCode] = useState("");
  const [rootHex, setRootHex] = useState(() => loadSavedBetaRootHex() ?? generateLocalRootHex());
  const [rememberRoot, setRememberRoot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!props.open) return null;

  function handleDownloadSeedBackup() {
    if (typeof document === "undefined") return;
    const trimmed = rootHex.trim();
    const payload = JSON.stringify(
      {
        format: "blindfill-bnb-root-backup-v1",
        createdAt: new Date().toISOString(),
        rootHex: trimmed,
        warning: "Anyone with this rootHex controls your intents.far account and derived BSC W_i wallets.",
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "blindfill-bnb-root-backup.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setError(mode === "demo_code" ? "Enter your judge demo code." : "Enter your beta invite code.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "demo_code") {
        const session = await loginDemoInvite(trimmedCode);
        props.onAuthenticated(session);
        setCode("");
      } else {
        const normalizedRoot = rootHex.trim().replace(/^0x/i, "").toLowerCase();
        if (!/^(?:[0-9a-f]{64}|[0-9a-f]{128})$/.test(normalizedRoot)) {
          setError("Root seed must be a 64- or 128-character hex string.");
          setBusy(false);
          return;
        }
        const session = await loginBetaInvite(trimmedCode, normalizedRoot);
        if (rememberRoot) saveBetaRootHex(normalizedRoot);
        props.onAuthenticated(session);
        setCode("");
      }
    } catch (err) {
      setError(formatUserError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="access-gate-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2 id="access-gate-title" className="modal-title">Sign In to BlindFill BNB</h2>
            <p className="modal-desc">
              Keys stay strictly in your browser. Browse charts and TDX proof read-only anytime.
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={props.onClose} aria-label="Close sign-in modal">
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {props.settlementHealth?.status === "unavailable" && (
          <div className="ticket-note" style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
            <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <span>
              {props.settlementHealth.reason ?? "Layer-1 settlement is temporarily unavailable. Read-only mode remains online."}
            </span>
          </div>
        )}

        <div className="view-switch" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "demo_code"}
            className={`view-switch-btn${mode === "demo_code" ? " active" : ""}`}
            onClick={() => {
              setMode("demo_code");
              setError(null);
            }}
          >
            Judge Demo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "beta_invite"}
            className={`view-switch-btn${mode === "beta_invite" ? " active" : ""}`}
            onClick={() => {
              setMode("beta_invite");
              setError(null);
            }}
          >
            Private Beta
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="form-field">
            <label htmlFor="invite-code-input" className="form-label">
              {mode === "demo_code" ? "Judge demo code" : "Beta invite code"}
            </label>
            <input
              id="invite-code-input"
              type="text"
              className="input-mono"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={mode === "demo_code" ? "Enter demo_code" : "Enter beta_invite"}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {mode === "demo_code" ? (
            <div className="ticket-note">
              Includes a <strong>$10</strong> private faucet balance and <strong>$2</strong> max swap cap. Zero wallet funding needed.
            </div>
          ) : (
            <>
              <div className="form-field">
                <div className="kv-line">
                  <label htmlFor="beta-root-input" className="form-label">
                    Local root seed (32-byte hex)
                  </label>
                  <button
                    type="button"
                    className="inline-action"
                    onClick={() => setRootHex(generateLocalRootHex())}
                  >
                    <KeyRound size={11} aria-hidden="true" />
                    <span>Generate new</span>
                  </button>
                </div>
                <textarea
                  id="beta-root-input"
                  className="textarea-mono"
                  value={rootHex}
                  onChange={(e) => setRootHex(e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="64 hex characters (never sent to server)"
                />
                <div className="kv-line" style={{ fontSize: 11, color: "var(--text-3)" }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={rememberRoot}
                      onChange={(e) => setRememberRoot(e.target.checked)}
                    />
                    <span>Remember in this browser</span>
                  </label>
                  <button type="button" className="inline-action" onClick={handleDownloadSeedBackup}>
                    <Download size={11} aria-hidden="true" />
                    <span>Backup JSON</span>
                  </button>
                </div>
              </div>
              <div className="ticket-note">
                Authenticates via Ed25519 challenge-response. Your root seed never leaves this device.
              </div>
            </>
          )}

          {error && <div className="form-error">{error}</div>}

          <button type="submit" className="btn-paper lg" disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={14} className="spin" aria-hidden="true" />
                <span>Signing in...</span>
              </>
            ) : mode === "demo_code" ? (
              <span>Enter Judge Demo</span>
            ) : (
              <span>Enter Private Beta</span>
            )}
          </button>
        </form>

        <button type="button" className="btn-ghost" onClick={props.onClose} style={{ width: "100%" }}>
          Continue Read-Only
        </button>
      </div>
    </div>
  );
}
