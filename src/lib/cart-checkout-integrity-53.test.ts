import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { restoreCheckoutContact } from "./checkout-contact-restore";
import { cartRemoveFocusTarget } from "./cart-remove-focus";
import { CART_STORAGE_KEY, MAX_QTY, cartLinesFromStorageEvent, parseStoredCart } from "./cart-storage";
import { lineCurrency } from "./checkout-region";
import { hasValidPhoneDigits, validateCheckoutContact } from "./customer-contact";
import { customerContactFields } from "./customer-contact-schema";
import { CHECKOUT_SLOW_ORDER_MESSAGE, checkoutErrorMessage, CHECKOUT_GENERIC_ERROR } from "./checkout-error";
import { UI_WRITE_TIMEOUT_MS } from "./ui-timeout";
import { parsePublicInput, ORDER_INPUT_INVALID_MESSAGE } from "./customer-text";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const checkout = read("../routes/checkout.tsx");
const cartPage = read("../routes/cart.tsx");
const drawer = read("../components/cart-drawer.tsx");
const provider = read("../components/cart-provider.tsx");
const orders = read("./orders.functions.ts");

const line = {
  sku: "PUBG-60",
  productSlug: "pubg-mobile-uc",
  productName: "PUBG Mobile UC",
  variantName: "60 UC",
  priceMinor: 15500,
  image: null,
  quantity: 2,
};

describe("#53 checkout contact restore", () => {
  test("keeps valid string fields and a known journey", () => {
    assert.deepEqual(
      restoreCheckoutContact({ name: "Asha", phone: "9841234567", email: "a@example.com", note: "hi", journey: "au_to_np_gift", recipientName: "Sita", recipientContact: "9811111111", giftNote: "Enjoy" }),
      { name: "Asha", phone: "9841234567", email: "a@example.com", note: "hi", journey: "au_to_np_gift", recipientName: "Sita", recipientContact: "9811111111", giftNote: "Enjoy" },
    );
  });

  test("skips non-string, empty and unknown values one by one without throwing", () => {
    assert.deepEqual(
      restoreCheckoutContact({ name: 5, phone: { a: 1 }, email: ["x"], note: "keep", journey: "mars", recipientName: null, recipientContact: true, giftNote: "" }),
      { note: "keep" },
    );
    for (const bad of [null, undefined, 3, "text", [], [{ name: "A" }], true]) {
      assert.deepEqual(restoreCheckoutContact(bad), {});
    }
  });

  test("checkout restores saved details only through the safe helper", () => {
    assert.match(checkout, /restoreCheckoutContact\(safeStorageGetJson<unknown>\("session", CONTACT_KEY, \{\}\)\)/);
    assert.doesNotMatch(checkout, /saved = storedContact as typeof saved/);
  });
});

describe("#53 focus after removing a cart line", () => {
  test("moves to the next line, then the previous line, then the fallback", () => {
    assert.deepEqual(cartRemoveFocusTarget(["a", "b", "c"], "a"), { kind: "line", sku: "b" });
    assert.deepEqual(cartRemoveFocusTarget(["a", "b", "c"], "b"), { kind: "line", sku: "c" });
    assert.deepEqual(cartRemoveFocusTarget(["a", "b", "c"], "c"), { kind: "line", sku: "b" });
    assert.deepEqual(cartRemoveFocusTarget(["a", "b"], "b"), { kind: "line", sku: "a" });
    assert.deepEqual(cartRemoveFocusTarget(["a"], "a"), { kind: "fallback" });
    assert.deepEqual(cartRemoveFocusTarget(["a"], "missing"), { kind: "fallback" });
    assert.deepEqual(cartRemoveFocusTarget([], "a"), { kind: "fallback" });
  });

  test("/cart focuses the empty-cart panel and the drawer keeps focus on Close cart", () => {
    assert.match(cartPage, /focusAfterCartRemove\(target, listRef\.current, \(\) => emptyRef\.current\)/);
    assert.match(cartPage, /<div ref=\{emptyRef\} tabIndex=\{-1\}/);
    assert.match(cartPage, /data-cart-remove=\{line\.sku\} onClick=\{\(\) => removeLine\(line\.sku\)\}/);
    assert.match(drawer, /'\[aria-label="Close cart"\]'/);
    assert.match(drawer, /data-cart-remove=\{line\.sku\}/);
    assert.match(drawer, /onClick=\{\(\) => removeLine\(line\.sku\)\}/);
  });

  test("quantity controls keep item-named labels", () => {
    for (const source of [cartPage, drawer]) {
      assert.match(source, /aria-label=\{`Reduce quantity of \$\{line\.productName\}`\}/);
      assert.match(source, /aria-label=\{`Increase quantity of \$\{line\.productName\}`\}/);
      assert.match(source, /aria-label=\{`Remove \$\{line\.productName\} from cart`\}/);
    }
  });
});

describe("#53 stored cart currency and corruption", () => {
  test("missing or null currency restores as NPR; NPR and AUD are kept", () => {
    const missing = parseStoredCart(JSON.stringify([line]));
    assert.equal(missing.length, 1);
    assert.equal(lineCurrency(missing[0]!), "NPR");
    const nul = parseStoredCart(JSON.stringify([{ ...line, currency: null }]));
    assert.equal(nul.length, 1);
    assert.equal(lineCurrency(nul[0]!), "NPR");
    assert.equal(lineCurrency(parseStoredCart(JSON.stringify([{ ...line, currency: "NPR" }]))[0]!), "NPR");
    assert.equal(lineCurrency(parseStoredCart(JSON.stringify([{ ...line, currency: "AUD" }]))[0]!), "AUD");
  });

  test("unknown currencies are dropped instead of being priced as NPR", () => {
    for (const currency of ["USD", "aud", "npr", "", " AUD", 5, true, {}, ["AUD"]]) {
      assert.deepEqual(parseStoredCart(JSON.stringify([{ ...line, sku: "BAD", currency }, line])).map((l) => l.sku), ["PUBG-60"], JSON.stringify(currency));
    }
  });

  test("malformed JSON, non-arrays and bad quantities never throw and never restore invalid lines", () => {
    for (const raw of ["{", "null", "{}", "\"x\"", "42"]) assert.deepEqual(parseStoredCart(raw), []);
    const raw = "[" + [
      JSON.stringify({ ...line, sku: "ZERO", quantity: 0 }),
      JSON.stringify({ ...line, sku: "NEG", quantity: -2 }),
      JSON.stringify({ ...line, sku: "FRAC", quantity: 2.5 }),
      JSON.stringify({ ...line, sku: "INF" }).replace('"quantity":2', '"quantity":1e309'),
      JSON.stringify({ ...line, sku: "HUGE", quantity: 1e12 }),
      JSON.stringify({ ...line, sku: "NEGPRICE", priceMinor: -1 }),
      JSON.stringify(line),
    ].join(",") + "]";
    assert.deepEqual(parseStoredCart(raw).map((l) => [l.sku, l.quantity]), [["HUGE", MAX_QTY], ["PUBG-60", 2]]);
  });
});

describe("#53 cross-tab cart sync", () => {
  const local = { id: "local" };
  const session = { id: "session" };
  const saved = JSON.stringify([line]);

  test("applies cart changes and clears from another tab's localStorage", () => {
    assert.deepEqual(cartLinesFromStorageEvent({ key: CART_STORAGE_KEY, newValue: saved, storageArea: local }, local)?.map((l) => l.sku), ["PUBG-60"]);
    assert.deepEqual(cartLinesFromStorageEvent({ key: CART_STORAGE_KEY, newValue: null, storageArea: local }, local), []);
    assert.deepEqual(cartLinesFromStorageEvent({ key: null, newValue: null, storageArea: local }, local), []);
  });

  test("corrupted values from another tab restore only valid lines", () => {
    assert.deepEqual(cartLinesFromStorageEvent({ key: CART_STORAGE_KEY, newValue: "{bad", storageArea: local }, local), []);
    assert.deepEqual(cartLinesFromStorageEvent({ key: CART_STORAGE_KEY, newValue: JSON.stringify([null, line]), storageArea: local }, local)?.length, 1);
  });

  test("ignores sessionStorage events and unrelated keys so a valid cart is not wiped", () => {
    assert.equal(cartLinesFromStorageEvent({ key: CART_STORAGE_KEY, newValue: null, storageArea: session }, local), null);
    assert.equal(cartLinesFromStorageEvent({ key: null, newValue: null, storageArea: session }, local), null);
    assert.equal(cartLinesFromStorageEvent({ key: "mtdgc-checkout-contact", newValue: null, storageArea: local }, local), null);
  });

  test("the cart provider syncs through the guarded helper", () => {
    assert.ok(provider.includes("cartLinesFromStorageEvent(event, getBrowserStorage("+ JSON.stringify("local") + "))"));
    assert.match(provider, /if \(synced === null\) return;/);
    assert.match(provider, /addEventListener\("storage", sync\)/);
  });
});

describe("#53 phone validation", () => {
  test("accepts Nepal and Australian formats", () => {
    for (const phone of ["9841234567", "+977 984-123-4567", "9801234567", "0412 345 678", "+61 412 345 678", "(02) 9876 5432", "02.9876.5432"]) {
      assert.equal(hasValidPhoneDigits(phone), true, phone);
      assert.equal(validateCheckoutContact({ name: "Asha", phone, email: "" }).phone, undefined, phone);
      assert.equal(customerContactFields.shape.phone.safeParse(phone).success, true, phone);
    }
  });

  test("rejects letters and other non-phone characters on client and server", () => {
    for (const phone of ["call me 0412 345 678", "98412abc67", "++9779812345678", "9841234567 ext 2", "<script>9841234567"]) {
      assert.equal(hasValidPhoneDigits(phone), false, phone);
      assert.equal(validateCheckoutContact({ name: "Asha", phone, email: "" }).phone, "Mobile number must have 7 to 15 digits.", phone);
      assert.equal(customerContactFields.shape.phone.safeParse(phone).success, false, phone);
    }
    assert.equal(hasValidPhoneDigits("12345"), false);
    assert.equal(hasValidPhoneDigits(""), true);
  });

  test("email is trimmed before validation", () => {
    assert.equal(validateCheckoutContact({ name: "Asha", phone: "", email: "  a@example.com " }).email, undefined);
    assert.equal(customerContactFields.parse({ name: " Asha ", email: " a@example.com " }).email, "a@example.com");
  });
});

describe("#53 checkout note limit and slow order notice", () => {
  test("the optional note is limited to the 500 characters the server accepts", () => {
    assert.match(checkout, /<textarea id="co-note"[^>]*maxLength=\{500\}/);
    assert.match(orders, /note: customerText\(500, \{ multiline: true \}\)/);
  });

  test("a slow order shows a notice after 15s without cancelling the write or releasing the lock", () => {
    assert.equal(UI_WRITE_TIMEOUT_MS, 15000);
    const submit = checkout.slice(checkout.indexOf("const submitOrder"), checkout.indexOf("// Editing a field clears"));
    assert.match(submit, /const slowTimer = window\.setTimeout\(\(\) => setPlaceError\(CHECKOUT_SLOW_ORDER_MESSAGE\), UI_WRITE_TIMEOUT_MS\);/);
    assert.match(submit, /result = await placeOrderFn\(/);
    assert.match(submit, /\} finally \{\s*window\.clearTimeout\(slowTimer\);\s*\}/);
    assert.doesNotMatch(submit, /AbortController|signal:|withUiTimeout/);
    // The lock is released only in the outer finally, after the request settles.
    assert.match(submit, /\} finally \{\s*submissionGuard\.current\.end\(\);\s*setSending\(false\);/);
    assert.match(submit, /if \(sending \|\| submissionGuard\.current\.pending\(\)\) return;/);
    // Nothing in the slow path clears the cart or resets inputs.
    const slowBlock = submit.slice(submit.indexOf("slowTimer"), submit.indexOf("if (result.status === \"cart_changed\")"));
    assert.doesNotMatch(slowBlock, /clear\(\)|setName\(|setPhone\(|setEmail\(|setNote\(/);
    assert.match(CHECKOUT_SLOW_ORDER_MESSAGE, /Do not place the order again/);
  });

  test("the cart is cleared only after a confirmed created order", () => {
    const submit = checkout.slice(checkout.indexOf("const submitOrder"), checkout.indexOf("// Editing a field clears"));
    const clearAt = submit.indexOf("clear();");
    assert.ok(clearAt > submit.indexOf('result.status === "unavailable"'));
    assert.ok(clearAt > submit.indexOf("setPlaced({"));
    assert.equal(submit.split("clear();").length - 1, 1);
  });

  test("a synchronous double-submit guard is used", () => {
    assert.match(checkout, /createSubmissionGuard\(\)/);
  });
});

describe("#53 server-side placeOrder integrity", () => {
  const save = orders.slice(orders.indexOf("async function saveOrder"), orders.indexOf("export const lookupOrder"));

  test("prices and totals come from database variants, never from the client", () => {
    assert.match(save, /\.from\("product_variants"\)/);
    assert.match(save, /unit_price_minor: v\.price_minor/);
    assert.match(save, /line_total_minor: v\.price_minor \* line\.quantity/);
    assert.match(save, /const subtotal = items\.reduce\(\(s, i\) => s \+ i\.line_total_minor, 0\)/);
    assert.doesNotMatch(save, /unit_price_minor: line\./);
  });

  test("mixed-currency carts are rejected server-side", () => {
    assert.match(save, /if \(orderCurrencies\.size > 1\) throw new Error\(MIXED_CURRENCY_MESSAGE\)/);
  });

  test("inactive, unpublished or unpriced variants and products are rejected", () => {
    assert.match(save, /p\?\.is_published && \["available", "low_stock"\]\.includes\(v\.status\) && \["available", "low_stock"\]\.includes\(p\.status\)/);
    assert.match(save, /Number\.isSafeInteger\(v\.price_minor\) && v\.price_minor > 0/);
    assert.match(save, /v\.currency !== "NPR" && v\.currency !== "AUD"/);
  });

  test("quantities must be positive integers up to 10", () => {
    assert.match(orders, /quantity: z\.number\(\)\.int\(\)\.min\(1\)\.max\(10\)/);
    assert.equal(MAX_QTY, 10);
  });

  test("invalid public input and unexpected failures return safe messages", () => {
    assert.throws(() => parsePublicInput(() => { throw new (class extends Error { override name = "ZodError"; })("[{\"code\":\"invalid\"}]"); }), (error: Error) => error.message === ORDER_INPUT_INVALID_MESSAGE);
    assert.match(orders, /return \{ status: "unavailable" as const, message: CHECKOUT_GENERIC_ERROR \}/);
    for (const raw of ['relation "orders" does not exist', "permission denied for table orders", "TypeError: x", "SUPABASE_SERVICE_ROLE_KEY missing", "{\"db\":1}"]) {
      assert.equal(checkoutErrorMessage(raw), CHECKOUT_GENERIC_ERROR, raw);
    }
  });
});
