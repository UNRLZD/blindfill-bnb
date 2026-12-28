import { useEffect, useMemo, useState } from "react";
import { type CatalogToken } from "../api.js";
import { lookupBep20Token } from "../lib/bnbLookup.js";

const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

/** A pasted BEP-20 address that is not in the catalog, looked up. Shared by the token rail and the two searches. */
export function useAddressLookup(query: string, catalog: readonly CatalogToken[]) {
  const [lookupToken, setLookupToken] = useState<CatalogToken | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const trimmedQuery = query.trim();
  const isPastedBep20 = EVM_ADDR_RE.test(trimmedQuery);
  const catalogMatchForPaste = useMemo(
    () =>
      isPastedBep20 ? catalog.find((t) => t.address.toLowerCase() === trimmedQuery.toLowerCase()) ?? null : null,
    [isPastedBep20, catalog, trimmedQuery],
  );

  useEffect(() => {
    if (!isPastedBep20 || catalogMatchForPaste) {
      setLookupToken(null);
      setLookupBusy(false);
      return;
    }
    const ctrl = new AbortController();
    setLookupBusy(true);
    void lookupBep20Token(trimmedQuery, catalog as never, ctrl.signal)
      .then((found) => {
        if (ctrl.signal.aborted) return;
        setLookupToken(found ? { ...found } : null);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLookupToken(null);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLookupBusy(false);
      });
    return () => ctrl.abort();
  }, [isPastedBep20, catalogMatchForPaste, trimmedQuery, catalog]);

  return { lookupToken, lookupBusy };
}
