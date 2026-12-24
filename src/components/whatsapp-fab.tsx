import { useRouterState } from "@tanstack/react-router";
import { MessageCircle } from "lucide-react";

import { SUPPORT_MESSAGE, whatsappLink } from "@/lib/format";

/** Floating WhatsApp support button. Support only; ordering and payment stay on the site. */
export function WhatsAppFab() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const href = whatsappLink(SUPPORT_MESSAGE);
  // Checkout has its own sticky action bar. The Support page already leads with a prominent
  // "Message MTDGC on WhatsApp" button, so a second floating copy is left out there.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (!href || path === "/checkout" || path === "/support" || pathname.startsWith("/admin")) return null;
  // Product pages: sit above the two-row sticky buy bar (~92px) on phones so it never covers the bar or Buy now.
  const onProduct = pathname.startsWith("/products/") && pathname.length > "/products/".length;
  const bottom = onProduct ? "bottom-[calc(104px+env(safe-area-inset-bottom))]" : "bottom-[calc(84px+env(safe-area-inset-bottom))]";
  // Icon-only at a fixed 48px size from the first paint. The button used to start with a visible
  // "Support" label and collapse to the icon after 4 seconds, and that width change shifted the
  // button on every page load (layout shift). The accessible name carries the label instead.
  return (
    <a
      data-whatsapp-fab
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Message MTDGC support on WhatsApp (opens in a new tab)"
      className={`fixed ${bottom} right-3 z-40 inline-flex size-12 items-center justify-center rounded-full border border-primary/40 bg-card/95 text-primary shadow-lg shadow-black/50 backdrop-blur hover:border-primary md:bottom-6 md:right-6 print:hidden`}
    >
      <MessageCircle className="size-5 shrink-0" aria-hidden="true" />
    </a>
  );
}
