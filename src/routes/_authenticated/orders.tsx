import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { ORDER_STEPS, orderStepIndex, orderStatusLabel, orderStatusTone, orderStatusToneClass, stepTime, formatMoney, SITE_URL } from "@/lib/format";
import { GIFT_CARD_PRICE_DISCLOSURE } from "@/lib/gift-card-pricing";
import { listMyOrders } from "@/lib/orders.functions";
import { EmptyState } from "@/components/empty-state";
import { FocusSafeRetryButton, RetryStatus } from "@/components/focus-safe-retry";
import {
  ORDERS_RETRY_FAILED_STATUS,
  RETRYING_STATUS,
  customerSafeErrorMessage,
} from "@/lib/customer-safe-errors";
import { OrderNextStep } from "@/components/order-next-step";
import { Gift, Package } from "lucide-react";
import { orderGiftBadge } from "@/lib/market-journeys";
import { formatDateOrFallback } from "@/lib/datetime";

type Order = Awaited<ReturnType<typeof listMyOrders>>[number];

export const Route = createFileRoute("/_authenticated/orders")({
  head: () => ({
    meta: [
      { title: "Your orders | MTDGC" },
      { name: "description", content: "Your MTDGC order history and status." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Your orders | MTDGC" },
      { property: "og:description", content: "Your MTDGC order history and status." },
      { name: "twitter:title", content: "Your orders | MTDGC"  },
      { name: "twitter:description", content: "Your MTDGC order history and status."  },
      { property: "og:url", content: `${SITE_URL}/orders` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: canonicalLinks(`${SITE_URL}/orders`),
  }),
  component: OrdersPage,
});

function OrdersPage() {
  const fetchOrders = useServerFn(listMyOrders);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryStatus, setRetryStatus] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeadingAfterRetry = useRef(false);
  // Load sequence: a newer load, a retry, or leaving the page bumps it, so a slow earlier response
  // can never overwrite the newer result (or set state after the page is gone).
  const ordersRequest = useRef(0);

  const load = useCallback(() => {
    const request = ++ordersRequest.current;
    const current = () => request === ordersRequest.current;
    setError(false);
    setOrders(null);
    fetchOrders()
      .then((rows) => {
        if (current()) setOrders(rows);
      })
      .catch((failure: unknown) => {
        // The failure is mapped to fixed copy; its text is never shown.
        customerSafeErrorMessage(failure, "orders-load");
        if (current()) setError(true);
      });
  }, [fetchOrders]);

  useEffect(() => {
    load();
    return () => {
      ordersRequest.current += 1;
    };
  }, [load]);

  // Retry keeps the alert and its button mounted, so keyboard focus stays on the button while retrying.
  const retry = useCallback(() => {
    if (retrying) return;
    const request = ++ordersRequest.current;
    const current = () => request === ordersRequest.current;
    setRetrying(true);
    setRetryStatus(RETRYING_STATUS);
    fetchOrders()
      .then((rows) => {
        if (!current()) return;
        setOrders(rows);
        setError(false);
        setRetryStatus("");
        focusHeadingAfterRetry.current = true;
      })
      .catch((failure: unknown) => {
        customerSafeErrorMessage(failure, "orders-load");
        if (!current()) return;
        setError(true);
        setRetryStatus(ORDERS_RETRY_FAILED_STATUS);
      })
      .finally(() => {
        if (current()) setRetrying(false);
      });
  }, [fetchOrders, retrying]);

  // After a successful retry the alert is gone, so move focus to the page heading instead of <body>.
  useEffect(() => {
    if (!focusHeadingAfterRetry.current || error || orders === null) return;
    focusHeadingAfterRetry.current = false;
    headingRef.current?.focus();
  }, [error, orders]);

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-4xl px-4 pb-28 pt-6">
        <Breadcrumbs items={[{ label: "Home", to: "/" }, { label: "Account", to: "/account" }, { label: "Orders" }]} />
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-[26px] font-medium focus:outline-none md:text-4xl">Your orders</h1>
        <p className="mt-2 text-sm text-muted-foreground">Orders you place while signed in are listed here with their current status.</p>
        {error ? (
          <div role="alert" className="mt-6 rounded-lg border border-glass-border bg-glass-bg p-4 text-sm" data-orders-load-error>
            <p>{customerSafeErrorMessage(null, "orders-load")}</p>
            <FocusSafeRetryButton retrying={retrying} onRetry={retry} statusId="orders-retry-status" label="Try again" className="mt-3" />
            <RetryStatus id="orders-retry-status" message={retryStatus} />
          </div>
        ) : orders === null ? (
          <p role="status" className="mt-6 text-sm text-muted-foreground">Loading your orders.</p>
        ) : orders.length === 0 ? (
          <EmptyState icon={Package} title="No orders on this account yet" text="When you place an order it will be listed here." action={<Button asChild className="min-h-11"><Link to="/catalog">Browse the catalog</Link></Button>} />
        ) : (
          <ul className="mt-6 space-y-3">
            {orders.map((order) => {
              const current = orderStepIndex(order.status);
              const gift = orderGiftBadge(order);
              return (
                <li key={order.id} className="rounded-lg border border-glass-border bg-glass-bg p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-display font-medium">{order.orderNumber}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateOrFallback(order.createdAt)} · {formatMoney(order.totalMinor, order.currency)}
                      </p>
                    </div>
                    <span data-order-status-badge data-status-tone={orderStatusTone(order.status)} className={"rounded border px-2 py-0.5 font-display text-[10px] uppercase tracking-[0.1em] " + orderStatusToneClass(order.status)}>
                      {orderStatusLabel(order.status)}
                    </span>
                  </div>
                  {gift && (
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-gift-badge>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]">
                        <Gift className="size-3" aria-hidden="true" />
                        {gift.badge}
                      </span>
                      {gift.recipientName && <span className="min-w-0 break-words text-muted-foreground">Gift recipient: <span className="text-foreground">{gift.recipientName}</span></span>}
                    </p>
                  )}
                  <OrderNextStep status={order.status} currency={order.currency} />
                  <ol className="mt-3 grid gap-2 sm:grid-cols-4">
                    {ORDER_STEPS.map((step, index) => (
                      <li key={step.title} aria-current={index === current ? "step" : undefined} className={`text-xs ${index <= current ? "text-foreground" : "text-muted-foreground"}`}>
                        <span className={`font-display ${index === current ? "font-semibold text-primary" : ""}`}>{index + 1}. {step.title}</span>
                        {index <= current && stepTime(index, order.events) && <span className="block">{stepTime(index, order.events)}</span>}
                      </li>
                    ))}
                  </ol>
                  <details className="mt-3">
                    <summary className="flex min-h-11 cursor-pointer items-center font-display text-sm">Order details</summary>
                    <ul className="mt-1 space-y-1 text-sm">
                      {order.items.map((item, i) => (
                        <li key={i} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3">
                          <span>
                            {item.quantity} × {item.name}
                            <span className="block text-xs text-muted-foreground">{item.isGiftCard ? "Face value: " + item.variantName : item.variantName}</span>
                            {item.isGiftCard && <span className="block text-xs text-muted-foreground">MTDGC selling price: {formatMoney(item.unitPriceMinor, order.currency)} each</span>}
                          </span>
                          <span className="font-display">Line total: {formatMoney(item.totalMinor, order.currency)}</span>
                        </li>
                      ))}
                    </ul>
                    {order.items.some((item) => item.isGiftCard) && <p className="mt-2 text-xs text-muted-foreground">{GIFT_CARD_PRICE_DISCLOSURE}</p>}
                    <Link to="/order/$orderNumber" params={{ orderNumber: order.orderNumber }} className="mt-2 inline-flex min-h-11 items-center text-sm text-primary underline">
                      Open order page
                    </Link>
                    <p className="mt-2 text-sm text-muted-foreground">To order again, find the current listing and check its available options. Saved order details are not added automatically.</p>
                    <Button asChild variant="outline" className="mt-2 min-h-11"><Link to="/catalog">Find items to order again</Link></Button>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
