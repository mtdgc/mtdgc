import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import {
  ORDER_NOTICE,
  SUPPORT_MESSAGE,
  orderStatusLabel,
  orderStatusTone,
  orderStatusToneClass,
  whatsappLink,
  whatsappOrderSupportMessage,
} from "./format";
import { AUD_PENDING_PAYMENT_NEXT_STEP, getOrderNextStep } from "./order-next-step";
import { buildOrderReceiptText, buildOrderTimeline } from "./order-tracking";
import { ORDER_STATUSES } from "./order-transitions";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const VALID_REFS = [
  "MT123456",
  "MT0123456789ABCDEF0123456789ABCDEF",
  "MTD-2026-0042",
  "MTDGC-ABCD",
];

describe("#67 WhatsApp order support message never carries customer PII", () => {
  test("includes only supported MTDGC order references, normalised", () => {
    for (const ref of VALID_REFS) {
      assert.equal(whatsappOrderSupportMessage(ref), "Hi MTDGC, I need help with order " + ref, ref);
    }
    assert.equal(whatsappOrderSupportMessage(" #mt123456 "), "Hi MTDGC, I need help with order MT123456");
    assert.equal(whatsappOrderSupportMessage("mt 123456"), "Hi MTDGC, I need help with order MT123456");
  });

  test("drops emails, phone numbers and arbitrary text typed into the order number field", () => {
    const rejected = [
      "buyer@example.com",
      "buyer%40example.com",
      "9841234567",
      "+977 984-1234567",
      "+61 412 345 678",
      "please call me",
      "MT12345",
      "MT1234567",
      "MT123456<script>",
      "hello&text=spam",
      "",
      "   ",
      null,
      undefined,
    ];
    for (const value of rejected) {
      assert.equal(whatsappOrderSupportMessage(value), SUPPORT_MESSAGE, String(value));
    }
  });

  test("the resulting wa.me link is encoded and carries no email or phone digits from rejected input", () => {
    const url = whatsappLink(whatsappOrderSupportMessage("buyer@example.com"))!;
    assert.equal(url, "https://wa.me/9779740204403?text=" + encodeURIComponent(SUPPORT_MESSAGE));
    assert.doesNotMatch(decodeURIComponent(url), /@|9841/);
    const ok = whatsappLink(whatsappOrderSupportMessage("mt123456"))!;
    assert.equal(ok, "https://wa.me/9779740204403?text=Hi%20MTDGC%2C%20I%20need%20help%20with%20order%20MT123456");
  });

  test("order and tracking pages build WhatsApp links through the safe helper", () => {
    for (const file of ["../routes/order.$orderNumber.tsx", "../routes/track-order.tsx"]) {
      const source = read(file);
      assert.match(source, /whatsappLink\(whatsappOrderSupportMessage\(/, file);
      assert.doesNotMatch(source, /I need help with order \$\{/, file);
    }
  });
});

describe("#67 all 13 order statuses across labels, tones, timeline and next steps", () => {
  const tones = new Set(["waiting", "review", "progress", "done", "attention", "neutral"]);

  test("the machine has exactly 13 statuses", () => {
    assert.equal(ORDER_STATUSES.length, 13);
  });

  test("every status has a human label with no snake_case", () => {
    for (const status of ORDER_STATUSES) {
      const label = orderStatusLabel(status);
      assert.ok(label.trim().length > 0, status);
      assert.doesNotMatch(label, /_/, status);
      assert.notEqual(label, status === "pending" || status === "pending_payment" ? "" : status, status);
    }
  });

  test("every status has an explicit badge tone and tone classes", () => {
    const expected: Record<(typeof ORDER_STATUSES)[number], string> = {
      pending: "waiting",
      pending_payment: "waiting",
      payment_submitted: "review",
      paid: "review",
      verified: "progress",
      processing: "progress",
      delivered: "done",
      fulfilled: "done",
      completed: "done",
      rejected: "attention",
      failed: "attention",
      cancelled: "attention",
      refunded: "neutral",
    };
    for (const status of ORDER_STATUSES) {
      assert.equal(orderStatusTone(status), expected[status], status);
      assert.ok(tones.has(orderStatusTone(status)), status);
      assert.match(orderStatusToneClass(status), /border/);
      assert.doesNotMatch(orderStatusToneClass(status), /dark:/, status + " must not rely on a dark: variant");
      assert.doesNotMatch(orderStatusToneClass(status), /text-(amber|sky|emerald)-800/);
    }
    assert.equal(orderStatusTone("future_status"), "neutral");
  });

  test("customer order views render the status badge with its tone", () => {
    for (const file of [
      "../routes/order.$orderNumber.tsx",
      "../routes/track-order.tsx",
      "../routes/_authenticated/orders.tsx",
      "../routes/_authenticated/account.tsx",
    ]) {
      const source = read(file);
      assert.match(source, /data-order-status-badge data-status-tone=\{orderStatusTone\(/, file);
      assert.match(source, /orderStatusToneClass\(/, file);
    }
  });

  test("every status has its own timeline handling with a completed first step", () => {
    for (const status of ORDER_STATUSES) {
      const steps = buildOrderTimeline({ status, createdAt: "2026-12-24T01:00:00.000Z" });
      assert.ok(steps.length >= 3, status);
      assert.equal(steps[0]?.label, "Order placed", status);
      assert.ok(steps.some((step) => step.state === "current" || step.state === "attention" || step.state === "completed"), status);
      for (const step of steps) {
        assert.doesNotMatch(step.label, /_/, status);
        assert.doesNotMatch(step.description, /\bQR\b|Nepal|screenshot/i, status + " timeline stays market neutral");
      }
    }
    assert.equal(buildOrderTimeline({ status: "pending" }).find((s) => s.id === "payment")?.state, "current");
    assert.notEqual(buildOrderTimeline({ status: "cancelled" }).at(-1)?.label, "Order placed");
  });

  test("every status has NPR and AUD next-step copy, and AUD waiting-for-payment copy uses PayID", () => {
    for (const status of ORDER_STATUSES) {
      for (const currency of ["NPR", "AUD", null, undefined]) {
        const next = getOrderNextStep(status, currency);
        assert.ok(next.message.trim().length > 0, status + " " + String(currency));
        assert.doesNotMatch(next.message, /_/, status);
      }
      const aud = getOrderNextStep(status, "AUD").message;
      assert.doesNotMatch(aud, /\bQR\b|Nepal/i, status + " AUD copy must not use Nepal-only wording");
      if (status !== "pending_payment") {
        assert.equal(aud, getOrderNextStep(status, "NPR").message, status + " shares neutral copy");
      }
    }
    const audPending = getOrderNextStep("pending_payment", "AUD");
    assert.equal(audPending.message, AUD_PENDING_PAYMENT_NEXT_STEP);
    assert.match(audPending.message, /PayID/);
    assert.equal(audPending.action, "payment_proof");
    assert.match(getOrderNextStep("pending_payment", "NPR").message, /QR or bank details/);
  });
});

describe("#67 unknown and empty status fallbacks", () => {
  test("unknown and empty statuses get plain-word labels, never raw snake_case", () => {
    assert.equal(orderStatusLabel("future_status"), "Future status");
    assert.equal(orderStatusLabel("on__hold"), "On hold");
    assert.equal(orderStatusLabel(""), "Unknown");
    assert.equal(orderStatusLabel("   "), "Unknown");
  });

  test("an unrecognised status is not shown as waiting for payment and says not to pay again", () => {
    for (const status of ["future_status", "", "on_hold"]) {
      const steps = buildOrderTimeline({ status, createdAt: "2026-12-24T01:00:00.000Z" });
      const last = steps.at(-1)!;
      assert.equal(last.id, "status", JSON.stringify(status));
      assert.equal(last.state, "attention");
      assert.match(last.description, /Do not pay again without checking\./);
      assert.doesNotMatch(last.label, /_/);
      assert.equal(steps.some((s) => /Waiting for payment/.test(s.description)), false);
    }
    assert.equal(buildOrderTimeline({ status: "" }).at(-1)?.label, "Unknown");
    assert.equal(getOrderNextStep("future_status", "AUD").action, "support");
  });

  test("pending statuses still show the waiting-for-payment step", () => {
    for (const status of ["pending", "pending_payment"]) {
      assert.equal(buildOrderTimeline({ status }).find((s) => s.id === "payment")?.description, "Waiting for payment and proof upload.");
    }
  });
});

describe("#67 notices, admin labels and receipts", () => {
  test("the rejected order notice does not point customers to hidden staff notes", () => {
    assert.doesNotMatch(ORDER_NOTICE["rejected"] ?? "", /note/i);
    assert.match(ORDER_NOTICE["rejected"] ?? "", /Contact support with your order number/);
    for (const notice of Object.values(ORDER_NOTICE)) assert.doesNotMatch(notice, /see the note/i);
  });

  test("the admin dashboard labels orders with adminOrderStatusLabel", () => {
    const panel = read("../components/admin/order-dashboard-panel.tsx");
    assert.match(panel, /import \{ adminOrderStatusLabel \} from "@\/lib\/order-transitions"/);
    assert.doesNotMatch(panel, /\borderStatusLabel\b/);
    assert.equal((panel.match(/adminOrderStatusLabel\(order\.status\)/g) ?? []).length, 2);
  });

  test("the homepage WhatsApp link has a clear accessible name", () => {
    const home = read("../routes/index.tsx");
    assert.match(home, /aria-label="Message MTDGC support on WhatsApp \(opens in a new tab\)">Message<\/a>/);
  });

  test("receipts keep market journey labels, currency and gift recipient, with statuses in plain words", () => {
    const base = {
      orderNumber: "MT123456",
      createdAt: "2026-12-20T00:00:00Z",
      totalMinor: 2500,
      items: [{ name: "PUBG Mobile UC", variantName: "60 UC", quantity: 1, totalMinor: 2500 }],
    };
    for (const status of ORDER_STATUSES) {
      const np = buildOrderReceiptText({ ...base, status, currency: "NPR", marketJourney: "nepal_domestic" });
      assert.match(np, /Market journey: Nepal \(NPR\)/, status);
      assert.match(np, /Total: Rs 25 \(NPR\)/, status);
      assert.match(np, /Payment method: Manual QR \/ Nepal bank transfer/, status);

      const au = buildOrderReceiptText({ ...base, status, currency: "AUD", marketJourney: "australia_domestic" });
      assert.match(au, /Market journey: Australia \(AUD\)/, status);
      assert.match(au, /Total: A\$25\.00 \(AUD\)/, status);
      assert.match(au, /Payment method: PayID \/ Australian bank transfer/, status);

      const gift = buildOrderReceiptText({ ...base, status, currency: "AUD", marketJourney: "au_to_np_gift", recipientName: "Sita", customerContact: "buyer@example.com" });
      assert.match(gift, /Market journey: Australia to Nepal Gift \(AUD\)/, status);
      assert.match(gift, /Gift recipient: Sita/, status);
      assert.doesNotMatch(gift, /buyer@example\.com/, status);

      for (const text of [np, au, gift]) {
        const line = text.split("\n").find((l) => l.startsWith("Status: "))!;
        assert.equal(line, "Status: " + orderStatusLabel(status));
        assert.doesNotMatch(line, /_/);
      }
    }
    const unknown = buildOrderReceiptText({ ...base, status: "future_status", currency: "NPR" });
    assert.match(unknown, /Status: Future status/);
  });
});
