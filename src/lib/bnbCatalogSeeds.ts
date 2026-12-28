// Verified live BSC token addresses used to enrich the BNB Markets sidebar
// with Flap (graduated to PancakeSwap) and liquid PancakeSwap memecoins.
// Live prices, volumes, market caps, and icons are always fetched live from DexScreener.

export const VERIFIED_FLAP_ADDRS: readonly string[] = [
  "0x5384d176485abf7bfa98c97092771c6db24e7777", // 善绵绵
  "0x83f0653b69069db15dff55cf2598b08021487777", // Marvin
  "0xc1712b695b8db171207735beea4f9896f03a7777", // 币安不打羊
  "0xc233b25a67bbe5978ef7de5a5c74129f78ce7777", // 祥绵绵
  "0x72eff1574f9042adaea5a9832a182735fcd97777", // 幸运羊
  "0xdc3da7e643bd61b662875858dbb5c0f7a01f7777", // 我羊你啊
  "0xd7ccd29b6fd1464edb425f24b01115556e737777", // sauce
  "0x435d3b5ae24181a5a0423c7c22ccdb0e66967777", // ALM
  "0x1143b5f1519658091c77284bf22e32e2503d7777", // SPACESHEEP
  "0xa17df9706f3be0ae1bd3c90003f279d124577777", // TeslaSI
];

export const VERIFIED_PCS_MEME_ADDRS: readonly string[] = [
  "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82", // CAKE
  "0x000ae314e2a2172a039b26378814c252734f556a", // ASTER
  "0xfb5b838b6cfeedc2873ab27866079ac55363d37e", // FLOKI
  "0xc748673057861a797275cd8a068abb95a902e8de", // BabyDoge
  "0x0df0587216a4a1bb7d5082fdc491d93d2dd4b413", // Cheems
  "0x5c85d6c6825ab4032337f11ee92a72df936b46f6", // mubarak
  "0xcaae2a2f939f51d97cdfa9a86e79e3f085b799f3", // TUT
  "0xd5eaaac47bd1993d661bc087e15dfb079a7f3c19", // KOMA
  "0x997a58129890bbda032231a52ed1ddc845fc18e1", // SIREN
  "0x86bb94ddd16efc8bc58e6b056e8df71d9e666429", // TST
  "0x5b73a93b4e5e4f1fd27d8b3f8c97d69908b5e284", // FORM
];

export const VERIFIED_FLAP_ADDR_SET: ReadonlySet<string> = new Set(VERIFIED_FLAP_ADDRS);

// Verified static CDN icons for live Four.meme bonding-curve tokens whose origin API
// blocks Cloudflare Edge worker IPs; live prices and curve progress still stream from
// solver.unrealized.trade and CoinGecko Pro.
export const VERIFIED_FOURMEME_ICON_FALLBACKS: Readonly<Record<string, string>> = {
  "0xb64228ebe88e610e7ae284c04ee0803e53dcffff": "https://static.four.meme/market/1216YyJoKTeNMW.jpeg", // BLIQ
  "0x954fba3c3be9b63238c5f9ccb415d5bd254dffff": "https://cdn.dexscreener.com/cms/images/D_T_pAgowlgt5CDE?width=800&height=800&quality=95&format=auto", // UP
  "0x0e3af0327c502ccc641d8161f244abd0f9f0ffff": "https://cdn.dexscreener.com/cms/images/IXveRqs6p9hk8o7d?width=800&height=800&quality=95&format=auto", // RUIHUI
  "0x8e20385cce1c4de1d7efcbd99ad5475bf656ffff": "https://cdn.dexscreener.com/cms/images/6ZfN8j5aSHkWR_H5?width=800&height=800&quality=95&format=auto", // 2027 Coin
  "0xf88e0a4525dcc555d79fb4d8b19471f4376dffff": "https://static.four.meme/market/1220bTVU0gyTaf.png", // luna
  "0x649815c9458b0050d33c4eb01f44368ff30dffff": "https://static.four.meme/market/1220lP6jTZ5VQk.jpg", // 善绵绵
  "0x319b817262d864e746b2c04ddfe31a5966a5ffff": "https://static.four.meme/market/1220PZAneEpdNc.png", // luna
  "0x5780d14b2a352eeb8c158f19dc8c72d165144444": "https://static.four.meme/market/1220geRTumMWDp.jpeg", // Facai
  "0x2e27e02670ffa8d0e6d13921c02468b2b011ffff": "https://static.four.meme/market/1220CS3VtwSKVN.jpg", // 祥绵绵
};
