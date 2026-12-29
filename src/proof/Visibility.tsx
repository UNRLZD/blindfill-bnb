/**
 * One trade as each party sees it. What a party can't see turns to dots. Who sees what follows the README and the threat
 * model as they are today: the public chain sees the solver buy and send the token to a new address; the solver handles
 * the whole trade inside its enclave, and a wallet scan goes through it too; NEAR Intents, its screening and the 1Click
 * relay see the payment; the public nodes answer the solver, so a scan gives them the addresses but not the IP.
 */
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { PositionRecord } from "../api.js";
import { shortAddr } from "../mvp/format.js";
import { MAINNET_BUY } from "./MainnetBuy.js";
import { Redact } from "./Redact.js";

type Field = "trader" | "cash" | "token" | "amount" | "wallet" | "time" | "others" | "ip";

const FIELDS: readonly (readonly [Field, string])[] = [
  ["trader", "Trader"],
  ["cash", "Private cash"],
  ["token", "Token"],
  ["amount", "Amount"],
  ["wallet", "Receiving address"],
  ["time", "Time"],
  ["others", "Other wallets"],
  ["ip", "IP address"],
];
const ONCHAIN: readonly Field[] = ["token", "amount", "wallet", "time"];

export function buildParties(nymActive: boolean, nymExitIp: string | null | undefined): readonly { name: string; sees: readonly Field[]; note: string }[] {
  const allFields = FIELDS.map(([f]) => f);
  const solverSees = nymActive ? allFields.filter((f) => f !== "ip") : allFields;
  const solverNote = nymActive
    ? `Runs the trade in its sealed enclave. Requests sent while Nym 3-hop mixnet is active hide your IP${nymExitIp ? ` (Exit ${nymExitIp})` : ""}.`
    : "Runs the trade, and a wallet scan, in its sealed enclave. Turn on Nym Mixnet in the header to hide your IP from the solver too.";
  const publicNodesNote = nymActive
    ? "They answer the Nym exit gateway or solver. Neither sees your real IP."
    : "They answer the solver. A wallet scan gives them your addresses, not your IP.";
  return [
    { name: "You", sees: allFields, note: "The complete record, held on this device." },
    { name: "Public blockchain", sees: ONCHAIN, note: "The solver buys the token and sends it to an address with no history." },
    { name: "Solver", sees: solverSees, note: solverNote },
    {
      name: "NEAR Intents",
      sees: ["trader", "cash", "amount", "time"],
      note: "Its private shard, its screening and the 1Click relay see the payment, not the token or the address.",
    },
    { name: "Public nodes", sees: [...ONCHAIN, "others"], note: publicNodesNote },
  ];
}

export interface ProofTrade {
  /** nobody is signed in: null, and the window shows an example */
  readonly farAccountId: string | null;
  readonly farUsdc: number | null;
  readonly positions: readonly PositionRecord[];
}

function valuesOf(t: ProofTrade): { real: PositionRecord | null; url: string; values: Record<Field, string> } {
  const real = t.positions[0] ?? null;
  // before a first trade of your own: the buy we published
  if (!real || t.farAccountId === null)
    return {
      real: null,
      url: MAINNET_BUY.url,
      values: {
        trader: "Our account",
        cash: "Our balance",
        token: MAINNET_BUY.symbol,
        amount: MAINNET_BUY.paid,
        wallet: shortAddr(MAINNET_BUY.wallet, 5, 4),
        time: MAINNET_BUY.day,
        others: "Our wallets",
        ip: "Our IP",
      },
    };
  const others = Math.max(0, new Set(t.positions.map((p) => p.walletAddressW)).size - 1);
  return {
    real,
    url: real.buyExplorerUrl,
    values: {
      trader: shortAddr(t.farAccountId, 6, 4),
      cash: t.farUsdc === null ? "--" : `$${t.farUsdc.toFixed(2)}`,
      token: real.tokenSymbol,
      amount: `$${(real.initialUsdSpent ?? real.usdSpent).toFixed(2)}`,
      wallet: shortAddr(real.walletAddressW, 5, 4),
      time: new Date(real.openedAtMs ?? Date.now()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
      others: others === 0 ? "None" : `${others} ${others === 1 ? "wallet" : "wallets"}`,
      ip: "Your IP",
    },
  };
}

export function Visibility({
  trade,
  nymActive = false,
  nymExitIp = null,
}: {
  trade: ProofTrade;
  nymActive?: boolean;
  nymExitIp?: string | null;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  // it opens on your own record and turns to the public's by itself, unless one was picked
  useEffect(() => {
    if (picked !== null) return;
    const id = setTimeout(() => setAt(1), 1100);
    return () => clearTimeout(id);
  }, [picked]);
  const parties = buildParties(nymActive, nymExitIp);
  const party = parties[at]!;
  const { real, url, values } = valuesOf(trade);

  return (
    <div className="proof-seen">
      <div className="proof-parties" role="radiogroup" aria-label="View the trade as">
        {parties.map((p, i) => (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={i === at}
            data-testid={`proof-as-${i}`}
            onClick={() => {
              setPicked(i);
              setAt(i);
            }}
          >
            {i === 0 && !real ? "Buyer" : p.name}
          </button>
        ))}
      </div>
      <div className="proof-record" data-testid="proof-record">
        <dl>
          {FIELDS.map(([f, name], i) => {
            const hidden = !party.sees.includes(f);
            return (
              <div key={f}>
                <dt>{name}</dt>
                <dd>
                  <Redact text={values[f]} hidden={hidden} delay={i * 45}>
                    {f === "wallet" ? (
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        {values.wallet}
                        <ExternalLink size={13} />
                      </a>
                    ) : undefined}
                  </Redact>
                </dd>
              </div>
            );
          })}
        </dl>
        <p>
          <span key={party.name}>{at === 0 && !real ? "The complete record, held on the buyer's device." : party.note}</span>
          <small>{real ? "Latest trade" : "Our mainnet buy"}</small>
        </p>
      </div>
    </div>
  );
}
