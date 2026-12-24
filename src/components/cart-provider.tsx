import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  addCartLine,
  calculateCartTotals,
  CartContext,
  clearCartLines,
  isCartableLine,
  removeCartLine,
  setCartLineQuantity,
  type CartContextValue,
} from "@/lib/cart";
import { CART_STORAGE_KEY, parseStoredCart, readStoredCart, writeStoredCart, type CartLine } from "@/lib/cart-storage";


export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    // readStoredCart never throws, even when accessing localStorage is blocked.
    setLines(readStoredCart(() => window.localStorage));
    setHydrated(true);
  }, []);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== CART_STORAGE_KEY && event.key !== null) return;
      setLines(parseStoredCart(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    // storage can be unavailable or full in private or restricted modes; the in-memory cart still works
    writeStoredCart(() => window.localStorage, lines);
  }, [lines, hydrated]);

  const add = useCallback((line: Omit<CartLine, "quantity">, quantity = 1) => {
    if (!isCartableLine(line) || !Number.isFinite(quantity) || quantity <= 0) return;
    setLines((current) => addCartLine(current, line, quantity));
    setAnnouncement(`${line.productName} added to your cart.`);
  }, []);

  const setQuantity = useCallback((sku: string, quantity: number) => {
    setLines((current) => setCartLineQuantity(current, sku, quantity));
  }, []);

  const remove = useCallback((sku: string) => {
    setLines((current) => {
      const removed = current.find((item) => item.sku === sku);
      if (removed) setAnnouncement(`${removed.productName} removed from your cart.`);
      return removeCartLine(current, sku);
    });
  }, []);

  const updateFields = useCallback((sku: string, fields: Record<string, string>) => {
    setLines((current) => current.map((item) => (item.sku === sku ? { ...item, fields } : item)));
  }, []);

  const updateSnapshot = useCallback(
    (
      sku: string,
      snapshot: Pick<CartLine, "productName" | "variantName" | "priceMinor" | "image" | "categorySlug">,
    ) => {
      setLines((current) => current.map((item) => (item.sku === sku ? { ...item, ...snapshot } : item)));
    },
    [],
  );

  const clear = useCallback(() => setLines(clearCartLines()), []);

  const value = useMemo<CartContextValue>(() => {
    const { count, subtotalMinor } = calculateCartTotals(lines);
    return {
      lines,
      count,
      subtotalMinor,
      add,
      setQuantity,
      remove,
      updateFields,
      updateSnapshot,
      clear,
      drawerOpen,
      setDrawerOpen,
      hydrated,
    };
  }, [lines, add, setQuantity, remove, updateFields, updateSnapshot, clear, drawerOpen, hydrated]);

  return (
    <CartContext.Provider value={value}>
      {children}
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
    </CartContext.Provider>
  );
}
