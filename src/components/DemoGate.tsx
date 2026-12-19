import { useEffect, useRef, useState } from "react";
import { ArrowRight, KeyRound, Lock } from "lucide-react";
import { motion } from "motion/react";
import {
  fetchSettlementHealth,
  loginBetaInvite,
  loginInvite,
  type DemoAuthSession,
  type SettlementHealth,
} from "../api.js";
import { formatUserError } from "../lib/formatError.js";
import { loadSavedBetaRootHex, saveBetaRootHex } from "../lib/storage.js";
import { FooterLinks } from "./FooterLinks.js";
import { SettlementNotice } from "./SettlementNotice.js";
import { HalftoneDotField } from "./UnrlzdDotArt.js";
import "../styles/poc.css";

interface EcosystemMark {
  readonly label: string;
  readonly src?: string;
  readonly square?: boolean;
}

const ECOSYSTEM_MARKS: readonly EcosystemMark[] = [
  { label: "BNB Chain", src: "/chains/bnb.svg" },
  { label: "Four.meme" },
  { label: "PancakeSwap" },
  { label: "NEAR Intents", src: "/logos/near-intents.jpg", square: true },
];

type GateMode = "demo" | "beta";

export function DemoGate(props: { onAuthenticated: (s: DemoAuthSession) => void }) {
  const [mode, setMode] = useState<GateMode>("demo");
  const [code, setCode] = useState("");
  const [betaRootHex, setBetaRootHex] = useState<string>(() => loadSavedBetaRootHex() ?? "");
  const [showRootInput, setShowRootInput] = useState(false);
  const [rememberBetaRoot, setRememberBetaRoot] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settlementHealth, setSettlementHealth] = useState<SettlementHealth | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    let ctrl: AbortController | null = null;
    const poll = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      void fetchSettlementHealth(ctrl.signal).then((health) => {
        if (!active) return;
        // Strictly fail-open: if /healthz fails (null), render no false banner
        setSettlementHealth(health);
      });
    };
    poll();
    const timer = setInterval(poll, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
      ctrl?.abort();
    };
  }, []);

  function triggerPulse() {
    setPulseKey((k) => k + 1);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    triggerPulse();
    if (!code.trim()) {
      inputRef.current?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (mode === "beta") {
        const session = await loginBetaInvite(code.trim(), betaRootHex.trim() || undefined);
        if (rememberBetaRoot && session.disposableRootHex) {
          saveBetaRootHex(session.disposableRootHex);
        }
        props.onAuthenticated(session);
      } else {
        const session = await loginInvite(code.trim());
        props.onAuthenticated(session);
      }
    } catch (err) {
      setError(formatUserError(err).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="eg-shell">
      <HalftoneDotField
        variant="gate"
        interactive
        pulseKey={pulseKey}
        className="eg-halftone-field"
      />

      <motion.div
        className="eg-frame"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
      >
        <div className="eg-wordmark-wrap">
          <img
            src="/brand/wordmark-dots.svg"
            alt="UNRLZD"
            className="eg-wordmark"
          />
        </div>

        <h1 className="eg-headline">BlindFill BNB — Private Four.meme &amp; BSC Trading</h1>
        <p className="eg-subhead">
          Powered by BlindFill Intel TDX Enclave &amp; NEAR Confidential Intents
        </p>

        <SettlementNotice health={settlementHealth} variant="gate" />

        <div className="eg-mode-toggle" role="tablist" aria-label="Access mode" data-testid="gate-mode-toggle">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "demo"}
            className={`eg-mode-btn ${mode === "demo" ? "active" : ""}`}
            onClick={() => {
              setMode("demo");
              setError(null);
            }}
          >
            Judge Demo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "beta"}
            className={`eg-mode-btn ${mode === "beta" ? "active" : ""}`}
            onClick={() => {
              setMode("beta");
              setError(null);
            }}
          >
            Private Beta
          </button>
        </div>

        <form onSubmit={handleSubmit} className="eg-cmd-form">
          <div className="eg-cmd-bar">
            <Lock className="eg-cmd-ico" size={15} strokeWidth={1.8} aria-hidden="true" />

            <input
              ref={inputRef}
              className="eg-cmd-input num"
              type="password"
              placeholder={mode === "beta" ? "Enter beta invite code" : "Enter invite code"}
              value={code}
              onFocus={triggerPulse}
              onChange={(e) => {
                const next = e.target.value;
                if (code.length === 0 && next.length > 0) triggerPulse();
                setCode(next);
              }}
              autoFocus
              autoComplete="off"
              aria-label={mode === "beta" ? "Beta invite code" : "Invite code"}
            />

            <button
              className="eg-cmd-btn"
              type="submit"
              disabled={loading}
            >
              <span>{loading ? "Entering..." : "Enter"}</span>
              {!loading && <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />}
            </button>
          </div>

          {mode === "beta" ? (
            <div className="eg-beta-opts">
              <div className="eg-beta-row">
                <button
                  type="button"
                  className="eg-beta-seed-toggle"
                  onClick={() => setShowRootInput((v) => !v)}
                >
                  <KeyRound size={12} strokeWidth={2} aria-hidden="true" />
                  <span>{showRootInput ? "Hide local root seed" : "Import existing root seed (optional)"}</span>
                </button>
                <label className="eg-beta-remember">
                  <input
                    type="checkbox"
                    checked={rememberBetaRoot}
                    onChange={(e) => setRememberBetaRoot(e.target.checked)}
                  />
                  <span>Remember in this browser</span>
                </label>
              </div>
              {showRootInput && (
                <input
                  className="eg-beta-seed-input num"
                  type="password"
                  placeholder="Optional 64-hex local root seed (stays strictly in browser)"
                  value={betaRootHex}
                  onChange={(e) => setBetaRootHex(e.target.value)}
                  autoComplete="off"
                  aria-label="Optional local root seed"
                />
              )}
              <p className="eg-cmd-note">
                Self-funded private beta via Ed25519 challenge-verify. Root key never leaves your browser.
              </p>
            </div>
          ) : (
            <p className="eg-cmd-note">
              Pre-funded BNB Chain demo accounts for judges &amp; whitelisted testers. No wallet connect required.
            </p>
          )}
        </form>

        {error && <div className="eg-error">{error}</div>}

        <footer className="eg-footer">
          <div className="eg-integrations-block">
            <span className="eg-integrations-label">BNB Chain execution stack:</span>
            <div className="eg-chains" aria-label="BNB Chain execution stack">
              {ECOSYSTEM_MARKS.map((c) => (
                <span key={c.label} className="eg-chain-chip">
                  {c.src && (
                    <img
                      src={c.src}
                      alt=""
                      width={15}
                      height={15}
                      className={c.square ? "ep-logo-sq" : undefined}
                    />
                  )}
                  <span>{c.label}</span>
                </span>
              ))}
            </div>
          </div>

          <FooterLinks className="eg-footer-links" testId="gate-footer-links" />
        </footer>
      </motion.div>
    </div>
  );
}
