import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";

const DESCRIPTION = "The MTDGC terms of service, privacy policy, refund policy and delivery policy.";

// Titles and summaries are the ones each policy page already uses.
const POLICIES = [
  { to: "/policies/terms", title: "Terms of service", body: "The terms for ordering game top-ups and gift cards from MTDGC." },
  { to: "/policies/privacy", title: "Privacy policy", body: "What MTDGC collects to deliver an order, and how to ask about your data." },
  { to: "/policies/refunds", title: "Refund policy", body: "When a payment is returned, and when a delivered code or top-up cannot be reversed." },
  { to: "/policies/delivery", title: "Delivery policy", body: "How digital delivery works after your payment is verified." },
] as const;

export const Route = createFileRoute("/policies/")({
  head: () => ({
    meta: [
      { title: "Policies | MTDGC" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Policies | MTDGC" },
      { property: "og:description", content: DESCRIPTION },
      { name: "twitter:title", content: "Policies | MTDGC" },
      { name: "twitter:description", content: DESCRIPTION },
      { property: "og:url", content: `${SITE_URL}/policies` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
    ],
    links: canonicalLinks(`${SITE_URL}/policies`),
    scripts: [
      pageLd("WebPage", "MTDGC Policies", "/policies", DESCRIPTION),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Policies", path: "/policies" }]),
    ],
  }),
  component: PoliciesPage,
});

function PoliciesPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies" }]} />
        <PageHero eyebrow="MTDGC · Matrix Digital Goods & Commerce" title="Policies" intro="The policies that apply when you order from MTDGC." />
        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {POLICIES.map((policy) => (
            <li key={policy.to}>
              <Link to={policy.to} className="flex h-full min-h-11 items-start justify-between gap-3 rounded-2xl border border-border bg-card p-4 hover:border-primary/50">
                <span className="min-w-0">
                  <span className="block font-display text-base font-medium text-primary">{policy.title}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{policy.body}</span>
                </span>
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap gap-2">
          <Link to="/catalog" className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 font-display text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90">Browse catalog</Link>
          <Link to="/track-order" className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-card px-4 py-2 font-display text-sm font-medium transition-colors hover:border-primary/50">Track an order</Link>
          <Link to="/support" className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-card px-4 py-2 font-display text-sm font-medium transition-colors hover:border-primary/50">Contact support</Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
