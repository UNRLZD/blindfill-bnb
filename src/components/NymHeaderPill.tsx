import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCw, Shield, ShieldAlert, ShieldCheck, X } from "lucide-react";
import {
  connectNymMixnet,
  disconnectNymMixnet,
  useNymState,
} from "../lib/nymTransport.js";

function statusLabel(status: "off" | "connecting" | "ready" | "error", needsReload: boolean): string {
  if (status === "ready") return "Connected · 3-hop Sphinx";
  if (status === "connecting") return "Connecting 3-hop tunnel…";
  if (status === "error") return "Connection error (fail-closed)";
  if (needsReload) return "Stopped (reload to reconnect)";
  return "Off (standard HTTPS)";
}

export function NymHeaderPill() {
  const nym = useNymState();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const node = e.target as Node | null;
      if (node && rootRef.current && !rootRef.current.contains(node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const handleConnect = () => {
    if (nym.tradeLocked) return;
    if (nym.needsReload) {
      window.location.reload();
      return;
    }
    void connectNymMixnet().catch(() => {
      // Error state is rendered inline inside the popover (fail-closed stays ON).
    });
  };

  const handleDisconnect = () => {
    if (nym.tradeLocked) return;
    void disconnectNymMixnet().catch(() => {});
  };

  const pillText =
    nym.status === "ready"
      ? "Nym · 3 hops"
      : nym.status === "connecting"
        ? "Nym…"
        : nym.status === "error"
          ? "Nym · err"
          : "Nym";

  const pillTitle =
    nym.status === "ready"
      ? `Nym 3-hop Mixnet active${nym.exitIp ? ` (Exit ${nym.exitIp})` : ""}`
      : nym.status === "connecting"
        ? "Connecting Nym 3-hop Mixnet tunnel"
        : nym.status === "error"
          ? "Nym Mixnet error — clearnet fallback blocked"
          : "Enable Nym 3-hop Mixnet IP privacy";

  return (
    <div ref={rootRef} className="nym-pill-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`nym-pill num is-${nym.status}`}
        data-testid="nym-header-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="nym-status-popover"
        title={pillTitle}
        onClick={() => setOpen((v) => !v)}
      >
        {nym.status === "connecting" ? (
          <Loader2 size={13} strokeWidth={2} className="spin" aria-hidden="true" />
        ) : nym.status === "ready" ? (
          <ShieldCheck size={13} strokeWidth={2} aria-hidden="true" />
        ) : nym.status === "error" ? (
          <ShieldAlert size={13} strokeWidth={2} aria-hidden="true" />
        ) : (
          <Shield size={13} strokeWidth={1.9} aria-hidden="true" />
        )}
        <span className="nym-pill-label-full">{pillText}</span>
        <span className="nym-pill-label-short">Nym</span>
      </button>

      {open && (
        <section
          id="nym-status-popover"
          className="nym-popover glass-float"
          role="dialog"
          aria-label="Nym Mixnet network privacy"
          data-testid="nym-status-popover"
        >
          <header className="nym-pop-head">
            <div className="nym-pop-title">
              {nym.status === "ready" ? (
                <ShieldCheck size={15} strokeWidth={2} aria-hidden="true" />
              ) : nym.status === "error" ? (
                <ShieldAlert size={15} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Shield size={15} strokeWidth={1.9} aria-hidden="true" />
              )}
              <span>Nym Mixnet</span>
            </div>
            <button
              type="button"
              className="nym-pop-close"
              aria-label="Close Nym Mixnet panel"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus({ preventScroll: true });
              }}
            >
              <X size={13} strokeWidth={2.1} aria-hidden="true" />
            </button>
          </header>

          <dl className="nym-pop-rows">
            <div>
              <dt>Status</dt>
              <dd className="num" data-testid="nym-pop-status">
                {statusLabel(nym.status, nym.needsReload)}
              </dd>
            </div>
            <div>
              <dt>Exit Gateway IP</dt>
              <dd className="num" data-testid="nym-pop-exit-ip">
                {nym.exitIp ?? (nym.status === "ready" ? "Unreachable" : "--")}
              </dd>
            </div>
            <div>
              <dt>Handshake / Enclave</dt>
              <dd className="num">
                {nym.handshakeMs !== null
                  ? `${nym.handshakeMs.toLocaleString("en-US")} ms / ${
                      nym.attestationMs !== null ? `${nym.attestationMs.toLocaleString("en-US")} ms` : "--"
                    }`
                  : "--"}
              </dd>
            </div>
            <div>
              <dt>Fail-Closed Guard</dt>
              <dd className="num" data-testid="nym-pop-guard">
                {nym.status === "off"
                  ? "Standby"
                  : `${nym.routedRequests} routed · ${nym.blockedClearnetAttempts} blocked`}
              </dd>
            </div>
          </dl>

          {nym.lastError && (
            <p className="nym-pop-error" role="alert" data-testid="nym-pop-error">
              {nym.lastError}
            </p>
          )}

          <div className="nym-pop-actions">
            {nym.status === "ready" ? (
              <button
                type="button"
                className="nym-pop-btn is-secondary"
                data-testid="nym-disconnect-btn"
                disabled={nym.tradeLocked}
                onClick={handleDisconnect}
              >
                {nym.tradeLocked ? "Locked during trade…" : "Disconnect"}
              </button>
            ) : nym.status === "connecting" ? (
              <button type="button" className="nym-pop-btn" disabled>
                <Loader2 size={14} strokeWidth={2} className="spin" aria-hidden="true" />
                <span>Connecting 3-hop tunnel…</span>
              </button>
            ) : nym.status === "error" ? (
              <>
                <button
                  type="button"
                  className="nym-pop-btn"
                  data-testid="nym-connect-btn"
                  disabled={nym.tradeLocked}
                  onClick={handleConnect}
                >
                  Retry Connection
                </button>
                <button
                  type="button"
                  className="nym-pop-btn is-secondary"
                  data-testid="nym-disconnect-btn"
                  disabled={nym.tradeLocked}
                  onClick={handleDisconnect}
                >
                  Turn Off
                </button>
              </>
            ) : (
              <button
                type="button"
                className="nym-pop-btn"
                data-testid="nym-connect-btn"
                disabled={nym.tradeLocked}
                onClick={handleConnect}
              >
                {nym.needsReload ? (
                  <>
                    <RotateCw size={13} strokeWidth={2.1} aria-hidden="true" />
                    <span>Reload &amp; Reconnect</span>
                  </>
                ) : (
                  <span>Connect Nym Mixnet</span>
                )}
              </button>
            )}
          </div>

          <p className="nym-pop-scope">
            Auth, quotes, fills, private USDC, attestation &amp; wallet scans route over Nym with clearnet fallback blocked. Public market charts stay fast on edge.
          </p>
        </section>
      )}
    </div>
  );
}
