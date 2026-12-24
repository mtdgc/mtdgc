import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { PageHero } from "@/components/sections/page-hero";
import { LifeBuoy, PackageX, RotateCcw, UserX, type LucideIcon } from "lucide-react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { loadSupabaseClientIfSession } from "@/integrations/supabase/lazy-client";
import { submitSupportTicket } from "@/lib/support.functions";
import { readSupportSubmitResult, supportSubmitFailureMessage } from "@/lib/support-submit";
import { SITE_URL, WHATSAPP_DISPLAY, whatsappLink } from "@/lib/format";
import { paymentUploadAnswer } from "@/lib/customer-copy";
import { isPayIdEnabled } from "@/lib/payments";
import { CUSTOMER_CREDENTIAL_WARNING } from "@/lib/supplier-safety";
import { MAX_SUPPORT_DESCRIPTION_LENGTH, MAX_SUPPORT_ORDER_NUMBER_LENGTH } from "@/lib/server-input-validation";
import { clearSupportFieldError, firstInvalidSupportField, validateSupportForm, buildSupportTicketData, type SupportField, type SupportFieldErrors } from "@/lib/support-form";
import { restoreSupportDraft, restoreSupportIssueType, SUPPORT_ISSUE_TYPES, type SupportIssueType } from "@/lib/support-issues";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "@/lib/safe-storage";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";
import { withUiTimeout } from "@/lib/ui-timeout";
import { breadcrumbLd, pageLd, canonicalLinks } from "@/lib/seo";

export const Route = createFileRoute("/support")({
  head: () => ({
    meta: [
      { title: "Contact MTDGC | Matrix Digital Goods & Commerce" },
      {
        name: "description",
        content:
          "Contact MTDGC, Matrix Digital Goods & Commerce, on WhatsApp or the support form. Order help, delivery questions and refunds for customers in Nepal and Australia.",
      },
      { property: "og:title", content: "Contact MTDGC | Matrix Digital Goods & Commerce" },
      { property: "og:description", content:
          "Contact MTDGC, Matrix Digital Goods & Commerce, on WhatsApp or the support form. Order help, delivery questions and refunds for customers in Nepal and Australia.",
      },
      { name: "twitter:title", content: "Contact MTDGC | Matrix Digital Goods & Commerce" },
      { name: "twitter:description", content: "Contact MTDGC, Matrix Digital Goods & Commerce, on WhatsApp or the support form. Order help, delivery questions and refunds for customers in Nepal and Australia." },
      { property: "og:url", content: `${SITE_URL}/support` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: `${SITE_URL}/og/mtdgc.png` },
      { property: "og:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:image", content: `${SITE_URL}/og/mtdgc.png` },
      { name: "twitter:image:alt", content: "MTDGC, the digital marketplace for Nepal and Australia" },
    ],
    links: canonicalLinks(`${SITE_URL}/support`),
    scripts: [
      pageLd("ContactPage", "Contact MTDGC", "/support", "Contact MTDGC, Matrix Digital Goods & Commerce, for order help in Nepal and Australia.", { contactPoint: { "@type": "ContactPoint", contactType: "customer support", telephone: "+9779740204403", url: `${SITE_URL}/support`, availableLanguage: ["English"] } }),
      breadcrumbLd([{ name: "Home", path: "/" }, { name: "Support", path: "/support" }]),
    ],
  }),
  component: SupportPage,
});

const DRAFT_KEY = "mtdgc-support-draft";

const SUPPORT_ANSWERS = [
  ["My top-up or code does not work", "Check the region and the details on your order. Send support your order number and any error message. Replacements and refunds follow our refund policy."],
  ["My delivery is delayed", "Delivery follows payment verification. Payment checks or supplier downtime can cause delays. If it is taking longer than expected, contact support with your order number."],
  ["When will a refund arrive?", "Contact support to check the refund status. We do not promise a fixed refund time. If we cannot deliver, a full refund applies; other requests follow the refund policy."],
  ["Which details do you need?", "Send your order number and a description of the problem. Include the details the listing asked for, such as your player ID. Never send passwords, OTPs or payment PINs."],
  ["How do I pay and upload a screenshot?", paymentUploadAnswer(isPayIdEnabled())],
  ["Where can I find my order number?", "Your order number is on the confirmation page and, for signed-in orders, in Your orders. Tracking also requires the contact details used for the order; the order number alone does not reveal it."],
] as const;

function SupportPage() {
  const [issueType, setIssueType] = useState<SupportIssueType>(SUPPORT_ISSUE_TYPES[0]);
  const supportUrl = whatsappLink("Hello MTDGC, I need help with an order.");
  const [orderNumber, setOrderNumber] = useState("");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "signin" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<SupportFieldErrors>({});
  const issueRef = useRef<HTMLSelectElement>(null);
  const orderRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const submitGuard = useRef(createSubmissionGuard());

  // Editing a field clears its own inline error straight away; the other fields keep theirs until edited.
  const clearFieldError = (field: SupportField) => {
    setFieldErrors((current) => clearSupportFieldError(current, field));
  };

  useEffect(() => {
    try {
      const raw = safeStorageGet("session", DRAFT_KEY);
      if (!raw) return;
      const d = restoreSupportDraft(raw);
      if (!d) {
        safeStorageRemove("session", DRAFT_KEY);
        return;
      }
      if (d.issueType) setIssueType(d.issueType);
      setOrderNumber(d.orderNumber);
      setDescription(d.description);
      safeStorageRemove("session", DRAFT_KEY);
    } catch { /* ignore */ }
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (status === "sending" || submitGuard.current.pending()) return;
    if (website) return;
    const nextErrors = validateSupportForm({ issueType, orderNumber, description });
    const firstInvalid = firstInvalidSupportField(nextErrors);
    setFieldErrors(nextErrors);
    if (firstInvalid) {
      setErrorMessage(null);
      setStatus("idle");
      const target = { issueType: issueRef, orderNumber: orderRef, description: descriptionRef }[firstInvalid];
      window.setTimeout(() => target.current?.focus(), 0);
      return;
    }
    const validated = { data: buildSupportTicketData({ issueType, orderNumber, description }) };
    if (!submitGuard.current.begin()) return;
    setErrorMessage(null);
    setStatus("sending");
    try {
    // The wait is bounded so a hung request cannot leave the button stuck on "Sending".
    // The request itself is not aborted; a late result is ignored and the typed request stays in the fields.
    let failureMessage: string | null = null;
    // Kept so an offline or dropped connection can get calm connection advice below.
    let submitFailure: unknown = null;
    const outcome = await withUiTimeout((async (): Promise<"signin" | "invalid" | "error" | "sent"> => {
      // Signed-out visitors have no stored session, so they get the sign-in prompt without downloading Supabase JS.
      const supabase = await loadSupabaseClientIfSession();
      const user = supabase ? (await supabase.auth.getUser()).data.user : null;
      if (!supabase || !user) return "signin";
      // The ticket is saved by a server function that re-checks the fields and writes with the caller's own session.
      let result: unknown;
      try {
        result = await submitSupportTicket({
          data: {
            issueType: validated.data.issue_type,
            orderNumber: validated.data.order_number ?? "",
            description: validated.data.description,
          },
        });
      } catch (caught) {
        submitFailure = caught ?? new Error("support submit failed");
        return "error";
      }
      const status = readSupportSubmitResult(result);
      if (status === "invalid") {
        failureMessage = supportSubmitFailureMessage(result, "We could not send your request right now. Please try again or message us on WhatsApp.");
      }
      return status;
    })());
    if (outcome === "signin") {
      safeStorageSet("session", DRAFT_KEY, JSON.stringify({ issueType, orderNumber, description }));
      setStatus("signin");
    } else if (outcome === "invalid") {
      setErrorMessage(failureMessage);
      setStatus("error");
    } else if (outcome === "error") {
      setErrorMessage(customerFailureMessage(submitFailure, "We could not send your request right now. Please try again or message us on WhatsApp."));
      setStatus("error");
    } else {
      setStatus("sent");
    }
    } catch (caught) {
      // A network failure must not leave the form stuck on "Sending"; the typed request stays in the fields.
      setErrorMessage(customerFailureMessage(caught, "We could not send your request right now. Please try again or message us on WhatsApp."));
      setStatus("error");
    } finally {
      submitGuard.current.end();
    }
  };

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-4xl px-4 pb-16 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Support" }]} />
        <PageHero
          variant="split"
          icon={LifeBuoy}
          eyebrow="MTDGC · Matrix Digital Goods & Commerce"
          title="Contact MTDGC"
          intro={`Support for customers in Nepal and Australia. WhatsApp ${WHATSAPP_DISPLAY}, or send a request with your order number.`}
        >
        <div className="mt-5 flex flex-wrap gap-2">
          {supportUrl && (
            <Button asChild size="lg">
              <a href={supportUrl} target="_blank" rel="noopener noreferrer">
                Message MTDGC on WhatsApp
              </a>
            </Button>
          )}
          <Button asChild variant="outline" size="lg"><Link to="/track-order">Track an order</Link></Button>
        </div>
        </PageHero>

        <section className="mt-10 grid gap-3 md:grid-cols-3" aria-label="Common issues">
          {([
            ["Wrong player ID", "Tell us straight away with your order number. If the top-up has not been sent yet we can correct the ID before delivery.", UserX],
            ["Order not delivered", "Send your order number. We check the fulfilment status and tell you where the order is in the process.", PackageX],
            ["Refund request", "Refunds are reviewed before fulfilment. Once a code is revealed or currency is credited, the order cannot be reversed.", RotateCcw],
          ] as Array<[string, string, LucideIcon]>).map(([title, body, Icon]) => (
            <article key={title} className="rounded-2xl border border-border border-l-2 border-l-primary bg-card p-4">
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10">
                  <Icon className="size-5 text-primary" />
                </span>
                <h2 className="font-display text-sm font-medium">{title}</h2>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{body}</p>
            </article>
          ))}
        </section>

        <section className="mt-10" aria-labelledby="support-answers">
          <h2 id="support-answers" className="font-display text-lg font-medium">Order questions</h2>
          <div className="mt-3 divide-y divide-border">
            {SUPPORT_ANSWERS.map(([question, answer]) => <details key={question} className="py-2"><summary className="min-h-11 cursor-pointer py-3 font-display text-sm">{question}</summary><p className="pb-3 text-sm text-muted-foreground">{answer}</p></details>)}
          </div>
          <Link to="/policies/refunds" className="inline-flex min-h-11 items-center text-sm text-primary underline">Read the refund policy</Link>
        </section>

        <section className="mt-10 rounded-2xl border border-primary/30 bg-card p-4 md:p-6">
          <h2 className="font-display text-lg font-medium">Raise a support request</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Support requests are stored on your MTDGC account, so you need to be signed in to send one.
          </p>
          <form onSubmit={submit} className="mt-4 grid gap-3 md:max-w-xl" noValidate>
            <input id="support-website" name="website" value={website} onChange={(event) => setWebsite(event.target.value)} className="sr-only" tabIndex={-1} autoComplete="off" aria-hidden="true" />
            <div>
            <label htmlFor="support-issue" className="block">
              <span className="font-display text-xs text-muted-foreground">Issue type</span>
              <select
                ref={issueRef}
                id="support-issue"
                name="issueType"
                value={issueType}
                aria-invalid={fieldErrors.issueType ? true : undefined}
                aria-describedby={fieldErrors.issueType ? "support-issue-error" : undefined}
                onChange={(event) => {
                  setIssueType(restoreSupportIssueType(event.target.value));
                  clearFieldError("issueType");
                }}
                className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-2 font-display text-sm aria-[invalid=true]:border-destructive"
              >
                {SUPPORT_ISSUE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </label>
            {fieldErrors.issueType && <p id="support-issue-error" className="mt-1 text-sm text-destructive">{fieldErrors.issueType}</p>}
            </div>
            <div>
            <label htmlFor="support-order" className="block">
              <span className="font-display text-xs text-muted-foreground">Order number, if you have one</span>
              <input
                ref={orderRef}
                id="support-order"
                name="orderNumber"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={MAX_SUPPORT_ORDER_NUMBER_LENGTH}
                aria-invalid={fieldErrors.orderNumber ? true : undefined}
                aria-describedby={fieldErrors.orderNumber ? "support-order-error" : undefined}
                value={orderNumber}
                onChange={(event) => {
                  setOrderNumber(event.target.value);
                  clearFieldError("orderNumber");
                }}
                className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {fieldErrors.orderNumber && <p id="support-order-error" className="mt-1 text-sm text-destructive">{fieldErrors.orderNumber}</p>}
            </div>
            <div>
            <label htmlFor="support-description" className="block">
              <span className="font-display text-xs text-muted-foreground">What happened</span>
            </label>
            <span id="support-description-safety" role="note" className="mt-1 block text-xs text-muted-foreground">{CUSTOMER_CREDENTIAL_WARNING}</span>
            <textarea
              ref={descriptionRef}
              id="support-description"
              name="description"
              autoComplete="off"
              aria-invalid={fieldErrors.description ? true : undefined}
              aria-describedby={fieldErrors.description ? "support-description-safety support-description-error" : "support-description-safety"}
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                clearFieldError("description");
              }}
              rows={4}
              maxLength={MAX_SUPPORT_DESCRIPTION_LENGTH}
              required
              className="mt-1 min-h-11 w-full rounded-md border border-border bg-card p-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
            />
            {fieldErrors.description && <p id="support-description-error" className="mt-1 text-sm text-destructive">{fieldErrors.description}</p>}
            </div>
            <div>
              <Button type="submit" className="min-h-11" disabled={status === "sending"}>
                {status === "sending" ? "Sending" : "Send request"}
              </Button>
            </div>
            {Object.keys(fieldErrors).length > 0 && (
              <p role="alert" className="sr-only">Please check the highlighted fields.</p>
            )}
            {status === "sent" && <p role="status" className="text-sm text-success">Your request has been recorded.</p>}
            {status === "signin" && (
              <p role="alert" className="text-sm text-muted-foreground">
                Please <Link to="/auth" search={{ redirect: "/support" }} className="text-primary">sign in</Link> to send a support request, or message us on
                WhatsApp instead.
              </p>
            )}
            {status === "error" && <p role="alert" className="text-sm text-destructive">{errorMessage ?? "We could not send your request right now. Please try again or message us on WhatsApp."}</p>}
          </form>
        </section>

      </main>
      <SiteFooter />
    </div>
  );
}
