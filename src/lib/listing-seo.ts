import { SITE_URL } from "./format";

type ListingIdentity = { slug: string; name?: string | null };
type ProductIdentity = ListingIdentity & {
  category?: { name?: string | null } | null;
  region?: string | null;
  platform?: string | null;
  currency?: string | null;
};

const clean = (value?: string | null) => value?.trim().replace(/\s+/g, " ") || "";
const listingName = (listing: ListingIdentity, fallback: string) =>
  clean(listing.name) || clean(listing.slug.replace(/[-_]+/g, " ")) || fallback;

// Only the saved route identity contributes to the canonical, never view-state queries.
export function listingCanonical(kind: "products" | "categories", slug: string) {
  const identity = slug.split(/[?#]/, 1)[0] ?? "";
  return `${SITE_URL}/${kind}/${encodeURIComponent(identity)}`;
}

/** Price sentence for a product meta description, in the listing's own currency. */
export function productPriceMetaSentence(currency?: string | null): string {
  return currency === "AUD"
    ? "Priced in AUD and paid by PayID. Delivered after payment is verified."
    : "Priced in NPR, with an approximate AUD conversion. Delivered after payment is verified.";
}

/**
 * `orderable: false` marks a coming-soon or unavailable listing; its metadata must not read as buyable.
 * `currency` is the listing's price currency (AUD listings are described in AUD, others in NPR with an approximate AUD conversion).
 */
export function productListingSeo(product: ProductIdentity, orderable = true, currency: string | null | undefined = product.currency) {
  const name = listingName(product, "Product");
  const type = clean(product.category?.name);
  const region = clean(product.region);
  const platform = clean(product.platform);
  const details = [...new Set([name, type, region, platform].filter(Boolean))];
  return {
    title: `${details.join(" | ")} | MTDGC`,
    description: [
      orderable ? `Buy ${name} from MTDGC, Matrix Digital Goods & Commerce.` : `${name} at MTDGC, Matrix Digital Goods & Commerce: not open for orders yet.`,
      type ? `Category: ${type}.` : "",
      region ? `Region: ${region}.` : "",
      platform ? `Platform: ${platform}.` : "",
      orderable ? productPriceMetaSentence(currency) : "This listing cannot be ordered and takes no payment until it opens.",
    ].filter(Boolean).join(" "),
    url: listingCanonical("products", product.slug),
  };
}

/** `orderableCount: 0` gives an honest "nothing open yet" description instead of a shop pitch. */
export function categoryListingSeo(category: ListingIdentity & { description?: string | null }, orderableCount?: number) {
  const name = listingName(category, "Category");
  const description = clean(category.description);
  if (orderableCount === 0) {
    return {
      title: `${name} | MTDGC`,
      description: `${name} at MTDGC, Matrix Digital Goods & Commerce: no listings are open for orders yet. Planned listings are labelled coming soon.`,
      url: listingCanonical("categories", category.slug),
    };
  }
  return {
    title: `${name} | MTDGC`,
    description: `Shop ${name} at MTDGC, Matrix Digital Goods & Commerce, for Nepal and Australia. ${description || "Each listing shows the options, region and the details we need from you."}`,
    url: listingCanonical("categories", category.slug),
  };
}