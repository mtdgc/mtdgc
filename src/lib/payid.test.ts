import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { audAmountForCopy, canCheckoutInCurrency, isPayIdEnabled, normaliseAustralianPhone, normalisePayId, payIdConfig } from "./payments";
import { audPaymentNote, AUD_PAYMENT_NOTE_COMING_SOON, AUD_PAYMENT_NOTE_LIVE, payIdStatusLine } from "./customer-copy";

const ok = (raw: string) => {
  const r = normalisePayId(raw);
  assert.equal(r.ok, true, `${raw}: ${r.ok ? "" : r.reason}`);
  return r.ok ? [r.value, r.kind] : [];
};

describe("PayID validation and normalisation", () => {
  test("emails are trimmed and lower-cased", () => {
    assert.deepEqual(ok("  Pay@Example.COM "), ["pay@example.com", "email"]);
    assert.equal(normalisePayId("not@email").ok, false);
    assert.equal(normalisePayId("a b@example.com").ok, false);
  });
  test("Australian phones normalise to +61", () => {
    for (const raw of ["0412 345 678", "0412-345-678", "+61 412 345 678", "61412345678", "0061 412 345 678", "(04) 1234 5678"]) {
      assert.deepEqual(ok(raw), ["+61412345678", "phone"], raw);
    }
    assert.equal(normaliseAustralianPhone("02 9876 5432"), "+61298765432");
    assert.equal(normalisePayId("12345").ok, false);
    assert.equal(normalisePayId("+1 415 555 0100").ok, false);
  });
  test("ABN and ACN are checked with their checksums", () => {
    assert.deepEqual(ok("51 824 753 556"), ["51824753556", "abn"]);
    assert.equal(normalisePayId("51 824 753 557").ok, false);
    assert.deepEqual(ok("004 085 616"), ["004085616", "acn"]);
    assert.equal(normalisePayId("004 085 617").ok, false);
  });
  test("Organisation IDs are trimmed and inner whitespace collapsed", () => {
    assert.deepEqual(ok("  MTDGC   Payments "), ["MTDGC Payments", "organisation"]);
    assert.equal(normalisePayId("bad<id>").ok, false);
  });
  test("empty values are rejected", () => {
    assert.equal(normalisePayId("").ok, false);
    assert.equal(normalisePayId("   ").ok, false);
    assert.equal(normalisePayId(undefined).ok, false);
  });
  test("config stays off unless the flag, a valid PayID and a name are all set", () => {
    const base = { VITE_PAYID_ID: " pay@example.com ", VITE_PAYID_NAME: " Example  Pty Ltd " };
    assert.equal(payIdConfig(base).enabled, false);
    assert.equal(payIdConfig({ ...base, VITE_PAYID_ENABLED: "TRUE" }).enabled, false);
    const on = payIdConfig({ ...base, VITE_PAYID_ENABLED: "true" });
    assert.deepEqual(on, { enabled: true, payId: "pay@example.com", accountName: "Example Pty Ltd" });
    assert.equal(isPayIdEnabled(on), true);
    const bad = payIdConfig({ VITE_PAYID_ENABLED: "true", VITE_PAYID_ID: "not a payid <x>", VITE_PAYID_NAME: "X" });
    assert.equal(bad.enabled, false);
    assert.equal(canCheckoutInCurrency("AUD", bad), false);
    assert.equal(canCheckoutInCurrency("NPR", bad), true);
    const phone = payIdConfig({ VITE_PAYID_ENABLED: "true", VITE_PAYID_ID: "0412 345 678", VITE_PAYID_NAME: "X" });
    assert.equal(phone.payId, "+61412345678");
  });
  test("copy amount is a plain two-decimal AUD value", () => {
    assert.equal(audAmountForCopy(2550), "25.50");
    assert.equal(audAmountForCopy(100000), "1000.00");
  });
});

describe("PayID copy follows the PayID setting", () => {
  test("disabled state says coming soon", () => {
    assert.equal(audPaymentNote(false), AUD_PAYMENT_NOTE_COMING_SOON);
    assert.match(audPaymentNote(false), /coming soon/);
    assert.match(payIdStatusLine(false), /coming soon/);
  });
  test("enabled state drops coming soon and describes PayID", () => {
    assert.equal(audPaymentNote(true), AUD_PAYMENT_NOTE_LIVE);
    assert.doesNotMatch(audPaymentNote(true), /coming soon|not open/i);
    assert.match(audPaymentNote(true), /PayID/);
    assert.doesNotMatch(payIdStatusLine(true), /coming soon/i);
    assert.match(payIdStatusLine(true), /PayID/);
  });
});
