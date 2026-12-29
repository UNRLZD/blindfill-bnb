import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCw, X } from "lucide-react";
import { Pane } from "../look/Glass.js";
import {
  connectNymMixnet,
  disconnectNymMixnet,
  useNymState,
} from "../lib/nymTransport.js";

function statusLine(status: "off" | "connecting" | "ready" | "error", needsReload: boolean): string {
  if (status === "ready") return "Connected · 3-hop Sphinx";
  if (status === "connecting") return "Connecting 3-hop tunnel…";
  if (status === "error") return "Connection error · clearnet blocked";
  if (needsReload) return "Stopped · reload to reconnect";
  return "Off · direct HTTPS";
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
    if (nym.tradeLocked || nym.status === "connecting") return;
    if (nym.needsReload) {
      window.location.reload();
      return;
    }
    void connectNymMixnet().catch(() => {
      // Error state renders inline inside the popover (fail-closed stays active).
    });
  };

  const handleDisconnect = () => {
    if (nym.tradeLocked) return;
    void disconnectNymMixnet().catch(() => {});
  };

  const handleSwitchToggle = () => {
    if (nym.tradeLocked || nym.status === "connecting") return;
    if (nym.status === "ready") {
      handleDisconnect();
    } else {
      handleConnect();
    }
  };

  const isOn = nym.status === "ready";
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
          : "Turn on Nym 3-hop Mixnet IP privacy";

  return (
    <div ref={rootRef} className="nym-pill-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`nym-pill glass num is-${nym.status}${open ? " is-open" : ""}`}
        data-testid="nym-header-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="nym-status-popover"
        title={pillTitle}
        onClick={() => setOpen((v) => !v)}
      >
        <Pane />
        {nym.status === "connecting" ? (
          <Loader2 size={15} strokeWidth={2} className="nym-pill-spin spin" aria-hidden="true" />
        ) : (
          <img
            src="/logos/nym.svg"
            alt=""
            width={16}
            height={16}
            className={`nym-pill-logo is-${nym.status}`}
            aria-hidden="true"
          />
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
              <img src="/logos/nym.svg" alt="" width={22} height={22} className="nym-pop-logo" aria-hidden="true" />
              <div>
                <h2>Nym Mixnet</h2>
                <p data-testid="nym-pop-status">{statusLine(nym.status, nym.needsReload)}</p>
              </div>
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
              <X size={14} strokeWidth={2.1} aria-hidden="true" />
            </button>
          </header>

          <div className="nym-pop-body">
            {nym.needsReload ? (
              <button
                type="button"
                className="nym-pop-btn"
                data-testid="nym-connect-btn"
                disabled={nym.tradeLocked}
                onClick={handleConnect}
              >
                <RotateCw size={14} strokeWidth={2.2} aria-hidden="true" />
                <span>Reload &amp; reconnect</span>
              </button>
            ) : (
              <button
                type="button"
                role="switch"
                aria-checked={isOn}
                className="nym-pop-switchrow"
                data-testid={isOn ? "nym-disconnect-btn" : "nym-connect-btn"}
                disabled={nym.tradeLocked || nym.status === "connecting"}
                onClick={handleSwitchToggle}
              >
                <span>
                  <b>Route through Nym</b>
                  <small>
                    {nym.tradeLocked
                      ? "Locked until trade finishes"
                      : nym.status === "connecting"
                        ? "Establishing 3-hop Sphinx tunnel…"
                        : isOn
                          ? "IP hidden from solver & RPCs"
                          : "3-hop Sphinx IP privacy"}
                  </small>
                </span>
                {nym.status === "connecting" ? (
                  <Loader2 size={16} strokeWidth={2.1} className="nym-pill-spin spin" aria-hidden="true" />
                ) : (
                  <i className="mvp-switch" aria-hidden="true" />
                )}
              </button>
            )}

            <div className="nym-pop-well">
              <dl className="nym-pop-rows">
                <div>
                  <dt>Exit IP</dt>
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
                  <dt>Clearnet fallback</dt>
                  <dd className="num" data-testid="nym-pop-guard">
                    {nym.status === "off"
                      ? "Standby"
                      : `Blocked · ${nym.routedRequests} routed`}
                  </dd>
                </div>
              </dl>
            </div>

            {nym.lastError && (
              <>
                <p className="nym-pop-error" role="alert" data-testid="nym-pop-error">
                  {nym.lastError}
                </p>
                <div className="nym-pop-actions">
                  <button
                    type="button"
                    className="nym-pop-btn"
                    disabled={nym.tradeLocked}
                    onClick={handleConnect}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    className="nym-pop-btn is-secondary"
                    data-testid="nym-disconnect-btn"
                    disabled={nym.tradeLocked}
                    onClick={handleDisconnect}
                  >
                    Turn off
                  </button>
                </div>
              </>
            )}

            <p className="nym-pop-scope">
              Hides your IP on auth, quotes, fills, private cash, and wallet scans. Adds ~8–15s per fill; market charts stay fast on edge.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
