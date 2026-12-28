import { useEffect, useRef, useState } from "react";
import { ArrowRight, X } from "lucide-react";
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
