import { ChevronDown, ChevronUp, ExternalLink, Loader2, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatBnbEquiv, formatTokenRaw, formatUsd, shortAddr } from "../lib/format";
import {
  DEFAULT_BUY_SLIPPAGE_BPS,
  DEFAULT_SELL_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  MIN_SLIPPAGE_BPS,
  SLIPPAGE_PRESETS_BPS,
  clampSlippageBps,
  computeEffectiveMaxBuyUsd,
  computeFittingStealthSplits,
  computeSellSliceRaw,
  formatSlippagePct,
  validateBuyRequest,
} from "../lib/limits";
import type {
  AuthSession,
  BnbPosition,
  BnbToken,
  ExecMode,
  SolverHealth,
  TraceStep,
} from "../lib/types";

const BUY_PRESETS_USD = [1, 2, 5] as const;
const SELL_PRESETS_PCT = [25, 50, 75, 100] as const;

export function TradeTicket(props: {
  readonly token: BnbToken | null;
  readonly session: AuthSession | null;
  readonly health: SolverHealth | null;
  readonly farUsdc: number | null;
  readonly bnbPriceUsd: number | null;
  readonly positions: readonly BnbPosition[];
  readonly side: "buy" | "sell";
  readonly onChangeSide: (side: "buy" | "sell") => void;
  readonly selectedPositionId: string | null;
  readonly onSelectPosition: (id: string) => void;
  readonly busy: boolean;
  readonly traceSteps: readonly TraceStep[];
  readonly hasLastPayload: boolean;
  readonly onOpenAuth: () => void;
  readonly onOpenPrivacyProof: () => void;
  readonly onExecuteBuy: (params: {
    usdAmount: number;
    execMode: ExecMode;
    slippageBps: number;
  }) => Promise<void>;
  readonly onExecuteSell: (params: {
    position: BnbPosition;
    pct: number;
    slippageBps: number;
  }) => Promise<void>;
}) {
  const [usdInput, setUsdInput] = useState("1");
  const [execMode, setExecMode] = useState<ExecMode>("direct");
  const [buySlippageBps, setBuySlippageBps] = useState(DEFAULT_BUY_SLIPPAGE_BPS);
  const [sellSlippageBps, setSellSlippageBps] = useState(DEFAULT_SELL_SLIPPAGE_BPS);
  const [customSlipText, setCustomSlipText] = useState("");
  const [slipOpen, setSlipOpen] = useState(false);
  const [sellPct, setSellPct] = useState<number>(100);
  const [traceOpen, setTraceOpen] = useState(false);
  const slipWrapRef = useRef<HTMLDivElement | null>(null);

  const openPositions = useMemo(() => {
    if (!props.token) return [];
    const addr = props.token.address.toLowerCase();
    return props.positions.filter((p) => !p.sold && p.tokenAddress.toLowerCase() === addr);
  }, [props.positions, props.token]);

  const activePosition = useMemo(() => {
    if (openPositions.length === 0) return null;
    return openPositions.find((p) => p.id === props.selectedPositionId) ?? openPositions[0]!;
  }, [openPositions, props.selectedPositionId]);

  // Auto-expand trace once steps arrive
  useEffect(() => {
    if (props.traceSteps.length > 0) setTraceOpen(true);
  }, [props.traceSteps.length]);

  useEffect(() => {
    if (!slipOpen) return;
    const onDown = (e: MouseEvent) => {
      if (slipWrapRef.current && !slipWrapRef.current.contains(e.target as Node)) {
        setSlipOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [slipOpen]);

  const activeSlippageBps = props.side === "buy" ? buySlippageBps : sellSlippageBps;
  const setActiveSlippage = props.side === "buy" ? setBuySlippageBps : setSellSlippageBps;

  const usdAmount = Number(usdInput);
  const validAmount = Number.isFinite(usdAmount) && usdAmount > 0 ? usdAmount : 0;

  const maxInfo = computeEffectiveMaxBuyUsd({
    maxSwapUsd: props.session?.maxSwapUsd ?? 2,
    solverMaxInstantUsd: props.health?.maxInstantBuyUsdBnb ?? null,
    farUsdc: props.farUsdc,
    execMode,
  });

  const splitFit = computeFittingStealthSplits({
    totalUsd: validAmount,
    availableUsdc: props.farUsdc,
  });

  const buyCheck = props.session
    ? validateBuyRequest({
        usdAmount: validAmount,
        maxSwapUsd: props.session.maxSwapUsd,
        solverMaxInstantUsd: props.health?.maxInstantBuyUsdBnb ?? null,
        farUsdc: props.farUsdc,
        execMode,
      })
    : null;

  const sellSlice = activePosition ? computeSellSliceRaw(activePosition.amountRaw, sellPct) : null;

  const isExecutable = Boolean(props.token?.executable);
  const isFoundingBeta = Boolean(props.session?.isFoundingBeta);
  const buyFeeText = isFoundingBeta ? "1.20% (Founding Beta)" : "1.50%";
  const sellFeeText = isFoundingBeta ? "0.40% (Founding Beta)" : "0.50%";

  function applyCustomSlippage(raw: string) {
    setCustomSlipText(raw);
    const pct = Number(raw);
    if (!Number.isFinite(pct) || pct <= 0) return;
    setActiveSlippage(clampSlippageBps(Math.round(pct * 100), activeSlippageBps));
  }

  return (
    <aside className="ticket" aria-label="Trade ticket">
      <div className="side-tabs" role="tablist" aria-label="Order side">
        <button
          type="button"
          role="tab"
          aria-selected={props.side === "buy"}
          className={`side-tab${props.side === "buy" ? " active-buy" : ""}`}
          onClick={() => props.onChangeSide("buy")}
        >
          Buy
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={props.side === "sell"}
          className={`side-tab${props.side === "sell" ? " active-sell" : ""}`}
          onClick={() => props.onChangeSide("sell")}
        >
          Sell
        </button>
      </div>

      <div className="exec-mode-row">
        <span className="stat-label">{props.token ? props.token.symbol : "No token selected"}</span>
        <div className="slip-wrap" ref={slipWrapRef}>
          <button
            type="button"
            className="btn-ghost sm num"
            onClick={() => setSlipOpen((o) => !o)}
            aria-expanded={slipOpen}
          >
            <SlidersHorizontal size={12} aria-hidden="true" />
            <span>Slip {formatSlippagePct(activeSlippageBps)}</span>
          </button>
          {slipOpen && (
            <div className="slip-popover" role="dialog" aria-label="Slippage tolerance">
              <div className="kv-line">
                <span className="form-label">Slippage</span>
                <span className="num" style={{ fontSize: 11, color: "var(--text-2)" }}>
                  {formatSlippagePct(MIN_SLIPPAGE_BPS)}–{formatSlippagePct(MAX_SLIPPAGE_BPS)}
                </span>
              </div>
              <div className="preset-row four">
                {SLIPPAGE_PRESETS_BPS.map((bps) => (
                  <button
                    key={bps}
                    type="button"
                    className={`preset-btn${activeSlippageBps === bps ? " active" : ""}`}
                    onClick={() => {
                      setActiveSlippage(bps);
                      setCustomSlipText("");
                    }}
                  >
                    <span className="preset-btn-usd">{formatSlippagePct(bps)}</span>
                  </button>
                ))}
              </div>
              <input
                type="number"
                className="input-mono"
                placeholder="Custom %"
                value={customSlipText}
                min={MIN_SLIPPAGE_BPS / 100}
                max={MAX_SLIPPAGE_BPS / 100}
                step={0.1}
                onChange={(e) => applyCustomSlippage(e.target.value)}
                aria-label="Custom slippage percent"
              />
            </div>
          )}
        </div>
      </div>

      {props.side === "buy" ? (
        <>
          <div className="ticket-field">
            <div className="ticket-label-row">
              <span>Amount (USD)</span>
              <span className="num">
                Max {formatUsd(maxInfo.effectiveMaxUsd, 2)}
                {maxInfo.cappedBy === "balance"
                  ? " (bal)"
                  : maxInfo.cappedBy === "solver"
                    ? " (float)"
                    : maxInfo.cappedBy === "session"
                      ? " (cap)"
                      : ""}
              </span>
            </div>

            <div className="amount-box">
              <span className="amount-prefix">$</span>
              <input
                type="number"
                inputMode="decimal"
                className="amount-input"
                value={usdInput}
                min={0}
                step="0.1"
                onChange={(e) => setUsdInput(e.target.value)}
                aria-label="Buy amount in USD"
                placeholder="0.00"
              />
              <button
                type="button"
                className="max-btn"
                onClick={() => {
                  if (maxInfo.effectiveMaxUsd > 0) {
                    setUsdInput(maxInfo.effectiveMaxUsd.toFixed(2));
                  }
                }}
              >
                MAX
              </button>
            </div>

            <div className="preset-row">
              {BUY_PRESETS_USD.map((preset) => {
                const active = Math.abs(validAmount - preset) < 0.001;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`preset-btn${active ? " active" : ""}`}
                    onClick={() => setUsdInput(String(preset))}
                  >
                    <span className="preset-btn-usd">${preset}</span>
                    <span className="preset-btn-sub">
                      {props.bnbPriceUsd ? `~${formatBnbEquiv(preset, props.bnbPriceUsd)}` : "BNB"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="exec-mode-row">
            <span className="form-label">Routing mode</span>
            <div className="seg-mini" role="tablist" aria-label="Execution mode">
              <button
                type="button"
                role="tab"
                aria-selected={execMode === "direct"}
                className={`seg-mini-btn${execMode === "direct" ? " active" : ""}`}
                onClick={() => setExecMode("direct")}
              >
                Direct
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={execMode === "split"}
                className={`seg-mini-btn${execMode === "split" ? " active" : ""}`}
                onClick={() => setExecMode("split")}
              >
                Stealth Split
              </button>
            </div>
          </div>

          {execMode === "split" && (
            <div className="ticket-note">
              {splitFit.ok
                ? `Splits this order across up to ${splitFit.maxSplits} fresh BSC wallets (W_i) with staggered timing.`
                : splitFit.reason}
            </div>
          )}

          <div className="ticket-kv num">
            <div className="kv-line">
              <span className="kv-k">Est. BNB leg</span>
              <span className="kv-v">
                {validAmount > 0 ? formatBnbEquiv(validAmount, props.bnbPriceUsd) : "—"}
              </span>
            </div>
            <div className="kv-line">
              <span className="kv-k">BlindFill fee</span>
              <span className="kv-v">{buyFeeText} / {sellFeeText}</span>
            </div>
            <div className="kv-line">
              <span className="kv-k">Deposit / Withdraw</span>
              <span className="kv-v">$0.00</span>
            </div>
            <div className="kv-line">
              <span className="kv-k">Gas-dust refund</span>
              <span className="kv-v">Untaxed on 100% exit</span>
            </div>
            <div className="kv-line">
              <span className="kv-k">BSC gas overhead</span>
              <span className="kv-v">~{formatUsd(maxInfo.overheadEstimateUsd, 2)}</span>
            </div>
          </div>

          {!props.token ? (
            <button type="button" className="btn-ghost" disabled>
              Select a token
            </button>
          ) : !isExecutable ? (
            <>
              <div className="ticket-note">
                Read-only token: this BEP-20 contract is not yet on the live BlindFill solver allowlist.
              </div>
              <button type="button" className="btn-ghost" disabled>
                Read-Only (Off Allowlist)
              </button>
            </>
          ) : !props.session ? (
            <button type="button" className="btn-paper lg" onClick={props.onOpenAuth}>
              Sign In to Trade
            </button>
          ) : (
            <>
              {buyCheck && !buyCheck.ok && <div className="form-error">{buyCheck.reason}</div>}
              {execMode === "split" && !splitFit.ok && <div className="form-error">{splitFit.reason}</div>}
              <button
                type="button"
                className="btn-buy"
                disabled={
                  props.busy ||
                  !buyCheck?.ok ||
                  (execMode === "split" && !splitFit.ok) ||
                  Boolean(props.health?.paused)
                }
                onClick={() =>
                  void props.onExecuteBuy({
                    usdAmount: validAmount,
                    execMode,
                    slippageBps: buySlippageBps,
                  })
                }
              >
                {props.busy ? (
                  <>
                    <Loader2 size={14} className="spin" aria-hidden="true" />
                    <span>Executing...</span>
                  </>
                ) : (
                  <span>
                    {execMode === "split" ? "Stealth Buy" : "Private Buy"} {props.token.symbol}
                  </span>
                )}
              </button>
            </>
          )}
        </>
      ) : (
        <>
          {openPositions.length === 0 ? (
            <div className="ticket-note">
              No open {props.token ? props.token.symbol : "BNB"} position in this session.
            </div>
          ) : (
            <div className="ticket-field">
              <span className="form-label">Select fresh wallet position</span>
              {openPositions.map((pos) => {
                const selected = activePosition?.id === pos.id;
                return (
                  <button
                    key={pos.id}
                    type="button"
                    className={`pos-select-card${selected ? " selected" : ""}`}
                    onClick={() => props.onSelectPosition(pos.id)}
                  >
                    <div className="kv-line num">
                      <strong>
                        W_{pos.walletIndex} ({shortAddr(pos.walletAddressW, 4, 3)})
                      </strong>
                      <span>{formatUsd(pos.usdSpent, 2)} cost</span>
                    </div>
                    <div className="kv-line num" style={{ color: "var(--text-2)", fontSize: 11 }}>
                      <span>{formatTokenRaw(pos.amountRaw, pos.decimals)} {pos.tokenSymbol}</span>
                      <span>{pos.venue ?? "BSC"}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="ticket-field">
            <div className="ticket-label-row">
              <span>Exit size</span>
              <span className="num">
                {sellSlice && activePosition
                  ? `${formatTokenRaw(sellSlice.sellRaw.toString(), activePosition.decimals)} ${activePosition.tokenSymbol}`
                  : "—"}
              </span>
            </div>
            <div className="preset-row four">
              {SELL_PRESETS_PCT.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`preset-btn${sellPct === pct ? " active" : ""}`}
                  onClick={() => setSellPct(pct)}
                >
                  <span className="preset-btn-usd">{pct}%</span>
                </button>
              ))}
            </div>
          </div>

          {sellPct === 100 && (
            <div className="ticket-note">
              Full 100% exit returns unused BNB gas dust from W_i untaxed back into your private intents.far USDC credit.
            </div>
          )}

          <div className="ticket-kv num">
            <div className="kv-line">
              <span className="kv-k">Sell fee</span>
              <span className="kv-v">{sellFeeText}</span>
            </div>
            <div className="kv-line">
              <span className="kv-k">Settlement</span>
              <span className="kv-v">Private intents.far USDC</span>
            </div>
          </div>

          {!props.session ? (
            <button type="button" className="btn-paper lg" onClick={props.onOpenAuth}>
              Sign In to Sell
            </button>
          ) : (
            <button
              type="button"
              className="btn-sell"
              disabled={props.busy || !activePosition || Boolean(props.health?.paused)}
              onClick={() => {
                if (!activePosition) return;
                void props.onExecuteSell({
                  position: activePosition,
                  pct: sellPct,
                  slippageBps: sellSlippageBps,
                });
              }}
            >
              {props.busy ? (
                <>
                  <Loader2 size={14} className="spin" aria-hidden="true" />
                  <span>Executing...</span>
                </>
              ) : (
                <span>
                  Sell {sellPct}% {props.token?.symbol ?? ""}
                </span>
              )}
            </button>
          )}
        </>
      )}

      {props.health?.paused && (
        <div className="ticket-note">
          Solver execution is currently paused by the operator. Read-only quotes and balance scans remain available.
        </div>
      )}

      <div className="trace-box">
        <button
          type="button"
          className="trace-toggle"
          onClick={() => setTraceOpen((o) => !o)}
          aria-expanded={traceOpen}
        >
          <span>Execution Trace {props.traceSteps.length > 0 ? `(${props.traceSteps.length})` : ""}</span>
          {traceOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>

        {traceOpen && (
          <div className="trace-steps">
            {props.traceSteps.length === 0 ? (
              <div className="trace-step">
                <span className="trace-step-detail">
                  Step timings (derive-w, solver-quote, local-sign, broadcast, finality) and BscScan links appear here after a trade.
                </span>
              </div>
            ) : (
              props.traceSteps.map((st, idx) => (
                <div key={`${st.step}-${idx}`} className="trace-step">
                  <div style={{ minWidth: 0 }}>
                    <div className="trace-step-label">{st.label}</div>
                    {st.detail && <div className="trace-step-detail">{st.detail}</div>}
                    {st.explorerUrl && (
                      <a
                        href={st.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-action"
                        style={{ marginTop: 2 }}
                      >
                        <span>BscScan {st.txHash ? shortAddr(st.txHash, 5, 4) : "tx"}</span>
                        <ExternalLink size={10} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  <span className="num" style={{ color: "var(--text-3)", flexShrink: 0 }}>
                    {Math.round(st.ms)} ms
                  </span>
                </div>
              ))
            )}
            {props.hasLastPayload && (
              <div className="trace-step">
                <button type="button" className="inline-action" onClick={props.onOpenPrivacyProof}>
                  <span>Inspect last signed intents.far payload</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
