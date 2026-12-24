import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { AUD_PENDING_PAYMENT_NEXT_STEP, getOrderNextStep } from "./order-next-step";
import { accountNumberForCopy, copyFeedbackResetMs } from "./copy-feedback";
import { COPY_FAILURE_MESSAGE, COPY_SUCCESS_MESSAGE, copyTextSafely } from "./safe-clipboard";
import {
  formatProofFileSize,
  PAYMENT_PROOF_FILE_EMPTY_MESSAGE,
  PAYMENT_PROOF_FILE_MISSING_MESSAGE,
  PAYMENT_PROOF_FILE_SIZE_MESSAGE,
  PAYMENT_PROOF_FILE_TYPE_MESSAGE,
  paymentProofDeclaredType,
  validatePaymentProofFile,
} from "./payment-proof-form";
import { checkPaymentProofFile } from "./order-input-validation";
import { buildOrderReceiptText, buildOrderTimeline } from "./order-tracking";
import { inferOrderMarketJourney } from "./market-journeys";
import { whatsappLink } from "./format";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const orderPage = read("../routes/order.$orderNumber.tsx");
const trackOrder = read("../routes/track-order.tsx");
const checkout = read("../routes/checkout.tsx");
const accountOrders = read("../routes/_authenticated/orders.tsx");
const proofForm = read("../components/payment-proof-form.tsx");
const copyButton = read("../components/copy-button.tsx");
const payid = read("../components/payid-instructions.tsx");
const nextStepComponent = read("../components/order-next-step.tsx");
const orders = read("./orders.functions.ts");

function section(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing " + end);
  return source.slice(from, to);
}

describe("#48 next-step copy follows the order currency", () => {
  test("pending AUD orders are told to pay by PayID, never Nepal QR or bank transfer", () => {
    const aud = getOrderNextStep("pending_payment", "AUD");
    assert.equal(aud.action, "payment_proof");
    assert.equal(aud.message, AUD_PENDING_PAYMENT_NEXT_STEP);
    assert.match(aud.message, /PayID/);
    assert.doesNotMatch(aud.message, /QR or bank/);
  });

  test("pending NPR orders and unknown currency keep the QR or bank wording", () => {
    for (const currency of ["NPR", null, undefined, "USD"]) {
      const step = getOrderNextStep("pending_payment", currency);
      assert.equal(step.action, "payment_proof");
      assert.match(step.message, /QR or bank details/, String(currency));
      assert.doesNotMatch(step.message, /PayID/, String(currency));
    }
    assert.equal(getOrderNextStep("pending_payment").message, getOrderNextStep("pending_payment", "NPR").message);
  });

  test("other statuses are unchanged by currency and never offer a proof upload", () => {
    for (const status of ["pending", "payment_submitted", "paid", "verified", "processing", "delivered", "rejected", "failed", "cancelled", "refunded", "unknown"]) {
      assert.deepEqual(getOrderNextStep(status, "AUD"), getOrderNextStep(status), status);
      assert.notEqual(getOrderNextStep(status, "AUD").action, "payment_proof", status);
    }
  });

  test("AUD next-step copy stays truthful: no invented times, gateways or support hours", () => {
    assert.doesNotMatch(AUD_PENDING_PAYMENT_NEXT_STEP, /eSewa|Khalti|Fonepay|instant|minutes|support hours/i);
    assert.match(AUD_PENDING_PAYMENT_NEXT_STEP, /contact support with your order number/);
    assert.match(AUD_PENDING_PAYMENT_NEXT_STEP, /24 hours/);
  });

  test("track-order, order page and account orders pass the order currency to the next step", () => {
    assert.match(nextStepComponent, /getOrderNextStep\(status, currency\)/);
    assert.match(trackOrder, /<OrderNextStep status=\{found\.status\} currency=\{found\.currency\} \/>/);
    assert.match(orderPage, /<OrderNextStep status=\{order\.status\} currency=\{order\.currency\} \/>/);
    assert.match(accountOrders, /<OrderNextStep status=\{order\.status\} currency=\{order\.currency\} \/>/);
  });
});

describe("#48 order page shows Nepal payment details for pending NPR orders", () => {
  const nprBlock = orderPage.slice(orderPage.indexOf("by QR or bank transfer"));

  test("pending NPR orders load the public payment settings and render the shared Nepal details", () => {
    assert.match(orderPage, /import \{ getOrderForViewer, getPaymentSettings \} from "@\/lib\/orders\.functions"/);
    assert.match(orderPage, /const needsNepalPaymentDetails = state === "found" && order\?\.status === "pending_payment" && order\.currency !== "AUD"/);
    assert.match(orderPage, /if \(needsNepalPaymentDetails && nepalPay === null\) void refreshNepalPay\(\)/);
    assert.match(nprBlock, /<NepalPaymentInstructions details=\{nepalPay\} amountLabel=\{formatMoney\(order\.totalMinor, order\.currency\)\} \/>/);
  });

  test("loading, retry and not-configured states are distinct and never tell the customer to pay blindly", () => {
    assert.match(nprBlock, /nepalPay === null \? \(\s*<p role="status"[^>]*>Loading payment details\.<\/p>/);
    assert.match(nprBlock, /"unavailable" in nepalPay && nepalPay\.unavailable/);
    assert.match(nprBlock, /Payment details could not be loaded right now\. Do not pay yet: retry, or contact support with your order number/);
    assert.match(nprBlock, /onClick=\{\(\) => \{ setNepalPay\(null\); void refreshNepalPay\(\); \}\}>Retry<\/Button>/);
    assert.match(nprBlock, /<p className="mt-2">\{MISSING_PAYMENT_DETAILS\}<\/p>/);
  });

  test("a failed payment settings request becomes the retryable unavailable state, not a crash", () => {
    const refresh = section(orderPage, "async function refreshNepalPay", "useEffect(() => {");
    assert.match(refresh, /try \{\s*result = await loadPaymentSettings\(\);\s*\} catch \{\s*result = \{ configured: false, unavailable: true \};/);
  });

  test("AUD pending orders still use PayID (or the not-open notice) and never the Nepal details", () => {
    const aud = section(orderPage, 'if (order.currency === "AUD") {', "by QR or bank transfer");
    assert.match(aud, /<PayIdInstructions/);
    assert.match(aud, /PayID is coming soon and is not open yet\. Do not pay/);
    assert.doesNotMatch(aud, /NepalPaymentInstructions/);
  });

  test("checkout and the order page share one Nepal payment details component", () => {
    assert.match(checkout, /<NepalPaymentInstructions details=\{pay\} amountLabel=\{money\(placed\.totalMinor\)\} \/>/);
    assert.doesNotMatch(checkout, /Account number: <strong/);
  });
});

describe("#48 shared copy button and Nepal payment instructions", () => {
  test("copy feedback resets after 2.5 s on success and stays longer after a failure", () => {
    assert.equal(copyFeedbackResetMs(true), 2500);
    assert.equal(copyFeedbackResetMs(false), 8000);
  });

  test("account numbers are copied without whitespace", () => {
    assert.equal(accountNumberForCopy(" 0123 456 789 "), "0123456789");
    assert.equal(accountNumberForCopy("0123\u00a0456"), "0123456");
  });

  test("the shared copy button uses the safe helper, 44px targets, a polite live region and resets", () => {
    assert.match(copyButton, /await copyTextSafely\(value\)/);
    assert.match(copyButton, /aria-label=\{\x60Copy \$\{label\}\x60\}/);
    assert.match(copyButton, /min-h-11 min-w-11/);
    assert.match(copyButton, /role="status" aria-live="polite"/);
    assert.match(copyButton, /setTimeout\(\(\) => setState\("idle"\), copyFeedbackResetMs\(ok\)\)/);
    // Unmount cleanup still clears the reset timer, and now also marks the button unmounted.
    assert.match(copyButton, /return \(\) => \{\s*mounted\.current = false;\s*window\.clearTimeout\(timer\.current\);\s*\};\s*\}, \[\]\)/);
    assert.match(copyButton, /COPY_FAILURE_MESSAGE/);
    assert.doesNotMatch(copyButton, /navigator\.clipboard|execCommand/);
    assert.equal(COPY_SUCCESS_MESSAGE, "Copied");
    assert.equal(COPY_FAILURE_MESSAGE, "Could not copy automatically. Please select and copy manually.");
  });

  test("PayID rows reuse the shared copy button", () => {
    assert.match(payid, /import \{ CopyButton \} from "@\/components\/copy-button"/);
    assert.match(payid, /<CopyButton label=\{label\} value=\{copyValue\} \/>/);
    assert.doesNotMatch(payid, /function CopyButton/);
  });

  test("Nepal details give the account number a copy button and never mention PayID", () => {
    const nepal = section(copyButton, "export function NepalPaymentInstructions", "\n}\n");
    assert.match(nepal, /copyValue=\{accountNumberForCopy\(accountNumber\)\}/);
    assert.match(nepal, /alt="Payment QR code"/);
    assert.match(nepal, /max-w-full/);
    assert.doesNotMatch(copyButton, /PayID/);
  });

  test("copyTextSafely never rejects and falls back when the Clipboard API fails", async () => {
    const writes: string[] = [];
    assert.equal(await copyTextSafely("A$10.00", { clipboard: { writeText: async (t: string) => { writes.push(t); } }, document: null }), true);
    assert.deepEqual(writes, ["A$10.00"]);
    assert.equal(await copyTextSafely("x", { clipboard: { writeText: async () => { throw new Error("denied"); } }, document: null }), false);
  });
});

describe("#48 payment proof upload validation and file handling", () => {
  test("a missing MIME type falls back to the extension, matching the server rule", () => {
    for (const name of ["shot.jpg", "shot.JPEG", "Screenshot.PNG", "pay.webp"]) {
      assert.equal(validatePaymentProofFile({ size: 1000, type: "", name }), "", name);
      assert.equal(checkPaymentProofFile({ size: 1000, type: "" }).ok, true, name);
    }
    assert.equal(validatePaymentProofFile({ size: 1000, type: "", name: "" }), "");
    assert.equal(validatePaymentProofFile({ size: 1000, name: "noextension" }), "");
  });

  test("a missing MIME type with a disallowed extension is rejected with the type message", () => {
    for (const name of ["proof.pdf", "proof.gif", "proof.heic", "proof.svg"]) {
      assert.equal(validatePaymentProofFile({ size: 1000, type: "", name }), PAYMENT_PROOF_FILE_TYPE_MESSAGE, name);
    }
  });

  test("a declared disallowed type is rejected even if the extension looks like an image", () => {
    assert.equal(paymentProofDeclaredType({ type: "application/pdf", name: "proof.png" }), "application/pdf");
    assert.equal(validatePaymentProofFile({ size: 1000, type: "application/pdf", name: "proof.png" }), PAYMENT_PROOF_FILE_TYPE_MESSAGE);
  });

  test("empty, missing and oversized screenshots get their own clear messages", () => {
    assert.equal(validatePaymentProofFile(null), PAYMENT_PROOF_FILE_MISSING_MESSAGE);
    assert.equal(validatePaymentProofFile({ size: 0, type: "image/png", name: "a.png" }), PAYMENT_PROOF_FILE_EMPTY_MESSAGE);
    assert.equal(checkPaymentProofFile({ size: 0, type: "image/png" }).ok, false);
    assert.equal(validatePaymentProofFile({ size: 5242881, type: "image/png" }), PAYMENT_PROOF_FILE_SIZE_MESSAGE);
    assert.equal(validatePaymentProofFile({ size: 5242880, type: "image/webp" }), "");
  });

  test("the selected file size is shown in KB or MB", () => {
    assert.equal(formatProofFileSize(320 * 1024), "320 KB");
    assert.equal(formatProofFileSize(Math.round(1.4 * 1024 * 1024)), "1.4 MB");
    assert.equal(formatProofFileSize(10), "1 KB");
    assert.equal(formatProofFileSize(-1), "");
  });

  test("the form shows the selected screenshot with a Remove button that resets the input", () => {
    assert.match(proofForm, /Selected: \{file\.name\} \(\{formatProofFileSize\(file\.size\)\}\)/);
    assert.match(proofForm, /onClick=\{clearSelectedFile\}/);
    assert.match(proofForm, /Remove screenshot/);
    const clear = section(proofForm, "function clearSelectedFile", "return (");
    assert.match(clear, /setFile\(null\)/);
    assert.match(clear, /fileInput\.current\.value = ""/);
    assert.match(clear, /fileInput\.current\?\.focus\(\)/);
    assert.match(proofForm, /Screenshot removed\./);
  });

  test("an invalid or oversized pick is reported inline immediately and the input resets for retry", () => {
    const change = section(proofForm, "function onFileChange", "function clearSelectedFile");
    assert.match(change, /const problem = picked \? validatePaymentProofFile\(picked\) : ""/);
    assert.match(change, /e\.target\.value = ""/);
    assert.match(change, /file: problem/);
    assert.match(proofForm, /onChange=\{onFileChange\}/);
    assert.match(proofForm, /id="proof-file-error"/);
  });

  test("failed submissions keep the typed reference and the selected screenshot", () => {
    const start = proofForm.indexOf("const res = await submit({ data: fd });");
    const failure = proofForm.slice(start, proofForm.indexOf("} finally {", start));
    assert.doesNotMatch(failure, /setRef\(|setFile\(|\.value = ""/);
  });

  test("the upload label states the same limits the client and server enforce", () => {
    assert.match(proofForm, /Payment screenshot \(JPG, PNG or WebP, up to 5 MB\)/);
    assert.match(proofForm, /accept="image\/jpeg,image\/png,image\/webp"/);
  });
});

describe("#48 order timeline timestamps on the order page", () => {
  const viewer = section(orders, "export const getOrderForViewer", "export const getPaymentSettings");

  test("the customer viewer loads status history with status and timestamp only, bounded by withDbTimeout", () => {
    assert.match(viewer, /order_status_events\(status, created_at\)/);
    assert.doesNotMatch(viewer, /order_status_events\([^)]*\b(?:note|created_by)\b/);
    const reads = viewer.match(/await withDbTimeout\(\(signal\) => supabaseAdmin[\s\S]*?maybeSingle\(\)\)/g) ?? [];
    assert.equal(reads.length, 2);
    for (const q of reads) assert.match(q, /\.abortSignal\(signal\)/);
    assert.match(viewer, /events: \(order\.order_status_events \?\? \[\]\)\.map\(\(e\) => \(\{ status: e\.status, at: e\.created_at \}\)\)/);
  });

  test("the order page passes events through to the timeline receipt", () => {
    assert.match(orderPage, /events\?: \{ status: string; at: string \}\[\]/);
    assert.match(orderPage, /<OrderTimelineReceipt order=\{\{ \.\.\.order, customerContact: contact \|\| null \}\} \/>/);
  });

  test("timeline steps pick up recorded event times", () => {
    const steps = buildOrderTimeline({
      status: "verified",
      createdAt: "2026-12-20T00:00:00Z",
      events: [
        { status: "pending_payment", at: "2026-12-20T00:00:00Z" },
        { status: "payment_submitted", at: "2026-12-20T01:00:00Z" },
        { status: "verified", at: "2026-12-20T02:00:00Z" },
      ],
    });
    assert.equal(steps.find((s) => s.id === "placed")?.at, "2026-12-20T00:00:00Z");
    assert.ok(steps.some((s) => s.at === "2026-12-20T02:00:00Z"));
  });
});

describe("#48 gift order tracking journey and privacy", () => {
  const lookup = section(orders, "async function findOrderForLookup", "const safeOrderListErrors");

  test("tracking returns the market journey and only the gift recipient name", () => {
    assert.match(lookup, /select\(\x60market_journey, recipient_name, \$\{baseLookupSelect\}\x60\)/);
    assert.match(lookup, /marketJourney: inferOrderMarketJourney\(order\)/);
    assert.match(lookup, /recipientName: inferOrderMarketJourney\(order\) === "au_to_np_gift" \? \(order\.recipient_name \?\? null\) : null/);
    assert.doesNotMatch(lookup, /recipient_contact|gift_note|customer_details|access_token/);
  });

  test("tracking falls back safely before the journey migration and treats failures as unavailable", () => {
    assert.match(lookup, /if \(orderError && isMissingJourneyColumnError\(orderError\)\)/);
    assert.match(lookup, /if \(orderError\) throw new Error\("order lookup query failed"\)/);
  });

  test("track-order shows the gift recipient name only for gift orders", () => {
    assert.match(trackOrder, /\(found\.marketJourney \?\? inferOrderMarketJourney\(\{ currency: found\.currency \}\)\) === "au_to_np_gift" && found\.recipientName/);
    assert.doesNotMatch(trackOrder, /recipientContact|giftNote/);
  });

  test("gift journeys are inferred only when compatible with the order currency", () => {
    assert.equal(inferOrderMarketJourney({ market_journey: "au_to_np_gift", currency: "AUD" }), "au_to_np_gift");
    assert.equal(inferOrderMarketJourney({ market_journey: "au_to_np_gift", currency: "NPR" }), "nepal_domestic");
  });

  test("gift receipts name the journey, format AUD totals in A$, and mask the contact", () => {
    const text = buildOrderReceiptText({
      orderNumber: "mt123456",
      createdAt: "2026-12-20T00:00:00Z",
      status: "pending_payment",
      currency: "AUD",
      totalMinor: 2500,
      marketJourney: "au_to_np_gift",
      recipientName: "Sita",
      customerContact: "buyer@example.com",
      items: [{ name: "PUBG Mobile UC", variantName: "60 UC", quantity: 1, totalMinor: 2500 }],
    });
    assert.match(text, /Australia to Nepal Gift/);
    assert.match(text, /Gift recipient: Sita/);
    assert.match(text, /Total: A\$25\.00 \(AUD\)/);
    assert.doesNotMatch(text, /Rs /);
    assert.doesNotMatch(text, /buyer@example\.com/);
    assert.match(text, /bu\*\*\*@example\.com/);
  });

  test("NPR receipts stay in rupees", () => {
    const text = buildOrderReceiptText({
      orderNumber: "MT123456",
      createdAt: "2026-12-20T00:00:00Z",
      status: "pending_payment",
      currency: "NPR",
      totalMinor: 15500,
      items: [{ name: "PUBG Mobile UC", variantName: "60 UC", quantity: 1, totalMinor: 15500 }],
    });
    assert.match(text, /Total: Rs 155 \(NPR\)/);
    assert.doesNotMatch(text, /A\$|Gift recipient/);
  });

  test("order page gift recipient details wrap long values on mobile", () => {
    assert.match(orderPage, /break-words font-display text-sm font-medium text-foreground">\{order\.recipientName\}/);
    assert.match(orderPage, /break-words text-muted-foreground">\{order\.recipientContact\}/);
    assert.match(orderPage, /break-words italic text-foreground/);
  });
});

describe("#48 WhatsApp support links on order pages", () => {
  test("links are encoded wa.me URLs that carry the order reference", () => {
    const link = whatsappLink("Hi MTDGC, I need help with order MT123456");
    assert.equal(link, "https://wa.me/9779740204403?text=Hi%20MTDGC%2C%20I%20need%20help%20with%20order%20MT123456");
  });

  test("order and tracking pages open WhatsApp safely with the order reference", () => {
    for (const [name, source] of [["order", orderPage], ["track", trackOrder]] as const) {
      const anchors = source.match(/<a\s[^>]*whatsappLink\([\s\S]*?>/g) ?? [];
      assert.ok(anchors.length >= 1, name);
      for (const a of anchors) assert.match(a, /rel="noopener noreferrer"/, name);
      // The order reference is added by whatsappOrderSupportMessage, which only includes supported references.
      assert.match(source, /whatsappOrderSupportMessage\(/, name);
      assert.doesNotMatch(source, /I need help with order \$\{/, name);
    }
  });
});
