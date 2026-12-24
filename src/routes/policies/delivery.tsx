import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";
import { DELIVERY_RESULT } from "@/lib/customer-copy";

export const Route = createFileRoute("/policies/delivery")({
  head: () => ({
    meta: [
      { title: "Delivery policy for digital orders | MTDGC" },
      { name: "description", content: "How MTDGC delivers top-ups and codes after payment is verified, what we need from you, and what can affect delivery." },
      { property: "og:title", content: "Delivery policy for digital orders | MTDGC" },
      { property: "og:description", content: "How MTDGC delivers top-ups and codes after payment is verified, what we need from you, and what can affect delivery." },
      { name: "twitter:title", content: "Delivery policy for digital orders | MTDGC"  },
      { name: "twitter:description", content: "How MTDGC delivers top-ups and codes after payment is verified, what we need from you, and what can affect delivery."  },
      { property: "og:url", content: `${SITE_URL}/policies/delivery` },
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
    links: canonicalLinks(`${SITE_URL}/policies/delivery`),
    scripts: [
      pageLd("WebPage", "MTDGC Delivery policy", "/policies/delivery", "Digital delivery from MTDGC, Matrix Digital Goods & Commerce. Delivery follows payment verification."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Policies", path: "/policies" }, { name: "Delivery policy", path: "/policies/delivery" }]),
    ],
  }),
  component: DeliveryPage,
});

function DeliveryPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies", to: "/policies" }, { label: "Delivery policy" }]} />
        <PageHero eyebrow="MTDGC · Matrix Digital Goods & Commerce" title="Delivery policy" intro="How digital delivery works after your payment is verified." />
        <div className="mt-6 space-y-4 text-sm text-foreground/80">
          <p>
            All MTDGC products are digital. Nothing is shipped. Delivery follows payment verification. We do not
            publish a fixed delivery time.
          </p>
          <p>
            {DELIVERY_RESULT}
          </p>
          <p>
            Delivery depends on the details you give us being correct. A wrong player ID, zone, server or email address
            will delay the order, and in some cases the delivery cannot be recovered.
          </p>
          <p>
            Region restrictions apply to gift cards and wallet codes. The region shown on the product page must match
            your store account, or the code will not redeem.
          </p>
          <p>
            If your order is taking longer than expected, <Link to="/support" className="text-primary">contact support</Link> with your order number so we can check the status.
          </p>
        </div>
        <div className="mt-8 space-y-6 text-sm text-foreground/80">
          <section><h2 className="font-display text-lg font-medium text-foreground">Software</h2><p className="mt-2">No software listings are open for orders yet. Each listing will state how its key or account details are delivered before it opens.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Subscriptions</h2><p className="mt-2">No subscriptions are open for orders yet. Each listing will state how its account details are delivered before it opens.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Deals</h2><p className="mt-2">The delivery method on each included product listing applies. A sale does not change those delivery instructions.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Gift cards</h2><p className="mt-2">Gift cards are delivered after payment is verified. Your order page shows when the order is marked delivered. Check that the region on the listing matches your store account.</p></section>
          <section><h2 className="font-display text-lg font-medium text-foreground">Game top-ups</h2><p className="mt-2">Top-ups are credited using the player details supplied with your order. Check your player ID, zone or server carefully before submitting.</p></section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
