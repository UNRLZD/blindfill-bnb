import { BackdropButton } from "../look/Glass.js";

export interface UnrlzdFooterLink {
  readonly id: "docs" | "twitter" | "github" | "threat-model" | "whats-new" | "contact";
  readonly label: string;
  readonly href: string;
  readonly external: boolean;
}

export const UNRLZD_FOOTER_LINKS: readonly UnrlzdFooterLink[] = [
  { id: "docs", label: "Docs", href: "https://docs.unrealized.trade/blindfill/", external: true },
  { id: "twitter", label: "X", href: "https://x.com/UNRLZDtrade", external: true },
  { id: "github", label: "GitHub", href: "https://github.com/UNRLZD/blindfill-bnb", external: true },
  {
    id: "threat-model",
    label: "Threat Model",
    href: "https://github.com/UNRLZD/blindfill-bnb/blob/main/THREAT_MODEL.md",
    external: true,
  },
  {
    id: "whats-new",
    label: "What's New",
    href: "https://github.com/UNRLZD/blindfill-bnb/blob/main/WHAT_IS_NEW.md",
    external: true,
  },
  { id: "contact", label: "Contact", href: "https://t.me/cudam321", external: true },
];

export function FooterLinks(props: {
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <nav
      className={props.className ?? "mvp-footer-links"}
      aria-label="UNRLZD links"
      data-testid={props.testId}
    >
      {UNRLZD_FOOTER_LINKS.map((link) => (
        <a
          key={link.id}
          href={link.href}
          target={link.external ? "_blank" : undefined}
          rel={link.external ? "noopener noreferrer" : undefined}
          data-testid={props.testId ? `${props.testId}-${link.id}` : undefined}
        >
          {link.label}
        </a>
      ))}
      <BackdropButton />
    </nav>
  );
}
