import { useEffect, useState } from "react";
import type { AttestationReport } from "@unrlzd/blindfill";
import { allChecksOk, inspect, type Report } from "../proof/report.js";

export interface VerifiedAttestationState {
  readonly report: Report | null;
  readonly checking: boolean;
  /** True ONLY when the real Intel-root DCAP quote signature chain, debug flags, pins, and bound keys ALL pass. */
  readonly verified: boolean;
  /** Human-readable reason when verification fails. */
  readonly failureReason: string | null;
}

const CHECK_FAILURE_LABELS: ReadonlyArray<readonly [keyof Report["ok"], string]> = [
  ["chip", "Hardware signature invalid"],
  ["closed", "Debug mode enabled"],
  ["code", "Running code or release pin mismatch"],
  ["keys", "Bound key hash mismatch"],
];

export function summarizeAttestationFailure(report: Report | null, hasQuote: boolean): string | null {
  if (!hasQuote) return "Missing raw DCAP quote";
  if (!report) return "Quote unreadable";
  for (const [id, label] of CHECK_FAILURE_LABELS) {
    if (!report.ok[id]) return label;
  }
  return null;
}

/**
 * Single shared cryptographic attestation hook used across MvpTerminal,
 * ZeroCustodyInspector, SdkPreviewTab, and ProofWindow so zero unsigned badges exist.
 */
export function useVerifiedAttestation(
  attestation: AttestationReport | null | undefined,
): VerifiedAttestationState {
  const [state, setState] = useState<{
    source: AttestationReport | null | undefined;
    report: Report | null;
    checking: boolean;
  }>({ source: undefined, report: null, checking: Boolean(attestation) });

  useEffect(() => {
    let live = true;
    if (!attestation) {
      setState({ source: attestation, report: null, checking: false });
      return;
    }
    setState({ source: attestation, report: null, checking: true });
    inspect(attestation)
      .then((report) => {
        if (live) setState({ source: attestation, report, checking: false });
      })
      .catch(() => {
        if (live) setState({ source: attestation, report: null, checking: false });
      });
    return () => {
      live = false;
    };
  }, [attestation]);

  const checking = Boolean(attestation) && (state.source !== attestation || state.checking);
  const report = state.source === attestation ? state.report : null;
  const verified = Boolean(attestation && !checking && allChecksOk(report));
  const failureReason =
    !attestation || checking || verified
      ? null
      : summarizeAttestationFailure(report, Boolean(attestation.rawQuoteHex));

  return { report, checking, verified, failureReason };
}
