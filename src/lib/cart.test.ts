import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  addCartLine,
  buildOrderMessage,
  calculateCartTotals,
  clearCartLines,
  isCartableLine,
  MAX_QTY,
  removeCartLine,
  setCartLineQuantity,
  type CartLine,
} from "./cart";
import { parseStoredCart } from "./cart-storage";

const pubgLine: Omit<CartLine, "quantity"> = {
  sku: "PUBG-60",
  productSlug: "pubg-mobile-uc",
  productName: "PUBG Mobile UC",
  variantName: "60 UC",
  priceMinor: 16500,
  image: "/images/pubg.webp",
  region: "Global",
  currency: "NPR",
  categorySlug: "game-top-ups",
};

const steamLine: Omit<CartLine, "quantity"> = {
  sku: "STEAM-USD-10",
  productSlug: "steam-gift-card",
  productName: "Steam Gift Card",
  variantName: "$10 USD",
  priceMinor: 155000,
  image: null,
  region: "US",
  currency: "NPR",
  categorySlug: "gift-cards",
};

describe("cart state helpers and localStorage recovery", () => {
  test("isCartableLine rejects sample items, empty slugs, and invalid prices", () => {
    assert.equal(isCartableLine(pubgLine), true);
    assert.equal(isCartableLine({ productSlug: "sample-pubg", priceMinor: 10000 }), false);
    assert.equal(isCartableLine({ productSlug: "   ", priceMinor: 10000 }), false);
    assert.equal(isCartableLine({ productSlug: "pubg-mobile-uc", priceMinor: 0 }), false);
    assert.equal(isCartableLine({ productSlug: "pubg-mobile-uc", priceMinor: -500 }), false);
    assert.equal(isCartableLine({ productSlug: "pubg-mobile-uc", priceMinor: 12.5 }), false);
  });

  test("addCartLine adds new SKUs, increments existing SKUs, and clamps to MAX_QTY", () => {
    let lines: CartLine[] = [];
    lines = addCartLine(lines, pubgLine, 2);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.quantity, 2);

    lines = addCartLine(lines, pubgLine, 3);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.quantity, 5);

    lines = addCartLine(lines, pubgLine, 99);
    assert.equal(lines[0]!.quantity, MAX_QTY);

    // Non-positive, NaN, or non-cartable additions are ignored cleanly.
    assert.equal(addCartLine(lines, steamLine, 0), lines);
    assert.equal(addCartLine(lines, steamLine, -2), lines);
    assert.equal(addCartLine(lines, steamLine, Number.NaN), lines);
    assert.equal(addCartLine(lines, { ...steamLine, productSlug: "sample-steam" }, 1), lines);
  });

  test("setCartLineQuantity updates, caps at MAX_QTY, and removes when <= 0", () => {
    let lines = addCartLine(addCartLine([], pubgLine, 1), steamLine, 2);
    lines = setCartLineQuantity(lines, pubgLine.sku, 4);
    assert.equal(lines.find((l) => l.sku === pubgLine.sku)?.quantity, 4);

    lines = setCartLineQuantity(lines, pubgLine.sku, MAX_QTY + 25);
    assert.equal(lines.find((l) => l.sku === pubgLine.sku)?.quantity, MAX_QTY);

    lines = setCartLineQuantity(lines, pubgLine.sku, 0);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.sku, steamLine.sku);

    lines = setCartLineQuantity(lines, steamLine.sku, -1);
    assert.deepEqual(lines, []);
  });

  test("removeCartLine, clearCartLines, and calculateCartTotals compute exact counts and subtotals", () => {
    let lines = addCartLine(addCartLine([], pubgLine, 2), steamLine, 1);
    assert.deepEqual(calculateCartTotals(lines), {
      count: 3,
      subtotalMinor: 2 * 16500 + 155000,
    });

    lines = removeCartLine(lines, pubgLine.sku);
    assert.deepEqual(calculateCartTotals(lines), {
      count: 1,
      subtotalMinor: 155000,
    });

    const cleared = clearCartLines();
    assert.deepEqual(cleared, []);
    assert.deepEqual(calculateCartTotals(cleared), { count: 0, subtotalMinor: 0 });
  });

  test("buildOrderMessage formats line items, optional notes, and estimated total", () => {
    const lines = addCartLine([], pubgLine, 2);
    const { subtotalMinor } = calculateCartTotals(lines);
    const message = buildOrderMessage(lines, subtotalMinor, ["Player ID: 5123456789"]);
    assert.match(message, /2 x PUBG Mobile UC - 60 UC/);
    assert.match(message, /Player ID: 5123456789/);
    assert.match(message, /Estimated total: Rs 330/);
  });

  test("parseStoredCart recovers cleanly from corrupted localStorage payloads", () => {
    assert.deepEqual(parseStoredCart("{corrupted-json"), []);
    assert.deepEqual(parseStoredCart('"just-a-string"'), []);
    assert.deepEqual(parseStoredCart("42"), []);
    const mixed = parseStoredCart(JSON.stringify([
      { ...pubgLine, quantity: -3 },
      { ...pubgLine, priceMinor: -100, quantity: 1 },
      { ...steamLine, quantity: 2 },
    ]));
    assert.equal(mixed.length, 1);
    assert.equal(mixed[0]!.sku, steamLine.sku);
    assert.equal(mixed[0]!.quantity, 2);
  });
});
