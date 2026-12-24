/**
 * Order-state transition graph for the administrator status setter (`updateOrderStatus`).
 *
 * This module is pure and browser-safe: it performs no I/O and only decides whether a
 * manual admin status change is allowed. The customer proof upload (`submitPaymentProof`),
 * the Payments review (`reviewPayment`) and the unpaid-order expiry job keep their own
 * conditional status checks and are intentionally not routed through this graph.
 *
 * Status vocabulary comes from the database enum `public.order_status`
 * (13 values: pending, processing, paid, failed, cancelled, refunded, fulfilled,
 * completed, pending_payment, payment_submitted, verified, rejected, delivered).
 * The admin setter can only write the seven targets in ADMIN_SETTABLE_ORDER_STATUSES.
 *
 * Design rules (manual-payment digital goods):
 * - Payment verification happens only in Payments review (`payment_submitted` -> `verified`).
 *   The existing payment gate in `updateOrderStatus` already refuses `verified`,
 *   `processing` or `delivered` unless the order is already `verified`, `processing` or
 *   `delivered` with a reviewed, amount-matching verified proof. The graph therefore never
 *   offers those targets from an unverified state; the payment gate stays in place unchanged.
 * - Orders move forward only. Once verified, an order cannot go back to `paid` or `rejected`.
 * - An unpaid order (`pending`, `pending_payment`) cannot be `refunded`: no payment exists.
 * - After delivery (`delivered`, or the legacy aliases `fulfilled`/`completed`) the only
 *   further change is `refunded`.
 * - `cancelled` and `refunded` are terminal.
 * - Legacy `failed` is treated like `rejected`: it can be recovered to `paid`, cancelled or refunded.
 * - Legacy `fulfilled`/`completed` are treated like `delivered`.
 * - A same-status request is a no-op (see `isSameOrderStatus`), not a transition.
 */

/** Every value of the database enum `public.order_status`. */
export const ORDER_STATUSES = [
  "pending",
  "pending_payment",
  "payment_submitted",
  "paid",
  "verified",
  "processing",
  "delivered",
  "fulfilled",
  "completed",
  "rejected",
  "failed",
  "cancelled",
  "refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses the administrator status setter accepts (matches its server validator). */
export const ADMIN_SETTABLE_ORDER_STATUSES = ["paid", "verified", "rejected", "processing", "delivered", "cancelled", "refunded"] as const;
export type AdminSettableOrderStatus = (typeof ADMIN_SETTABLE_ORDER_STATUSES)[number];

/** Allowed next statuses for each current status. Same-status no-ops are not listed. */
export const ALLOWED_ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly AdminSettableOrderStatus[]>> = Object.freeze({
  pending: ["paid", "cancelled"],
  pending_payment: ["paid", "cancelled"],
  payment_submitted: ["paid", "rejected", "cancelled", "refunded"],
  paid: ["rejected", "cancelled", "refunded"],
  verified: ["processing", "delivered", "cancelled", "refunded"],
  processing: ["delivered", "cancelled", "refunded"],
  delivered: ["refunded"],
  fulfilled: ["refunded"],
  completed: ["refunded"],
  rejected: ["paid", "cancelled", "refunded"],
  failed: ["paid", "cancelled", "refunded"],
  cancelled: [],
  refunded: [],
});

export function isKnownOrderStatus(status: unknown): status is OrderStatus {
  return typeof status === "string" && (ORDER_STATUSES as readonly string[]).includes(status);
}

/**
 * Distinct, human-readable admin label for each of the 13 order statuses. Unlike the customer label,
 * admin labels keep legacy aliases apart (fulfilled and completed stay visible as their own states).
 */
export const ADMIN_ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = Object.freeze({
  pending: "Pending",
  pending_payment: "Pending payment",
  payment_submitted: "Payment submitted",
  paid: "Paid",
  verified: "Verified",
  processing: "Processing",
  delivered: "Delivered",
  fulfilled: "Fulfilled (legacy)",
  completed: "Completed (legacy)",
  rejected: "Rejected",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
});

/** Admin-facing label for an order status. Never returns raw snake_case. */
export function adminOrderStatusLabel(status: unknown): string {
  if (isKnownOrderStatus(status)) return ADMIN_ORDER_STATUS_LABELS[status];
  if (typeof status !== "string" || !status.trim()) return "Unknown";
  const words = status.trim().replaceAll("_", " ").replace(/\s+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function label(status: unknown): string {
  return adminOrderStatusLabel(status).toLowerCase();
}

/** True when the request does not change the status. */
export function isSameOrderStatus(from: string, to: string): boolean {
  return from === to;
}

/** Statuses the admin setter may move this order to. Unknown statuses return an empty list. */
export function getAllowedNextOrderStatuses(from: string): readonly AdminSettableOrderStatus[] {
  return isKnownOrderStatus(from) ? ALLOWED_ORDER_TRANSITIONS[from] : [];
}

/** True for a recognised status that has no further admin transitions (`cancelled`, `refunded`). */
export function isTerminalOrderStatus(status: string): boolean {
  return isKnownOrderStatus(status) && ALLOWED_ORDER_TRANSITIONS[status].length === 0;
}

/**
 * True when `from` -> `to` is an allowed change. A same-status request on a recognised
 * status returns true (no-op). Unknown statuses and unlisted changes return false.
 */
export function canTransitionOrderStatus(from: string, to: string): boolean {
  if (!isKnownOrderStatus(from) || !isKnownOrderStatus(to)) return false;
  if (isSameOrderStatus(from, to)) return true;
  return (ALLOWED_ORDER_TRANSITIONS[from] as readonly string[]).includes(to);
}

/** Plain-English reason a change is refused, or null when it is allowed (including a no-op). */
export function getOrderTransitionError(from: string, to: string): string | null {
  if (canTransitionOrderStatus(from, to)) return null;
  if (!isKnownOrderStatus(from)) {
    return `This order has an unrecognised status ("${label(from)}"), so its status cannot be changed here.`;
  }
  if (!isKnownOrderStatus(to)) {
    return `"${label(to)}" is not a recognised order status.`;
  }
  if (isTerminalOrderStatus(from)) {
    return `This order is ${label(from)}, which is final, so its status cannot be changed.`;
  }
  const next = ALLOWED_ORDER_TRANSITIONS[from].map(label).join(", ");
  return `An order that is ${label(from)} cannot be changed to ${label(to)}. Allowed next statuses: ${next}.`;
}

/** Throws a plain-English error when `from` -> `to` is not allowed. Same-status no-ops pass. */
export function assertValidOrderTransition(from: string, to: string): void {
  const error = getOrderTransitionError(from, to);
  if (error) throw new Error(error);
}
