import { adminOrderStatusLabel, isTerminalOrderStatus } from "@/lib/order-transitions";

/**
 * Statuses an admin should never set by accident: final statuses (cancelled, refunded) plus rejected,
 * which tells the customer their payment was refused.
 */
const DESTRUCTIVE_ORDER_STATUSES: ReadonlySet<string> = new Set(["cancelled", "refunded", "rejected"]);

/**
 * Confirmation text for admin actions that are hard or impossible to undo.
 * Returns null when the action is not destructive and can run without a prompt.
 * Messages stay plain ASCII so they read the same on every phone browser.
 */

const FINAL_ORDER_STATUS_EFFECT: Record<string, string> = {
  cancelled: "The order will be marked as cancelled",
  refunded: "The order will be marked as refunded",
  rejected: "The order will be marked as rejected",
};

/** Prompt before moving an order to cancelled, refunded, or rejected. Null for other statuses. */
export function orderStatusChangeConfirmMessage(orderLabel: string, from: string, to: string): string | null {
  if (from === to || !DESTRUCTIVE_ORDER_STATUSES.has(to)) return null;
  const effect = FINAL_ORDER_STATUS_EFFECT[to] ?? `The order will move to ${adminOrderStatusLabel(to)}`;
  const undo = isTerminalOrderStatus(to)
    ? "This is a final status and cannot be changed back here."
    : "Check this is intended before continuing.";
  return `Change order ${orderLabel} from ${adminOrderStatusLabel(from)} to ${adminOrderStatusLabel(to)}?\n\n${effect}. ${undo}`;
}

/** Prompt before rejecting a submitted payment proof. */
export function paymentRejectConfirmMessage(orderNumber: string, askNewProof: boolean): string {
  return askNewProof
    ? `Reject the payment proof for order ${orderNumber} and ask the customer for a new proof?\n\nThe order goes back to waiting for payment.`
    : `Reject the payment proof for order ${orderNumber}?\n\nThe order will be marked as rejected.`;
}

/** Prompt before archiving a product. */
export function productArchiveConfirmMessage(productName: string): string {
  return `Archive "${productName}"?\n\nIt will be unpublished and hidden from the shop.`;
}

/** Prompt before archiving a supplier. */
export function supplierArchiveConfirmMessage(supplierName: string): string {
  return `Archive supplier "${supplierName}"?\n\nIt will be marked as archived in the supplier register.`;
}
