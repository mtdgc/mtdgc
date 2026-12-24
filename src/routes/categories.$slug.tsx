import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { canonicalLinks, serializeJsonLd } from "@/lib/seo";

import { PackageOpen } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { StorefrontError, StorefrontLoading } from "@/components/storefront-state";
import { StorefrontUnavailable } from "@/components/storefront-unavailable";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { ResellerNotice } from "@/components/reseller-notice";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { getCategoryBySlug, listCatalog } from "@/lib/catalog.functions";
import { isCatalogUnavailable, loadedCatalogData, loadCatalogSlugSafely } from "@/lib/catalog-route-resilience";
import { outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import { SITE_URL } from "@/lib/format";
import { categoryListingSeo } from "@/lib/listing-seo";
import { availabilityCounts } from "@/lib/product-availability";
import { honestCategoryDescription, orderableItemList } from "@/lib/storefront-lists";
import { OrderableListing } from "@/components/orderable-listing";

export const Route = createFileRoute("/categories/$slug")({
  loader: ({ params }) => loadCatalogSlugSafely(async () => {
    const result = await getCategoryBySlug({ data: { slug: params.slug } });
    if (!result.category) throw notFound();
    const catalog = await listCatalog();
    return { ...result, categories: catalog.categories };
  }),
  head: ({ loaderData }) => {
    const loaded = loadedCatalogData(loaderData);
    if (isCatalogUnavailable(loaderData)) {
      return { meta: [{ title: "Category unavailable | MTDGC" }, ...outageRobotsMeta(true)] };
    }
    if (!loaded?.category) {
      return { meta: [{ title: "Category not found | MTDGC" }, { name: "robots", content: "noindex" }] };
    }
    const category = loaded.category;
    const { url, title, description } = categoryListingSeo(category, orderableItemList(loaded.products).length);
    const shareSlug = ["game-top-ups", "gift-cards", "subscriptions"].includes(category.slug) ? category.slug : "mtdgc";
    const shareImage = `${SITE_URL}/og/${shareSlug}.png`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
      { name: "twitter:title", content: title  },
      { name: "twitter:description", content: description  },
        { property: "og:url", content: url },
        { property: "og:type", content: "website" },
        { property: "og:image", content: shareImage },
        { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:image", content: shareImage },
        { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      ],
      links: canonicalLinks(url ),
      scripts: [
        {
          type: "application/ld+json",
          children: serializeJsonLd({
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
              { "@type": "ListItem", position: 2, name: "Catalog", item: `${SITE_URL}/catalog` },
              { "@type": "ListItem", position: 3, name: category.name, item: url },
            ],
          }),
        },
        {
          type: "application/ld+json",
          children: serializeJsonLd({
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            name: category.name,
            description,
            url,
            // Only products that can be ordered now are listed as this page's items.
            ...(orderableItemList(loaded.products).length
              ? {
                  mainEntity: {
                    "@type": "ItemList",
                    numberOfItems: orderableItemList(loaded.products).length,
                    itemListElement: orderableItemList(loaded.products).map((p, i) => ({
                      "@type": "ListItem",
                      position: i + 1,
                      name: p.name,
                      url: `${SITE_URL}${p.path}`,
                    })),
                  },
                }
              : {}),
          }),
        },
      ],
    };
  },
  headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),
  component: CategoryPage,
  pendingComponent: StorefrontLoading,
  errorComponent: StorefrontError,
});

const CATEGORY_INTROS: Record<string, string> = {
  subscriptions:
    "A prepaid subscription gives you access to a service for a fixed period that you pay for up front. Nothing renews on its own: when the period ends, you simply order again if you want to continue. Some plans are private accounts that only you use, while others are shared plans where you receive one profile or seat on an account we manage. Each listing will state which type it is before it opens for orders. Before a plan opens for orders, its listing will say how the account details are delivered. If anything is unclear before you order, our how it works page walks through each step from choosing a plan to receiving your details.",
  "gift-cards":
    "A gift card is a prepaid code that adds balance or membership time to an account on the service it belongs to. You choose the amount and region on the listing, and we deliver the code digitally after your payment is verified. Your order page shows when the order is marked delivered. Region matters: a code only redeems on accounts registered in the region shown on the listing, so check your account region before ordering. Once a code is revealed it cannot be taken back, which is why we ask you to confirm the region and your contact details at checkout. Our how it works page explains the full ordering and delivery process step by step.",
  "game-top-ups":
    "A game top-up adds in-game currency or a pass directly to your game account. To deliver it we need the details shown on the listing, usually your player ID and sometimes a server or zone ID, both of which you can copy from your profile screen inside the game. We never need your password or login. After you place the order and your payment is verified, the top-up is credited to the account matching the ID you gave us, so it is important to double check that ID before you confirm. Credited top-ups cannot be reversed. Each listing shows the region it supports and what you receive. If you are unsure where to find your ID, the product page and our how it works page show you where to look.",
};

function CategoryPage() {
  const data = Route.useLoaderData();
  if (isCatalogUnavailable(data)) return <StorefrontUnavailable title="This category could not load" />;
  const { category, products, categories } = data;
  if (!category) return null;
  const counts = availabilityCounts(products);

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-6xl px-4 pb-16 pt-6">
        <Breadcrumbs
          items={[{ label: "Home", to: "/" }, { label: "Catalog", to: "/catalog" }, { label: category.name }]}
        />
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-primary">MTDGC · Matrix Digital Goods & Commerce</p>
        <h1 className="mt-1 font-display text-[26px] font-medium md:text-4xl">{category.name}</h1>
        <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">{honestCategoryDescription(category, products)}</p>
        <ResellerNotice className="mt-2" />
        {CATEGORY_INTROS[category.slug] && (
          <p className="mt-3 max-w-[70ch] text-sm text-foreground/80">
            {CATEGORY_INTROS[category.slug]}{" "}
            <Link to="/how-it-works" className="text-primary underline underline-offset-4">
              See how ordering works
            </Link>
            .
          </p>
        )}

        {products.length ? (
          <>
            <p className="mt-6 font-display text-xs text-muted-foreground">
              {products.length} listed / {counts.available} available now / {counts.comingSoon} coming soon / {counts.unavailable} unavailable.
              Each product page lists the region, required details and delivery method.
            </p>
            <OrderableListing products={products} heading={`Products in ${category.name}`} scope={category.name} />
          </>
        ) : (
          <EmptyState icon={PackageOpen} title="No listings in this category" text="Tell us what you are looking for, or browse the full catalog." action={<div className="flex flex-wrap justify-center gap-2"><Button asChild className="min-h-11"><Link to="/catalog">Browse the catalog</Link></Button><Button asChild variant="outline" className="min-h-11"><Link to="/support">Contact support</Link></Button></div>} />
        )}

        <section className="mt-12 rounded-lg bg-panel p-5">
          <h2 className="font-display text-lg font-medium">Ordering from MTDGC</h2>
          <p className="mt-2 max-w-[70ch] text-sm text-foreground/80">
            Choose a product, place the order, and pay the NPR total. Upload your payment confirmation.
            Delivery follows verification. If it is taking longer than expected, contact support with your order number.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm"><Link to="/how-it-works">How ordering works</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/policies/delivery">Delivery policy</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/faq">Read the FAQ</Link></Button>
          </div>
        </section>

        <nav aria-label="Other categories" className="mt-8">
          <h2 className="font-display text-lg font-medium">Other ways to browse</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {[...categories].sort((a, b) => a.sort_order - b.sort_order).filter((other) => other.slug !== category.slug).map((other) => (
              <Button key={other.id} asChild variant="outline" className="min-h-11">
                <Link to="/categories/$slug" params={{ slug: other.slug }}>{other.name}</Link>
              </Button>
            ))}
            <Button asChild variant="outline" className="min-h-11"><Link to="/deals">Deals</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link to="/faq">FAQ</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/categories">All categories</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/products">All products</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/support">Ask us on support</Link></Button>
          </div>
        </nav>
      </main>
      <SiteFooter />
    </div>
  );
}
