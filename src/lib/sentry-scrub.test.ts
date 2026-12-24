import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import { REDACTED, scrubBreadcrumb, scrubEvent, scrubStreamedSpan, scrubText, scrubUrl } from "./sentry-scrub";

// Obviously fake values only. No DSN, key or real customer data appears in this file.
const EMAIL = "fake.buyer@example.invalid";
const PHONE = "+61 400 000 000";
const PLAYER_ID = "5123456789";
const ORDER = "MT0123456789ABCDEF0123456789ABCDEF";
const TOKEN = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJlZmFrZQ";
const FILE = "jane-citizen-esewa-receipt.jpg";
const TXN = "TXN99887766";

function json(value: unknown) {
  return JSON.stringify(value);
}

function assertClean(value: unknown) {
  const text = json(value);
  for (const secret of [
    EMAIL,
    PHONE,
    PLAYER_ID,
    ORDER,
    TOKEN,
    JWT,
    FILE,
    TXN,
    "Jane Citizen",
    "Nick_Fake",
    "0400000000",
  ]) {
    assert.equal(text.includes(secret), false, `leaked ${secret} in ${text}`);
  }
}

describe("sentry scrubber", () => {
  test("text keeps the error but removes emails, numbers, order refs and tokens", () => {
    const out = scrubText(
      `Lookup failed for ${EMAIL} phone ${PHONE} player ${PLAYER_ID} order ${ORDER} token ${TOKEN} jwt ${JWT}`,
    );
    assertClean(out);
    assert.match(
      out,
      /^Lookup failed for \[email\] phone \[number\] player \[number\] order \[order\] token \[redacted\] jwt \[redacted\]$/,
    );
    assert.equal(
      scrubText("Cannot read properties of undefined (reading 'id')"),
      "Cannot read properties of undefined (reading 'id')",
    );
    assert.equal(scrubText("Bearer abc.def-123"), `Bearer ${REDACTED}`);
    assert.equal(
      scrubText("Order MT123456 and MTDGC-AB12-CD34 failed"),
      "Order [order] and [order] failed",
    );
  });

  test("urls keep their path shape only", () => {
    assert.equal(
      scrubUrl(`https://mtdgc.com/order/${ORDER}?t=${TOKEN}&contact=${EMAIL}#x`),
      "https://mtdgc.com/order/[id]?[filtered]",
    );
    assert.equal(scrubUrl(`/order/${ORDER}`), "/order/[id]");
    assert.equal(scrubUrl("/checkout"), "/checkout");
    assert.equal(scrubUrl(`/track-order?email=${EMAIL}`), "/track-order?[filtered]");
    assert.equal(
      scrubUrl("https://mtdgc.com/assets/index-AbC123.js"),
      "https://mtdgc.com/assets/index-AbC123.js",
    );
  });

  test("error events lose request data, user, sensitive extras and breadcrumb PII", () => {
    const event = {
      type: undefined,
      message: `Order ${ORDER} failed for ${EMAIL}`,
      request: {
        url: `https://mtdgc.com/order/${ORDER}?t=${TOKEN}`,
        query_string: `t=${TOKEN}`,
        cookies: { sb: TOKEN },
        data: { name: "Jane Citizen", phone: PHONE },
        headers: {
          "User-Agent": "Mozilla/5.0",
          Authorization: `Bearer ${JWT}`,
          Cookie: `sb=${TOKEN}`,
          Referer: `https://mtdgc.com/order/${ORDER}?t=${TOKEN}`,
        },
      },
      user: { email: EMAIL, ip_address: "{{auto}}" },
      exception: {
        values: [
          {
            type: "Error",
            value: `Upload of ${FILE} failed for transaction ${TXN} ref, contact ${PHONE}`,
            stacktrace: {
              frames: [
                {
                  filename: `https://mtdgc.com/order/${ORDER}?t=${TOKEN}`,
                  function: "submit",
                  vars: { accessToken: TOKEN },
                },
              ],
            },
          },
        ],
      },
      extra: {
        route: `/order/${ORDER}`,
        boundary: "tanstack_root_error_component",
        fields: { nickname: "Nick_Fake", playerId: PLAYER_ID },
        transactionRef: TXN,
        fileName: FILE,
        accessToken: TOKEN,
        note: `call me on ${PHONE}`,
        nested: { deeper: { contact: EMAIL, text: `email ${EMAIL}` } },
        message: `Saved ${ORDER} for ${PHONE}`,
      },
      contexts: {
        browser: { name: "Chrome" },
        form: { email: EMAIL },
        trace: {
          trace_id: "0123456789abcdef0123456789abcdef",
          op: "pageload",
          description: `/order/${ORDER}`,
        },
      },
      tags: { source: "place_order" },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: `/order/${ORDER}?t=${TOKEN}`, to: `/track-order?email=${EMAIL}` },
        },
        {
          category: "fetch",
          data: {
            url: `https://mtdgc.com/_serverFn/x?payload=${EMAIL}`,
            method: "POST",
            status_code: 500,
          },
        },
        { category: "ui.input", message: `input[name="phone"] ${PHONE}` },
        {
          category: "console",
          message: `Saved order ${ORDER} for ${EMAIL}`,
          data: { arguments: [EMAIL, PLAYER_ID] },
        },
      ],
    };
    const out = scrubEvent(event);
    assertClean(out);
    assert.equal(out.user, undefined);
    assert.deepEqual(Object.keys(out.request ?? {}), ["url", "headers"]);
    assert.equal(out.request?.url, "https://mtdgc.com/order/[id]?[filtered]");
    assert.deepEqual(out.request?.headers, {
      "User-Agent": "Mozilla/5.0",
      Referer: "https://mtdgc.com/order/[id]?[filtered]",
    });
    assert.equal(out.exception.values[0]?.type, "Error");
    assert.match(out.exception.values[0]?.value ?? "", /^Upload of /);
    assert.equal("vars" in (out.exception.values[0]?.stacktrace.frames[0] ?? {}), false);
    assert.equal(out.extra.route, "/order/[id]");
    assert.equal(out.extra.boundary, "tanstack_root_error_component");
    assert.equal(out.extra.fields, REDACTED);
    assert.equal(out.extra.accessToken, REDACTED);
    assert.equal(out.tags.source, "place_order");
    assert.equal(out.contexts.browser.name, "Chrome");
    assert.equal(out.contexts.trace.trace_id, "0123456789abcdef0123456789abcdef");
    assert.equal(out.contexts.trace.description, "/order/[id]");
    assert.equal(out.breadcrumbs[1]?.data?.["status_code"], 500);
    assert.equal(out.breadcrumbs[1]?.data?.["method"], "POST");
  });

  test("the payment screenshot file name is removed from error text", () => {
    const out = scrubText(`Could not upload ${FILE}`);
    assert.equal(out.includes("jane"), false, out);
  });

  test("breadcrumbs and transactions are scrubbed", () => {
    assertClean(
      scrubBreadcrumb({
        category: "navigation",
        message: `/order/${ORDER}`,
        data: { to: `/order/${ORDER}?t=${TOKEN}` },
      }),
    );
    const tx = scrubEvent({
      type: "transaction",
      transaction: `/order/${ORDER}`,
      request: { url: `https://mtdgc.com/order/${ORDER}?t=${TOKEN}` },
      spans: [
        {
          description: `GET https://mtdgc.com/order/${ORDER}?t=${TOKEN}`,
          data: { url: `https://mtdgc.com/order/${ORDER}?t=${TOKEN}`, "http.query": `?t=${TOKEN}` },
        },
      ],
    });
    assertClean(tx);
    assert.equal(tx.transaction, "/order/[id]");
    assert.equal(tx.spans[0]?.description, "GET https://mtdgc.com/order/[id]?[filtered]");
  });
});

describe("streamed span scrubber (Sentry v11 beforeSendSpan)", () => {
  test("span name loses order references and query strings", () => {
    const span = scrubStreamedSpan({
      name: "GET /order/" + ORDER + "?t=" + TOKEN,
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      span_id: "b7ad6b7169203331",
      status: "ok",
      is_segment: true,
    });
    assert.equal(span.name, "GET /order/[id]?[filtered]");
    assert.equal(span.trace_id, "0af7651916cd43dd8448eb211c80319c");
    assert.equal(span.span_id, "b7ad6b7169203331");
    assert.equal(span.status, "ok");
    assertClean(span);
  });

  test("full URL names keep origin and path shape only", () => {
    const span = scrubStreamedSpan({ name: "GET https://mtdgc.com/order/" + ORDER + "?contact=" + EMAIL });
    assert.equal(span.name, "GET https://mtdgc.com/order/[id]?[filtered]");
    assertClean(span);
  });

  test("attributes lose URLs with query strings, emails, player IDs, phones and tokens", () => {
    const span = scrubStreamedSpan({
      name: "pageload",
      attributes: {
        "sentry.op": "pageload",
        "url.full": "https://mtdgc.com/order/" + ORDER + "?contact=" + encodeURIComponent(EMAIL),
        "http.query": "?t=" + TOKEN,
        "http.fragment": "#access=" + TOKEN,
        email: EMAIL,
        player_id: PLAYER_ID,
        "user.email": EMAIL,
        authorization: "Bearer " + TOKEN,
        detail: "receipt " + FILE + " ref " + TXN,
        count: 3,
        ok: true,
      },
    });
    assertClean(span);
    assert.equal(span.attributes["sentry.op"], "pageload");
    assert.equal(span.attributes["url.full"], "https://mtdgc.com/order/[id]?[filtered]");
    assert.equal(span.attributes.count, 3);
    assert.equal(span.attributes.ok, true);
  });

  test("typed attribute objects are scrubbed inside their value", () => {
    const span = scrubStreamedSpan({
      name: "navigation",
      attributes: { "url.path": { value: "/order/" + ORDER + "?t=" + TOKEN, type: "string" } },
    });
    assert.deepEqual(span.attributes["url.path"], { value: "/order/[id]?[filtered]", type: "string" });
    assertClean(span);
  });

  test("span links are scrubbed and the input span is not mutated", () => {
    const input = {
      name: "child",
      links: [
        { trace_id: "t1", span_id: "s1", attributes: { "url.full": "/order/" + ORDER + "?t=" + TOKEN, email: EMAIL } },
        { trace_id: "t2", span_id: "s2" },
      ],
    };
    const before = JSON.stringify(input);
    const span = scrubStreamedSpan(input);
    assert.equal(JSON.stringify(input), before);
    assertClean(span);
    assert.equal(span.links[0]?.attributes?.["url.full"], "/order/[id]?[filtered]");
    assert.equal(span.links[1]?.span_id, "s2");
  });

  test("spans without name, attributes or links pass through unchanged", () => {
    assert.deepEqual(scrubStreamedSpan({ trace_id: "x", span_id: "y" }), { trace_id: "x", span_id: "y" });
  });
});

describe("Sentry browser wiring", () => {
  const source = readFileSync(new URL("./error-reporting.ts", import.meta.url), "utf8");

  test("uses beforeSendSpan for streamed spans and never passes beforeSendTransaction", () => {
    assert.match(source, /beforeSendSpan:\s*\(span\)\s*=>\s*scrubStreamedSpan\(span\)/);
    assert.doesNotMatch(source, /beforeSendTransaction\s*:/);
    assert.match(source, /beforeSend:\s*\(event\)\s*=>\s*scrubEvent\(event\)/);
    assert.match(source, /beforeBreadcrumb:\s*\(breadcrumb\)\s*=>\s*scrubBreadcrumb\(breadcrumb\)/);
  });

  test("the installed Sentry SDK defaults to the streamed trace lifecycle", async () => {
    const core = readFileSync(new URL("../../node_modules/@sentry/core/build/cjs/client.js", import.meta.url), "utf8");
    assert.ok(core.includes(`traceLifecycle: options.traceLifecycle === "static" ? "static" : "stream"`));
  });
});
