import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import ts from "typescript";

const SRC = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

function sourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

type FormButton = { file: string; line: number; tag: string; type: string | null; asChild: boolean; text: string };

/** Every <button>/<Button> rendered inside a <form> in the same file (customer and admin). */
function buttonsInsideForms(): { forms: number; buttons: FormButton[] } {
  let forms = 0;
  const buttons: FormButton[] = [];
  for (const file of sourceFiles()) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const tagOf = (n: ts.Node) => (ts.isJsxElement(n) ? n.openingElement.tagName.getText() : ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : null);
    const attrsOf = (n: ts.Node) => {
      const opening = ts.isJsxElement(n) ? n.openingElement : (n as ts.JsxSelfClosingElement);
      const map = new Map<string, string>();
      for (const a of opening.attributes.properties) if (ts.isJsxAttribute(a)) map.set(a.name.getText(), a.initializer ? a.initializer.getText() : "true");
      return map;
    };
    const visit = (n: ts.Node, depth: number) => {
      const tag = tagOf(n);
      let next = depth;
      if (tag === "form") { forms++; next = depth + 1; }
      if (depth > 0 && (tag === "button" || tag === "Button")) {
        const attrs = attrsOf(n);
        buttons.push({
          file: relative(SRC, file),
          line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          tag: tag!,
          type: attrs.get("type") ?? null,
          asChild: attrs.has("asChild"),
          text: n.getText().replace(/\s+/g, " ").slice(0, 80),
        });
      }
      ts.forEachChild(n, (c) => visit(c, next));
      if (tag === "form") next = depth;
    };
    visit(sf, 0);
  }
  return { forms, buttons };
}

describe("sprint 69: non-submit buttons inside forms declare type=button", () => {
  const { forms, buttons } = buttonsInsideForms();

  test("forms and their buttons are found across customer and admin code", () => {
    assert.ok(forms >= 15, "expected at least 15 forms, found " + forms);
    assert.ok(buttons.some((b) => b.file.startsWith("components/admin/")), "admin form buttons");
    assert.ok(buttons.some((b) => !b.file.startsWith("components/admin/")), "customer form buttons");
  });

  test("every button inside a form has an explicit type", () => {
    // A <button> without type defaults to submit, so Enter in a field could trigger Copy, Clear, Cancel or Remove.
    const missing = buttons.filter((b) => b.type === null && !b.asChild).map((b) => `${b.file}:${b.line} ${b.text}`);
    assert.deepEqual(missing, []);
  });

  test("known non-submit actions inside forms use type=button", () => {
    for (const [file, label] of [
      ["components/site-header.tsx", "Clear search text"],
      ["components/payment-proof-form.tsx", "clearSelectedFile"],
      ["components/admin/audit-log-panel.tsx", "handleResetFilters"],
      ["components/admin/product-form.tsx", "onCancel"],
    ] as const) {
      const hits = buttons.filter((b) => b.file === file && (b.text.includes(label) || read(file).includes(label)));
      assert.ok(hits.length > 0, file + " " + label);
      assert.ok(hits.every((b) => b.type === '"button"' || b.type === '"submit"'), file + " explicit types");
    }
    assert.match(read("components/admin/variants-editor.tsx"), /<Button type="button"[^>]*onClick=\{addRow\}/);
    assert.match(read("components/focus-safe-retry.tsx"), /<Button\s+type="button"/);
  });
});

describe("sprint 69: cart drawer focus trap, Escape and focus return", () => {
  const drawer = read("components/cart-drawer.tsx");

  test("opening moves focus to the first control (Close cart), not the dialog container", () => {
    assert.match(drawer, /const firstControl = dialog\?\.querySelector<HTMLElement>\(DRAWER_FOCUSABLE\);\s*\(firstControl \?\? dialog\)\?\.focus\(\);/);
    assert.doesNotMatch(drawer, /\n\s*dialog\?\.focus\(\);\n\s*const onKey/);
  });

  test("Tab and Shift+Tab pull focus back when it is on the container or outside the drawer", () => {
    assert.match(drawer, /if \(active === dialog \|\| !active \|\| !dialog\.contains\(active\)\) \{\s*event\.preventDefault\(\);\s*\(event\.shiftKey \? last : first\)\.focus\(\);/);
    assert.match(drawer, /event\.shiftKey && active === first/);
    assert.match(drawer, /!event\.shiftKey && active === last/);
    assert.match(drawer, /if \(event\.key === "Escape"\) setDrawerOpen\(false\);/);
  });

  test("the page behind the modal drawer is inert while open and restored before focus returns", () => {
    assert.match(drawer, /aria-modal="true"/);
    assert.match(drawer, /!child\.contains\(dialog\) && !child\.hasAttribute\("inert"\)/);
    assert.match(drawer, /for \(const child of background\) child\.setAttribute\("inert", ""\);/);
    const cleanup = drawer.slice(drawer.indexOf("return () => {"), drawer.indexOf("}, [setDrawerOpen]);"));
    assert.ok(cleanup.indexOf('child.removeAttribute("inert")') > -1, "inert removed on close");
    assert.ok(cleanup.indexOf('child.removeAttribute("inert")') < cleanup.indexOf("returnFocusRef.current?.focus()"), "inert cleared before returning focus");
  });
});

describe("sprint 69: mobile menu keeps its dialog keyboard behaviour", () => {
  const header = read("components/site-header.tsx");
  test("menu trigger exposes aria-expanded and focus returns to it on close", () => {
    assert.match(header, /aria-label="Open menu" aria-expanded=\{menuOpen\}/);
    assert.match(header, /onCloseAutoFocus=\{\(event\) => \{\s*event\.preventDefault\(\);\s*menuTriggerRef\.current\?\.focus\(\);/);
  });
});

describe("sprint 69: navigation marks only one current page", () => {
  test("bottom nav Search shortcut is not announced as the current page on /catalog", () => {
    const nav = read("components/bottom-nav.tsx");
    assert.match(nav, /<Link to="\/catalog" onClick=\{focusSearch\} ref=\{searchLinkRef\}/);
    assert.match(nav, /useLayoutEffect\(\(\) => \{\s*if \(pathname === "\/catalog"\) searchLinkRef\.current\?\.removeAttribute\("aria-current"\);\s*\}\);/);
    assert.match(nav, /<Link to="\/categories" aria-current=\{pathname\.startsWith\("\/categories"\) \|\| pathname === "\/catalog" \? "page" : undefined\}/);
  });

  test("Full catalog links match the search exactly, so a category view marks only its category", () => {
    const header = read("components/site-header.tsx");
    assert.match(header, /const FULL_CATALOG_ACTIVE = \{ exact: true \} as const;/);
    const catalogLinks = header.match(/<Link to="\/catalog"[^>]*>/g) ?? [];
    const fullCatalog = catalogLinks.filter((tag) => !tag.includes("search="));
    assert.equal(fullCatalog.length, 2, "desktop and mobile menu Full catalog links");
    assert.ok(fullCatalog.every((tag) => tag.includes("activeOptions={FULL_CATALOG_ACTIVE}")), fullCatalog.join("\n"));
    // Category links keep the default matching, so the selected category is still marked current.
    assert.ok(catalogLinks.filter((tag) => tag.includes("search=")).every((tag) => !tag.includes("FULL_CATALOG_ACTIVE")));
  });

  test("catalog category buttons, FAQ accordion and admin tabs keep their ARIA state", () => {
    assert.match(read("routes/catalog.tsx"), /aria-current=\{category === item\.slug \? "page" : undefined\}/);
    const accordion = read("components/sections/accordion-list.tsx");
    assert.match(accordion, /aria-expanded=\{isOpen\}/);
    assert.match(accordion, /aria-controls=\{panelId\}/);
    const admin = read("routes/_authenticated/admin.tsx");
    assert.match(admin, /role="tablist"/);
    assert.match(admin, /aria-selected=\{tab === t\}/);
  });
});

describe("sprint 69: hero carousel accessibility and autoplay pauses", () => {
  const hero = read("components/home/hero-carousel.tsx");

  test("off-screen slides are hidden from assistive technology and inert", () => {
    assert.match(hero, /aria-hidden=\{i === index \? undefined : true\}/);
    assert.match(hero, /inert=\{i === index \? undefined : true\}/);
    assert.match(hero, /tabIndex=\{i === index \? 0 : -1\}/);
  });

  test("only the current dot has aria-current, and dots keep labels", () => {
    assert.match(hero, /aria-current=\{i === index \? "true" : undefined\}/);
    assert.doesNotMatch(hero, /aria-current=\{i === index\}/);
    assert.match(hero, /aria-label=\{`Show slide \$\{i \+ 1\}`\}/);
  });

  test("hover and focus pauses are independent, and moving focus inside keeps it paused", () => {
    assert.match(hero, /const paused = hovered \|\| focusWithin;/);
    assert.match(hero, /onPointerLeave=\{\(\) => setHovered\(false\)\}/);
    assert.match(hero, /if \(next && sectionRef\.current\?\.contains\(next\)\) return;\s*setFocusWithin\(false\);/);
  });

  test("reduced motion stops autoplay and follows changes made while the page is open", () => {
    assert.match(hero, /if \(!embla \|\| paused \|\| slides\.length < 2\) return;\s*if \(reduced\) return;/);
    assert.match(hero, /media\.addEventListener\("change", onChange\)/);
    assert.match(hero, /\}, \[embla, paused, reduced, slides\.length\]\);/);
  });

  test("autoplay never moves focus", () => {
    assert.doesNotMatch(hero, /\.focus\(/);
  });
});
