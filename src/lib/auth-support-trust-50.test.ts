import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { PAYMENT_STEPS, paymentSteps, paymentUploadAnswer } from "./customer-copy";
import { orderGiftBadge } from "./market-journeys";
import { formatMoney } from "./format";
import { safeInternalRedirectParam, sanitizeInternalRedirect } from "./internal-redirect";
import { UI_WRITE_TIMEOUT_MS, isUiTimeoutError, withUiTimeout } from "./ui-timeout";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const auth = read("../routes/auth.tsx");
const account = read("../routes/_authenticated/account.tsx");
const orders = read("../routes/_authenticated/orders.tsx");
const support = read("../routes/support.tsx");
const faq = read("../routes/faq.tsx");
const howItWorks = read("../routes/how-it-works.tsx");
const about = read("../routes/about.tsx");
const home = read("../routes/index.tsx");
const ordersFn = read("./orders.functions.ts");
const root = read("../routes/__root.tsx");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) && name !== "routeTree.gen.ts") out.push(path);
  }
  return out;
}

describe("/refund-policy redirects to the refund policy", () => {
  test("the alias route sends a 301 to /policies/refunds", () => {
    const path = join(SRC, "routes/refund-policy.tsx");
    assert.ok(existsSync(path), "src/routes/refund-policy.tsx exists");
    const source = readFileSync(path, "utf8");
    assert.match(source, /createFileRoute\("\/refund-policy"\)/);
    assert.match(source, /redirect\(\{ to: "\/policies\/refunds", statusCode: 301 \}\)/);
  });

  test("the generated route tree registers /refund-policy", () => {
    assert.match(read("../routeTree.gen.ts"), /'\/refund-policy': typeof RefundPolicyRoute/);
  });
});

describe("payment copy follows the PayID setting across FAQ, support, how it works, about and home", () => {
  test("paymentSteps names PayID for AUD orders only when PayID is live", () => {
    assert.equal(paymentSteps(false), PAYMENT_STEPS);
    const live = paymentSteps(true);
    assert.match(live, /PayID details for an AUD order/);
    assert.match(live, /QR code or bank details for an NPR order/);
    assert.doesNotMatch(live, /bank details for the NPR total/);
  });

  test("the support payment answer names PayID for AUD orders only when PayID is live", () => {
    assert.doesNotMatch(paymentUploadAnswer(false), /PayID/);
    assert.match(paymentUploadAnswer(true), /PayID details for an AUD order/);
    for (const enabled of [true, false]) {
      assert.match(paymentUploadAnswer(enabled), /do not pay yet/);
      assert.match(paymentUploadAnswer(enabled), /Delivery follows payment verification\./);
    }
  });

  test("FAQ, how it works and home use the PayID-aware payment steps", () => {
    for (const [name, source] of [["faq", faq], ["how-it-works", howItWorks], ["home", home]] as const) {
      assert.match(source, /paymentSteps\(isPayIdEnabled\(\)\)/, name);
      assert.doesNotMatch(source, /\bPAYMENT_STEPS\b/, name + " still uses the Nepal-only constant");
    }
  });

  test("support uses the PayID-aware payment answer", () => {
    assert.match(support, /paymentUploadAnswer\(isPayIdEnabled\(\)\)/);
    assert.doesNotMatch(support, /Use the QR or bank details shown when you place the order/);
  });

  test("about describes NPR and AUD payment when PayID is live", () => {
    assert.match(about, /NPR orders are paid by QR code or bank transfer, and AUD orders by PayID/);
    assert.match(about, /\{isPayIdEnabled\(\)\s*\?\s*"You order on this website/);
  });

  test("how it works structured data mentions PayID when it is live", () => {
    assert.match(howItWorks, /pageLd\("WebPage", "MTDGC How it works", "\/how-it-works", isPayIdEnabled\(\) \? "[^"]*AUD by PayID/);
  });

  test("no PayID-aware copy writes guide after an A$ amount or invents delivery times or support hours", () => {
    for (const text of [paymentSteps(true), paymentSteps(false), paymentUploadAnswer(true), paymentUploadAnswer(false)]) {
      assert.doesNotMatch(text, /A\$\s?[0-9][0-9.,]*\s+guide\b/i);
      assert.doesNotMatch(text, /\b\d+\s*(minutes?|hours?|days?)\b/i);
      assert.doesNotMatch(text, /support hours|business hours/i);
    }
  });
});

describe("inline help links are at least 44px tall", () => {
  test("FAQ and how it works footer links use min-h-11", () => {
    assert.match(faq, /<Link to="\/support" className="inline-flex min-h-11 items-center text-primary">support<\/Link>/);
    assert.match(faq, /<Link to="\/how-it-works" className="inline-flex min-h-11 items-center text-primary">how ordering works<\/Link>/);
    assert.match(howItWorks, /<Link to="\/faq" className="inline-flex min-h-11 items-center text-primary">FAQ<\/Link>/);
    assert.match(howItWorks, /<Link to="\/support" className="inline-flex min-h-11 items-center text-primary">support<\/Link>/);
  });
});

describe("gift badge and recipient on /orders and /account", () => {
  test("only Australia to Nepal gift orders get a badge, with the recipient when present", () => {
    assert.deepEqual(orderGiftBadge({ marketJourney: "au_to_np_gift", currency: "AUD", recipientName: "  Sita Rai " }), { badge: "AU to Nepal Gift", recipientName: "Sita Rai" });
    assert.deepEqual(orderGiftBadge({ market_journey: "au_to_np_gift", currency: "AUD", recipient_name: null }), { badge: "AU to Nepal Gift", recipientName: null });
    assert.deepEqual(orderGiftBadge({ market_journey: "au_to_np_gift", currency: "AUD", recipient_name: "   " }), { badge: "AU to Nepal Gift", recipientName: null });
    assert.equal(orderGiftBadge({ marketJourney: "australia_domestic", currency: "AUD", recipientName: "Sita" }), null);
    assert.equal(orderGiftBadge({ marketJourney: "nepal_domestic", currency: "NPR" }), null);
    assert.equal(orderGiftBadge({ currency: "AUD" }), null);
    // A gift journey stored against an NPR order is not trusted.
    assert.equal(orderGiftBadge({ market_journey: "au_to_np_gift", currency: "NPR" }), null);
  });

  test("order cards show each order's own currency", () => {
    assert.match(formatMoney(25000, "NPR"), /^Rs/);
    assert.equal(formatMoney(1250, "AUD"), "A$12.50");
    assert.match(orders, /formatMoney\(order\.totalMinor, order\.currency\)/);
    assert.match(account, /formatMoney\(order\.total_minor, order\.currency\)/);
  });

  test("listMyOrders loads journey and recipient inside one bounded read, with a missing-column fallback", () => {
    const list = ordersFn.slice(ordersFn.indexOf("export const listMyOrders"), ordersFn.indexOf("export const getOrderForViewer"));
    // One bounded list read, plus one bounded timeline read scoped to the owned order ids.
    assert.equal((list.match(/withDbTimeout\(/g) ?? []).length, 2);
    assert.match(list, /select\(`market_journey, recipient_name, \$\{baseListSelect\}`\)/);
    assert.match(list, /isMissingJourneyColumnError\(listResult\.error\)/);
    assert.match(list, /marketJourney,/);
    assert.match(list, /recipientName: marketJourney === "au_to_np_gift" \? \(o\.recipient_name \?\? null\) : null/);
    assert.doesNotMatch(list, /recipient_contact|gift_note/);
  });

  test("/account loads journey and recipient, falling back before the migration", () => {
    assert.match(account, /created_at, market_journey, recipient_name"\)/);
    assert.match(account, /isMissingJourneyColumnError\(withJourney\.error\)/);
  });

  test("both pages render the gift badge and recipient", () => {
    for (const [name, source] of [["orders", orders], ["account", account]] as const) {
      assert.match(source, /const gift = orderGiftBadge\(order\);/, name);
      assert.match(source, /\{gift && \(/, name);
      assert.match(source, /\{gift\.badge\}/, name);
      assert.match(source, /Gift recipient: <span className="text-foreground">\{gift\.recipientName\}<\/span>/, name);
      assert.match(source, /break-words/, name);
    }
  });
});

describe("/account order history links and empty state", () => {
  test("each account order links to its order page", () => {
    assert.match(account, /<Link\s+to="\/order\/\$orderNumber"\s+params=\{\{ orderNumber: order\.order_number \}\}/);
    assert.match(account, /aria-label=\{`Open order \$\{order\.order_number\}`\}/);
  });

  test("the empty account order history offers Browse catalog", () => {
    assert.match(account, /<Button asChild variant="outline" className="mt-3 min-h-11"><Link to="\/catalog">Browse catalog<\/Link><\/Button>/);
  });

  test("/orders keeps its empty-state catalog action and friendly status labels", () => {
    assert.match(orders, /<Link to="\/catalog">Browse the catalog<\/Link>/);
    assert.match(orders, /orderStatusLabel\(order\.status\)/);
    assert.match(account, /orderStatusLabel\(order\.status\)/);
  });
});

describe("profile save and support submit recover from a hung request", () => {
  test("withUiTimeout resolves fast work and rejects slow work without aborting it", async () => {
    assert.equal(await withUiTimeout(Promise.resolve(42), 50), 42);
    let lateSettled = false;
    const slow = new Promise<string>((resolve) => setTimeout(() => { lateSettled = true; resolve("late"); }, 40));
    await assert.rejects(withUiTimeout(slow, 5), (error: unknown) => isUiTimeoutError(error));
    await slow;
    assert.equal(lateSettled, true, "the underlying request still completes");
    await assert.rejects(withUiTimeout(Promise.reject(new Error("boom")), 50), /boom/);
    assert.ok(UI_WRITE_TIMEOUT_MS >= 5000 && UI_WRITE_TIMEOUT_MS <= 30000);
  });

  test("a late failure after the timeout is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const late = new Promise((_, reject) => setTimeout(() => reject(new Error("late failure")), 10));
      await assert.rejects(withUiTimeout(late, 1));
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("the timeout helper never aborts the request", () => {
    assert.doesNotMatch(read("./ui-timeout.ts"), /AbortController|abortSignal|\.abort\(/);
  });

  test("/account profile save is bounded and always clears Saving", () => {
    const save = account.slice(account.indexOf("const saveProfile"), account.indexOf("const signOut"));
    assert.match(save, /await withUiTimeout\(/);
    assert.match(save, /\.upsert\(/);
    assert.doesNotMatch(save, /abortSignal/);
    assert.match(save, /finally \{\s*saveGuard\.current\.end\(\);\s*setSaving\(false\);/);
  });

  test("/support submit is bounded and always releases its lock", () => {
    const submit = support.slice(support.indexOf("const submit = async"), support.indexOf("return ("));
    assert.match(submit, /await withUiTimeout\(/);
    assert.match(submit, /await submitSupportTicket\(/);
    assert.doesNotMatch(submit, /abortSignal/);
    assert.match(submit, /finally \{\s*submitGuard\.current\.end\(\);/);
    assert.match(submit, /setStatus\("error"\)/);
  });
});

describe("password reset keeps a safe redirect", () => {
  test("resetPasswordForEmail carries the sanitized redirect only when one was given", () => {
    assert.match(auth, /redirectTo: `\$\{window\.location\.origin\}\/auth\$\{redirect \? `\?redirect=\$\{encodeURIComponent\(target\)\}` : ""\}`/);
    assert.match(auth, /const target = sanitizeInternalRedirect\(redirect, "\/account"\);/);
  });

  test("unsafe redirect values never survive sanitizing", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/auth", "/%2F%2Fevil.example"]) {
      assert.equal(safeInternalRedirectParam(bad), undefined, bad);
      assert.equal(sanitizeInternalRedirect(bad, "/account"), "/account", bad);
    }
    assert.equal(safeInternalRedirectParam("/orders"), "/orders");
    assert.equal(safeInternalRedirectParam("/order/MTD-123?x=1"), "/order/MTD-123?x=1");
  });

  test("switching auth modes clears stale errors and messages", () => {
    const sw = auth.slice(auth.indexOf("const switchMode"), auth.indexOf("const editField"));
    for (const call of ["setFieldErrors({})", "setValidationFailed(false)", "setError(null)", "setMessage(null)"]) assert.ok(sw.includes(call), call);
  });

  test("auth fields keep accessible autocomplete and input types", () => {
    assert.match(auth, /type="email"\s+autoComplete="email"/);
    assert.match(auth, /autoComplete=\{mode === "signin" \? "current-password" : "new-password"\}/);
  });
});

describe("support contact channels and trust pages", () => {
  test("support WhatsApp link is the official number and opens safely", () => {
    assert.match(support, /<a href=\{supportUrl\} target="_blank" rel="noopener noreferrer">/);
    assert.match(read("./format.ts"), /WHATSAPP_NUMBER: string = "9779740204403"/);
  });

  test("no mailto link was added to support", () => {
    assert.doesNotMatch(support, /mailto:/);
  });

  test("the 404 page offers Home, catalog and tracking recovery", () => {
    const notFound = root.slice(root.indexOf("function NotFoundComponent"), root.indexOf("\n}\n", root.indexOf("function NotFoundComponent")));
    assert.match(notFound, /to="\/catalog"/);
    assert.match(notFound, /to="\/track-order"/);
    assert.match(notFound, /to="\/"/);
    assert.match(notFound, /break-words/);
  });

  test("no source file writes guide straight after an A$ amount", () => {
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(text, /A\$\s?[0-9][0-9.,]*\s+guide\b/i, file);
    }
  });
});
