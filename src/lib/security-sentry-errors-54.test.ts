import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { REDACTED, scrubBreadcrumb, scrubEvent, scrubStreamedSpan, scrubText, scrubUrl } from "./sentry-scrub";
import { applyHtmlCache } from "./html-cache";
import { applyPrivateRobotsHeader, PRIVATE_ROBOTS_HEADER } from "./private-robots";
import { renderErrorPage } from "./error-page";
import { routeErrorCopy } from "./route-error";
import { customerText, MAX_BEARER_TOKEN_LENGTH, ORDER_INPUT_INVALID_MESSAGE, parsePublicInput } from "./customer-text";
import {
  checkPaymentProofFile,
  ORDER_REFERENCE_RAW_MAX_LENGTH,
  orderReferenceInput,
  PAYMENT_PROOF_TOO_LARGE_MESSAGE,
} from "./order-input-validation";
import { PAYMENT_PROOF_MAX_BYTES } from "./payment-proof-image";
import { customerContactFields } from "./customer-contact-schema";

// Sprint 54: Sentry PII/secret scrubbing, error boundary recovery UI, security/private route headers and
// public write input caps. Obviously fake values only; no DSN, key or real customer data appears here.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const EMAIL = "fake.buyer@example.invalid";
const ENCODED_EMAIL = "fake.buyer%40example.invalid";
const CODE = "pkceCodeABC123";
const TOKEN = "accessTok987";

function text(value: unknown) {
  return JSON.stringify(value);
}

function assertNoSecrets(value: unknown, secrets: string[]) {
  const json = text(value);
  for (const secret of secrets) assert.equal(json.includes(secret), false, "leaked " + secret + " in " + json);
}

describe("sprint 54: Sentry scrubbing", () => {
  test("query-string and fragment attributes are redacted on streamed spans", () => {
    const span = scrubStreamedSpan({
      name: "GET /auth/callback?code=" + CODE,
      attributes: {
        "url.full": "https://mtdgc.example.invalid/auth/callback?code=" + CODE + "#access_token=" + TOKEN,
        "url.query": "code=" + CODE,
        "http.query": "code=" + CODE,
        "url.fragment": "access_token=" + TOKEN + "&refresh_token=refreshTok654",
        "http.fragment": "#access_token=" + TOKEN,
        "http.request.method": "GET",
      },
      links: [{ attributes: { "url.query": "token=" + TOKEN } }],
    });
    assertNoSecrets(span, [CODE, TOKEN, "refreshTok654"]);
    assert.equal(span.attributes["url.query"], REDACTED);
    assert.equal(span.attributes["url.fragment"], REDACTED);
    assert.equal(span.attributes["http.request.method"], "GET");
  });

  test("query-string and fragment fields are redacted on breadcrumbs and transaction spans", () => {
    const crumb = scrubBreadcrumb({
      category: "xhr",
      data: { query_string: "token=" + TOKEN, search: "?code=" + CODE, hash: "#access_token=" + TOKEN, fragment: TOKEN },
    });
    assertNoSecrets(crumb, [CODE, TOKEN]);
    const event = scrubEvent({
      spans: [{ description: "GET /x", data: { "http.query": "order=MT123456&token=" + TOKEN, "url.fragment": TOKEN } }],
    });
    assertNoSecrets(event, [TOKEN]);
  });

  test("percent-encoded emails and URLs are scrubbed in messages and exception values", () => {
    assert.equal(scrubText("failed for " + ENCODED_EMAIL).includes("example.invalid"), false);
    const encodedUrl = "https%3A%2F%2Fmtdgc.example.invalid%2Forder%2FMT123456%3Ftoken%3D" + TOKEN;
    const event = scrubEvent({
      message: "request " + encodedUrl + " failed for " + ENCODED_EMAIL,
      exception: { values: [{ type: "Error", value: "bad " + encodedUrl }] },
    });
    assertNoSecrets(event, [TOKEN, "MT123456", "fake.buyer"]);
    assert.equal(scrubUrl("/order/%4DT123456").includes("123456"), false);
  });

  test("logentry, fingerprint and thread stacks are scrubbed and local variables removed", () => {
    const event = scrubEvent({
      logentry: { message: "checkout failed for %s", params: [EMAIL, "/order/MT123456?token=" + TOKEN] },
      fingerprint: ["{{ default }}", EMAIL],
      threads: {
        values: [
          { stacktrace: { frames: [{ filename: "https://mtdgc.example.invalid/assets/a.js?v=" + TOKEN, vars: { email: EMAIL } }] } },
        ],
      },
      user: { email: EMAIL },
    });
    assertNoSecrets(event, [EMAIL, TOKEN, "MT123456"]);
    assert.equal("user" in event, false);
    assert.equal("vars" in (event.threads?.values?.[0]?.stacktrace?.frames?.[0] ?? {}), false);
  });

  test("request query strings, cookies, bodies and auth headers never leave the scrubber", () => {
    const event = scrubEvent({
      request: {
        url: "https://mtdgc.example.invalid/track-order?order=MT123456&email=" + EMAIL,
        query_string: "order=MT123456&code=" + CODE,
        cookies: { session: TOKEN },
        data: { contact: EMAIL },
        headers: { Authorization: "Bearer " + TOKEN, Cookie: "a=" + TOKEN, "User-Agent": "UA" },
      },
    });
    assertNoSecrets(event, [EMAIL, TOKEN, CODE, "MT123456"]);
    assert.deepEqual(Object.keys(event.request ?? {}).sort(), ["headers", "url"]);
  });

  test("Sentry is configured without default PII collection and scrubs events, spans and breadcrumbs", () => {
    const reporting = read("./error-reporting.ts");
    assert.match(reporting, /userInfo:\s*false/);
    assert.match(reporting, /cookies:\s*false/);
    assert.match(reporting, /httpHeaders:\s*false/);
    assert.match(reporting, /httpBodies:\s*\[\]/);
    assert.match(reporting, /urlQueryParams:\s*false/);
    assert.match(reporting, /stackFrameVariables:\s*false/);
    assert.doesNotMatch(reporting, /sendDefaultPii:\s*true/);
    assert.match(reporting, /beforeSend:\s*\(event\)\s*=>\s*scrubEvent\(event\)/);
    assert.match(reporting, /beforeSendSpan:\s*\(span\)\s*=>\s*scrubStreamedSpan\(span\)/);
    assert.match(reporting, /beforeBreadcrumb:\s*\(breadcrumb\)\s*=>\s*scrubBreadcrumb\(breadcrumb\)/);
  });
});

describe("sprint 54: error boundary recovery UI", () => {
  const root = read("../routes/__root.tsx");

  test("the root error screen renders inside the shell with skip link, main landmark and h1", () => {
    assert.match(root, /<a href="#main-content"[^>]*>Skip to main content<\/a>/);
    assert.match(root, /errorComponent:\s*ErrorComponent/);
    const errorComponent = root.slice(root.indexOf("function ErrorComponent"), root.indexOf("export const Route"));
    assert.match(errorComponent, /<main id="main-content"/);
    assert.match(errorComponent, /<h1\b/);
    for (const label of ["Try again", "Go home", "Contact support"]) assert.ok(errorComponent.includes(label), label);
    assert.doesNotMatch(errorComponent, /error\.message|error\.stack|\{String\(error\)\}/);
    assert.match(errorComponent, /min-h-11/);
  });

  test("route error copy never includes raw error text", () => {
    const copy = routeErrorCopy(new Error("database connection failed SUPABASE_SERVICE_ROLE db.example.invalid"));
    assertNoSecrets(copy, ["database connection", "SUPABASE", "db.example"]);
    const storefront = read("../components/storefront-state.tsx");
    const storefrontError = storefront.slice(storefront.indexOf("export function StorefrontError"));
    assert.doesNotMatch(storefrontError, /error\.message|error\.stack/);
    assert.match(storefrontError, /<main id="main-content"/);
  });

  test("the server error document has a skip link, main landmark, h1 and 44px recovery actions", () => {
    const html = renderErrorPage();
    assert.match(html, /<a class="skip" href="#main-content">Skip to main content<\/a>/);
    assert.match(html, /<main id="main-content" tabindex="-1"/);
    assert.match(html, /<\/main>/);
    assert.match(html, /<h1>This page didn't load<\/h1>/);
    for (const label of ["Try again", "Go home", "Contact support"]) assert.ok(html.includes(">" + label + "<"), label);
    assert.match(html, /min-height: 44px/);
    assert.doesNotMatch(html, /stack|supabase\.co|process\.env/i);
  });
});

describe("sprint 54: private route headers for case and trailing-space variants", () => {
  const html = (status = 200) =>
    new Response("<html></html>", { status, headers: { "content-type": "text/html; charset=utf-8" } });
  const apply = (path: string, status = 200) => {
    const request = new Request("https://mtdgc.example.invalid" + path);
    return applyPrivateRobotsHeader(request, applyHtmlCache(request, html(status)));
  };

  for (const path of [
    "/Cart",
    "/ADMIN",
    "/Account",
    "/Orders",
    "/Wishlist",
    "/Checkout",
    "/AUTH",
    "/Order/MT123456",
    "/ORDER/MT123456",
    "/cart%20",
    "/admin%20",
    "/checkout/",
  ]) {
    test(path + " is private, no-store and noindex, nofollow", () => {
      const normalized = path.endsWith("/") ? path.slice(0, -1) : path;
      const out = apply(normalized);
      assert.equal(out.headers.get("cache-control"), "private, no-store", path);
      assert.equal(out.headers.get("x-robots-tag"), PRIVATE_ROBOTS_HEADER, path);
    });
  }

  test("public pages and public lookalikes keep their public caching and stay indexable", () => {
    for (const path of ["/", "/catalog", "/Catalog", "/faq", "/policies/refunds", "/cartoons", "/support"]) {
      const out = apply(path);
      assert.notEqual(out.headers.get("cache-control"), "private, no-store", path);
      assert.equal(out.headers.has("x-robots-tag"), false, path);
    }
    const track = apply("/track-order");
    assert.equal(track.headers.get("cache-control"), "private, no-cache");
    assert.equal(track.headers.has("x-robots-tag"), false);
  });

  test("malformed percent-encoding does not throw", () => {
    assert.doesNotThrow(() => apply("/cart%E0%A4%A"));
  });

  test("security headers in vercel.json keep HSTS free of includeSubDomains", () => {
    const vercel = read("../../vercel.json");
    assert.doesNotMatch(vercel, /includeSubDomains/i);
    assert.match(vercel, /"X-Content-Type-Options", "value": "nosniff"/);
    assert.match(vercel, /frame-ancestors 'none'/);
  });
});

describe("sprint 54: public write input caps", () => {
  const orders = read("./orders.functions.ts");
  const fnSource = (name: string) => {
    const start = orders.indexOf("export const " + name + " = createServerFn");
    assert.ok(start >= 0, name);
    const next = orders.indexOf("\nexport const ", start + 10);
    return orders.slice(start, next === -1 ? undefined : next);
  };

  test("placeOrder bounds every customer string, line count and per-line fields", () => {
    const place = fnSource("placeOrder");
    assert.match(place, /parsePublicInput\(\(\) => orderSchema\.parse\(data\)\)/);
    assert.match(orders, /note:\s*customerText\(500/);
    assert.match(orders, /recipientName:\s*customerText\(80\)/);
    assert.match(orders, /recipientContact:\s*customerText\(120\)/);
    assert.match(orders, /giftNote:\s*customerText\(240/);
    assert.match(orders, /bearer:\s*z\.string\(\)\.max\(MAX_BEARER_TOKEN_LENGTH\)/);
    assert.match(orders, /lines:\s*z\.array\(lineSchema\)\.min\(1\)\.max\(20\)/);
    assert.match(orders, /sku:\s*customerText\(80\)/);
    assert.match(orders, /fields:\s*z\.record\(z\.string\(\)\.max\(80\), customerText\(200\)\)/);
    assert.match(orders, /hasBoundedOrderLineFields\(line\.fields\)/);
    assert.equal(customerContactFields.safeParse({ name: "A", phone: "1".repeat(200), email: "" }).success, false);
    assert.equal(customerContactFields.safeParse({ name: "A", phone: "", email: "a".repeat(200) + "@example.invalid" }).success, false);
  });

  test("lookupOrder and order view bound the reference, contact, access token and bearer", () => {
    for (const name of ["lookupOrder", "getOrderForViewer"]) {
      const fn = fnSource(name);
      assert.match(fn, /parsePublicInput/, name);
      assert.match(fn, /orderNumber:\s*orderReferenceInput/, name);
      assert.match(fn, /bearer:\s*z\.string\(\)\.max\(MAX_BEARER_TOKEN_LENGTH\)/, name);
    }
    assert.match(fnSource("lookupOrder"), /contact:\s*customerText\(120\)/);
    assert.equal(orderReferenceInput.safeParse("M".repeat(ORDER_REFERENCE_RAW_MAX_LENGTH + 1)).success, false);
    assert.equal(customerText(120).safeParse("9".repeat(400)).success, false);
    assert.ok(MAX_BEARER_TOKEN_LENGTH <= 4000);
  });

  test("payment proof submission bounds text fields and the screenshot size", () => {
    const proof = fnSource("submitPaymentProof");
    assert.match(proof, /transactionRef:\s*customerText\(64\)/);
    assert.match(proof, /accessToken:\s*customerText\(128\)/);
    assert.match(proof, /contact:\s*customerText\(120\)/);
    assert.match(proof, /orderNumber:\s*orderReferenceInput/);
    assert.deepEqual(checkPaymentProofFile({ size: PAYMENT_PROOF_MAX_BYTES + 1, type: "image/png" }), {
      ok: false,
      error: PAYMENT_PROOF_TOO_LARGE_MESSAGE,
    });
    assert.equal(checkPaymentProofFile({ size: 0, type: "image/png" }).ok, false);
  });

  test("support requests are length-capped before insert and dispute text is bounded", () => {
    const support = read("../routes/support.tsx");
    assert.match(support, /validateSupportForm\(\{ issueType, orderNumber, description \}\)/);
    assert.match(support, /maxLength=\{MAX_SUPPORT_DESCRIPTION_LENGTH\}/);
    assert.match(support, /maxLength=\{MAX_SUPPORT_ORDER_NUMBER_LENGTH\}/);
    const admin = read("./admin.functions.ts");
    const dispute = admin.slice(admin.indexOf("export const createOrderDispute"));
    assert.match(dispute.slice(0, 1500), /reason:\s*customerText\(1000/);
    assert.match(dispute.slice(0, 400), /safeAdminServerErrors, requireSupabaseAuth/);
  });

  test("invalid public input returns one safe message without schema details", () => {
    assert.throws(
      () => parsePublicInput(() => customerText(10).parse("x".repeat(500))),
      (error: unknown) => error instanceof Error && error.message === ORDER_INPUT_INVALID_MESSAGE,
    );
  });
});
