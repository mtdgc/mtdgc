import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Gamepad2, Gift, LayoutGrid, Menu, MessageCircle, MonitorCog, Pause, Play, Repeat, Search, ShoppingBag, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useCart } from "@/lib/cart";
import { SUPPORT_MESSAGE, whatsappLink } from "@/lib/format";
import { useLinkableGuides } from "@/lib/linkable-guides";
import { headerSearchQuery } from "@/lib/catalog-query";
import { isPayIdEnabled } from "@/lib/payments";
import { headerNotices } from "@/lib/trust-copy";

const CATEGORIES = [
  { slug: "game-top-ups", label: "Game top-ups", icon: Gamepad2 },
  { slug: "gift-cards", label: "Gift cards", icon: Gift },
  { slug: "subscriptions", label: "Subscriptions", icon: Repeat },
  { slug: "software", label: "Software", icon: MonitorCog },
];

const NAV = [
  { to: "/about", label: "About" },
  { to: "/how-it-works", label: "How it works" },
  { to: "/track-order", label: "Track order" },
  { to: "/support", label: "Support" },
] as const;

const NOTICES = headerNotices(isPayIdEnabled());

// The router treats a link with no search as active on every /catalog?... view, which marked "Full catalog"
// as the current page alongside the selected category. Match the search exactly for this link.
const FULL_CATALOG_ACTIVE = { exact: true } as const;

// WCAG 2.2.2: the rotating notice can be paused, pauses on hover or focus, and never rotates with reduced motion.
function Notices() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(media.matches);
    // Follow changes made while the page is open (system setting toggled).
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (reduced || paused || held) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % NOTICES.length), 5000);
    return () => window.clearInterval(timer);
  }, [reduced, paused, held]);
  return (
    <div
      className="bg-[oklch(0.1_0.01_160)] text-foreground/80 print:hidden"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div className="mx-auto flex min-h-11 max-w-6xl items-center gap-2 px-4">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
        <p key={index} className="notice-fade min-w-0 flex-1 truncate font-mono text-[10px] uppercase tracking-[0.08em]">{NOTICES[index]}</p>
        {!reduced && (
          <button
            type="button"
            aria-pressed={paused}
            aria-label={paused ? "Play notices" : "Pause notices"}
            onClick={() => setPaused((value) => !value)}
            className="grid size-11 shrink-0 place-items-center rounded text-foreground/80 hover:text-foreground"
          >
            {paused ? <Play className="size-3" aria-hidden="true" /> : <Pause className="size-3" aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  );
}

function HeaderSearch({ id, className = "" }: { id: string; className?: string }) {
  const navigate = useNavigate();
  const current = useRouterState({ select: (s) => (s.location.pathname === "/catalog" ? String((s.location.search as { q?: string }).q ?? "") : "") });
  const [query, setQuery] = useState(current);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setQuery(current), [current]);
  return (
    <form
      role="search"
      className={`flex h-11 items-center gap-2 rounded-xl border border-border bg-secondary px-3 focus-within:border-primary/60 ${className}`}
      onSubmit={(event) => {
        event.preventDefault();
        const q = headerSearchQuery(query);
        setQuery(q ?? "");
        void navigate({ to: "/catalog", search: { q } });
      }}
    >
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <label htmlFor={id} className="sr-only">Search MTDGC</label>
      <input
        ref={inputRef}
        id={id}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search games and gift cards"
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          aria-label="Clear search text"
          onClick={() => {
            setQuery("");
            inputRef.current?.focus();
          }}
          className="-mr-3 grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

export function SiteHeader() {
  const { count, setDrawerOpen } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const guides = useLinkableGuides();
  const wa = whatsappLink(SUPPORT_MESSAGE);

  return (
    <>
      <Notices />
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-xl print:hidden">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-1 px-2 md:h-16 md:gap-4 md:px-4">
          <Button ref={menuTriggerRef} variant="ghost" size="icon" className="md:hidden" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            <Menu className="size-5" />
          </Button>
          {/* Accessible name comes from the visible wordmark text, plus "home". Below 400px the decorative glyph is hidden so WhatsApp and the cart fit. */}
          <Link to="/" className="mr-auto inline-flex min-h-11 items-center md:mr-0 max-[399px]:[&_svg]:hidden">
            <Wordmark decorative />
            <span className="sr-only">, home</span>
          </Link>

          <HeaderSearch id="header-search-desktop" className="hidden max-w-md flex-1 md:flex" />

          <nav aria-label="Main" className="ml-auto hidden items-center gap-0.5 lg:flex">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="rounded-md px-3 py-2 font-display text-sm text-foreground/80 transition-colors hover:text-foreground"
                activeProps={{ className: "rounded-md px-3 py-2 font-display text-sm text-primary" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {wa && (
            <a
              href={wa}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-md px-1 text-foreground hover:bg-secondary md:ml-auto md:flex-row md:gap-1.5 md:px-2.5 lg:ml-0"
            >
              <MessageCircle className="size-5" aria-hidden="true" />
              <span className="text-[11px] font-medium leading-none md:font-display md:text-sm">WhatsApp</span>
              <span className="sr-only"> support (opens in a new tab)</span>
            </a>
          )}
          <Button asChild variant="ghost" size="icon" className="hidden md:inline-flex" aria-label="Your account">
            <Link to="/account"><UserRound className="size-5" /></Link>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label={`Open cart, ${count} ${count === 1 ? "item" : "items"}`}
            onClick={() => setDrawerOpen(true)}
          >
            <ShoppingBag className="size-5" />
            {count > 0 && (
              <span className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[9px] font-bold text-primary-foreground">
                {count}
              </span>
            )}
          </Button>
        </div>

        <div className="px-4 pb-2.5 md:hidden">
          <HeaderSearch id="header-search-mobile" />
        </div>

        <nav aria-label="Categories" className="hidden border-t border-border md:block">
          <div className="mx-auto flex h-11 max-w-6xl items-center gap-1 px-4">
            {CATEGORIES.map(({ slug, label, icon: Icon }) => (
              <Link
                key={slug}
                to="/catalog"
                search={{ category: slug }}
                className="inline-flex items-center gap-2 rounded-md px-3 py-1.5 font-display text-sm text-foreground/80 hover:bg-secondary hover:text-foreground"
              >
                <Icon className="size-4 text-primary" aria-hidden="true" />
                {label}
              </Link>
            ))}
            <Link to="/catalog" activeOptions={FULL_CATALOG_ACTIVE} className="ml-auto inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-[0.12em] text-primary hover:underline">
              <LayoutGrid className="size-3.5" aria-hidden="true" /> Full catalog
            </Link>
          </div>
        </nav>
      </header>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
            side="left"
            className="w-[86%] max-w-sm overflow-y-auto border-border bg-background p-0 [&>button]:hidden"
            // The menu is opened by a plain button, not a SheetTrigger, so return focus to that button on close (Escape or Close menu).
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              menuTriggerRef.current?.focus();
            }}
          >
          <div className="flex h-14 items-center justify-between border-b border-border px-4">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <span aria-hidden="true"><Wordmark decorative /></span>
            <Button variant="ghost" size="icon" aria-label="Close menu" onClick={() => setMenuOpen(false)}><X className="size-5" /></Button>
          </div>
          <div className="px-4 py-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Shop</p>
            <ul className="mt-2 space-y-1">
              {CATEGORIES.map(({ slug, label, icon: Icon }) => (
                <li key={slug}>
                  <Link to="/catalog" search={{ category: slug }} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-lg px-2 font-display text-[15px] hover:bg-secondary">
                    <span className="grid size-8 place-items-center rounded-lg border border-border bg-card text-primary"><Icon className="size-4" /></span>
                    {label}
                  </Link>
                </li>
              ))}
              <li>
                <Link to="/catalog" activeOptions={FULL_CATALOG_ACTIVE} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-lg px-2 font-display text-[15px] hover:bg-secondary">
                  <span className="grid size-8 place-items-center rounded-lg border border-border bg-card text-primary"><LayoutGrid className="size-4" /></span>
                  Full catalog
                </Link>
              </li>
            </ul>
            <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Guides</p>
            <ul className="mt-2 space-y-1">
              {guides.map((landing) => (
                <li key={landing.slug}>
                  <Link to="/guides/$slug" params={{ slug: landing.slug }} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center rounded-lg px-2 font-display text-[15px] hover:bg-secondary">
                    {landing.h1}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Help</p>
            <ul className="mt-2 space-y-1">
              {[...NAV, { to: "/faq", label: "FAQ" } as const, { to: "/account", label: "Your account" } as const].map((item) => (
                <li key={item.to}>
                  <Link to={item.to} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center rounded-lg px-2 font-display text-[15px] hover:bg-secondary">
                    {item.label}
                  </Link>
                </li>
              ))}
              {wa && (
                <li>
                  <a href={wa} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 rounded-lg px-2 font-display text-[15px] text-primary hover:bg-secondary">
                    <MessageCircle className="size-4" /> WhatsApp support
                  </a>
                </li>
              )}
            </ul>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

