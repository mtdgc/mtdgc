/**
 * Browser-safe helpers for the admin product editor. They only shape form
 * input; the server functions remain the source of validation and access.
 */
import { STATUS_LABEL } from "./format";
import { decimalTextToMinorUnits } from "./money";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "./supplier-safety";

export const PRODUCT_STATUSES = ["available", "low_stock", "coming_soon", "out_of_stock", "temporarily_unavailable", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** The three everyday choices come first; the rest stay available for edge cases. */
export const MAIN_STATUSES: readonly ProductStatus[] = ["available", "coming_soon", "temporarily_unavailable"];
export const OTHER_STATUSES: readonly ProductStatus[] = ["low_stock", "out_of_stock", "archived"];

export const STATUS_HELP: Record<ProductStatus, string> = {
  available: "Customers can order it.",
  low_stock: "Customers can order it; shown as low stock.",
  coming_soon: "Shown, but customers cannot order yet.",
  out_of_stock: "Shown, but customers cannot order right now.",
  temporarily_unavailable: "Shown, but ordering is paused for now.",
  archived: "Hidden from the shop.",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status.replace(/_/g, " ");
}

export function isProductStatus(value: string): value is ProductStatus {
  return (PRODUCT_STATUSES as readonly string[]).includes(value);
}

/** Lowercase, dash-separated web address part made from a name. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** Suggests a readable, upper-case SKU from the product slug and option name. */
export function suggestSku(productSlug: string, optionName: string): string {
  const base = `${productSlug}-${optionName}`;
  return slugify(base).toUpperCase().slice(0, 80).replace(/-+$/g, "");
}

/** Splits a comma, semicolon or new-line separated list, trimming blanks and duplicates. */
export function splitList(input: string, max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[,;\n]/)) {
    const item = raw.trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export type VariantDraft = { sku: string; name: string; price: string; stock: string; sort_order: string };
export type ParsedVariant = { sku: string; name: string; price_minor: number; stock_quantity: number | null; sort_order: number };

/** Checks one option row and converts NPR text to minor units, or returns a plain-language problem. */
export function parseVariantDraft(row: VariantDraft, productSlug: string, currency: ListingCurrency = "NPR"): { ok: true; value: ParsedVariant } | { ok: false; error: string } {
  const name = row.name.trim();
  if (!name) return { ok: false, error: "Add an option name, for example 60 UC or 1 month." };
  if (name.length > 80) return { ok: false, error: `Keep the option name ${name.slice(0, 20)}… under 80 characters.` };
  const priceText = row.price.replace(/,/g, "").trim();
  const price = Number(priceText);
  if (!priceText || !Number.isFinite(price) || price < 0) return { ok: false, error: `Add a price in ${currency} for ${name}.` };
  if (price > 1_000_000) return { ok: false, error: `The price for ${name} looks too high.` };
  const stockText = row.stock.trim();
  const stock = stockText === "" ? null : Number(stockText);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) return { ok: false, error: `Stock for ${name} must be a whole number, or empty if you do not track it.` };
  const sku = (row.sku.trim() || suggestSku(productSlug, name));
  if (sku.length < 2 || sku.length > 80) return { ok: false, error: `The code (SKU) for ${name} must be 2 to 80 characters.` };
  const sortText = row.sort_order.trim();
  const sort = sortText === "" ? 0 : Number(sortText);
  if (!Number.isInteger(sort) || sort < 0 || sort > 1000) return { ok: false, error: `Position for ${name} must be a whole number from 0 to 1000.` };
  return { ok: true, value: { sku, name, price_minor: decimalTextToMinorUnits(priceText) ?? Math.round(price * 100), stock_quantity: stock, sort_order: sort } };
}

/** Every editable product field as text, the way the form and CSV hold them. */
export type ProductFields = {
  name: string; slug: string; brand: string; summary: string; description: string; category_id: string;
  region: string; platform: string; delivery_method: string; delivery_time: string; requirements: string;
  redemption_instructions: string; refund_eligibility: string; tags: string;
  image_url: string; seo_title: string; seo_description: string; status: ProductStatus; is_published: boolean;
};

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Empty web address and search fields fall back to the name and summary so the owner does not write them twice. */
export function withProductDefaults<T extends ProductFields>(f: T): T {
  return {
    ...f,
    slug: f.slug.trim() || slugify(f.name),
    seo_title: f.seo_title.trim() || f.name.trim().slice(0, 70),
    seo_description: f.seo_description.trim() || f.summary.trim().slice(0, 170),
  };
}

/** Same rules as the server product schema, phrased for the owner. Used by the form and CSV import. */
export function validateProductFields(f: ProductFields): Partial<Record<keyof ProductFields, string>> {
  const e: Partial<Record<keyof ProductFields, string>> = {};
  if (f.name.trim().length < 2 || f.name.trim().length > 120) e.name = "Add a name of 2 to 120 characters.";
  if (!SLUG_PATTERN.test(f.slug.trim()) || f.slug.trim().length < 2 || f.slug.trim().length > 80) e.slug = "Use lowercase letters, numbers and dashes.";
  if (!f.brand.trim() || f.brand.trim().length > 80) e.brand = "Add the brand (up to 80 characters).";
  if (!f.summary.trim() || f.summary.trim().length > 300) e.summary = "Add a summary of up to 300 characters.";
  if (!f.description.trim() || f.description.trim().length > 4000) e.description = "Add a description of up to 4000 characters.";
  if (!f.region.trim() || f.region.trim().length > 40) e.region = "Add a region (up to 40 characters).";
  if (f.platform.trim().length > 60) e.platform = "Keep the platform under 60 characters.";
  if (!f.delivery_method.trim() || f.delivery_method.trim().length > 120) e.delivery_method = "Add a delivery method (up to 120 characters).";
  if (!f.delivery_time.trim() || f.delivery_time.trim().length > 120) e.delivery_time = "Add a delivery time (up to 120 characters).";
  const requestedDetails = splitList(f.requirements, 100);
  if (requestedDetails.length > 8) e.requirements = "Ask for at most 8 details.";
  else if (requestedDetails.some((item) => item.length > 60)) e.requirements = "Keep each detail under 60 characters.";
  else if (findUnsafeCustomerRequirement(requestedDetails)) e.requirements = UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE;
  if (f.redemption_instructions.trim().length > 2000) e.redemption_instructions = "Keep this under 2000 characters.";
  if (!f.refund_eligibility.trim() || f.refund_eligibility.trim().length > 300) e.refund_eligibility = "Add a refund note of up to 300 characters.";
  const tags = splitList(f.tags, 100);
  if (tags.length > 12) e.tags = "Use at most 12 search words.";
  else if (tags.some((t) => t.length > 40)) e.tags = "Keep each search word under 40 characters.";
  if (f.image_url.trim() && (!/^https?:\/\/\S+$/.test(f.image_url.trim()) || f.image_url.trim().length > 500)) e.image_url = "Use a full https link or leave empty.";
  if (!f.seo_title.trim() || f.seo_title.trim().length > 70) e.seo_title = "Keep the search title to 70 characters.";
  if (!f.seo_description.trim() || f.seo_description.trim().length > 170) e.seo_description = "Keep the search description to 170 characters.";
  return e;
}

/** Product fields converted to the shape saveProduct accepts. */
export function productPayload(f: ProductFields) {
  return {
    name: f.name.trim(), slug: f.slug.trim(), brand: f.brand.trim(), summary: f.summary.trim(),
    description: f.description.trim(), category_id: f.category_id || null, region: f.region.trim(),
    platform: f.platform.trim() || null, delivery_method: f.delivery_method.trim(), delivery_time: f.delivery_time.trim(),
    requirements: splitList(f.requirements, 8),
    redemption_instructions: f.redemption_instructions.trim() || null,
    refund_eligibility: f.refund_eligibility.trim(),
    tags: splitList(f.tags, 12),
    image_url: f.image_url.trim() || null, seo_title: f.seo_title.trim(), seo_description: f.seo_description.trim(),
    status: f.status, is_published: f.is_published,
  };
}
export type ProductPayload = ReturnType<typeof productPayload>;

/** Currencies a storefront listing (product and its options) can be priced and sold in. */
export const LISTING_CURRENCIES = ["NPR", "AUD"] as const;
export type ListingCurrency = (typeof LISTING_CURRENCIES)[number];

export const LISTING_CURRENCY_LABEL: Record<ListingCurrency, string> = {
  NPR: "NPR (Rs), Nepal",
  AUD: "AUD (A$), Australia",
};

export const LISTING_CURRENCY_ERROR = "Choose NPR or AUD as the listing currency.";

/** True only for the exact storefront listing currencies NPR and AUD (USD, EUR and others are rejected). */
export function isListingCurrency(value: unknown): value is ListingCurrency {
  return typeof value === "string" && (LISTING_CURRENCIES as readonly string[]).includes(value);
}

/**
 * Listing currency from admin input. Omitted, null or blank means NPR (backward compatible with older
 * admin clients). Unsupported values such as USD or EUR return null so the caller can reject them.
 */
export function normalizeListingCurrency(value: unknown): ListingCurrency | null {
  if (value === undefined || value === null) return "NPR";
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  if (!text) return "NPR";
  return isListingCurrency(text) ? text : null;
}

/**
 * Currency a saved option must use: always its product's currency, so checkout's
 * "option currency must match product currency" rule holds. A requested option currency that differs
 * from the product currency is a mismatch and returns null.
 */
export function alignedVariantCurrency(productCurrency: unknown, requested?: unknown): ListingCurrency | null {
  const product = normalizeListingCurrency(productCurrency);
  if (!product) return null;
  if (requested === undefined || requested === null || (typeof requested === "string" && !requested.trim())) return product;
  const wanted = normalizeListingCurrency(requested);
  return wanted === product ? product : null;
}

/** Short symbol shown before option prices in the admin editor. */
export function listingCurrencySymbol(currency: ListingCurrency): string {
  return currency === "AUD" ? "A$" : "Rs";
}
