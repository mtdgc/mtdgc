import { formatMoney, orderStatusLabel } from "@/lib/format";
import { roundMoney2 } from "@/lib/money";
import { getMarketJourneyMeta, inferOrderMarketJourney, type MarketJourney } from "@/lib/market-journeys";
import { findUnsafeCustomerRequirement, UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE } from "@/lib/supplier-safety";
import { RAW_TEXT_SLACK, sanitizeCustomerText } from "@/lib/customer-text";
import { MAX_DISPUTE_REFUND_AMOUNT } from "@/lib/server-input-validation";
import { DATE_UNAVAILABLE, latestTimestamp, parseTimestampMs } from "@/lib/datetime";

export const DISPUTE_TYPES = [
  "refund_request",
  "wrong_delivery",
  "payment_issue",
  "duplicate_charge",
  "other",
] as const;
export type DisputeType = (typeof DISPUTE_TYPES)[number];

export const DISPUTE_STATUSES = [
  "open",
  "investigating",
  "resolved_refunded",
  "resolved_fulfilled",
  "rejected",
  "closed",
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_CURRENCIES = ["NPR", "AUD", "USD"] as const;
export type DisputeCurrency = (typeof DISPUTE_CURRENCIES)[number];

export const DISPUTE_TYPE_LABELS: Readonly<Record<DisputeType, string>> = Object.freeze({
  refund_request: "Refund request",
  wrong_delivery: "Wrong delivery",
  payment_issue: "Payment issue",
  duplicate_charge: "Duplicate charge",
  other: "Other",
});

export const DISPUTE_STATUS_LABELS: Readonly<Record<DisputeStatus, string>> = Object.freeze({
  open: "Open",
  investigating: "Investigating",
  resolved_refunded: "Resolved (refunded)",
  resolved_fulfilled: "Resolved (fulfilled)",
  rejected: "Rejected",
  closed: "Closed",
});

export type TimelineStepState = "completed" | "current" | "upcoming" | "attention";

export interface OrderTimelineEvent {
  status: string;
  at: string;
}

export interface OrderTimelineInput {
  status: string;
  createdAt?: string | null | undefined;
  events?: readonly OrderTimelineEvent[] | null | undefined;
}

export interface OrderTimelineStep {
  id: string;
  label: string;
  description: string;
  state: TimelineStepState;
  at: string | null;
}

function findEventTime(
  events: readonly OrderTimelineEvent[] | null | undefined,
  statuses: readonly string[],
): string | null {
  if (!events?.length) return null;
  const set = new Set(statuses);
  const matching = events
    .filter((event) => set.has(event.status) && typeof event.at === "string" && event.at.trim().length > 0)
    .map((event) => event.at);
  // Chronological, not lexicographic: offsets such as "+05:45" and "Z" do not sort as text.
  return latestTimestamp(matching);
}

/**
 * Builds a factual, step-by-step order timeline covering all 13 database
 * order_status values without inventing turnaround or delivery times.
 */
export function buildOrderTimeline(order: OrderTimelineInput): OrderTimelineStep[] {
  const status = typeof order.status === "string" ? order.status.trim() : "";
  const events = order.events ?? [];
  const placedAt = findEventTime(events, ["pending", "pending_payment"]) ?? order.createdAt ?? null;
  const paymentReviewAt = findEventTime(events, ["payment_submitted", "paid", "verified", "rejected", "failed"]);
  const fulfillmentAt = findEventTime(events, ["verified", "processing", "delivered", "fulfilled", "completed"]);
  const completedAt = findEventTime(events, ["delivered", "fulfilled", "completed"]);
  const cancelledAt = findEventTime(events, ["cancelled"]);
  const refundedAt = findEventTime(events, ["refunded"]);

  if (status === "cancelled") {
    const hadPaymentEvent = Boolean(paymentReviewAt);
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: hadPaymentEvent
          ? "Payment activity was recorded before cancellation."
          : "No verified payment was completed before cancellation.",
        state: hadPaymentEvent ? "completed" : "upcoming",
        at: paymentReviewAt,
      },
      {
        id: "cancelled",
        label: "Cancelled",
        description: "This order was cancelled and will not be fulfilled.",
        state: "attention",
        at: cancelledAt,
      },
    ];
  }

  if (status === "refunded") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: "Payment was recorded for this order.",
        state: "completed",
        at: paymentReviewAt,
      },
      {
        id: "refunded",
        label: "Refunded",
        description: "This order has been marked as refunded.",
        state: "completed",
        at: refundedAt,
      },
    ];
  }

  if (status === "rejected" || status === "failed") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description:
          status === "rejected"
            ? "The submitted payment proof could not be verified. Contact support with your order number."
            : "Payment for this order failed. Contact support with your order number before paying again.",
        state: "attention",
        at: paymentReviewAt,
      },
      {
        id: "fulfillment",
        label: "Fulfillment",
        description: "Fulfillment begins only after payment is verified.",
        state: "upcoming",
        at: null,
      },
      {
        id: "completed",
        label: "Completed",
        description: "Digital delivery details are recorded once fulfillment finishes.",
        state: "upcoming",
        at: null,
      },
    ];
  }

  if (status === "delivered" || status === "fulfilled" || status === "completed") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: "Payment was verified by MTDGC.",
        state: "completed",
        at: paymentReviewAt,
      },
      {
        id: "fulfillment",
        label: "Fulfillment",
        description: "Digital fulfillment was processed.",
        state: "completed",
        at: fulfillmentAt,
      },
      {
        id: "completed",
        label: "Completed",
        description: "This order has been fulfilled.",
        state: "completed",
        at: completedAt,
      },
    ];
  }

  if (status === "processing") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: "Payment was verified by MTDGC.",
        state: "completed",
        at: paymentReviewAt,
      },
      {
        id: "fulfillment",
        label: "Fulfillment",
        description: "Your order is currently being fulfilled.",
        state: "current",
        at: fulfillmentAt,
      },
      {
        id: "completed",
        label: "Completed",
        description: "Your order will move here once delivery is finished.",
        state: "upcoming",
        at: null,
      },
    ];
  }

  if (status === "verified") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: "Payment was verified by MTDGC.",
        state: "completed",
        at: paymentReviewAt,
      },
      {
        id: "fulfillment",
        label: "Fulfillment",
        description: "Payment is confirmed and your order is queued for fulfillment.",
        state: "current",
        at: fulfillmentAt,
      },
      {
        id: "completed",
        label: "Completed",
        description: "Your order will move here once delivery is finished.",
        state: "upcoming",
        at: null,
      },
    ];
  }

  if (status === "payment_submitted" || status === "paid") {
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "payment",
        label: "Payment review",
        description: "Payment details have been received and are being checked.",
        state: "current",
        at: paymentReviewAt,
      },
      {
        id: "fulfillment",
        label: "Fulfillment",
        description: "Fulfillment starts once payment is verified.",
        state: "upcoming",
        at: null,
      },
      {
        id: "completed",
        label: "Completed",
        description: "Your order will move here once delivery is finished.",
        state: "upcoming",
        at: null,
      },
    ];
  }

  if (status !== "pending" && status !== "pending_payment") {
    // An unrecognised status is never shown as "waiting for payment": that could prompt a payment that is not due.
    return [
      {
        id: "placed",
        label: "Order placed",
        description: "Your order reference was recorded.",
        state: "completed",
        at: placedAt,
      },
      {
        id: "status",
        label: orderStatusLabel(status),
        description: "This order has a status that cannot be shown here. Contact support with your order number to confirm where it is. Do not pay again without checking.",
        state: "attention",
        at: null,
      },
    ];
  }

  return [
    {
      id: "placed",
      label: "Order placed",
      description: "Your order reference was recorded.",
      state: "completed",
      at: placedAt,
    },
    {
      id: "payment",
      label: "Payment review",
      description: "Waiting for payment and proof upload.",
      state: "current",
      at: paymentReviewAt,
    },
    {
      id: "fulfillment",
      label: "Fulfillment",
      description: "Fulfillment starts once payment is verified.",
      state: "upcoming",
      at: null,
    },
    {
      id: "completed",
      label: "Completed",
      description: "Your order will move here once delivery is finished.",
      state: "upcoming",
      at: null,
    },
  ];
}

export interface OrderReceiptItem {
  name: string;
  variantName: string;
  quantity: number;
  unitPriceMinor?: number;
  totalMinor: number;
  isGiftCard?: boolean;
}

export interface OrderReceiptInput {
  orderNumber: string;
  createdAt: string;
  status: string;
  currency?: string | null | undefined;
  totalMinor: number;
  marketJourney?: MarketJourney | string | null | undefined;
  paymentMethod?: string | null | undefined;
  recipientName?: string | null | undefined;
  customerContact?: string | null | undefined;
  items: readonly OrderReceiptItem[];
}

function sanitizeReceiptLine(value: string): string {
  return value
    .replaceAll("\u2014", "-")
    .replaceAll("\u2013", "-")
    .replace(/https?:\/\/\S+/gi, "[redacted-url]")
    .replace(/\s+/g, " ")
    .trim();
}

export function maskContactValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = sanitizeReceiptLine(raw);
  if (!trimmed || trimmed === "[redacted-url]") return null;

  if (trimmed.includes("@")) {
    const [localPart, domainPart] = trimmed.split("@");
    if (!localPart || !domainPart) return "***";
    const visible = localPart.slice(0, Math.min(2, localPart.length));
    return visible + "***@" + domainPart;
  }

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 6) {
    const tail = digits.slice(-4);
    const prefix = trimmed.startsWith("+") ? "+" : "";
    return prefix + "****" + tail;
  }

  if (trimmed.length <= 2) return "***";
  return trimmed[0] + "***" + trimmed[trimmed.length - 1];
}

function resolveReceiptPaymentMethod(currency?: string | null, explicit?: string | null): string {
  if (explicit && explicit.trim()) {
    return sanitizeReceiptLine(explicit);
  }
  return currency === "AUD" ? "PayID / Australian bank transfer" : "Manual QR / Nepal bank transfer";
}

function formatReceiptDate(createdAt: string): string {
  const ms = parseTimestampMs(createdAt);
  if (ms === null) {
    return DATE_UNAVAILABLE;
  }
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/**
 * Builds a clean, plain-text receipt summary for copying or printing.
 * Never includes payment proof URLs, access tokens, or unmasked personal contact info.
 */
export function buildOrderReceiptText(order: OrderReceiptInput): string {
  const journey = inferOrderMarketJourney({
    market_journey: order.marketJourney ?? null,
    currency: order.currency ?? null,
  });
  const journeyMeta = getMarketJourneyMeta(journey);
  const currencyCode = order.currency === "AUD" ? "AUD" : order.currency === "USD" ? "USD" : "NPR";
  const paymentMethod = resolveReceiptPaymentMethod(order.currency, order.paymentMethod);
  const maskedContact = maskContactValue(order.customerContact);

  const lines: string[] = [
    "MTDGC Order Receipt",
    "-------------------",
    "Order number: " + sanitizeReceiptLine(order.orderNumber.toUpperCase()),
    "Placed: " + formatReceiptDate(order.createdAt),
    "Status: " + sanitizeReceiptLine(orderStatusLabel(order.status)),
    "Market journey: " + sanitizeReceiptLine(journeyMeta.label),
    "Payment method: " + paymentMethod,
  ];

  if (journey === "au_to_np_gift" && order.recipientName && order.recipientName.trim()) {
    lines.push("Gift recipient: " + sanitizeReceiptLine(order.recipientName));
  }

  if (maskedContact) {
    lines.push("Contact: " + maskedContact);
  }

  lines.push("Items:");
  for (const item of order.items) {
    const qty = Math.max(1, Math.trunc(item.quantity));
    const itemName = sanitizeReceiptLine(item.name);
    const variant = sanitizeReceiptLine(item.variantName);
    const lineTotal = formatMoney(item.totalMinor, order.currency);
    lines.push("- " + qty + " x " + itemName + " (" + variant + ") - " + lineTotal);
  }

  lines.push("Total: " + formatMoney(order.totalMinor, order.currency) + " (" + currencyCode + ")");
  lines.push("-------------------");
  lines.push("Keep this order number for support. MTDGC never asks for passwords, PINs, or OTPs.");

  return lines.join("\n");
}

export interface DisputeValidationInput {
  disputeType: string;
  reason: string;
  status?: string | null;
  resolutionNote?: string | null;
  refundReference?: string | null;
  refundAmount?: number | null;
  refundCurrency?: string | null;
}

export interface ValidatedDisputeInput {
  disputeType: DisputeType;
  reason: string;
  status: DisputeStatus;
  resolutionNote: string | null;
  refundReference: string | null;
  refundAmount: number | null;
  refundCurrency: DisputeCurrency | null;
}

export type DisputeValidationResult =
  | { ok: true; value: ValidatedDisputeInput }
  | { ok: false; error: string };

export function isKnownDisputeType(value: unknown): value is DisputeType {
  return typeof value === "string" && (DISPUTE_TYPES as readonly string[]).includes(value);
}

export function isKnownDisputeStatus(value: unknown): value is DisputeStatus {
  return typeof value === "string" && (DISPUTE_STATUSES as readonly string[]).includes(value);
}

export function isKnownDisputeCurrency(value: unknown): value is DisputeCurrency {
  return typeof value === "string" && (DISPUTE_CURRENCIES as readonly string[]).includes(value);
}

export function validateDisputeInput(input: DisputeValidationInput): DisputeValidationResult {
  if (!isKnownDisputeType(input.disputeType)) {
    return { ok: false, error: "Select a valid dispute type." };
  }

  // The server cleans invisible/control characters before checking lengths, so count the cleaned text here too.
  const reasonRaw = typeof input.reason === "string" ? input.reason : "";
  const reason = sanitizeCustomerText(reasonRaw, { multiline: true });
  if (reason.length < 5) {
    return { ok: false, error: "Enter a reason of at least 5 characters." };
  }
  if (reason.length > 1000 || reasonRaw.length > 1000 + RAW_TEXT_SLACK) {
    return { ok: false, error: "Reason must be 1000 characters or fewer." };
  }
  if (findUnsafeCustomerRequirement([reason])) {
    return { ok: false, error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE };
  }

  const statusRaw = input.status ?? "open";
  if (!isKnownDisputeStatus(statusRaw)) {
    return { ok: false, error: "Select a valid dispute status." };
  }

  const resolutionNoteInput = typeof input.resolutionNote === "string" ? input.resolutionNote : "";
  const resolutionNoteRaw = sanitizeCustomerText(resolutionNoteInput, { multiline: true });
  if (resolutionNoteRaw.length > 1000 || resolutionNoteInput.length > 1000 + RAW_TEXT_SLACK) {
    return { ok: false, error: "Resolution note must be 1000 characters or fewer." };
  }
  if (resolutionNoteRaw && findUnsafeCustomerRequirement([resolutionNoteRaw])) {
    return { ok: false, error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE };
  }

  const refundRefInput = typeof input.refundReference === "string" ? input.refundReference : "";
  const refundRefRaw = sanitizeCustomerText(refundRefInput);
  if (refundRefRaw.length > 120 || refundRefInput.length > 120 + RAW_TEXT_SLACK) {
    return { ok: false, error: "Refund reference must be 120 characters or fewer." };
  }
  if (refundRefRaw && findUnsafeCustomerRequirement([refundRefRaw])) {
    return { ok: false, error: UNSAFE_CUSTOMER_REQUIREMENT_MESSAGE };
  }

  let refundAmount: number | null = null;
  if (input.refundAmount !== null && input.refundAmount !== undefined) {
    if (typeof input.refundAmount !== "number" || !Number.isFinite(input.refundAmount) || input.refundAmount < 0) {
      return { ok: false, error: "Refund amount must be zero or greater." };
    }
    // Same upper bound as the server schema, so an oversized amount is caught before saving.
    if (input.refundAmount > MAX_DISPUTE_REFUND_AMOUNT) {
      return { ok: false, error: "Refund amount must be 10,000,000 or less." };
    }
    refundAmount = roundMoney2(input.refundAmount);
  }

  let refundCurrency: DisputeCurrency | null = null;
  if (input.refundCurrency !== null && input.refundCurrency !== undefined && input.refundCurrency !== "") {
    if (!isKnownDisputeCurrency(input.refundCurrency)) {
      return { ok: false, error: "Refund currency must be NPR, AUD, or USD." };
    }
    refundCurrency = input.refundCurrency;
  }

  return {
    ok: true,
    value: {
      disputeType: input.disputeType,
      reason,
      status: statusRaw,
      resolutionNote: resolutionNoteRaw || null,
      refundReference: refundRefRaw || null,
      refundAmount,
      refundCurrency,
    },
  };
}

const ALLOWED_DISPUTE_TRANSITIONS: Readonly<Record<DisputeStatus, readonly DisputeStatus[]>> = Object.freeze({
  open: ["open", "investigating", "resolved_refunded", "resolved_fulfilled", "rejected", "closed"],
  investigating: ["investigating", "resolved_refunded", "resolved_fulfilled", "rejected", "closed"],
  resolved_refunded: ["resolved_refunded", "investigating"],
  resolved_fulfilled: ["resolved_fulfilled", "investigating"],
  rejected: ["rejected", "investigating"],
  closed: ["closed", "investigating"],
});

export function canTransitionDisputeStatus(from: string, to: string): boolean {
  if (!isKnownDisputeStatus(from) || !isKnownDisputeStatus(to)) {
    return false;
  }
  return ALLOWED_DISPUTE_TRANSITIONS[from].includes(to);
}

export function getAllowedDisputeTransitions(from: string): readonly DisputeStatus[] {
  if (!isKnownDisputeStatus(from)) return [];
  return ALLOWED_DISPUTE_TRANSITIONS[from];
}

export function isResolvedDisputeStatus(status: DisputeStatus): boolean {
  return (
    status === "resolved_refunded" ||
    status === "resolved_fulfilled" ||
    status === "rejected" ||
    status === "closed"
  );
}

export function isMissingDisputesTableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err && typeof err.code === "string" ? err.code : "";
  if (code === "42P01" || code === "PGRST205") return true;
  const message = "message" in err && typeof err.message === "string" ? err.message.toLowerCase() : "";
  return (
    message.includes("order_disputes") &&
    (message.includes("does not exist") || message.includes("schema cache") || message.includes("could not find the table"))
  );
}
