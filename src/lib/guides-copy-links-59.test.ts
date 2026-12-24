import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { LANDINGS, landingForPayId } from "./landings";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const landing = (slug: string) => LANDINGS.find((item) => item.slug === slug)!;
const texts = (view: ReturnType<typeof landingForPayId>) => [
  view.description,
  ...view.paragraphs,
  ...view.steps.flatMap((step) => [step.title, step.body]),
  ...view.faqs.flatMap((faq) => [faq.q, faq.a]),
];

describe("sprint 59: mobile Search link resolves without a redirect", () => {
  const nav = read("../components/bottom-nav.tsx");
  test("the Search link points at /catalog without an empty ?q=", () => {
    assert.match(nav, /<Link to="\/catalog" onClick=\{focusSearch\}/);
    assert.doesNotMatch(nav, /search=\{\{ q: "" \}\}/);
    assert.doesNotMatch(nav, /\/catalog\?q=/);
  });
  test("clicking Search on the catalog still focuses the search input", () => {
    assert.match(nav, /getElementById\("header-search-mobile"\)/);
    assert.match(nav, /event\.preventDefault\(\)/);
    assert.match(nav, /input\.focus\(\)/);
  });
});

describe("sprint 59: Free Fire and Steam guides are PayID-aware", () => {
  const ff = landing("free-fire-diamonds-nepal");
  const steam = landing("steam-gift-card-nepal");

  test("Free Fire currency answer names NPR and AUD by PayID once PayID is live, without calling A$ a guide", () => {
    const live = landingForPayId(ff, true);
    const answer = live.faqs.find((faq) => faq.q === "What currency do I pay?")!.a;
    assert.match(answer, /paid in NPR by QR code or bank transfer/);
    assert.match(answer, /paid in AUD by PayID/);
    assert.doesNotMatch(texts(live).join("\n"), /reading guide/i);
    assert.equal(live.faqs.some((faq) => /reading guide/i.test(faq.a)), false);
  });

  test("Free Fire saved answer stays the NPR-only fallback while PayID is off", () => {
    assert.equal(landingForPayId(ff, false), ff);
    const answer = ff.faqs.find((faq) => faq.q === "What currency do I pay?")!.a;
    assert.match(answer, /You pay the NPR price shown at checkout/);
    assert.doesNotMatch(answer, /PayID/);
  });

  test("Steam payment wording names NPR and AUD by PayID once PayID is live", () => {
    const live = landingForPayId(steam, true);
    assert.match(live.description, /price in NPR or AUD\. AUD orders are paid by PayID/);
    const paying = live.paragraphs.find((p) => p.startsWith("When a code is open for orders"))!;
    assert.match(paying, /NPR by QR code or bank transfer, or AUD by PayID/);
    const step = live.steps.find((s) => s.title === "Order and pay")!;
    assert.match(step.body, /NPR by QR code or bank transfer, or AUD by PayID/);
    assert.equal(live.steps.some((s) => s.title === "Order and pay in NPR"), false);
    assert.equal(texts(live).some((t) => /pay the NPR total|Order and pay in NPR/.test(t)), false);
  });

  test("Steam saved copy stays the NPR-only fallback while PayID is off", () => {
    assert.equal(landingForPayId(steam, false), steam);
    assert.equal(steam.steps.some((s) => s.title === "Order and pay in NPR"), true);
    assert.match(steam.paragraphs.join(" "), /pay the NPR total/);
  });

  test("every PayID replacement key still matches saved guide text", () => {
    const saved = new Set(LANDINGS.flatMap((item) => texts(item)));
    const source = read("./landings.ts");
    const table = source.slice(source.indexOf("const PAYID_GUIDE_REPLACEMENTS"));
    const keys = [...table.matchAll(/^ {2}\[\n {4}"((?:[^"\\]|\\.)*)",\n {4}"/gm)].map((m) => JSON.parse('"' + m[1] + '"'));
    assert.ok(keys.length >= 15, "replacement keys parsed: " + keys.length);
    assert.deepEqual(keys.filter((key) => !saved.has(key)), []);
  });
});

describe("sprint 59: About and Terms descriptions follow the PayID setting", () => {
  test("About description says NPR or AUD checkout once PayID is live", () => {
    const about = read("../routes/about.tsx");
    assert.match(about, /isPayIdEnabled\(\) \? "NPR or AUD checkout" : "NPR checkout"/);
    assert.doesNotMatch(about, /Australia, with NPR checkout/);
    assert.match(about, /content: ABOUT_DESCRIPTION/);
    assert.match(about, /ABOUT_DESCRIPTION, \{ mainEntity/);
  });
  test("Terms description, og:description and twitter:description use NPR and AUD pricing once PayID is live", () => {
    const terms = read("../routes/policies/terms.tsx");
    assert.match(terms, /isPayIdEnabled\(\) \? "NPR and AUD pricing" : "NPR pricing"/);
    assert.equal((terms.match(/content: TERMS_DESCRIPTION/g) ?? []).length, 3);
    assert.doesNotMatch(terms, /including NPR pricing/);
  });
});

describe("sprint 59: product page A$ note does not call the amount a guide", () => {
  const product = read("../routes/products.$slug.tsx");
  test("the note says approximate conversion and mentions PayID only when it is live", () => {
    assert.doesNotMatch(product, /A\$ amount is a guide/);
    assert.match(product, /isPayIdEnabled\(\) \? "You pay the NPR price for this item at checkout\. The A\$ amount is an approximate conversion for customers in Australia\. Products priced in AUD are paid in AUD by PayID\." : "You pay the NPR price for this item at checkout\. The A\$ amount is an approximate conversion for customers in Australia\."/);
    assert.match(product, /import \{ enabledProviders, isPayIdEnabled \} from "@\/lib\/payments"/);
  });
});
