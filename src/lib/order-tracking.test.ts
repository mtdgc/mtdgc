import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { ORDER_STATUSES } from "@/lib/order-transitions";
import {
  DISPUTE_CURRENCIES,
  DISPUTE_STATUSES,
  DISPUTE_TYPES,
  buildOrderReceiptText,
  buildOrderTimeline,
  canTransitionDisputeStatus,
  getAllowedDisputeTransitions,
  isMissingDisputesTableError,
  isResolvedDisputeStatus,
  maskContactValue,
  validateDisputeInput,
} from "@/lib/order-tracking";

describe("buildOrderTimeline", () => {
  test("covers all 13 database order_status values cleanly without em dashes or invented delivery times", () => {
    assert.equal(ORDER_STATUSES.length, 13);
    for (const status of ORDER_STATUSES) {
      const steps = buildOrderTimeline({
        status,
        createdAt: "2026-12-24T01:00:00.000Z",
        events: [{ status, at: "2026-12-24T02:00:00.000Z" }],
      });
      assert.ok(steps.length >= 3, "status " + status + " should produce at least 3 timeline steps");
      assert.equal(steps[0]?.label, "Order placed");
      assert.equal(steps[0]?.state, "completed");
      for (const step of steps) {
        assert.equal(step.label.includes("\u2014"), false, "no em dash in label");
        assert.equal(step.description.includes("\u2014"), false, "no em dash in description");
        assert.equal(/\binstant\b/i.test(step.description), false, "no instant claim");
        assert.equal(/\b\d+\s*(?:min|minute|hour|hr)s?\b/i.test(step.description), false, "no invented turnaround time");
      }
    }
  });

  test("maps key lifecycle branches accurately", () => {
    const pending = buildOrderTimeline({ status: "pending_payment", createdAt: "2026-12-24T01:00:00.000Z" });
    assert.equal(pending.find((s) => s.id === "payment")?.state, "current");
    assert.equal(pending.find((s) => s.id === "fulfillment")?.state, "upcoming");

    const submitted = buildOrderTimeline({ status: "payment_submitted" });
    assert.equal(submitted.find((s) => s.id === "payment")?.state, "current");

    const verified = buildOrderTimeline({ status: "verified" });
    assert.equal(verified.find((s) => s.id === "payment")?.state, "completed");
    assert.equal(verified.find((s) => s.id === "fulfillment")?.state, "current");

    const processing = buildOrderTimeline({ status: "processing" });
    assert.equal(processing.find((s) => s.id === "fulfillment")?.state, "current");

    for (const done of ["delivered", "fulfilled", "completed"]) {
      const steps = buildOrderTimeline({ status: done });
      assert.equal(steps.every((s) => s.state === "completed"), true, done + " should mark all steps completed");
    }

    for (const problem of ["rejected", "failed"]) {
      const steps = buildOrderTimeline({ status: problem });
      assert.equal(steps.find((s) => s.id === "payment")?.state, "attention");
    }

    const cancelled = buildOrderTimeline({ status: "cancelled" });
    assert.equal(cancelled[cancelled.length - 1]?.label, "Cancelled");
    assert.equal(cancelled[cancelled.length - 1]?.state, "attention");

    const refunded = buildOrderTimeline({ status: "refunded" });
    assert.equal(refunded[refunded.length - 1]?.label, "Refunded");
    assert.equal(refunded[refunded.length - 1]?.state, "completed");
  });
});

describe("buildOrderReceiptText & contact masking", () => {
  test("masks email and phone contact values safely", () => {
    assert.equal(maskContactValue("basant@example.com"), "ba***@example.com");
    assert.equal(maskContactValue("+61 412 345 678"), "+****5678");
    assert.equal(maskContactValue("9841234567"), "****4567");
    assert.equal(maskContactValue("https://secret.example.com/proof.png"), null);
    assert.equal(maskContactValue(""), null);
  });

  test("formats receipt with gift recipient for au_to_np_gift and strips URLs and em dashes", () => {
    const text = buildOrderReceiptText({
      orderNumber: "mtd-2026-0042",
      createdAt: "2026-12-24T03:15:00.000Z",
      status: "verified",
      currency: "AUD",
      totalMinor: 2500,
      marketJourney: "au_to_np_gift",
      recipientName: "Aarav Sharma",
      customerContact: "sender@example.com",
      items: [
        {
          name: "PUBG Mobile UC",
          variantName: "660 UC \u2014 Nepal",
          quantity: 1,
          totalMinor: 2500,
        },
      ],
    });

    assert.match(text, /Order number: MTD-2026-0042/);
    assert.match(text, /Placed: 2026-12-24 03:15 UTC/);
    assert.match(text, /Payment method: PayID \/ Australian bank transfer/);
    assert.match(text, /Gift recipient: Aarav Sharma/);
    assert.match(text, /Contact: se\*\*\*@example\.com/);
    assert.match(text, /Total: A\$25\.00 \(AUD\)/);
    assert.equal(text.includes("sender@example.com"), false);
    assert.equal(text.includes("\u2014"), false, "receipt must not contain em dashes");
  });

  test("omits gift recipient on non-gift orders and redacts any embedded URL", () => {
    const text = buildOrderReceiptText({
      orderNumber: "MTD-2026-0099",
      createdAt: "2026-12-24T04:00:00.000Z",
      status: "pending_payment",
      currency: "NPR",
      totalMinor: 150000,
      marketJourney: "nepal_domestic",
      recipientName: "Should Not Appear",
      paymentMethod: "QR https://private-bucket.supabase.co/proof.png",
      items: [{ name: "Steam Wallet", variantName: "$10", quantity: 1, totalMinor: 150000 }],
    });

    assert.equal(text.includes("Should Not Appear"), false);
    assert.equal(text.includes("supabase.co"), false);
    assert.match(text, /\[redacted-url\]/);
  });
});

describe("validateDisputeInput", () => {
  test("accepts valid dispute input", () => {
    const res = validateDisputeInput({
      disputeType: "refund_request",
      reason: "Customer requested refund before fulfillment started.",
      status: "open",
      refundAmount: 1500.5,
      refundCurrency: "NPR",
      refundReference: "FONEPAY-REF-991",
      resolutionNote: "Queued for bank reversal.",
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.disputeType, "refund_request");
      assert.equal(res.value.refundAmount, 1500.5);
      assert.equal(res.value.refundCurrency, "NPR");
    }
  });

  test("rejects short reason, invalid type, negative refund, and invalid currency", () => {
    assert.equal(validateDisputeInput({ disputeType: "refund_request", reason: "abc" }).ok, false);
    assert.equal(validateDisputeInput({ disputeType: "invalid_type", reason: "Valid reason here" }).ok, false);
    assert.equal(
      validateDisputeInput({ disputeType: "refund_request", reason: "Valid reason here", refundAmount: -1 }).ok,
      false,
    );
    assert.equal(
      validateDisputeInput({ disputeType: "refund_request", reason: "Valid reason here", refundCurrency: "EUR" }).ok,
      false,
    );
  });

  test("rejects passwords, OTPs, and PINs in reason, resolutionNote, or refundReference", () => {
    assert.equal(
      validateDisputeInput({ disputeType: "other", reason: "Customer sent account password in chat" }).ok,
      false,
    );
    assert.equal(
      validateDisputeInput({ disputeType: "other", reason: "Valid reason", resolutionNote: "Asked for OTP code" }).ok,
      false,
    );
    assert.equal(
      validateDisputeInput({ disputeType: "other", reason: "Valid reason", refundReference: "PIN 1234" }).ok,
      false,
    );
  });
});

describe("dispute status transitions & missing-table detection", () => {
  test("enforces clean dispute lifecycle transitions", () => {
    assert.equal(canTransitionDisputeStatus("open", "investigating"), true);
    assert.equal(canTransitionDisputeStatus("open", "resolved_refunded"), true);
    assert.equal(canTransitionDisputeStatus("investigating", "resolved_fulfilled"), true);

    for (const terminal of ["resolved_refunded", "resolved_fulfilled", "rejected", "closed"] as const) {
      assert.equal(isResolvedDisputeStatus(terminal), true);
      assert.equal(canTransitionDisputeStatus(terminal, terminal), true);
      assert.equal(canTransitionDisputeStatus(terminal, "investigating"), true);
      assert.equal(canTransitionDisputeStatus(terminal, "open"), false);
      assert.deepEqual(getAllowedDisputeTransitions(terminal), [terminal, "investigating"]);
    }

    assert.equal(canTransitionDisputeStatus("rejected", "resolved_refunded"), false);
    assert.equal(canTransitionDisputeStatus("unknown", "open"), false);
  });

  test("detects missing order_disputes table errors", () => {
    assert.equal(isMissingDisputesTableError({ code: "42P01", message: "relation does not exist" }), true);
    assert.equal(isMissingDisputesTableError({ code: "PGRST205", message: "not found in schema cache" }), true);
    assert.equal(
      isMissingDisputesTableError({ message: "Could not find the table public.order_disputes in the schema cache" }),
      true,
    );
    assert.equal(isMissingDisputesTableError({ code: "23505", message: "duplicate key" }), false);
    assert.equal(isMissingDisputesTableError(null), false);
  });

  test("SQL migration enforces constraints, indexes, RLS, and role grants on order_disputes", () => {
    const sql = readFileSync(
      new URL("../../supabase/migrations/20261224103000_create_order_disputes_and_receipt_hardening.sql", import.meta.url),
      "utf8",
    );
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.order_disputes/i);
    assert.match(sql, /char_length\(btrim\(reason\)\) >= 5/i);
    assert.match(sql, /refund_amount IS NULL OR refund_amount >= 0/i);
    assert.match(sql, /idx_order_disputes_order_created/i);
    assert.match(sql, /idx_order_disputes_status_created/i);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /REVOKE ALL ON TABLE public\.order_disputes FROM PUBLIC, anon, authenticated, service_role/i);
    assert.match(sql, /GRANT SELECT ON TABLE public\.order_disputes TO authenticated/i);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.order_disputes TO service_role/i);
    assert.match(sql, /public\.has_role\(auth\.uid\(\), 'admin'\)/i);
    assert.match(sql, /o\.user_id = auth\.uid\(\)/i);
    assert.equal(DISPUTE_TYPES.length, 5);
    assert.equal(DISPUTE_STATUSES.length, 6);
    assert.equal(DISPUTE_CURRENCIES.length, 3);
  });
});
