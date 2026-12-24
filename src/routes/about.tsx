import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { BuyerProtection } from "@/components/buyer-protection";
import { PageHero } from "@/components/sections/page-hero";
import { ResellerNotice } from "@/components/reseller-notice";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { BRAND_DESCRIPTION, BRAND_FULL_NAME, BRAND_NAME, BRAND_TAGLINE, organizationJson } from "@/lib/brand";
import { SITE_URL, WHATSAPP_DISPLAY, whatsappLink } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";
import { isPayIdEnabled } from "@/lib/payments";
import { GIFT_NOT_REMITTANCE, marketJourneyCopy, marketPricingLine } from "@/lib/trust-copy";

/** About-page description, distinct from the home page description. Uses only facts stated on the page. */
const ABOUT_DESCRIPTION =
  "About MTDGC, Matrix Digital Goods & Commerce: an independent reseller of game top-ups and gift cards for customers in Nepal and Australia, with " +
  (isPayIdEnabled() ? "NPR or AUD checkout" : "NPR checkout") +
  ", payment verification before delivery, and support on WhatsApp.";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: `About ${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { name: "description", content: ABOUT_DESCRIPTION },
      { property: "og:title", content: `About ${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { property: "og:description", content: ABOUT_DESCRIPTION },
      { name: "twitter:title", content: `About ${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { name: "twitter:description", content: ABOUT_DESCRIPTION },
      { property: "og:url", content: `${SITE_URL}/about` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
    ],
    links: canonicalLinks(`${SITE_URL}/about`),
    scripts: [
      pageLd("AboutPage", `About ${BRAND_NAME}`, "/about", ABOUT_DESCRIPTION, { mainEntity: organizationJson() }),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "About", path: "/about" }]),
    ],
  }),
  component: AboutPage,
});

function AboutPage() {
  const supportUrl = whatsappLink();
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-8 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "About" }]} />
        <PageHero eyebrow={BRAND_FULL_NAME} title={BRAND_NAME} intro={BRAND_TAGLINE} />

        <section className="mt-6 space-y-4 text-sm leading-relaxed text-foreground/85">
          <p>
            {BRAND_DESCRIPTION}
          </p>
          <p>
            {isPayIdEnabled()
              ? "You order on this website. Each listing shows the pack, the region and the details we need from you. Checkout gives you an order number and the total to pay: NPR orders are paid by QR code or bank transfer, and AUD orders by PayID. You upload your payment confirmation, and the top-up or code is delivered after payment is verified."
              : "You order on this website. Each listing shows the pack, the region and the details we need from you. Checkout gives you an order number and the NPR total. You pay that total by QR code or bank transfer, upload your payment confirmation, and the top-up or code is delivered after payment is verified."}
          </p>
          <p>
            {marketPricingLine(isPayIdEnabled())}
          </p>
          <p>
            {BRAND_NAME} serves customers in Nepal and Australia from this store. Support is on WhatsApp at {WHATSAPP_DISPLAY} and on the support page. Have your order number ready and the team will pick up the order from there.
          </p>
        </section>

        <ResellerNotice className="mt-4" />

        <section className="mt-10" aria-labelledby="order-options">
          <h2 id="order-options" className="font-display text-lg font-medium">Ways to order</h2>
          <p className="mt-2 text-sm text-foreground/85">Checkout offers three order options. Each order is paid in one currency.</p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            {marketJourneyCopy(isPayIdEnabled()).map((journey) => (
              <div key={journey.title} className="rounded-2xl border border-border bg-card p-4">
                <dt className="font-display text-sm font-medium">{journey.title}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{journey.body}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-foreground/85">{GIFT_NOT_REMITTANCE}</p>
        </section>

        <section className="mt-10" aria-labelledby="what-we-sell">
          <h2 id="what-we-sell" className="font-display text-lg font-medium">What {BRAND_NAME} sells</h2>
          <ul className="mt-3 space-y-2 text-sm text-foreground/85">
            <li><Link to="/categories/$slug" params={{ slug: "game-top-ups" }} className="inline-flex min-h-11 items-center text-primary">Game top-ups</Link>: in-game currency and passes, credited with the player details on the listing.</li>
            <li><Link to="/categories/$slug" params={{ slug: "gift-cards" }} className="inline-flex min-h-11 items-center text-primary">Gift cards</Link>: digital codes and wallet balance, with the region stated on the listing.</li>
            <li><Link to="/categories/$slug" params={{ slug: "subscriptions" }} className="inline-flex min-h-11 items-center text-primary">Subscriptions</Link>: planned. None are open for orders yet; listings say so on their pages.</li>
            <li><Link to="/catalog" className="inline-flex min-h-11 items-center text-primary">Full catalog</Link>: what you can order now, with other listings labelled until they open.</li>
          </ul>
        </section>

        <section className="mt-10" aria-labelledby="reach-us">
          <h2 id="reach-us" className="font-display text-lg font-medium">Contact {BRAND_NAME}</h2>
          <p className="mt-2 text-sm text-foreground/85">
            Customer support for Nepal and Australia is WhatsApp {WHATSAPP_DISPLAY}, the support form, and order tracking with your order number.
          </p>
          <div className="mt-3 flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap">
            <Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link to="/track-order">Track an order</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link to="/policies/refunds">Refund policy</Link></Button>
            {supportUrl && <Button asChild variant="outline" className="min-h-11"><a href={supportUrl} target="_blank" rel="noopener noreferrer">WhatsApp {WHATSAPP_DISPLAY}</a></Button>}
          </div>
        </section>
      </main>
      <BuyerProtection />
      <SiteFooter />
    </div>
  );
}
