import { createContext, useContext } from "react";
import { MAX_CART_LINES, MAX_QTY, type CartLine } from "./cart-storage";
import type { PaymentCurrency } from "@/lib/payments";

export { MAX_QTY } from "./cart-storage";
export type { CartLine } from "./cart-storage";

export type CartContextValue = {
  lines: CartLine[];
  count: number;
  subtotalMinor: number;
  add: (line: Omit<CartLine, "quantity">, quantity?: number) => void;
  setQuantity: (sku: string, quantity: number) => void;
  remove: (sku: string) => void;
  updateFields: (sku: string, fields: Record<string, string>) => void;
  updateSnapshot: (sku: string, snapshot: Pick<CartLine, "productName" | "variantName" | "priceMinor" | "image" | "categorySlug">) => void;
  clear: () => void;
  /** Mixed-cart recovery: keep only the items priced in one currency. */
  keepCurrency: (currency: PaymentCurrency) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  hydrated: boolean;
};

/** Sample and coming-soon items have no public price and can never sit in the cart. */
export function isCartableLine(line: Pick<CartLine, "productSlug" | "priceMinor">): boolean {
  return (
    typeof line.productSlug === "string" &&
    line.productSlug.trim().length > 0 &&
    !line.productSlug.startsWith("sample-") &&
    Number.isSafeInteger(line.priceMinor) &&
    line.priceMinor > 0
  );
}

export function addCartLine(
  current: CartLine[],
  line: Omit<CartLine, "quantity">,
  quantity = 1,
): CartLine[] {
  if (!isCartableLine(line) || !Number.isFinite(quantity) || quantity <= 0) return current;
  const safeQty = Math.min(MAX_QTY, Math.floor(quantity));
  if (safeQty <= 0) return current;
  const existing = current.find((item) => item.sku === line.sku);
  if (existing) {
    return current.map((item) =>
      item.sku === line.sku
        ? { ...item, ...line, quantity: Math.min(MAX_QTY, item.quantity + safeQty) }
        : item,
    );
  }
  // Never grow past the number of distinct items one order (and a restored cart) can hold.
  if (current.length >= MAX_CART_LINES) return current;
  return [...current, { ...line, quantity: safeQty }];
}

export function setCartLineQuantity(current: CartLine[], sku: string, quantity: number): CartLine[] {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return current.filter((item) => item.sku !== sku);
  }
  const safeQty = Math.min(MAX_QTY, Math.floor(quantity));
  if (safeQty <= 0) return current.filter((item) => item.sku !== sku);
  return current.map((item) => (item.sku === sku ? { ...item, quantity: safeQty } : item));
}

export function removeCartLine(current: CartLine[], sku: string): CartLine[] {
  return current.filter((item) => item.sku !== sku);
}

export function clearCartLines(): CartLine[] {
  return [];
}

/**
 * Cart count and subtotal in integer minor units (paisa or cents), matching the server order total
 * (sum of unit_price_minor * quantity). Lines whose price or quantity is not a positive safe integer
 * are skipped so one damaged in-memory line can never turn the subtotal into NaN or a negative amount.
 */
export function calculateCartTotals(lines: CartLine[]): { count: number; subtotalMinor: number } {
  let count = 0;
  let subtotalMinor = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.priceMinor) || line.priceMinor <= 0) continue;
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) continue;
    const lineTotal = line.priceMinor * line.quantity;
    if (!Number.isSafeInteger(subtotalMinor + lineTotal)) continue;
    count += line.quantity;
    subtotalMinor += lineTotal;
  }
  return { count, subtotalMinor };
}

export const CartContext = createContext<CartContextValue | null>(null);

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used inside CartProvider");
  return context;
}

export function buildOrderMessage(lines: CartLine[], subtotalMinor: number, extra?: string[]): string {
  const rows = lines.map(
    (line) =>
      `${line.quantity} x ${line.productName} - ${line.variantName} (Rs ${((line.priceMinor * line.quantity) / 100).toLocaleString()})`,
  );
  return [
    "Hello MTDGC, I would like to place this order:",
    "",
    ...rows,
    ...(extra?.length ? ["", ...extra] : []),
    "",
    `Estimated total: Rs ${(subtotalMinor / 100).toLocaleString()}`,
    "Please confirm availability and payment instructions.",
  ].join("\n");
}
