import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useMemo } from "react";

import { BuyerProtection } from "@/components/buyer-protection";
import { CatalogUnavailableSection } from "@/components/catalog-unavailable-section";
import { HeroCarousel } from "@/components/home/hero-carousel";
import { buildSlides } from "@/components/home/hero-slides";
import { CategoryRail, ProductRail, SectionHeader, SeeAll } from "@/components/home/rails";
import { ProductArt } from "@/components/product-art";
import { TrustBand } from "@/components/trust-band";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { BRAND_DESCRIPTION, BRAND_FULL_NAME, BRAND_NAME, BRAND_TAGLINE } from "@/lib/brand";
import { listCatalog } from "@/lib/catalog.functions";
import { isCatalogUnavailable, loadedCatalogData, loadCatalogListSafely } from "@/lib/catalog-route-resilience";
import { outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import type { CatalogCategory, CatalogProduct } from "@/lib/catalog.functions";
import { SITE_URL, whatsappLink } from "@/lib/format";
import { LANDINGS } from "@/lib/landings";
import { bestDeal } from "@/lib/pricing";
import { canonicalLinks, faqLd, serializeJsonLd } from "@/lib/seo";
import { DELIVERY_RESULT, DELIVERY_TIMING, paymentSteps } from "@/lib/customer-copy";
import { availabilityTier, categoriesByOrderable, guidesWithOrderable, orderableOnly } from "@/lib/storefront-lists";
import { isPayIdEnabled } from "@/lib/payments";
import { homePriceLine } from "@/lib/trust-copy";

const FAQS: [string, string][] = [
  [
    "How do I pay?",
    paymentSteps(isPayIdEnabled()),
  ],
  [
    "How fast is delivery?",
    DELIVERY_TIMING,
  ],
  [
    "How do I receive what I ordered?",
    DELIVERY_RESULT,
  ],
  [
    "Can I order subscriptions or software?",
    "Not yet. Those listings are labelled coming soon and cannot be ordered. Game top-ups and gift cards shown as available can be ordered now.",
  ],
  [
    "What if my top-up or code does not work?",
    "Check the region and the details on your order. If it still does not work, contact support with your order number and any error message. Never send your password.",
  ],
];

export const Route = createFileRoute("/")({
  head: ({ loaderData }) => {
    const featured = orderableOnly(loadedCatalogData(loaderData)?.products ?? []).sort(byRank);
    return {
    meta: [
      { title: `${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { name: "description", content: BRAND_DESCRIPTION },
      { property: "og:title", content: `${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { property: "og:description", content: BRAND_DESCRIPTION },
      { property: "og:url", content: `${SITE_URL}/` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { name: "twitter:title", content: `${BRAND_NAME} | ${BRAND_FULL_NAME}` },
      { name: "twitter:description", content: BRAND_DESCRIPTION },
      // A home page rendered without its catalog during an outage stays out of search results.
      ...outageRobotsMeta(isCatalogUnavailable(loaderData)),
    ],
    links: canonicalLinks(`${SITE_URL}/`),
    scripts: [
      // No featured ItemList when nothing can be ordered (for example during a catalog outage): an empty list is invalid.
      ...(featured.length
        ? [{
            type: "application/ld+json",
            children: serializeJsonLd({
              "@context": "https://schema.org",
              "@type": "ItemList",
              name: "Featured products from MTDGC",
              itemListElement: featured.map((p, i) => ({
                "@type": "ListItem",
                position: i + 1,
                name: p.name,
                url: `${SITE_URL}/products/${p.slug}`,
              })),
            }),
          }]
        : []),
      faqLd(FAQS.map(([q, a]) => ({ q, a }))),
    ],
    };
  },
  // A database outage or missing configuration returns { unavailable: true } so the static home sections
  // still render with a safe unavailable catalog notice instead of an empty shop or a 500.
  loader: () => loadCatalogListSafely(() => listCatalog()),
  headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),
  component: Index,
});

function byRank(a: CatalogProduct, b: CatalogProduct) {
  return availabilityTier(a) - availabilityTier(b) || (a.featured_rank ?? 999) - (b.featured_rank ?? 999) || a.name.localeCompare(b.name);
}

function PromoTile({ title, body, products, category }: { title: string; body: string; products: CatalogProduct[]; category: string }) {
  return (
    <Link
      to="/catalog"
      search={{ category }}
      data-promo-tile="" className="group relative flex flex-1 items-center justify-between gap-3 overflow-hidden rounded-2xl border border-border bg-card px-5 py-4 hover:border-primary/50"
    >
      <div className="matrix-grid absolute inset-0 opacity-50" aria-hidden="true" />
      <div className="relative min-w-0">
        <p className="font-display text-lg font-semibold">{title}</p>
        <p data-promo-body="" className="mt-1 line-clamp-2 text-xs text-muted-foreground">{body}</p>
        <span className="mt-3 inline-block font-mono text-[11px] uppercase tracking-[0.14em] text-primary">Browse</span>
      </div>
      <div aria-hidden="true" className="relative h-[92px] w-[110px] shrink-0">
        {products.slice(0, 3).map((product, i) => (
          <div key={product.id} className={`absolute w-[72px] overflow-hidden rounded-lg border border-white/15 shadow-xl shadow-black/50 ${["-rotate-6", "rotate-3", "rotate-12"][i]}`} style={{ left: `${i * 16}px`, top: `${i * 6}px`, zIndex: 3 - i }}>
            <ProductArt product={product} sizes="72px" />
          </div>
        ))}
      </div>
    </Link>
  );
}

function Index() {
  const loaderData = Route.useLoaderData();
  const initial = loadedCatalogData(loaderData);
  const { data, refetch } = useQuery({
    queryKey: ["catalog"],
    queryFn: () => listCatalog(),
    ...(initial ? { initialData: initial } : {}),
    staleTime: 60_000,
  });
  // Unavailable only while neither the server loader nor a later client fetch has catalog data.
  const catalogUnavailable = isCatalogUnavailable(loaderData) && !data;

  const products = useMemo(() => data?.products ?? [], [data]);
  const categories = useMemo(() => data?.categories ?? [], [data]);
  const sorted = useMemo(() => [...products].sort(byRank), [products]);
  // Default shelves only show what can be ordered now. Other listings stay in the catalog, labelled.
  const orderable = useMemo(() => orderableOnly(sorted), [sorted]);
  const notOpenCount = products.length - orderable.length;
  const popular = useMemo(() => orderable.slice(0, 10), [orderable]);
  const slides = useMemo(() => buildSlides(sorted, isPayIdEnabled()), [sorted]);
  const deals = useMemo(() => orderable.filter((p) => bestDeal(p)), [orderable]);
  const rankedCategories = useMemo(() => categoriesByOrderable(categories, products), [categories, products]);
  const shelves = useMemo(
    () => rankedCategories.map((category) => ({ category, items: orderable.filter((p) => p.category?.slug === category.slug) })).filter((s) => s.items.length > 0),
    [rankedCategories, orderable],
  );
  const guides = useMemo(() => guidesWithOrderable(LANDINGS, products), [products]);
  const inCategory = (slug: string) => orderable.filter((p) => p.category?.slug === slug);
  const [promoA, promoB] = shelves.map((shelf) => shelf.category);

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />

      <main id="main-content" tabIndex={-1} className="focus:outline-none pb-16">
        <div className="mx-auto max-w-6xl px-4 pt-3 md:pt-6">
          <header>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">{BRAND_NAME} · {BRAND_FULL_NAME}</p>
            {/* The H1 is the offer, from the existing tagline; the brand stays in the line above and the header wordmark. */}
            <h1 className="mt-1.5 font-display text-[22px] font-semibold leading-[1.15] tracking-tight md:text-4xl">{BRAND_TAGLINE.replace(/\.$/, "")}</h1>
            <p className="mt-2 max-w-[40ch] text-sm leading-snug text-foreground/85">{homePriceLine(isPayIdEnabled())}</p>
          </header>
          {!catalogUnavailable && <nav aria-label="Popular guides" className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {guides.map((landing) => (
              <Link key={landing.slug} to="/guides/$slug" params={{ slug: landing.slug }} className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 font-display text-xs text-foreground/85">
                {landing.h1}
              </Link>
            ))}
          </nav>}

          <div className="mt-3 grid gap-3 md:mt-4 md:grid-cols-[2fr_1fr]">
            {slides.length > 0 && <HeroCarousel slides={slides} />}
            <div className="hidden flex-col gap-3 pb-6 md:flex">
              {promoA && <PromoTile title={promoA.name} body={promoA.description || `Browse ${promoA.name.toLowerCase()} priced in NPR.`} products={inCategory(promoA.slug)} category={promoA.slug} />}
              {promoB && <PromoTile title={promoB.name} body={promoB.description || `Browse ${promoB.name.toLowerCase()} priced in NPR.`} products={inCategory(promoB.slug)} category={promoB.slug} />}
            </div>
          </div>
        </div>

        {catalogUnavailable && <CatalogUnavailableSection onRecovered={() => refetch()} />}

        {/* Real trust, before the shelves: verified-then-delivered, NPR with an approximate A$ conversion, order tracking, WhatsApp help, how you pay. */}
        <TrustBand className="pt-4 md:pt-6" />

        <div className="mx-auto max-w-6xl px-4">
          <div className="mt-4 md:mt-6">
            <CategoryRail categories={rankedCategories} />
          </div>
        </div>

        {popular.length > 0 && (
          <section aria-labelledby="popular-heading" className="mx-auto max-w-6xl px-4 pt-5 md:pt-10">
            <SectionHeader title="Popular right now" action={<SeeAll to="/catalog" />} />
            <h2 id="popular-heading" className="sr-only">Popular right now</h2>
            <ProductRail products={popular} />
          </section>
        )}

        {deals.length > 0 && (
          <section className="mx-auto max-w-6xl px-4 pt-8 md:pt-12">
            <SectionHeader title="Deals" subtitle="Real price drops on items you can order today." />
            <ProductRail products={deals} />
          </section>
        )}

        {shelves.map(({ category, items }) => (
          <section key={category.slug} className="mx-auto max-w-6xl px-4 pt-8 md:pt-12">
            <SectionHeader
              title={category.name}
              subtitle={category.description || undefined}
              action={<SeeAll to="/catalog" search={{ category: category.slug }} label={`See all ${items.length}`} />}
            />
            <ProductRail products={items.slice(0, 12)} />
          </section>
        ))}

        {notOpenCount > 0 && (
          <p className="mx-auto max-w-6xl px-4 pt-6 text-sm text-muted-foreground">
            {notOpenCount} more {notOpenCount === 1 ? "listing is" : "listings are"} not open for orders yet.{" "}
            <Link to="/catalog" search={{ availability: "all" }} className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">
              See {notOpenCount === 1 ? "it" : "them"} in the catalog, labelled
            </Link>
          </p>
        )}

        <section className="mx-auto max-w-6xl px-4 py-7">
          <h2 className="mb-5 font-display text-[17px] font-medium md:text-2xl">How it works</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {[
              ["1", "Choose a product", "Pick a game top-up or gift card and select the option you want."],
              ["2", "Enter your details", "Add the player ID or other details the listing asks for."],
              ["3", "Pay and receive", isPayIdEnabled() ? "Pay in NPR by QR code or bank transfer, or in AUD by PayID, upload your confirmation, and we deliver after checking it." : "Pay by QR code or bank transfer, upload your screenshot, and we deliver after checking it."],
            ].map(([number, title, text]) => (
              <li key={number} className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-foreground font-display text-xs text-background">
                  {number}
                </span>
                <div>
                  <h3 className="font-display text-sm font-medium">{title}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-border">
          <div className="mx-auto max-w-6xl px-4 py-7">
            <h2 className="mb-2 font-display text-[17px] font-medium md:text-2xl">Frequently asked</h2>
            {FAQS.map(([question, answer]) => (
              <details key={question} className="group border-b border-border">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between py-4 text-left font-display text-sm font-medium [&::-webkit-details-marker]:hidden">
                  {question}
                  <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <p className="pb-4 pr-6 text-sm text-muted-foreground">{answer}</p>
              </details>
            ))}
            <Link to="/faq" className="mt-4 inline-flex min-h-11 items-center font-display text-xs text-primary hover:underline">
              Read the full FAQ
            </Link>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pt-6">
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-6">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
              <MessageCircle className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[15px] font-medium">Questions before you order?</h2>
              <p className="text-xs text-muted-foreground">Our support team can help before you place an order.</p>
            </div>
            <Button asChild variant="primary" size="sm" className="ml-auto">
              {whatsappLink() ? (
                <a href={whatsappLink()!} target="_blank" rel="noopener noreferrer" aria-label="Message MTDGC support on WhatsApp (opens in a new tab)">Message</a>
              ) : (
                <Link to="/support">Get help</Link>
              )}
            </Button>
          </div>
          </div>
        </section>
      </main>

      <BuyerProtection />
      <SiteFooter />
    </div>
  );
}
