import { loadSupabaseClientIfSession } from "@/integrations/supabase/lazy-client";
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { canonicalLinks, serializeJsonLd } from "@/lib/seo";
import { Check, Clock, Globe, MessageCircle, ShieldCheck, ShoppingBag, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { StorefrontError, StorefrontLoading } from "@/components/storefront-state";
import { StorefrontUnavailable } from "@/components/storefront-unavailable";
import { ProductArt } from "@/components/product-art";
import { ProductRegionNotice } from "@/components/product-region-notice";
import { TopupWarning } from "@/components/topup-warning";
import { PlayerIdHelp } from "@/components/player-id-help";
import { isTopup, productIdentifierHelp, validateProductDetails } from "@/lib/topup-details";
import { ProductRail, SectionHeader } from "@/components/home/rails";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { WishlistButton } from "@/components/wishlist-button";
import { getProductBySlug, type CatalogProduct, type PublicReview } from "@/lib/catalog.functions";
import { isCatalogUnavailable, loadedCatalogData, loadCatalogSlugSafely } from "@/lib/catalog-route-resilience";
import { outageHeaders, outageRobotsMeta } from "@/lib/outage-seo";
import { productListingSeo } from "@/lib/listing-seo";
import { isSampleListing, PRICE_COMING_SOON, pricesHidden } from "@/lib/price-visibility";
import { availabilityLabel, isPurchasable, isPurchasableVariant, lowestPurchasableVariant, purchasableVariants, selectProductVariant } from "@/lib/product-availability";
import { requiredProductFields } from "@/lib/product-fields";
import { safeStorageGetJson, safeStorageSet } from "@/lib/safe-storage";
import { listingRegion } from "@/lib/product-region";
import { useCart } from "@/lib/cart";
import { categoryTypeFromSlug, formatAudGuide, formatMoney, isOrderable, publicDeliveryMethod, publicDeliveryTime, SITE_URL, SUPPORT_MESSAGE, whatsappLink } from "@/lib/format";
import { enabledProviders, isPayIdEnabled } from "@/lib/payments";
import { compareAt } from "@/lib/pricing";
import { GIFT_CARD_PRICE_DISCLOSURE, isGiftCardCategory } from "@/lib/gift-card-pricing";
import { productFaqs, requirementHelp } from "@/lib/product-help";
import { orderDetailInputAttrs } from "@/lib/order-detail-input";
import { productJsonLd, productPriceMeta } from "@/lib/product-seo";
import { ApprovedReviews } from "@/components/approved-reviews";
import { ResellerNotice } from "@/components/reseller-notice";
import {
  CUSTOMER_CREDENTIAL_WARNING,
  getSafeCustomerRequirements,
  isSafeCustomerRequirements,
} from "@/lib/supplier-safety";
import { AccordionList } from "@/components/sections/accordion-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/products/$slug")({
  validateSearch: (search: Record<string, unknown>): { plan?: string | undefined } => ({
    plan: typeof search['plan'] === "string" ? search['plan'] : undefined,
  }),
  loader: ({ params }) => loadCatalogSlugSafely(async () => {
    const result = await getProductBySlug({ data: { slug: params.slug } });
    const product = result.product;
    if (!product) throw notFound();
    return { product, related: result.related, explore: result.explore, reviews: result.reviews };
  }),
  head: ({ loaderData }) => {
    const loaded = loadedCatalogData(loaderData);
    if (isCatalogUnavailable(loaderData)) {
      return { meta: [{ title: "Product unavailable | MTDGC" }, ...outageRobotsMeta(true)] };
    }
    if (!loaded?.product) {
      return { meta: [{ title: "Product not found | MTDGC" }, { name: "robots", content: "noindex" }] };
    }
    const product = loaded.product;
    const { url, title, description } = productListingSeo(product, isPurchasable(product), product.currency);
    const image = product.image_url ? (product.image_url.startsWith("http") ? product.image_url : `${SITE_URL}${product.image_url}`) : undefined;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
        { property: "og:url", content: url },
        { property: "og:type", content: "product" },
        // Placeholder sample listings stay out of search results until they are real offers.
        ...(isSampleListing(product) ? [{ name: "robots", content: "noindex" }] : []),
        ...(image ? [
          { property: "og:image", content: image },
          { property: "og:image:alt", content: `${product.name} from MTDGC` },
          { name: "twitter:image", content: image },
          { name: "twitter:image:alt", content: `${product.name} from MTDGC` },
        ] : []),
        ...productPriceMeta(product),
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: canonicalLinks(url ),
      scripts: [
        {
          type: "application/ld+json",
          children: serializeJsonLd(productJsonLd(product, url, loaded.reviews)),
        },
        {
          type: "application/ld+json",
          children: serializeJsonLd({
            "@context": "https://schema.org", "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
              { "@type": "ListItem", position: 2, name: "Catalog", item: `${SITE_URL}/catalog` },
              ...(product.category ? [{ "@type": "ListItem", position: 3, name: product.category.name, item: `${SITE_URL}/categories/${product.category.slug}` }] : []),
              { "@type": "ListItem", position: product.category ? 4 : 3, name: product.name, item: url },
            ],
          }),
        },
      ],
    };
  },
  headers: ({ loaderData }) => outageHeaders(isCatalogUnavailable(loaderData)),
  component: ProductPage,
  pendingComponent: StorefrontLoading,
  errorComponent: StorefrontError,
});

function ProductPage() {
  const data = Route.useLoaderData();
  if (isCatalogUnavailable(data)) return <StorefrontUnavailable title="This product could not load" />;
  return <ProductContent data={data} />;
}

function ProductContent({ data }: { data: { product: CatalogProduct; related: CatalogProduct[]; explore: CatalogProduct[]; reviews: PublicReview[] } }) {
  const { product, related, explore, reviews } = data;
  // Related rails only hold orderable products; when none share this category, say so plainly.
  const relatedTitle = related.every((item) => item.category?.slug === product.category?.slug) ? "More like this" : "You can order these now";
  const { add, setDrawerOpen } = useCart();
  const { plan } = Route.useSearch();
  const selectedVariant = selectProductVariant(product, plan);
  const selectedSku = selectedVariant?.sku ?? "";
  const unsafeRequirement = !isSafeCustomerRequirements(product.requirements);
  const safeRequirements = getSafeCustomerRequirements(product.requirements);
  const [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    let saved: Record<string, string> = {};
    const storedFields = safeStorageGetJson<unknown>("local", "mtdgc-fields-v1", {});
    if (storedFields && typeof storedFields === "object" && !Array.isArray(storedFields)) {
      saved = Object.fromEntries(Object.entries(storedFields).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    }
    const initial: Record<string, string> = {};
    for (const r of safeRequirements) if (saved[r]) initial[r] = saved[r];
    setFields(requiredProductFields(safeRequirements, initial));
    void (async () => {
      // Signed-out visitors skip Supabase JS; only a stored session (or auth callback) loads it.
      const supabase = await loadSupabaseClientIfSession();
      if (!supabase) return;
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      const { data: p } = await supabase.from("profiles").select("delivery_email").eq("id", data.user.id).maybeSingle();
      const mail = p?.delivery_email || data.user.email;
      if (!mail || !active) return;
      setFields((c) => {
        const n = { ...c };
        for (const r of safeRequirements) if (/email/i.test(r) && !n[r]) n[r] = mail;
        return n;
      });
    })().catch(() => {
      // Prefill is optional; a failed client load or profile read must not raise an unhandled rejection.
    });
    return () => { active = false; };
  }, [product.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState<string | null>(null);
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});

  const variant = selectedVariant;
  const hidePrices = pricesHidden(product);
  const orderable = !unsafeRequirement && !!variant && isPurchasableVariant(product, variant);
  const selectedAvailability = unsafeRequirement
    ? "Temporarily unavailable"
    : variant
      ? availabilityLabel({ ...product, variants: [variant] })
      : availabilityLabel(product);

  const regionText = listingRegion(product.region) ?? "";
  const needsRegionConfirm = categoryTypeFromSlug(product.category?.slug ?? "") === "gift_card" && regionText.length > 0;
  const regionConfirmationKey = `${product.id}:${regionText}`;
  const [confirmedRegionKey, setConfirmedRegionKey] = useState<string | null>(null);
  const regionConfirmed = confirmedRegionKey === regionConfirmationKey;
  const regionRef = useRef<HTMLInputElement>(null);

  const navigate = useNavigate();
  const addToCart = (buyNow = false) => {
    if (!variant || !orderable) return;
    if (needsRegionConfirm && !regionConfirmed) {
      setError(`Please confirm this code works in your ${regionText} account before continuing.`);
      regionRef.current?.focus();
      return;
    }
    const validation = validateProductDetails(safeRequirements, fields);
    const missing = Object.keys(validation);
    setDetailErrors(validation);
    if (missing.length) {
      setError(`Please check: ${missing.join(", ")}.`);
      setInvalidFields(missing);
      fieldRefs.current[missing[0] ?? ""]?.focus();
      return;
    }
    setError(null);
    setInvalidFields([]);
    add({
      sku: variant.sku,
      productSlug: product.slug,
      productName: product.name,
      variantName: variant.name,
      priceMinor: variant.price_minor,
      image: product.image_url,
      region: product.region,
      ...((variant.currency ?? product.currency) === "AUD" ? { currency: "AUD" as const } : {}),
      categorySlug: product.category?.slug,
      fields: requiredProductFields(safeRequirements, fields),
    });
    if (buyNow) void navigate({ to: "/checkout" });
    else setDrawerOpen(true);
  };

  const hasDetails = safeRequirements.length > 0;
  const packStep = hasDetails || unsafeRequirement ? 2 : 1;
  const payStep = packStep + 1;
  const wa = whatsappLink(`${SUPPORT_MESSAGE} with ${product.name}`);
  const variantWas = orderable && variant ? compareAt(variant) : null;
  const productType = categoryTypeFromSlug(product.category?.slug ?? "");
  const isPlan = productType === "software" || productType === "subscription";
  const isGiftCard = isGiftCardCategory(product.category?.slug);
  const deliveryTime = publicDeliveryTime(product.delivery_time);
  const deliveryMethod = publicDeliveryMethod(product.delivery_method);
  const priceCurrency = variant?.currency ?? product.currency;
  const priceAud = priceCurrency === "AUD";
  const priceText = (minor: number) => formatMoney(minor, priceCurrency);
  // An item already priced in AUD never shows an AUD guide under its price.
  const audGuide = orderable && variant && !hidePrices && !priceAud ? formatAudGuide(variant.price_minor) : null;
  const providers = enabledProviders(priceAud ? "AUD" : "NPR");

  const purchaseDetails = [
    { label: "Region", value: product.region?.trim() },
    { label: "Platform", value: product.platform?.trim() },
    { label: "Delivery method", value: deliveryMethod },
    { label: "Required customer details", value: unsafeRequirement ? "Unavailable pending review" : safeRequirements.map((item) => item.trim()).filter(Boolean).join(", ") },
  ].filter((item) => item.value);
  const purchaseDetailsBlock = purchaseDetails.length > 0 ? (
    <dl aria-label="Product purchase details" className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-3 text-xs">
      {purchaseDetails.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="mt-0.5 leading-snug [overflow-wrap:anywhere]">{item.value}</dd>
        </div>
      ))}
    </dl>
  ) : null;

  const StepTitle = ({ n, children }: { n: number; children: React.ReactNode }) => (
    <h2 className="flex items-center gap-2.5 font-display text-[16px] font-semibold md:text-lg">
      <span className="grid size-7 place-items-center rounded-full border border-primary/50 bg-primary/10 font-mono text-xs font-bold text-primary">{n}</span>
      {children}
    </h2>
  );

  const trust = (
    <ul className="space-y-2 text-[13px] text-foreground/85">
      <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />{priceAud ? "Pay the AUD total by PayID from your Australian bank app. Delivery follows payment verification." : "Pay the NPR total by QR code or bank transfer. Delivery follows payment verification."}</li>
      <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" /><span>Refunds follow our <Link to="/policies/refunds" className="text-primary underline underline-offset-2">refund policy</Link>.</span></li>
      <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" /><span>{CUSTOMER_CREDENTIAL_WARNING}</span></li>
      {wa && <li className="flex gap-2"><MessageCircle className="mt-0.5 size-4 shrink-0 text-primary" /><span>Questions first? <a href={wa} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Ask on WhatsApp</a>.</span></li>}
    </ul>
  );

  const addLabel = product.category?.slug === "gift-cards" ? "Get gift card" : product.category?.slug === "subscriptions" ? "Get subscription" : "Add to cart";

  const comingSoon = (
    <Button size="lg" variant="outline" className="flex-1" disabled aria-disabled="true">{selectedAvailability}</Button>
  );

  const actions = !orderable ? <div className="flex gap-2">{comingSoon}</div> : (
    <div className="flex gap-2">
      <Button variant="outline" size="lg" className="flex-1" disabled={!orderable} onClick={() => addToCart(false)}>
        <ShoppingBag className="size-4" /> {addLabel}
      </Button>
      <Button size="lg" className="flex-1" disabled={!orderable} onClick={() => addToCart(true)}>
        {orderable ? "Buy now" : "Not open yet"}
      </Button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-6xl px-4 pb-72 pt-3 md:pb-16 md:pt-6">
        <Breadcrumbs
          items={[
            { label: "Home", to: "/" },
            { label: "Catalog", to: "/catalog" },
            ...(product.category ? [{ label: product.category.name, to: "/categories/$slug", params: { slug: product.category.slug } }] : []),
            { label: product.name },
          ]}
        />

        <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-10">
          {/* Left: art and, on desktop, the sticky order summary */}
          <div className="md:sticky md:top-32 md:self-start">
            <div className="flex gap-4 md:block">
              <div className="w-[38%] shrink-0 overflow-hidden rounded-2xl border border-border md:w-full">
                <ProductArt product={product} priority sizes="(max-width: 768px) 40vw, 440px" />
              </div>
              <div className="min-w-0 md:hidden">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">{product.brand}</p>
                {/* Visual title on phones only; the single H1 is below and stays in the accessibility tree. */}
                <p aria-hidden="true" className="mt-1 font-display text-[22px] font-semibold leading-tight">{product.name}</p>
                <p className="mt-1 line-clamp-3 text-[13px] text-muted-foreground">{product.summary}</p>
                <ResellerNotice className="mt-2" />
              </div>
            </div>

            <div className="mt-5 hidden rounded-2xl border border-border bg-card p-5 md:block">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Order summary</p>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{isGiftCard ? "Face value / denomination" : "Selected option"}</p>
                  <p className="mt-1 font-display text-sm">{variant?.name ?? "Choose an option"}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{orderable ? (isGiftCard ? "MTDGC selling price" : "Price") : "Availability"}</p>
                  <p className="font-mono text-xl font-bold text-price">
                    {hidePrices ? PRICE_COMING_SOON : orderable && variant ? priceText(variant.price_minor) : selectedAvailability}
                    {orderable && variantWas && <span className="ml-2 text-sm font-normal text-muted-foreground line-through">{priceText(variantWas)}</span>}
                  </p>
                  {audGuide && <p className="font-mono text-[11px] text-muted-foreground">{audGuide}</p>}
                </div>
              </div>
              {audGuide && <p className="mt-2 text-[11px] text-muted-foreground">{isPayIdEnabled() ? "You pay the NPR price for this item at checkout. The A$ amount is an approximate conversion for customers in Australia. Products priced in AUD are paid in AUD by PayID." : "You pay the NPR price for this item at checkout. The A$ amount is an approximate conversion for customers in Australia."}</p>}
              {deliveryTime && <p className="mt-1 text-xs text-muted-foreground">{deliveryTime}</p>}
              {purchaseDetailsBlock && <div className="mt-3">{purchaseDetailsBlock}</div>}
              {regionText && <div className="mt-3"><ProductRegionNotice region={regionText} /></div>}
              {isTopup(product.category?.slug) && <div className="mt-3"><TopupWarning fields={safeRequirements} /></div>}
              <div className="mt-4">{actions}</div>
              <div className="mt-4 border-t border-border pt-4">{trust}</div>
            </div>
          </div>

          {/* Right: details and steps */}
          <div className="min-w-0">
            <p className="hidden font-mono text-[11px] uppercase tracking-[0.14em] text-primary md:block">{product.brand}</p>
            <h1 className="sr-only md:not-sr-only md:mt-1 md:font-display md:text-4xl md:font-semibold">{product.name}</h1>
            <div className="hidden md:block">
              <p className="mt-2 text-sm text-muted-foreground">{product.summary}</p>
              <ResellerNotice className="mt-2" />
            </div>

            <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{variant?.name ? `${variant.name}. ` : ""}{selectedAvailability}{orderable && variant && !hidePrices ? `. ${priceText(variant.price_minor)}` : ""}</p>
            <ul className="mt-1 flex flex-wrap gap-1.5 md:mt-4">
              <li className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] ${orderable ? "border-primary/40 text-primary" : "border-warn/40 text-warn"}`}>{selectedAvailability}</li>
              {!isPlan && deliveryMethod && <li className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px]"><Zap className="size-3.5 text-primary" />{deliveryMethod}</li>}
              {!isPlan && product.region && <li className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px]"><Globe className="size-3.5 text-primary" />{product.region}</li>}
              {!isPlan && deliveryTime && <li className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px]"><Clock className="size-3.5 text-primary" />{deliveryTime}</li>}
              {!isPlan && product.platform && <li className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px]">{product.platform}</li>}
            </ul>
            {regionText && <div className="mt-4"><ProductRegionNotice region={regionText} /></div>}
            {/* Phones: purchase details sit in the page, not in the sticky bar. */}
            {purchaseDetailsBlock && <div className="mt-4 md:hidden">{purchaseDetailsBlock}</div>}
            {isPlan && (deliveryMethod || deliveryTime) && (
              <dl className="mt-4 space-y-2 text-sm">
                {deliveryMethod && <div className="grid grid-cols-1 gap-1 sm:grid-cols-2"><dt className="text-muted-foreground">You receive</dt><dd>{deliveryMethod}</dd></div>}
                {deliveryTime && <div className="grid grid-cols-1 gap-1 sm:grid-cols-2"><dt className="text-muted-foreground">Delivery</dt><dd>{deliveryTime}</dd></div>}
              </dl>
            )}

            {unsafeRequirement ? (
              <section role="alert" className="mt-6 rounded-2xl border border-destructive/40 bg-card p-4 md:p-5">
                <StepTitle n={1}>Ordering temporarily unavailable</StepTitle>
                <p className="mt-3 text-sm text-muted-foreground">The saved customer requirements include information MTDGC must not collect. Ordering is paused until the listing is reviewed. {CUSTOMER_CREDENTIAL_WARNING}</p>
              </section>
            ) : hasDetails && (
              <section className="mt-6 rounded-2xl border border-border bg-card p-4 md:p-5">
                <StepTitle n={1}>Your details</StepTitle>
                <p role="note" className="mt-3 text-xs text-muted-foreground">{CUSTOMER_CREDENTIAL_WARNING}</p>
                {isTopup(product.category?.slug) && <div className="mt-3"><TopupWarning fields={safeRequirements} /><PlayerIdHelp brand={product.brand} /></div>}
                <div className="mt-4 space-y-3">
                  {safeRequirements.map((requirement, index) => {
                    const help = productIdentifierHelp(product.name, requirement) ?? requirementHelp(requirement);
                    const id = `req-${index}-${requirement.replace(/\W+/g, "-").toLowerCase()}`;
                    return (
                      <div key={requirement}>
                        <label htmlFor={id} className="font-display text-xs text-muted-foreground">{requirement}</label>
                        <input
                          ref={(node) => { fieldRefs.current[requirement] = node; }}
                          id={id}
                          required
                          maxLength={120}
                          {...orderDetailInputAttrs(requirement)}
                          aria-invalid={invalidFields.includes(requirement)}
                          aria-describedby={[help ? `${id}-help` : "", invalidFields.includes(requirement) ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined}
                          value={fields[requirement] ?? ""}
                          onChange={(event) => { const v = event.target.value; setFields((current) => ({ ...current, [requirement]: v })); const storedAll = safeStorageGetJson<unknown>("local", "mtdgc-fields-v1", {}); const all: Record<string, unknown> = storedAll && typeof storedAll === "object" && !Array.isArray(storedAll) ? { ...(storedAll as Record<string, unknown>) } : {}; all[requirement] = v; safeStorageSet("local", "mtdgc-fields-v1", JSON.stringify(all)); if (invalidFields.includes(requirement)) { setInvalidFields((current) => current.filter((label) => label !== requirement)); if (error?.startsWith("Please check:")) setError(null); } }}
                          className="mt-1 h-11 w-full rounded-xl border border-border bg-secondary px-3 font-mono text-sm outline-none focus:border-primary aria-[invalid=true]:border-destructive"
                        />
                        {help && <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">{help}</p>}
                        {invalidFields.includes(requirement) && <p id={`${id}-error`} className="mt-1 text-xs text-destructive">{detailErrors[requirement]}</p>}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {product.variants.length > 0 && (
              <section className="mt-4 rounded-2xl border border-border bg-card p-4 md:p-5">
                <fieldset>
                  <legend className="contents"><StepTitle n={packStep}>{isGiftCard ? "Choose a denomination" : "Choose an option"}</StepTitle></legend>
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {product.variants.map((item) => {
                      const selected = selectedSku === item.sku;
                      const itemOrderable = !unsafeRequirement && isPurchasableVariant(product, item);
                      const was = itemOrderable ? compareAt(item) : null;
                      const itemAvailability = availabilityLabel({ ...product, variants: [item] });
                      return (
                        <label
                          key={item.sku}
                          className={`relative flex has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background ${itemOrderable ? "cursor-pointer" : "cursor-not-allowed border-dashed"} flex-col gap-1 rounded-xl border p-3 transition-colors ${selected ? "border-primary bg-primary/10" : "border-border bg-secondary/60 hover:border-primary/40"}`}
                        >
                          <input type="radio" name="variant" value={item.sku} checked={selected} disabled={!itemOrderable} onChange={() => void navigate({ to: "/products/$slug", params: { slug: product.slug }, search: (previous) => ({ ...previous, plan: item.sku }), replace: true })} className="sr-only" />
                          {selected && <Check className="absolute right-2 top-2 size-4 text-primary" aria-hidden="true" />}
                          <span className="pr-5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{isGiftCard ? "Face value" : "Option"}</span>
                          <span className="pr-5 font-mono text-[13px] font-medium leading-tight">{item.name}</span>
                          <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{itemOrderable ? (isGiftCard ? "MTDGC selling price" : "Price") : "Availability"}</span>
                          <span className="font-mono text-sm font-bold text-price">{hidePrices ? PRICE_COMING_SOON : itemOrderable ? formatMoney(item.price_minor, item.currency ?? product.currency) : itemAvailability}</span>
                          {itemOrderable && !hidePrices && (item.currency ?? product.currency) !== "AUD" && <span className="font-mono text-xs text-muted-foreground">{formatAudGuide(item.price_minor)}</span>}
                          {itemOrderable && was && <span className="font-mono text-xs text-muted-foreground line-through">{formatMoney(was, item.currency ?? product.currency)}</span>}
                          {item.status === "low_stock" && <span className="font-mono text-xs uppercase text-warn">Limited</span>}
                          <span className="font-mono text-xs text-muted-foreground">{itemAvailability}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                {isGiftCard && <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
                {variant?.status === "low_stock" && (
                  <p className="mt-3 text-xs text-muted-foreground">Limited supply on this option. If it runs out after you order, we tell you and refund your payment.</p>
                )}
              </section>
            )}

            <section className="mt-4 rounded-2xl border border-border bg-card p-4 md:p-5">
              <StepTitle n={payStep}>How you pay</StepTitle>
              <ul className="mt-3 space-y-2">
                {providers.map((provider) => (
                  <li key={provider.id} className="rounded-xl border border-border bg-secondary/60 p-3">
                    <p className="font-display text-sm font-medium">{provider.label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{provider.description}</p>
                  </li>
                ))}
              </ul>
              <ol aria-label="How payment works" className="mt-3 space-y-1.5 text-xs text-foreground/85">
                <li className="flex gap-2"><span className="font-mono text-primary">1.</span><span>{priceAud ? "Place your order. Your order page shows the PayID details for the AUD total." : "Place your order. Your order page shows the QR code or bank details for the NPR total."}</span></li>
                <li className="flex gap-2"><span className="font-mono text-primary">2.</span><span>Pay that total, then upload your payment confirmation.</span></li>
                <li className="flex gap-2"><span className="font-mono text-primary">3.</span><span>We verify the payment, then deliver. Contact support with your order number if it is taking longer than expected.</span></li>
              </ol>
            </section>

            {orderable && needsRegionConfirm && (
              <section aria-label="Region confirmation" className="mt-4 rounded-2xl border border-primary/40 bg-primary/5 p-4">
                <p className="flex gap-2 text-sm"><Globe className="mt-0.5 size-4 shrink-0 text-primary" /><span>This code is for <strong>{regionText}</strong> accounts only. A code for another region will not redeem on your account.</span></p>
                <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                  <input
                    ref={regionRef}
                    type="checkbox"
                    required
                    checked={regionConfirmed}
                    onChange={(e) => { setConfirmedRegionKey(e.target.checked ? regionConfirmationKey : null); if (e.target.checked) setError(null); }}
                    className="size-5 shrink-0 accent-primary"
                  />
                  <span>I confirm my account region is {regionText}.</span>
                </label>
              </section>
            )}

            {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

            <div className="mt-5 flex items-center gap-3">
              <WishlistButton productId={product.id} productName={product.name} />
            </div>

            <div className="mt-6 rounded-2xl border border-border bg-card p-4 md:hidden">{trust}</div>

            <Tabs defaultValue="about" className="mt-6 rounded-2xl border border-border bg-card p-3 md:p-4">
              <TabsList className="grid h-auto w-full grid-cols-3 gap-1 bg-secondary/60 p-1">
                <TabsTrigger value="about" className="min-h-11 px-1 text-xs data-[state=active]:text-primary sm:text-sm">About</TabsTrigger>
                <TabsTrigger value="redeem" className="min-h-11 px-1 text-xs data-[state=active]:text-primary sm:text-sm">How to redeem</TabsTrigger>
                <TabsTrigger value="refund" className="min-h-11 px-1 text-xs data-[state=active]:text-primary sm:text-sm">Refunds</TabsTrigger>
              </TabsList>
              <TabsContent value="about" className="px-1 pt-2">
                <h2 className="sr-only">About this product</h2>
                <p className="text-sm text-foreground/80">{product.description}</p>
              </TabsContent>
              <TabsContent value="redeem" className="px-1 pt-2">
                <h2 className="sr-only">How to redeem</h2>
                {(product.redemption_instructions || deliveryMethod) && <p className="text-sm text-foreground/80">{product.redemption_instructions || deliveryMethod}</p>}
              </TabsContent>
              <TabsContent value="refund" className="px-1 pt-2">
                <h2 className="sr-only">Refund eligibility</h2>
                <p className="text-sm text-foreground/80">{product.refund_eligibility}</p>
                <Link to="/policies/refunds" className="mt-2 inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-2">Read the full refund policy</Link>
              </TabsContent>
            </Tabs>

            <section className="mt-6" aria-labelledby="product-questions">
              <h2 id="product-questions" className="font-display text-base font-semibold">Questions about this product</h2>
              <AccordionList
                className="mt-2"
                items={productFaqs(product).map((faq) => ({ id: faq.q, title: faq.q, content: <p>{faq.a}</p> }))}
              />
              <p className="mt-3 text-xs text-muted-foreground">
                Payment, delivery and refund basics are the same for every product. See{" "}
                <Link to="/how-it-works" className="text-primary underline underline-offset-2">how it works</Link>.
              </p>
            </section>

            <ApprovedReviews reviews={reviews} />
          </div>
        </div>

        {related.length > 0 && (
          <section className="mt-12" aria-labelledby="related-heading">
            <h2 id="related-heading" className="sr-only">{relatedTitle}</h2>
            <SectionHeader title={relatedTitle} />
            <ProductRail products={related} />
          </section>
        )}
        {explore.length > 0 && (
          <section className="mt-10" aria-labelledby="explore-heading">
            <h2 id="explore-heading" className="sr-only">Also on MTDGC</h2>
            <SectionHeader title="Also on MTDGC" subtitle="Products from other categories." />
            <ProductRail products={explore} />
          </section>
        )}
      </main>

      {/* Sticky buy bar on phones: option and price on top, labelled actions below. Region notice, details and top-up warning are shown in the page above. */}
      <div data-buy-bar className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-3 pb-[calc(0.6rem+env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-xl md:hidden">
        <div className="flex flex-col gap-2">
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-xs text-muted-foreground">{isGiftCard ? "Face value: " + (variant?.name ?? "Choose a denomination") : variant?.name ?? "Choose an option"}</p>
            <p className="flex shrink-0 items-baseline gap-2 whitespace-nowrap">
              <span className={`font-mono font-bold leading-tight text-price ${hidePrices ? "text-[13px]" : "text-[15px]"}`}>{hidePrices ? PRICE_COMING_SOON : orderable && variant ? (isGiftCard ? "MTDGC price " : "") + priceText(variant.price_minor) : selectedAvailability}</span>
              {audGuide && <span className="font-mono text-xs leading-4 text-muted-foreground">{audGuide}</span>}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp support (opens in a new tab)" className="grid size-11 shrink-0 place-items-center rounded-xl border border-border text-primary">
              <MessageCircle className="size-5" />
            </a>
          )}
          {!orderable ? (
            <Button variant="outline" className="h-11 min-w-0 flex-1 whitespace-nowrap px-5" disabled aria-disabled="true">{selectedAvailability}</Button>
          ) : (<>
          <Button variant="outline" className="h-11 min-w-0 flex-1 whitespace-nowrap px-2 text-[13px] min-[360px]:px-3 min-[360px]:text-sm" disabled={!orderable} onClick={() => addToCart(false)} aria-label={addLabel}>
            <ShoppingBag className="size-4 shrink-0" aria-hidden="true" />
            <span aria-hidden="true" className="whitespace-nowrap">{addLabel}</span>
          </Button>
          <Button className="h-11 min-w-0 flex-1 whitespace-nowrap px-3 text-[13px] min-[360px]:px-5 min-[360px]:text-sm" disabled={!orderable} onClick={() => addToCart(true)}>
            {orderable ? "Buy now" : "Not open yet"}
          </Button>
          </>)}
          </div>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
