import { isOrderable, NPR_PER_AUD_GUIDE, STATUS_LABEL } from "./format";
import { pricesHidden } from "./price-visibility";

export type AvailabilityVariant = {
  sku: string;
  name: string;
  status: string;
  price_minor: number;
  currency: string;
  is_default?: boolean;
  sort_order?: number;
};

export type AvailabilityProduct = {
  slug: string;
  status: string;
  currency: string;
  tags?: readonly string[] | null;
  variants: readonly AvailabilityVariant[];
};

/** Currencies the storefront can price and sell in: NPR (QR or bank transfer) and AUD (PayID). */
export const STOREFRONT_CURRENCIES: ReadonlySet<string> = new Set(["NPR", "AUD"]);

/** Variants that can actually be purchased, priced in the product's own storefront currency (NPR or AUD). */
export function purchasableVariants<T extends AvailabilityProduct>(product: T): T["variants"][number][] {
  if (pricesHidden(product) || !isOrderable(product.status) || !STOREFRONT_CURRENCIES.has(product.currency)) return [];
  return product.variants.filter((variant) =>
    isOrderable(variant.status) && variant.price_minor > 0 && variant.currency === product.currency
  );
}

export function isPurchasableVariant(product: AvailabilityProduct, variant: AvailabilityVariant): boolean {
  return purchasableVariants(product).some((candidate) => candidate.sku === variant.sku);
}

/** Lowest purchasable variant; used by both the catalog card and the product-page initial selection. */
export function lowestPurchasableVariant<T extends AvailabilityProduct>(product: T): T["variants"][number] | null {
  return [...purchasableVariants(product)].sort((a, b) =>
    a.price_minor - b.price_minor || (a.sort_order ?? 0) - (b.sort_order ?? 0)
  )[0] ?? null;
}

export function lowestPurchasablePrice(product: AvailabilityProduct): number | null {
  return lowestPurchasableVariant(product)?.price_minor ?? null;
}

/** Keep an explicitly requested orderable option; otherwise select the same lowest option shown on the card. */
export function selectProductVariant<T extends AvailabilityProduct>(product: T, requestedSku?: string): T["variants"][number] | null {
  const eligible = purchasableVariants(product);
  if (eligible.length) {
    return eligible.find((variant) => variant.sku === requestedSku) ?? lowestPurchasableVariant(product);
  }
  return product.variants.find((variant) => variant.sku === requestedSku) ??
    product.variants.find((variant) => variant.is_default) ??
    product.variants[0] ??
    null;
}

/** Presentation only: mirror the existing product-page purchase requirements. */
export function isPurchasable(product: AvailabilityProduct): boolean {
  return purchasableVariants(product).length > 0;
}

export function isComingSoon(product: AvailabilityProduct): boolean {
  return pricesHidden(product) || (isOrderable(product.status) && !isPurchasable(product) &&
    product.variants.some((variant) => variant.status === "coming_soon"));
}

/** Published products that are neither currently orderable nor marked as coming soon. */
export function isUnavailable(product: AvailabilityProduct): boolean {
  return !isPurchasable(product) && !isComingSoon(product);
}

export function availabilityLabel(product: AvailabilityProduct): string {
  if (isPurchasable(product)) return "Available now";
  if (isComingSoon(product)) return "Coming soon";
  return isOrderable(product.status) ? "Unavailable" : STATUS_LABEL[product.status] ?? "Unavailable";
}

/** Counts the supplied product set using the same purchasability rules as cards and pages. */
export function availabilityCounts(products: readonly AvailabilityProduct[]) {
  const available = products.filter(isPurchasable).length;
  const comingSoon = products.filter(isComingSoon).length;
  return {
    available,
    comingSoon,
    unavailable: products.length - available - comingSoon,
  };
}

/**
 * Cross-currency comparison value in NPR minor units (paisa). AUD cents are converted with the
 * NPR_PER_AUD_GUIDE reading rate (A$20.00 = 2000 cents becomes about Rs 1,800 = 180000 paisa), so
 * A$20.00 sorts above Rs 155 instead of below it. NPR and unknown currencies are returned unchanged.
 * Comparison only: never use this value for display, cart lines or orders.
 */
export function priceMinorInNprEquivalent(minor: number, currency?: string | null): number {
  return currency === "AUD" ? Math.round(minor * NPR_PER_AUD_GUIDE) : minor;
}

/**
 * Lowest purchasable price expressed in NPR-equivalent paisa, for sorting and NPR price-band filters
 * across NPR and AUD listings. The display price stays lowestPurchasableVariant(product), which keeps
 * the winning variant's own price_minor and currency.
 */
export function lowestPurchasableNprEquivalent(product: AvailabilityProduct): number | null {
  const lowest = lowestPurchasableVariant(product);
  return lowest ? priceMinorInNprEquivalent(lowest.price_minor, lowest.currency) : null;
}
