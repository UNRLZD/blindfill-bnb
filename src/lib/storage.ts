import { BSC_CHAIN_ID } from "./constants";
import type { AuthSession, BnbPosition, BnbToken } from "./types";

const STORE_POSITIONS = "bf_bnb_positions_v1";
const STORE_WALLET_INDEX = "bf_bnb_wallet_idx_v1";
const STORE_CUSTOM_TOKENS = "bf_bnb_custom_tokens_v1";
const STORE_USE_DIRECT_RPC = "bf_bnb_direct_rpc_v1";
const STORE_BETA_ROOT_HEX = "bf_bnb_beta_root_v1";

const ROOT_HEX_RE = /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i;

function getSafeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  const store = getSafeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  const store = getSafeStorage();
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage denial/quota errors (e.g. strict incognito)
  }
}

function scopedKey(base: string, farAccountId?: string): string {
  const clean = farAccountId?.trim().toLowerCase();
  return clean ? `${base}:${clean.slice(0, 16)}` : base;
}

export function loadPositions(farAccountId?: string): BnbPosition[] {
  const raw = readJson(scopedKey(STORE_POSITIONS, farAccountId));
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is BnbPosition =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as BnbPosition).id === "string" &&
      typeof (item as BnbPosition).tokenAddress === "string" &&
      typeof (item as BnbPosition).walletIndex === "number" &&
      typeof (item as BnbPosition).amountRaw === "string",
  );
}

export function savePositions(farAccountId: string, positions: readonly BnbPosition[]): void {
  writeJson(scopedKey(STORE_POSITIONS, farAccountId), positions);
}

export function loadWalletIndex(farAccountId?: string): number {
  const store = getSafeStorage();
  if (!store) return 0;
  try {
    const raw = store.getItem(scopedKey(STORE_WALLET_INDEX, farAccountId));
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveWalletIndex(farAccountId: string, index: number): void {
  const store = getSafeStorage();
  if (!store) return;
  const safe = Number.isInteger(index) && index >= 0 ? index : 0;
  try {
    store.setItem(scopedKey(STORE_WALLET_INDEX, farAccountId), String(safe));
  } catch {
    // Ignore storage denial/quota errors
  }
}

export function loadCustomTokens(): BnbToken[] {
  const raw = readJson(STORE_CUSTOM_TOKENS);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is BnbToken =>
      Boolean(item) &&
      typeof item === "object" &&
      (item as BnbToken).chain === "bnb" &&
      typeof (item as BnbToken).address === "string" &&
      typeof (item as BnbToken).symbol === "string",
  );
}

export function saveCustomTokens(tokens: readonly BnbToken[]): void {
  writeJson(
    STORE_CUSTOM_TOKENS,
    tokens.filter((t) => t.chain === "bnb"),
  );
}

export function loadUseDirectRpc(): boolean {
  const store = getSafeStorage();
  if (!store) return false;
  try {
    return store.getItem(STORE_USE_DIRECT_RPC) === "1";
  } catch {
    return false;
  }
}

export function saveUseDirectRpc(useDirect: boolean): void {
  const store = getSafeStorage();
  if (!store) return;
  try {
    store.setItem(STORE_USE_DIRECT_RPC, useDirect ? "1" : "0");
  } catch {
    // Ignore storage denial/quota errors
  }
}

export function loadSavedBetaRootHex(): string | null {
  const store = getSafeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORE_BETA_ROOT_HEX)?.trim() ?? "";
    return ROOT_HEX_RE.test(raw) ? raw.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function saveBetaRootHex(rootHex: string): void {
  const clean = rootHex.trim().toLowerCase();
  if (!ROOT_HEX_RE.test(clean)) return;
  const store = getSafeStorage();
  if (!store) return;
  try {
    store.setItem(STORE_BETA_ROOT_HEX, clean);
  } catch {
    // Ignore storage denial/quota errors
  }
}

export function clearBetaRootHex(): void {
  const store = getSafeStorage();
  if (!store) return;
  try {
    store.removeItem(STORE_BETA_ROOT_HEX);
  } catch {
    // Ignore storage denial/quota errors
  }
}

/**
 * Builds a portable Sovereign Recovery Kit JSON string for local user backup.
 * Deliberately excludes raw invite codes and session bearer tokens.
 */
export function buildRecoveryKitJson(
  session: AuthSession,
  walletIndex = 10,
  positions: readonly BnbPosition[] = [],
): string {
  return JSON.stringify(
    {
      schema: "unrlzd-blindfill-bnb-recovery-v1",
      exportedAt: new Date().toISOString(),
      chain: "bnb",
      chainId: BSC_CHAIN_ID,
      mode: session.mode,
      farAccountId: session.farAccountId,
      rootHex: session.rootHex,
      nextWalletIndex: walletIndex,
      derivationPathTemplate: "m/44'/60'/0'/0/{i}",
      openPositions: positions
        .filter((p) => !p.sold)
        .map((p) => ({
          id: p.id,
          tokenAddress: p.tokenAddress,
          tokenSymbol: p.tokenSymbol,
          decimals: p.decimals,
          walletIndex: p.walletIndex,
          walletAddressW: p.walletAddressW,
          amountRaw: p.amountRaw,
          buyTxHash: p.buyTxHash,
          venue: p.venue,
        })),
      warning: "Keep this file strictly offline. Anyone holding rootHex controls your private intents.far account and derived BNB wallets.",
    },
    null,
    2,
  );
}
