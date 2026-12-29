import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronUp, Copy, Eye, EyeOff, Terminal, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
const BLINDFILL_SDK_VERSION = "latest";

export type DockTarget = "agent" | "cli";
export type DockScope = "verify" | "trade";

export const DOCK_TITLE = "Verify and trade with AI agents or the CLI";
export const DOCK_COMPACT_TITLE = "AI / CLI";
export const DOCK_FOOTER_CAPTION = "Verifies the Intel TDX enclave & live BNB quote on solver.unrealized.trade.";
export const DEFAULT_INVITE_PLACEHOLDER = "YOUR_INVITE_CODE";
export const DEFAULT_ROOT_PLACEHOLDER = "YOUR_DEMO_ROOT_HEX";
export const MASKED_SECRET_VALUE = "••••••••";

const SAFE_CLI_ARG_RE = /^[A-Za-z0-9._:@/][A-Za-z0-9._:@/-]*$/;

function formatCliArg(value: string): string {
  if (
    value === DEFAULT_INVITE_PLACEHOLDER ||
    value === DEFAULT_ROOT_PLACEHOLDER ||
    value === MASKED_SECRET_VALUE ||
    SAFE_CLI_ARG_RE.test(value)
  ) {
    return value;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export interface AgentCliSnippetOptions {
  readonly target: DockTarget;
  readonly scope: DockScope;
  readonly inviteCode?: string;
  readonly disposableRootHex?: string;
  readonly isBetaSession?: boolean;
  readonly maskSecrets?: boolean;
  readonly viaNym?: boolean;
}

export function buildAgentCliSnippet(opts: AgentCliSnippetOptions): string {
  const trimmedCode = opts.inviteCode?.trim() ?? "";
  // Never embed or copy a self-funded Private Beta root key into AI/CLI snippets
  const trimmedRoot = opts.isBetaSession ? "" : opts.disposableRootHex?.trim() ?? "";

  const displayCode =
    opts.maskSecrets && trimmedCode
      ? MASKED_SECRET_VALUE
      : formatCliArg(trimmedCode || DEFAULT_INVITE_PLACEHOLDER);

  const rootFallback = opts.isBetaSession ? "YOUR_BETA_ROOT_HEX" : DEFAULT_ROOT_PLACEHOLDER;
  const displayRoot =
    opts.maskSecrets && trimmedRoot
      ? MASKED_SECRET_VALUE
      : formatCliArg(trimmedRoot || rootFallback);

  const nymCmdPrefix = opts.viaNym
    ? `npx -y -p @nymproject/mix-fetch@3.1.2 -p @unrlzd/blindfill@${BLINDFILL_SDK_VERSION} blindfill`
    : `npx -y @unrlzd/blindfill@${BLINDFILL_SDK_VERSION}`;
  const nymFlag = opts.viaNym ? " --nym" : "";
  const nymDesc = opts.viaNym
    ? " over the 3-hop Nym Mixnet (fail-closed, zero clearnet fallback)"
    : "";

  if (opts.target === "agent" && opts.scope === "verify") {
    return [
      "Run:",
      `${nymCmdPrefix} --chain=bnb --code=${displayCode}${nymFlag} --dry --json`,
      `Confirm the sealed Intel TDX enclave quote matches pinned measurements on solver.unrealized.trade${nymDesc}, verify a real $1 BNB Chain mainnet quote with $0 spent, and report the output.`,
    ].join("\n");
  }

  if (opts.target === "agent" && opts.scope === "trade") {
    return [
      "Run:",
      `BLINDFILL_DEMO_ROOT=${displayRoot} ${nymCmdPrefix} --chain=bnb --code=${displayCode}${nymFlag} --json`,
      `Verify the sealed Intel TDX enclave quote matches pinned measurements on solver.unrealized.trade${nymDesc}, run a $1 private BNB Chain (Four.meme / PancakeSwap) buy and reverse sell back to private USDC on this disposable $5 demo session, and share the BscScan explorer links.`,
    ].join("\n");
  }

  if (opts.target === "cli" && opts.scope === "verify") {
    return `${nymCmdPrefix} --chain=bnb --code=${displayCode}${nymFlag} --dry --json`;
  }

  return `BLINDFILL_DEMO_ROOT=${displayRoot} ${nymCmdPrefix} --chain=bnb --code=${displayCode}${nymFlag} --json`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy selection copy
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export interface AgentCliDockProps {
  readonly inviteCode?: string;
  readonly disposableRootHex?: string;
  readonly isBetaSession?: boolean;
}

export function AgentCliDock({ inviteCode, disposableRootHex, isBetaSession }: AgentCliDockProps) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<DockTarget>("agent");
  const [scope, setScope] = useState<DockScope>("verify");
  const [viaNym, setViaNym] = useState(false);
  const [masked, setMasked] = useState(false);
  const [copied, setCopied] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopied = useCallback(() => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    setCopied(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const node = e.target as Node | null;
      if (node && rootRef.current && !rootRef.current.contains(node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const handleTargetChange = (next: DockTarget) => {
    setTarget(next);
    clearCopied();
  };

  const handleScopeChange = (next: DockScope) => {
    setScope(next);
    setMasked(next === "trade");
    clearCopied();
  };

  const displaySnippet = useMemo(
    () =>
      buildAgentCliSnippet({
        target,
        scope,
        inviteCode,
        disposableRootHex,
        isBetaSession,
        maskSecrets: masked,
        viaNym,
      }),
    [target, scope, inviteCode, disposableRootHex, isBetaSession, masked, viaNym],
  );

  const rawSnippet = useMemo(
    () =>
      buildAgentCliSnippet({
        target,
        scope,
        inviteCode,
        disposableRootHex,
        isBetaSession,
        maskSecrets: false,
        viaNym,
      }),
    [target, scope, inviteCode, disposableRootHex, isBetaSession, viaNym],
  );

  const hasMaskTarget = Boolean(
    inviteCode?.trim() || (!isBetaSession && scope === "trade" && disposableRootHex?.trim()),
  );

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(rawSnippet);
    if (!ok) {
      toast.error("Copy failed. Select the text and copy manually.");
      return;
    }
    clearCopied();
    setCopied(true);
    toast.success(target === "agent" ? "AI agent prompt copied" : "CLI command copied", {
      description:
        scope === "verify"
          ? "Zero-spend sealed enclave and quote check"
          : isBetaSession
            ? "Self-funded beta root is withheld (fill YOUR_BETA_ROOT_HEX locally)"
            : "Includes your disposable $5 demo session key",
    });
    copiedTimerRef.current = setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1800);
  };

  const statusText =
    scope === "verify"
      ? "Verify the enclave and quote for $0"
      : isBetaSession
        ? "Self-funded beta root is never copied into prompts"
        : "Includes disposable $5 demo key";

  const copyLabel = copied ? "Copied" : target === "agent" ? "Copy Prompt" : "Copy Command";

  return (
    <div
      ref={rootRef}
      className={`agent-dock-root ${open ? "is-open" : ""}`}
      data-testid="agent-cli-dock"
    >
      <AnimatePresence>
        {open && (
          <motion.section
            id="agent-cli-console"
            className="agent-dock-console"
            role="dialog"
            aria-label={DOCK_TITLE}
            data-testid="agent-cli-console"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985 }}
            transition={{ type: "spring", stiffness: 460, damping: 34 }}
          >
            <header className="agent-dock-head">
              <h2 className="agent-dock-head-title">{DOCK_TITLE}</h2>
              <button
                type="button"
                className="agent-dock-close"
                ref={closeRef}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus({ preventScroll: true });
                }}
                aria-label="Close AI and CLI command console"
              >
                <X size={14} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </header>

            <div className="agent-dock-body">
              <div className="agent-dock-controls">
                <div
                  className="agent-dock-seg agent-dock-seg-target"
                  role="tablist"
                  aria-label="Snippet format"
                >
                  {(
                    [
                      { id: "agent", label: "AI Agent Prompt" },
                      { id: "cli", label: "CLI Command" },
                    ] as const
                  ).map((item) => {
                    const active = target === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`agent-dock-seg-btn ${active ? "active" : ""}`}
                        onClick={() => handleTargetChange(item.id)}
                      >
                        {active && (
                          <motion.span
                            layoutId="unrlzd-dock-target-pill"
                            className="agent-dock-seg-pill"
                            transition={{ type: "spring", stiffness: 520, damping: 38 }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="agent-dock-seg-fg">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  className="agent-dock-seg agent-dock-seg-scope"
                  role="tablist"
                  aria-label="Execution scope"
                >
                  {(
                    [
                      { id: "verify", label: "Verify ($0)" },
                      { id: "trade", label: "Trade ($1)" },
                    ] as const
                  ).map((item) => {
                    const active = scope === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`agent-dock-seg-btn num ${active ? "active" : ""}`}
                        onClick={() => handleScopeChange(item.id)}
                      >
                        {active && (
                          <motion.span
                            layoutId="unrlzd-dock-scope-pill"
                            className="agent-dock-seg-pill"
                            transition={{ type: "spring", stiffness: 520, damping: 38 }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="agent-dock-seg-fg">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-pressed={viaNym}
                  className={`agent-dock-nym-toggle num ${viaNym ? "active" : ""}`}
                  data-testid="agent-dock-nym-toggle"
                  title="Append --nym to route CLI & agent traffic through Nym 3-hop Mixnet"
                  onClick={() => {
                    setViaNym((v) => !v);
                    clearCopied();
                  }}
                >
                  <img
                    src="/logos/nym.svg"
                    alt=""
                    width={14}
                    height={14}
                    className={`agent-dock-nym-ico${viaNym ? " is-on" : ""}`}
                    aria-hidden="true"
                  />
                  <span>Via Nym Mixnet</span>
                </button>
              </div>

              <div className="agent-dock-codebox">
                <div className="agent-dock-codebar">
                  <span
                    className={`agent-dock-status ${scope === "trade" ? "is-trade" : ""}`}
                    data-testid="agent-dock-status"
                  >
                    {statusText}
                  </span>
                  {hasMaskTarget && (
                    <button
                      type="button"
                      className="agent-dock-mask-btn num"
                      onClick={() => setMasked((m) => !m)}
                      aria-pressed={masked}
                      aria-label={masked ? "Show session credentials" : "Mask session credentials"}
                      data-testid="agent-dock-mask-toggle"
                    >
                      {masked ? (
                        <>
                          <Eye size={12} strokeWidth={2} aria-hidden="true" />
                          <span>Show</span>
                        </>
                      ) : (
                        <>
                          <EyeOff size={12} strokeWidth={2} aria-hidden="true" />
                          <span>Mask</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <pre className="agent-dock-pre num" data-testid="agent-dock-snippet">
                  <code>{displaySnippet}</code>
                </pre>
              </div>

              <div className="agent-dock-actions">
                <p className="agent-dock-caption">
                  {viaNym
                    ? "Routes this CLI's network requests through Nym 3-hop Mixnet (requires @nymproject/mix-fetch)."
                    : DOCK_FOOTER_CAPTION}
                </p>
                <button
                  type="button"
                  className={`agent-dock-copy-btn ${copied ? "is-copied" : ""}`}
                  onClick={() => void handleCopy()}
                  data-testid="agent-dock-copy"
                >
                  {copied ? (
                    <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                  ) : (
                    <Copy size={13} strokeWidth={2.1} aria-hidden="true" />
                  )}
                  <span>{copyLabel}</span>
                </button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <button
        type="button"
        className={`agent-dock-trigger ${open ? "is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        ref={triggerRef}
        title={DOCK_TITLE}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="agent-cli-console"
        data-testid="agent-dock-trigger"
      >
        <Terminal size={13} strokeWidth={2.2} aria-hidden="true" />
        <span className="agent-dock-trigger-compact num">{DOCK_COMPACT_TITLE}</span>
        <ChevronUp
          size={14}
          strokeWidth={2.1}
          className={`agent-dock-chevron ${open ? "is-open" : ""}`}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
