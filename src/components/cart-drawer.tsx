import { Link } from "@tanstack/react-router";
import { ShoppingBag, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { SafeImage } from "@/components/safe-image";
import { Button } from "@/components/ui/button";
import { MAX_QTY, useCart } from "@/lib/cart";
import { formatMoney } from "@/lib/format";
import { cartCurrency, lineCurrency } from "@/lib/checkout-region";
import { MixedCartRecovery } from "@/components/mixed-cart-recovery";
import { GIFT_CARD_PRICE_DISCLOSURE, isGiftCardCategory } from "@/lib/gift-card-pricing";
import { cartRemoveFocusTarget, focusAfterCartRemove } from "@/lib/cart-remove-focus";

/** Tab stops inside the cart drawer (links, enabled buttons and fields, and explicit tabindex targets). */
const DRAWER_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CartDrawer() {
  const { lines, count, subtotalMinor, drawerOpen, setDrawerOpen, setQuantity, remove } = useCart();
  if (!drawerOpen) return null;

  return <OpenCartDrawer />;
}

function OpenCartDrawer() {
  const { lines, count, subtotalMinor, setDrawerOpen, setQuantity, remove } = useCart();
  const dialogRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // Removing a line unmounts its button; keep focus inside the drawer (next line, or Close cart when empty).
  const removeLine = (sku: string) => {
    const target = cartRemoveFocusTarget(lines.map((line) => line.sku), sku);
    remove(sku);
    focusAfterCartRemove(target, dialogRef.current, () =>
      dialogRef.current?.querySelector<HTMLElement>('[aria-label="Close cart"]') ?? dialogRef.current,
    );
  };
  useEffect(() => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    // Focus the first control (Close cart) rather than the dialog container, so the first Shift+Tab
    // starts from a known point inside the trap instead of stepping backwards out of the drawer.
    const firstControl = dialog?.querySelector<HTMLElement>(DRAWER_FOCUSABLE);
    (firstControl ?? dialog)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(DRAWER_FOCUSABLE));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) { event.preventDefault(); dialog.focus(); return; }
      const active = document.activeElement;
      // Focus on the dialog container itself, or anywhere outside the drawer, is pulled back inside.
      if (active === dialog || !active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    // Keep keyboard and screen-reader focus inside the modal drawer: make the rest of the page inert while it is open.
    const background = Array.from(document.body.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && !child.contains(dialog) && !child.hasAttribute("inert"),
    );
    for (const child of background) child.setAttribute("inert", "");
    // Lock background scrolling while the cart is open (wheel, touch and keyboard), then restore it on close
    // or when a link inside the drawer navigates away and the drawer unmounts.
    const body = document.body;
    const previousOverflow = body.style.overflow;
    const previousPaddingRight = body.style.paddingRight;
    const scrollbarGap = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (scrollbarGap > 0) {
      const currentPadding = Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${currentPadding + scrollbarGap}px`;
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPaddingRight;
      for (const child of background) child.removeAttribute("inert");
      returnFocusRef.current?.focus();
    };
  }, [setDrawerOpen]);

  return (
    <div className="fixed inset-0 z-50 bg-foreground/45" role="presentation" onClick={() => setDrawerOpen(false)}>
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col overflow-hidden rounded-t-lg bg-background p-4 md:left-auto md:top-0 md:h-full md:w-[420px] md:rounded-none"
        role="dialog"
        aria-modal="true"
        aria-label="Shopping cart"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold">Your cart ({count})</h2>
          <Button variant="ghost" size="icon" aria-label="Close cart" onClick={() => setDrawerOpen(false)}>
            <X className="size-5" />
          </Button>
        </div>

        {count ? (
          <>
            <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {lines.map((line) => (
                <li key={line.sku} className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
                  {line.image ? (
                    <SafeImage src={line.image} alt={line.productName} width={48} height={48} loading="lazy" decoding="async" className="size-12 shrink-0 rounded-md object-cover" fallback={<span aria-hidden="true" className="size-12 shrink-0 rounded-md bg-secondary" />} />
                  ) : (
                    <span aria-hidden="true" className="size-12 rounded-md bg-secondary" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-sm font-medium">{line.productName}</p>
                    <p className="text-xs text-muted-foreground">
                      {isGiftCardCategory(line.categorySlug) ? "Face value: " + line.variantName : line.variantName} · {isGiftCardCategory(line.categorySlug) ? "MTDGC price " + formatMoney(line.priceMinor, lineCurrency(line)) + " each" : formatMoney(line.priceMinor, lineCurrency(line))}
                    </p>
                    <p className="mt-1 font-display text-xs">Line total {formatMoney(line.priceMinor * line.quantity, lineCurrency(line))}</p>
                  </div>
                  <div className="flex w-full items-center justify-end gap-1 sm:w-auto">
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={`Reduce quantity of ${line.productName}`}
                      disabled={line.quantity <= 1}
                      onClick={() => setQuantity(line.sku, line.quantity - 1)}
                    >
                      −
                    </Button>
                    <span className="w-6 text-center font-display text-sm">{line.quantity}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={`Increase quantity of ${line.productName}`}
                      disabled={line.quantity >= MAX_QTY}
                      onClick={() => setQuantity(line.sku, line.quantity + 1)}
                    >
                      +
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${line.productName} from cart`}
                      data-cart-remove={line.sku}
                      onClick={() => removeLine(line.sku)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>

            <div className="shrink-0 bg-background">
            {cartCurrency(lines) === "mixed" ? (
              <MixedCartRecovery className="mt-4" />
            ) : (
              <div className="mt-5 flex items-center justify-between font-display">
                <span>Estimated total</span>
                <strong>{formatMoney(subtotalMinor, cartCurrency(lines))}</strong>
              </div>
            )}
            {lines.some((line) => isGiftCardCategory(line.categorySlug)) && <p className="mt-3 rounded-md bg-secondary p-3 text-xs text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
            <p className="mt-3 rounded-md bg-secondary p-3 text-xs text-muted-foreground">
              Check out on this site to get your order number and payment details, then upload your payment
              screenshot. We deliver once it is verified.
            </p>
            <Button asChild className="mt-3 w-full" size="lg" onClick={() => setDrawerOpen(false)}>
              <Link to="/checkout">Go to checkout</Link>
            </Button>
            <Button asChild variant="outline" className="mt-2 w-full" onClick={() => setDrawerOpen(false)}>
              <Link to="/cart">View full cart</Link>
            </Button>
            <Button asChild variant="ghost" className="mt-2 w-full" onClick={() => setDrawerOpen(false)}>
              <Link to="/catalog">Continue shopping</Link>
            </Button>
            </div>
          </>
        ) : (
          <div className="py-16 text-center">
            <ShoppingBag className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 font-display font-medium">Your MTDGC cart is empty</p>
            <p className="mt-1 text-sm text-muted-foreground">Add a product to start your order.</p>
            <Button asChild className="mt-4" onClick={() => setDrawerOpen(false)}>
              <Link to="/catalog">Browse the catalog</Link>
            </Button>
          </div>
        )}
      </aside>
    </div>
  );
}
