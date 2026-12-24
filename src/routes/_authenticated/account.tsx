import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useCallback, useEffect, useRef, useState } from "react";

import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { clearExplicitSignOut, markExplicitSignOut } from "@/lib/auth-session-events";
import { getBrowserStorage } from "@/lib/safe-storage";
import { customerFailureMessage } from "@/lib/offline-errors";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { formatMoney, orderStatusLabel, orderStatusTone, orderStatusToneClass, SITE_URL } from "@/lib/format";
import {
  ACCOUNT_LOAD_FAILED_MESSAGE,
  PROFILE_FIELD_IDS,
  clearProfileFieldError,
  firstInvalidProfileField,
  profileFieldErrorId,
  validateProfileForm,
  type ProfileField,
  type ProfileFieldErrors,
} from "@/lib/account-form";
import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import { withDbTimeout } from "@/lib/db-timeout";
import { ACCOUNT_RETRY_FAILED_STATUS, RETRYING_STATUS } from "@/lib/customer-safe-errors";
import { MAX_PROFILE_DISPLAY_NAME_LENGTH, MAX_PROFILE_EMAIL_LENGTH, MAX_PROFILE_PHONE_LENGTH } from "@/lib/server-input-validation";
import { isMissingJourneyColumnError, orderGiftBadge } from "@/lib/market-journeys";
import { withUiTimeout } from "@/lib/ui-timeout";
import { Gift } from "lucide-react";
import { formatDateOrFallback } from "@/lib/datetime";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "Your account | MTDGC" },
      { name: "description", content: "Your MTDGC profile, order history, wishlist and support requests." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Your account | MTDGC" },
      { property: "og:description", content: "Your MTDGC profile, order history, wishlist and support requests." },
      { name: "twitter:title", content: "Your account | MTDGC"  },
      { name: "twitter:description", content: "Your MTDGC profile, order history, wishlist and support requests."  },
      { property: "og:url", content: `${SITE_URL}/account` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: canonicalLinks(`${SITE_URL}/account`),
  }),
  component: AccountPage,
});

type OrderRow = { id: string; order_number: string; status: string; currency?: string | null; total_minor: number; created_at: string; market_journey?: string | null; recipient_name?: string | null };
type WishRow = { product_id: string; products: { slug: string; name: string } | null };
type TicketRow = { id: string; issue_type: string; status: string; created_at: string };

function AccountPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [deliveryEmail, setDeliveryEmail] = useState("");
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [wishlist, setWishlist] = useState<WishRow[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({});
  const [validationFailed, setValidationFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const retryingLoad = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeadingAfterRetry = useRef(false);
  const displayNameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const deliveryEmailRef = useRef<HTMLInputElement>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const saveGuard = useRef(createSubmissionGuard());

  useEffect(() => {
    let active = true;
    // A retry keeps the error alert and its Retry button mounted, so keyboard focus stays on the button.
    const isRetry = retryingLoad.current;
    if (isRetry) {
      setRetrying(true);
      setRetryStatus(RETRYING_STATUS);
    } else {
      setLoading(true);
      setLoadError(false);
    }
    const finish = (failed: boolean) => {
      if (!active) return;
      setLoadError(failed);
      setLoading(false);
      if (isRetry) {
        retryingLoad.current = false;
        setRetrying(false);
        setRetryStatus(failed ? ACCOUNT_RETRY_FAILED_STATUS : "");
        if (!failed) focusHeadingAfterRetry.current = true;
      }
    };
    (async () => {
     try {
      // Read-only account loads are bounded so a hung database shows the Retry notice instead of loading forever.
      // auth.getUser does not accept an abort signal; the race still bounds the wait.
      const { data: userData } = await withDbTimeout(() => supabase.auth.getUser());
      const user = userData.user;
      if (!user) {
        finish(false);
        return;
      }
      if (active) setEmail(user.email ?? "");

      const userId = user.id;
      const [profile, orderRows, wishRows, ticketRows] = await withDbTimeout((signal) => Promise.all([
        supabase.from("profiles").select("display_name, phone, delivery_email").eq("id", userId).abortSignal(signal).maybeSingle(),
        (async () => {
          // Journey and recipient let gift orders show their badge; before that migration, read without them.
          const withJourney = await supabase.from("orders").select("id, order_number, status, currency, total_minor, created_at, market_journey, recipient_name").order("created_at", { ascending: false }).abortSignal(signal);
          if (withJourney.error && isMissingJourneyColumnError(withJourney.error)) {
            return supabase.from("orders").select("id, order_number, status, currency, total_minor, created_at").order("created_at", { ascending: false }).abortSignal(signal);
          }
          return withJourney;
        })(),
        supabase.from("wishlist_items").select("product_id, products(slug, name)").abortSignal(signal),
        supabase.from("support_tickets").select("id, issue_type, status, created_at").order("created_at", { ascending: false }).abortSignal(signal),
      ]));
      if (!active) return;
      if (!profile.error && !profile.data) {
        // Bounded too, so a hung profile insert cannot leave the account page loading forever.
        // The insert itself is not aborted (writes are never aborted by a timeout).
        await withUiTimeout(supabase.from("profiles").upsert({ id: user.id }, { onConflict: "id", ignoreDuplicates: true }));
      }
      setDisplayName(profile.data?.display_name ?? "");
      setPhone(profile.data?.phone ?? "");
      setDeliveryEmail(profile.data?.delivery_email ?? "");
      setOrders((orderRows.data ?? []) as OrderRow[]);
      setWishlist((wishRows.data ?? []) as unknown as WishRow[]);
      setTickets((ticketRows.data ?? []) as TicketRow[]);
      // A failed read must not look like an empty account.
      finish([profile, orderRows, wishRows, ticketRows].some((result) => result.error));
     } catch {
      // Never surface raw client, configuration or database error text.
      finish(true);
     }
    })();
    return () => {
      active = false;
    };
  }, [loadAttempt]);

  const retryLoad = useCallback(() => {
    if (retryingLoad.current) return;
    retryingLoad.current = true;
    setLoadAttempt((n) => n + 1);
  }, []);

  // After a successful retry the alert is gone, so move focus to the page heading instead of <body>.
  useEffect(() => {
    if (!focusHeadingAfterRetry.current || loadError || retrying) return;
    focusHeadingAfterRetry.current = false;
    headingRef.current?.focus();
  }, [loadError, retrying]);

  const editField = (field: ProfileField, value: string) => {
    if (field === "displayName") setDisplayName(value);
    else if (field === "phone") setPhone(value);
    else setDeliveryEmail(value);
    setSaved(false);
    setFieldErrors((current) => clearProfileFieldError(current, field));
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || saveGuard.current.pending()) return;
    const validated = validateProfileForm({ displayName, phone, deliveryEmail });
    if (!validated.ok) {
      setSaved(false);
      setSaveError(null);
      setFieldErrors(validated.errors);
      setValidationFailed(true);
      const firstInvalid = firstInvalidProfileField(validated.errors);
      if (firstInvalid) {
        const target = { displayName: displayNameRef, phone: phoneRef, deliveryEmail: deliveryEmailRef }[firstInvalid];
        window.setTimeout(() => target.current?.focus(), 0);
      }
      return;
    }
    if (!saveGuard.current.begin()) return;
    setFieldErrors({});
    setValidationFailed(false);
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      // The wait is bounded so a hung request cannot leave the button stuck on "Saving".
      // The save itself is not aborted; a late result is ignored.
      await withUiTimeout((async () => {
        const { data: userData } = await supabase.auth.getUser();
        const user = userData.user;
        if (!user) throw new Error("Sign in again to save your profile.");
        const { error } = await supabase
          .from("profiles")
          .upsert({ id: user.id, ...validated.data });
        if (error) throw error;
      })());
      setSaved(true);
    } catch (caught) {
      setSaveError(customerFailureMessage(caught, "Your profile could not be saved. Please try again."));
    } finally {
      saveGuard.current.end();
      setSaving(false);
    }
  };

  const [signOutError, setSignOutError] = useState<string | null>(null);
  const signOut = async () => {
    setSignOutError(null);
    try {
      // Tells the signed-in layout this sign-out goes to "/", so it does not send the visitor to /auth.
      markExplicitSignOut(getBrowserStorage("session"));
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch (caught) {
      // A failed sign-out leaves the session in place, so say so instead of raising an unhandled rejection.
      clearExplicitSignOut(getBrowserStorage("session"));
      setSignOutError(customerFailureMessage(caught, "We could not sign you out. Please try again."));
      return;
    }
    await navigate({ to: "/" });
  };

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-4xl px-4 pb-16 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="font-display text-[26px] font-medium focus:outline-none md:text-4xl">Your account</h1>
          <Button type="button" variant="outline" className="min-h-11" onClick={signOut}>Sign out</Button>
        </div>
        {signOutError && <p role="alert" className="mt-2 text-sm text-destructive" data-sign-out-error>{signOutError}</p>}
        <p className="mt-2 text-sm text-muted-foreground">{email}</p>
        {loadError && (
          <div className="mt-4 rounded-xl border border-border bg-background/40 p-4 text-sm" data-account-load-error>
            <p role="alert" className="font-display font-medium">{ACCOUNT_LOAD_FAILED_MESSAGE}</p>
            <FocusSafeRetryButton retrying={retrying} onRetry={retryLoad} statusId="account-retry-status" className="mt-3" />
            <RetryStatus id="account-retry-status" message={retryStatus} />
          </div>
        )}
        <nav aria-label="Account pages" className="mt-4 flex flex-wrap gap-4">
          <Link to="/orders" className="inline-flex min-h-11 items-center text-sm text-primary underline">Orders</Link>
          <Link to="/wishlist" className="inline-flex min-h-11 items-center text-sm text-primary underline">Wishlist</Link>
          <Link to="/support" className="inline-flex min-h-11 items-center text-sm text-primary underline">Support</Link>
        </nav>

        <section className="mt-8">
          <h2 className="font-display text-lg font-medium">Profile</h2>
          <form onSubmit={saveProfile} className="mt-3 grid gap-3 md:grid-cols-2">
            <div>
            <label htmlFor={PROFILE_FIELD_IDS.displayName} className="block">
              <span className="font-display text-xs text-muted-foreground">Display name</span>
              <input ref={displayNameRef} id={PROFILE_FIELD_IDS.displayName} name="displayName" value={displayName} maxLength={MAX_PROFILE_DISPLAY_NAME_LENGTH} autoComplete="name" autoCapitalize="words" aria-invalid={fieldErrors.displayName ? true : undefined} aria-describedby={fieldErrors.displayName ? profileFieldErrorId("displayName") : undefined} onChange={(event) => editField("displayName", event.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-base focus:border-primary aria-[invalid=true]:border-destructive" />
            </label>
            {fieldErrors.displayName && <p id={profileFieldErrorId("displayName")} className="mt-1 text-sm text-destructive">{fieldErrors.displayName}</p>}
            </div>
            <div>
            <label htmlFor={PROFILE_FIELD_IDS.phone} className="block">
              <span className="font-display text-xs text-muted-foreground">Mobile number</span>
              <input ref={phoneRef} id={PROFILE_FIELD_IDS.phone} name="phone" value={phone} maxLength={MAX_PROFILE_PHONE_LENGTH} aria-invalid={fieldErrors.phone ? true : undefined} aria-describedby={fieldErrors.phone ? profileFieldErrorId("phone") : undefined} onChange={(event) => editField("phone", event.target.value)} type="tel" autoComplete="tel" inputMode="tel" className="mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-base focus:border-primary aria-[invalid=true]:border-destructive" />
            </label>
            {fieldErrors.phone && <p id={profileFieldErrorId("phone")} className="mt-1 text-sm text-destructive">{fieldErrors.phone}</p>}
            </div>
            <div className="md:col-span-2">
            <label htmlFor={PROFILE_FIELD_IDS.deliveryEmail} className="block">
              <span className="font-display text-xs text-muted-foreground">Contact email for orders</span>
              <input ref={deliveryEmailRef} id={PROFILE_FIELD_IDS.deliveryEmail} name="deliveryEmail" value={deliveryEmail} maxLength={MAX_PROFILE_EMAIL_LENGTH} aria-invalid={fieldErrors.deliveryEmail ? true : undefined} aria-describedby={fieldErrors.deliveryEmail ? profileFieldErrorId("deliveryEmail") : undefined} onChange={(event) => editField("deliveryEmail", event.target.value)} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} className="mt-1 min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-base focus:border-primary aria-[invalid=true]:border-destructive" />
            </label>
            {fieldErrors.deliveryEmail && <p id={profileFieldErrorId("deliveryEmail")} className="mt-1 text-sm text-destructive">{fieldErrors.deliveryEmail}</p>}
            </div>
            <div className="md:col-span-2">
              <Button type="submit" className="min-h-11" disabled={saving}>{saving ? "Saving" : "Save profile"}</Button>
              {validationFailed && Object.keys(fieldErrors).length > 0 && (
                <p role="alert" className="sr-only">Please check the highlighted fields.</p>
              )}
              {saved && <span role="status" className="ml-3 font-display text-sm text-success">Profile saved</span>}
              {saveError && <p role="alert" className="mt-2 text-sm text-destructive">{saveError}</p>}
            </div>
          </form>
        </section>

        <section className="mt-10">
          <h2 className="font-display text-lg font-medium">Order history</h2>
          {loading ? (
            <p role="status" className="mt-2 text-sm text-muted-foreground">Loading your orders.</p>
          ) : loadError ? (
            <p className="mt-2 text-sm text-muted-foreground">Your order history is unavailable right now.</p>
          ) : orders.length === 0 ? (
            <div className="mt-2">
              <p className="text-sm text-muted-foreground">
                No orders on your account yet. Orders you place at checkout while signed in appear here.
              </p>
              <Button asChild variant="outline" className="mt-3 min-h-11"><Link to="/catalog">Browse catalog</Link></Button>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {orders.map((order) => {
                const gift = orderGiftBadge(order);
                return (
                <li key={order.id}>
                  <Link
                    to="/order/$orderNumber"
                    params={{ orderNumber: order.order_number }}
                    aria-label={`Open order ${order.order_number}`}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 hover:text-primary"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-display text-sm font-medium underline-offset-2 hover:underline">{order.order_number}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateOrFallback(order.created_at)} · <span data-order-status-badge data-status-tone={orderStatusTone(order.status)} className={"inline-block rounded-full border px-2 py-0.5 font-display text-[10px] " + orderStatusToneClass(order.status)}>{orderStatusLabel(order.status)}</span>
                      </p>
                      {gift && (
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-gift-badge>
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-foreground">
                            <Gift className="size-3" aria-hidden="true" />
                            {gift.badge}
                          </span>
                          {gift.recipientName && <span className="min-w-0 break-words text-muted-foreground">Gift recipient: <span className="text-foreground">{gift.recipientName}</span></span>}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 font-display text-sm">{formatMoney(order.total_minor, order.currency)}</span>
                  </Link>
                </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <h2 className="font-display text-lg font-medium">Wishlist</h2>
          {loading ? (
            <p role="status" className="mt-2 text-sm text-muted-foreground">Loading your wishlist.</p>
          ) : loadError ? (
            <p className="mt-2 text-sm text-muted-foreground">Your wishlist is unavailable right now.</p>
          ) : wishlist.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Nothing saved yet. Save a product from its page to find it again quickly.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {wishlist.map((item) => (
                <li key={item.product_id}>
                  {item.products ? (
                    <Link to="/products/$slug" params={{ slug: item.products.slug }} className="inline-flex min-h-11 items-center font-display text-sm text-primary">
                      {item.products.name}
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-10">
          <h2 className="font-display text-lg font-medium">Support requests</h2>
          {loading ? (
            <p role="status" className="mt-2 text-sm text-muted-foreground">Loading your support requests.</p>
          ) : loadError ? (
            <p className="mt-2 text-sm text-muted-foreground">Your support requests are unavailable right now.</p>
          ) : tickets.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No support requests yet. You can raise one from the <Link to="/support" className="inline-flex min-h-11 items-center text-primary">support page</Link>.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {tickets.map((ticket) => (
                <li key={ticket.id} className="flex items-center justify-between py-3 text-sm">
                  <span>{ticket.issue_type}</span>
                  <span className="text-muted-foreground">{ticket.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
