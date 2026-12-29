import type { BetaRailAssetOption } from "./types";

const rawEnvSolverUrl = (import.meta.env.VITE_SOLVER_URL as string | undefined)?.trim();

export const SOLVER_API_BASE = (rawEnvSolverUrl && rawEnvSolverUrl.length > 0 ? rawEnvSolverUrl : "/api").replace(
  /\/+$/,
  "",
);

export const BSC_CHAIN_ID = 56;

export const FAR_USDC = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
export const BNB_NATIVE_ASSET = "nep141:bnb.omdep.near";
export const BSC_USDC_ASSET = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near";

export const FOURMEME_MANAGER_V2 = "0x5c952063c7fc8610FFDB798152D69F0B9550762b";
export const FOURMEME_HELPER_3 = "0xF251F83e40a78868FcfA3FA4599Dad6494E46034";
export const PCS_V2_ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
export const PCS_V3_SMART_ROUTER = "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4";
export const BSC_MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

export const RELAY_ROUTER_V2 = "0x5567954cd026cebfe486062cb75848e0f1c12e58";
export const RELAY_ROUTER_V3 = "0xf5042e6ffac5a625d4e7848e0b01373d8eb9e222";

export const ALLOWED_BNB_ROUTERS: ReadonlySet<string> = new Set([
  RELAY_ROUTER_V2.toLowerCase(),
  RELAY_ROUTER_V3.toLowerCase(),
  FOURMEME_MANAGER_V2.toLowerCase(),
  PCS_V2_ROUTER.toLowerCase(),
  PCS_V3_SMART_ROUTER.toLowerCase(),
]);

export const PINNED_TDX_APP_ID = "61efc8efa1af05aded750b9ad0f7ca27e4601a3d";
export const PINNED_TDX_MRTD =
  "2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70";
export const PINNED_TDX_COMPOSE_HASH =
  "c0601ca9da2987421d33ed10e4a3f7662ef21de79d87c765b0fef650197d7a5d";
export const PINNED_TDX_RTMR0 =
  "68102e7b524af310f7b7d426ce75481e36c40f5d513a9009c046e9d37e31551f0134d954b496a3357fd61d03f07ffe96";
export const PINNED_TDX_RTMR1 =
  "21d36d7a206505748362d8d6621add7d1ffd286f9f0621a9186f78f4cf83d7534453349f8ba88e4855e43c083628c33a";
export const PINNED_TDX_RTMR2 =
  "d234c5ee806a40c0290470f72eba805ef56d002a03b671b663370d9567a4fde7e0e9b16860a12bf4c5bbafa75f5a85a6";
export const PINNED_TDX_RTMR3 =
  "5c0277be54b6b77589607c1a04ba4622ae0d119eb5af3b31504ee58b2d54c4a7b6c5ebeba80c6a168c8f8d77a96c8360";
export const PHALA_TRUST_CENTER_URL = `https://trust.phala.com/app/${PINNED_TDX_APP_ID}`;

export const BSC_PUBLIC_RPCS = [
  "https://bsc-rpc.publicnode.com",
  "https://bsc-dataseed.binance.org",
] as const;

export const BSCSCAN_TX_PREFIX = "https://bscscan.com/tx/";
export const BSCSCAN_TOKEN_PREFIX = "https://bscscan.com/token/";
export const BSCSCAN_ADDR_PREFIX = "https://bscscan.com/address/";

export const BETA_DEPOSIT_ASSETS: readonly BetaRailAssetOption[] = [
  {
    id: "bsc-bnb",
    symbol: "BNB",
    label: "BNB (BSC)",
    assetId: BNB_NATIVE_ASSET,
    decimals: 18,
    chain: "bsc",
  },
  {
    id: "bsc-usdc",
    symbol: "USDC",
    label: "USDC (BSC)",
    assetId: BSC_USDC_ASSET,
    decimals: 18,
    chain: "bsc",
  },
] as const;

export const BETA_WITHDRAW_ASSETS: readonly BetaRailAssetOption[] = [
  {
    id: "bsc-usdc",
    symbol: "USDC",
    label: "USDC (BSC)",
    assetId: BSC_USDC_ASSET,
    decimals: 18,
    chain: "bsc",
  },
  {
    id: "bsc-bnb",
    symbol: "BNB",
    label: "BNB (BSC)",
    assetId: BNB_NATIVE_ASSET,
    decimals: 18,
    chain: "bsc",
  },
] as const;
