import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { customerContactFields } from "./customer-contact-schema";
import {
  customerText,
  ORDER_INPUT_INVALID_MESSAGE,
  parsePublicInput,
  RAW_TEXT_SLACK,
  sanitizeCustomerText,
} from "./customer-text";
import { normalizeOrderReferenceInput, orderReferenceInput } from "./order-input-validation";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ch = (code: number) => String.fromCharCode(code);

describe("customer text sanitization", () => {
  test("removes every C0 control, DEL and C1 control from single-line text", () => {
    for (let code = 0; code < 32; code += 1) {
      if (code === 9 || code === 10 || code === 13) continue;
      assert.equal(sanitizeCustomerText("Ne" + ch(code) + "pal"), "Nepal", "code " + code);
    }
    assert.equal(sanitizeCustomerText("Ne" + ch(127) + "pal"), "Nepal");
    assert.equal(sanitizeCustomerText("Ne" + ch(0x85) + "pal"), "Nepal");
  });

  test("turns tabs and line breaks in single-line fields into one space", () => {
    assert.equal(sanitizeCustomerText("Ram\tBahadur"), "Ram Bahadur");
    assert.equal(sanitizeCustomerText("Ram\r\nBahadur"), "Ram Bahadur");
    assert.equal(sanitizeCustomerText("Ram\u2028Bahadur"), "Ram Bahadur");
  });

  test("multiline notes keep line breaks and tabs but lose other controls", () => {
    assert.equal(sanitizeCustomerText("Line 1\r\nLine 2\t!", { multiline: true }), "Line 1\nLine 2\t!");
    assert.equal(sanitizeCustomerText("Line 1\u0000\nLine\u0007 2", { multiline: true }), "Line 1\nLine 2");
  });

  test("removes zero-width spaces, BOM, word joiners, soft hyphens and bidi overrides", () => {
    for (const code of [0x200b, 0xfeff, 0x2060, 0x00ad, 0x202a, 0x202e, 0x2066, 0x2069, 0xfff9]) {
      assert.equal(sanitizeCustomerText("512" + ch(code) + "345"), "512345", "code " + code.toString(16));
    }
  });

  test("keeps legitimate Nepali names, conjuncts, ZWNJ/ZWJ and punctuation", () => {
    const nepali = "\u0938\u0941\u0936\u094D\u092E\u093E \u092A\u093E\u0948\u0921\u0947\u0932";
    assert.equal(sanitizeCustomerText("  " + nepali + "  "), nepali);
    const withZwnj = "\u0915\u094D\u200C\u0937";
    assert.equal(sanitizeCustomerText(withZwnj), withZwnj);
    const withZwj = "\u0915\u094D\u200D\u0937";
    assert.equal(sanitizeCustomerText(withZwj), withZwj);
    assert.equal(sanitizeCustomerText("O'Brien-Smith (Jr.) & Co. #5, \"A\""), "O'Brien-Smith (Jr.) & Co. #5, \"A\"");
    assert.equal(sanitizeCustomerText("\u0915\u093C"), "\u0915\u093C");
  });
});

describe("bounded customer text schema", () => {
  const field = customerText(10);

  test("cleans before applying the stored length limit", () => {
    assert.equal(field.parse("  12345\u200B67890  "), "1234567890");
  });

  test("rejects cleaned text over the limit and oversized raw payloads", () => {
    assert.equal(field.safeParse("12345678901").success, false);
    assert.equal(field.safeParse(" ".repeat(10 + RAW_TEXT_SLACK) + "1").success, false);
    assert.equal(field.safeParse("x".repeat(100_000)).success, false);
  });

  test("rejects non-strings", () => {
    for (const value of [undefined, null, 42, ["a"], { a: 1 }]) assert.equal(field.safeParse(value).success, false);
  });
});

describe("checkout contact fields", () => {
  test("strips invisible characters from name, phone and email", () => {
    const parsed = customerContactFields.parse({ name: "Sita\u0000 Rai\u200B", phone: "98\u200B0000\u202E0000", email: "sita\uFEFF@example.com" });
    assert.deepEqual(parsed, { name: "Sita Rai", phone: "9800000000", email: "sita@example.com" });
  });

  test("keeps a Nepali name and existing validation rules", () => {
    const nepali = "\u092C\u0938\u0928\u094D\u0924 \u092A\u093E\u0923\u094D\u0921\u0947";
    assert.equal(customerContactFields.parse({ name: nepali, phone: "9800000000" }).name, nepali);
    assert.equal(customerContactFields.safeParse({ name: "Sam", phone: "12" }).success, false);
    // The phone-or-email requirement lives on the full order schema, so contact fields alone accept a name only.
    assert.equal(customerContactFields.safeParse({ name: "Sam" }).success, true);
    assert.equal(customerContactFields.safeParse({ name: "\u0000\u200B", phone: "9800000000" }).success, false);
  });
});

describe("order reference input", () => {
  test("normalizes references pasted with invisible characters", () => {
    const ref = "MT" + "A".repeat(32);
    assert.equal(normalizeOrderReferenceInput("#" + ref.slice(0, 10) + "\u200B" + ref.slice(10).toLowerCase()), ref);
    assert.equal(orderReferenceInput.parse(" " + ref + "\u0000"), ref);
  });

  test("still rejects oversized references", () => {
    assert.equal(normalizeOrderReferenceInput("MT" + "A".repeat(100)), null);
  });
});

describe("public server function validation errors", () => {
  test("schema failures become one generic message without schema details", () => {
    assert.throws(
      () => parsePublicInput(() => customerText(3).parse("too long")),
      (error: unknown) => error instanceof Error && error.name === "Error" && error.message === ORDER_INPUT_INVALID_MESSAGE,
    );
    assert.doesNotMatch(ORDER_INPUT_INVALID_MESSAGE, /zod|\[|\{|expected|received/i);
  });

  test("intentional plain validator messages are kept", () => {
    assert.throws(
      () => parsePublicInput(() => { throw new Error("Please attach your payment screenshot."); }),
      /Please attach your payment screenshot\./,
    );
  });

  test("every public order server function with input validates through parsePublicInput", () => {
    const orders = read("./orders.functions.ts");
    for (const name of ["placeOrder", "lookupOrder", "getOrderForViewer", "submitPaymentProof"]) {
      const start = orders.indexOf("export const " + name + " = createServerFn");
      assert.ok(start >= 0, name);
      const chunk = orders.slice(start, orders.indexOf(".handler(", start));
      assert.match(chunk, /parsePublicInput\(/, name);
    }
  });

  test("public order text inputs use bounded, sanitized customer text", () => {
    const orders = read("./orders.functions.ts");
    assert.match(orders, /lines: z\.array\(lineSchema\)\.min\(1\)\.max\(20\)/);
    assert.match(orders, /quantity: z\.number\(\)\.int\(\)\.min\(1\)\.max\(10\)/);
    assert.match(orders, /fields: z\.record\(z\.string\(\)\.max\(80\), customerText\(200\)\)/);
    assert.match(orders, /transactionRef: customerText\(64\)/);
    // Only the price-snapshot names keep plain trim, so they compare verbatim with catalogue names.
    assert.equal((orders.match(/z\.string\(\)\.trim\(\)/g) ?? []).length, 2);
    assert.match(orders, /expectedProductName: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(120\)\.optional\(\)/);
    assert.match(orders, /expectedVariantName: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(120\)\.optional\(\)/);
    const catalog = read("./catalog.functions.ts");
    assert.match(catalog, /isValidCatalogSlug\(slug\)/);
  });
});

describe("mobile checkout action while a text field has focus", () => {
  const css = read("../styles.css");
  const checkout = read("../routes/checkout.tsx");
  const product = read("../routes/products.$slug.tsx");

  test("the sticky checkout bar still steps aside on phones while a text field has focus", () => {
    assert.match(css, /body:has\(#main-content :is\(input:not\(\[type="radio"\]\):not\(\[type="checkbox"\]\), textarea, select\):focus\) \.fixed\.inset-x-0\.bottom-0\.z-40:not\(\[data-buy-bar\]\) \{\s*visibility: hidden;/);
  });

  test("an in-flow 44px action appears on phones exactly while the sticky bar is hidden", () => {
    assert.match(css, /\.checkout-inline-action \{\s*display: none;\s*\}/);
    assert.match(css, /@media \(max-width: 767px\) \{\s*body:has\(#main-content :is\(input:not\(\[type="radio"\]\):not\(\[type="checkbox"\]\), textarea, select\):focus\) \.checkout-inline-action,\s*\.checkout-inline-action:focus-within \{\s*display: block;/);
    assert.match(checkout, /className="checkout-inline-action" data-checkout-inline-action/);
    assert.match(checkout, /className="min-h-11 w-full"[\s\S]{0,200}onClick=\{primaryAction\.onClick\}/);
    assert.match(checkout, /onPointerDown=\{\(event\) => event\.preventDefault\(\)\}/);
    assert.match(checkout, /\{primaryAction\.label\}/);
  });

  test("the product buy bar stays visible while a detail field has focus", () => {
    assert.match(product, /data-buy-bar/);
    assert.match(css, /:not\(\[data-buy-bar\]\)/);
  });
});
