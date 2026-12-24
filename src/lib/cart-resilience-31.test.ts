import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  CART_STORAGE_KEY,
  MAX_CART_LINES,
  MAX_QTY,
  parseStoredCart,
  readStoredCart,
  writeStoredCart,
} from "./cart-storage";
import { addCartLine, calculateCartTotals, setCartLineQuantity } from "./cart";

const line = {
  sku: "PUBG-60",
  productSlug: "pubg-mobile-uc",
  productName: "PUBG Mobile UC",
  variantName: "60 UC",
  priceMinor: 15500,
  image: null,
  quantity: 2,
};

function securityError() {
  const error = new Error("The operation is insecure.");
  error.name = "SecurityError";
  return error;
}

function quotaError() {
  const error = new Error("Quota exceeded");
  error.name = "QuotaExceededError";
  return error;
}

test("MTD-31 cart: corrupted JSON, non-array JSON and empty storage restore an empty cart without throwing", () => {
  for (const raw of ["{", "[1,", "undefined", "NaN", "", "   ", "null", "\"text\"", "42", "true"]) {
    assert.deepEqual(parseStoredCart(raw), [], JSON.stringify(raw));
  }
  assert.deepEqual(parseStoredCart(null), []);
  assert.deepEqual(parseStoredCart(JSON.stringify({ lines: [line] })), []);
});

test("MTD-31 cart: entries missing required fields or with wrong types are dropped one by one", () => {
  const bad = [
    { ...line, sku: undefined },
    { ...line, sku: 42 },
    { ...line, sku: "   " },
    { ...line, productSlug: undefined },
    { ...line, productSlug: "" },
    { ...line, productName: undefined },
    { ...line, productName: null },
    { ...line, variantName: undefined },
    { ...line, variantName: ["60 UC"] },
    { ...line, priceMinor: undefined },
    { ...line, priceMinor: "15500" },
    "string entry",
    7,
    [line],
    null,
  ];
  assert.deepEqual(parseStoredCart(JSON.stringify([...bad, line])), [line]);
});

test("MTD-31 cart: non-finite, zero, negative and fractional prices are dropped", () => {
  const raw = "[" + [
    JSON.stringify({ ...line, sku: "INF" }).replace("15500", "1e309"),
    JSON.stringify({ ...line, sku: "NEG-INF" }).replace("15500", "-1e309"),
    JSON.stringify({ ...line, priceMinor: 0 }),
    JSON.stringify({ ...line, priceMinor: -15500 }),
    JSON.stringify({ ...line, priceMinor: 155.5 }),
    JSON.stringify({ ...line, priceMinor: Number.MAX_SAFE_INTEGER + 2 }),
    JSON.stringify(line),
  ].join(",") + "]";
  assert.equal(JSON.parse(raw)[0].priceMinor, Infinity);
  assert.deepEqual(parseStoredCart(raw), [line]);
});

test("MTD-31 cart: NaN, zero, negative, fractional and non-numeric quantities are dropped, excessive ones are capped", () => {
  const raw = "[" + [
    JSON.stringify({ ...line, sku: "NAN" }).replace('"quantity":2', '"quantity":null'),
    JSON.stringify({ ...line, sku: "ZERO", quantity: 0 }),
    JSON.stringify({ ...line, sku: "NEG", quantity: -3 }),
    JSON.stringify({ ...line, sku: "FRAC", quantity: 1.5 }),
    JSON.stringify({ ...line, sku: "STR", quantity: "2" }),
    JSON.stringify({ ...line, sku: "BOOL", quantity: true }),
    JSON.stringify({ ...line, sku: "HUGE", quantity: 1e9 }),
    JSON.stringify({ ...line, sku: "INF" }).replace('"quantity":2', '"quantity":1e309'),
    JSON.stringify(line),
  ].join(",") + "]";
  const restored = parseStoredCart(raw);
  assert.deepEqual(restored.map((l) => [l.sku, l.quantity]), [["HUGE", MAX_QTY], ["PUBG-60", 2]]);
  for (const l of restored) assert.ok(Number.isSafeInteger(l.quantity) && l.quantity >= 1 && l.quantity <= MAX_QTY);
});

test("MTD-31 cart: duplicate SKUs are merged with capped quantities so controls and keys stay unique", () => {
  const restored = parseStoredCart(JSON.stringify([
    line,
    { ...line, quantity: 3 },
    { ...line, sku: "OTHER", quantity: 1 },
    { ...line, quantity: MAX_QTY },
  ]));
  assert.deepEqual(restored.map((l) => [l.sku, l.quantity]), [["PUBG-60", MAX_QTY], ["OTHER", 1]]);
  assert.equal(new Set(restored.map((l) => l.sku)).size, restored.length);
});

test("MTD-31 cart: an oversized stored cart is limited to a bounded number of lines", () => {
  const many = Array.from({ length: MAX_CART_LINES + 25 }, (_, i) => ({ ...line, sku: "SKU-" + i }));
  assert.equal(parseStoredCart(JSON.stringify(many)).length, MAX_CART_LINES);
});

test("MTD-31 cart: restored lines keep totals finite and quantity updates stay bounded", () => {
  const restored = parseStoredCart(JSON.stringify([line, { ...line, sku: "B", quantity: 999, priceMinor: 100000000 }]));
  const totals = calculateCartTotals(restored);
  assert.ok(Number.isFinite(totals.count) && Number.isFinite(totals.subtotalMinor));
  for (const q of [NaN, Infinity, -Infinity, 0, -1]) {
    assert.deepEqual(setCartLineQuantity(restored, "PUBG-60", q).map((l) => l.sku), ["B"]);
  }
  assert.equal(setCartLineQuantity(restored, "PUBG-60", 1e9)[0]!.quantity, MAX_QTY);
  assert.deepEqual(addCartLine(restored, { ...line, priceMinor: Infinity }), restored);
  assert.deepEqual(addCartLine(restored, { ...line, priceMinor: NaN }), restored);
});

test("MTD-31 cart storage: a throwing localStorage getter (blocked storage) restores an empty cart", () => {
  assert.deepEqual(readStoredCart(() => { throw securityError(); }), []);
  assert.deepEqual(readStoredCart(() => null), []);
  assert.deepEqual(readStoredCart(() => undefined), []);
});

test("MTD-31 cart storage: getItem throwing SecurityError restores an empty cart, valid data is parsed", () => {
  assert.deepEqual(readStoredCart(() => ({ getItem: () => { throw securityError(); } })), []);
  let requested = "";
  const stored = readStoredCart(() => ({ getItem: (key: string) => { requested = key; return JSON.stringify([line]); } }));
  assert.equal(requested, CART_STORAGE_KEY);
  assert.deepEqual(stored, [line]);
  assert.deepEqual(readStoredCart(() => ({ getItem: () => "{broken" })), []);
});

test("MTD-31 cart storage: setItem throwing QuotaExceededError or SecurityError never throws", () => {
  assert.equal(writeStoredCart(() => ({ setItem: () => { throw quotaError(); } }), [line]), false);
  assert.equal(writeStoredCart(() => ({ setItem: () => { throw securityError(); } }), [line]), false);
  assert.equal(writeStoredCart(() => { throw securityError(); }, [line]), false);
  assert.equal(writeStoredCart(() => null, [line]), false);
  const writes: [string, string][] = [];
  assert.equal(writeStoredCart(() => ({ setItem: (k: string, v: string) => { writes.push([k, v]); } }), [line]), true);
  assert.deepEqual(writes, [[CART_STORAGE_KEY, JSON.stringify([line])]]);
});

test("MTD-31 cart provider reads and writes storage only through the safe helpers", () => {
  const provider = readFileSync(new URL("../components/cart-provider.tsx", import.meta.url), "utf8");
  assert.match(provider, /readStoredCart\(\)/);
  assert.match(provider, /writeStoredCart\(undefined, lines\)/);
  assert.doesNotMatch(provider, /\blocalStorage\b/);
  assert.doesNotMatch(provider, /localStorage\.(get|set)Item/);
});
