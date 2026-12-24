/**
 * Browser- and server-safe CSV export/import planning for the admin catalog.
 * The plan is rebuilt on the server before anything is written, so these rules
 * are the single source of truth for both the preview and the apply step.
 * Import never deletes: rows only create or update products and options.
 */
import Papa from "papaparse";

import { formatNprPlain } from "./catalog-csv-format";
import {
  PRODUCT_STATUSES, isProductStatus, parseVariantDraft, productPayload, slugify, splitList, statusLabel, suggestSku,
  validateProductFields, withProductDefaults, type ProductFields, type ProductPayload, type ProductStatus,
} from "./product-admin-form";
import { uniqueCode } from "./product-duplicate";
import { publicationBlockReason } from "./publication-check";

export type CurrentVariant = { id: string; sku: string; name: string; price_minor: number; stock_quantity: number | null; status: string; is_default: boolean; sort_order: number };
export type CurrentProduct = {
  id: string; slug: string; name: string; brand: string; summary: string; description: string; category_id: string | null;
  region: string; platform: string | null; delivery_method: string; delivery_time: string; requirements: string[] | null;
  redemption_instructions: string | null; refund_eligibility: string; tags: string[] | null; image_url: string | null;
  seo_title: string; seo_description: string; status: string; is_published: boolean;
  /** Listing currency. The CSV format is NPR-only, so import skips products priced in another currency. */
  currency?: string | null;
  product_variants: CurrentVariant[] | null;
};
export type CurrentCategory = { id: string; slug: string; name: string };
export type CurrentCatalog = { products: CurrentProduct[]; categories: CurrentCategory[] };

/** Column order in the exported file. Labels explain each column in the admin help. */
export const PRODUCT_COLUMNS = [
  ["product_slug", "Web address"], ["product_name", "Product name"], ["brand", "Brand"], ["category", "Category"],
  ["summary", "Short summary"], ["description", "Full description"], ["region", "Region"], ["platform", "Platform"],
  ["delivery_method", "Delivery method"], ["delivery_time", "Delivery time"], ["customer_details", "Details to ask the customer"],
  ["how_to_use", "How to use it after delivery"], ["refund_note", "Refund note"], ["search_words", "Search words"],
  ["image_link", "Image link"], ["seo_title", "Search engine title"], ["seo_description", "Search engine description"],
  ["product_status", "Product status"], ["published", "Published"],
] as const;
export const OPTION_COLUMNS = [
  ["option_sku", "Option code (SKU)"], ["option_name", "Option name"], ["price_npr", "Price (NPR)"], ["stock", "Stock"],
  ["option_status", "Option status"], ["default_option", "Default option"], ["position", "Position"],
] as const;
export const CSV_COLUMNS = [...PRODUCT_COLUMNS, ...OPTION_COLUMNS].map(([key]) => key);
export type CsvColumn = (typeof CSV_COLUMNS)[number];
const LABELS: Record<string, string> = Object.fromEntries([...PRODUCT_COLUMNS, ...OPTION_COLUMNS]);
export const columnLabel = (key: string) => LABELS[key] ?? key;

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_BYTES = 2_000_000;

export const CSV_FILE_TOO_LARGE_MESSAGE = "That file is larger than 2 MB. Split it into smaller files.";
export const CSV_FILE_EMPTY_MESSAGE = "That file is empty. Choose a products CSV file that has column names and rows.";
export const CSV_FILE_UNSUPPORTED_TYPE_MESSAGE = "That file type is not supported. Choose a .csv file, for example one saved from the export above.";
export const CSV_FILE_READ_FAILED_MESSAGE = "Could not read that file. Save it as CSV (UTF-8) and try again.";

const CSV_FILE_TYPES: ReadonlySet<string> = new Set([
  "text/csv",
  "application/csv",
  "text/comma-separated-values",
  "application/vnd.ms-excel",
  "text/plain",
]);

/**
 * Client-side check of a file chosen for catalog import, before it is read.
 * Returns the panel's own clean message when the file is too large, empty, or clearly not a CSV, otherwise null.
 * Browsers often report an empty or generic type for CSV files, so the extension is checked as well.
 */
export function csvFileValidationError(file: { name: string; size: number; type?: string }): string | null {
  if (file.size > MAX_IMPORT_BYTES) return CSV_FILE_TOO_LARGE_MESSAGE;
  if (file.size === 0) return CSV_FILE_EMPTY_MESSAGE;
  const name = file.name.trim().toLowerCase();
  const type = (file.type ?? "").trim().toLowerCase();
  if (name.endsWith(".csv")) return null;
  if (!/\.[a-z0-9]{1,8}$/.test(name) && (type === "" || CSV_FILE_TYPES.has(type))) return null;
  return CSV_FILE_UNSUPPORTED_TYPE_MESSAGE;
}

/** CSV column → form field, for product columns that map one to one. */
const PRODUCT_TEXT_FIELD: Partial<Record<CsvColumn, keyof ProductFields>> = {
  product_name: "name", brand: "brand", summary: "summary", description: "description", region: "region", platform: "platform",
  delivery_method: "delivery_method", delivery_time: "delivery_time", customer_details: "requirements",
  how_to_use: "redemption_instructions", refund_note: "refund_eligibility", search_words: "tags", image_link: "image_url",
  seo_title: "seo_title", seo_description: "seo_description",
};
const FIELD_TO_COLUMN: Partial<Record<keyof ProductFields, CsvColumn>> = {
  ...Object.fromEntries(Object.entries(PRODUCT_TEXT_FIELD).map(([c, f]) => [f, c])),
  slug: "product_slug", category_id: "category", status: "product_status", is_published: "published",
};

// ---------- small value helpers ----------

const SLUG_SAFE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const CLEAR_WORD = "CLEAR";
const isClear = (value: string) => value.trim().toUpperCase() === CLEAR_WORD;

/** Columns whose exported values are plain numbers, so a leading minus stays a number in spreadsheets. */
const NUMERIC_COLUMNS = new Set<CsvColumn>(["price_npr", "stock", "position"]);
/** A plain number such as -5, 12.5 or +3 (never a formula like -2+3). */
const PLAIN_NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
/**
 * Spreadsheet apps run cells starting with = + - @ (or a tab / carriage return) as formulas.
 * Leading spaces or line feeds, a byte-order mark, or full-width forms of those characters can hide
 * the trigger, so they count too. A leading apostrophe keeps the cell as text. Plain numbers in
 * numeric columns are left alone so spreadsheets still read them as numbers.
 */
const FORMULA_TRIGGER = /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;
/** Leading characters a spreadsheet may ignore before the formula trigger: whitespace, byte-order mark,
 *  zero-width and bidi marks, and control characters such as NUL. */
function isSkippableLead(code: number): boolean {
  return code <= 0x20 || code === 0x7f || code === 0xfeff || (code >= 0x200b && code <= 0x200f) || code === 0x2060 ||
    code === 0xa0 || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
}
export function startsWithFormula(value: string): boolean {
  let i = 0;
  let sawTabOrReturn = false;
  while (i < value.length && isSkippableLead(value.charCodeAt(i))) {
    const code = value.charCodeAt(i);
    if (code === 0x09 || code === 0x0d) sawTabOrReturn = true;
    i += 1;
  }
  // A leading tab or carriage return is itself a formula trigger for spreadsheet apps.
  return sawTabOrReturn || FORMULA_TRIGGER.test(value.slice(i));
}
const FORMULA_START = { test: startsWithFormula };
export function protectCell(value: string, column?: CsvColumn): string {
  if (!FORMULA_START.test(value)) return value;
  if (column && NUMERIC_COLUMNS.has(column) && PLAIN_NUMBER.test(value.trim())) return value;
  return "'" + value;
}
export function unprotectCell(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

export function normalizeHeader(header: string): string {
  return header.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[\s\-/]+/g, "_").replace(/[()]/g, "");
}

const YES = new Set(["yes", "y", "true", "1", "published", "default"]);
const NO = new Set(["no", "n", "false", "0", "draft", "not published", ""]);
export function parseYesNo(value: string): boolean | null {
  const v = value.trim().toLowerCase();
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  return null;
}

/** Accepts the saved value (coming_soon) or the label shown in admin (Coming soon), any case. */
export function parseStatus(value: string): ProductStatus | null {
  const v = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (isProductStatus(v)) return v;
  return PRODUCT_STATUSES.find((s) => statusLabel(s).toLowerCase().replace(/\s+/g, "_") === v) ?? null;
}

function requirementsText(value: unknown): string {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").join(", ") : "";
}

export function productToFields(p: CurrentProduct): ProductFields {
  return {
    name: p.name, slug: p.slug, brand: p.brand, summary: p.summary, description: p.description, category_id: p.category_id ?? "",
    region: p.region, platform: p.platform ?? "", delivery_method: p.delivery_method, delivery_time: p.delivery_time,
    requirements: requirementsText(p.requirements), redemption_instructions: p.redemption_instructions ?? "",
    refund_eligibility: p.refund_eligibility, tags: (p.tags ?? []).join(", "), image_url: p.image_url ?? "",
    seo_title: p.seo_title, seo_description: p.seo_description,
    status: isProductStatus(p.status) ? p.status : "coming_soon", is_published: p.is_published,
  };
}

export const NEW_PRODUCT_FIELDS: ProductFields = {
  name: "", slug: "", brand: "", summary: "", description: "", category_id: "", region: "Global", platform: "",
  delivery_method: "Manual digital fulfilment", delivery_time: "Confirmed after order review", requirements: "",
  redemption_instructions: "", refund_eligibility: "Reviewed before fulfilment", tags: "",
  image_url: "", seo_title: "", seo_description: "", status: "coming_soon", is_published: false,
};

// ---------- export ----------

export function catalogToRows(catalog: CurrentCatalog): Record<CsvColumn, string>[] {
  const categorySlug = new Map(catalog.categories.map((c) => [c.id, c.slug]));
  const rows: Record<CsvColumn, string>[] = [];
  const products = [...catalog.products].sort((a, b) => a.name.localeCompare(b.name));
  for (const p of products) {
    const f = productToFields(p);
    const base: Record<string, string> = {
      product_slug: f.slug, product_name: f.name, brand: f.brand, category: categorySlug.get(f.category_id) ?? "",
      summary: f.summary, description: f.description, region: f.region, platform: f.platform,
      delivery_method: f.delivery_method, delivery_time: f.delivery_time, customer_details: f.requirements,
      how_to_use: f.redemption_instructions, refund_note: f.refund_eligibility, search_words: f.tags, image_link: f.image_url,
      seo_title: f.seo_title, seo_description: f.seo_description, product_status: statusLabel(f.status), published: f.is_published ? "yes" : "no",
    };
    const variants = [...(p.product_variants ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    const empty = { option_sku: "", option_name: "", price_npr: "", stock: "", option_status: "", default_option: "", position: "" };
    if (!variants.length) rows.push({ ...base, ...empty } as Record<CsvColumn, string>);
    for (const v of variants) {
      rows.push({
        ...base, option_sku: v.sku, option_name: v.name, price_npr: formatNprPlain(v.price_minor),
        stock: v.stock_quantity === null ? "" : String(v.stock_quantity), option_status: statusLabel(v.status),
        default_option: v.is_default ? "yes" : "no", position: String(v.sort_order),
      } as Record<CsvColumn, string>);
    }
  }
  return rows;
}

/** UTF-8 with a byte-order mark and CRLF line ends so Excel and Google Sheets both open it cleanly. */
export function rowsToCsv(rows: Record<CsvColumn, string>[]): string {
  const data = rows.map((row) => CSV_COLUMNS.map((c) => protectCell(row[c] ?? "", c)));
  return `\uFEFF${Papa.unparse({ fields: [...CSV_COLUMNS], data }, { newline: "\r\n", quotes: true })}\r\n`;
}

// ---------- parse ----------

export type ParsedRow = { rowNumber: number; values: Partial<Record<CsvColumn, string>> };
export type ParsedCsv = { headers: CsvColumn[]; unknownHeaders: string[]; duplicateHeaders: string[]; rows: ParsedRow[]; errors: string[] };

export function parseCatalogCsv(text: string): ParsedCsv {
  const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: false });
  const errors = result.errors.slice(0, 5).map((e) => `Row ${(e.row ?? 0) + 1}: ${e.message}`);
  const [headerRow, ...body] = result.data;
  if (!headerRow) return { headers: [], unknownHeaders: [], duplicateHeaders: [], rows: [], errors: ["The file is empty."] };
  const known = new Set<string>(CSV_COLUMNS);
  const headerKeys = headerRow.map(normalizeHeader);
  const headers = [...new Set(headerKeys.filter((h): h is CsvColumn => known.has(h)))];
  const unknownHeaders = headerRow.filter((_, i) => headerKeys[i] && !known.has(headerKeys[i]!));
  // A known column that appears twice: only the first copy is read, so say so before anything is applied.
  const duplicateHeaders = [...new Set(headers.filter((h, i) => headerKeys.filter((k) => k === h).length > 1 && headers.indexOf(h) === i))].map(columnLabel);
  if (!headers.includes("product_slug") && !headers.includes("product_name")) {
    errors.push("The first row must contain column names, including product_slug or product_name. Start from an exported file.");
  }
  const rows: ParsedRow[] = [];
  body.forEach((cells, i) => {
    if (cells.every((c) => !c || !c.trim())) return;
    const values: Partial<Record<CsvColumn, string>> = {};
    headerKeys.forEach((key, col) => {
      if (known.has(key) && values[key as CsvColumn] === undefined) values[key as CsvColumn] = unprotectCell((cells[col] ?? "").trim());
    });
    rows.push({ rowNumber: i + 2, values });
  });
  if (rows.length > MAX_IMPORT_ROWS) errors.push(`The file has ${rows.length} rows; the limit is ${MAX_IMPORT_ROWS}. Split it into smaller files.`);
  return { headers, unknownHeaders, duplicateHeaders, rows, errors };
}

/**
 * The product a row belongs to: its web address, or one made from the name.
 * Web addresses are lowercase, so an upper-case copy (for example after a spreadsheet
 * change) still matches the saved product instead of looking like a new one.
 */
export function rowProductKey(row: ParsedRow): string {
  return (row.values.product_slug ?? "").trim().toLowerCase() || slugify(row.values.product_name ?? "");
}

// ---------- plan ----------

export type FieldChange = { field: string; label: string; from: string; to: string };
export type RowIssue = { rowNumber: number; field?: string; message: string };
export type OptionPayload = { sku: string; name: string; price_minor: number; stock_quantity: number | null; status: ProductStatus; is_default: boolean; sort_order: number };
export type OptionPlan = { rowNumber: number; action: "create" | "update" | "unchanged"; id?: string; payload: OptionPayload; changes: FieldChange[] };
export type ProductPlan = {
  key: string; name: string; rowNumbers: number[]; action: "create" | "update" | "unchanged"; id?: string;
  payload: ProductPayload; changes: FieldChange[]; options: OptionPlan[]; warnings: string[]; errors: RowIssue[];
};
export type ImportPlan = {
  products: ProductPlan[]; fileErrors: string[];
  counts: { productsCreate: number; productsUpdate: number; optionsCreate: number; optionsUpdate: number; unchanged: number; withErrors: number };
  /** Rows that belong to no product (no web address and no name). They are never applied. */
  skippedRows: RowIssue[];
};

const PRODUCT_DIFF_LABEL: Record<keyof ProductPayload, string> = {
  name: "Product name", slug: "Web address", brand: "Brand", summary: "Short summary", description: "Full description",
  category_id: "Category", region: "Region", platform: "Platform", delivery_method: "Delivery method", delivery_time: "Delivery time",
  requirements: "Details to ask the customer", redemption_instructions: "How to use it after delivery", refund_eligibility: "Refund note",
  tags: "Search words", image_url: "Image link", seo_title: "Search engine title", seo_description: "Search engine description",
  status: "Product status", is_published: "Published",
};

function show(field: string, value: unknown, categories: Map<string, string>): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (field === "category_id") return categories.get(String(value)) ?? String(value);
  if (field === "status") return statusLabel(String(value));
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (field === "price_minor") return `Rs ${formatNprPlain(Number(value))}`;
  if (Array.isArray(value)) return value.join(", ") || "(empty)";
  return String(value);
}

function diff<T extends Record<string, unknown>>(before: T | null, after: T, labels: Record<string, string>, categories: Map<string, string>): FieldChange[] {
  if (!before) return [];
  const out: FieldChange[] = [];
  for (const key of Object.keys(labels)) {
    const a = before[key];
    const b = after[key];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push({ field: key, label: labels[key]!, from: show(key, a, categories), to: show(key, b, categories) });
  }
  return out;
}

const OPTION_DIFF_LABEL: Record<keyof OptionPayload, string> = {
  sku: "Option code", name: "Option name", price_minor: "Price", stock_quantity: "Stock", status: "Option status", is_default: "Default option", sort_order: "Position",
};

function variantPayload(v: CurrentVariant): OptionPayload {
  return { sku: v.sku, name: v.name, price_minor: v.price_minor, stock_quantity: v.stock_quantity, status: isProductStatus(v.status) ? v.status : "available", is_default: v.is_default, sort_order: v.sort_order };
}

const hasOptionData = (row: ParsedRow) => OPTION_COLUMNS.some(([c]) => (row.values[c] ?? "").trim() !== "");

/**
 * Turns parsed rows into a plan of creates and updates against the current
 * catalog. Products match by web address, options by code (SKU), or by name
 * within the product when the code is blank. A blank cell keeps the saved value
 * (or the default for something new); the word CLEAR empties an optional field.
 */
export function buildImportPlan(parsed: Pick<ParsedCsv, "headers" | "rows">, catalog: CurrentCatalog): ImportPlan {
  const present = new Set(parsed.headers);
  const bySlug = new Map(catalog.products.map((p) => [p.slug.toLowerCase(), p]));
  const byName = new Map<string, CurrentProduct[]>();
  for (const p of catalog.products) {
    const n = p.name.trim().toLowerCase();
    byName.set(n, [...(byName.get(n) ?? []), p]);
  }
  const categoryBySlug = new Map(catalog.categories.map((c) => [c.slug.toLowerCase(), c.id]));
  const categoryByName = new Map(catalog.categories.map((c) => [c.name.toLowerCase(), c.id]));
  const categoryName = new Map(catalog.categories.map((c) => [c.id, c.name]));
  const skuOwner = new Map<string, { productSlug: string; variant: CurrentVariant }>();
  for (const p of catalog.products) for (const v of p.product_variants ?? []) skuOwner.set(v.sku.toLowerCase(), { productSlug: p.slug, variant: v });
  const takenSkus = new Set(skuOwner.keys());
  const fileSkus = new Map<string, number>();
  const fileErrors: string[] = [];
  const skippedRows: RowIssue[] = [];

  const groups = new Map<string, ParsedRow[]>();
  for (const row of parsed.rows) {
    const key = rowProductKey(row);
    if (!key) {
      const message = `Row ${row.rowNumber}: add a product web address (product_slug) or product name. This row is skipped.`;
      fileErrors.push(message);
      skippedRows.push({ rowNumber: row.rowNumber, message });
      continue;
    }
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  // Reserve every explicit code in the file first so generated codes never collide with them.
  for (const row of parsed.rows) {
    const sku = (row.values.option_sku ?? "").trim();
    if (sku) takenSkus.add(sku.toLowerCase());
  }

  const products: ProductPlan[] = [];
  for (const [key, rows] of groups) {
    const existing = bySlug.get(key) ?? null;
    const errors: RowIssue[] = [];
    const warnings: string[] = [];
    const first = rows[0]!.rowNumber;
    const before = existing ? productToFields(existing) : null;
    const fields: ProductFields = { ...(before ?? NEW_PRODUCT_FIELDS), slug: existing?.slug ?? key };

    // Product columns: rows of one product must agree; later rows may leave them blank.
    const valueOf = (column: CsvColumn): string | undefined => {
      if (!present.has(column)) return undefined;
      const filled = rows.filter((r) => (r.values[column] ?? "").trim() !== "");
      const distinct = [...new Set(filled.map((r) => (r.values[column] ?? "").trim()))];
      if (distinct.length > 1) {
        errors.push({ rowNumber: filled[1]!.rowNumber, field: column, message: `${columnLabel(column)} is different between rows ${filled.map((r) => r.rowNumber).join(", ")} of the same product. Make them match or leave the later ones blank.` });
      }
      // Blank keeps what is saved (or the new-product default); CLEAR empties an optional field.
      const value = distinct[0];
      if (value === undefined) return undefined;
      return isClear(value) ? "" : value;
    };

    if (!existing && !SLUG_SAFE.test(key)) errors.push({ rowNumber: first, field: "product_slug", message: "Use lowercase letters, numbers and dashes in the web address." });
    for (const [column, field] of Object.entries(PRODUCT_TEXT_FIELD) as [CsvColumn, keyof ProductFields][]) {
      const v = valueOf(column);
      if (v !== undefined) (fields[field] as string) = v;
    }
    const category = valueOf("category");
    if (category !== undefined) {
      if (!category) fields.category_id = "";
      else {
        const id = categoryBySlug.get(category.toLowerCase()) ?? categoryByName.get(category.toLowerCase());
        if (id) fields.category_id = id;
        else errors.push({ rowNumber: first, field: "category", message: `Category "${category}" does not exist. Use one of: ${catalog.categories.map((c) => c.slug).join(", ") || "none yet"}.` });
      }
    }
    const status = valueOf("product_status");
    if (status === "") errors.push({ rowNumber: first, field: "product_status", message: `Product status cannot be emptied with ${CLEAR_WORD}. Leave the cell blank to keep it, or type a status.` });
    if (status) {
      const parsedStatus = parseStatus(status);
      if (parsedStatus) fields.status = parsedStatus;
      else errors.push({ rowNumber: first, field: "product_status", message: `Product status "${status}" is not recognised. Use Available, Coming soon, Temporarily unavailable, Low stock, Out of stock or Archived.` });
    }
    const published = valueOf("published");
    if (published === "") errors.push({ rowNumber: first, field: "published", message: `Published cannot be emptied with ${CLEAR_WORD}. Leave the cell blank to keep it, or type yes or no.` });
    if (published) {
      const yn = parseYesNo(published);
      if (yn === null) errors.push({ rowNumber: first, field: "published", message: `Published must be yes or no, not "${published}".` });
      else fields.is_published = yn;
    }

    // A changed web address would otherwise look like a brand-new product and create a duplicate.
    if (!existing) {
      const typedName = (valueOf("product_name") ?? "").trim().toLowerCase();
      const sameName = typedName ? (byName.get(typedName) ?? []) : [];
      const ownedElsewhere = rows
        .map((r) => skuOwner.get((r.values.option_sku ?? "").trim().toLowerCase()))
        .find((o) => o && o.productSlug.toLowerCase() !== key);
      if (ownedElsewhere) {
        errors.push({ rowNumber: first, field: "product_slug", message: `No product has the web address ${key}, but its option codes belong to /${ownedElsewhere.productSlug}. If you changed the web address, put ${ownedElsewhere.productSlug} back: the CSV matches products by web address and cannot rename it (use Edit in admin). If this is a new product, give its options new codes or leave the code empty.` });
      } else if (sameName.length) {
        errors.push({ rowNumber: first, field: "product_slug", message: `No product has the web address ${key}, but a product named "${sameName[0]!.name}" already exists at /${sameName[0]!.slug}. If you changed the web address, put ${sameName[0]!.slug} back: the CSV matches products by web address and cannot rename it (use Edit in admin). If this really is a different product, give it a different name.` });
      }
    }

    const filled = withProductDefaults(fields);
    for (const [field, message] of Object.entries(validateProductFields(filled))) {
      const column = FIELD_TO_COLUMN[field as keyof ProductFields] ?? field;
      errors.push({ rowNumber: first, field: column, message: `${columnLabel(column)}: ${message}` });
    }

    // Options.
    const options: OptionPlan[] = [];
    const existingVariants = existing?.product_variants ?? [];
    let nextPosition = existingVariants.reduce((m, v) => Math.max(m, v.sort_order), -1) + 1;
    const matchedIds = new Set<string>();
    for (const row of rows.filter(hasOptionData)) {
      const v = row.values;
      const sku = (v.option_sku ?? "").trim();
      let current: CurrentVariant | null = null;
      if (sku) {
        const lower = sku.toLowerCase();
        const seen = fileSkus.get(lower);
        if (seen !== undefined) { errors.push({ rowNumber: row.rowNumber, field: "option_sku", message: `Option code ${sku} is also used on row ${seen}. Each code must be unique.` }); continue; }
        fileSkus.set(lower, row.rowNumber);
        const owner = skuOwner.get(lower);
        if (owner && owner.productSlug !== key) { errors.push({ rowNumber: row.rowNumber, field: "option_sku", message: `Option code ${sku} already belongs to product ${owner.productSlug}.` }); continue; }
        current = owner?.variant ?? null;
      } else {
        const name = (v.option_name ?? "").trim().toLowerCase();
        current = existingVariants.find((ev) => !matchedIds.has(ev.id) && ev.name.trim().toLowerCase() === name && name !== "") ?? null;
      }
      if (current) {
        if (matchedIds.has(current.id)) { errors.push({ rowNumber: row.rowNumber, field: "option_name", message: "This option appears twice in the file." }); continue; }
        matchedIds.add(current.id);
      }
      const base = current ? variantPayload(current) : null;
      const pick = (column: CsvColumn, fallback: string) => {
        const raw = present.has(column) ? (v[column] ?? "").trim() : "";
        if (!raw) return fallback;
        return isClear(raw) ? "" : raw;
      };
      const draft = {
        // Matching ignores case; keep the saved code so a case-only difference never rewrites it (orders look codes up exactly).
        sku: current && sku && sku.toLowerCase() === current.sku.toLowerCase() ? current.sku : sku || base?.sku || "",
        name: pick("option_name", base?.name ?? ""),
        price: pick("price_npr", base ? formatNprPlain(base.price_minor) : ""),
        stock: pick("stock", base?.stock_quantity == null ? "" : String(base.stock_quantity)),
        sort_order: (v.position ?? "").trim() || String(base?.sort_order ?? nextPosition),
      };
      if (!draft.sku && draft.name.trim()) {
        draft.sku = uniqueCode(suggestSku(key, draft.name.trim()), takenSkus);
        takenSkus.add(draft.sku.toLowerCase());
      }
      const result = parseVariantDraft(draft, key);
      if (!result.ok) { errors.push({ rowNumber: row.rowNumber, field: "option", message: result.error }); continue; }
      let optionStatus: ProductStatus = base?.status ?? "available";
      if ((v.option_status ?? "").trim()) {
        const s = parseStatus(v.option_status!);
        if (!s) { errors.push({ rowNumber: row.rowNumber, field: "option_status", message: `Option status "${v.option_status}" is not recognised.` }); continue; }
        optionStatus = s;
      }
      let isDefault = base?.is_default ?? false;
      if ((v.default_option ?? "").trim()) {
        const yn = parseYesNo(v.default_option!);
        if (yn === null) { errors.push({ rowNumber: row.rowNumber, field: "default_option", message: `Default option must be yes or no, not "${v.default_option}".` }); continue; }
        isDefault = yn;
      }
      const payload: OptionPayload = { ...result.value, status: optionStatus, is_default: isDefault };
      if (!current) nextPosition = Math.max(nextPosition, payload.sort_order + 1);
      const changes = diff(base, payload, OPTION_DIFF_LABEL, categoryName);
      options.push({ rowNumber: row.rowNumber, action: !current ? "create" : changes.length ? "update" : "unchanged", ...(current ? { id: current.id } : {}), payload, changes });
    }

    // Keep at most one default option per product, like a careful edit in the form would.
    if (!errors.length) {
      const planned = new Map(options.filter((o) => o.id).map((o) => [o.id!, o]));
      const finalDefaults: { name: string; rowNumber: number; isDefault: boolean; archived: boolean; plan?: OptionPlan; current?: CurrentVariant }[] = [
        ...existingVariants.map((ev) => {
          const o = planned.get(ev.id);
          return { name: o?.payload.name ?? ev.name, rowNumber: o?.rowNumber ?? first, isDefault: o ? o.payload.is_default : ev.is_default, archived: (o?.payload.status ?? ev.status) === "archived", plan: o, current: ev };
        }),
        ...options.filter((o) => !o.id).map((o) => ({ name: o.payload.name, rowNumber: o.rowNumber, isDefault: o.payload.is_default, archived: o.payload.status === "archived" })),
      ];
      const live = finalDefaults.filter((d) => !d.archived);
      const defaults = live.filter((d) => d.isDefault);
      const chosenHere = options.filter((o) => o.payload.is_default && (!o.id || o.changes.some((c) => c.field === "is_default")));
      if (defaults.length > 1 && chosenHere.length === 1) {
        // The file picks one default: the others step aside, and the preview shows it.
        const keep = chosenHere[0]!;
        for (const d of defaults) {
          if (d.plan === keep) continue;
          if (d.plan) {
            d.plan.payload.is_default = false;
            d.plan.changes = diff(d.plan.id ? variantPayload(existingVariants.find((ev) => ev.id === d.plan!.id)!) : null, d.plan.payload, OPTION_DIFF_LABEL, categoryName);
            d.plan.action = !d.plan.id ? "create" : d.plan.changes.length ? "update" : "unchanged";
          } else if (d.current) {
            const before = variantPayload(d.current);
            const payload = { ...before, is_default: false };
            options.push({ rowNumber: keep.rowNumber, action: "update", id: d.current.id, payload, changes: diff(before, payload, OPTION_DIFF_LABEL, categoryName) });
          }
        }
      } else if (defaults.length > 1 && chosenHere.length > 1) {
        errors.push({ rowNumber: chosenHere[1]!.rowNumber, field: "default_option", message: `Rows ${chosenHere.map((o) => o.rowNumber).join(", ")} both make an option the default. Only one option per product can be the default.` });
      } else if (live.length && !defaults.length && existingVariants.some((ev) => ev.is_default && finalDefaults.find((d) => d.current === ev)?.isDefault === false)) {
        warnings.push("No option is marked as the default now. The shop uses the lowest-priced option instead.");
      }
    }

    // Same publication safeguard as the form: unfinished text or a zero price keeps it unpublished.
    const finalVariants = [
      ...existingVariants.filter((ev) => !matchedIds.has(ev.id)).map((ev) => ({ status: ev.status, price_minor: ev.price_minor })),
      ...options.map((o) => ({ status: o.payload.status, price_minor: o.payload.price_minor })),
    ];
    const blocked = filled.is_published ? publicationBlockReason(filled, finalVariants) : null;
    if (blocked) { warnings.push(`It will be saved as not published: ${blocked}`); filled.is_published = false; }

    const payload = productPayload(filled);
    const changes = diff(before ? productPayload(before) : null, payload, PRODUCT_DIFF_LABEL, categoryName);
    const optionsChanged = options.some((o) => o.action !== "unchanged");
    products.push({ key, name: filled.name || key, rowNumbers: rows.map((r) => r.rowNumber), action: !existing ? "create" : changes.length || optionsChanged ? "update" : "unchanged", ...(existing ? { id: existing.id } : {}), payload, changes, options, warnings, errors });
  }

  const ok = products.filter((p) => !p.errors.length);
  return {
    products,
    fileErrors,
    skippedRows,
    counts: {
      productsCreate: ok.filter((p) => p.action === "create").length,
      productsUpdate: ok.filter((p) => p.action === "update").length,
      optionsCreate: ok.reduce((n, p) => n + p.options.filter((o) => o.action === "create").length, 0),
      optionsUpdate: ok.reduce((n, p) => n + p.options.filter((o) => o.action === "update").length, 0),
      unchanged: ok.filter((p) => p.action === "unchanged").length,
      withErrors: products.length - ok.length,
    },
  };
}


/** Largest number of rows one apply request may carry (the server accepts up to this many). */
export const MAX_IMPORT_BATCH_ROWS = 2000;

/**
 * Groups rows into batches of whole products so each server call stays small.
 * A batch holds at most `productsPerBatch` products and at most `maxRows` rows,
 * but a single product with more rows than that still travels in one batch.
 */
export function batchRowsByProduct(rows: ParsedRow[], productsPerBatch = 20, maxRows = 500): ParsedRow[][] {
  const groups = new Map<string, ParsedRow[]>();
  for (const row of rows) {
    const key = rowProductKey(row) || `__row${row.rowNumber}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const out: ParsedRow[][] = [];
  let current: ParsedRow[] = [];
  let products = 0;
  for (const group of groups.values()) {
    if (current.length && (products >= productsPerBatch || current.length + group.length > maxRows)) {
      out.push(current);
      current = [];
      products = 0;
    }
    current.push(...group);
    products += 1;
  }
  if (current.length) out.push(current);
  return out;
}
