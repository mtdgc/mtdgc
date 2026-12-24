import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const about = read("routes/about.tsx");
const howItWorks = read("routes/how-it-works.tsx");
const faq = read("routes/faq.tsx");
const guides = read("routes/guides.$slug.tsx");
const privacy = read("routes/policies/privacy.tsx");
const terms = read("routes/policies/terms.tsx");
const refunds = read("routes/policies/refunds.tsx");

describe("public guide and policy pages tap targets and landmarks", () => {
  test("about category and catalog list links are 44px standalone links", () => {
    for (const slug of ["game-top-ups", "gift-cards", "subscriptions"]) {
      assert.ok(about.includes('params={{ slug: "' + slug + '" }} className="inline-flex min-h-11 items-center text-primary"'), slug);
    }
    assert.match(about, /<Link to="\/catalog" className="inline-flex min-h-11 items-center text-primary">Full catalog<\/Link>/);
  });

  test("how-it-works policy links are 44px standalone links", () => {
    assert.match(howItWorks, /<Link to="\/policies\/delivery" className="inline-flex min-h-11 items-center text-primary">Read the delivery policy<\/Link>/);
    assert.match(howItWorks, /<Link to="\/policies\/refunds" className="inline-flex min-h-11 items-center text-primary">Read the refund policy<\/Link>/);
  });

  test("guide list links stay underlined so the shared tap-target stylesheet sizes them to 44px", () => {
    const css = read("styles.css");
    assert.match(css, /#main-content :is\(p, li\) a\.underline,[\s\S]*?min-height: 44px;/);
    const navLinks = guides.match(/<Link [^>]*className="[^"]*"/g) ?? [];
    assert.ok(navLinks.length >= 3);
    for (const link of navLinks) assert.match(link, /underline|min-h-11/, link);
  });

  test("each public page keeps one main landmark and breadcrumbs", () => {
    for (const [name, text] of Object.entries({ about, howItWorks, faq, guides, privacy, terms, refunds })) {
      assert.equal((text.match(/<main\b/g) ?? []).length, 1, name);
      assert.match(text, /<main id="main-content"/, name);
      assert.match(text, /<Breadcrumbs /, name);
    }
  });

  test("FAQ accordions use the 48px accordion triggers", () => {
    assert.match(faq, /<AccordionList/);
    assert.match(read("components/sections/accordion-list.tsx"), /min-h-12/);
  });
});
