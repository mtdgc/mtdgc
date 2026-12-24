import type { CatalogProduct } from "@/lib/catalog.functions";
import { isPurchasable } from "@/lib/product-availability";

export type Slide = {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  cta: string;
  to: string;
  search?: Record<string, string>;
  params?: Record<string, string>;
  art: CatalogProduct[];
  tint: string;
};

/** Builds slides only from products that exist and can be ordered today. */
export function buildSlides(products: CatalogProduct[], payIdEnabled = false): Slide[] {
  const live = products.filter((p) => isPurchasable(p));
  const bySlug = (slug: string) => live.find((p) => p.slug === slug);
  const inCategory = (slug: string) => live.filter((p) => p.category?.slug === slug);
  const slides: Slide[] = [];

  const topUps = inCategory("game-top-ups");
  if (topUps.length) {
    slides.push({
      id: "top-ups",
      eyebrow: "Game top-ups",
      title: "Game top-ups, credited to your ID",
      body: `${topUps.slice(0, 3).map((p) => p.name.replace(/ (UC|Diamonds|Passes)$/, "")).join(", ")}${topUps.length > 3 ? " and more" : ""}. ${payIdEnabled ? "Nepal products in NPR, Australian products in AUD." : "Priced in NPR, with an approximate A$ conversion."}`,
      cta: "Shop top-ups",
      to: "/catalog",
      search: { category: "game-top-ups" },
      art: topUps.slice(0, 3),
      tint: "from-[#0b2a18]",
    });
  }
  const netflix = bySlug("netflix-subscription");
  if (netflix) {
    slides.push({
      id: "netflix",
      eyebrow: "Subscriptions",
      title: netflix.currency === "AUD" ? "Netflix plans, paid in Australian dollars" : "Netflix plans, paid in rupees",
      body: "Pick a plan length and check out. We deliver once your payment is verified.",
      cta: "See plans",
      to: "/products/$slug",
      params: { slug: netflix.slug },
      art: [netflix],
      tint: "from-[#2a0b0e]",
    });
  }
  const giftCards = inCategory("gift-cards");
  if (giftCards.length) {
    slides.push({
      id: "gift-cards",
      eyebrow: "Gift cards",
      title: "Gift cards for the games you play",
      body: `${giftCards.slice(0, 2).map((p) => p.name).join(" and ")}, delivered digitally.`,
      cta: "Shop gift cards",
      to: "/catalog",
      search: { category: "gift-cards" },
      art: giftCards.slice(0, 2),
      tint: "from-[#0b1a2a]",
    });
  }
  slides.push({
    id: "track",
    eyebrow: "Order tracking",
    title: "Check your order status",
    body: "Enter your order number and the email or phone from checkout to see where your order is.",
    cta: "Track an order",
    to: "/track-order",
    art: [],
    tint: "from-[#0b2420]",
  });
  return slides;
}
