import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CartContext, type CartContextValue } from "@/lib/cart";
import { MAX_QTY, parseStoredCart, type CartLine } from "@/lib/cart-storage";

const STORAGE_KEY = "mtdgc.cart.v1";

/** Sample and coming-soon items have no public price and can never sit in the cart. */
function cartable(line: Pick<CartLine, "productSlug" | "priceMinor">): boolean {
  return (
    typeof line.productSlug === "string" &&
    line.productSlug.trim().length > 0 &&
    !line.productSlug.startsWith("sample-") &&
    Number.isSafeInteger(line.priceMinor) &&
    line.priceMinor > 0
  );
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    try {
      setLines(parseStoredCart(window.localStorage.getItem(STORAGE_KEY)));
    } catch {
      // ignore unreadable storage
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      setLines(parseStoredCart(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // storage can be unavailable in private modes
    }
  }, [lines, hydrated]);

  const add = useCallback((line: Omit<CartLine, "quantity">, quantity = 1) => {
    if (!cartable(line)) return;
    setLines((current) => {
      const existing = current.find((item) => item.sku === line.sku);
      if (existing) {
        return current.map((item) =>
          item.sku === line.sku
            ? { ...item, ...line, quantity: Math.min(MAX_QTY, item.quantity + quantity) }
            : item,
        );
      }
      return [...current, { ...line, quantity: Math.min(MAX_QTY, quantity) }];
    });
    setAnnouncement(`${line.productName} added to your cart.`);
  }, []);

  const setQuantity = useCallback((sku: string, quantity: number) => {
    setLines((current) =>
      quantity <= 0
        ? current.filter((item) => item.sku !== sku)
        : current.map((item) => (item.sku === sku ? { ...item, quantity: Math.min(MAX_QTY, quantity) } : item)),
    );
  }, []);

  const remove = useCallback((sku: string) => {
    setLines((current) => {
      const removed = current.find((item) => item.sku === sku);
      if (removed) setAnnouncement(`${removed.productName} removed from your cart.`);
      return current.filter((item) => item.sku !== sku);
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

  const clear = useCallback(() => setLines([]), []);

  const value = useMemo<CartContextValue>(() => {
    const count = lines.reduce((sum, line) => sum + line.quantity, 0);
    const subtotalMinor = lines.reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);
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
