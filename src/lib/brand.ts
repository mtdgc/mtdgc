import { SITE_URL, WHATSAPP_NUMBER } from "@/lib/format";
import { payIdConfig } from "@/lib/payments";

/** Confirmed from the wordmark, footer, README and master plan. */
export const BRAND_NAME = "MTDGC";
export const BRAND_FULL_NAME = "Matrix Digital Goods & Commerce";
export const BRAND_TAGLINE = "Game top-ups and gift cards for Nepal and Australia.";

const BRAND_DESCRIPTION_GUIDE =
  "MTDGC (Matrix Digital Goods & Commerce) sells game top-ups and gift cards online for Nepal and Australia. Prices are in NPR, with an approximate AUD conversion. You order on this site and receive your item after payment is verified. Other listings are labelled coming soon until they open for orders.";

const BRAND_DESCRIPTION_PAYID =
  "MTDGC (Matrix Digital Goods & Commerce) sells game top-ups and gift cards online for Nepal and Australia. Nepal orders are paid in NPR, and Australian orders in AUD by PayID. You order on this site and receive your item after payment is verified. Other listings are labelled coming soon until they open for orders.";

/** Brand description that matches the PayID setting: AUD is shown as an approximate conversion while PayID is off. */
export function brandDescription(payIdEnabled: boolean): string {
  return payIdEnabled ? BRAND_DESCRIPTION_PAYID : BRAND_DESCRIPTION_GUIDE;
}

export const BRAND_DESCRIPTION = brandDescription(payIdConfig().enabled);

export const RESELLER_NOTICE =
  "Brand names and logos appear only to identify the product being sold. Trademarks belong to their owners. MTDGC is an independent reseller and is not affiliated with or endorsed by these brands.";

export const LOGO_ALT = "MTDGC logo, Matrix Digital Goods & Commerce";

export function organizationJson() {
  return {
    "@type": "Organization",
    name: BRAND_NAME,
    legalName: BRAND_FULL_NAME,
    alternateName: [BRAND_FULL_NAME, "Matrix Digital Goods and Commerce"],
    url: `${SITE_URL}/`,
    logo: `${SITE_URL}/icon-512.png`,
    image: `${SITE_URL}/og/mtdgc.png`,
    description: BRAND_DESCRIPTION,
    areaServed: [
      { "@type": "Country", name: "Nepal" },
      { "@type": "Country", name: "Australia" },
    ],
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      telephone: `+${WHATSAPP_NUMBER}`,
      url: `${SITE_URL}/support`,
      availableLanguage: ["English"],
      areaServed: ["NP", "AU"],
    },
  };
}

export function websiteJson() {
  return {
    "@type": "WebSite",
    name: BRAND_NAME,
    alternateName: BRAND_FULL_NAME,
    url: `${SITE_URL}/`,
    description: BRAND_DESCRIPTION,
    inLanguage: ["en-NP", "en-AU"],
    publisher: { "@type": "Organization", name: BRAND_NAME, legalName: BRAND_FULL_NAME },
    potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_URL}/catalog?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };
}
