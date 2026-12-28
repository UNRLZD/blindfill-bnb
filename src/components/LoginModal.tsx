import { useEffect, useRef, useState } from "react";
import { ArrowRight, KeyRound, Upload, X } from "lucide-react";
import { loginInvite, type DemoAuthSession } from "../api.js";
import { formatUserError } from "../lib/formatError.js";
import "../styles/poc.css";
import { Logo } from "../look/Logo.js";

export function LoginModal(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAuthenticated: (s: DemoAuthSession) => void;
}) {
  const [code, setCode] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const keyInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (!props.open) return;
    setError(null);
    setRecoveryKey("");
    setShowImport(false);
    const frameId = requestAnimationFrame(() => inputRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [props.open]);

  if (!props.open) return null;

  async function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const content = await file.text();
      setRecoveryKey(content.trim());
      setError(null);
    } catch {
      setError("Could not read that recovery file.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    if (!code.trim()) {
      inputRef.current?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const session = await loginInvite(code.trim(), showImport ? recoveryKey : undefined);
      setCode("");
      setRecoveryKey("");
      setShowImport(false);
      props.onAuthenticated(session);
      props.onClose();
    } catch (err) {
      const msg = formatUserError(err).message;
      setError(msg);
      if (/already linked to a different browser/i.test(msg)) {
        setShowImport(true);
        requestAnimationFrame(() => keyInputRef.current?.focus());
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="login-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
      data-testid="login-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="login-modal-card">
        <button
          type="button"
          className="proof-close"
          onClick={props.onClose}
          aria-label="Close login modal"
          data-testid="login-modal-close"
        >
          <X size={15} strokeWidth={2} aria-hidden="true" />
        </button>
        <Logo className="login-modal-wordmark" />
        <h2 id="login-modal-title" className="login-modal-title">
          Sign in to trade privately
        </h2>
        <p className="login-modal-sub">A demo code comes with $10 to trade. No wallet needed.</p>

        <form onSubmit={handleSubmit} className="login-modal-form">
          <div className="eg-cmd-bar" data-wrong={error ? "true" : undefined}>
            <input
              ref={inputRef}
              className="eg-cmd-input num"
              type="text"
              name="invite-code"
              placeholder="Enter invite code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError(null);
              }}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-form-type="other"
              aria-label="Invite code"
              data-testid="login-code-input"
            />
            <button
              className="eg-cmd-btn"
              type="submit"
              disabled={loading}
              data-ready={code.trim() ? "true" : undefined}
              data-testid="login-submit-btn"
            >
              <span>{loading ? "Entering" : "Enter"}</span>
              {!loading && <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />}
            </button>
          </div>
          {showImport && (
            <div className="eg-cmd-bar eg-key-bar">
              <KeyRound className="eg-cmd-ico" size={15} strokeWidth={1.8} aria-hidden="true" />
              <input
                ref={keyInputRef}
                className="eg-cmd-input"
                type="text"
                name="session-recovery-key"
                placeholder="Paste session key or recovery JSON"
                value={recoveryKey}
                onChange={(e) => {
                  setRecoveryKey(e.target.value);
                  setError(null);
                }}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-form-type="other"
                aria-label="Session key or recovery kit JSON"
                data-testid="login-recovery-key-input"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFilePick}
                hidden
              />
              <button
                type="button"
                className="eg-key-file"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Load Sovereign Recovery Kit JSON file"
              >
                <Upload size={13} strokeWidth={2} aria-hidden="true" />
                <span>.json</span>
              </button>
            </div>
          )}
          {error ? (
            <p className="eg-cmd-note eg-error" role="alert" data-testid="login-modal-error">
              {error}
            </p>
          ) : (
            <p className="eg-cmd-note">
              <span>
                HackQuest judges: your code is in our submission notes, or ask{" "}
                <a href="https://t.me/cudam321" target="_blank" rel="noopener noreferrer">
                  @cudam321
                </a>
                .
              </span>
            </p>
          )}
          <button
            type="button"
            className="eg-key-toggle"
            data-testid="login-import-key-toggle"
            onClick={() => {
              setShowImport((v) => {
                const next = !v;
                if (!next) setRecoveryKey("");
                else requestAnimationFrame(() => keyInputRef.current?.focus());
                return next;
              });
              setError(null);
            }}
          >
            {showImport ? "Hide session key import" : "Moving an invite from another browser? Import session key"}
          </button>
        </form>

        <div className="login-modal-foot">
          {[
            ["/chains/bnb.svg", "BNB"],
            ["/logos/fourmeme.png", "Four.meme"],
            ["/logos/pancakeswap.png", "PancakeSwap"],
            ["/logos/flap.png", "Flap"],
            ["/logos/near-intents.jpg", "NEAR Intents"],
          ].map(([src, name]) => (
            <span key={name} className="login-modal-stack">
              <img src={src} alt="" width={16} height={16} className="venue-pill-ico" />
              <span>{name}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
