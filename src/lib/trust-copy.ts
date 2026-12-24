/**
 * Shared public copy for the three market journeys, order tracking and refund review.
 * Every line follows the PayID setting so a page never says PayID is live when it is not,
 * and never says it is "coming soon" when it is live.
 * - Nepal domestic: NPR by QR code or bank transfer.
 * - Australia domestic and Australia to Nepal gift: AUD by PayID, only once PayID is enabled.
 * - The Australia to Nepal option is a digital gift only, never a money transfer or remittance.
 * - No delivery times, response times or support hours are stated.
 */

export const GIFT_NOT_REMITTANCE =
  "The Australia to Nepal option is for digital gifts only, such as a game top-up or gift card delivered to someone in Nepal. It is not a money transfer or remittance service.";

export type MarketJourneyCopy = { title: string; body: string };

/** The three checkout journeys, described for the current PayID setting. */
export function marketJourneyCopy(payIdEnabled: boolean): MarketJourneyCopy[] {
  return [
    {
      title: "Nepal (NPR)",
      body: "Order from Nepal and pay the NPR total by QR code or bank transfer.",
    },
    {
      title: "Australia (AUD)",
      body: payIdEnabled
        ? "Order from Australia and pay the AUD total by PayID from an Australian bank app. A listing priced in AUD can be ordered once it is open for orders."
        : "Australian products priced in AUD are paid by PayID once PayID opens. Until then, listings priced in NPR are paid in NPR.",
    },
    {
      title: "Australia to Nepal gift (AUD)",
      body: payIdEnabled
        ? "Pay in AUD by PayID from Australia to send a digital gift, such as a game top-up or gift card, to someone in Nepal. You add the recipient's name and a Nepal phone, WhatsApp or email contact at checkout."
        : "Sending a digital gift from Australia to someone in Nepal, paid in AUD by PayID, opens once PayID is live.",
    },
  ];
}

/** Price line for pages that used to call the A$ figure only an approximate conversion. */
export function marketPricingLine(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Nepal products are priced in Nepalese rupees (NPR). Australian products are priced in Australian dollars (AUD). Each order is paid in one currency, the one shown at checkout."
    : "Prices are in Nepalese rupees. Customers in Australia also see an approximate AUD conversion beside the NPR price so the amount is easy to read. The conversion is not a second price. The amount you pay is the NPR total at checkout.";
}

/** Short payment line for the buyer protection block. */
export function buyerPaymentLine(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Nepal orders are paid in NPR by QR code or bank transfer, and Australian orders are paid in AUD by PayID, using the details shown when you place the order."
    : "You pay in NPR by QR code or bank transfer using the details shown when you place the order.";
}

/** Home trust band point about currencies. */
export function currencyTrustPoint(payIdEnabled: boolean): { title: string; body: string } {
  return payIdEnabled
    ? { title: "Pay in NPR or AUD", body: "NPR orders by QR code or bank transfer. AUD orders by PayID." }
    : { title: "NPR, with an approximate A$ conversion", body: "You pay in rupees. Australian customers can read the approximate AUD conversion." };
}

/** Home hero price line under the H1. */
export function homePriceLine(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Nepal orders in NPR. Australian orders in AUD, paid by PayID."
    : "Prices in NPR, with an approximate AUD conversion.";
}

export const ORDER_TRACKING_TIMELINE =
  "After you look up an order, the page shows an order timeline: order placed, payment review, delivery in progress and delivered, with the time of each recorded step. A cancelled or refunded order shows that outcome instead.";

export const ORDER_RECEIPT_SUMMARY =
  "The same result includes an order receipt you can copy or print. It lists the order number, date, status, items, total and currency, and personal contact details are masked.";

export const REFUND_REVIEW_PROCESS =
  "To ask for a refund or report a problem with an order, contact support on the support page or on WhatsApp with your order number and a short description of what went wrong. Our team reviews the request against this refund policy and the payment and delivery records for that order, then tells you the outcome. You can check the order status at any time on the Track order page.";

export const REFUND_NO_CREDENTIALS =
  "Never include your password, one-time code (OTP) or payment PIN in a refund or support request. MTDGC never asks for them.";

/** Rotating header notices, following the PayID setting. */
export function headerNotices(payIdEnabled: boolean): string[] {
  return [
    "MTDGC · Matrix Digital Goods & Commerce",
    payIdEnabled
      ? "Nepal orders in NPR. Australian orders in AUD by PayID."
      : "Prices in NPR, with an approximate A$ conversion. You pay in NPR.",
    payIdEnabled
      ? "Pay by QR code, bank transfer or PayID. Delivered after payment is verified."
      : "Pay by QR code or bank transfer. Delivered after payment is verified.",
  ];
}

/** Short price sentence for list pages, following the PayID setting. */
export function listPriceSentence(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Nepal products are priced in NPR, and Australian products in AUD."
    : "Prices are in Nepalese rupees.";
}

/** Price clause for catalog and product list meta descriptions. */
export function listPriceMetaClause(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Nepal products are priced in NPR, and Australian products in AUD, paid by PayID."
    : "Prices in NPR, with an approximate AUD conversion.";
}
