import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { formatPriceUsd, formatTokenRaw, formatUsd, relativeTime, shortAddr } from "../lib/format";
import type { BnbPosition, TokenInsights, TokenRecentTrade } from "../lib/types";

type BottomTab = "positions" | "trades" | "security";

export function PositionsTabs(props: {
  readonly positions: readonly BnbPosition[];
  readonly trades: readonly TokenRecentTrade[];
  readonly insights: TokenInsights | null;
  readonly onQuickSell: (position: BnbPosition) => void;
}) {
  const [tab, setTab] = useState<BottomTab>("positions");
  const openCount = props.positions.filter((p) => !p.sold).length;
  const securityChecks = props.insights?.security.checks ?? [];

  return (
    <section className="bottom-tabs-wrap" aria-label="Activity and security">
      <div className="bottom-tab-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "positions"}
          className={`bottom-tab${tab === "positions" ? " active" : ""}`}
          onClick={() => setTab("positions")}
        >
          <span>Positions</span>
          <span className="mono-tag num">{openCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "trades"}
          className={`bottom-tab${tab === "trades" ? " active" : ""}`}
          onClick={() => setTab("trades")}
        >
          <span>Live Trades</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "security"}
          className={`bottom-tab${tab === "security" ? " active" : ""}`}
          onClick={() => setTab("security")}
        >
          <span>Security</span>
          {props.insights && (
            <span className="mono-tag num">
              {props.insights.security.passedCount}/{securityChecks.length}
            </span>
          )}
        </button>
      </div>

      {tab === "positions" && (
        props.positions.length === 0 ? (
          <div className="empty-state">
            <span>No private BNB positions yet.</span>
            <span>Trades execute into fresh device-derived wallets (W_i).</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Status</th>
                  <th>Wallet</th>
                  <th className="num-col">Remaining</th>
                  <th className="num-col">Cost</th>
                  <th className="num-col">Realized / PnL</th>
                  <th>Tx</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {props.positions.map((pos) => {
                  const realized = pos.creditedUsd ?? pos.realizedUsd ?? 0;
                  const pnl = pos.sold ? realized - pos.initialUsdSpent : null;
                  const pnlClass =
                    pnl === null || pnl === 0 ? "delta-flat" : pnl > 0 ? "delta-pos" : "delta-neg";
                  return (
                    <tr key={pos.id}>
                      <td>
                        <strong>{pos.tokenSymbol}</strong>
                      </td>
                      <td>
                        <span className="mono-tag">{pos.sold ? "Closed" : "Open"}</span>
                      </td>
                      <td className="num">
                        <span title={pos.walletAddressW}>
                          W_{pos.walletIndex} ({shortAddr(pos.walletAddressW, 4, 3)})
                        </span>
                      </td>
                      <td className="num-col num">{formatTokenRaw(pos.amountRaw, pos.decimals)}</td>
                      <td className="num-col num">{formatUsd(pos.initialUsdSpent, 2)}</td>
                      <td className="num-col num">
                        {pnl !== null ? (
                          <span className={pnlClass}>
                            {pnl >= 0 ? "+" : ""}
                            {formatUsd(pnl, 2)}
                          </span>
                        ) : (
                          <span className="delta-flat">—</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <a
                            href={pos.buyExplorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-action"
                          >
                            Buy <ExternalLink size={11} aria-hidden="true" />
                          </a>
                          {pos.sellExplorerUrl && (
                            <a
                              href={pos.sellExplorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-action"
                            >
                              Sell <ExternalLink size={11} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="num-col">
                        {!pos.sold ? (
                          <button
                            type="button"
                            className="btn-sell-sm"
                            onClick={() => props.onQuickSell(pos)}
                          >
                            Sell
                          </button>
                        ) : (
                          <span className="delta-flat">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === "trades" && (
        props.trades.length === 0 ? (
          <div className="empty-state">
            <span>Waiting for recent BSC trades.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Side</th>
                  <th className="num-col">Price</th>
                  <th className="num-col">USD</th>
                  <th className="num-col">Tokens</th>
                  <th>Maker</th>
                  <th className="num-col">Age</th>
                </tr>
              </thead>
              <tbody>
                {props.trades.slice(0, 40).map((tr) => (
                  <tr key={tr.id}>
                    <td>
                      <span className={tr.side === "buy" ? "delta-pos" : "delta-neg"}>
                        {tr.side === "buy" ? "Buy" : "Sell"}
                      </span>
                    </td>
                    <td className="num-col num">{formatPriceUsd(tr.priceUsd)}</td>
                    <td className="num-col num">{formatUsd(tr.amountUsd, 2)}</td>
                    <td className="num-col num">
                      {Number.isFinite(tr.tokenAmount) ? tr.tokenAmount.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"}
                    </td>
                    <td className="num">
                      {tr.txUrl ? (
                        <a href={tr.txUrl} target="_blank" rel="noreferrer" className="inline-action">
                          {shortAddr(tr.maker, 5, 4)} <ExternalLink size={10} aria-hidden="true" />
                        </a>
                      ) : (
                        shortAddr(tr.maker, 5, 4)
                      )}
                    </td>
                    <td className="num-col num delta-flat">{relativeTime(tr.timeMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === "security" && (
        securityChecks.length === 0 ? (
          <div className="empty-state">
            <span>No contract security checks reported yet for this token.</span>
          </div>
        ) : (
          <div className="security-grid">
            {securityChecks.map((check) => (
              <div key={check.id} className="security-card">
                <div className="security-card-head">
                  <span className="security-card-label">{check.label}</span>
                  <span className="mono-tag">
                    {check.status === "pass" ? "Pass" : check.status === "watch" ? "Watch" : "Flag"}
                  </span>
                </div>
                {check.detail && <span className="security-card-detail">{check.detail}</span>}
              </div>
            ))}
          </div>
        )
      )}
    </section>
  );
}
