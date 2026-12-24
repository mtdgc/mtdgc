import { Link, useRouterState } from "@tanstack/react-router";
import { Home, LayoutGrid, PackageSearch, Search, ShoppingBag } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { useCart } from "@/lib/cart";

const item = "relative flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] text-foreground/75";

export function BottomNav() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { count, setDrawerOpen } = useCart();
  const searchLinkRef = useRef<HTMLAnchorElement>(null);
  // Runs after every render, because the router re-applies aria-current="page" whenever the link re-renders.
  useLayoutEffect(() => {
    if (pathname === "/catalog") searchLinkRef.current?.removeAttribute("aria-current");
  });
  if (pathname === "/checkout" || pathname.startsWith("/products/")) return null;
  const focusSearch = (event: React.MouseEvent) => {
    const input = document.getElementById("header-search-mobile") as HTMLInputElement | null;
    if (input) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      input.focus();
    }
  };
  return (
    <nav aria-label="Mobile navigation" className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden print:hidden">
      <Link to="/" aria-current={pathname === "/" ? "page" : undefined} className={item}><Home className="size-5" />Home</Link>
      <Link to="/categories" aria-current={pathname.startsWith("/categories") || pathname === "/catalog" ? "page" : undefined} className={item}><LayoutGrid className="size-5" />Categories</Link>
      {/* Search is a shortcut to the catalog search box, not a page of its own. Without this, the router also
          marked it as the current page on /catalog, so Categories and Search both announced "current page".
          The router always writes aria-current="page" on an active link, so it is removed from this link after render. */}
      <Link to="/catalog" onClick={focusSearch} ref={searchLinkRef} className={item}><Search className="size-5" />Search</Link>
      <Link to="/track-order" aria-current={pathname.startsWith("/track") || pathname.startsWith("/order") ? "page" : undefined} className={item}><PackageSearch className="size-5" />Orders</Link>
      <button type="button" className={item} aria-label={`Open cart, ${count} ${count === 1 ? "item" : "items"}`} onClick={() => setDrawerOpen(true)}>
        <ShoppingBag className="size-5" />Cart
        {count > 0 && <span className="absolute right-[22%] top-2 grid min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[9px] font-bold text-primary-foreground">{count}</span>}
      </button>
    </nav>
  );
}
