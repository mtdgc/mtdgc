import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { BRAND_FULL_NAME, BRAND_NAME } from "@/lib/brand";
import { SITE_URL } from "@/lib/format";
import { LANDINGS, landingForPayId, landingPath } from "@/lib/landings";
import { isPayIdEnabled } from "@/lib/payments";
import { breadcrumbLd, canonicalLinks, itemListLd } from "@/lib/seo";

const GUIDES_PATH = "/guides";
const GUIDES_URL = `${SITE_URL}${GUIDES_PATH}`;
const GUIDES_TITLE = "Guides for game top-ups and gift cards | MTDGC";
const GUIDES_DESCRIPTION =
  "MTDGC guides for ordering game top-ups and gift cards in Nepal and Australia: the details an order needs, how payment works, and what happens after payment is verified.";

/** Every published guide, with the same PayID-aware copy the guide page itself shows. */
function publishedGuides() {
  const payIdEnabled = isPayIdEnabled();
  return LANDINGS.map((landing) => landingForPayId(landing, payIdEnabled));
}

export const Route = createFileRoute("/guides/")({
  head: () => {
    const guides = publishedGuides();
    return {
      meta: [
        { title: GUIDES_TITLE },
        { name: "description", content: GUIDES_DESCRIPTION },
        { property: "og:title", content: GUIDES_TITLE },
        { property: "og:description", content: GUIDES_DESCRIPTION },
        { property: "og:url", content: GUIDES_URL },
        { property: "og:type", content: "website" },
        { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
        { property: "og:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: GUIDES_TITLE },
        { name: "twitter:description", content: GUIDES_DESCRIPTION },
        { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
        { name: "twitter:image:alt", content: `${BRAND_NAME}, ${BRAND_FULL_NAME}` },
      ],
      links: canonicalLinks(GUIDES_URL),
      scripts: [
        itemListLd(
          "MTDGC guides",
          GUIDES_PATH,
          GUIDES_DESCRIPTION,
          guides.map((guide) => ({ name: guide.h1, path: landingPath(guide.slug) })),
        ),
        breadcrumbLd([
          { name: "Home", path: "/" },
          { name: "Guides", path: GUIDES_PATH },
        ]),
      ],
    };
  },
  component: GuidesIndexPage,
});

function GuidesIndexPage() {
  const guides = publishedGuides();
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-5xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Guides" }]} />
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-primary">{BRAND_NAME} · {BRAND_FULL_NAME}</p>
        <h1 className="mt-1 font-display text-[26px] font-semibold leading-tight md:text-4xl">Guides</h1>
        <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-foreground/85">
          Step-by-step guides for ordering game top-ups and gift cards from MTDGC. Each guide covers the details an
          order needs, how payment works, and what happens after payment is verified.
        </p>

        <section className="mt-8" aria-labelledby="guides-list">
          <h2 id="guides-list" className="font-display text-lg font-medium">All guides</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {guides.map((guide) => (
              <li key={guide.slug} className="flex flex-col rounded-2xl border border-border bg-card p-4">
                <h3 className="font-display text-base font-medium">
                  <Link
                    to="/guides/$slug"
                    params={{ slug: guide.slug }}
                    className="inline-flex min-h-11 items-center hover:text-primary"
                  >
                    {guide.h1}
                  </Link>
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{guide.description}</p>
                <Link
                  to="/guides/$slug"
                  params={{ slug: guide.slug }}
                  aria-label={`Read the guide: ${guide.h1}`}
                  className="mt-auto inline-flex min-h-11 items-center self-start pt-2 font-display text-sm text-primary underline underline-offset-4"
                >
                  Read the guide
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10 rounded-2xl bg-panel p-4" aria-labelledby="guides-more">
          <h2 id="guides-more" className="font-display text-lg font-medium">Ready to order?</h2>
          <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">
            Browse the catalog to see current packs, regions and whether a listing is open for orders, or read how
            ordering and delivery work.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <li><Link to="/catalog" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Browse the catalog</Link></li>
            <li><Link to="/how-it-works" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">How it works</Link></li>
            <li><Link to="/faq" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">FAQ</Link></li>
          </ul>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
