import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { guideListedInSitemap, guideRobotsMeta, guidesListedInSitemap } from "./guide-seo";
import { LANDINGS, getLanding } from "./landings";
import { normalizeOrderReference, isSupportedOrderReference } from "./order-reference";
import { MAX_QTY, addCartLine, removeCartLine, setCartLineQuantity } from "./cart";
import type { CartLine } from "./cart-storage";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type Availability = Parameters<typeof guideListedInSitemap>[1];
const listing = (slug: string, status = "available") =>
  ({ slug, status, currency: "NPR", tags: [], variants: [{ sku: slug + "-1", name: "One", status, price_minor: 15500, currency: "NPR" }] }) as NonNullable<Availability>[number];

describe("guide robots and sitemap agreement", () => {
  const steam = getLanding("steam-gift-card-nepal")!;
  const pubg = getLanding("pubg-uc-nepal")!;

  test("Steam guide is kept out of the sitemap and is noindex, follow while Steam is coming soon", () => {
    const products = [listing("pubg-mobile-uc"), listing("steam-wallet-code", "coming_soon")];
    assert.equal(guideListedInSitemap(steam, products), false);
    assert.deepEqual(guideRobotsMeta(guideListedInSitemap(steam, products)), [{ name: "robots", content: "noindex, follow" }]);
    assert.equal(guideListedInSitemap(pubg, products), true);
    assert.deepEqual(guideRobotsMeta(guideListedInSitemap(pubg, products)), []);
  });

  test("the Steam guide becomes indexable automatically once its listing can be ordered", () => {
    const products = [listing("pubg-mobile-uc"), listing("steam-wallet-code", "available")];
    assert.equal(guideListedInSitemap(steam, products), true);
    assert.deepEqual(guideRobotsMeta(guideListedInSitemap(steam, products)), []);
  });

  test("general guides stay listed, and unknown availability keeps every guide listed (sitemap fallback)", () => {
    const general = LANDINGS.filter((guide) => guide.productSlugs.length === 0);
    assert.ok(general.length > 0);
    for (const guide of general) assert.equal(guideListedInSitemap(guide, [listing("pubg-mobile-uc")]), true);
    assert.deepEqual(guidesListedInSitemap(LANDINGS, null).map((g) => g.slug), LANDINGS.map((g) => g.slug));
    assert.equal(guideListedInSitemap(steam, undefined), true);
  });

  test("robots and sitemap agree for every guide across availability states", () => {
    const states: Availability[] = [
      null,
      [],
      [listing("pubg-mobile-uc")],
      [listing("pubg-mobile-uc"), listing("steam-wallet-code")],
      [listing("steam-wallet-code", "coming_soon"), listing("free-fire-diamonds")],
    ];
    for (const products of states) {
      const listed = new Set(guidesListedInSitemap(LANDINGS, products).map((g) => g.slug));
      for (const guide of LANDINGS) {
        const robots = guideRobotsMeta(guideListedInSitemap(guide, products));
        assert.equal(robots.length === 0, listed.has(guide.slug), guide.slug);
      }
    }
  });

  test("guide route and sitemap both use the shared helper", () => {
    const route = read("routes/guides.$slug.tsx");
    const sitemap = read("routes/sitemap[.]xml.ts");
    assert.match(route, /guideListedInSitemap\(landing, availability\)/);
    assert.match(route, /guideRobotsMeta\(loaderData\?\.guideListed \?\? true\)/);
    assert.match(sitemap, /guidesListedInSitemap\(LANDINGS, availability\)/);
    assert.doesNotMatch(sitemap, /guidesWithOrderable/);
  });
});

describe("private routes are noindex, nofollow with matching social tags", () => {
  const files = [
    "routes/cart.tsx",
    "routes/checkout.tsx",
    "routes/auth.tsx",
    "routes/order.$orderNumber.tsx",
    "routes/_authenticated/orders.tsx",
    "routes/_authenticated/account.tsx",
    "routes/_authenticated/wishlist.tsx",
    "routes/_authenticated/admin.tsx",
  ];
  const value = (source: string, key: string, attr: "name" | "property" | "title") => {
    if (attr === "title") return source.match(/\{ title: "([^"]+)" \}/)?.[1];
    const re = new RegExp("\\{ " + attr + ": \"" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\", content: (?:\"([^\"]+)\"|([A-Za-z_$][\\w$]*\\([^}]*?\\)))\\s*\\}");
    // Descriptions may be a quoted string or a helper call such as checkoutMetaDescription(isPayIdEnabled()).
    const match = source.match(re);
    return match?.[1] ?? match?.[2];
  };

  for (const file of files) {
    test(file + " emits noindex, nofollow and OG/Twitter titles and descriptions match the page", () => {
      const source = read(file);
      assert.match(source, /\{ name: "robots", content: "noindex, nofollow" \}/, file);
      const title = value(source, "title", "title");
      const description = value(source, "description", "name");
      assert.ok(title && description, file);
      assert.equal(value(source, "og:title", "property"), title, file + " og:title");
      assert.equal(value(source, "twitter:title", "name"), title, file + " twitter:title");
      assert.equal(value(source, "og:description", "property"), description, file + " og:description");
      assert.equal(value(source, "twitter:description", "name"), description, file + " twitter:description");
    });
  }
});

describe("/track-order order-number normalization and accessible errors", () => {
  const ref = "MT" + "A1B2C3D4E5F60718293A4B5C6D7E8F90";

  test("trims, strips leading #, removes inner spaces and uppercases", () => {
    assert.equal(normalizeOrderReference("  #mt" + "a1b2c3d4e5f60718293a4b5c6d7e8f90" + "  "), ref);
    assert.equal(normalizeOrderReference("## MT123456"), "MT123456");
    assert.equal(normalizeOrderReference("mt 123 456"), "MT123456");
    assert.equal(normalizeOrderReference("\u00a0MTD-ABCD\u00a0"), "MTD-ABCD");
    assert.equal(normalizeOrderReference("\uff2d\uff34\uff11\uff12\uff13\uff14\uff15\uff16"), "MT123456");
    assert.equal(normalizeOrderReference("   "), "");
    assert.equal(normalizeOrderReference("#"), "");
  });

  test("normalized references validate, junk does not", () => {
    assert.equal(isSupportedOrderReference(normalizeOrderReference(" #" + ref.toLowerCase() + " ")), true);
    assert.equal(isSupportedOrderReference(normalizeOrderReference("#nope")), false);
  });

  test("form links field errors outside labels, clears them on edit and normalizes before lookup", () => {
    const source = read("routes/track-order.tsx");
    assert.match(source, /normalizeOrderReference\(orderNumber\)/);
    assert.match(source, /aria-invalid=\{errors\.order \? true : undefined\}/);
    assert.match(source, /aria-invalid=\{errors\.contact \? true : undefined\}/);
    assert.match(source, /"tracking-order-error"/);
    assert.match(source, /"tracking-contact-error"/);
    assert.match(source, /clearFieldError\("order"\)/);
    assert.match(source, /clearFieldError\("contact"\)/);
    // Errors sit after the closing </label>, not inside it.
    assert.match(source, /<\/label>\s*\{errors\.order && <p id="tracking-order-error"/);
    assert.match(source, /<\/label>\s*\{errors\.contact && <p id="tracking-contact-error"/);
    assert.match(source, /min-h-11 w-full/);
  });
});

describe("/cart quantity bounds and controls", () => {
  const line = (over: Partial<CartLine> = {}): CartLine =>
    ({ sku: "PUBG-60", productSlug: "pubg-mobile-uc", productName: "PUBG Mobile UC", variantName: "60 UC", priceMinor: 15500, quantity: 1, fields: {}, ...over }) as CartLine;

  test("quantity never exceeds the max cap and adding past it is clamped", () => {
    let cart = addCartLine([], line(), MAX_QTY + 5);
    assert.equal(cart[0]!.quantity, MAX_QTY);
    cart = setCartLineQuantity(cart, "PUBG-60", MAX_QTY + 1);
    assert.equal(cart[0]!.quantity, MAX_QTY);
    cart = setCartLineQuantity(cart, "PUBG-60", 2.9);
    assert.equal(cart[0]!.quantity, 2);
  });

  test("setting quantity to zero or below removes the line; remove drops only that line", () => {
    const cart = [line({ quantity: 3 }), line({ sku: "OTHER", quantity: 1 })];
    assert.deepEqual(setCartLineQuantity(cart, "PUBG-60", 0).map((l) => l.sku), ["OTHER"]);
    assert.deepEqual(removeCartLine(cart, "PUBG-60").map((l) => l.sku), ["OTHER"]);
    assert.deepEqual(removeCartLine(cart, "MISSING").map((l) => l.sku), ["PUBG-60", "OTHER"]);
  });

  test("cart page labels quantity controls, bounds them and offers empty-cart recovery", () => {
    const source = read("routes/cart.tsx");
    assert.match(source, /aria-label=\{`Reduce quantity of \$\{line\.productName\}`\}/);
    assert.match(source, /aria-label=\{`Increase quantity of \$\{line\.productName\}`\}/);
    assert.match(source, /aria-label=\{`Remove \$\{line\.productName\} from cart`\}/);
    assert.match(source, /disabled=\{line\.quantity <= 1\}/);
    assert.match(source, /disabled=\{line\.quantity >= MAX_QTY\}/);
    assert.match(source, /Math\.max\(1, line\.quantity - 1\)/);
    assert.match(source, /Math\.min\(MAX_QTY, line\.quantity \+ 1\)/);
    assert.match(source, /Your MTDGC cart is empty/);
    assert.match(source, /<Link to="\/catalog">Browse catalog<\/Link>/);
    assert.match(source, /<Link to="\/track-order">Track an order<\/Link>/);
  });
});
