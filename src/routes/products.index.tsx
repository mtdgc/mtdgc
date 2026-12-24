import { createFileRoute, Link } from "@tanstack/react-router";

import { PackageOpen } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { StorefrontError, StorefrontLoading } from "@/components/storefront-state";
import { StorefrontUnavailable } from "@/components/storefront-unavailable";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { listCatalog } from "@/lib/catalog.functions";
import { isCatalogUnavailable, loadedCatalogData, loadCatalogListSafely } from "@/lib/catalog-route-resilience";
import { outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import { SITE_URL } from "@/lib/format";
import { isPayIdEnabled } from "@/lib/payments";
import { availabilityCounts } from "@/lib/product-availability";
import { breadcrumbLd, itemListLd, canonicalLinks } from "@/lib/seo";
import { orderableItemList } from "@/lib/storefront-lists";
import { OrderableListing } from "@/components/orderable-listing";

export const Route = createFileRoute("/products/")({
  loader: () => loadCatalogListSafely(() => listCatalog()),
  head: ({ loaderData }) => ({
    meta: [
      { title: `${isPayIdEnabled() ? "All digital products for Nepal and Australia, NPR and AUD" : "All digital products for Nepal and Australia, prices in NPR"} | MTDGC` },
      {
        name: "description",
        content:
          "Products at MTDGC, Matrix Digital Goods & Commerce: game top-ups and gift cards you can order now for Nepal and Australia, " + (isPayIdEnabled() ? "Nepal products priced in NPR and Australian products priced in AUD" : "priced in NPR with an approximate AUD conversion") + ". Other listings are labelled coming soon.",
      },
      { property: "og:title", content: `${isPayIdEnabled() ? "All digital products for Nepal and Australia, NPR and AUD" : "All digital products for Nepal and Australia, prices in NPR"} | MTDGC` },
      { property: "og:description", content:
          "Products at MTDGC, Matrix Digital Goods & Commerce: game top-ups and gift cards you can order now for Nepal and Australia, " + (isPayIdEnabled() ? "Nepal products priced in NPR and Australian products priced in AUD" : "priced in NPR with an approximate AUD conversion") + ". Other listings are labelled coming soon.",
      },
      { name: "twitter:title", content: `${isPayIdEnabled() ? "All digital products for Nepal and Australia, NPR and AUD" : "All digital products for Nepal and Australia, prices in NPR"} | MTDGC` },
      { name: "twitter:description", content: "Products at MTDGC, Matrix Digital Goods & Commerce: game top-ups and gift cards you can order now for Nepal and Australia, " + (isPayIdEnabled() ? "Nepal products priced in NPR and Australian products priced in AUD" : "priced in NPR with an approximate AUD conversion") + ". Other listings are labelled coming soon." },
      { property: "og:url", content: `${SITE_URL}/products` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      ...outageRobotsMeta(isCatalogUnavailable(loaderData)),
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
    ],
    links: canonicalLinks(`${SITE_URL}/products`),
    scripts: [
      itemListLd("MTDGC Products", "/products", "Digital goods sold by MTDGC for Nepal and Australia.", orderableItemList(loadedCatalogData(loaderData)?.products ?? [])),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Products", path: "/products" }]),
    ],
  }),
  headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),
  component: ProductsIndexPage,
  pendingComponent: StorefrontLoading,
  errorComponent: StorefrontError,
});

function ProductsIndexPage() {
  const data = Route.useLoaderData();
  if (isCatalogUnavailable(data)) return <StorefrontUnavailable />;
  const { products, categories } = data;

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-6xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Products" }]} />
        <h1 className="font-display text-[26px] font-medium md:text-4xl">All products</h1>
        <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">
          This is the plain list of every MTDGC product page. If you want to search, filter by category or sort by
          price, use the catalog instead.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild size="sm"><Link to="/catalog">Search the catalog</Link></Button>
          {[...categories].sort((a, b) => a.sort_order - b.sort_order).map((category) => (
            <Button key={category.slug} asChild variant="outline" className="min-h-11">
              <Link to="/categories/$slug" params={{ slug: category.slug }}>{category.name} ({availabilityCounts(products.filter((product) => product.category?.slug === category.slug)).available} available now)</Link>
            </Button>
          ))}
        </div>

        <p className="mt-4 text-xs text-muted-foreground">{products.length} listed / {availabilityCounts(products).available} available now / {availabilityCounts(products).comingSoon} coming soon / {availabilityCounts(products).unavailable} unavailable</p>

        {products.length ? (
          <OrderableListing products={products} heading="Products you can order now" scope="the shop" />
        ) : (
          <EmptyState icon={PackageOpen} title="No products are listed yet" text="Contact support about the product you are looking for." action={<Button asChild><Link to="/support">Contact support</Link></Button>} />
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
