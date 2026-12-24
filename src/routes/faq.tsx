import { createFileRoute, Link } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { AccordionList } from "@/components/sections/accordion-list";
import { PageHero } from "@/components/sections/page-hero";
import { HelpCircle } from "lucide-react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks, serializeJsonLd } from "@/lib/seo";
import { AUD_PAYMENT_NOTE, DELIVERY_RESULT, DELIVERY_TIMING, paymentSteps } from "@/lib/customer-copy";
import { isPayIdEnabled } from "@/lib/payments";
import { faqMetaDescription } from "@/lib/meta-descriptions";
import { GIFT_NOT_REMITTANCE, marketJourneyCopy, ORDER_RECEIPT_SUMMARY, ORDER_TRACKING_TIMELINE } from "@/lib/trust-copy";

const FAQS: [string, string][] = [
  [
    "How long does delivery take?",
    DELIVERY_TIMING,
  ],
  [
    "What details do you need from me?",
    "The product page lists the details needed for your order. Game top-ups need the player details requested on that listing, such as a player ID. Gift cards ask for an email address. Please check those details before ordering.",
  ],
  [
    "How do I pay?",
    `${paymentSteps(isPayIdEnabled())} No card payments are taken on this site. ${AUD_PAYMENT_NOTE}`,
  ],
  [
    "What order options are there?",
    `${marketJourneyCopy(isPayIdEnabled()).map((journey) => `${journey.title}: ${journey.body}`).join(" ")} ${GIFT_NOT_REMITTANCE}`,
  ],
  [
    "How do I track my order and get a receipt?",
    `Open the Track order page and enter your order number with the email or phone number used on the order. ${ORDER_TRACKING_TIMELINE} ${ORDER_RECEIPT_SUMMARY}`,
  ],
  [
    "How do I receive what I ordered?",
    DELIVERY_RESULT,
  ],
  [
    "Can I order a subscription or software?",
    "Not yet. Subscription and software listings are labelled coming soon and cannot be ordered, so nothing renews or charges you.",
  ],
  [
    "What if a delivered top-up or code does not work?",
    "Check the region and the details on your order, then contact support with your order number and any error message. Replacements and refunds follow our refund policy.",
  ],
  [
    "Why does region matter for gift cards?",
    "Gift cards and wallet codes work in the store region stated on the listing. Check that it matches your account before ordering. If you are unsure, contact support before paying.",
  ],
  [
    "Can I get a refund?",
    "Please contact support before delivery if you need to cancel an order. Codes that have been revealed and top-ups that have been credited cannot be reversed. To ask for a refund, contact support or WhatsApp with your order number. Our team reviews the request against the refund policy and the payment and delivery records for that order, then tells you the outcome.",
  ],
  [
    "Do I need an account?",
    "No. You can order as a guest. An account is useful if you want your order history, wishlist and support requests in one place.",
  ],
  [
    "Will MTDGC ever ask for my password or OTP?",
    "No. You should keep your password, one-time codes and payment PIN private. If anyone asks for them while claiming to be MTDGC, contact us through the support page before continuing.",
  ],
];

export const Route = createFileRoute("/faq")({
  head: () => ({
    meta: [
      { title: "Frequently asked questions | MTDGC" },
      {
        name: "description",
        content:
          faqMetaDescription(isPayIdEnabled()),
      },
      { property: "og:title", content: "Frequently asked questions | MTDGC" },
      { property: "og:description", content:
          faqMetaDescription(isPayIdEnabled()),
      },
      { name: "twitter:title", content: "Frequently asked questions | MTDGC" },
      { name: "twitter:description", content: faqMetaDescription(isPayIdEnabled()) },
      { property: "og:url", content: `${SITE_URL}/faq` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
    ],
    links: canonicalLinks(`${SITE_URL}/faq`),
    scripts: [
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "FAQ", path: "/faq" }]),
      {
        type: "application/ld+json",
        children: serializeJsonLd({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: FAQS.map(([question, answer]) => ({
            "@type": "Question",
            name: question,
            acceptedAnswer: { "@type": "Answer", text: answer },
          })),
        }),
      },
    ],
  }),
  component: FaqPage,
});

function FaqPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "FAQ" }]} />
        <PageHero
          variant="icon"
          icon={HelpCircle}
          eyebrow="Help"
          title="Frequently asked questions"
          intro="The questions our customers ask most often, answered plainly. Tap a question to open it."
        />

        <AccordionList
          className="mt-8"
          headingLevel={2}
          defaultOpen={[0]}
          items={FAQS.map(([question, answer]) => ({ id: question, title: question, content: <p>{answer}</p> }))}
        />

        <p className="mt-8 text-sm">
          Still stuck? Visit <Link to="/support" className="inline-flex min-h-11 items-center text-primary">support</Link> or read{" "}
          <Link to="/how-it-works" className="inline-flex min-h-11 items-center text-primary">how ordering works</Link>.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
