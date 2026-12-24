import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { BRAND_FULL_NAME, BRAND_NAME } from "@/lib/brand";
import { SITE_URL } from "@/lib/format";
import { breadcrumbLd, canonicalLinks, itemListLd } from "@/lib/seo";

const POLICIES_PATH = "/policies";
const POLICIES_URL = `${SITE_URL}${POLICIES_PATH}`;
const POLICIES_TITLE = "Policies | MTDGC";
const POLICIES_DESCRIPTION =
  "The MTDGC privacy policy, terms of service, refund policy and delivery policy for game top-up and gift card orders.";

// Titles and summaries are the ones each policy page already uses in its heading and intro.
const POLICIES = [
  {
    to: "/policies/privacy",
    title: "Privacy policy",
    body: "What MTDGC collects to deliver an order, and how to ask about your data.",
  },
  {
    to: "/policies/terms",
    title: "Terms of service",
    body: "The terms for ordering game top-ups and gift cards from MTDGC.",
  },
  {
    to: "/policies/refunds",
    title: "Refund policy",
    body: "When a payment is returned, and when a delivered code or top-up cannot be reversed.",
  },
  {
    to: "/policies/delivery",
    title: "Delivery policy",
    body: "How digital delivery works after your payment is verified.",
  },
] as const;

export const Route = createFileRoute("/policies/")({
  head: () => ({
    meta: [
      { title: POLICIES_TITLE },
      { name: "description", content: POLICIES_DESCRIPTION },
      { property: "og:title", content: POLICIES_TITLE },
      { property: "og:description", content: POLICIES_DESCRIPTION },
      { property: "og:url", content: POLICIES_URL },
      { property: "og:type", content: "website" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: POLICIES_TITLE },
      { name: "twitter:description", content: POLICIES_DESCRIPTION },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
    ],
    links: canonicalLinks(POLICIES_URL),
    scripts: [
      itemListLd(
        "MTDGC Policies",
        POLICIES_PATH,
        POLICIES_DESCRIPTION,
        POLICIES.map((policy) => ({ name: policy.title, path: policy.to })),
      ),
      breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "Policies", path: POLICIES_PATH },
      ]),
    ],
  }),
  component: PoliciesPage,
});

function PoliciesPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-5xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies" }]} />
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-primary">{BRAND_NAME} · {BRAND_FULL_NAME}</p>
        <h1 className="mt-1 font-display text-[26px] font-semibold leading-tight md:text-4xl">Policies</h1>
        <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-foreground/85">
          The policies that apply when you order game top-ups and gift cards from MTDGC. Open a policy to read it in
          full.
        </p>

        <section className="mt-8" aria-labelledby="policies-list">
          <h2 id="policies-list" className="font-display text-lg font-medium">All policies</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {POLICIES.map((policy) => (
              <li key={policy.to} className="flex flex-col rounded-2xl border border-border bg-card p-4">
                <h3 className="font-display text-base font-medium">
                  <Link to={policy.to} className="inline-flex min-h-11 items-center hover:text-primary">
                    {policy.title}
                  </Link>
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{policy.body}</p>
                <Link
                  to={policy.to}
                  aria-label={`Read the ${policy.title.toLowerCase()}`}
                  className="mt-auto inline-flex min-h-11 items-center self-start pt-2 font-display text-sm text-primary underline underline-offset-4"
                >
                  Read the {policy.title.toLowerCase()}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10 rounded-2xl bg-panel p-4" aria-labelledby="policies-more">
          <h2 id="policies-more" className="font-display text-lg font-medium">Need help with an order?</h2>
          <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">
            Contact support with your order number if you have a question about a policy or an order, or check the
            frequently asked questions.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <li><Link to="/support" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Contact support</Link></li>
            <li><Link to="/faq" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">FAQ</Link></li>
            <li><Link to="/track-order" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Track an order</Link></li>
            <li><Link to="/catalog" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Browse the catalog</Link></li>
          </ul>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
