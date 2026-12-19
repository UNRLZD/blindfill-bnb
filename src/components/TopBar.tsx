import { ArrowLeftRight, LogOut, ShieldAlert, ShieldCheck } from "lucide-react";
import { formatPct, formatUsd } from "../lib/format";
import type { AuthSession, EvaluatedAttestation, TickerQuote } from "../lib/types";

export type AppView = "trade" | "privacy";

export function TopBar(props: {
  readonly view: AppView;
  readonly onChangeView: (view: AppView) => void;
  readonly bnbTicker: TickerQuote | null;
  readonly session: AuthSession | null;
  readonly farUsdc: number | null;
  readonly evaluatedAttestation: EvaluatedAttestation | null;
  readonly onOpenAuth: () => void;
  readonly onDisconnect: () => void;
  readonly onOpenRailDrawer: () => void;
}) {
  const bnbDelta = props.bnbTicker?.change24hPct ?? null;
  const deltaClass =
    bnbDelta === null || !Number.isFinite(bnbDelta) || bnbDelta === 0
      ? "delta-flat"
      : bnbDelta > 0
        ? "delta-pos"
        : "delta-neg";

  const isTdx = Boolean(props.evaluatedAttestation?.isLiveTdx && props.evaluatedAttestation?.verified);
  const tdxLabel = !props.evaluatedAttestation
    ? "TDX"
    : isTdx
      ? "TDX Verified"
      : props.evaluatedAttestation.isLiveTdx
        ? "TDX Check"
        : "Non-TEE";

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="brand-btn"
          onClick={() => props.onChangeView("trade")}
          aria-label="UNRLZD BlindFill BNB home"
        >
          <img
            src="/brand/mark-dots-header-1.25x.svg"
            alt=""
            className="brand-mark"
            width={22}
            height={18}
          />
          <img
            src="/brand/wordmark-white.svg"
            alt="UNRLZD"
            className="brand-wordmark"
            width={68}
            height={13}
          />
          <span className="brand-sep" aria-hidden="true" />
          <span className="brand-product">
            <img src="/chains/bnb.svg" alt="" className="chain-logo-sm" width={15} height={15} />
            <span>BlindFill BNB</span>
          </span>
        </button>

        <div className="bnb-ticker num" aria-label="BNB spot price">
          <img src="/chains/bnb.svg" alt="" className="chain-logo-xs" width={13} height={13} />
          <span className="bnb-ticker-label">BNB</span>
          <span className="bnb-ticker-price">
            {props.bnbTicker ? formatUsd(props.bnbTicker.priceUsd, 2) : "—"}
          </span>
          {bnbDelta !== null && (
            <span className={deltaClass}>{formatPct(bnbDelta)}</span>
          )}
        </div>

        <nav className="view-switch" aria-label="Primary view">
          <button
            type="button"
            className={`view-switch-btn${props.view === "trade" ? " active" : ""}`}
            onClick={() => props.onChangeView("trade")}
          >
            Trade
          </button>
          <button
            type="button"
            className={`view-switch-btn${props.view === "privacy" ? " active" : ""}`}
            onClick={() => props.onChangeView("privacy")}
          >
            Privacy Proof
          </button>
        </nav>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className="topbar-chip topbar-hide-mobile"
          onClick={() => props.onChangeView("privacy")}
          title="Inspect live Intel TDX attestation"
        >
          {isTdx ? <ShieldCheck size={13} aria-hidden="true" /> : <ShieldAlert size={13} aria-hidden="true" />}
          <span>{tdxLabel}</span>
        </button>

        {props.session && props.session.mode === "beta_invite" && (
          <button
            type="button"
            className="topbar-balance num"
            onClick={props.onOpenRailDrawer}
            title="Deposit or withdraw private USDC"
          >
            <img src="/chains/usdc.svg" alt="" className="chain-logo-xs" width={13} height={13} />
            <span>{props.farUsdc !== null ? formatUsd(props.farUsdc, 2) : "—"}</span>
            <ArrowLeftRight size={12} aria-hidden="true" />
            <span className="topbar-hide-mobile topbar-balance-muted">Cash</span>
          </button>
        )}

        {props.session && props.session.mode === "demo_code" && (
          <div className="topbar-balance num" title="Private demo faucet balance on intents.far">
            <img src="/chains/usdc.svg" alt="" className="chain-logo-xs" width={13} height={13} />
            <span>{props.farUsdc !== null ? formatUsd(props.farUsdc, 2) : "—"}</span>
            <span className="topbar-mode-tag topbar-hide-mobile">Demo</span>
          </div>
        )}

        {props.session ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={props.onDisconnect}
            aria-label="Disconnect session"
          >
            <LogOut size={13} aria-hidden="true" />
            <span className="topbar-hide-mobile">Disconnect</span>
          </button>
        ) : (
          <button type="button" className="btn-paper" onClick={props.onOpenAuth}>
            Sign In
          </button>
        )}
      </div>
    </header>
  );
}
