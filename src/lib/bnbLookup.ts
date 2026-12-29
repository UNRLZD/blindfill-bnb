/**
 * Read-only on-chain BEP-20 + Four.meme token lookup for pasted contract addresses.
 */
import { FOURMEME_HELPER_3 } from "./constants.js";
import { isValidEvmAddress } from "./format.js";
import { getActiveSolverBaseUrl, isNymActive, privacyFetch } from "./nymTransport.js";
import type { BnbToken } from "./types.js";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const NATIVE_PLACEHOLDER_ADDRESS = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

const DEFAULT_SOLVER_API = "/api";
const RAW_SOLVER_URL = (import.meta.env.VITE_SOLVER_URL as string | undefined)?.trim();
const SOLVER_API_BASE = (RAW_SOLVER_URL && RAW_SOLVER_URL.length > 0 ? RAW_SOLVER_URL : DEFAULT_SOLVER_API).replace(
  /\/+$/,
  "",
);

const SELECTOR_SYMBOL = "0x95d89b41";
const SELECTOR_NAME = "0x06fdde03";
const SELECTOR_DECIMALS = "0x313ce567";
const SELECTOR_GET_TOKEN_INFO = "0x1f69565f";
const BSC_RPC_TIMEOUT_MS = 5_000;
const DEXSCREENER_TIMEOUT_MS = 4_500;

function hexToBytesLocal(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function createTimedSignal(callerSignal: AbortSignal | undefined, timeoutMs: number): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timeout", "TimeoutError")), timeoutMs);
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

function decodeAbiString(rawHex: string | null): string | null {
  if (!rawHex || !rawHex.startsWith("0x")) return null;
  const clean = rawHex.slice(2);
  if (clean.length < 64) return null;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  if (clean.length === 64) {
    const bytes = hexToBytesLocal(clean);
    const end = bytes.indexOf(0);
    const slice = end >= 0 ? bytes.subarray(0, end) : bytes;
    const text = decoder.decode(slice).trim();
    return text || null;
  }
  if (clean.length < 128) return null;
  const offset = Number(BigInt(`0x${clean.slice(0, 64)}`));
  if (!Number.isSafeInteger(offset) || offset < 0) return null;
  const lenStart = offset * 2;
  if (clean.length < lenStart + 64) return null;
  const byteLen = Number(BigInt(`0x${clean.slice(lenStart, lenStart + 64)}`));
  if (!Number.isSafeInteger(byteLen) || byteLen <= 0 || byteLen > 1024) return null;
  const dataStart = lenStart + 64;
  if (clean.length < dataStart + byteLen * 2) return null;
  const text = decoder
    .decode(hexToBytesLocal(clean.slice(dataStart, dataStart + byteLen * 2)))
    .replace(/\0/g, "")
    .trim();
  return text || null;
}

function decodeAbiUint8(rawHex: string | null): number | null {
  if (!rawHex || !/^0x[0-9a-fA-F]{1,64}$/.test(rawHex)) return null;
  const val = Number(BigInt(rawHex));
  return Number.isInteger(val) && val >= 0 && val <= 36 ? val : null;
}

function decodeFourMemeTokenInfo(rawHex: string | null): {
  readonly isFourMeme: boolean;
  readonly isActiveCurve: boolean;
  readonly bondingProgressPct?: number;
} {
  if (!rawHex || !rawHex.startsWith("0x")) {
    return { isFourMeme: false, isActiveCurve: false };
  }
  const clean = rawHex.slice(2);
  if (clean.length < 12 * 64) {
    return { isFourMeme: false, isActiveCurve: false };
  }
  const word = (idx: number): bigint => BigInt(`0x${clean.slice(idx * 64, (idx + 1) * 64)}`);
  const version = word(0);
  const managerHex = `0x${clean.slice(1 * 64 + 24, 2 * 64)}`.toLowerCase();
  const funds = word(9);
  const maxFunds = word(10);
  const liquidityAdded = word(11) !== 0n;

  const isFourMeme = version > 0n && managerHex !== ZERO_ADDRESS;
  if (!isFourMeme) return { isFourMeme: false, isActiveCurve: false };
  const isActiveCurve = version === 2n && !liquidityAdded;
  const bondingProgressPct = liquidityAdded
    ? 100
    : maxFunds > 0n
      ? Math.min(100, Number((funds * 10_000n) / maxFunds) / 100)
      : 0;
  return { isFourMeme: true, isActiveCurve, bondingProgressPct };
}

async function ethCallBsc(to: string, data: string, callerSignal?: AbortSignal): Promise<string | null> {
  const timed = createTimedSignal(callerSignal, isNymActive() ? 20_000 : BSC_RPC_TIMEOUT_MS);
  try {
    const r = await privacyFetch(`${getActiveSolverBaseUrl(SOLVER_API_BASE)}/v1/rpc-proxy/bnb`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to, data }, "latest"],
      }),
      signal: timed.signal,
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { result?: unknown; error?: unknown };
    if (j.error || typeof j.result !== "string" || j.result === "0x") return null;
    return j.result;
  } catch {
    return null;
  } finally {
    timed.cleanup();
  }
}

interface DexPairMatch {
  readonly priceUsd: number;
  readonly liquidityUsd: number;
  readonly vol24hUsd: number;
  readonly mcapUsd: number;
  readonly change5mPct?: number;
  readonly change24hPct?: number;
  readonly venue: string;
  readonly symbol?: string;
  readonly name?: string;
  readonly icon?: string;
}

async function fetchDexScreenerBscPair(addrLower: string, callerSignal?: AbortSignal): Promise<DexPairMatch | null> {
  const timed = createTimedSignal(callerSignal, isNymActive() ? 20_000 : DEXSCREENER_TIMEOUT_MS);
  try {
    const r = await privacyFetch(`${SOLVER_API_BASE}/bsc-token-lookup?address=${encodeURIComponent(addrLower)}`, {
      signal: timed.signal,
    });
    if (!r.ok) return null;
    const raw = (await r.json()) as { pair?: DexPairMatch | null };
    return raw?.pair ?? null;
  } catch {
    return null;
  } finally {
    timed.cleanup();
  }
}

export async function lookupBep20Token(
  address: string,
  catalog: readonly BnbToken[],
  signal?: AbortSignal,
): Promise<BnbToken | null> {
  const trimmed = typeof address === "string" ? address.trim() : "";
  if (!isValidEvmAddress(trimmed)) return null;
  const addrLower = trimmed.toLowerCase();
  if (addrLower === ZERO_ADDRESS || addrLower === NATIVE_PLACEHOLDER_ADDRESS) return null;

  const hit = catalog.find((t) => t.chain === "bnb" && t.address.toLowerCase() === addrLower);
  if (hit) return hit;

  const paddedArg = addrLower.slice(2).padStart(64, "0");
  const [symbolHex, nameHex, decimalsHex, fourMemeHex, dexPair] = await Promise.all([
    ethCallBsc(addrLower, SELECTOR_SYMBOL, signal),
    ethCallBsc(addrLower, SELECTOR_NAME, signal),
    ethCallBsc(addrLower, SELECTOR_DECIMALS, signal),
    ethCallBsc(FOURMEME_HELPER_3, `${SELECTOR_GET_TOKEN_INFO}${paddedArg}`, signal),
    fetchDexScreenerBscPair(addrLower, signal),
  ]);

  const onChainSymbol = decodeAbiString(symbolHex);
  const onChainName = decodeAbiString(nameHex);
  const onChainDecimals = decodeAbiUint8(decimalsHex);
  const fm = decodeFourMemeTokenInfo(fourMemeHex);

  const symbol = onChainSymbol ?? dexPair?.symbol ?? "";
  if (!symbol && !fm.isFourMeme && !dexPair) return null;

  const venue = fm.isActiveCurve
    ? "Four.meme"
    : dexPair?.venue ?? (fm.isFourMeme ? "PancakeSwap" : "BEP-20");

  return {
    chain: "bnb",
    address: trimmed,
    symbol: symbol || "UNKNOWN",
    name: onChainName ?? dexPair?.name ?? (symbol || "BEP-20 Token"),
    decimals: onChainDecimals ?? 18,
    venue,
    verifiedPool: fm.isActiveCurve || Boolean(dexPair && dexPair.liquidityUsd >= 500),
    priceUsd: dexPair?.priceUsd ?? 0,
    liquidityUsd: dexPair?.liquidityUsd ?? 0,
    vol24hUsd: dexPair?.vol24hUsd,
    mcapUsd: dexPair?.mcapUsd,
    change5mPct: dexPair?.change5mPct,
    change24hPct: dexPair?.change24hPct,
    icon: dexPair?.icon,
    ...(fm.isFourMeme && fm.bondingProgressPct !== undefined ? { bondingProgressPct: fm.bondingProgressPct } : {}),
    executable: false,
    isCustomLookup: true,
  };
}
