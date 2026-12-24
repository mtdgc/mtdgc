import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { MAX_STOCK_QUANTITY, parseCategorySortOrder, parseVariantDraft, validateCategoryFields, validateProductFields, withProductDefaults, type ProductFields } from "./product-admin-form";
import { validateDisputeInput } from "./order-tracking";
import { economicsSellPrices, validateSupplierInput, validateUnitEconomicsInput } from "./unit-economics";
import { MAX_DISPUTE_REFUND_AMOUNT } from "./server-input-validation";
import { calculateVariantEconomics } from "./unit-economics";
import { protectCell, rowsToCsv, catalogToRows } from "./catalog-csv";

/**
 * Sprint 63 guardrails: admin option stock cap, product/category/supplier/economics/dispute validation
 * parity with the server schemas, AUD-priced option margin maths, and admin stale-response guards.
 */

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const ZWSP = "\u200b";

const baseProduct: ProductFields = {
  name: "PUBG Mobile UC", slug: "pubg-mobile-uc", brand: "Krafton", summary: "Top up UC", description: "Digital UC top up.",
  category_id: "", region: "Global", platform: "", delivery_method: "Manual digital fulfilment", delivery_time: "Confirmed after order review",
  requirements: "Player ID", redemption_instructions: "", refund_eligibility: "Reviewed before fulfilment", tags: "pubg",
  image_url: "", seo_title: "PUBG Mobile UC", seo_description: "Top up UC", status: "available", is_published: true,
};

describe("option stock cap", () => {
  const draft = (stock: string) => parseVariantDraft({ sku: "SKU-1", name: "60 UC", price: "100", stock, sort_order: "0" }, "pubg");
  test("accepts the largest Postgres integer and rejects anything above it", () => {
    assert.equal(MAX_STOCK_QUANTITY, 2_147_483_647);
    const ok = draft("2147483647");
    assert.ok(ok.ok);
    if (ok.ok) assert.equal(ok.value.stock_quantity, 2_147_483_647);
    const tooBig = draft("2147483648");
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.match(tooBig.error, /2147483647 or less/);
    assert.equal(draft("99999999999999999999").ok, false);
    assert.equal(draft("").ok, true);
    assert.equal(draft("0").ok, true);
  });
});

describe("product form validation parity", () => {
  test("a valid product has no errors", () => {
    assert.deepEqual(validateProductFields(withProductDefaults(baseProduct)), {});
  });
  test("invisible characters are cleaned before length checks, like the server", () => {
    assert.ok(validateProductFields({ ...baseProduct, name: "A" + ZWSP }).name);
    assert.ok(validateProductFields({ ...baseProduct, brand: ZWSP + ZWSP }).brand);
    assert.ok(validateProductFields({ ...baseProduct, summary: "\u0000 " + ZWSP }).summary);
    // Padding made only of invisible characters does not push a valid value over its limit.
    assert.equal(validateProductFields({ ...baseProduct, brand: "K".repeat(80) + ZWSP.repeat(5) }).brand, undefined);
  });
  test("raw payloads beyond the server slack are rejected", () => {
    assert.ok(validateProductFields({ ...baseProduct, description: "d".repeat(4000) + " ".repeat(100) }).description);
  });
  test("image links follow the server URL check", () => {
    assert.equal(validateProductFields({ ...baseProduct, image_url: "https://example.com/a.png" }).image_url, undefined);
    assert.equal(validateProductFields({ ...baseProduct, image_url: "http://example.com/a.png" }).image_url, undefined);
    assert.ok(validateProductFields({ ...baseProduct, image_url: "https://example.com:99999/a.png" }).image_url);
    assert.ok(validateProductFields({ ...baseProduct, image_url: "javascript:alert(1)" }).image_url);
    assert.ok(validateProductFields({ ...baseProduct, image_url: "https://example.com/" + "a".repeat(500) }).image_url);
  });
});

describe("category form validation parity", () => {
  const slugify = (v: string) => v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const draft = (patch: Partial<{ name: string; slug: string; description: string; sort_order: string }> = {}) =>
    ({ name: "Gift cards", slug: "gift-cards", description: "", sort_order: "0", ...patch });
  test("accepts a valid category", () => {
    assert.equal(validateCategoryFields(draft(), slugify), null);
    assert.equal(validateCategoryFields(draft({ slug: "", sort_order: "1000" }), slugify), null);
  });
  test("enforces name 2-80, slug 2-80 and description 600", () => {
    assert.match(validateCategoryFields(draft({ name: "A" }), slugify) ?? "", /at least 2/);
    assert.match(validateCategoryFields(draft({ name: "A" + ZWSP }), slugify) ?? "", /at least 2/);
    assert.match(validateCategoryFields(draft({ name: "n".repeat(81) }), slugify) ?? "", /80/);
    assert.equal(validateCategoryFields(draft({ name: "n".repeat(80) }), slugify), null);
    assert.match(validateCategoryFields(draft({ slug: "a" }), slugify) ?? "", /at least 2/);
    assert.match(validateCategoryFields(draft({ slug: "a".repeat(81) }), slugify) ?? "", /80/);
    assert.match(validateCategoryFields(draft({ slug: "Bad Slug" }), slugify) ?? "", /lowercase/);
    assert.match(validateCategoryFields(draft({ description: "d".repeat(601) }), slugify) ?? "", /600/);
    assert.equal(validateCategoryFields(draft({ description: "d".repeat(600) }), slugify), null);
  });
  test("sort order is a strict whole number from 0 to 1000", () => {
    assert.equal(parseCategorySortOrder("12abc"), null);
    assert.equal(parseCategorySortOrder("1e2"), null);
    assert.equal(parseCategorySortOrder("-1"), null);
    assert.equal(parseCategorySortOrder("1.5"), null);
    assert.equal(parseCategorySortOrder(""), null);
    assert.equal(parseCategorySortOrder("1001"), null);
    assert.equal(parseCategorySortOrder(" 12 "), 12);
    assert.equal(parseCategorySortOrder("0"), 0);
    assert.match(validateCategoryFields(draft({ sort_order: "12abc" }), slugify) ?? "", /whole number/);
  });
  test("the categories panel uses the shared validator", () => {
    const panel = read("components/admin/categories-panel.tsx");
    assert.match(panel, /validateCategoryFields\(/);
    assert.doesNotMatch(panel, /Number\.parseInt\(draft\.sort_order/);
  });
});

describe("supplier and unit economics validation parity", () => {
  const supplier = { status: "active" as const, regionFocus: "both" as const, settlementCurrency: "NPR" as const };
  test("supplier name is measured after cleaning invisible characters", () => {
    assert.equal(validateSupplierInput({ ...supplier, name: "A" + ZWSP }).ok, false);
    assert.equal(validateSupplierInput({ ...supplier, name: "AB" + ZWSP }).ok, true);
  });
  test("over-limit optional supplier text is rejected instead of silently cut", () => {
    const contact = validateSupplierInput({ ...supplier, name: "Vendor", contactChannel: "c".repeat(201) });
    assert.equal(contact.ok, false);
    if (!contact.ok) assert.match(contact.error, /Contact channel/);
    assert.equal(validateSupplierInput({ ...supplier, name: "Vendor", leadTimeNote: "l".repeat(201) }).ok, false);
    assert.equal(validateSupplierInput({ ...supplier, name: "Vendor", notes: "n".repeat(1001) }).ok, false);
    const ok = validateSupplierInput({ ...supplier, name: "Vendor", contactChannel: "c".repeat(200), notes: "n".repeat(1000) });
    assert.equal(ok.ok, true);
  });
  test("optional supplier text is cleaned like the server", () => {
    const res = validateSupplierInput({ ...supplier, name: "  Ven" + ZWSP + "dor ", notes: "line\r\nnext\u0000" });
    assert.ok(res.ok);
    if (res.ok) {
      assert.equal(res.data.name, "Vendor");
      assert.equal(res.data.notes, "line\nnext");
    }
  });
  const econ = {
    variantId: "11111111-1111-4111-8111-111111111111",
    costAmount: 10, costCurrency: "NPR" as const, fxRateToNpr: 1, fxBufferPct: 2, paymentFeePct: 0, fixedFeeNpr: 0,
  };
  test("over-limit supplier SKU and notes are rejected", () => {
    assert.equal(validateUnitEconomicsInput({ ...econ, supplierSku: "s".repeat(81) }).ok, false);
    assert.equal(validateUnitEconomicsInput({ ...econ, notes: "n".repeat(501) }).ok, false);
    assert.equal(validateUnitEconomicsInput({ ...econ, supplierSku: "s".repeat(80), notes: "n".repeat(500) }).ok, true);
  });
  test("supplier and economics inputs carry maxLength limits", () => {
    const panel = read("components/admin/suppliers-economics-panel.tsx");
    for (const [id, max] of [["supplier-name", 120], ["supplier-contact", 200], ["supplier-lead-time", 200]] as const) {
      const at = panel.indexOf(`id="${id}"`);
      assert.ok(at > 0, id);
      assert.match(panel.slice(at, at + 120), new RegExp(`maxLength=\\{${max}\\}`), id);
    }
    assert.match(panel, /id="supplier-notes"\s+rows=\{2\}\s+maxLength=\{1000\}/);
    assert.match(panel, /id=\{"econ-sku-" \+ variant\.id\}\s+type="text"\s+maxLength=\{80\}/);
    assert.match(panel, /id=\{"econ-notes-" \+ variant\.id\}\s+type="text"\s+maxLength=\{500\}/);
  });
});

describe("dispute validation parity", () => {
  const reason = "Customer asked for a refund";
  test("refund amount cap matches the server", () => {
    assert.equal(MAX_DISPUTE_REFUND_AMOUNT, 10_000_000);
    assert.equal(validateDisputeInput({ disputeType: "refund_request", reason, refundAmount: 10_000_000 }).ok, true);
    const over = validateDisputeInput({ disputeType: "refund_request", reason, refundAmount: 10_000_000.01 });
    assert.equal(over.ok, false);
    if (!over.ok) assert.match(over.error, /10,000,000 or less/);
  });
  test("reason length is measured after cleaning invisible characters", () => {
    assert.equal(validateDisputeInput({ disputeType: "refund_request", reason: "abcd" + ZWSP }).ok, false);
    assert.equal(validateDisputeInput({ disputeType: "refund_request", reason: "abcde" + ZWSP }).ok, true);
    assert.equal(validateDisputeInput({ disputeType: "refund_request", reason: "r".repeat(1001) }).ok, false);
  });
  test("dispute text fields carry maxLength and amount inputs carry the cap", () => {
    const panel = read("components/admin/disputes-panel.tsx");
    assert.match(panel, /id="dispute-reason"\s+rows=\{3\}\s+maxLength=\{1000\}/);
    assert.match(panel, /id="dispute-refund-ref"\s+type="text"\s+maxLength=\{120\}/);
    assert.match(panel, /id=\{"edit-ref-" \+ row\.id\}\s+type="text"\s+maxLength=\{120\}/);
    assert.match(panel, /id=\{"edit-note-" \+ row\.id\}\s+rows=\{2\}\s+maxLength=\{1000\}/);
    assert.equal(panel.match(/max=\{MAX_DISPUTE_REFUND_AMOUNT\}/g)?.length, 2);
  });
});

describe("unit economics for AUD-priced options", () => {
  test("AUD options convert to their NPR equivalent and keep the AUD amount", () => {
    assert.deepEqual(economicsSellPrices(2000, "AUD"), { sellPriceNpr: 1800, sellPriceAud: 20 });
    assert.deepEqual(economicsSellPrices(225000, "NPR"), { sellPriceNpr: 2250, sellPriceAud: 25 });
    assert.deepEqual(economicsSellPrices(0, "AUD"), { sellPriceNpr: 0, sellPriceAud: null });
  });
  test("an AUD option is not treated as if its AUD amount were NPR", () => {
    const aud = economicsSellPrices(2000, "AUD");
    const res = calculateVariantEconomics({ ...aud, costAmount: 900, costCurrency: "NPR", fxRateToNpr: 1, fxBufferPct: 0, paymentFeePct: 0, fixedFeeNpr: 0 });
    assert.equal(res.netMarginNpr, 900);
    assert.equal(res.audSummary?.sellPriceAud, 20);
  });
  test("the panel uses the helper, aligns the empty FX buffer default, and drops 'guide' from the AUD margin label", () => {
    const panel = read("components/admin/suppliers-economics-panel.tsx");
    assert.equal(panel.match(/economicsSellPrices\(variant\.price_minor, variant\.currency\)/g)?.length, 2);
    assert.doesNotMatch(panel, /sellPriceNpr \/ NPR_PER_AUD_GUIDE/);
    assert.doesNotMatch(panel, /parseNumberField\(economicsForm\.fxBufferPct, 0\)/);
    assert.equal(panel.match(/parseNumberField\(economicsForm\.fxBufferPct, 2\)/g)?.length, 2);
    assert.doesNotMatch(panel, /AUD guide margin/);
    assert.match(panel, /AUD margin: A\$/);
  });
});

describe("admin stale-response guards", () => {
  test("dashboard retry is tied to the newest dashboard request", () => {
    const admin = read("routes/_authenticated/admin.tsx");
    assert.match(admin, /const dashboardSeq = useRef\(0\)/);
    assert.match(admin, /const retryDashboard[\s\S]*?const seq = \+\+dashboardSeq\.current;[\s\S]*?if \(seq !== dashboardSeq\.current\) return true;/);
    assert.match(admin, /const current = \(\) => active && seq === dashboardSeq\.current;/);
  });
  test("supplier and dispute refreshes ignore replaced responses", () => {
    assert.match(read("components/admin/suppliers-economics-panel.tsx"), /const refreshSeq = useRef\(0\)[\s\S]*?if \(seq !== refreshSeq\.current\) return true;/);
    assert.match(read("components/admin/disputes-panel.tsx"), /const loadSeq = useRef\(0\)[\s\S]*?if \(seq !== loadSeq\.current\) return true;/);
  });
  test("the order detail panel is keyed by order id", () => {
    assert.match(read("routes/_authenticated/admin.tsx"), /<OrderDetailPanel key=\{selectedOrderId\} orderId=\{selectedOrderId\}/);
  });
});

describe("admin CSV export stays formula-safe", () => {
  test("catalog export protects formula cells", () => {
    for (const payload of ["=1+1", "+1", "-1+2", "@x", "\t=1", "\r=1", "\u0000=1", ZWSP + "=1", " =1"]) {
      assert.equal(protectCell(payload), "'" + payload, JSON.stringify(payload));
    }
    const csv = rowsToCsv(catalogToRows({
      products: [{ id: "p1", slug: "p", name: "=HYPERLINK(\"x\")", brand: "@b", summary: "", description: "", category_id: null, region: "Global", platform: null, delivery_method: "m", delivery_time: "t", requirements: [], redemption_instructions: null, refund_eligibility: "r", tags: [], image_url: null, seo_title: "s", seo_description: "s", status: "available", is_published: true, currency: "NPR", product_variants: [] } as never],
      categories: [],
    }));
    assert.ok(csv.includes("'=HYPERLINK"));
  });
});
