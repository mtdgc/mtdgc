import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  formatSafeImportError,
  hasValidImageMagicBytes,
  isSafeHttpUrl,
  isValidCatalogSlug,
  MAX_CATALOG_SLUG_LENGTH,
  MAX_PROFILE_DISPLAY_NAME_LENGTH,
  MAX_PROFILE_EMAIL_LENGTH,
  MAX_PROFILE_PHONE_LENGTH,
  MAX_QR_IMAGE_BYTES,
  MAX_SUPPORT_DESCRIPTION_LENGTH,
  MAX_SUPPORT_ORDER_NUMBER_LENGTH,
  validateProfileInput,
  validateQrImageFile,
  validateSupportTicketInput,
} from "./server-input-validation";

const ROOT = new URL("../../", import.meta.url).pathname;

describe("server-input-validation helpers", () => {
  test("isSafeHttpUrl accepts http(s) URLs and rejects unsafe schemes", () => {
    assert.equal(isSafeHttpUrl("https://mtdgc.com/images/card.png"), true);
    assert.equal(isSafeHttpUrl("http://example.com/a.webp"), true);
    assert.equal(isSafeHttpUrl("  https://cdn.example.com/x.jpg  "), true);

    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "vbscript:msgbox(1)",
      "ftp://example.com/file.png",
      "not-a-url",
    ]) {
      assert.equal(isSafeHttpUrl(bad), false, `expected false for ${bad}`);
    }
  });

  test("isValidCatalogSlug accepts clean slugs and rejects traversal, whitespace, or oversized inputs", () => {
    assert.equal(isValidCatalogSlug("pubg-mobile-uc"), true);
    assert.equal(isValidCatalogSlug("steam-gift-card-usd"), true);
    assert.equal(isValidCatalogSlug("a".repeat(MAX_CATALOG_SLUG_LENGTH)), true);

    for (const bad of [
      "",
      "   ",
      "a".repeat(MAX_CATALOG_SLUG_LENGTH + 1),
      "../etc/passwd",
      "pubg mobile",
      "pubg/uc",
      "-leading-hyphen",
      "trailing-hyphen-",
      "double--hyphen",
      "bad\nchar",
    ]) {
      assert.equal(isValidCatalogSlug(bad), false, `expected false for ${JSON.stringify(bad)}`);
    }
  });

  test("validateQrImageFile and hasValidImageMagicBytes reject empty, oversized, and spoofed files", () => {
    assert.deepEqual(validateQrImageFile({ type: "image/png", size: 1024 }), { ok: true });
    assert.deepEqual(validateQrImageFile({ type: "image/jpeg", size: MAX_QR_IMAGE_BYTES }), { ok: true });
    assert.deepEqual(validateQrImageFile({ type: "image/webp", size: 512 }), { ok: true });

    assert.equal(validateQrImageFile({ type: "image/svg+xml", size: 100 }).ok, false);
    assert.equal(validateQrImageFile({ type: "image/png", size: 0 }).ok, false);
    assert.equal(validateQrImageFile({ type: "image/png", size: MAX_QR_IMAGE_BYTES + 1 }).ok, false);

    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const validWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    const spoofedSvg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");

    assert.equal(hasValidImageMagicBytes(validPng, "image/png"), true);
    assert.equal(hasValidImageMagicBytes(validJpg, "image/jpeg"), true);
    assert.equal(hasValidImageMagicBytes(validWebp, "image/webp"), true);

    assert.equal(hasValidImageMagicBytes(spoofedSvg, "image/png"), false);
    assert.equal(hasValidImageMagicBytes(spoofedSvg, "image/jpeg"), false);
    assert.equal(hasValidImageMagicBytes(spoofedSvg, "image/webp"), false);
    assert.equal(hasValidImageMagicBytes(validPng, "image/jpeg"), false);
  });

  test("formatSafeImportError preserves intentional messages and masks internal or raw errors", () => {
    assert.equal(
      formatSafeImportError(new Error("That web address is already used"), "Could not save the product"),
      "That web address is already used",
    );
    assert.equal(
      formatSafeImportError(new Error("Option code PUBG-60 is already used"), "Could not save the option"),
      "Option code PUBG-60 is already used",
    );
    assert.equal(
      formatSafeImportError(new Error("Image URL must start with https:// or http://"), "Could not save the product"),
      "Image URL must start with https:// or http://",
    );
    assert.equal(
      formatSafeImportError(
        new Error('duplicate key value violates unique constraint "products_slug_key"'),
        "Could not save the product",
      ),
      "Could not save the product",
    );
    const zodLike = Object.assign(new Error("raw json"), {
      issues: [{ path: ["image_url"], message: "Invalid url" }],
    });
    assert.equal(
      formatSafeImportError(zodLike, "Could not save the product"),
      "Invalid image_url: Invalid url",
    );
  });

  test("validateSupportTicketInput trims, bounds, and validates support requests", () => {
    const ok = validateSupportTicketInput({
      issueType: "Wrong player ID or UID",
      orderNumber: "  mt123456  ",
      description: "  I paid 15 minutes ago and uploaded the screenshot.  ",
    });
    assert.deepEqual(ok, {
      ok: true,
      data: {
        issue_type: "Wrong player ID or UID",
        order_number: "MT123456",
        description: "I paid 15 minutes ago and uploaded the screenshot.",
      },
    });

    assert.equal(validateSupportTicketInput({ issueType: "Made up", orderNumber: "", description: "Valid text here" }).ok, false);
    assert.equal(validateSupportTicketInput({ issueType: "Other", orderNumber: "", description: "hi" }).ok, false);
    assert.equal(
      validateSupportTicketInput({ issueType: "Other", orderNumber: "", description: "a".repeat(MAX_SUPPORT_DESCRIPTION_LENGTH + 1) }).ok,
      false,
    );
    assert.equal(
      validateSupportTicketInput({ issueType: "Other", orderNumber: "A".repeat(MAX_SUPPORT_ORDER_NUMBER_LENGTH + 1), description: "Valid description" }).ok,
      false,
    );
  });

  test("validateProfileInput trims, bounds, and validates profile fields", () => {
    const ok = validateProfileInput({
      displayName: "  Aarav Shrestha  ",
      phone: "  +977 9800000000 ",
      deliveryEmail: "  aarav@example.com  ",
    });
    assert.deepEqual(ok, {
      ok: true,
      data: {
        display_name: "Aarav Shrestha",
        phone: "+977 9800000000",
        delivery_email: "aarav@example.com",
      },
    });

    assert.equal(validateProfileInput({ displayName: "", phone: "", deliveryEmail: "" }).ok, true);
    assert.equal(validateProfileInput({ displayName: "a".repeat(MAX_PROFILE_DISPLAY_NAME_LENGTH + 1), phone: "", deliveryEmail: "" }).ok, false);
    assert.equal(validateProfileInput({ displayName: "", phone: "1".repeat(MAX_PROFILE_PHONE_LENGTH + 1), deliveryEmail: "" }).ok, false);
    assert.equal(validateProfileInput({ displayName: "", phone: "", deliveryEmail: "a".repeat(MAX_PROFILE_EMAIL_LENGTH) + "@b.com" }).ok, false);
    assert.equal(validateProfileInput({ displayName: "", phone: "", deliveryEmail: "not-an-email" }).ok, false);
  });
});

describe("server-function security and print/404 UX guardrails", () => {
  test("no src/lib/*.functions.ts file leaks raw DB error.message or uses deprecated inputValidator()", () => {
    const libDir = join(ROOT, "src/lib");
    const fnFiles = readdirSync(libDir).filter((name) => name.endsWith(".functions.ts"));
    assert.ok(fnFiles.length >= 3, "expected at least 3 *.functions.ts files");

    for (const file of fnFiles) {
      const src = readFileSync(join(libDir, file), "utf8");
      assert.doesNotMatch(
        src,
        /throw\s+new\s+Error\([^)]*\b(?:error|err|e)\.(?:message|details|hint)\b/,
        file + " must not leak raw database error details via throw new Error(...)",
      );
      assert.doesNotMatch(
        src,
        /\.inputValidator\s*\(/,
        file + " must use .validator() instead of deprecated .inputValidator()",
      );
    }
  });

  test("print-receipt layout hides site chrome and 404/error screens provide clear recovery links", () => {
    const printFiles = [
      "src/components/site-header.tsx",
      "src/components/site-footer.tsx",
      "src/components/bottom-nav.tsx",
      "src/components/whatsapp-fab.tsx",
      "src/components/breadcrumbs.tsx",
      "src/routes/__root.tsx",
    ];
    for (const rel of printFiles) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      assert.match(src, /print:hidden/, "expected print:hidden in " + rel);
    }

    const rootSrc = readFileSync(join(ROOT, "src/routes/__root.tsx"), "utf8");
    const notFoundBlock = rootSrc.slice(rootSrc.indexOf("function NotFoundComponent"), rootSrc.indexOf("function ErrorComponent"));
    assert.ok(notFoundBlock.includes('to="/catalog"'));
    assert.ok(notFoundBlock.includes('to="/track-order"'));
    assert.ok(notFoundBlock.includes('to="/support"'));

    const errorBlock = rootSrc.slice(rootSrc.indexOf("function ErrorComponent"), rootSrc.indexOf("export const Route"));
    assert.ok(errorBlock.includes('href="/catalog"'));
    assert.ok(errorBlock.includes('href="/track-order"'));
    assert.ok(errorBlock.includes('href="/support"'));
  });
});
