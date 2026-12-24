import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  createSafeStorageAdapter,
  getBrowserStorage,
  safeStorageEntries,
  safeStorageGet,
  safeStorageGetEither,
  safeStorageGetJson,
  safeStorageRemove,
  safeStorageSet,
} from "./safe-storage";
import { COPY_FAILURE_MESSAGE, COPY_SUCCESS_MESSAGE, copyTextSafely } from "./safe-clipboard";
import {
  GENERIC_ERROR_MESSAGE,
  GENERIC_ERROR_TITLE,
  isChunkLoadError,
  routeErrorCopy,
  STALE_DEPLOY_MESSAGE,
  STALE_DEPLOY_TITLE,
} from "./route-error";
import { readStoredCart, writeStoredCart } from "./cart-storage";
import { browserLocalStorageEntries, storageEntries } from "./auth-callback";
import { renderErrorPage } from "./error-page";

/**
 * Sprint 33: webview storage, clipboard and error boundary hardening.
 * Blocked or full browser storage and clipboard failures (Safari Private Mode, WhatsApp, Instagram
 * and Facebook in-app browsers) must never throw, and stale-deploy chunk errors get a safe reload hint.
 */

const SRC = join(import.meta.dirname, "..");
const src = (path: string) => readFileSync(join(SRC, path), "utf8");

function domError(name: string) {
  const error = new Error(name === "SecurityError" ? "The operation is insecure." : "Quota exceeded");
  error.name = name;
  return error;
}

type FakeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "length" | "key">;

function memoryStorage(initial: Record<string, string> = {}, failWrites?: string): FakeStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    key(i: number) {
      return [...data.keys()][i] ?? null;
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (failWrites) throw domError(failWrites);
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

/** Installs a fake window whose localStorage/sessionStorage getters behave as configured. */
function withWindow<T>(props: Record<string, () => unknown>, run: () => T): T {
  const g = globalThis as { window?: unknown };
  const had = "window" in g;
  const previous = g.window;
  const win = {};
  for (const [name, getter] of Object.entries(props)) Object.defineProperty(win, name, { get: getter, configurable: true });
  g.window = win;
  try {
    return run();
  } finally {
    if (had) g.window = previous;
    else delete g.window;
  }
}

const blocked = (name = "SecurityError") => () => {
  throw domError(name);
};

describe("safe storage", () => {
  test("reads, writes and removes normally when storage works", () => {
    const local = memoryStorage({ a: "1" });
    const session = memoryStorage();
    withWindow({ localStorage: () => local, sessionStorage: () => session }, () => {
      assert.equal(safeStorageGet("local", "a"), "1");
      assert.equal(safeStorageGet("local", "missing"), null);
      assert.equal(safeStorageSet("session", "b", "2"), true);
      assert.equal(safeStorageGet("session", "b"), "2");
      assert.equal(safeStorageRemove("session", "b"), true);
      assert.equal(safeStorageGet("session", "b"), null);
    });
  });

  test("SecurityError when accessing window.localStorage or sessionStorage never throws", () => {
    withWindow({ localStorage: blocked(), sessionStorage: blocked() }, () => {
      assert.equal(getBrowserStorage("local"), null);
      assert.equal(getBrowserStorage("session"), null);
      assert.equal(safeStorageGet("local", "x"), null);
      assert.equal(safeStorageGet("session", "x"), null);
      assert.equal(safeStorageSet("local", "x", "1"), false);
      assert.equal(safeStorageSet("session", "x", "1"), false);
      assert.equal(safeStorageRemove("local", "x"), false);
      assert.equal(safeStorageRemove("session", "x"), false);
      assert.equal(safeStorageGetEither("x"), null);
      assert.deepEqual(safeStorageGetJson("local", "x", { ok: true }), { ok: true });
      assert.deepEqual(readStoredCart(), []);
      assert.equal(writeStoredCart(undefined, []), false);
      assert.deepEqual(browserLocalStorageEntries(), []);
      const adapter = createSafeStorageAdapter("local");
      assert.equal(adapter.getItem("x"), null);
      assert.doesNotThrow(() => adapter.setItem("x", "1"));
      assert.doesNotThrow(() => adapter.removeItem("x"));
    });
  });

  test("SecurityError thrown by getItem, setItem or removeItem never throws", () => {
    const throwing: FakeStorage = {
      length: 1,
      key: () => {
        throw domError("SecurityError");
      },
      getItem: () => {
        throw domError("SecurityError");
      },
      setItem: () => {
        throw domError("SecurityError");
      },
      removeItem: () => {
        throw domError("SecurityError");
      },
    };
    withWindow({ localStorage: () => throwing, sessionStorage: () => throwing }, () => {
      assert.equal(safeStorageGet("local", "x"), null);
      assert.equal(safeStorageSet("local", "x", "1"), false);
      assert.equal(safeStorageRemove("local", "x"), false);
      assert.deepEqual(safeStorageEntries(throwing), []);
      assert.deepEqual(storageEntries(throwing), []);
    });
  });

  test("QuotaExceededError on write returns false and leaves reads working", () => {
    const local = memoryStorage({ keep: "yes" }, "QuotaExceededError");
    withWindow({ localStorage: () => local, sessionStorage: () => memoryStorage({}, "QuotaExceededError") }, () => {
      assert.equal(safeStorageSet("local", "k", "v"), false);
      assert.equal(safeStorageSet("session", "k", "v"), false);
      assert.equal(safeStorageGet("local", "keep"), "yes");
      assert.doesNotThrow(() => createSafeStorageAdapter("local").setItem("k", "v"));
    });
  });

  test("missing window (server render) and missing storage objects are safe", () => {
    const g = globalThis as { window?: unknown };
    const had = "window" in g;
    const previous = g.window;
    delete g.window;
    try {
      assert.equal(getBrowserStorage("local"), null);
      assert.equal(safeStorageGet("session", "x"), null);
      assert.equal(safeStorageSet("local", "x", "1"), false);
      assert.equal(safeStorageRemove("session", "x"), false);
    } finally {
      if (had) g.window = previous;
    }
    withWindow({ localStorage: () => undefined, sessionStorage: () => null }, () => {
      assert.equal(safeStorageGet("local", "x"), null);
      assert.equal(safeStorageSet("session", "x", "1"), false);
    });
  });

  test("safeStorageGetEither falls back to sessionStorage when localStorage is blocked", () => {
    withWindow({ localStorage: blocked(), sessionStorage: () => memoryStorage({ "mtdgc-order-MTD-1": "tok" }) }, () => {
      assert.equal(safeStorageGetEither("mtdgc-order-MTD-1"), "tok");
    });
    withWindow({ localStorage: () => memoryStorage({ k: "local" }), sessionStorage: () => memoryStorage({ k: "session" }) }, () => {
      assert.equal(safeStorageGetEither("k"), "local");
    });
  });

  test("safeStorageGetJson returns the fallback for invalid JSON and null", () => {
    withWindow({ localStorage: () => memoryStorage({ bad: "{", nul: "null", good: '{"a":"b"}' }) }, () => {
      assert.deepEqual(safeStorageGetJson("local", "bad", {}), {});
      assert.deepEqual(safeStorageGetJson("local", "nul", {}), {});
      assert.deepEqual(safeStorageGetJson("local", "good", {}), { a: "b" });
      assert.deepEqual(safeStorageGetJson("local", "missing", { d: 1 }), { d: 1 });
    });
  });

  test("safeStorageEntries lists pairs and tolerates unreadable storage", () => {
    assert.deepEqual(safeStorageEntries(memoryStorage({ a: "1", b: "2" })), [["a", "1"], ["b", "2"]]);
    assert.deepEqual(safeStorageEntries(null), []);
    assert.deepEqual(safeStorageEntries(undefined), []);
  });
});

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("storage guardrail", () => {
  test("only the shared safe storage helper touches window.localStorage or window.sessionStorage directly", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel === "lib/safe-storage.ts") continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (/\b(localStorage|sessionStorage)\b/.test(code)) offenders.push(rel);
    }
    assert.deepEqual(offenders, [], "route storage access through src/lib/safe-storage.ts");
  });

  test("storage call sites use the safe helpers", () => {
    for (const file of [
      "lib/cart-storage.ts",
      "components/payment-proof-form.tsx",
      "routes/auth.tsx",
      "routes/checkout.tsx",
      "routes/order.$orderNumber.tsx",
      "routes/products.$slug.tsx",
      "routes/support.tsx",
      "integrations/supabase/client.ts",
    ]) {
      assert.match(src(file), /safe-storage/, file);
    }
  });
});

type FakeDoc = {
  body: { appendChild(node: unknown): void; removeChild(node: unknown): void } | null;
  activeElement: unknown;
  execCommand?: (command: string) => boolean;
  createElement(tag: string): Record<string, unknown>;
  created: Array<Record<string, unknown>>;
  attached: number;
};

function fakeDocument(exec: ((command: string) => boolean) | undefined): FakeDoc {
  const doc: FakeDoc = {
    body: null,
    activeElement: null,
    created: [],
    attached: 0,
    createElement() {
      const node: Record<string, unknown> = {
        value: "",
        style: {},
        setAttribute() {},
        focus() {},
        select() {},
        setSelectionRange() {},
        parentNode: null,
      };
      doc.created.push(node);
      return node;
    },
  };
  doc.body = {
    appendChild(node) {
      doc.attached += 1;
      (node as { parentNode: unknown }).parentNode = doc.body;
    },
    removeChild(node) {
      doc.attached -= 1;
      (node as { parentNode: unknown }).parentNode = null;
    },
  };
  if (exec) doc.execCommand = exec;
  return doc;
}

describe("safe clipboard", () => {
  test("uses navigator.clipboard.writeText when it resolves", async () => {
    const written: string[] = [];
    const doc = fakeDocument(() => {
      throw new Error("fallback should not run");
    });
    const ok = await copyTextSafely("hello@mtdgc.com", {
      clipboard: { writeText: async (text) => void written.push(text) },
      document: doc as unknown as Document,
    });
    assert.equal(ok, true);
    assert.deepEqual(written, ["hello@mtdgc.com"]);
    assert.equal(doc.created.length, 0);
  });

  test("falls back to the offscreen textarea when writeText rejects", async () => {
    let command = "";
    const doc = fakeDocument((c) => {
      command = c;
      return true;
    });
    const ok = await copyTextSafely("MTD-12345", {
      clipboard: { writeText: async () => Promise.reject(domError("NotAllowedError")) },
      document: doc as unknown as Document,
    });
    assert.equal(ok, true);
    assert.equal(command, "copy");
    assert.equal(doc.created.length, 1);
    assert.equal(doc.created[0]!["value"], "MTD-12345");
    assert.equal(doc.attached, 0, "temporary textarea is removed");
  });

  test("uses the fallback when the Clipboard API is missing", async () => {
    for (const clipboard of [null, undefined, {}, { writeText: undefined }]) {
      const doc = fakeDocument(() => true);
      assert.equal(await copyTextSafely("x", { clipboard, document: doc as unknown as Document }), true);
    }
  });

  test("writeText that throws synchronously still falls back", async () => {
    const doc = fakeDocument(() => true);
    const ok = await copyTextSafely("x", {
      clipboard: {
        writeText: () => {
          throw domError("SecurityError");
        },
      },
      document: doc as unknown as Document,
    });
    assert.equal(ok, true);
  });

  test("total failure resolves false and never rejects", async () => {
    const rejected = { writeText: async () => Promise.reject(new Error("denied")) };
    assert.equal(await copyTextSafely("x", { clipboard: rejected, document: fakeDocument(() => false) as unknown as Document }), false);
    assert.equal(
      await copyTextSafely("x", {
        clipboard: rejected,
        document: fakeDocument(() => {
          throw domError("SecurityError");
        }) as unknown as Document,
      }),
      false,
    );
    assert.equal(await copyTextSafely("x", { clipboard: rejected, document: fakeDocument(undefined) as unknown as Document }), false);
    assert.equal(await copyTextSafely("x", { clipboard: null, document: null }), false);
    const noBody = fakeDocument(() => true);
    noBody.body = null;
    assert.equal(await copyTextSafely("x", { clipboard: null, document: noBody as unknown as Document }), false);
  });

  test("default environment without navigator or document resolves false", async () => {
    assert.equal(await copyTextSafely("x"), false);
  });

  test("copy status messages match the requested wording", () => {
    assert.equal(COPY_SUCCESS_MESSAGE, "Copied");
    assert.equal(COPY_FAILURE_MESSAGE, "Could not copy automatically. Please select and copy manually.");
    // PayID rows use the shared CopyButton, so the PayID check follows that component.
    assert.match(src("components/payid-instructions.tsx"), /<CopyButton /);
    for (const file of ["components/copy-button.tsx", "components/order-timeline-receipt.tsx"]) {
      const code = src(file);
      assert.match(code, /copyTextSafely/, file);
      assert.match(code, /role="status"/, file);
      assert.match(code, /aria-live="polite"/, file);
      assert.match(code, /min-h-11/, file);
      assert.doesNotMatch(code, /navigator\.clipboard|execCommand/, file);
    }
  });

  test("only the shared clipboard helper calls the Clipboard API or execCommand", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel === "lib/safe-clipboard.ts") continue;
      if (/navigator\.clipboard|\bwriteText\b|execCommand/.test(stripComments(readFileSync(file, "utf8")))) offenders.push(rel);
    }
    assert.deepEqual(offenders, []);
  });
});

describe("error boundary chunk-load classification", () => {
  const chunkErrors: unknown[] = [
    Object.assign(new Error("Loading chunk 42 failed."), { name: "ChunkLoadError" }),
    new Error("Failed to fetch dynamically imported module: https://mtdgc.com/assets/checkout-abc.js"),
    new TypeError("error loading dynamically imported module"),
    new TypeError("Importing a module script failed."),
    new Error("Unable to preload CSS for /assets/index.css"),
    new TypeError("'text/html' is not a valid JavaScript MIME type."),
    "Failed to fetch dynamically imported module",
    { message: "Loading CSS chunk 7 failed." },
    new Error("render failed", { cause: new Error("Failed to fetch dynamically imported module: /assets/x.js") }),
  ];

  test("classifies stale-deploy chunk errors", () => {
    for (const error of chunkErrors) {
      assert.equal(isChunkLoadError(error), true, String((error as Error)?.message ?? error));
      assert.deepEqual(routeErrorCopy(error), { kind: "stale-deploy", title: STALE_DEPLOY_TITLE, message: STALE_DEPLOY_MESSAGE });
    }
    assert.equal(STALE_DEPLOY_MESSAGE, "The site was just updated. Reload to load the latest version.");
  });

  test("other errors get the generic message and never leak error text", () => {
    const secret = "SUPABASE_SERVICE_ROLE_KEY missing at db.internal:5432";
    for (const error of [new Error(secret), new TypeError("Cannot read properties of undefined"), "boom", null, undefined, 42, { message: 5 }, { cause: { cause: null } }]) {
      assert.equal(isChunkLoadError(error), false);
      const copy = routeErrorCopy(error);
      assert.deepEqual(copy, { kind: "generic", title: GENERIC_ERROR_TITLE, message: GENERIC_ERROR_MESSAGE });
      assert.ok(!copy.message.includes(secret));
    }
  });

  test("cyclic causes do not loop", () => {
    const a: { message: string; cause?: unknown } = { message: "a" };
    a.cause = a;
    assert.equal(isChunkLoadError(a), false);
  });

  test("root error boundary renders safe copy with 44px Reload page and Go home actions", () => {
    const root = src("routes/__root.tsx");
    const block = root.slice(root.indexOf("function ErrorComponent"), root.indexOf("export const Route"));
    assert.match(block, /routeErrorCopy\(error\)/);
    assert.doesNotMatch(block, /error\.message|error\.stack|String\(error\)\s*\}|\{String\(error\)/);
    assert.match(block, /Reload page/);
    assert.match(block, /Go home/);
    assert.match(block, /window\.location\.reload\(\)/);
    const actions = block.match(/<(?:button|a)\b[\s\S]*?className="[^"]*"/g) ?? [];
    assert.ok(actions.length >= 5);
    for (const action of actions) assert.match(action, /min-h-11/, action);
    const storefront = src("components/storefront-state.tsx");
    assert.match(storefront, /isChunkLoadError\(error\)/);
    assert.match(storefront, /STALE_DEPLOY_MESSAGE/);
  });

  test("404 view keeps one h1 and 44px action links", () => {
    const root = src("routes/__root.tsx");
    const block = root.slice(root.indexOf("function NotFoundComponent"), root.indexOf("function ErrorComponent"));
    assert.equal((block.match(/<h1\b/g) ?? []).length, 1);
    const links = block.match(/<Link\b[\s\S]*?>/g) ?? [];
    assert.equal(links.length, 4);
    for (const link of links) {
      assert.match(link, /min-h-11/);
      assert.match(link, /min-w-11/);
    }
    assert.match(block, /break-words/);
  });

  test("static server error page actions are at least 44px tall", () => {
    assert.match(renderErrorPage(), /min-height: 44px/);
  });
});
