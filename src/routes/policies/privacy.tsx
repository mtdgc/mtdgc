import { createFileRoute } from "@tanstack/react-router";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { SITE_URL, WHATSAPP_DISPLAY } from "@/lib/format";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";

export const Route = createFileRoute("/policies/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy policy | MTDGC" },
      { name: "description", content: "What MTDGC collects to process and deliver your orders, including payment confirmations, what is stored in your browser, which services process it, and how to ask about your data." },
      { property: "og:title", content: "Privacy policy | MTDGC" },
      { property: "og:description", content: "What MTDGC collects to process and deliver your orders, including payment confirmations, what is stored in your browser, which services process it, and how to ask about your data." },
      { name: "twitter:title", content: "Privacy policy | MTDGC"  },
      { name: "twitter:description", content: "What MTDGC collects to process and deliver your orders, including payment confirmations, what is stored in your browser, which services process it, and how to ask about your data."  },
      { property: "og:url", content: `${SITE_URL}/policies/privacy` },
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
    links: canonicalLinks(`${SITE_URL}/policies/privacy`),
    scripts: [
      pageLd("WebPage", "MTDGC Privacy policy", "/policies/privacy", "Privacy policy from MTDGC, the digital marketplace for Nepal and Australia."),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Policies", path: "/policies" }, { name: "Privacy policy", path: "/policies/privacy" }]),
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-3xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Policies", to: "/policies" }, { label: "Privacy policy" }]} />
        <PageHero eyebrow="MTDGC · Matrix Digital Goods & Commerce" title="Privacy policy" intro="What MTDGC collects to deliver an order, and how to ask about your data.">
          <p className="mt-2 text-xs text-muted-foreground">Last updated 1 December 2026</p>
        </PageHero>
        <div className="mt-6 space-y-4 text-sm text-foreground/80">
          <p>
            MTDGC collects only what is needed to fulfil an order: your name, the contact number or email you want us to
            reply on, and the account details the product requires, such as a player ID or an email address. For an
            Australia to Nepal gift order, we also store the recipient&apos;s name and contact, and any gift message you
            add, so the digital gift can be delivered.
          </p>
          <p>
            If you create an account, we also store your profile details and your order, wishlist and support history so
            you can see them when you sign in. Your account data is protected by access rules that limit it to you and
            to MTDGC staff accounts that need it to help you.
          </p>
          <p>
            We will never ask for your password, one-time code or payment PIN, and you should never send them to anyone
            claiming to represent us.
          </p>
          <p>
            We do not sell customer information. We share details with a supplier only where it is required to deliver
            the product you ordered.
          </p>
          <p>
            You can ask us to delete your account information at any time through the support page or on WhatsApp
            ({WHATSAPP_DISPLAY}).
          </p>
        </div>
        <div className="mt-8 space-y-6 text-sm text-foreground/80">
          <section aria-labelledby="privacy-payment">
            <h2 id="privacy-payment" className="font-display text-lg font-medium text-foreground">Payment confirmations</h2>
            <p className="mt-2">
              When you upload a payment confirmation on your order page, the screenshot is stored in a private storage
              bucket, not as a public file, and the transaction reference you enter is saved with your order. MTDGC
              staff can open them to check your payment. If you placed the order while signed in, the access rules also
              let your account read that proof.
            </p>
          </section>
          <section aria-labelledby="privacy-ip">
            <h2 id="privacy-ip" className="font-display text-lg font-medium text-foreground">Limiting repeated attempts</h2>
            <p className="mt-2">
              To limit repeated attempts to place orders, look up orders and upload payment confirmations, the site
              stores a one-way hash (SHA-256) of your IP address with the time of the attempt, not the IP address
              itself. If you sign in, our sign-in provider also records session details such as your IP address and
              browser type to keep the session secure.
            </p>
          </section>
          <section aria-labelledby="privacy-browser">
            <h2 id="privacy-browser" className="font-display text-lg font-medium text-foreground">Stored in your browser</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Your cart, in local storage, so it is still there when you come back.</li>
              <li>Details you type on a product page, such as a player ID, in local storage, so you do not have to type them again.</li>
              <li>Your checkout contact details, in session storage, until the order is placed.</li>
              <li>An order access key, in local and session storage, so this browser can open the order page after you order.</li>
              <li>A support request draft, in session storage, while you sign in.</li>
              <li>Your sign-in session, in local storage, if you sign in.</li>
            </ul>
            <p className="mt-2">MTDGC does not use advertising or analytics cookies.</p>
          </section>
          <section aria-labelledby="privacy-errors">
            <h2 id="privacy-errors" className="font-display text-lg font-medium text-foreground">Error reports</h2>
            <p className="mt-2">
              If something goes wrong in your browser, an error report is sent to Sentry so we can fix it. Reports
              contain technical details such as the error, the page address (which can include an order number) and your
              browser type, and a sample of visits includes page-load timing. The site does not turn on Sentry&apos;s
              option to attach personal details such as IP addresses or cookies.
            </p>
          </section>
          <section aria-labelledby="privacy-services">
            <h2 id="privacy-services" className="font-display text-lg font-medium text-foreground">Services that process your data</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Vercel hosts the website. Public pages are served from its edge network (currently Sydney), and order and other server requests run on Vercel servers in the United States (US East).</li>
              <li>Supabase provides the database, sign-in and file storage, in its Singapore region.</li>
              <li>Sentry receives error reports, in its United States data region.</li>
              <li>If you message us on WhatsApp, that conversation is handled by WhatsApp.</li>
            </ul>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
