/**
 * Browser-safe helpers for the admin product editor. They only shape form
 * input; the server functions remain the source of validation and access.
 */
import { STATUS_LABEL } from "./format";
import { decimalTextToMinorUnits } from "./money";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "./supplier-safety";
import { RAW_TEXT_SLACK, sanitizeCustomerText } from "./customer-text";
import { isSafeHttpUrl } from "./server-input-validation";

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

/** Largest stock value the server accepts (a Postgres integer). */
export const MAX_STOCK_QUANTITY = 2_147_483_647;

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
  // The stock column is a Postgres integer, and the server rejects anything larger.
  if (stock !== null && stock > MAX_STOCK_QUANTITY) return { ok: false, error: `Stock for ${name} must be ${MAX_STOCK_QUANTITY} or less.` };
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
  // The server cleans invisible/control characters before it checks lengths, so check the cleaned text here too.
  const clean = (value: string, multiline = false) => sanitizeCustomerText(value, { multiline });
  const cleaned = {
    name: clean(f.name), brand: clean(f.brand), summary: clean(f.summary, true), description: clean(f.description, true),
    region: clean(f.region), platform: clean(f.platform), delivery_method: clean(f.delivery_method), delivery_time: clean(f.delivery_time),
    redemption_instructions: clean(f.redemption_instructions, true), refund_eligibility: clean(f.refund_eligibility),
    seo_title: clean(f.seo_title), seo_description: clean(f.seo_description, true),
  };
  if (cleaned.name.length < 2 || cleaned.name.length > 120) e.name = "Add a name of 2 to 120 characters.";
  if (!SLUG_PATTERN.test(f.slug.trim()) || f.slug.trim().length < 2 || f.slug.trim().length > 80) e.slug = "Use lowercase letters, numbers and dashes.";
  if (!cleaned.brand || cleaned.brand.length > 80) e.brand = "Add the brand (up to 80 characters).";
  if (!cleaned.summary || cleaned.summary.length > 300) e.summary = "Add a summary of up to 300 characters.";
  if (!cleaned.description || cleaned.description.length > 4000) e.description = "Add a description of up to 4000 characters.";
  if (!cleaned.region || cleaned.region.length > 40) e.region = "Add a region (up to 40 characters).";
  if (cleaned.platform.length > 60) e.platform = "Keep the platform under 60 characters.";
  if (!cleaned.delivery_method || cleaned.delivery_method.length > 120) e.delivery_method = "Add a delivery method (up to 120 characters).";
  if (!cleaned.delivery_time || cleaned.delivery_time.length > 120) e.delivery_time = "Add a delivery time (up to 120 characters).";
  const requestedDetails = splitList(f.requirements, 100).map((item) => clean(item)).filter(Boolean);
  if (requestedDetails.length > 8) e.requirements = "Ask for at most 8 details.";
  else if (requestedDetails.some((item) => item.length > 60)) e.requirements = "Keep each detail under 60 characters.";
  else if (findUnsafeCustomerRequirement(requestedDetails)) e.requirements = UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE;
  if (cleaned.redemption_instructions.length > 2000) e.redemption_instructions = "Keep this under 2000 characters.";
  if (!cleaned.refund_eligibility || cleaned.refund_eligibility.length > 300) e.refund_eligibility = "Add a refund note of up to 300 characters.";
  const tags = splitList(f.tags, 100).map((t) => clean(t)).filter(Boolean);
  if (tags.length > 12) e.tags = "Use at most 12 search words.";
  else if (tags.some((t) => t.length > 40)) e.tags = "Keep each search word under 40 characters.";
  if (f.image_url.trim() && (!isSafeHttpUrl(f.image_url) || f.image_url.trim().length > 500)) e.image_url = "Use a full https link or leave empty.";
  if (!cleaned.seo_title || cleaned.seo_title.length > 70) e.seo_title = "Keep the search title to 70 characters.";
  if (!cleaned.seo_description || cleaned.seo_description.length > 170) e.seo_description = "Keep the search description to 170 characters.";
  // The server also rejects raw payloads longer than the stored limit plus a small slack for padding.
  const rawLimits: [keyof ProductFields, string, number][] = [
    ["name", f.name, 120], ["brand", f.brand, 80], ["summary", f.summary, 300], ["description", f.description, 4000],
    ["region", f.region, 40], ["platform", f.platform, 60], ["delivery_method", f.delivery_method, 120], ["delivery_time", f.delivery_time, 120],
    ["redemption_instructions", f.redemption_instructions, 2000], ["refund_eligibility", f.refund_eligibility, 300],
    ["seo_title", f.seo_title, 70], ["seo_description", f.seo_description, 170],
  ];
  for (const [key, value, max] of rawLimits) {
    if (!e[key] && value.length > max + RAW_TEXT_SLACK) e[key] = `Keep this under ${max} characters.`;
  }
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

export type CategoryDraftFields = { name: string; slug: string; description: string; sort_order: string };

/** Strict whole-number sort order for categories, or null when the text is not plain digits from 0 to 1000. */
export function parseCategorySortOrder(text: string): number | null {
  const sortText = text.trim();
  // Only plain digits count: Number.parseInt("12abc") would otherwise accept 12.
  if (!/^\d+$/.test(sortText)) return null;
  const value = Number(sortText);
  return Number.isInteger(value) && value >= 0 && value <= 1000 ? value : null;
}

/**
 * Same rules as the server category schema, phrased for the owner, so the category editor shows
 * the problem before saving. Lengths are checked on the cleaned text, like the server does.
 */
export function validateCategoryFields(draft: CategoryDraftFields, slugifyName: (value: string) => string): string | null {
  const name = sanitizeCustomerText(draft.name);
  if (name.length < 2) return "The name needs at least 2 characters.";
  if (name.length > 80 || draft.name.length > 80 + RAW_TEXT_SLACK) return "Keep the name to 80 characters.";
  const slug = draft.slug.trim() || slugifyName(name);
  if (slug.length > 80) return "Keep the slug to 80 characters.";
  if (SLUG_PATTERN.test(slug) && slug.length < 2) return "The slug needs at least 2 characters.";
  if (!SLUG_PATTERN.test(slug)) return "The slug can only use lowercase letters, numbers and hyphens.";
  const description = sanitizeCustomerText(draft.description, { multiline: true });
  if (description.length > 600 || draft.description.length > 600 + RAW_TEXT_SLACK) return "Keep the description to 600 characters.";
  if (parseCategorySortOrder(draft.sort_order) === null) return "Sort order must be a whole number between 0 and 1000.";
  return null;
}
