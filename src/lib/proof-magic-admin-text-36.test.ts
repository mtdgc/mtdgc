import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  checkPaymentProofMagicBytes,
  checkQrImageMagicBytes,
  detectImageMagicType,
  PAYMENT_PROOF_MAGIC_INVALID_MESSAGE,
} from "./payment-proof-policy";
import { hasValidImageMagicBytes } from "./server-input-validation";
import { customerText, nullableCustomerText, sanitizeCustomerText } from "./customer-text";
import { validateProfileInput } from "./server-input-validation";
import { buildSupportTicketData, validateSupportForm } from "./support-form";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1);
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38);
const GIF = text("GIF89a............");
const PDF = text("%PDF-1.7\n%.....");
const SVG = text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = text("<!DOCTYPE html><html><body>not an image</body></html>");
const PLAIN = text("just some plain text pretending to be a screenshot");

describe("image magic-byte detection", () => {
  test("detects valid PNG, JPEG and WebP signatures", () => {
    assert.equal(detectImageMagicType(PNG), "png");
    assert.equal(detectImageMagicType(JPEG), "jpeg");
    assert.equal(detectImageMagicType(WEBP), "webp");
  });

  test("rejects GIF, PDF, SVG, HTML, plain text, empty and truncated buffers", () => {
    for (const sample of [GIF, PDF, SVG, HTML, PLAIN, new Uint8Array(), bytes(0x89), PNG.slice(0, 7), JPEG.slice(0, 2), WEBP.slice(0, 11)]) {
      assert.equal(detectImageMagicType(sample), null);
    }
    assert.equal(detectImageMagicType(null), null);
    assert.equal(detectImageMagicType(undefined), null);
  });

  test("rejects RIFF containers that are not WebP (for example WAV)", () => {
    const wav = bytes(0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45);
    assert.equal(detectImageMagicType(wav), null);
  });

  test("PNG signature must include the full 8-byte header", () => {
    const broken = PNG.slice();
    broken[6] = 0x1b;
    assert.equal(detectImageMagicType(broken), null);
  });
});

describe("payment proof magic-byte check", () => {
  test("accepts real images whose declared type matches the signature", () => {
    assert.deepEqual(checkPaymentProofMagicBytes(PNG, "image/png"), { ok: true, type: "png", mime: "image/png" });
    assert.deepEqual(checkPaymentProofMagicBytes(JPEG, "image/jpeg"), { ok: true, type: "jpeg", mime: "image/jpeg" });
    assert.deepEqual(checkPaymentProofMagicBytes(WEBP, "image/webp"), { ok: true, type: "webp", mime: "image/webp" });
  });

  test("accepts real images when the browser omits the declared type and returns the verified type", () => {
    assert.deepEqual(checkPaymentProofMagicBytes(JPEG, ""), { ok: true, type: "jpeg", mime: "image/jpeg" });
    assert.deepEqual(checkPaymentProofMagicBytes(PNG, null), { ok: true, type: "png", mime: "image/png" });
    assert.deepEqual(checkPaymentProofMagicBytes(WEBP, undefined), { ok: true, type: "webp", mime: "image/webp" });
  });

  test("rejects HTML, SVG, text, GIF and PDF renamed to .png or .jpg", () => {
    for (const sample of [HTML, SVG, PLAIN, GIF, PDF, new Uint8Array(), PNG.slice(0, 4)]) {
      for (const mime of ["image/png", "image/jpeg", "image/webp", ""]) {
        assert.deepEqual(checkPaymentProofMagicBytes(sample, mime), { ok: false, error: PAYMENT_PROOF_MAGIC_INVALID_MESSAGE });
      }
    }
  });

  test("rejects a mismatched declared MIME versus real bytes", () => {
    assert.equal(checkPaymentProofMagicBytes(JPEG, "image/png").ok, false);
    assert.equal(checkPaymentProofMagicBytes(PNG, "image/webp").ok, false);
    assert.equal(checkPaymentProofMagicBytes(WEBP, "image/jpeg").ok, false);
    assert.equal(checkPaymentProofMagicBytes(PNG, "image/svg+xml").ok, false);
  });

  test("the rejection message is customer friendly", () => {
    assert.equal(PAYMENT_PROOF_MAGIC_INVALID_MESSAGE, "Please upload a valid PNG, JPG, or WebP screenshot.");
  });

  test("submitPaymentProof checks magic bytes before decoding and decodes with the verified type", () => {
    const orders = readFileSync("src/lib/orders.functions.ts", "utf8");
    const start = orders.indexOf("async function savePaymentProof");
    const body = orders.slice(start);
    const magic = body.indexOf("checkPaymentProofMagicBytes(buffer, file.type)");
    const decode = body.indexOf("normalizePaymentProofImage(buffer, magic.mime)");
    const upload = body.indexOf('.from("payment-proofs").upload(');
    assert.ok(magic > 0 && decode > magic && upload > decode);
    assert.match(body, /if \(!magic\.ok\) return \{ ok: false as const, error: magic\.error \};/);
  });
});

describe("admin payment QR magic-byte check", () => {
  test("returns the verified MIME type and extension for real images", () => {
    assert.deepEqual(checkQrImageMagicBytes(PNG, "image/png"), { ok: true, type: "png", mime: "image/png", extension: "png" });
    assert.deepEqual(checkQrImageMagicBytes(JPEG, "image/jpeg"), { ok: true, type: "jpeg", mime: "image/jpeg", extension: "jpg" });
    assert.deepEqual(checkQrImageMagicBytes(WEBP, "image/webp"), { ok: true, type: "webp", mime: "image/webp", extension: "webp" });
  });

  test("rejects spoofed, mismatched, empty-typed and truncated QR uploads", () => {
    for (const sample of [HTML, SVG, PLAIN, GIF, PDF, new Uint8Array(), WEBP.slice(0, 10)]) {
      assert.deepEqual(checkQrImageMagicBytes(sample, "image/png"), { ok: false });
    }
    assert.deepEqual(checkQrImageMagicBytes(JPEG, "image/png"), { ok: false });
    assert.deepEqual(checkQrImageMagicBytes(PNG, ""), { ok: false });
    assert.deepEqual(checkQrImageMagicBytes(PNG, "image/svg+xml"), { ok: false });
  });

  test("legacy hasValidImageMagicBytes keeps the same behaviour through the shared detector", () => {
    assert.equal(hasValidImageMagicBytes(PNG, "image/png"), true);
    assert.equal(hasValidImageMagicBytes(JPEG, "image/jpeg"), true);
    assert.equal(hasValidImageMagicBytes(WEBP, "image/webp"), true);
    assert.equal(hasValidImageMagicBytes(SVG, "image/png"), false);
    assert.equal(hasValidImageMagicBytes(PNG, "image/jpeg"), false);
  });

  test("uploadPaymentQr stores the verified content type and extension", () => {
    const admin = readFileSync("src/lib/admin.functions.ts", "utf8");
    const start = admin.indexOf("export const uploadPaymentQr");
    const block = admin.slice(start, admin.indexOf("\nexport const ", start + 1));
    assert.match(block, /const verified = checkQrImageMagicBytes\(bytes, data\.file\.type\);/);
    assert.match(block, /const ext = verified\.extension;/);
    assert.match(block, /upload\(path, bytes, \{ contentType: verified\.mime \}\)/);
    assert.ok(block.indexOf("await assertAdmin(context as Ctx)") < block.indexOf("checkQrImageMagicBytes"));
  });
});

const RLO = "\u202e";
const LRI = "\u2066";
const ZWSP = "\u200b";
const BOM = "\ufeff";
const SHY = "\u00ad";
const ZWNJ = "\u200c";
const ZWJ = "\u200d";
const NEPALI = "\u0938\u0941\u092c\u093f\u0927\u093e";
const NEPALI_JOINED = "\u0915" + ZWNJ + "\u0937" + ZWJ + "\u092f";

describe("admin text sanitization", () => {
  test("admin note, supplier, dispute, payment settings and audit fields use customer text cleaning", () => {
    const admin = readFileSync("src/lib/admin.functions.ts", "utf8");
    for (const pattern of [
      /status: orderStatus, note: customerText\(500, \{ multiline: true \}\)\.optional\(\) \}\)\.parse\(d\)\)/,
      /status: orderStatus, note: customerText\(500, \{ multiline: true \}\)\.pipe\(z\.string\(\)\.min\(1\)\) \}\)\.parse\(d\)\)/,
      /note: customerText\(500, \{ multiline: true \}\)\.optional\(\),\n {2}askNewProof/,
      /bank_name: optText\(80\), account_name: optText\(80\), account_number: optText\(40\), instructions: optText\(500, \{ multiline: true \}\)/,
      /action: customerText\(80\)\.optional\(\)/,
      /query: customerText\(120\)\.optional\(\)/,
      /name: customerText\(120\)\.pipe\(z\.string\(\)\.min\(2\)\)/,
      /contactChannel: nullableCustomerText\(200\)/,
      /leadTimeNote: nullableCustomerText\(200, \{ multiline: true \}\)/,
      /notes: nullableCustomerText\(1000, \{ multiline: true \}\)/,
      /supplierSku: nullableCustomerText\(80\)/,
      /notes: nullableCustomerText\(500, \{ multiline: true \}\)/,
      /reason: customerText\(1000, \{ multiline: true \}\)\.pipe\(z\.string\(\)\.min\(5\)\)/,
    ]) {
      assert.match(admin, pattern);
    }
    assert.equal((admin.match(/refund_reference: nullableCustomerText\(120\)/g) ?? []).length, 2);
    assert.equal((admin.match(/resolution_note: nullableCustomerText\(1000, \{ multiline: true \}\)/g) ?? []).length, 2);
  });

  test("catalog CSV import rows and product schemas are not altered", () => {
    const admin = readFileSync("src/lib/admin.functions.ts", "utf8");
    assert.match(admin, /values: z\.record\(z\.string\(\)\.max\(80\), z\.string\(\)\.max\(5000\)\)/);
    assert.match(admin, /sku: z\.string\(\)\.trim\(\)\.min\(2\)\.max\(80\)/);
  });

  test("nullable admin text strips bidi overrides and controls, keeps null and missing", () => {
    const schema = nullableCustomerText(1000, { multiline: true });
    assert.equal(schema.parse(null), null);
    assert.equal(schema.parse(undefined), undefined);
    assert.equal(schema.parse("  Paid " + RLO + "later\u0000 " + ZWSP + BOM), "Paid later");
    assert.equal(schema.parse("line one\r\nline two"), "line one\nline two");
  });

  test("admin notes keep Nepali Unicode with ZWNJ/ZWJ and intentional newlines", () => {
    const note = NEPALI + " " + NEPALI_JOINED + "\nsecond line";
    assert.equal(customerText(500, { multiline: true }).parse(LRI + note + RLO), note);
  });

  test("single-line admin fields turn line breaks into spaces", () => {
    assert.equal(customerText(120).parse("Acme\nSupplies\tLtd"), "Acme Supplies Ltd");
  });

  test("oversized admin text is rejected", () => {
    assert.equal(customerText(500, { multiline: true }).safeParse("a".repeat(501)).success, false);
    assert.equal(customerText(500).safeParse("a".repeat(5000)).success, false);
    assert.equal(nullableCustomerText(80).safeParse("x".repeat(81)).success, false);
    assert.equal(customerText(500).safeParse("a".repeat(500)).success, true);
  });

  test("a note made only of invisible characters cleans to empty", () => {
    assert.equal(customerText(500).parse(RLO + ZWSP + BOM + "\u0001"), "");
  });
});

describe("account profile sanitization", () => {
  test("strips bidi overrides, zero-width spaces, BOM, soft hyphens and controls", () => {
    const result = validateProfileInput({
      displayName: " " + RLO + "Basant" + ZWSP + BOM + SHY + "\u0007 ",
      phone: "+977" + LRI + " 980" + ZWSP + "0000000",
      deliveryEmail: BOM + "basant@example.com" + RLO,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.display_name, "Basant");
    assert.equal(result.data.phone, "+977 9800000000");
    assert.equal(result.data.delivery_email, "basant@example.com");
  });

  test("preserves Nepali names with ZWNJ and ZWJ", () => {
    const name = NEPALI + " " + NEPALI_JOINED;
    const result = validateProfileInput({ displayName: name, phone: "", deliveryEmail: "" });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.data.display_name, name.normalize("NFC"));
  });

  test("still rejects oversized profile fields with the existing messages", () => {
    const long = validateProfileInput({ displayName: "a".repeat(81), phone: "", deliveryEmail: "" });
    assert.deepEqual(long, { ok: false, error: "Display name must be 80 characters or fewer." });
    const phone = validateProfileInput({ displayName: "", phone: "9".repeat(31), deliveryEmail: "" });
    assert.deepEqual(phone, { ok: false, error: "Mobile number must be 30 characters or fewer." });
    const email = validateProfileInput({ displayName: "", phone: "", deliveryEmail: "not-an-email" });
    assert.deepEqual(email, { ok: false, error: "Enter a valid contact email address." });
  });

  test("invisible padding does not count toward the length limit", () => {
    const result = validateProfileInput({ displayName: ZWSP.repeat(10) + "a".repeat(80), phone: "", deliveryEmail: "" });
    assert.equal(result.ok, true);
  });
});

describe("support form sanitization", () => {
  const issueType = "Delayed delivery";

  test("saved ticket data is cleaned and keeps description line breaks and Nepali text", () => {
    const data = buildSupportTicketData({
      issueType,
      orderNumber: " #mtd" + RLO + "1234" + ZWSP + " ",
      description: "Line one\r\n" + NEPALI_JOINED + RLO + "\u0000\nline three  ",
    });
    assert.equal(data.order_number, "#MTD1234");
    assert.equal(data.description, "Line one\n" + NEPALI_JOINED + "\nline three");
    assert.equal(buildSupportTicketData({ issueType, orderNumber: ZWSP + "  ", description: "hello there" }).order_number, null);
  });

  test("a description of only invisible characters fails the minimum length", () => {
    const errors = validateSupportForm({ issueType, orderNumber: "", description: RLO + ZWSP + BOM + "\u0001\u0002 " });
    assert.equal(errors.description, "Please describe the problem in at least a few words.");
  });

  test("length caps still apply to cleaned support text", () => {
    const errors = validateSupportForm({ issueType, orderNumber: "A".repeat(41), description: "x".repeat(2001) });
    assert.equal(errors.orderNumber, "Order number must be 40 characters or fewer.");
    assert.equal(errors.description, "Keep your message under 2000 characters.");
    assert.deepEqual(validateSupportForm({ issueType, orderNumber: "A".repeat(40) + ZWSP, description: "fine message" }), {});
  });

  test("the support route saves the cleaned ticket data", () => {
    const route = readFileSync("src/routes/support.tsx", "utf8");
    assert.match(route, /buildSupportTicketData\(\{ issueType, orderNumber, description \}\)/);
  });

  test("sanitizeCustomerText keeps ZWNJ and ZWJ", () => {
    assert.equal(sanitizeCustomerText(NEPALI_JOINED), NEPALI_JOINED);
  });
});
