import { Link } from "@tanstack/react-router";

import { WHATSAPP_DISPLAY, whatsappLink } from "@/lib/format";
import { isPayIdEnabled } from "@/lib/payments";
import { buyerPaymentLine } from "@/lib/trust-copy";

const LINKS = [
  { to: "/policies/refunds", title: "Refund policy", body: "If MTDGC cannot deliver, the payment is returned. A revealed code or a credited top-up cannot be reversed." },
  { to: "/policies/delivery", title: "Delivery", body: "Delivery follows payment verification. Contact support with your order number if it is taking longer than expected." },
  { to: "/how-it-works", title: "How ordering works", body: isPayIdEnabled() ? "Choose a product, pay the total shown at checkout, and receive it after payment is verified." : "Choose a product, pay the NPR total, and receive it after payment is verified." },
  { to: "/support", title: "Contact support", body: `WhatsApp ${WHATSAPP_DISPLAY}, or send a request on the support page.` },
] as const;

export function BuyerProtection() {
  const wa = whatsappLink();
  return (
    <section className="mx-auto max-w-6xl px-4 py-8" aria-labelledby="buyer-protection">
      <h2 id="buyer-protection" className="font-display text-[17px] font-medium md:text-2xl">Buyer protection</h2>
      <p className="mt-2 max-w-[68ch] text-sm text-foreground/80">
        {buyerPaymentLine(isPayIdEnabled())} MTDGC does not take card numbers on this website, and it does not ask for your password, one-time code or payment PIN.
      </p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {LINKS.map((item) => (
          <li key={item.to} className="rounded-2xl border border-border bg-card p-4">
            <Link to={item.to} className="inline-flex min-h-11 items-center font-display text-sm font-medium text-primary">{item.title}</Link>
            <p className="mt-1 text-sm text-muted-foreground">{item.body}</p>
          </li>
        ))}
      </ul>
      {wa && (
        <p className="mt-3 text-sm">
          <a href={wa} className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" target="_blank" rel="noopener noreferrer">Message support on WhatsApp</a>
        </p>
      )}
    </section>
  );
}
