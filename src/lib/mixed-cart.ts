import { lineCurrency } from "@/lib/checkout-region";
import type { PaymentCurrency } from "@/lib/payments";

type CurrencyLine = { currency?: string | undefined; priceMinor: number; quantity: number };

export type CurrencySubtotal = {
  currency: PaymentCurrency;
  /** Number of items (sum of quantities) priced in this currency. */
  count: number;
  /** Subtotal in this currency's minor units (paisa for NPR, cents for AUD). */
  subtotalMinor: number;
};

export const MIXED_CART_HEADING = "Your cart has Nepal (NPR) and Australia (AUD) items";

export const MIXED_CART_EXPLANATION =
  "One order is paid in one currency, so these items cannot be checked out together. Keep one region's items to continue now. The other region's items are removed from your cart, and you can order them separately afterwards.";

/** Label for the one-tap button that keeps only one currency's items. */
export function keepCurrencyLabel(currency: PaymentCurrency): string {
  return currency === "AUD" ? "Keep Australia (AUD) items" : "Keep Nepal (NPR) items";
}

/** Region name used in the per-currency breakdown. */
export function currencyRegionLabel(currency: PaymentCurrency): string {
  return currency === "AUD" ? "Australia (AUD)" : "Nepal (NPR)";
}

function safeLineTotal(line: CurrencyLine): number {
  if (!Number.isSafeInteger(line.priceMinor) || line.priceMinor <= 0) return 0;
  if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) return 0;
  const total = line.priceMinor * line.quantity;
  return Number.isSafeInteger(total) ? total : 0;
}

/**
 * Per-currency item counts and subtotals. Amounts in different currencies are never added together,
 * so a mixed cart can show "Nepal (NPR): Rs 155" and "Australia (AUD): A$40.00" instead of one wrong total.
 */
export function cartCurrencyBreakdown(lines: readonly CurrencyLine[]): CurrencySubtotal[] {
  const groups = new Map<PaymentCurrency, CurrencySubtotal>();
  for (const currency of ["NPR", "AUD"] as const) {
    if (lines.some((line) => lineCurrency(line) === currency)) {
      groups.set(currency, { currency, count: 0, subtotalMinor: 0 });
    }
  }
  for (const line of lines) {
    const group = groups.get(lineCurrency(line));
    if (!group) continue;
    const total = safeLineTotal(line);
    if (!total) continue;
    group.count += line.quantity;
    if (Number.isSafeInteger(group.subtotalMinor + total)) group.subtotalMinor += total;
  }
  return [...groups.values()];
}

/** The cart with only the items priced in the chosen currency kept. */
export function keepLinesInCurrency<T extends { currency?: string | undefined }>(
  lines: readonly T[],
  currency: PaymentCurrency,
): T[] {
  return lines.filter((line) => lineCurrency(line) === currency);
}
