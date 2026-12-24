import { createFileRoute } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL } from "@/lib/format";
import { isPayIdEnabled } from "@/lib/payments";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";
import { GIFT_NOT_REMITTANCE, marketJourneyCopy } from "@/lib/trust-copy";

const TERMS_DESCRIPTION =
  "The terms that apply when you order game top-ups and gift cards from MTDGC, including " +
  (isPayIdEnabled() ? "NPR and AUD pricing" : "NPR pricing") +
  ", payment checks, delivery and your responsibilities.";

export const Route = createFileRoute("/policies/terms")({
  head: () => ({
    meta: [
      { title: "Terms of service | MTDGC" },
      { name: "description", content: TERMS_DESCRIPTION },
      { property: "og:title", content: "Terms of service | MTDGC" },
      { property: "og:description", content: TERMS_DESCRIPTION },
      { name: "twitter:title", content: "Terms of service | MTDGC"  },
      { name: "twitter:description", content: TERMS_DESCRIPTION  },
      { property: "og:url", content: `${SITE_URL}/policies/terms` },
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
    links: canonicalLinks(`${SITE_URL}/policies/terms`),
    scripts: [
      pageLd("WebPage", "MTDGC Terms of service", "/policies/terms", "Terms of service from MTDGC, the digital marketplace for Nepal and Australia."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Policies", path: "/policies" }, { name: "Terms of service", path: "/policies/terms" }]),
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies", to: "/policies" }, { label: "Terms of service" }]} />
        <PageHero eyebrow="MTDGC · Matrix Digital Goods & Commerce" title="Terms of service" intro="The terms for ordering game top-ups and gift cards from MTDGC.">
          <p className="mt-2 text-xs text-muted-foreground">Last updated 1 December 2026</p>
        </PageHero>
        <div className="mt-6 space-y-4 text-sm text-foreground/80">
          <p>
            MTDGC (Matrix Digital Goods & Commerce) sells game top-ups and gift cards to customers in Nepal and
            Australia. Other listings, such as software and subscriptions, are labelled coming soon and cannot be
            ordered yet. You place your order on this website and receive an order number. The order is confirmed once the product
            can be delivered and your payment has been verified. Delivery then follows; we do not publish a fixed delivery time.
          </p>
          <p>
            {isPayIdEnabled() ? (
              <>
                Nepal products are priced in Nepalese rupees (NPR), and you pay the NPR total by QR code or bank
                transfer. Australian products are priced in Australian dollars (AUD) and paid by PayID from an
                Australian bank app. Each order is paid in one currency.
              </>
            ) : (
              <>
                Products you can order are priced in Nepalese rupees (NPR), and you pay the NPR total by QR code or bank
                transfer. The Australian dollar (A$) amount shown on a listing is an approximate conversion only. PayID (AUD) is coming soon.
              </>
            )}
            Prices can change as supplier pricing changes. The price shown when you place your order is the price that
            applies to that order.
          </p>
          <section aria-labelledby="terms-journeys">
            <h2 id="terms-journeys" className="font-display text-lg font-medium text-foreground">Order options</h2>
            <p className="mt-2">Checkout offers three order options:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {marketJourneyCopy(isPayIdEnabled()).map((journey) => (
                <li key={journey.title}><span className="font-medium text-foreground">{journey.title}:</span> {journey.body}</li>
              ))}
            </ul>
            <p className="mt-2">{GIFT_NOT_REMITTANCE}</p>
          </section>
          <p>
            You are responsible for the accuracy of the account details you give us, including player IDs, zone or
            server values and email addresses.
          </p>
          <p>
            MTDGC never asks for your password, one-time code (OTP), PIN or bank login. Never share them with anyone,
            including someone claiming to represent MTDGC.
          </p>
          <p>
            Products supplied by MTDGC remain subject to the terms of the platform that issues them. We cannot override
            a publisher or storefront decision about an account.
          </p>
          <p>
            You may not use MTDGC to resell products in breach of a publisher agreement, or to make payments with funds
            or accounts that are not yours.
          </p>
          <p>
            Refund and delivery terms are set out in the refund policy and delivery policy, which form part of these
            terms.
          </p>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
