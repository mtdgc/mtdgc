import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { notFound } from "@tanstack/react-router";

import {
  isCatalogUnavailable,
  isInvalidCatalogAddressError,
  loadCatalogListSafely,
  loadCatalogSlugSafely,
  loadedCatalogData,
} from "@/lib/catalog-route-resilience";

const src = (path: string) => readFileSync(join(resolve(import.meta.dirname, ".."), path), "utf8");

describe("catalog route SSR resilience", () => {
  test("list loaders return data unchanged when the database answers", async () => {
    const data = { products: [1], categories: [2] };
    assert.equal(await loadCatalogListSafely(async () => data), data);
  });

  test("list loaders return a structured unavailable state instead of throwing", async () => {
    const result = await loadCatalogListSafely(async () => {
      throw new Error("The catalog could not be loaded right now. Please try again in a few minutes.");
    });
    assert.deepEqual(result, { unavailable: true });
    assert.equal(isCatalogUnavailable(result), true);
    assert.equal(loadedCatalogData(result), undefined);
  });

  test("slug loaders keep not-found results as 404", async () => {
    let caught: unknown;
    try {
      await loadCatalogSlugSafely(async () => {
        throw notFound();
      });
    } catch (error) {
      caught = error;
    }
    assert.notEqual(caught, undefined);
    assert.equal(isCatalogUnavailable(caught), false);
  });

  test("malformed slugs become 404, other failures become unavailable", async () => {
    assert.equal(isInvalidCatalogAddressError(new Error("Invalid catalog address.")), true);
    assert.equal(isInvalidCatalogAddressError(new Error("Could not load this product.")), false);
    let caught: unknown;
    try {
      await loadCatalogSlugSafely(async () => {
        throw new Error("Invalid catalog address.");
      });
    } catch (error) {
      caught = error;
    }
    assert.notEqual(caught, undefined);
    const down = await loadCatalogSlugSafely(async () => {
      throw new Error("Could not load this category.");
    });
    assert.deepEqual(down, { unavailable: true });
  });

  test("successful slug loads pass through", async () => {
    const data = { category: { slug: "gift-cards" }, products: [] };
    assert.equal(await loadCatalogSlugSafely(async () => data), data);
    assert.equal(loadedCatalogData(data), data);
  });

  test("catalog, category and product routes use the safe loaders and render the unavailable page", () => {
    for (const route of ["routes/catalog.tsx", "routes/categories.index.tsx", "routes/products.index.tsx"]) {
      const body = src(route);
      assert.ok(body.includes("loadCatalogListSafely(() => listCatalog())"));
      assert.ok(body.includes("isCatalogUnavailable(data)"));
      assert.ok(body.includes("<StorefrontUnavailable"));
    }
    for (const route of ["routes/categories.$slug.tsx", "routes/products.$slug.tsx"]) {
      const body = src(route);
      assert.ok(body.includes("loadCatalogSlugSafely(async () => {"));
      assert.ok(body.includes("throw notFound();"));
      assert.ok(body.includes("isCatalogUnavailable(data)"));
      assert.ok(body.includes("<StorefrontUnavailable"));
    }
  });

  test("unavailable page uses role alert, a 44px focus-safe Retry, and fixed copy only", () => {
    const body = src("components/storefront-unavailable.tsx");
    assert.ok(body.includes('role="alert"'));
    assert.ok(body.includes("<FocusSafeRetryButton"));
    assert.ok(body.includes("<RetryStatus"));
    assert.doesNotMatch(body, /SUPABASE_/);
    assert.doesNotMatch(body, /error\.message/);
  });
});

describe("mobile menu focus and sticky offsets", () => {
  test("closing the mobile menu returns focus to the menu trigger", () => {
    const header = src("components/site-header.tsx");
    assert.ok(header.includes("const menuTriggerRef = useRef<HTMLButtonElement>(null);"));
    assert.ok(header.includes("<Button ref={menuTriggerRef}"));
    assert.match(header, /onCloseAutoFocus=\{\(event\) => \{\s*event\.preventDefault\(\);\s*menuTriggerRef\.current\?\.focus\(\);/);
    assert.ok(header.includes("[&>button]:hidden"));
  });

  test("sticky sidebars and summaries clear the sticky header", () => {
    assert.ok(src("routes/checkout.tsx").includes("md:sticky md:top-32 md:order-2"));
    assert.ok(src("routes/catalog.tsx").includes("sticky top-32 max-h-[calc(100dvh-9rem)]"));
    assert.ok(src("routes/products.$slug.tsx").includes("md:sticky md:top-32"));
    assert.ok(src("components/admin/product-bulk-list.tsx").includes("sticky top-32 z-20"));
  });
});
