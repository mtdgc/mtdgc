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
 * Product structured data. Offers are emitted only for variants the storefront can actually sell
 * (see purchasableVariants: not coming soon, not a sample, product and variant open, NPR price above zero).
 * A listing that cannot be ordered gets a plain Product with no offers, so it never reads as buyable.
 */
export function productJsonLd(
  product: ProductSeoProduct,
  url: string,
  reviews?: PublicReview[] | null,
): Record<string, unknown> {
  const image = product.image_url ? (product.image_url.startsWith("http") ? product.image_url : `${SITE_URL}${product.image_url}`) : undefined;
  const orderableVariants = purchasableVariants(product);
  const reviewsLd = reviewStructuredData(reviews);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.summary,
    image,
    url,
    sku: product.variants[0]?.sku ?? product.slug,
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
    ...(reviewsLd ?? {}),
    itemCondition: "https://schema.org/NewCondition",
    hasMerchantReturnPolicy: {
      "@type": "MerchantReturnPolicy",
      applicableCountry: "NP",
      merchantReturnLink: `${SITE_URL}/policies/refunds`,
    },
  };
}

/** Open Graph price tags: the lowest orderable NPR price, or nothing when the listing cannot be ordered. */
export function productPriceMeta(product: ProductSeoProduct): ProductMetaTag[] {
  const lowest = lowestPurchasableVariant(product);
  if (!lowest || !(lowest.price_minor > 0) || !Number.isFinite(lowest.price_minor)) return [];
  return [
    { property: "product:price:amount", content: (lowest.price_minor / 100).toFixed(2) },
    { property: "product:price:currency", content: "NPR" },
  ];
}

/**
 * Sitemap rule for product URLs: published, real (not a sample), open status, and at least one
 * variant the storefront can sell. Coming-soon, unavailable and sample pages stay out.
 */
export function productListedInSitemap(product: AvailabilityProduct): boolean {
  return !isSampleListing(product) && isOrderable(product.status) && purchasableVariants(product).length > 0;
}
