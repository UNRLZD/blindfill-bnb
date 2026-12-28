/**
 * For a visitor who is not signed in: one private buy we made on BNB Chain, as the chain has it. Every value here is in
 * its public BscScan receipt; the time is the one published in the README. The replay runs the app's own trade notice for
 * as long as that trade took, and says it is a replay.
 */
import { useEffect, useState } from "react";
import { ExternalLink, Play } from "lucide-react";
import { shortAddr } from "../mvp/format.js";
import { Redact } from "./Redact.js";

export const MAINNET_BUY = {
  symbol: "BLIQ",
  venue: "Four.meme",
  contract: "0xb64228ebe88e610e7ae284c04ee0803e53dcffff",
  qty: "189,644 BLIQ",
  paid: "0.002197 BNB",
  wallet: "0x775032fbec07f16d92235df7e7bd20be83e03702",
  url: "https://bscscan.com/tx/0xe570401af2326cbe92b33851eb21d8fa684d8b0b23d5ffa10c8bfb58aaf5d2ca",
  day: "19 Dec 2026",
  ms: 5630,
} as const;

export function MainnetBuy(props: { readonly onReplay?: () => void; readonly onOpenProof?: () => void }) {
  // the buyer is readable for a moment, then goes
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setHidden(true), 1400);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="mb" data-testid="mainnet-buy">
      <div className="mb-head">
        <h2>
          A private buy on BscScan
          <small>Made by us, {MAINNET_BUY.day}</small>
        </h2>
        <a href={MAINNET_BUY.url} target="_blank" rel="noopener noreferrer" aria-label="Open the receipt on BscScan">
          <ExternalLink size={15} />
        </a>
      </div>
      <dl>
        <div>
          <dt>Token</dt>
          <dd>
            <img src="/logos/fourmeme.png" alt="Four.meme" width={16} height={16} />
            {MAINNET_BUY.qty}
          </dd>
        </div>
        <div>
          <dt>Paid</dt>
          <dd>{MAINNET_BUY.paid}</dd>
        </div>
        <div>
          <dt>Receiving address</dt>
          <dd>{shortAddr(MAINNET_BUY.wallet, 5, 4)}</dd>
        </div>
        <div>
          <dt>Buyer</dt>
          <dd>
            <Redact text="Our account" hidden={hidden} />
          </dd>
        </div>
      </dl>
      <div className="mb-foot">
        <button type="button" data-testid="mainnet-buy-replay" onClick={props.onReplay}>
          <Play size={13} fill="currentColor" aria-hidden="true" />
          Replay the buy
        </button>
        <button type="button" onClick={props.onOpenProof}>
          Who saw it?
        </button>
      </div>
    </div>
  );
}
