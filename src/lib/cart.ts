import { createContext, useContext } from "react";
import type { CartLine } from "./cart-storage";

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
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  hydrated: boolean;
};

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
