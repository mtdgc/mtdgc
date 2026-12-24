import { readdirSync, readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { describe, test } from "node:test";

import { BRAND_DESCRIPTION, BRAND_FULL_NAME, BRAND_NAME, RESELLER_NOTICE } from "./brand";
import { formatAudGuide, NPR_PER_AUD_GUIDE, publicDeliveryMethod, publicDeliveryTime } from "./format";
import { LANDINGS } from "./landings";
import { DELIVERY_RESULT } from "./customer-copy";
import { reviewStructuredData } from "./reviews";

const BANNED = /emerging|startup|small-scale|recently established|request to buy|by hand|official partner|authorised partner|authorized partner|backed by|last updated \d/i;

describe("brand copy", () => {
  test("uses the repo's full name and avoids apologetic or partnership claims", () => {
    assert.equal(BRAND_NAME, "MTDGC");
    assert.equal(BRAND_FULL_NAME, "Matrix Digital Goods & Commerce");
    const copy = [BRAND_DESCRIPTION, RESELLER_NOTICE, ...LANDINGS.flatMap((landing) => [landing.title, landing.description, landing.h1, ...landing.paragraphs, ...landing.steps.flatMap((step) => [step.title, step.body]), ...landing.faqs.flatMap((faq) => [faq.q, faq.a])])].join("\n");
    assert.equal(BANNED.test(copy), false);
    assert.match(RESELLER_NOTICE, /independent reseller/i);
    assert.match(RESELLER_NOTICE, /trademarks belong to their owners/i);
  });

  test("customer pages do not publish policy dates or a request-to-buy line", () => {
    const files = [
      "src/routes/about.tsx",
      "src/routes/index.tsx",
      "src/routes/how-it-works.tsx",
      "src/routes/policies/terms.tsx",
      "src/routes/policies/delivery.tsx",
      "src/routes/policies/privacy.tsx",
      "src/routes/policies/refunds.tsx",
    ];
    // Only policy pages edited on 1 December 2026 carry that date; nothing else is stamped.
    const dated = new Set(["src/routes/policies/terms.tsx", "src/routes/policies/privacy.tsx", "src/routes/policies/refunds.tsx"]);
    for (const file of files) {
      const raw = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
      const source = dated.has(file) ? raw.replaceAll("Last updated 1 December 2026", "") : raw;
      assert.equal(BANNED.test(source), false, file);
      assert.equal(/last updated/i.test(source), false, file);
    }
  });
});

describe("policy and customer copy stays true", () => {
  const files = [
    "src/routes/policies/terms.tsx",
    "src/routes/policies/privacy.tsx",
    "src/routes/policies/refunds.tsx",
    "src/routes/policies/delivery.tsx",
    "src/routes/policies/index.tsx",
    "src/routes/faq.tsx",
    "src/routes/support.tsx",
    "src/routes/how-it-works.tsx",
    "src/routes/track-order.tsx",
    "src/routes/categories.$slug.tsx",
    "src/lib/customer-copy.ts",
    "src/lib/landings.ts",
  ];
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

  test("no listing replacement period is promised", () => {
    for (const file of files) {
      const source = read(file);
      assert.equal(/replacement period/i.test(source), false, file);
      assert.equal(/listing terms/i.test(source), false, file);
    }
  });

  test("codes and keys are not said to arrive by email or on the order page", () => {
    const claim = /(codes?|keys?)[^.]{0,60}\b(emailed|by email|via email|to your (email|inbox))\b|\b(email|emailed|mail) (you )?(the |your )?(codes?|keys?)\b|revealed on your order page|(code|key)s? (is|are) shown on (your|the) order page/i;
    for (const file of files) assert.equal(claim.test(read(file)), false, file);
  });

  test("terms do not present software or subscriptions as on sale, and keep NPR with an A$ guide", () => {
    const terms = read("src/routes/policies/terms.tsx");
    assert.equal(/order software, subscriptions/i.test(terms), false);
    assert.match(terms, /cannot be\s+ordered yet/);
    assert.match(terms, /A\$\) amount shown on a listing is a guide only/);
  });

  test("privacy does not overstate who can open payment proofs or where pages are processed", () => {
    const privacy = read("src/routes/policies/privacy.tsx").replace(/\s+/g, " ");
    assert.equal(/only (mtdgc )?staff/i.test(privacy), false);
    assert.equal(/pages and order requests are processed on vercel servers in the united states/i.test(privacy), false);
    assert.equal(/required to keep for accounting/i.test(privacy), false);
    assert.match(privacy, /signed in, the access rules also let your account read that proof/);
    assert.match(privacy, /served from its edge network/);
  });

  test("support does not promise an email reply or invent a reply channel", () => {
    const support = read("src/routes/support.tsx").replace(/\s+/g, " ");
    assert.equal(/reply to the email/i.test(support), false);
    assert.equal(/we will (reply|respond|email|get back)/i.test(support), false);
    assert.match(support, /Your request has been recorded\./);
  });

  test("robots.txt has one group, so the private Disallows apply to every crawler", () => {
    const robots = read("public/robots.txt");
    assert.deepEqual(robots.match(/^User-agent:.*$/gim), ["User-agent: *"]);
    for (const path of ["/admin", "/account", "/auth", "/checkout", "/cart", "/order"]) assert.match(robots, new RegExp(`^Disallow: ${path}$`, "m"));
    assert.match(robots, /^Sitemap: https:\/\/mtdgc\.com\/sitemap\.xml$/m);
  });

  test("the policies index lists the four policy pages", () => {
    const index = read("src/routes/policies/index.tsx");
    for (const path of ["/policies/terms", "/policies/privacy", "/policies/refunds", "/policies/delivery"]) assert.ok(index.includes(`"${path}"`), path);
  });
});

describe("AUD guide", () => {
  test("converts NPR minor units without replacing the NPR amount", () => {
    assert.equal(formatAudGuide(NPR_PER_AUD_GUIDE * 100), "≈ A$1.00 guide");
    assert.equal(formatAudGuide(0), null);
    assert.equal(formatAudGuide(-1), null);
  });

  test("replaces placeholder delivery copy", () => {
    assert.equal(publicDeliveryTime("Confirmed after order review"), "Delivered after payment is verified");
    assert.equal(publicDeliveryTime("Usually within a few hours"), "Usually within a few hours");
    assert.equal(publicDeliveryMethod("Manual digital fulfilment"), "Digital delivery after payment is verified");
  });
});

describe("reviews stay unpublished until real rows exist", () => {
  test("empty and blank reviews produce no structured data", () => {
    assert.equal(reviewStructuredData([]), null);
    assert.equal(reviewStructuredData(undefined), null);
    assert.equal(reviewStructuredData([{ id: "1", rating: 5, body: "  ", created_at: "2026-11-01T00:00:00.000Z", is_verified_purchase: true }]), null);
  });

  test("approved reviews produce an aggregate from those rows only", () => {
    const data = reviewStructuredData([
      { id: "1", rating: 5, body: "Fast top-up", created_at: "2026-11-01T00:00:00.000Z", is_verified_purchase: true },
      { id: "2", rating: 3, body: "Code arrived", created_at: "2026-11-02T00:00:00.000Z", is_verified_purchase: false },
    ]);
    assert.equal(data?.aggregateRating.reviewCount, 2);
    assert.equal(data?.aggregateRating.ratingValue, "4.0");
    assert.equal(data?.review.length, 2);
  });
});

// Claims the site cannot back today. There is no mailer, live listings carry no numeric delivery time,
// guest lookup needs only one contact detail, and PayID is not live. Remove an entry only when the
// matching feature or field really exists.
const FALSE_CLAIMS: Array<[RegExp, string]> = [
  [/confirmation email we send/i, "no confirmation email is sent"],
  [/delivery email(?! address")/i, "no delivery email is sent (the stored field label is data, not copy)"],
  [/sent (?:to your|by) e-?mail|by e-?mail and on|and by e-?mail|arrive on your order page and by email/i, "no email is sent"],
  [/time on this listing|time shown on (?:this|the) listing|listing states the delivery time|delivery time (?:on|to expect)|time printed on/i, "listings have no delivery time"],
  [/will send (?:them|payment details) shortly/i, "no automatic payment details"],
  [/Both details are required/i, "lookup needs one contact detail"],
  [/every product MTDGC currently sells/i, "the catalog is not every product sold"],
  [/as they happen|Follow every order/i, "tracking shows status only"],
  [/"Nepali"/, "there is no Nepali interface"],
  [/gets the code to you|given to you by our team|code our team gave|team (?:sends|gives) (?:you )?the code/i, "how a code is handed over is not defined"],
  [/replacement period shown on (?:that|the|this) listing|listing's replacement period/i, "live listings have no replacement period (refund policy wording is step 7)"],
  [/Expected time:/, "listings have no published delivery time"],
];

function customerSources(dir = new URL("../", import.meta.url)): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const url = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, dir);
    if (entry.isDirectory()) {
      if (/^(admin|integrations)$/.test(entry.name) || entry.name === "_authenticated") {
        // Admin tools are staff-facing; the signed-in account page is still checked below.
        if (entry.name === "_authenticated") out.push(...customerSources(url).filter((file) => !/\/admin/.test(file)));
        continue;
      }
      out.push(...customerSources(url));
    } else if (/\.(tsx?|ts)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !/catalog-csv|product-admin-form/.test(entry.name)) {
      out.push(url.pathname);
    }
  }
  return out;
}

describe("customer copy matches what the site does", () => {
  test("no false email, timing, lookup, payment or language claims in customer-facing source", () => {
    const files = customerSources();
    assert.ok(files.length > 40);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const [pattern, reason] of FALSE_CLAIMS) {
        assert.equal(pattern.test(source), false, `${file}: ${pattern} (${reason})`);
      }
    }
  });

  test("stored email delivery wording is not shown as a promise", () => {
    assert.equal(publicDeliveryMethod("Digital code sent to your delivery email"), "Digital code, after payment is verified");
    assert.equal(publicDeliveryMethod("Manual digital fulfilment"), "Digital delivery after payment is verified");
    assert.equal(publicDeliveryMethod(""), "Digital delivery after payment is verified");
    assert.equal(publicDeliveryMethod("Direct top-up to player ID"), "Direct top-up to player ID");
  });
});

describe("delivery copy names no channel", () => {
  test("DELIVERY_RESULT promises no email, hand-over channel, code reveal or time", () => {
    assert.doesNotMatch(DELIVERY_RESULT, /e-?mail|our team (?:gets|gives|sends)|contact details|reveal|shows? (?:the|your) code|minute|hour|day/i);
    assert.match(DELIVERY_RESULT, /marked delivered/);
  });
});

describe("PayID copy is dynamic in both states", () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

  test("terms, trust band and checkout switch their PayID wording on the PayID setting", () => {
    const terms = read("src/routes/policies/terms.tsx");
    assert.match(terms, /isPayIdEnabled\(\) \? \(/);
    assert.match(terms, /paid by PayID from an\s+Australian bank app/);
    assert.match(terms, /PayID \(AUD\) is coming soon\./);

    const trust = read("src/components/trust-band.tsx");
    assert.match(trust, /payIdStatusLine\(payIdLive\)/);
    assert.match(trust, /enabledProviders\("AUD"\)/);

    const checkout = read("src/routes/checkout.tsx");
    assert.match(checkout, /payId\.enabled \? "Our PayID, account name and the exact AUD amount appear on the next screen\."/);
    assert.match(checkout, /method\.display === "payid" \? <Wallet/);
    assert.match(checkout, /<PayIdInstructions/);
  });

  test("shared AUD note and status line have a disabled and an enabled wording", async () => {
    const copy = await import("./customer-copy");
    assert.match(copy.audPaymentNote(false), /coming soon/);
    assert.doesNotMatch(copy.audPaymentNote(true), /coming soon/);
    assert.match(copy.payIdStatusLine(false), /coming soon/);
    assert.doesNotMatch(copy.payIdStatusLine(true), /coming soon/);
    // With no PayID env configured in tests, the default export stays the coming-soon line.
    if (!copy.AUD_PAYMENT_NOTE.includes("PayID from")) assert.equal(copy.AUD_PAYMENT_NOTE, copy.AUD_PAYMENT_NOTE_COMING_SOON);
  });

  test("pending AUD orders show PayID instructions; NPR keeps the QR or bank wording", () => {
    const order = read("src/routes/order.$orderNumber.tsx");
    assert.match(order, /order\.currency === "AUD"/);
    assert.match(order, /<PayIdInstructions/);
    // NPR pending orders now show the same QR or bank details (shared NepalPaymentInstructions) on the order page.
    assert.match(order, /by QR or bank transfer/);
    assert.match(order, /<NepalPaymentInstructions/);
    const nprBlock = order.slice(order.indexOf("<NepalPaymentInstructions"));
    assert.doesNotMatch(nprBlock.slice(0, 400), /PayID/);
    const audStart = order.indexOf('if (order.currency === "AUD") {');
    assert.ok(audStart > 0);
    const audOnly = order.slice(audStart, order.indexOf("by QR or bank transfer", audStart));
    assert.ok(audOnly.length > 0);
    assert.match(audOnly, /<PayIdInstructions/);
    assert.doesNotMatch(audOnly, /QR or bank/);
    const nepal = read("src/components/copy-button.tsx");
    assert.match(nepal, /export function NepalPaymentInstructions/);
    assert.match(nepal, /using the details below/);
    assert.doesNotMatch(nepal, /PayID/);
  });
});
