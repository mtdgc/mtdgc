import { Link } from "@tanstack/react-router";

import { Wordmark } from "@/components/brand/wordmark";
import { PaymentsRow } from "@/components/trust-band";
import { ResellerNotice } from "@/components/reseller-notice";
import { BRAND_DESCRIPTION } from "@/lib/brand";
import { SUPPORT_MESSAGE, WHATSAPP_DISPLAY, whatsappLink } from "@/lib/format";
import { useLinkableGuides } from "@/lib/linkable-guides";
import { dealsListed } from "@/lib/pricing";
import { copyrightYear } from "@/lib/datetime";

const GROUPS: { title: string; links: { to: string; label: string }[] }[] = [
  {
    title: "Shop",
    links: [
      { to: "/categories/software", label: "Software" },
      { to: "/categories/subscriptions", label: "Subscriptions" },
      // Deals only appears once a real previous price is published.
      ...(dealsListed() ? [{ to: "/deals", label: "Deals" }] : []),
      { to: "/categories/gift-cards", label: "Gift cards" },
      { to: "/categories/game-top-ups", label: "Game top-ups" },
      { to: "/catalog", label: "Full catalog" },
      { to: "/track-order", label: "Track an order" },
      { to: "/account", label: "Your account" },
    ],
  },
  {
    title: "Company",
    links: [
      { to: "/about", label: "About MTDGC" },
      { to: "/how-it-works", label: "How delivery works" },
      { to: "/guides", label: "Guides" },
      { to: "/faq", label: "FAQ" },
      { to: "/support", label: "Support" },
    ],
  },
  {
    title: "Policies",
    links: [
      { to: "/policies/refunds", label: "Refund policy" },
      { to: "/policies/delivery", label: "Delivery policy" },
      { to: "/policies/privacy", label: "Privacy" },
      { to: "/policies/terms", label: "Terms of service" },
    ],
  },
];

/** Footer groups, with buying guides from live availability (see useLinkableGuides). */
function useFooterGroups() {
  const guides = useLinkableGuides();
  const guideGroup = { title: "Guides", links: guides.map((landing) => ({ to: `/guides/${landing.slug}`, label: landing.h1 })) };
  return [GROUPS[0]!, ...(guideGroup.links.length ? [guideGroup] : []), ...GROUPS.slice(1)];
}

export function SiteFooter() {
  const groups = useFooterGroups();
  return (
    <footer className="border-t border-border bg-panel print:hidden">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="grid gap-8 md:grid-cols-[1.2fr_repeat(4,0.6fr)]">
          <div>
            <Wordmark size="lg" />
            <p className="mt-2 max-w-[46ch] text-xs text-muted-foreground">
              {BRAND_DESCRIPTION}
            </p>
            <ResellerNotice className="mt-2" />
            <p className="mt-3 text-xs text-muted-foreground">
              MTDGC will never ask for your password, OTP or payment PIN.
            </p>
          </div>

          {groups.map((group) => (
            <nav key={group.title} aria-label={group.title}>
              <h2 className="font-display text-xs uppercase tracking-[0.12em] text-muted-foreground">{group.title}</h2>
              <ul className="mt-3 space-y-2">
                {group.links.map((link) => (
                  <li key={link.to}>
                    <Link to={link.to} className="font-display text-sm text-foreground/80 hover:text-primary">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <PaymentsRow className="mt-8" />

        <div className="mt-6 flex flex-col gap-2 border-t border-border pt-5 text-xs text-muted-foreground md:flex-row md:items-center md:justify-between">
          <p>© {copyrightYear()} MTDGC, Matrix Digital Goods &amp; Commerce.</p>
          {whatsappLink() && (
            <a href={whatsappLink(SUPPORT_MESSAGE)!} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp support ${WHATSAPP_DISPLAY} (opens in a new tab)`} className="inline-flex min-h-11 items-center font-display font-medium text-foreground">
              WhatsApp support: {WHATSAPP_DISPLAY}
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
