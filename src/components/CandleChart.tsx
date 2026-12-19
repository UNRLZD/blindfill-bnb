import {
  type Chart,
  type DeepPartial,
  type KLineData,
  type Period,
  type Styles,
  dispose,
  init,
  registerYAxis,
} from "klinecharts";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchCandles, subscribeTokenStream } from "../lib/api";
import { BSCSCAN_TOKEN_PREFIX } from "../lib/constants";
import { formatCompactUsd, formatPct, formatPriceUsd, shortAddr } from "../lib/format";
import type {
  BnbToken,
  CandleBar,
  CandleTimeframe,
  SettlementHealth,
  TokenRecentTrade,
} from "../lib/types";
import { TokenAvatar, isFourMemeVenue, venueBadgeLabel } from "./TokenAvatar";

const TIMEFRAMES: readonly CandleTimeframe[] = ["1m", "5m", "15m", "1H", "4H", "1D"];

const TF_PERIOD: Record<CandleTimeframe, Period> = {
  "1m": { type: "minute", span: 1 },
  "5m": { type: "minute", span: 5 },
  "15m": { type: "minute", span: 15 },
  "1H": { type: "hour", span: 1 },
  "4H": { type: "hour", span: 4 },
  "1D": { type: "day", span: 1 },
};

const MONO = "'Chivo Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

let axesRegistered = false;

function ensureAxesRegistered() {
  if (axesRegistered) return;
  axesRegistered = true;
  registerYAxis({
    name: "bf_bnb_price",
    displayValueToText: (v) => (Number.isFinite(v) && v > 0 ? formatPriceUsd(v) : ""),
  });
}

function pricePrecisionFor(samplePrice: number): number {
  if (!Number.isFinite(samplePrice) || samplePrice <= 0) return 4;
  if (samplePrice >= 100) return 2;
  if (samplePrice >= 1) return 4;
  if (samplePrice >= 0.01) return 5;
  if (samplePrice >= 0.0001) return 6;
  return 8;
}

function buildChartStyles(): DeepPartial<Styles> {
  const tick = { color: "#6e6e6e", size: 11, family: MONO, weight: "normal" };
  const crossBox = {
    backgroundColor: "#262626",
    borderColor: "#3a3a3a",
    color: "#f4f4f2",
    family: MONO,
    size: 11,
  };
  return {
    grid: {
      show: true,
      horizontal: { show: true, color: "#141414", size: 1, style: "solid" },
      vertical: { show: false },
    },
    candle: {
      bar: {
        upColor: "#50e397",
        downColor: "#f16a6a",
        noChangeColor: "#a3a3a3",
        upBorderColor: "#50e397",
        downBorderColor: "#f16a6a",
        noChangeBorderColor: "#a3a3a3",
        upWickColor: "#50e397",
        downWickColor: "#f16a6a",
        noChangeWickColor: "#a3a3a3",
      },
      priceMark: {
        high: { show: false },
        low: { show: false },
        last: {
          show: true,
          upColor: "#50e397",
          downColor: "#f16a6a",
          noChangeColor: "#a3a3a3",
          line: { show: true, style: "dashed", dashedValue: [2, 3], size: 1 },
          text: {
            show: true,
            color: "#0a0a0a",
            size: 11,
            family: MONO,
            weight: 600,
            borderRadius: 4,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 3,
            paddingBottom: 3,
          },
        },
      },
      tooltip: {
        showRule: "follow_cross",
        legend: { color: "#a3a3a3", size: 11, family: MONO },
        rect: { color: "#141414", borderColor: "#2a2a2a", borderSize: 1, borderRadius: 6 },
        title: { color: "#f4f4f2", size: 11, family: MONO },
      },
    },
    xAxis: {
      size: 24,
      axisLine: { show: false },
      tickLine: { show: false },
      tickText: { ...tick, show: true },
    },
    yAxis: {
      size: 94,
      axisLine: { show: false },
      tickLine: { show: false },
      tickText: { ...tick, marginStart: 8 },
    },
    indicator: {
      tooltip: {
        title: { color: "#6e6e6e", size: 11, family: MONO },
        legend: { color: "#a3a3a3", size: 11, family: MONO },
      },
    },
    separator: { size: 1, color: "#1e1e1e" },
    crosshair: {
      horizontal: { line: { color: "#444444", style: "dashed", dashedValue: [3, 3] }, text: crossBox },
      vertical: { line: { color: "#444444", style: "dashed", dashedValue: [3, 3] }, text: crossBox },
    },
  };
}

function toMs(t: number): number {
  return t > 1e12 ? t : t * 1000;
}

function toKlineBars(raw: readonly CandleBar[]): KLineData[] {
  const byTs = new Map<number, KLineData>();
  for (const b of raw) {
    if (
      !Number.isFinite(b.t) ||
      !Number.isFinite(b.o) ||
      !Number.isFinite(b.h) ||
      !Number.isFinite(b.l) ||
      !Number.isFinite(b.c) ||
      b.c <= 0
    ) {
      continue;
    }
    const ts = toMs(b.t);
    const o = b.o > 0 ? b.o : b.c;
    const h = Math.max(b.h > 0 ? b.h : b.c, o, b.c);
    const l = Math.min(b.l > 0 ? b.l : b.c, o, b.c);
    byTs.set(ts, {
      timestamp: ts,
      open: o,
      high: h,
      low: l,
      close: b.c,
      volume: Number.isFinite(b.v) && b.v >= 0 ? b.v : 0,
    });
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function isPlausibleTick(price: number, refPrice: number): boolean {
  if (!Number.isFinite(price) || price <= 0) return false;
  if (!Number.isFinite(refPrice) || refPrice <= 0) return true;
  const ratio = price / refPrice;
  return ratio >= 0.05 && ratio <= 20;
}

export function CandleChart(props: {
  readonly token: BnbToken | null;
  readonly onStreamTrades?: (trades: readonly TokenRecentTrade[]) => void;
  readonly onLivePrice?: (address: string, priceUsd: number) => void;
  readonly onSettlementHealth?: (health: SettlementHealth) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const liveBarCbRef = useRef<((data: KLineData) => void) | null>(null);
  const barsRef = useRef<KLineData[]>([]);
  const lastViewKeyRef = useRef<string>("");
  const lastTailTsRef = useRef<number>(0);
  const lastBarCountRef = useRef<number>(0);

  const onStreamTradesRef = useRef(props.onStreamTrades);
  onStreamTradesRef.current = props.onStreamTrades;
  const onLivePriceRef = useRef(props.onLivePrice);
  onLivePriceRef.current = props.onLivePrice;
  const onSettlementHealthRef = useRef(props.onSettlementHealth);
  onSettlementHealthRef.current = props.onSettlementHealth;

  const [tf, setTf] = useState<CandleTimeframe>("5m");
  const [rawBars, setRawBars] = useState<CandleBar[]>([]);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const token = props.token;
  const pairTfKey = token ? `${token.address.toLowerCase()}:${tf}` : "";

  const klineBars = useMemo(() => toKlineBars(rawBars), [rawBars]);
  // Copy into mutable ref so SSE updates never mutate memoized klineBars in place
  const prevKlineRef = useRef<KLineData[] | null>(null);
  if (prevKlineRef.current !== klineBars) {
    prevKlineRef.current = klineBars;
    barsRef.current = klineBars.slice();
  }

  // Mount klinecharts once on client
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    ensureAxesRegistered();

    const chart = init(el, {
      styles: buildChartStyles(),
      layout: { barSpaceLimit: { min: 2, max: 48 } },
    });
    if (!chart) return;
    chartRef.current = chart;

    chart.setDataLoader({
      getBars: ({ type, callback }) => {
        if (type !== "init") {
          callback([], { forward: false, backward: false });
          return;
        }
        callback(barsRef.current.slice(), { forward: false, backward: false });
      },
      subscribeBar: ({ callback }) => {
        liveBarCbRef.current = callback;
      },
      unsubscribeBar: () => {
        liveBarCbRef.current = null;
      },
    });
    chart.setSymbol({ ticker: "BNB", pricePrecision: 4, volumePrecision: 2 });
    chart.setPeriod(TF_PERIOD["5m"]);
    chart.overrideYAxis({ paneId: "candle_pane", name: "bf_bnb_price" });

    chart.createIndicator(
      {
        name: "VOL",
        id: "bf_vol_ind",
        paneId: "bf_vol_pane",
        calcParams: [],
        styles: {
          bars: [
            {
              upColor: "rgba(80,227,151,0.42)",
              downColor: "rgba(241,106,106,0.42)",
              noChangeColor: "rgba(163,163,163,0.3)",
            },
          ],
          lines: [],
        },
      },
      false,
    );
    chart.setPaneOptions({ id: "bf_vol_pane", height: 60, minHeight: 40 });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      liveBarCbRef.current = null;
      dispose(chart);
      chartRef.current = null;
    };
  }, []);

  // Load initial candles + subscribe to 4s SSE updates
  useEffect(() => {
    if (!token) {
      setRawBars([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    let active = true;
    const addr = token.address;

    setRawBars([]);
    setLoading(true);
    lastViewKeyRef.current = "";
    lastTailTsRef.current = 0;
    lastBarCountRef.current = 0;

    const load = async (silent: boolean) => {
      if (!silent) setLoading(true);
      try {
        const bars = await fetchCandles(addr, tf, ctrl.signal);
        if (!active || ctrl.signal.aborted) return;
        if (bars.length > 0) setRawBars(bars);
      } catch {
        // Keep empty/previous bars silently on transient network hiccup
      } finally {
        if (active && !ctrl.signal.aborted) setLoading(false);
      }
    };

    void load(false);

    const unsub = subscribeTokenStream(addr, tf, (ev) => {
      if (!active) return;
      if (ev.settlementHealth) onSettlementHealthRef.current?.(ev.settlementHealth);
      if (ev.trades && ev.trades.length > 0) onStreamTradesRef.current?.(ev.trades);

      if (ev.candles && ev.candles.length > 0) {
        setRawBars((prev) => {
          if (prev.length === 0 || ev.candles!.length >= prev.length) {
            return [...ev.candles!];
          }
          const byT = new Map<number, CandleBar>();
          for (const b of prev) byT.set(b.t, b);
          for (const b of ev.candles!) byT.set(b.t, b);
          return Array.from(byT.values()).sort((a, b) => a.t - b.t);
        });
        const tail = ev.candles[ev.candles.length - 1];
        if (tail && tail.c > 0) onLivePriceRef.current?.(addr, tail.c);
        setLoading(false);
        return;
      }

      if (ev.candle && ev.candle.c > 0) {
        const b = ev.candle;
        const cur = barsRef.current;
        const last = cur[cur.length - 1];
        const refPrice = last ? last.close : token.priceUsd;
        if (!isPlausibleTick(b.c, refPrice)) return;
        onLivePriceRef.current?.(addr, b.c);
        const kBar: KLineData = {
          timestamp: toMs(b.t),
          open: b.o > 0 ? b.o : last ? last.close : b.c,
          high: Math.max(b.h > 0 ? b.h : b.c, b.c),
          low: Math.min(b.l > 0 ? b.l : b.c, b.c),
          close: b.c,
          volume: Number.isFinite(b.v) && b.v >= 0 ? b.v : 0,
        };
        if (cur.length > 0 && liveBarCbRef.current && kBar.timestamp >= cur[cur.length - 1]!.timestamp) {
          if (kBar.timestamp === cur[cur.length - 1]!.timestamp) {
            cur[cur.length - 1] = kBar;
          } else {
            cur.push(kBar);
          }
          liveBarCbRef.current(kBar);
          return;
        }
        setRawBars((prev) => {
          if (prev.length === 0) return [b];
          const prevLast = prev[prev.length - 1]!;
          if (b.t === prevLast.t) return [...prev.slice(0, -1), b];
          if (b.t > prevLast.t) return [...prev, b];
          return prev;
        });
        return;
      }

      if (ev.priceUsd !== undefined && ev.priceUsd > 0 && barsRef.current.length > 0) {
        const tail = barsRef.current[barsRef.current.length - 1]!;
        if (!isPlausibleTick(ev.priceUsd, tail.close)) return;
        onLivePriceRef.current?.(addr, ev.priceUsd);
        const updated: KLineData = {
          timestamp: tail.timestamp,
          open: tail.open,
          high: Math.max(tail.high, ev.priceUsd),
          low: Math.min(tail.low, ev.priceUsd),
          close: ev.priceUsd,
          volume: tail.volume,
        };
        barsRef.current[barsRef.current.length - 1] = updated;
        liveBarCbRef.current?.(updated);
      }
    });

    const poll = setInterval(() => void load(true), 25_000);

    return () => {
      active = false;
      ctrl.abort();
      unsub();
      clearInterval(poll);
    };
  }, [pairTfKey]);

  // Sync bar array to klinecharts
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const tail = klineBars[klineBars.length - 1] ?? null;
    if (
      pairTfKey === lastViewKeyRef.current &&
      lastTailTsRef.current > 0 &&
      lastBarCountRef.current > 0 &&
      klineBars.length <= lastBarCountRef.current + 2 &&
      tail &&
      tail.timestamp >= lastTailTsRef.current &&
      liveBarCbRef.current
    ) {
      lastTailTsRef.current = tail.timestamp;
      lastBarCountRef.current = klineBars.length;
      liveBarCbRef.current(tail);
      return;
    }

    lastViewKeyRef.current = klineBars.length > 0 ? pairTfKey : "";
    lastTailTsRef.current = tail?.timestamp ?? 0;
    lastBarCountRef.current = klineBars.length;

    const sample = tail?.close ?? token?.priceUsd ?? 1;
    chart.setSymbol({
      ticker: token?.symbol ?? "BNB",
      pricePrecision: pricePrecisionFor(sample),
      volumePrecision: 2,
    });
    chart.setPeriod(TF_PERIOD[tf]);
    chart.overrideYAxis({ paneId: "candle_pane", name: "bf_bnb_price" });
    chart.resetData();

    if (klineBars.length > 0) {
      const hostW = hostRef.current?.clientWidth ?? 680;
      const targetVisible = Math.min(klineBars.length, hostW < 520 ? 48 : 88);
      const barSpace = Math.max(4, Math.min(18, Math.floor(Math.max(200, hostW - 84) / Math.max(12, targetVisible))));
      chart.setBarSpace(barSpace);
      chart.setOffsetRightDistance(Math.min(44, barSpace * 3));
      chart.scrollToRealTime();
    }
  }, [klineBars, pairTfKey, tf, token?.symbol, token?.priceUsd]);

  async function handleCopyAddress() {
    if (!token || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(token.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  const delta = token?.change24hPct;
  const deltaClass =
    delta === undefined || !Number.isFinite(delta) || delta === 0
      ? "delta-flat"
      : delta > 0
        ? "delta-pos"
        : "delta-neg";
  const showCurve =
    Boolean(token && isFourMemeVenue(token.venue)) &&
    typeof token?.bondingProgressPct === "number" &&
    Number.isFinite(token.bondingProgressPct);
  const curvePct = showCurve ? Math.max(0, Math.min(100, token!.bondingProgressPct!)) : 0;

  return (
    <section className="chart-section" aria-label="Live token chart">
      <div className="token-header">
        {token ? (
          <>
            <div className="token-header-main">
              <TokenAvatar icon={token.icon} symbol={token.symbol} size="lg" />
              <div style={{ minWidth: 0 }}>
                <div className="token-header-title">
                  <span className="token-header-sym">{token.symbol}</span>
                  <span className="token-header-name">{token.name}</span>
                  <span className="mono-tag strong">{venueBadgeLabel(token.venue, true)}</span>
                  {!token.executable && <span className="mono-tag">Read-only</span>}
                </div>
                <div className="token-header-links num">
                  <button
                    type="button"
                    className="inline-action"
                    onClick={() => void handleCopyAddress()}
                    title="Copy BEP-20 contract address"
                  >
                    <span>{shortAddr(token.address, 6, 4)}</span>
                    {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                  </button>
                  <a
                    href={`${BSCSCAN_TOKEN_PREFIX}${token.address}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-action"
                  >
                    <span>BscScan</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>

            <div className="token-stats num">
              <div className="stat-cell">
                <span className="stat-label">Price</span>
                <span className="stat-value">
                  {formatPriceUsd(token.priceUsd)}{" "}
                  {delta !== undefined && (
                    <span className={deltaClass} style={{ fontSize: 11 }}>
                      {formatPct(delta)}
                    </span>
                  )}
                </span>
              </div>
              {showCurve && (
                <div className="stat-cell">
                  <span className="stat-label">Curve</span>
                  <span className="stat-value">{curvePct.toFixed(1)}%</span>
                </div>
              )}
              <div className="stat-cell">
                <span className="stat-label">Mcap</span>
                <span className="stat-value">{formatCompactUsd(token.mcapUsd)}</span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">Liquidity</span>
                <span className="stat-value">{formatCompactUsd(token.liquidityUsd)}</span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">24h Vol</span>
                <span className="stat-value">{formatCompactUsd(token.vol24hUsd)}</span>
              </div>
            </div>
          </>
        ) : (
          <div className="token-header-main">
            <span className="token-header-sym">Select a BNB token</span>
          </div>
        )}
      </div>

      <div className="chart-toolbar">
        <div className="tf-group" role="tablist" aria-label="Chart timeframe">
          {TIMEFRAMES.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tf === item}
              className={`tf-btn${tf === item ? " active" : ""}`}
              onClick={() => setTf(item)}
            >
              {item}
            </button>
          ))}
        </div>

        {showCurve && (
          <div className="chart-curve-inline" aria-label={`Four.meme bonding curve ${curvePct.toFixed(1)} percent`}>
            <span>Bonding curve</span>
            <div className="curve-track">
              <div className="curve-fill" style={{ width: `${curvePct}%` }} />
            </div>
            <span className="num">{curvePct.toFixed(1)}%</span>
          </div>
        )}
      </div>

      <div className="chart-canvas-wrap">
        <div ref={hostRef} className="chart-canvas-host" />
        {(!token || klineBars.length === 0) && (
          <div className="chart-overlay-empty">
            {!token ? (
              <span>Pick a Four.meme or PancakeSwap token from the list to view live candles.</span>
            ) : loading ? (
              <span>Loading {tf} candles for {token.symbol}...</span>
            ) : (
              <span>No candle history returned yet for {token.symbol} ({tf}). Live updates stream every 4s.</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
