import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { batchRowsByProduct, buildImportPlan, catalogToRows, parseCatalogCsv, parseStatus, parseYesNo, protectCell, rowsToCsv, unprotectCell, type CurrentCatalog, type CurrentProduct } from "./catalog-csv";

const product = (over: Partial<CurrentProduct> = {}): CurrentProduct => ({
  id: "p1", slug: "pubg-mobile-uc", name: "PUBG Mobile UC", brand: "Krafton", summary: "UC top-up", description: "Top up UC fast.",
  category_id: "c1", region: "Global", platform: "Android", delivery_method: "Manual digital fulfilment", delivery_time: "Within 30 minutes",
  requirements: ["Player ID"], redemption_instructions: null, refund_eligibility: "Reviewed before fulfilment", tags: ["pubg", "uc"],
  image_url: null, seo_title: "PUBG Mobile UC", seo_description: "Buy UC", status: "available", is_published: true,
  product_variants: [
    { id: "v1", sku: "PUBG-60", name: "60 UC", price_minor: 15000, stock_quantity: null, status: "available", is_default: true, sort_order: 0 },
    { id: "v2", sku: "PUBG-325", name: "325 UC", price_minor: 70000, stock_quantity: 5, status: "available", is_default: false, sort_order: 1 },
  ],
  ...over,
});
const catalog = (): CurrentCatalog => ({ products: [product()], categories: [{ id: "c1", slug: "game-top-ups", name: "Game top-ups" }, { id: "c2", slug: "gift-cards", name: "Gift cards" }] });
const roundTrip = (c: CurrentCatalog) => parseCatalogCsv(rowsToCsv(catalogToRows(c)));

describe("catalog CSV", () => {
  test("export is Excel friendly and round-trips with no changes", () => {
    const csv = rowsToCsv(catalogToRows(catalog()));
    assert.ok(csv.startsWith("\uFEFF\"product_slug\""));
    assert.ok(csv.includes("\r\n"));
    const parsed = parseCatalogCsv(csv);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0]!.values.price_npr, "150");
    assert.equal(parsed.rows[0]!.values.product_status, "Available");
    const plan = buildImportPlan(parsed, catalog());
    assert.equal(plan.products[0]!.action, "unchanged");
    assert.deepEqual(plan.counts, { productsCreate: 0, productsUpdate: 0, optionsCreate: 0, optionsUpdate: 0, unchanged: 1, withErrors: 0 });
  });

  test("products with no options export one row", () => {
    const rows = catalogToRows({ ...catalog(), products: [product({ product_variants: [] })] });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.option_sku, "");
  });

  test("cells that look like formulas are protected and restored", () => {
    const c = catalog();
    c.products[0]!.summary = "=HYPERLINK(1)";
    const csv = rowsToCsv(catalogToRows(c));
    assert.ok(csv.includes("\"'=HYPERLINK(1)\""));
    assert.equal(parseCatalogCsv(csv).rows[0]!.values.summary, "=HYPERLINK(1)");
  });

  test("field-level diff for product and option updates", () => {
    const parsed = roundTrip(catalog());
    parsed.rows[0]!.values.price_npr = "175";
    parsed.rows[1]!.values.option_status = "Temporarily unavailable";
    for (const r of parsed.rows) r.values.product_status = "coming soon";
    const plan = buildImportPlan(parsed, catalog());
    const p = plan.products[0]!;
    assert.equal(p.action, "update");
    assert.deepEqual(p.changes.map((c) => [c.field, c.from, c.to]), [["status", "Available", "Coming soon"]]);
    assert.deepEqual(p.options[0]!.changes.map((c) => [c.field, c.from, c.to]), [["price_minor", "Rs 150", "Rs 175"]]);
    assert.equal(p.options[1]!.changes[0]!.to, "Temporarily unavailable");
    assert.equal(plan.counts.optionsUpdate, 2);
  });

  test("creates new products and options, generating unique codes", () => {
    const csv = [
      "product_name,brand,summary,description,category,option_name,price_npr",
      "Free Fire Diamonds,Garena,Diamonds,Top up diamonds.,game-top-ups,100 Diamonds,120",
      "Free Fire Diamonds,,,,,100 Diamonds,130",
      "PUBG Mobile UC,,,,,660 UC,1400",
    ].join("\n");
    const parsed = parseCatalogCsv(csv);
    const plan = buildImportPlan(parsed, catalog());
    const ff = plan.products.find((p) => p.key === "free-fire-diamonds")!;
    assert.equal(ff.action, "create");
    assert.equal(ff.payload.category_id, "c1");
    assert.equal(ff.payload.seo_title, "Free Fire Diamonds");
    assert.deepEqual(ff.options.map((o) => o.payload.sku), ["FREE-FIRE-DIAMONDS-100-DIAMONDS", "FREE-FIRE-DIAMONDS-100-DIAMONDS-2"]);
    assert.deepEqual(ff.errors, []);
    // Existing product with only some columns: missing columns keep current values.
    const pubg = plan.products.find((p) => p.key === "pubg-mobile-uc")!;
    assert.deepEqual(pubg.errors, []);
    assert.equal(pubg.changes.length, 0);
    assert.equal(pubg.options[0]!.action, "create");
    assert.equal(pubg.options[0]!.payload.sort_order, 2);
  });

  test("options match by name when the code is blank", () => {
    const parsed = parseCatalogCsv("product_slug,option_name,price_npr\npubg-mobile-uc,325 uc,750");
    const o = buildImportPlan(parsed, catalog()).products[0]!.options[0]!;
    assert.equal(o.action, "update");
    assert.equal(o.id, "v2");
  });

  test("reports row-level errors with the same rules as the form", () => {
    const csv = [
      "product_slug,product_name,brand,summary,description,category,product_status,published,option_sku,option_name,price_npr,stock",
      "new-thing,X,B,S,D,nope,Maybe,perhaps,PUBG-60,A,-5,1.5",
      "pubg-mobile-uc,PUBG Mobile UC,Krafton,UC top-up,Top up UC fast.,game-top-ups,Available,yes,,60 UC,abc,",
      "pubg-mobile-uc,Other name,,,,,,,,,,",
    ].join("\n");
    const plan = buildImportPlan(parseCatalogCsv(csv), catalog());
    const bad = plan.products.find((p) => p.key === "new-thing")!;
    const fields = bad.errors.map((e) => e.field);
    for (const f of ["category", "product_status", "published", "product_name", "option_sku"]) assert.ok(fields.includes(f), `missing ${f}`);
    const pubg = plan.products.find((p) => p.key === "pubg-mobile-uc")!;
    assert.ok(pubg.errors.some((e) => e.field === "product_name" && e.rowNumber === 4));
    assert.ok(pubg.errors.some((e) => e.field === "option" && /price/i.test(e.message)));
    assert.equal(plan.counts.withErrors, 2);
  });

  test("unsafe customer details are rejected like in the form", () => {
    const plan = buildImportPlan(parseCatalogCsv("product_slug,customer_details\npubg-mobile-uc,Password"), catalog());
    assert.ok(plan.products[0]!.errors.some((e) => e.field === "customer_details"));
  });

  test("publishing is blocked when an option has no price", () => {
    const plan = buildImportPlan(parseCatalogCsv("product_slug,option_sku,price_npr\npubg-mobile-uc,PUBG-60,0"), catalog());
    const p = plan.products[0]!;
    assert.equal(p.payload.is_published, false);
    assert.equal(p.warnings.length, 1);
  });

  test("duplicate codes in the file and codes owned by another product are errors", () => {
    const c = catalog();
    c.products.push(product({ id: "p2", slug: "other", product_variants: [{ id: "v9", sku: "OTHER-1", name: "One", price_minor: 100, stock_quantity: null, status: "available", is_default: false, sort_order: 0 }] }));
    const csv = "product_slug,option_sku,option_name,price_npr\npubg-mobile-uc,PUBG-60,60 UC,150\npubg-mobile-uc,PUBG-60,60 UC,150\npubg-mobile-uc,OTHER-1,One,1";
    const errs = buildImportPlan(parseCatalogCsv(csv), c).products.find((p) => p.key === "pubg-mobile-uc")!.errors;
    assert.ok(errs.some((e) => e.rowNumber === 3 && /also used/.test(e.message)));
    assert.ok(errs.some((e) => e.rowNumber === 4 && /belongs to/.test(e.message)));
  });

  test("missing key columns and empty files are file errors", () => {
    assert.ok(parseCatalogCsv("").errors.length);
    assert.ok(parseCatalogCsv("foo,bar\n1,2").errors.some((e) => /product_slug/.test(e)));
    const plan = buildImportPlan(parseCatalogCsv("product_slug,product_name\n,"), catalog());
    assert.equal(plan.products.length, 0);
  });

  test("blank keeps saved values and CLEAR empties optional ones", () => {
    const plan = buildImportPlan(parseCatalogCsv("product_slug,brand,platform,category,stock,option_sku\npubg-mobile-uc,,CLEAR,,CLEAR,PUBG-325"), catalog());
    const p = plan.products[0]!;
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.changes.map((c) => c.field), ["platform"]);
    assert.equal(p.payload.category_id, "c1");
    assert.equal(p.options[0]!.payload.stock_quantity, null);
    assert.equal(p.options[0]!.payload.name, "325 UC");
  });

  test("headers are forgiving and values parse leniently", () => {
    const parsed = parseCatalogCsv("Product Slug,Option SKU,Price NPR\npubg-mobile-uc,PUBG-60,1,000");
    assert.deepEqual(parsed.headers, ["product_slug", "option_sku", "price_npr"]);
    assert.equal(parseStatus("Temporarily Unavailable"), "temporarily_unavailable");
    assert.equal(parseStatus("coming_soon"), "coming_soon");
    assert.equal(parseStatus("soon"), null);
    assert.equal(parseYesNo("Yes"), true);
    assert.equal(parseYesNo("no"), false);
    assert.equal(parseYesNo("maybe"), null);
  });

  test("batches keep each product's rows together", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({ rowNumber: n, values: { product_slug: n <= 3 ? "a" : `b${n}` } }));
    const batches = batchRowsByProduct(rows, 2);
    assert.equal(batches.length, 2);
    assert.deepEqual(batches[0]!.map((r) => r.rowNumber), [1, 2, 3, 4]);
  });
});

describe("catalog CSV: all-products safety", () => {
  const plan = (csv: string, c = catalog()) => buildImportPlan(parseCatalogCsv(csv), c);

  test("an upper-case web address still matches the saved product", () => {
    const p = plan("product_slug,option_sku,price_npr\nPUBG-MOBILE-UC,PUBG-60,200").products[0]!;
    assert.equal(p.action, "update");
    assert.equal(p.id, "p1");
    assert.equal(p.payload.slug, "pubg-mobile-uc");
  });

  test("a changed web address never creates a duplicate product", () => {
    const noSku = plan("product_slug,product_name,brand,summary,description,option_name,price_npr\npubg-uc,PUBG Mobile UC,Krafton,UC top-up,Top up UC fast.,60 UC,150");
    assert.equal(noSku.counts.productsCreate, 0);
    assert.equal(noSku.counts.withErrors, 1);
    assert.ok(noSku.products[0]!.errors.some((e) => /cannot rename/.test(e.message)));
    const withSku = plan("product_slug,product_name,option_sku\npubg-uc,Something else,PUBG-60");
    assert.equal(withSku.counts.productsCreate, 0);
    assert.ok(withSku.products[0]!.errors.some((e) => /belong to \/pubg-mobile-uc/.test(e.message)));
  });

  test("a genuinely new product with a new name is still created", () => {
    const p = plan("product_name,brand,summary,description,option_name,price_npr\nFree Fire Diamonds,Garena,Diamonds,Top up.,100,120");
    assert.equal(p.counts.productsCreate, 1);
    assert.equal(p.counts.withErrors, 0);
  });

  test("an option code that differs only by case keeps the saved code", () => {
    const o = plan("product_slug,option_sku,price_npr\npubg-mobile-uc,pubg-60,200").products[0]!.options[0]!;
    assert.equal(o.payload.sku, "PUBG-60");
    assert.deepEqual(o.changes.map((c) => c.field), ["price_minor"]);
  });

  test("choosing a new default option unsets the old one", () => {
    const opts = plan("product_slug,option_sku,default_option\npubg-mobile-uc,PUBG-325,yes").products[0]!.options;
    assert.deepEqual(opts.map((o) => [o.id, o.payload.is_default, o.action]).sort(), [["v1", false, "update"], ["v2", true, "update"]]);
    const added = plan("product_slug,option_name,price_npr,default_option\npubg-mobile-uc,660 UC,1400,yes").products[0]!.options;
    assert.equal(added.find((o) => o.id === "v1")!.payload.is_default, false);
  });

  test("removing the only default warns, and two new defaults are an error", () => {
    const cleared = plan("product_slug,option_sku,default_option\npubg-mobile-uc,PUBG-60,no").products[0]!;
    assert.ok(cleared.warnings.some((w) => /No option is marked as the default/.test(w)));
    const two = plan("product_slug,product_name,brand,summary,description,option_name,price_npr,default_option\nnew-game,New Game,B,S,D,A,10,yes\nnew-game,,,,,B,20,yes");
    // New products have no saved default; both rows ask to be default.
    assert.ok(two.products[0]!.errors.some((e) => /Only one option/.test(e.message)));
  });

  test("CLEAR on status or published is an error, not silently ignored", () => {
    assert.ok(plan("product_slug,product_status\npubg-mobile-uc,CLEAR").products[0]!.errors.some((e) => e.field === "product_status"));
    assert.ok(plan("product_slug,published\npubg-mobile-uc,CLEAR").products[0]!.errors.some((e) => e.field === "published"));
  });

  test("rows without a product are listed as skipped rows", () => {
    const p = plan("product_slug,product_name,option_sku,price_npr\npubg-mobile-uc,PUBG Mobile UC,PUBG-60,200\n,,PUBG-325,800");
    assert.deepEqual(p.skippedRows.map((r) => r.rowNumber), [3]);
  });

  test("a repeated column is reported", () => {
    assert.deepEqual(parseCatalogCsv("product_slug,price_npr,price_npr,option_sku\na,1,2,b").duplicateHeaders, ["Price (NPR)"]);
    assert.deepEqual(parseCatalogCsv("product_slug,price_npr\na,1").duplicateHeaders, []);
  });

  test("products changed counts products whose only changes are options", () => {
    assert.equal(plan("product_slug,option_sku,price_npr\npubg-mobile-uc,PUBG-60,200").counts.productsUpdate, 1);
  });

  test("batches respect the row limit but never split a product", () => {
    const twenty = Array.from({ length: 20 * 40 }, (_, i) => ({ rowNumber: i + 2, values: { product_slug: `p${Math.floor(i / 40)}` } }));
    const batches = batchRowsByProduct(twenty);
    assert.ok(batches.every((b) => b.length <= 500));
    assert.equal(batches.flat().length, twenty.length);
    for (const b of batches) {
      const keys = new Set(b.map((r) => r.values.product_slug));
      for (const k of keys) assert.equal(b.filter((r) => r.values.product_slug === k).length, 40);
    }
    const solo = Array.from({ length: 1200 }, (_, i) => ({ rowNumber: i + 2, values: { product_slug: "solo" } }));
    assert.deepEqual(batchRowsByProduct(solo).map((b) => b.length), [1200]);
  });

  test("export of every status, drafts and products without options, then re-import changes nothing", () => {
    const statuses = ["available", "coming_soon", "temporarily_unavailable", "low_stock", "out_of_stock", "archived"];
    const big: CurrentCatalog = { categories: [{ id: "c1", slug: "game-top-ups", name: "Game top-ups" }], products: [] };
    for (let i = 0; i < 1500; i++) {
      big.products.push(product({
        id: `p${i}`, slug: `prod-${i}`, name: `Prod ${String(i).padStart(4, "0")}`, status: statuses[i % 6]!, is_published: i % 2 === 0,
        product_variants: i % 7 === 0 ? [] : Array.from({ length: 1 + (i % 4) }, (_, k) => ({ id: `v${i}-${k}`, sku: `S${i}-${k}`, name: `Opt ${k}`, price_minor: 1000 + k, stock_quantity: null, status: k === 3 ? "archived" : "available", is_default: k === 0, sort_order: k })),
      }));
    }
    const rows = catalogToRows(big);
    assert.equal(new Set(rows.map((r) => r.product_slug)).size, 1500);
    assert.equal(rows.length, big.products.reduce((n, p) => n + Math.max(1, p.product_variants!.length), 0));
    const rt = buildImportPlan(parseCatalogCsv(rowsToCsv(rows)), big);
    assert.deepEqual(rt.counts, { productsCreate: 0, productsUpdate: 0, optionsCreate: 0, optionsUpdate: 0, unchanged: 1500, withErrors: 0 });
  });
});

describe("catalog CSV formula-injection neutralization", () => {
  const dangerous = [
    "=CMD('calc')", "+1+1", "-2+3", "@SUM(A1:A2)", "\t=1+1", "\r=1+1",
    "  =HYPERLINK(1)", "\n=1+1", "\uFEFF=1+1", "\uFF1D1+1",
  ];
  test("dangerous string cells get a leading apostrophe and round-trip exactly", () => {
    for (const value of dangerous) {
      assert.equal(protectCell(value), "'" + value, JSON.stringify(value));
      assert.equal(unprotectCell(protectCell(value)), value, JSON.stringify(value));
    }
  });

  test("safe normal values are exported unchanged", () => {
    for (const value of ["PUBG Mobile UC", "60 UC", "", "Rs 150", "yes", "a=b", "Top-up fast", "Player ID, Server", "'quoted"]) {
      assert.equal(protectCell(value), value, JSON.stringify(value));
      assert.equal(unprotectCell(value), value, JSON.stringify(value));
    }
  });

  test("plain numbers in numeric columns stay numeric, formulas in them are still neutralized", () => {
    for (const column of ["price_npr", "stock", "position"] as const) {
      for (const value of ["-5", "-12.5", "150", "0"]) assert.equal(protectCell(value, column), value);
    }
    assert.equal(protectCell("-5", "summary"), "'-5");
    assert.equal(protectCell("-2+3", "price_npr"), "'-2+3");
    assert.equal(protectCell("=1+1", "stock"), "'=1+1");
  });

  test("exported catalog neutralizes formula payloads in text columns and restores them on import", () => {
    for (const value of dangerous) {
      const c = catalog();
      c.products[0]!.summary = value;
      const csv = rowsToCsv(catalogToRows(c));
      const escaped = ("'" + value).replace(/"/g, '""');
      assert.ok(csv.includes('"' + escaped + '"'), "protected in export: " + JSON.stringify(value));
      assert.ok(!csv.includes('"' + value.replace(/"/g, '""') + '"'), "raw payload not exported: " + JSON.stringify(value));
      // The leading apostrophe shields leading whitespace from the import trim, so the value returns exactly.
      assert.equal(parseCatalogCsv(csv).rows[0]!.values.summary, value);
    }
  });

  test("a full export and re-import of normal data plans no changes", () => {
    const plan = buildImportPlan(roundTrip(catalog()), catalog());
    assert.equal(plan.counts.withErrors, 0);
    assert.equal(plan.counts.productsUpdate + plan.counts.optionsUpdate + plan.counts.productsCreate + plan.counts.optionsCreate, 0);
  });
});
