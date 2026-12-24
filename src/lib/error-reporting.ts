import { reportIfUnexpected, type OrderFlowSource } from "./unexpected-errors";

type SentryModule = typeof import("@sentry/react");

let sentryPromise: Promise<SentryModule | null> | null = null;

function loadSentry(): Promise<SentryModule | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const dsn = import.meta.env["VITE_SENTRY_DSN"];
  if (!dsn) return Promise.resolve(null);

  if (!sentryPromise) {
    sentryPromise = Promise.all([
      import("@sentry/react"),
      import("./sentry-scrub"),
    ])
      .then(([Sentry, { scrubBreadcrumb, scrubEvent, scrubStreamedSpan }]) => {
        Sentry.init({
          dsn,
          environment: import.meta.env.MODE,
          integrations: [Sentry.browserTracingIntegration()],
          tracesSampleRate: 0.1,
          // Sentry v11 collects user info (including an inferred IP address), cookies, headers, query strings and
          // request bodies by default. Turn all of that off, then scrub personal details from what is still sent.
          dataCollection: {
            userInfo: false,
            cookies: false,
            httpHeaders: false,
            httpBodies: [],
            urlQueryParams: false,
            stackFrameVariables: false,
          },
          beforeSend: (event) => scrubEvent(event),
          // Sentry v11 streams spans by default and ignores beforeSendTransaction, so scrub each span.
          beforeSendSpan: (span) => scrubStreamedSpan(span),
          beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
        });
        return Sentry;
      })
      .catch(() => null);
  }

  return sentryPromise;
}

/**
 * Lazily initialize Sentry in the browser only when VITE_SENTRY_DSN is configured.
 * Keeps @sentry/react out of the initial root storefront bundle.
 */
export function initErrorReporting(): void {
  void loadSentry();
}

/**
 * Report an error caught by a React error boundary.
 * Prod React does not rethrow boundary-caught errors to window.onerror, so send them
 * to Sentry explicitly. This is a no-op when Sentry is not configured (no VITE_SENTRY_DSN).
 */
export function reportAppError(error: unknown, context: Record<string, unknown> = {}) {
  // Reporting must never break the recovery UI: every failure here (missing window APIs, a blocked or
  // failing Sentry chunk, a throwing captureException) is swallowed.
  try {
    if (typeof window === "undefined") return;
    let route: string | undefined;
    try {
      route = window.location.pathname;
    } catch {
      route = undefined;
    }
    void loadSentry()
      .then((Sentry) => {
        try {
          Sentry?.captureException(error, {
            tags: { source: "react_error_boundary" },
            extra: { route, ...context },
          });
        } catch {
          /* reporting unavailable */
        }
      })
      .catch(() => {
        /* reporting unavailable */
      });
  } catch {
    /* reporting unavailable */
  }
}

/**
 * Report an unexpected failure from placing an order, uploading a payment proof or looking up an order.
 * Only a source tag is attached: no form values, order number, token or request body. Expected outcomes
 * (validation, rate limits, not found, known messages, offline) are filtered out and never reported.
 */
export function reportOrderFlowError(source: OrderFlowSource, error: unknown): void {
  if (typeof window === "undefined") return;
  reportIfUnexpected(source, error, (err, tag) => {
    void loadSentry().then((Sentry) => {
      Sentry?.captureException(err, { tags: { source: tag } });
    });
  });
}
