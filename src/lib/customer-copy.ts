import { payIdConfig } from "@/lib/payments";

/**
 * Shared customer-facing lines about payment, delivery and tracking.
 * Keep these true to what the site does today:
 * - No email is sent by the site (there is no mailer). Do not promise email.
 * - Live listings carry no numeric delivery time. Do not point at one.
 * - The order page shows status, items and total, and takes the payment upload. It does not show codes.
 * - How a gift card code reaches the customer is not defined in the product. Do not name a channel.
 * - NPR by QR code or bank transfer always works. PayID (AUD) works only when payIdConfig() says it is enabled;
 *   otherwise it is described as coming soon.
 */
export const DELIVERY_TIMING =
  "Delivery follows payment verification. If it is taking longer than expected, contact support with your order number.";

export const DELIVERY_RESULT =
  "Top-ups are credited to the player or account ID on your order. Gift cards are delivered after payment is verified. Your order page shows when the order is marked delivered. Contact support with your order number if you need help.";

export const PAYMENT_STEPS =
  "Place the order on this site. The order confirmation screen shows the QR code or bank details for the NPR total. Pay that amount, then upload your payment screenshot and transaction reference on your order page. Our team verifies the payment before delivery.";

/** Payment steps for the current PayID setting: NPR orders pay by QR or bank transfer, AUD orders by PayID. */
export function paymentSteps(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Place the order on this site. The order confirmation screen shows the QR code or bank details for an NPR order, or the PayID details for an AUD order. Pay the amount shown, then upload your payment screenshot and transaction reference on your order page. Our team verifies the payment before delivery."
    : PAYMENT_STEPS;
}

/** Short "how to pay and upload a screenshot" answer for the support page, following the PayID setting. */
export function paymentUploadAnswer(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Place your order on the site. Use the QR code or bank details for an NPR order, or the PayID details for an AUD order, shown when you place the order. Then upload the payment screenshot and transaction reference on your order page. If no payment details are shown, do not pay yet; contact support with your order number. Delivery follows payment verification."
    : "Place your order on the site. Use the QR or bank details shown when you place the order, then upload the payment screenshot and transaction reference on your order page. If no payment details are shown, do not pay yet; contact support with your order number. Delivery follows payment verification.";
}

/** PayID (AUD) is not open: the A$ figure is only an approximate conversion. */
export const AUD_PAYMENT_NOTE_COMING_SOON =
  "Paying in Australian dollars by PayID is coming soon and is not open yet. The A$ figure is an approximate conversion; you pay the NPR total.";

/** PayID (AUD) is live: Australian products can be paid in AUD by PayID. */
export const AUD_PAYMENT_NOTE_LIVE =
  "Australian products priced in Australian dollars (AUD) can be paid by PayID from an Australian bank app. Nepal products are paid in NPR by QR code or bank transfer.";

/** The AUD/PayID line that matches whether PayID is live (see payIdConfig in src/lib/payments.ts). */
export function audPaymentNote(payIdEnabled: boolean): string {
  return payIdEnabled ? AUD_PAYMENT_NOTE_LIVE : AUD_PAYMENT_NOTE_COMING_SOON;
}

/** Kept for existing imports: the line for the current PayID setting. */
export const AUD_PAYMENT_NOTE = audPaymentNote(payIdConfig().enabled);

/** Short PayID status line used in the payments row and terms. */
export function payIdStatusLine(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Australian orders in AUD are paid by PayID."
    : "PayID (AUD) is coming soon.";
}

export const ORDER_PAGE_SCOPE =
  "Your order page shows the order status, the items and the total, and is where you upload your payment confirmation.";

export const MISSING_PAYMENT_DETAILS =
  "Payment details are not shown here right now. Do not pay yet: contact support with your order number and we will confirm how to pay.";

export const CREDENTIAL_LINE = "MTDGC never asks for your password, one-time code (OTP), PIN or bank login.";
