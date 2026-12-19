import { Info } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccessGate } from "./components/AccessGate";
import { CandleChart } from "./components/CandleChart";
import { DepositWithdrawDrawer } from "./components/DepositWithdrawDrawer";
import { PositionsTabs } from "./components/PositionsTabs";
import { PrivacyProofPanel } from "./components/PrivacyProofPanel";
import { TokenStrip } from "./components/TokenStrip";
import { type AppView, TopBar } from "./components/TopBar";
import { TradeTicket } from "./components/TradeTicket";
import {
  evaluateLiveAttestation,
  executePrivateBuy,
  executePrivateSell,
  executeStealthSplitBuy,
  fetchAttestation,
  fetchBnbTicker,
  fetchBnbTokens,
  fetchHealth,
  fetchTokenInsights,
  lookupBep20Token,
  readFarUsdcBalance,
} from "./lib/api";
import { formatUserError } from "./lib/format";
import { applySellFillToPosition, computeSellSliceRaw } from "./lib/limits";
import {
  loadCustomTokens,
  loadPositions,
  loadUseDirectRpc,
  loadWalletIndex,
  saveCustomTokens,
  savePositions,
  saveUseDirectRpc,
  saveWalletIndex,
} from "./lib/storage";
import type {
  AttestationReport,
  AuthSession,
  BnbPosition,
  BnbToken,
  ExecMode,
  SettlementHealth,
  SolverHealth,
  TickerQuote,
  TokenInsights,
  TokenRecentTrade,
  TraceStep,
} from "./lib/types";

type MobilePane = "chart" | "trade" | "tokens" | "privacy";

function mergeTokenLists(catalog: readonly BnbToken[], custom: readonly BnbToken[]): BnbToken[] {
  const byAddr = new Map<string, BnbToken>();
  for (const t of catalog) byAddr.set(t.address.toLowerCase(), t);
  for (const t of custom) {
    const key = t.address.toLowerCase();
    if (!byAddr.has(key)) byAddr.set(key, t);
  }
  return Array.from(byAddr.values());
}

export function App() {
  const [view, setView] = useState<AppView>("trade");
  const [mobilePane, setMobilePane] = useState<MobilePane>("chart");

  const [catalogTokens, setCatalogTokens] = useState<BnbToken[]>([]);
  const [customTokens, setCustomTokens] = useState<BnbToken[]>(() => loadCustomTokens());
  const [tokensLoading, setTokensLoading] = useState(true);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);

  const [bnbTicker, setBnbTicker] = useState<TickerQuote | null>(null);
  const [health, setHealth] = useState<SolverHealth | null>(null);
  const [settlementHealth, setSettlementHealth] = useState<SettlementHealth | null>(null);
  const [attestation, setAttestation] = useState<AttestationReport | null>(null);

  const [insights, setInsights] = useState<TokenInsights | null>(null);
  const [liveTrades, setLiveTrades] = useState<TokenRecentTrade[]>([]);

  const [session, setSession] = useState<AuthSession | null>(null);
  const [farUsdc, setFarUsdc] = useState<number | null>(null);
  const [positions, setPositions] = useState<BnbPosition[]>([]);
  const [walletIndex, setWalletIndex] = useState(0);

  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [selectedPositionId, setSelectedPositionId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [traceSteps, setTraceSteps] = useState<TraceStep[]>([]);
  const [lastSignedPayload, setLastSignedPayload] = useState<string | null>(null);

  const [useDirectRpc, setUseDirectRpc] = useState<boolean>(() => loadUseDirectRpc());
  const [authOpen, setAuthOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);

  const tokens = useMemo(
    () => mergeTokenLists(catalogTokens, customTokens),
    [catalogTokens, customTokens],
  );

  const selectedToken = useMemo(() => {
    if (selectedAddress) {
      const hit = tokens.find((t) => t.address.toLowerCase() === selectedAddress.toLowerCase());
      if (hit) return hit;
      const openPos = positions.find(
        (p) => !p.sold && p.tokenAddress.toLowerCase() === selectedAddress.toLowerCase(),
      );
      if (openPos) {
        return {
          chain: "bnb" as const,
          address: openPos.tokenAddress,
          symbol: openPos.tokenSymbol,
          name: openPos.tokenSymbol,
          decimals: openPos.decimals,
          venue: openPos.venue ?? "PancakeSwap",
          verifiedPool: true,
          priceUsd: 0,
          liquidityUsd: 0,
          executable: true,
          isCustomLookup: true,
        };
      }
    }
    return tokens[0] ?? null;
  }, [tokens, selectedAddress, positions]);

  const evaluatedAttestation = useMemo(
    () => (attestation ? evaluateLiveAttestation(attestation) : null),
    [attestation],
  );

  const refreshAttestation = useCallback(async () => {
    try {
      const report = await fetchAttestation();
      setAttestation(report);
    } catch {
      // Keep prior attestation report
    }
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!session) return;
    try {
      const bal = await readFarUsdcBalance(session);
      setFarUsdc(bal);
    } catch {
      // Preserve last balance
    }
  }, [session]);

  // Initial read-only bootstrap (tokens, BNB ticker, health, attestation)
  useEffect(() => {
    const ctrl = new AbortController();
    let active = true;

    const loadAll = async () => {
      try {
        const [tokList, ticker, h] = await Promise.all([
          fetchBnbTokens(ctrl.signal).catch(() => [] as BnbToken[]),
          fetchBnbTicker(ctrl.signal).catch(() => null),
          fetchHealth(ctrl.signal).catch(() => null),
        ]);
        if (!active || ctrl.signal.aborted) return;
        setCatalogTokens(tokList);
        if (tokList.length > 0) {
          setSelectedAddress((prev) => prev ?? tokList[0]!.address);
        }
        if (ticker) setBnbTicker(ticker);
        if (h) {
          setHealth(h);
          if (h.settlementHealth) setSettlementHealth(h.settlementHealth);
        }
      } finally {
        if (active && !ctrl.signal.aborted) setTokensLoading(false);
      }

      try {
        const att = await fetchAttestation(ctrl.signal);
        if (active && !ctrl.signal.aborted) setAttestation(att);
      } catch {
        // Non-fatal on boot
      }
    };

    void loadAll();
    const tickerId = setInterval(() => {
      void fetchBnbTicker().then((t) => {
        if (active && t) setBnbTicker(t);
      }).catch(() => {});
      void fetchHealth().then((h) => {
        if (active && h) {
          setHealth(h);
          if (h.settlementHealth) setSettlementHealth(h.settlementHealth);
        }
      }).catch(() => {});
    }, 30_000);

    return () => {
      active = false;
      ctrl.abort();
      clearInterval(tickerId);
    };
  }, []);

  // Load insights & reset trades when selected token changes
  useEffect(() => {
    if (!selectedToken) {
      setInsights(null);
      setLiveTrades([]);
      return;
    }
    const ctrl = new AbortController();
    let active = true;
    setLiveTrades([]);
    setInsights(null);

    void fetchTokenInsights(selectedToken.address, ctrl.signal)
      .then((res) => {
        if (!active || ctrl.signal.aborted || !res) return;
        setInsights(res);
        setLiveTrades(res.recentTrades.slice(0, 40));
      })
      .catch(() => {});

    return () => {
      active = false;
      ctrl.abort();
    };
  }, [selectedToken?.address]);

  // Restore local positions & wallet index whenever session changes
  useEffect(() => {
    if (!session) {
      setPositions([]);
      setWalletIndex(0);
      setFarUsdc(null);
      return;
    }
    setPositions(loadPositions(session.farAccountId));
    setWalletIndex(loadWalletIndex(session.farAccountId));
    void readFarUsdcBalance(session)
      .then((bal) => setFarUsdc(bal))
      .catch(() => setFarUsdc(session.remainingUsd ?? null));
  }, [session]);

  const handleChangeView = useCallback((next: AppView) => {
    setView(next);
    setMobilePane(next === "privacy" ? "privacy" : "chart");
  }, []);

  const handleSelectMobilePane = useCallback((pane: MobilePane) => {
    setMobilePane(pane);
    setView(pane === "privacy" ? "privacy" : "trade");
  }, []);

  const handleSelectToken = useCallback((token: BnbToken) => {
    setSelectedAddress(token.address);
    setSide("buy");
    setSelectedPositionId(null);
    setView("trade");
    setMobilePane("chart");
  }, []);

  const handleLookupAddress = useCallback(
    async (address: string): Promise<{ ok: boolean; token?: BnbToken; error?: string }> => {
      try {
        const found = await lookupBep20Token(address, tokens);
        if (!found) {
          return { ok: false, error: "Token not found on BSC." };
        }
        setCustomTokens((prev) => {
          const exists = prev.some((t) => t.address.toLowerCase() === found.address.toLowerCase());
          if (exists) return prev;
          const next = [found, ...prev];
          saveCustomTokens(next);
          return next;
        });
        setSelectedAddress(found.address);
        setSide("buy");
        setView("trade");
        setMobilePane("chart");
        return { ok: true, token: found };
      } catch (err) {
        return { ok: false, error: formatUserError(err).message };
      }
    },
    [tokens],
  );

  const handleLivePrice = useCallback((address: string, priceUsd: number) => {
    const key = address.toLowerCase();
    setCatalogTokens((prev) =>
      prev.map((t) => (t.address.toLowerCase() === key ? { ...t, priceUsd } : t)),
    );
    setCustomTokens((prev) =>
      prev.map((t) => (t.address.toLowerCase() === key ? { ...t, priceUsd } : t)),
    );
  }, []);

  const handleStreamTrades = useCallback((incoming: readonly TokenRecentTrade[]) => {
    setLiveTrades((prev) => {
      const byId = new Map<string, TokenRecentTrade>();
      for (const tr of incoming) byId.set(tr.id, tr);
      for (const tr of prev) {
        if (!byId.has(tr.id)) byId.set(tr.id, tr);
      }
      return Array.from(byId.values())
        .sort((a, b) => b.timeMs - a.timeMs)
        .slice(0, 40);
    });
  }, []);

  const handleAuthenticated = useCallback((nextSession: AuthSession) => {
    setSession(nextSession);
    setAuthOpen(false);
    toast.success(
      nextSession.mode === "demo_code" ? "Judge demo session active" : "Private beta session active",
    );
  }, []);

  const handleDisconnect = useCallback(() => {
    setSession(null);
    setRailOpen(false);
    setTraceSteps([]);
    setLastSignedPayload(null);
    setSelectedPositionId(null);
    toast.message("Disconnected");
  }, []);

  const handleToggleDirectRpc = useCallback((direct: boolean) => {
    setUseDirectRpc(direct);
    saveUseDirectRpc(direct);
  }, []);

  const handleExecuteBuy = useCallback(
    async (params: { usdAmount: number; execMode: ExecMode; slippageBps: number }) => {
      if (!session || !selectedToken) return;
      setBusy(true);
      setTraceSteps([]);
      const onTraceUpdate = (steps: TraceStep[], rawSignedPayload?: string) => {
        setTraceSteps([...steps]);
        if (rawSignedPayload) setLastSignedPayload(rawSignedPayload);
      };
      const onWalletAttempted = (idx: number) => {
        setWalletIndex((prev) => {
          const next = Math.max(prev, idx + 1);
          saveWalletIndex(session.farAccountId, next);
          return next;
        });
      };
      const onPosition = (pos: BnbPosition) => {
        setPositions((prev) => {
          const next = [pos, ...prev.filter((p) => p.id !== pos.id)];
          savePositions(session.farAccountId, next);
          return next;
        });
      };

      try {
        if (params.execMode === "split") {
          const res = await executeStealthSplitBuy({
            session,
            token: selectedToken,
            totalUsd: params.usdAmount,
            startWalletIndex: walletIndex,
            availableUsdc: farUsdc,
            slippageBps: params.slippageBps,
            cb: { onTraceUpdate, onWalletAttempted, onPosition },
          });
          setWalletIndex(res.nextIndex);
          saveWalletIndex(session.farAccountId, res.nextIndex);
          toast.success(`Stealth buy filled across ${res.positions.length} fresh wallets`);
        } else {
          const res = await executePrivateBuy({
            session,
            token: selectedToken,
            usdAmount: params.usdAmount,
            walletIndex,
            slippageBps: params.slippageBps,
            cb: { onTraceUpdate, onWalletAttempted, onPosition },
          });
          if (res.signedPayload) setLastSignedPayload(res.signedPayload);
          const nextIdx = walletIndex + 1;
          setWalletIndex(nextIdx);
          saveWalletIndex(session.farAccountId, nextIdx);
          toast.success(`Bought ${selectedToken.symbol} into W_${res.position.walletIndex}`);
        }
        void refreshBalance();
      } catch (err) {
        toast.error(formatUserError(err).message);
      } finally {
        setBusy(false);
      }
    },
    [session, selectedToken, walletIndex, farUsdc, refreshBalance],
  );

  const handleExecuteSell = useCallback(
    async (params: { position: BnbPosition; pct: number; slippageBps: number }) => {
      if (!session) return;
      setBusy(true);
      setTraceSteps([]);
      try {
        const slice = computeSellSliceRaw(params.position.amountRaw, params.pct);
        const fill = await executePrivateSell({
          session,
          position: params.position,
          sellAmountRaw: slice.sellRaw.toString(),
          slippageBps: params.slippageBps,
          cb: {
            onTraceUpdate: (steps, rawSignedPayload) => {
              setTraceSteps([...steps]);
              if (rawSignedPayload) setLastSignedPayload(rawSignedPayload);
            },
          },
        });
        const applied = applySellFillToPosition(params.position, params.pct, {
          txHash: fill.txHash,
          explorerUrl: fill.explorerUrl,
          settlementMs: fill.settlementMs,
          creditedUsd: fill.creditedUsd,
        });
        setPositions((prev) => {
          const next = prev.map((p) => (p.id === params.position.id ? applied.updated : p));
          savePositions(session.farAccountId, next);
          return next;
        });
        toast.success(
          applied.isFull
            ? `Exited 100% ${params.position.tokenSymbol} — unused BNB gas dust returned`
            : `Sold ${applied.effectivePct}% ${params.position.tokenSymbol}`,
        );
        void refreshBalance();
      } catch (err) {
        toast.error(formatUserError(err).message);
      } finally {
        setBusy(false);
      }
    },
    [session, refreshBalance],
  );

  const handleQuickSell = useCallback((position: BnbPosition) => {
    setSelectedAddress(position.tokenAddress);
    setSelectedPositionId(position.id);
    setSide("sell");
    setView("trade");
    setMobilePane("trade");
  }, []);

  return (
    <div className="app-shell">
      <TopBar
        view={view}
        onChangeView={handleChangeView}
        bnbTicker={bnbTicker}
        session={session}
        farUsdc={farUsdc}
        evaluatedAttestation={evaluatedAttestation}
        onOpenAuth={() => setAuthOpen(true)}
        onDisconnect={handleDisconnect}
        onOpenRailDrawer={() => setRailOpen(true)}
      />

      {settlementHealth?.status === "unavailable" && (
        <div className="settlement-notice" role="status">
          <Info size={14} aria-hidden="true" />
          <span>
            {settlementHealth.reason ?? "Layer-1 settlement rail is temporarily unavailable. Charts and TDX verification remain live."}
          </span>
        </div>
      )}

      <nav className="mobile-tabs" aria-label="Mobile sections">
        <button
          type="button"
          className={`mobile-tab${mobilePane === "chart" ? " active" : ""}`}
          onClick={() => handleSelectMobilePane("chart")}
        >
          Chart
        </button>
        <button
          type="button"
          className={`mobile-tab${mobilePane === "trade" ? " active" : ""}`}
          onClick={() => handleSelectMobilePane("trade")}
        >
          Trade
        </button>
        <button
          type="button"
          className={`mobile-tab${mobilePane === "tokens" ? " active" : ""}`}
          onClick={() => handleSelectMobilePane("tokens")}
        >
          Tokens
        </button>
        <button
          type="button"
          className={`mobile-tab${mobilePane === "privacy" ? " active" : ""}`}
          onClick={() => handleSelectMobilePane("privacy")}
        >
          Privacy
        </button>
      </nav>

      {view === "privacy" ? (
        <PrivacyProofPanel
          session={session}
          health={health}
          attestation={attestation}
          evaluated={evaluatedAttestation}
          positions={positions}
          walletIndex={walletIndex}
          lastSignedPayload={lastSignedPayload}
          useDirectRpc={useDirectRpc}
          onToggleDirectRpc={handleToggleDirectRpc}
          onRefreshAttestation={() => void refreshAttestation()}
        />
      ) : (
        <div className="terminal-grid">
          <div className={`panel-col strip-col${mobilePane === "tokens" ? " mobile-active" : ""}`}>
            <TokenStrip
              tokens={tokens}
              selectedAddress={selectedToken?.address ?? null}
              loading={tokensLoading}
              onSelectToken={handleSelectToken}
              onLookupAddress={handleLookupAddress}
            />
          </div>

          <main className={`panel-col center-col${mobilePane === "chart" ? " mobile-active" : ""}`}>
            <CandleChart
              token={selectedToken}
              onStreamTrades={handleStreamTrades}
              onLivePrice={handleLivePrice}
              onSettlementHealth={setSettlementHealth}
            />
            <PositionsTabs
              positions={positions}
              trades={liveTrades}
              insights={insights}
              onQuickSell={handleQuickSell}
            />
          </main>

          <div className={`panel-col ticket-col${mobilePane === "trade" ? " mobile-active" : ""}`}>
            <TradeTicket
              token={selectedToken}
              session={session}
              health={health}
              farUsdc={farUsdc}
              bnbPriceUsd={bnbTicker?.priceUsd ?? null}
              positions={positions}
              side={side}
              onChangeSide={setSide}
              selectedPositionId={selectedPositionId}
              onSelectPosition={setSelectedPositionId}
              busy={busy}
              traceSteps={traceSteps}
              hasLastPayload={Boolean(lastSignedPayload)}
              onOpenAuth={() => setAuthOpen(true)}
              onOpenPrivacyProof={() => handleChangeView("privacy")}
              onExecuteBuy={handleExecuteBuy}
              onExecuteSell={handleExecuteSell}
            />
          </div>
        </div>
      )}

      <AccessGate
        open={authOpen}
        settlementHealth={settlementHealth}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      <DepositWithdrawDrawer
        open={railOpen}
        session={session}
        farUsdc={farUsdc}
        onClose={() => setRailOpen(false)}
        onRefreshBalance={() => void refreshBalance()}
      />
    </div>
  );
}
