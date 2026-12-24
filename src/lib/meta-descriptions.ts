/** Meta descriptions that follow the PayID setting, so AUD payment is named only when PayID is live. */

export function faqMetaDescription(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Answers from MTDGC, Matrix Digital Goods & Commerce, on delivery times, NPR payment by QR or bank transfer, AUD payment by PayID, player IDs, gift card regions, refunds and account security."
    : "Answers from MTDGC, Matrix Digital Goods & Commerce, on delivery times, NPR payment, player IDs, gift card regions, refunds and account security.";
}

export function checkoutMetaDescription(payIdEnabled: boolean): string {
  return payIdEnabled
    ? "Place your MTDGC order, then pay NPR by QR or bank transfer or AUD by PayID, and upload your payment confirmation for verification."
    : "Place your MTDGC order, then pay by QR or bank transfer and upload your payment screenshot for verification.";
}
