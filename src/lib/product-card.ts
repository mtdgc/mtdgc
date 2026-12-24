import type { CatalogProduct } from "@/lib/catalog.functions";
import { lowestPurchasableVariant } from "@/lib/product-availability";

/** Lowest currently purchasable price, or null when the product has no eligible NPR variant. */
export function lowestPrice(product: CatalogProduct): number | null {
  return lowestPurchasableVariant(product)?.price_minor ?? null;
}

/** Short, factual line under the product name. */
export function productMeta(product: CatalogProduct): string {
  return [product.category?.name, product.platform ?? product.region].filter(Boolean).join(" · ");
}
