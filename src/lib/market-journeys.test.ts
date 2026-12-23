import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { checkoutErrorMessage } from "./checkout-error";
import {
  defaultJourneyForCurrency,
  formatGiftRecipientFallbackNote,
  getMarketJourneyMeta,
  GIFT_RECIPIENT_SAFETY_NOTE,
  inferOrderMarketJourney,
  isJourneyCurrencyCompatible,
  isMarketJourney,
  isMissingJourneyColumnError,
  JOURNEY_CURRENCY_MISMATCH_MESSAGE,
  MARKET_JOURNEY_LIST,
  MARKET_JOURNEYS,
  validateGiftRecipient,
} from "./market-journeys";

describe("market journeys domain module", () => {
  test("defines all three distinct market journeys with accurate countries, currencies, and compliant copy", () => {
    assert.deepEqual(MARKET_JOURNEYS, ["nepal_domestic", "australia_domestic", "au_to_np_gift"]);
    assert.equal(MARKET_JOURNEY_LIST.length, 3);

    const np = getMarketJourneyMeta("nepal_domestic");
    assert.equal(np.buyerCountry, "NP");
    assert.equal(np.recipientCountry, "NP");
    assert.equal(np.currency, "NPR");

    const au = getMarketJourneyMeta("australia_domestic");
    assert.equal(au.buyerCountry, "AU");
    assert.equal(au.recipientCountry, "AU");
    assert.equal(au.currency, "AUD");

    const gift = getMarketJourneyMeta("au_to_np_gift");
    assert.equal(gift.buyerCountry, "AU");
    assert.equal(gift.recipientCountry, "NP");
    assert.equal(gift.currency, "AUD");
    assert.match(gift.description, /digital gift/i);
    assert.match(gift.description, /not a cash transfer or remittance/i);

    const allCopy = [
      ...MARKET_JOURNEY_LIST.flatMap((j) => [j.label, j.shortLabel, j.shortBadge, j.paymentSummary, j.description]),
      GIFT_RECIPIENT_SAFETY_NOTE,
      JOURNEY_CURRENCY_MISMATCH_MESSAGE,
    ].join(" ");
    assert.equal(/\b(instant|official|best)\b/i.test(allCopy), false, "must not contain unverified claims");
    assert.equal(allCopy.includes("\u2014"), false, "must not contain em dashes");
  });

  test("defaultJourneyForCurrency and currency compatibility enforce NPR/AUD alignment", () => {
    assert.equal(defaultJourneyForCurrency("NPR"), "nepal_domestic");
    assert.equal(defaultJourneyForCurrency("AUD"), "australia_domestic");

    assert.equal(isJourneyCurrencyCompatible("nepal_domestic", "NPR"), true);
    assert.equal(isJourneyCurrencyCompatible("nepal_domestic", "AUD"), false);
    assert.equal(isJourneyCurrencyCompatible("australia_domestic", "AUD"), true);
    assert.equal(isJourneyCurrencyCompatible("australia_domestic", "NPR"), false);
    assert.equal(isJourneyCurrencyCompatible("au_to_np_gift", "AUD"), true);
    assert.equal(isJourneyCurrencyCompatible("au_to_np_gift", "NPR"), false);

    assert.equal(isMarketJourney("nepal_domestic"), true);
    assert.equal(isMarketJourney("au_to_np_gift"), true);
    assert.equal(isMarketJourney("remittance"), false);
    assert.equal(isMarketJourney(null), false);
  });

  test("inferOrderMarketJourney handles explicit values, legacy NULL rows, and defaulted legacy AUD rows", () => {
    assert.equal(inferOrderMarketJourney({ market_journey: "au_to_np_gift", currency: "AUD" }), "au_to_np_gift");
    assert.equal(inferOrderMarketJourney({ market_journey: "australia_domestic", currency: "AUD" }), "australia_domestic");
    assert.equal(inferOrderMarketJourney({ market_journey: "nepal_domestic", currency: "NPR" }), "nepal_domestic");

    // Legacy orders before migration (NULL or undefined market_journey)
    assert.equal(inferOrderMarketJourney({ market_journey: null, currency: "NPR" }), "nepal_domestic");
    assert.equal(inferOrderMarketJourney({ currency: "AUD" }), "australia_domestic");
    assert.equal(inferOrderMarketJourney({}), "nepal_domestic");

    // Legacy AUD row that received column default 'nepal_domestic' falls back to AUD domestic
    assert.equal(inferOrderMarketJourney({ market_journey: "nepal_domestic", currency: "AUD" }), "australia_domestic");
    // Unrecognized value falls back safely to currency
    assert.equal(inferOrderMarketJourney({ market_journey: "unknown", currency: "AUD" }), "australia_domestic");
  });

  test("validateGiftRecipient returns empty fields for domestic journeys", () => {
    const np = validateGiftRecipient("nepal_domestic", {
      recipientName: "Ignored",
      recipientContact: "9800000000",
      giftNote: "Ignored",
    });
    assert.equal(np.ok, true);
    if (np.ok) {
      assert.deepEqual(np.normalized, { recipientName: null, recipientContact: null, giftNote: null });
    }

    const au = validateGiftRecipient("australia_domestic", {});
    assert.equal(au.ok, true);
    if (au.ok) {
      assert.deepEqual(au.normalized, { recipientName: null, recipientContact: null, giftNote: null });
    }
  });

  test("validateGiftRecipient accepts valid Nepal phone/WhatsApp or email for au_to_np_gift", () => {
    const phoneGift = validateGiftRecipient("au_to_np_gift", {
      recipientName: "  Sita Sharma  ",
      recipientContact: "  +977 9841234567  ",
      giftNote: "  Happy Dashain!  ",
    });
    assert.equal(phoneGift.ok, true);
    if (phoneGift.ok) {
      assert.deepEqual(phoneGift.normalized, {
        recipientName: "Sita Sharma",
        recipientContact: "+977 9841234567",
        giftNote: "Happy Dashain!",
      });
    }

    const emailGift = validateGiftRecipient("au_to_np_gift", {
      recipientName: "Ram Thapa",
      recipientContact: "ram.thapa@example.com",
      giftNote: "   ",
    });
    assert.equal(emailGift.ok, true);
    if (emailGift.ok) {
      assert.deepEqual(emailGift.normalized, {
        recipientName: "Ram Thapa",
        recipientContact: "ram.thapa@example.com",
        giftNote: null,
      });
    }
  });

  test("validateGiftRecipient rejects invalid lengths, malformed contacts, and credential/OTP text", () => {
    const shortName = validateGiftRecipient("au_to_np_gift", {
      recipientName: "A",
      recipientContact: "9841234567",
    });
    assert.equal(shortName.ok, false);
    if (!shortName.ok) assert.equal(shortName.field, "recipientName");

    const badContact = validateGiftRecipient("au_to_np_gift", {
      recipientName: "Sita Sharma",
      recipientContact: "not-a-phone-or-email",
    });
    assert.equal(badContact.ok, false);
    if (!badContact.ok) assert.equal(badContact.field, "recipientContact");

    const longNote = validateGiftRecipient("au_to_np_gift", {
      recipientName: "Sita Sharma",
      recipientContact: "9841234567",
      giftNote: "x".repeat(241),
    });
    assert.equal(longNote.ok, false);
    if (!longNote.ok) assert.equal(longNote.field, "giftNote");

    const otpNote = validateGiftRecipient("au_to_np_gift", {
      recipientName: "Sita Sharma",
      recipientContact: "9841234567",
      giftNote: "Please ask recipient for their OTP code",
    });
    assert.equal(otpNote.ok, false);
    if (!otpNote.ok) assert.equal(otpNote.field, "giftNote");

    const pwName = validateGiftRecipient("au_to_np_gift", {
      recipientName: "Send password please",
      recipientContact: "9841234567",
    });
    assert.equal(pwName.ok, false);
    if (!pwName.ok) assert.equal(pwName.field, "recipientName");
  });

  test("formatGiftRecipientFallbackNote preserves existing note and appends sanitized gift summary", () => {
    const out = formatGiftRecipientFallbackNote("Deliver after 5pm", {
      recipientName: "Sita Sharma",
      recipientContact: "+977 9841234567",
      giftNote: "Happy Birthday",
    });
    assert.match(out, /Deliver after 5pm/);
    assert.match(out, /\[AU to Nepal Gift\]/);
    assert.match(out, /Recipient: Sita Sharma/);
    assert.match(out, /Contact: \+977 9841234567/);
    assert.match(out, /Gift note: Happy Birthday/);
  });

  test("isMissingJourneyColumnError detects 42703 and PGRST204 and ignores unrelated errors", () => {
    assert.equal(isMissingJourneyColumnError({ code: "42703", message: 'column "market_journey" of relation "orders" does not exist' }), true);
    assert.equal(isMissingJourneyColumnError({ code: "PGRST204", message: "Could not find the 'recipient_name' column of 'orders' in the schema cache" }), true);
    assert.equal(isMissingJourneyColumnError({ message: "column orders.gift_note does not exist" }), true);
    assert.equal(isMissingJourneyColumnError({ code: "23505", message: "duplicate key value violates unique constraint" }), false);
    assert.equal(isMissingJourneyColumnError({ code: "42501", message: "permission denied for table orders" }), false);
    assert.equal(isMissingJourneyColumnError(null), false);
  });

  test("checkoutErrorMessage surfaces journey and gift validation errors cleanly", () => {
    assert.equal(checkoutErrorMessage(JOURNEY_CURRENCY_MISMATCH_MESSAGE), JOURNEY_CURRENCY_MISMATCH_MESSAGE);
    const giftErr = "Nepal gift recipient: Enter the recipient's name (2 to 80 characters).";
    assert.equal(checkoutErrorMessage(giftErr), giftErr);
  });

  test("migration SQL is additive, idempotent, and does not rewrite existing rows", () => {
    const sql = readFileSync(
      new URL("../../supabase/migrations/20261224093000_add_order_market_journey.sql", import.meta.url),
      "utf8",
    );
    assert.match(sql, /add column if not exists market_journey text not null default 'nepal_domestic'/i);
    assert.match(sql, /add column if not exists recipient_name text null/i);
    assert.match(sql, /add column if not exists recipient_contact text null/i);
    assert.match(sql, /add column if not exists gift_note text null/i);
    assert.match(sql, /check \(market_journey in \('nepal_domestic', 'australia_domestic', 'au_to_np_gift'\)\)/i);
    assert.match(sql, /create index if not exists idx_orders_market_journey/i);
    assert.equal(/\b(update|delete|truncate|drop)\b/i.test(sql), false, "migration must be additive only");
  });
});
