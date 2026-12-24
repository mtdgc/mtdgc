import { createFileRoute, Link } from "@tanstack/react-router";
import { PackageOpen, SearchX, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { EmptyState } from "@/components/empty-state";
import { StorefrontError, StorefrontLoading } from "@/components/storefront-state";
import { StorefrontUnavailable } from "@/components/storefront-unavailable";
import { ProductCard } from "@/components/product-card";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { listCatalog, type CatalogCategory, type CatalogProduct } from "@/lib/catalog.functions";
import { isCatalogUnavailable, loadedCatalogData, loadCatalogListSafely } from "@/lib/catalog-route-resilience";
import { outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import { catalogFacetOptions, compareCatalogProducts, matchesCatalogFacets, matchesCatalogPriceBand, searchScore } from "@/lib/catalog-search";
import { CATALOG_QUERY_MAX, resolveCatalogCategory, resolveCatalogFacet, validateCatalogSearch, type CatalogSearch } from "@/lib/catalog-query";
import { SITE_URL } from "@/lib/format";
import { isPayIdEnabled } from "@/lib/payments";
import { listPriceMetaClause, listPriceSentence } from "@/lib/trust-copy";
import { availabilityCounts, isComingSoon, isPurchasable, isUnavailable, lowestPurchasableNprEquivalent } from "@/lib/product-availability";
import { breadcrumbLd, itemListLd, canonicalLinks } from "@/lib/seo";
import { honestCategoryDescription, orderableItemList, orderableSummary } from "@/lib/storefront-lists";

/** The catalog opens on what can be ordered now. "all" shows every listing, labelled. */
const DEFAULT_AVAILABILITY = "available";

export const Route = createFileRoute("/catalog")({
  validateSearch: (search: Record<string, unknown>): CatalogSearch => validateCatalogSearch(search),
  loader: () => loadCatalogListSafely(() => listCatalog()),
  head: ({ loaderData }) => ({
    meta: [
      { title: "Catalog | MTDGC, Matrix Digital Goods & Commerce" },
      {
        name: "description",
        content:
          "Browse the MTDGC catalog: game top-ups and gift cards you can order now for Nepal and Australia, with other listings labelled coming soon. " + listPriceMetaClause(isPayIdEnabled()),
      },
      { property: "og:title", content: "Catalog | MTDGC, Matrix Digital Goods & Commerce" },
      { property: "og:description", content:
          "Browse the MTDGC catalog: game top-ups and gift cards you can order now for Nepal and Australia, with other listings labelled coming soon. " + listPriceMetaClause(isPayIdEnabled()),
      },
      { name: "twitter:title", content: "Catalog | MTDGC, Matrix Digital Goods & Commerce" },
      { name: "twitter:description", content: "Browse the MTDGC catalog: game top-ups and gift cards you can order now for Nepal and Australia, with other listings labelled coming soon. " + listPriceMetaClause(isPayIdEnabled()) },
      { property: "og:url", content: `${SITE_URL}/catalog` },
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
    links: canonicalLinks(`${SITE_URL}/catalog`),
    scripts: [
      itemListLd("MTDGC Catalog", "/catalog", "Digital goods sold by MTDGC for Nepal and Australia.", orderableItemList(loadedCatalogData(loaderData)?.products ?? [])),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Catalog", path: "/catalog" }]),
    ],
  }),
  headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),
  component: CatalogPage,
  pendingComponent: StorefrontLoading,
  errorComponent: StorefrontError,
});

const SORTS = [
  { id: "relevance", label: "Relevance" },
  { id: "price-asc", label: "Price low-high" },
  { id: "price-desc", label: "Price high-low" },
  { id: "availability", label: "Availability" },
  { id: "popular", label: "Popular" },
  { id: "newest", label: "Newest" },
] as const;

const PAGE_SIZE = 12;

function CatalogPage() {
  const data = Route.useLoaderData();
  if (isCatalogUnavailable(data)) return <StorefrontUnavailable title="The catalog could not load" />;
  return <CatalogContent data={data} />;
}

function CatalogContent({ data }: { data: { products: CatalogProduct[]; categories: CatalogCategory[] } }) {
  const { products, categories } = data;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState(search.q ?? "");
  const [category, setCategory] = useState(() => resolveCatalogCategory(search.category, categories.map((item) => item.slug)));
  const sort = SORTS.find((item) => item.id === search.sort)?.id ?? "relevance";
  const [availability, setAvailability] = useState(search.availability ?? DEFAULT_AVAILABILITY);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [price, setPrice] = useState(search.price ?? "all");
  const platformOptions = useMemo(() => catalogFacetOptions(products, "platform"), [products]);
  const regionOptions = useMemo(() => catalogFacetOptions(products, "region"), [products]);
  const [platform, setPlatform] = useState(() => resolveCatalogFacet(search.platform, platformOptions));
  const [region, setRegion] = useState(() => resolveCatalogFacet(search.region, regionOptions));
  const [shown, setShown] = useState(PAGE_SIZE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setQuery(search.q ?? ""); }, [search.q]);
  useEffect(() => { setCategory(resolveCatalogCategory(search.category, categories.map((item) => item.slug))); }, [search.category, categories]);
  useEffect(() => { setAvailability(search.availability ?? DEFAULT_AVAILABILITY); setPrice(search.price ?? "all"); }, [search.availability, search.price]);
  useEffect(() => { setPlatform(resolveCatalogFacet(search.platform, platformOptions)); setRegion(resolveCatalogFacet(search.region, regionOptions)); }, [search.platform, search.region, platformOptions, regionOptions]);
  useEffect(() => { setShown(PAGE_SIZE); }, [query, category, sort, availability, price, platform, region]);

  // Everything that matches the search and filters except availability.
  const matching = useMemo(() => products.filter((product) => {
    const matchesCategory = category === "all" || product.category?.slug === category;
    const matchesFacets = matchesCatalogFacets(product, { platform, region });
    // Price bands are in NPR, so AUD listings are compared by their NPR-equivalent guide value.
    const matchesPrice = matchesCatalogPriceBand(lowestPurchasableNprEquivalent(product), price);
    return matchesCategory && matchesFacets && matchesPrice && searchScore(product, query) > 0;
  }), [products, query, category, price, platform, region]);

  const visible = useMemo(() => {
    const filtered = matching.filter((product) => availability === "all" || (availability === "available" ? isPurchasable(product) : availability === "coming_soon" ? isComingSoon(product) : isUnavailable(product)));
    const sorted = [...filtered];
    sorted.sort((a, b) => compareCatalogProducts(a, b, sort, query, lowestPurchasableNprEquivalent));
    return sorted;
  }, [matching, query, availability, sort]);
  // Listings the default view leaves out; offered behind an explicit, labelled link.
  const notOpenCount = availability === DEFAULT_AVAILABILITY ? matching.length - visible.length : 0;

  const syncUrl = (next: Partial<{ q: string; category: string; sort: string; availability: string; price: string; platform: string; region: string }>) => {
    void navigate({
      search: (prev) => ({
        ...prev,
        ...(next.q !== undefined ? { q: next.q || undefined } : {}),
        ...(next.category !== undefined ? { category: next.category === "all" ? undefined : next.category } : {}),
        ...(next.sort !== undefined ? { sort: next.sort === "relevance" ? undefined : next.sort } : {}),
        ...(next.availability !== undefined ? { availability: next.availability === DEFAULT_AVAILABILITY ? undefined : next.availability } : {}),
        ...(next.price !== undefined ? { price: next.price === "all" ? undefined : next.price } : {}),
        ...(next.platform !== undefined ? { platform: next.platform === "all" ? undefined : next.platform } : {}),
        ...(next.region !== undefined ? { region: next.region === "all" ? undefined : next.region } : {}),
      }),
      replace: true,
    });
  };

  const activeCategory = categories.find((item) => item.slug === category);
  const counts = availabilityCounts(visible);
  const filterCount = Number(category !== "all") + Number(platform !== "all") + Number(region !== "all") + Number(availability !== DEFAULT_AVAILABILITY) + Number(price !== "all");
  const setFilter = (next: { platform?: string; region?: string; availability?: string; price?: string }) => {
    const nextPlatform = next.platform ?? platform;
    const nextRegion = next.region ?? region;
    const nextAvailability = next.availability ?? availability;
    const nextPrice = next.price ?? price;
    setPlatform(nextPlatform);
    setRegion(nextRegion);
    setAvailability(nextAvailability);
    setPrice(nextPrice);
    syncUrl({ q: query, category, sort, platform: nextPlatform, region: nextRegion, availability: nextAvailability, price: nextPrice });
  };
  const clearAll = () => {
    setQuery("");
    setCategory("all");
    setPlatform("all");
    setRegion("all");
    setAvailability(DEFAULT_AVAILABILITY);
    setPrice("all");
    syncUrl({ q: "", category: "all", sort: "relevance", platform: "all", region: "all", availability: DEFAULT_AVAILABILITY, price: "all" });
  };

  // Clearing removes the button that was pressed, so move keyboard focus to the catalog search box
  // (or the catalog heading if no search box is visible) instead of dropping it on <body>.
  const focusAfterClear = () => {
    window.requestAnimationFrame(() => {
      const inputs = ["header-search-mobile", "header-search-desktop"]
        .map((id) => document.getElementById(id))
        .filter((element): element is HTMLElement => element instanceof HTMLElement && element.getClientRects().length > 0);
      const target = inputs[0] ?? headingRef.current;
      target?.focus({ preventScroll: true });
    });
  };
  const clearAllAndFocus = () => {
    clearAll();
    focusAfterClear();
  };

  const showNotOpen = () => setFilter({ availability: "all" });

  const chip = (active: boolean) =>
    `min-h-11 min-w-11 rounded-full border px-3 py-1.5 text-[13px] transition-colors ${active ? "border-primary bg-primary/15 text-primary" : "border-border bg-card text-foreground/85 hover:border-primary/40"}`;

  const filterGroups = (
    <div className="space-y-6">
      {platformOptions.length > 1 && (
        <fieldset>
          <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Platform</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" aria-pressed={platform === "all"} className={chip(platform === "all")} onClick={() => setFilter({ platform: "all" })}>All platforms</Button>
            {platformOptions.map((value) => (
              <Button variant="outline" key={value} aria-pressed={platform === value} className={chip(platform === value)} onClick={() => setFilter({ platform: value })}>{value}</Button>
            ))}
          </div>
        </fieldset>
      )}
      {regionOptions.length > 1 && (
        <fieldset>
          <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Region</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" aria-pressed={region === "all"} className={chip(region === "all")} onClick={() => setFilter({ region: "all" })}>All regions</Button>
            {regionOptions.map((value) => (
              <Button variant="outline" key={value} aria-pressed={region === value} className={chip(region === value)} onClick={() => setFilter({ region: value })}>{value}</Button>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Availability</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {([["available", "Available now"], ["all", "All listings"], ["coming_soon", "Coming soon"], ["unavailable", "Unavailable"]] as const).map(([value, label]) => (
            <Button variant="outline" key={value} aria-pressed={availability === value} className={chip(availability === value)} onClick={() => setFilter({ availability: value })}>{label}</Button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Price in NPR</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {([["all", "All prices"], ["under-1000", "Under Rs 1,000"], ["1000-3000", "Rs 1,000 to 3,000"], ["over-3000", "Over Rs 3,000"]] as const).map(([value, label]) => (
            <Button variant="outline" key={value} aria-pressed={price === value} className={chip(price === value)} onClick={() => setFilter({ price: value })}>{label}</Button>
          ))}
        </div>
      </fieldset>
    </div>
  );

  const sortSelect = (
    <label className="relative inline-flex h-11 min-w-0 items-center rounded-full border border-border bg-card pl-3 pr-2 text-[13px]">
      <span className="mr-1 text-muted-foreground">Sort:</span>
      <select
        id="sort"
        value={sort}
        onChange={(event) => { syncUrl({ q: query, category, sort: event.target.value, availability, price }); }}
        className="h-full min-w-0 appearance-none bg-transparent pr-1 text-foreground outline-none"
      >
        {SORTS.map((option) => (
          <option key={option.id} value={option.id} className="bg-card">{option.label}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-6xl px-4 pb-16 pt-3 md:pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Catalog", ...(activeCategory ? { to: "/catalog" } : {}) }, ...(activeCategory ? [{ label: activeCategory.name }] : [])]} />

        <div className="md:grid md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
          {/* Desktop sidebar */}
          <aside className="hidden md:block">
            <div className="sticky top-32 max-h-[calc(100dvh-9rem)] space-y-6 overflow-y-auto overscroll-contain">
              <nav aria-label="Catalog categories">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Categories</p>
                <ul className="mt-2 space-y-0.5">
                  {[{ slug: "all", name: "All products" }, ...categories].map((item) => (
                    <li key={item.slug}>
                      <Button variant="ghost"
                        type="button"
                        aria-current={category === item.slug ? "page" : undefined}
                        onClick={() => { setCategory(item.slug); syncUrl({ q: query, category: item.slug, sort, availability, price }); }}
                        className={`flex min-h-11 h-auto w-full items-center justify-between gap-2 whitespace-normal rounded-lg px-3 py-2 text-left text-sm ${category === item.slug ? "bg-primary/12 text-primary" : "text-foreground/85 hover:bg-secondary"}`}
                      >
                        {item.name}
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {availabilityCounts(item.slug === "all" ? products : products.filter((p) => p.category?.slug === item.slug)).available} available now
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
              </nav>
              {filterGroups}
            </div>
          </aside>

          <div className="min-w-0">
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <h1 ref={headingRef} tabIndex={-1} className="min-w-0 font-display text-[22px] font-semibold md:text-3xl">{activeCategory?.name ?? "Catalog"}</h1>
              <span role="status" aria-live="polite" aria-atomic="true" className="min-w-0 pb-1 font-mono text-xs text-muted-foreground">
                {availability === "available"
                  ? `${counts.available} available now`
                  : `${visible.length} listed / ${counts.available} available now / ${counts.comingSoon} coming soon / ${counts.unavailable} unavailable`}
              </span>
            </div>

            <nav aria-label="Product types" className="mt-3 hidden flex-wrap gap-2 md:flex">
              {([
                ["all", "All"],
                ["software", "Software"],
                ["subscriptions", "Subscriptions"],
                ["gift-cards", "Gift cards"],
                ["game-top-ups", "Game top-ups"],
              ] as const).map(([slug, label]) => (
                <Button key={slug} variant={category === slug ? "primary" : "outline"} className="min-h-11" aria-pressed={category === slug} onClick={() => {
                  setCategory(slug);
                  syncUrl({ q: query, category: slug, sort, availability, price });
                }}>{label}</Button>
              ))}
            </nav>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button ref={filterButtonRef} variant="outline" onClick={() => setFiltersOpen(true)} className="h-11 gap-1.5 rounded-full border-border bg-card px-3 text-[13px] md:hidden">
                <SlidersHorizontal className="size-4 text-primary" /> Filters{filterCount ? ` (${filterCount})` : ""}
              </Button>
              {sortSelect}
              {query && (
                <Button type="button" variant="outline" aria-label="Clear search" onClick={() => { setQuery(""); syncUrl({ q: "", category, sort, availability, price }); focusAfterClear(); }} className="h-11 max-w-full gap-1 rounded-full border-primary/40 bg-primary/10 px-3 text-[13px] text-primary">
                  <span className="truncate">{query}</span><X className="size-3.5 shrink-0" aria-hidden="true" />
                </Button>
              )}
            </div>

            {visible.length ? (
              <>
                <h2 className="sr-only">All products</h2>
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                  {visible.slice(0, shown).map((product, index) => (
                    <ProductCard key={product.id} product={product} priority={index < 4} />
                  ))}
                </div>
                {visible.length > shown && (
                  <div className="mt-6 text-center">
                    <Button variant="outline" onClick={() => setShown((n) => n + PAGE_SIZE)} aria-controls="catalog-load-status">
                      Show more ({visible.length - shown} left)
                    </Button>
                  </div>
                )}
                {notOpenCount > 0 && (
                  <p className="mt-6 text-sm text-muted-foreground">
                    {notOpenCount} more {notOpenCount === 1 ? "listing is" : "listings are"} not open for orders yet.{" "}
                    <button type="button" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" onClick={showNotOpen}>
                      Show {notOpenCount === 1 ? "it" : "them"}, labelled
                    </button>
                  </p>
                )}
              </>
            ) : notOpenCount > 0 ? (
              <EmptyState icon={PackageOpen} title="Nothing here is open for orders yet" text={`${notOpenCount} ${notOpenCount === 1 ? "listing matches but is" : "listings match but are"} not open for orders yet. ${notOpenCount === 1 ? "It is" : "They are"} labelled coming soon or unavailable and cannot be ordered.`} action={<>
                <Button variant="outline" size="sm" onClick={showNotOpen}>Show {notOpenCount === 1 ? "that listing" : `those ${notOpenCount} listings`}</Button>
                <div className="mt-3 flex flex-wrap justify-center gap-3 text-sm"><Button type="button" variant="ghost" size="sm" onClick={clearAllAndFocus}>See what you can order now</Button><Link to="/track-order" className="inline-flex min-h-11 items-center underline">Track an order</Link><Link to="/support" className="inline-flex min-h-11 items-center underline">Contact support</Link></div>
              </>} />
            ) : (
              <EmptyState icon={SearchX} title={query ? "No products match that search" : "No products match these filters"} text={query ? "Try a different word, or clear the search and filters." : "Try a different filter, or reset the filters to see what you can order now."} action={<>
                <div className="flex flex-wrap justify-center gap-2"><Button type="button" variant="outline" size="sm" className="min-h-11" onClick={clearAllAndFocus}>{query || filterCount ? "Reset filters" : "Browse all products"}</Button><Link to="/track-order" className="inline-flex min-h-11 items-center px-2 text-sm underline">Track an order</Link><Link to="/support" className="inline-flex min-h-11 items-center px-2 text-sm underline">Contact support</Link></div>
                <nav aria-label="Browse product categories" className="mt-3 flex flex-wrap justify-center gap-3 text-sm">
                  {categories.map((item) => <Link key={item.id} to="/categories/$slug" params={{ slug: item.slug }} className="inline-flex min-h-11 items-center text-primary underline">{item.name}</Link>)}
                </nav>
                <div className="mt-3 flex flex-wrap justify-center gap-3 text-sm"><Link to="/categories" className="inline-flex min-h-11 items-center underline">Browse categories</Link><Link to="/faq" className="inline-flex min-h-11 items-center underline">Read the FAQ</Link><Link to="/support" className="inline-flex min-h-11 items-center underline">Ask support</Link></div>
              </>} />
            )}
            <p id="catalog-load-status" role="status" aria-live="polite" aria-atomic="true" className="sr-only">Showing {Math.min(shown, visible.length)} of {visible.length} products.</p>

            <p className="mt-10 max-w-[62ch] text-xs text-muted-foreground">
              {activeCategory ? `${honestCategoryDescription(activeCategory, products)} ` : ""}
              {orderableSummary(activeCategory ? products.filter((p) => p.category?.slug === activeCategory.slug) : products)}{" "}
              Each product page shows the region, delivery method and what we need from you. {listPriceSentence(isPayIdEnabled())}
            </p>
          </div>
        </div>
      </main>

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent side="bottom" onCloseAutoFocus={() => filterButtonRef.current?.focus()} aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto rounded-t-lg border-border bg-background px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center motion-reduce:transition-none motion-reduce:animate-none">
          <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-foreground/20" aria-hidden="true" />
          <SheetTitle className="font-display text-lg font-semibold">Filters</SheetTitle>
          <fieldset className="mt-4">
            <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Categories</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {[{ slug: "all", name: "All products" }, ...categories].map((item) => (
                <Button key={item.slug} variant="outline" aria-pressed={category === item.slug} className={chip(category === item.slug)} onClick={() => { setCategory(item.slug); syncUrl({ q: query, category: item.slug, sort, availability, price }); }}>{item.name}</Button>
              ))}
            </div>
          </fieldset>
          <div className="mt-4">{filterGroups}</div>
          <div className="mt-6 flex gap-2">
            <Button type="button" variant="outline" className="flex-1" onClick={() => { setCategory("all"); setPlatform("all"); setRegion("all"); setAvailability(DEFAULT_AVAILABILITY); setPrice("all"); syncUrl({ q: query, category: "all", sort, platform: "all", region: "all", availability: DEFAULT_AVAILABILITY, price: "all" }); }}>Reset</Button>
            <Button className="flex-1" onClick={() => setFiltersOpen(false)}>Show {visible.length} {visible.length === 1 ? "product" : "products"}</Button>
          </div>
        </SheetContent>
      </Sheet>
      <SiteFooter />
    </div>
  );
}
