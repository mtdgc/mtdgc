import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL, WHATSAPP_DISPLAY } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";
import { REFUND_NO_CREDENTIALS, REFUND_REVIEW_PROCESS } from "@/lib/trust-copy";

export const Route = createFileRoute("/policies/refunds")({
  head: () => ({
    meta: [
      { title: "Refund policy for digital orders | MTDGC" },
      { name: "description", content: "When MTDGC returns a payment for a digital order, and when a delivered gift card code or credited top-up can no longer be reversed." },
      { property: "og:title", content: "Refund policy for digital orders | MTDGC" },
      { property: "og:description", content: "When MTDGC returns a payment for a digital order, and when a delivered gift card code or credited top-up can no longer be reversed." },
      { name: "twitter:title", content: "Refund policy for digital orders | MTDGC"  },
      { name: "twitter:description", content: "When MTDGC returns a payment for a digital order, and when a delivered gift card code or credited top-up can no longer be reversed."  },
      { property: "og:url", content: `${SITE_URL}/policies/refunds` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
    ],
    links: canonicalLinks(`${SITE_URL}/policies/refunds`),
    scripts: [
      pageLd("WebPage", "MTDGC Refund policy", "/policies/refunds", "Full refunds when MTDGC cannot deliver, wrong items, gift card code limits and credited top-up restrictions."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Policies", path: "/policies" }, { name: "Refund policy", path: "/policies/refunds" }]),
    ],
  }),
  component: RefundsPage,
});

function RefundsPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies", to: "/policies" }, { label: "Refund policy" }]} />
        <PageHero eyebrow="MTDGC · Matrix Digital Goods & Commerce" title="Refund policy" intro="When a payment is returned, and when a delivered code or top-up cannot be reversed.">
          <p className="mt-2 text-xs text-muted-foreground">Last updated 1 December 2026</p>
        </PageHero>
        <div className="mt-6 space-y-4 text-sm text-foreground/80">
          <section aria-labelledby="refund-undelivered"><h2 id="refund-undelivered" className="font-display text-lg font-medium text-foreground">Undelivered orders</h2><p className="mt-2">
            If you need to cancel, tell us before delivery starts and we will cancel the order and return any payment already made.
          </p></section>
          <section aria-labelledby="refund-supplier"><h2 id="refund-supplier" className="font-display text-lg font-medium text-foreground">Supplier-failed orders</h2><p className="mt-2">If an order fails on our side or we cannot source the product, we refund in full or redeliver the correct item, whichever you prefer.</p></section>
          <section aria-labelledby="refund-incorrect"><h2 id="refund-incorrect" className="font-display text-lg font-medium text-foreground">Incorrect items</h2><p className="mt-2">If we deliver the wrong item, we refund in full or redeliver the correct item, whichever you prefer.</p></section>
          <section aria-labelledby="refund-redeemed"><h2 id="refund-redeemed" className="font-display text-lg font-medium text-foreground">Successfully redeemed digital goods</h2><p className="mt-2">
            Once a gift card code has been sent or revealed, or in-game currency has been credited to an account, the
            order cannot be reversed. This is a limitation of digital goods, not a company preference.
          </p></section>
          <p>
            If a top-up was sent to the wrong player ID because the ID you gave us was incorrect, we cannot recover it.
            Check your player ID carefully before confirming, and tell us immediately if you spot a mistake.
          </p>
          <section aria-labelledby="refund-review">
            <h2 id="refund-review" className="font-display text-lg font-medium text-foreground">How a refund request is reviewed</h2>
            <p className="mt-2">{REFUND_REVIEW_PROCESS}</p>
            <p className="mt-2">{REFUND_NO_CREDENTIALS}</p>
            <p className="mt-2 flex flex-wrap gap-x-4">
              <Link to="/support" className="inline-flex min-h-11 items-center text-primary underline">Contact support</Link>
              <Link to="/track-order" className="inline-flex min-h-11 items-center text-primary underline">Track an order</Link>
              <span className="inline-flex min-h-11 items-center">WhatsApp {WHATSAPP_DISPLAY}</span>
            </p>
          </section>
        </div>
        <div className="mt-8 space-y-6 text-sm text-foreground/80">
          <section><h2 className="font-display text-lg font-medium text-foreground">Software</h2><p className="mt-2">No software listings are open for orders yet. If you have a question about a software listing, contact support before ordering.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Subscriptions</h2><p className="mt-2">No subscriptions are open for orders yet. If you have a question about a subscription listing, contact support before ordering.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Deals</h2><p className="mt-2">Each product in a deal follows this refund policy. We refund in full when we cannot deliver your order.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Gift cards</h2><p className="mt-2">A gift card cannot be refunded after its code is revealed. Check the listing region against your account before ordering.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Game top-ups</h2><p className="mt-2">Top-ups cannot be reversed after they are credited. A top-up delivered to the incorrect player details you supplied cannot be recovered.</p></section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
