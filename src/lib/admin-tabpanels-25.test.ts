import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { ADMIN_TABS, adminTabId, adminTabPanelId } from "./admin-tabs";

const SRC = join(import.meta.dirname, "..");
const route = readFileSync(join(SRC, "routes/_authenticated/admin.tsx"), "utf8");

/**
 * Models which tabpanel ids the /admin route renders for a selected tab, based on the route source:
 * the active panel (or the Suspense fallback while it loads) plus hidden placeholders for inactive tabs.
 */
function renderedPanelIds(selected: string, loading: boolean): string[] {
  const ids: string[] = [];
  const rendersHiddenInactive = /ADMIN_TABS\.filter\(\(t\) => t !== tab\)\.map\(\(t\) => \(\s*<div key=\{t\} role="tabpanel" id=\{adminTabPanelId\(t\)\} aria-labelledby=\{adminTabId\(t\)\} hidden \/>/.test(route);
  const fallbackKeepsPanel = /<Suspense fallback=\{<div role="tabpanel" id=\{adminTabPanelId\(tab\)\} aria-labelledby=\{adminTabId\(tab\)\}/.test(route);
  for (const tab of ADMIN_TABS) {
    if (tab === selected) {
      if (loading ? fallbackKeepsPanel : route.includes('role="tabpanel" id="' + adminTabPanelId(tab) + '"')) ids.push(adminTabPanelId(tab));
    } else if (rendersHiddenInactive) {
      ids.push(adminTabPanelId(tab));
    }
  }
  return ids;
}

describe("admin tablist aria-controls targets", () => {
  test("every admin tab points aria-controls at its own panel id", () => {
    assert.match(route, /role="tab"[^>]*aria-controls=\{adminTabPanelId\(t\)\} id=\{adminTabId\(t\)\}/);
    for (const tab of ADMIN_TABS) {
      assert.equal(adminTabPanelId(tab), "admin-" + tab);
      assert.equal(adminTabId(tab), "admin-tab-" + tab);
    }
  });

  test("every admin tab's aria-controls resolves to a rendered tabpanel id, for each selected tab", () => {
    for (const selected of ADMIN_TABS) {
      for (const loading of [false, true]) {
        const rendered = renderedPanelIds(selected, loading);
        for (const tab of ADMIN_TABS) {
          assert.ok(rendered.includes(adminTabPanelId(tab)), selected + " selected (loading=" + loading + "): missing panel " + adminTabPanelId(tab));
        }
        assert.equal(new Set(rendered).size, rendered.length, selected + ": duplicate tabpanel ids");
        assert.equal(rendered.length, ADMIN_TABS.length);
      }
    }
  });

  test("inactive tab panels stay hidden and empty, so their lazy components are not mounted", () => {
    const placeholder = route.match(/ADMIN_TABS\.filter\(\(t\) => t !== tab\)\.map\(\(t\) => \(([\s\S]*?)\)\)/);
    assert.ok(placeholder, "Missing hidden placeholders for inactive tabs");
    assert.match(placeholder![1]!, /hidden \/>/);
    assert.doesNotMatch(placeholder![1]!, /<[A-Z]\w*Panel/);
  });
});
