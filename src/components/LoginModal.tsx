import { useEffect, useRef, useState } from "react";
import { ArrowRight, Lock, X } from "lucide-react";
import { loginInvite, type DemoAuthSession } from "../api.js";
import { formatUserError } from "../lib/formatError.js";
import "../styles/poc.css";

export function LoginModal(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAuthenticated: (s: DemoAuthSession) => void;
}) {
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (!props.open) return;
    setError(null);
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
      const session = await loginInvite(code.trim());
      setCode("");
      props.onAuthenticated(session);
      props.onClose();
    } catch (err) {
      setError(formatUserError(err).message);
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
        <div className="login-modal-head">
          <div className="login-modal-brand">
            <img
              src="/brand/wordmark-dots-header-1.25x.svg"
              alt="UNRLZD"
              className="login-modal-wordmark"
            />
            <span className="login-modal-pill">BNB Chain</span>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={props.onClose}
            aria-label="Close login modal"
            data-testid="login-modal-close"
          >
            <X size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <h2 id="login-modal-title" className="login-modal-title">
          Sign in to trade privately
        </h2>
        <p className="login-modal-sub">
          Enter a pre-funded BNB Chain demo code (no wallet connect needed). HackQuest judges: use a code from our submission notes, or DM{" "}
          <a
            href="https://t.me/cudam321"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#f4f4f2", textDecoration: "underline", textUnderlineOffset: "2px" }}
          >
            @cudam321
          </a>{" "}
          for an instant code.
        </p>

        <form onSubmit={handleSubmit} className="login-modal-form">
          <div className="eg-cmd-bar">
            <Lock className="eg-cmd-ico" size={15} strokeWidth={1.8} aria-hidden="true" />
            <input
              ref={inputRef}
              className="eg-cmd-input num"
              type="password"
              placeholder="Enter invite code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              aria-label="Invite code"
              data-testid="login-code-input"
            />
            <button
              className="eg-cmd-btn"
              type="submit"
              disabled={loading}
              data-testid="login-submit-btn"
            >
              <span>{loading ? "Entering..." : "Enter"}</span>
              {!loading && <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />}
            </button>
          </div>
        </form>

        {error && (
          <div className="eg-error" role="alert" data-testid="login-modal-error">
            {error}
          </div>
        )}

        <div className="login-modal-foot">
          <span className="login-modal-stack">
            <img src="/chains/bnb.svg" alt="BNB" width={14} height={14} />
            <span>BNB</span>
          </span>
          <span className="login-modal-stack">
            <img src="/logos/fourmeme.png" alt="Four.meme" width={14} height={14} className="venue-pill-ico" />
            <span>Four.meme</span>
          </span>
          <span className="login-modal-stack">
            <img src="/logos/pancakeswap.png" alt="PancakeSwap" width={14} height={14} className="venue-pill-ico" />
            <span>PancakeSwap</span>
          </span>
          <span className="login-modal-stack">
            <img src="/logos/flap.png" alt="Flap" width={14} height={14} className="venue-pill-ico" />
            <span>Flap</span>
          </span>
          <span className="login-modal-stack">
            <img src="/logos/near-intents.jpg" alt="NEAR Intents" width={14} height={14} className="venue-pill-ico" />
            <span>NEAR Intents</span>
          </span>
        </div>
      </div>
    </div>
  );
}
