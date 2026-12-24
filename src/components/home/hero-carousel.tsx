import { Link } from "@tanstack/react-router";
import useEmblaCarousel from "embla-carousel-react";
import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CodeRain } from "@/components/brand/code-rain";
import { Glyph } from "@/components/brand/glyph";
import { ProductArt } from "@/components/product-art";
import type { CatalogProduct } from "@/lib/catalog.functions";

import type { Slide } from "./hero-slides";

function SlideArt({ art, priority = false }: { art: CatalogProduct[]; priority?: boolean }) {
  if (!art.length) {
    return (
      <div
        aria-hidden="true"
        className="grid size-[88px] place-items-center rounded-[22px] border border-primary/25 bg-[#050d08] shadow-[0_12px_40px_-16px_rgba(54,245,147,0.3)] md:size-[124px] md:rounded-[30px]"
      >
        <Glyph className="size-[76px] md:size-[108px]" />
      </div>
    );
  }
  const rotations = ["-rotate-6", "rotate-3", "rotate-12"];
  return (
    <div aria-hidden="true" className="relative h-[110px] w-[112px] md:h-[200px] md:w-[220px]">
      {art.slice(0, 3).map((product, i) => (
        <div
          key={product.id}
          className={`absolute w-[78px] overflow-hidden rounded-xl border border-white/15 shadow-2xl shadow-black/60 md:w-[140px] ${rotations[i]}`}
          style={{ left: `${i * 18}%`, top: `${i * 8}%`, zIndex: 3 - i }}
        >
          <ProductArt product={product} sizes="140px" priority={priority && i === 0} eager={priority} />
        </div>
      ))}
    </div>
  );
}

export function HeroCarousel({ slides }: { slides: Slide[] }) {
  const [emblaRef, embla] = useEmblaCarousel({ loop: true, align: "start" });
  const [index, setIndex] = useState(0);
  // WCAG 2.2.2: autoplay pauses while the pointer is over the carousel or while focus is inside it.
  // Pointer and focus are tracked separately so moving the mouse away does not restart autoplay
  // while a keyboard user is still focused inside, and vice versa.
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [reduced, setReduced] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const paused = hovered || focusWithin;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(media.matches);
    // Follow changes made while the page is open (system setting toggled).
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const onSelect = useCallback(() => { if (embla) setIndex(embla.selectedScrollSnap()); }, [embla]);
  useEffect(() => {
    if (!embla) return;
    embla.on("select", onSelect);
    onSelect();
    return () => { embla.off("select", onSelect); };
  }, [embla, onSelect]);

  useEffect(() => {
    if (!embla || paused || slides.length < 2) return;
    if (reduced) return;
    const timer = window.setInterval(() => { if (!document.hidden) embla.scrollNext(); }, 6000);
    return () => window.clearInterval(timer);
  }, [embla, paused, reduced, slides.length]);

  return (
    <section
      ref={sectionRef}
      aria-roledescription="carousel"
      aria-label="Featured"
      data-hero-carousel=""
      className="relative min-w-0"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocusWithin(true)}
      onBlurCapture={(event) => {
        // Moving focus between controls inside the carousel keeps it paused.
        const next = event.relatedTarget as Node | null;
        if (next && sectionRef.current?.contains(next)) return;
        setFocusWithin(false);
      }}
    >
      <div ref={emblaRef} data-hero-viewport="" className="overflow-hidden rounded-2xl border border-border">
        <div data-hero-track="" className="flex">
          {slides.map((slide, i) => (
            <div
            key={slide.id}
            data-hero-slide=""
            className="min-w-0 flex-[0_0_100%]"
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${slides.length}`}
            // Slides scrolled out of view stay in the DOM for the slide animation; hide them from assistive
            // technology and make them inert so only the visible slide is read or activated.
            aria-hidden={i === index ? undefined : true}
            inert={i === index ? undefined : true}
          >
              <div data-hero-card="" className={`relative isolate flex h-[184px] items-center gap-3 overflow-hidden bg-gradient-to-br ${slide.tint} to-card px-5 md:h-[300px] md:px-10`}>
                <div className="matrix-grid absolute inset-0 -z-10 opacity-60" />
                <div className="relative z-10 min-w-0 flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary md:text-xs">{slide.eyebrow}</p>
                  <h2 className="mt-1.5 max-w-[15ch] font-display text-[20px] font-bold leading-[1.15] md:max-w-[18ch] md:text-[38px]">{slide.title}</h2>
                  <p data-hero-body="" className="mt-1.5 line-clamp-2 max-w-[34ch] text-[12px] text-foreground/70 md:mt-3 md:text-base">{slide.body}</p>
                  <Link
                    {...({ to: slide.to, search: slide.search ?? {}, params: slide.params ?? {} } as unknown as { to: "/" })}
                    tabIndex={i === index ? 0 : -1}
                    className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 font-display text-[13px] font-semibold text-primary-foreground md:mt-5 md:h-11 md:px-6 md:text-sm"
                  >
                    {slide.cta} <ArrowRight className="size-4" />
                  </Link>
                </div>
                {/* Tablets (md to lg): the carousel shares the row with the promo tiles, so the large art left the text
            column too narrow and the fixed-height card clipped the eyebrow, title and call to action. */}
        <div data-hero-art="" className="relative z-10 shrink-0 pr-1 md:pr-6 md:max-lg:hidden">
                  <SlideArt art={slide.art} priority={i === 0} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div aria-hidden="true" data-hero-decor="" className="pointer-events-none absolute inset-x-0 top-0 h-[184px] overflow-hidden rounded-2xl mix-blend-screen [mask-image:linear-gradient(to_left,black,transparent_75%)] md:h-[300px]">
        <CodeRain opacity={0.22} />
      </div>
      {slides.length > 1 && (
        <div className="mt-2.5 flex justify-center gap-1.5">
          {slides.map((slide, i) => (
            <button
              key={slide.id}
              type="button"
              aria-label={`Show slide ${i + 1}`}
              aria-current={i === index ? "true" : undefined}
              onClick={() => embla?.scrollTo(i)}
              className={`h-1.5 rounded-full transition-all ${i === index ? "w-5 bg-primary" : "w-1.5 bg-foreground/25"}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
