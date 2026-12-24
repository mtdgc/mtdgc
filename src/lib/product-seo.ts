import { SITE_URL, isOrderable } from "./format";
import { isSampleListing } from "./price-visibility";
import { lowestPurchasableVariant, purchasableVariants, type AvailabilityProduct } from "./product-availability";
import type { PublicReview } from "./catalog.functions";
import { reviewStructuredData } from "./reviews";

export type ProductSeoVariant = AvailabilityProduct["variants"][number];

export type ProductSeoProduct = AvailabilityProduct & {
  name: string;
  brand: string;
  summary: string;
  image_url: string | null;
  category?: { slug: string; name: string } | null;
};

export type ProductMetaTag = { property: string; content: string } | { name: string; content: string };

/**
 * Absolute https URL for the Product image, or undefined when there is no usable image.
 * Site paths become https://mtdgc.com/..., protocol-relative URLs get https:, plain http:// is
 * upgraded to https://, and www.mtdgc.com is normalized to mtdgc.com. Anything else is dropped
 * so structured data never carries a relative, insecure or non-web URL.
 */
export function productJsonLdImage(imageUrl: string | null | undefined): string | undefined {
  const raw = imageUrl?.trim();
  if (!raw) return undefined;
  let absolute: string;
  if (raw.startsWith("//")) absolute = `https:${raw}`;
  else if (/^https?:\/\//i.test(raw)) absolute = raw.replace(/^http:\/\//i, "https://");
  else if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return undefined;
  else absolute = `${SITE_URL}${raw.startsWith("/") ? "" : "/"}${raw}`;
  try {
    const url = new URL(absolute);
    if (url.protocol !== "https:") return undefined;
    if (url.hostname.toLowerCase() === "www.mtdgc.com") url.hostname = "mtdgc.com";
    return url.href;
  } catch {
    return undefined;
  }
}

/**
 * Product structured data. Offers are emitted only for variants the storefront can actually sell
 * (see purchasableVariants: not coming soon, not a sample, product and variant open, NPR or AUD price above zero).
 * A listing that cannot be ordered gets a plain Product with no offers, so it never reads as buyable.
 */
export function productJsonLd(
  product: ProductSeoProduct,
  url: string,
  reviews?: PublicReview[] | null,
): Record<string, unknown> {
  const image = productJsonLdImage(product.image_url);
  const orderableVariants = purchasableVariants(product);
  // Approved reviews are shown on the page but never marked up; see reviewStructuredData.
  void reviewStructuredData(reviews);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.summary,
    image,
    url,
    sku: productLevelSku(product, orderableVariants),
    brand: { "@type": "Brand", name: product.brand },
    category: product.category?.name,
    ...(orderableVariants.length
      ? {
          offers: orderableVariants.map((variant) => ({
            "@type": "Offer",
            sku: variant.sku,
            name: variant.name,
            price: (variant.price_minor / 100).toFixed(2),
            priceCurrency: variant.currency,
            availability: variant.status === "low_stock" ? "https://schema.org/LimitedAvailability" : "https://schema.org/InStock",
            url,
          })),
        }
      : {}),
    seller: { "@type": "Organization", name: "MTDGC", legalName: "Matrix Digital Goods & Commerce", url: `${SITE_URL}/` },
    itemCondition: "https://schema.org/NewCondition",
    hasMerchantReturnPolicy: {
      "@type": "MerchantReturnPolicy",
      // The refund policy applies to every order, from Nepal (NPR) and Australia (AUD) alike.
      applicableCountry: ["NP", "AU"],
      merchantReturnLink: `${SITE_URL}/policies/refunds`,
    },
  };
}

/**
 * Product-level sku: the SKU of the first orderable option in listing order, so the Product is never
 * identified by an option that is out of stock, coming soon or otherwise not sold. Only a listing with
 * no orderable option falls back to its first variant SKU (or its slug when it has no variants).
 */
function productLevelSku(product: ProductSeoProduct, orderableVariants: readonly ProductSeoVariant[]): string {
  const firstOrderable = [...orderableVariants].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))[0];
  return firstOrderable?.sku ?? product.variants[0]?.sku ?? product.slug;
}

/** Open Graph price tags: the lowest orderable price in the listing's own currency, or nothing when it cannot be ordered. */
export function productPriceMeta(product: ProductSeoProduct): ProductMetaTag[] {
  const lowest = lowestPurchasableVariant(product);
  if (!lowest || !(lowest.price_minor > 0) || !Number.isFinite(lowest.price_minor)) return [];
  return [
    { property: "product:price:amount", content: (lowest.price_minor / 100).toFixed(2) },
    { property: "product:price:currency", content: lowest.currency === "AUD" ? "AUD" : "NPR" },
  ];
}

/**
 * Sitemap rule for product URLs: published, real (not a sample), open status, and at least one
 * variant the storefront can sell. Coming-soon, unavailable and sample pages stay out.
 */
export function productListedInSitemap(product: AvailabilityProduct): boolean {
  return !isSampleListing(product) && isOrderable(product.status) && purchasableVariants(product).length > 0;
}
