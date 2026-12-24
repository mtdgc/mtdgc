import { createFileRoute } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { approveReview as approveReviewServer, archiveProduct as archiveProductServer, updateOrderStatus as updateOrderStatusServer, getAdminOrderDashboard } from "@/lib/admin.functions";
import type { DashboardOrder } from "@/lib/order-dashboard";

import { isMissingJourneyColumnError } from "@/lib/market-journeys";
import type { ProductRow, OrderRow, TicketRow, ReviewRow } from "@/components/admin/panel-types";
import { AdminLoadError } from "@/components/admin/admin-load-error";
import { useAdminRetry, useFocusHeadingAfterRetry } from "@/components/admin/admin-retry";
import { ADMIN_TABS, ADMIN_TAB_LABELS, adminTabId, adminTabPanelId, nextAdminTabIndex, type AdminTab } from "@/lib/admin-tabs";
import { ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE, ADMIN_DATA_LOAD_FAILED_MESSAGE, adminSafeErrorMessage } from "@/lib/admin-safe-errors";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { orderStatusChangeConfirmMessage, productArchiveConfirmMessage } from "@/lib/admin-action-confirm";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { SITE_URL } from "@/lib/format";
import {
  countSupportCategories,
  supportTicketsPer100Orders,
  type SupportCategoryCount,
} from "@/lib/support-metrics";


const OrderDashboardPanel = lazy(() => import("@/components/admin/order-dashboard-panel").then((m) => ({ default: m.OrderDashboardPanel })));
const CatalogPanel = lazy(() => import("@/components/admin/catalog-panel").then((m) => ({ default: m.CatalogPanel })));
const OrdersPanel = lazy(() => import("@/components/admin/orders-panel").then((m) => ({ default: m.OrdersPanel })));
const SupportPanel = lazy(() => import("@/components/admin/support-panel").then((m) => ({ default: m.SupportPanel })));
const ReviewsPanel = lazy(() => import("@/components/admin/reviews-panel").then((m) => ({ default: m.ReviewsPanel })));
const PaymentsPanel = lazy(() => import("@/components/admin/payments-panel").then((m) => ({ default: m.PaymentsPanel })));
const VerifyPanel = lazy(() => import("@/components/admin/verify-panel").then((m) => ({ default: m.VerifyPanel })));
const AuditLogPanel = lazy(() => import("@/components/admin/audit-log-panel").then((m) => ({ default: m.AuditLogPanel })));
const SuppliersEconomicsPanel = lazy(() => import("@/components/admin/suppliers-economics-panel").then((m) => ({ default: m.SuppliersEconomicsPanel })));
const DisputesPanel = lazy(() => import("@/components/admin/disputes-panel").then((m) => ({ default: m.DisputesPanel })));
const OrderDetailPanel = lazy(() => import("@/components/admin/order-detail-panel").then((m) => ({ default: m.OrderDetailPanel })));

function AdminPanelFallback() {
  return <p role="status" className="mt-6 text-sm text-muted-foreground">Loading section...</p>;
}

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Admin | MTDGC" },
      { name: "description", content: "MTDGC internal administration." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Admin | MTDGC" },
      { property: "og:description", content: "MTDGC internal administration." },
      { name: "twitter:title", content: "Admin | MTDGC"  },
      { name: "twitter:description", content: "MTDGC internal administration."  },
      { property: "og:url", content: `${SITE_URL}/admin` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: canonicalLinks(`${SITE_URL}/admin`),
  }),
  component: AdminPage,
});

const SUPPORT_CATEGORY_PAGE_SIZE = 500;

type SupportMetricsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; categories: SupportCategoryCount[] };

const ADMIN_PRODUCT_PAGE_SIZE = 500;

/** Every product, including drafts and archived ones, in pages so the database row cap never hides some from the list or from Select all. */
async function loadAllAdminProducts(): Promise<{ data: ProductRow[]; error: unknown }> {
  const rows: ProductRow[] = [];
  for (let offset = 0; ; offset += ADMIN_PRODUCT_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("products")
      .select("id, name, slug, status, is_published, currency, product_variants(sku, name, price_minor, stock_quantity, status, currency)")
      .order("name")
      .order("id")
      .range(offset, offset + ADMIN_PRODUCT_PAGE_SIZE - 1);
    if (error) return { data: rows, error };
    const page = (data ?? []) as ProductRow[];
    rows.push(...page);
    if (page.length < ADMIN_PRODUCT_PAGE_SIZE) return { data: rows, error: null };
  }
}

async function loadSupportIssueTypes(): Promise<{ issue_type: string | null }[]> {
  const rows: { issue_type: string | null }[] = [];

  for (let offset = 0; ; offset += SUPPORT_CATEGORY_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("support_tickets")
      .select("issue_type")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + SUPPORT_CATEGORY_PAGE_SIZE - 1);

    if (error) throw error;

    const page = data ?? [];
    rows.push(...page);
    if (page.length < SUPPORT_CATEGORY_PAGE_SIZE) return rows;
  }
}

function AdminPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<AdminTab>("overview");
  const tabRefs = useRef<Partial<Record<AdminTab, HTMLButtonElement | null>>>({});
  // WAI-ARIA tabs with automatic activation: arrow keys, Home and End move focus and select the tab.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextAdminTabIndex(index, event.key, ADMIN_TABS.length);
    if (next === null) return;
    event.preventDefault();
    const nextTab = ADMIN_TABS[next]!;
    setTab(nextTab);
    const element = tabRefs.current[nextTab];
    element?.focus();
    element?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [orderCount, setOrderCount] = useState(0);
  const [ticketCount, setTicketCount] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const [supportMetrics, setSupportMetrics] = useState<SupportMetricsState>({ status: "loading" });
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [pendingReviews, setPendingReviews] = useState<ReviewRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [orderQuery, setOrderQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [dashboardRetryKey, setDashboardRetryKey] = useState(0);
  const adminHeadingRef = useRef<HTMLHeadingElement>(null);
  const dataRetry = useAdminRetry();
  const dashboardRetry = useAdminRetry();
  useFocusHeadingAfterRetry(dataRetry.outcome, adminHeadingRef);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [dashboardOrders, setDashboardOrders] = useState<DashboardOrder[] | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [dashboardDays, setDashboardDays] = useState<0 | 7 | 30 | 90>(30);
  const loadDashboard = useServerFn(getAdminOrderDashboard);
  // Every dashboard load (effect or Retry) takes a sequence number; only the newest one may update the panel,
  // so a slow Retry for an earlier period cannot overwrite the period the admin has since chosen.
  const dashboardSeq = useRef(0);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const seq = ++dashboardSeq.current;
    const current = () => active && seq === dashboardSeq.current;
    setDashboardOrders(null); setDashboardError("");
    loadDashboard({ data: { days: dashboardDays } }).then((rows) => {
      if (current()) setDashboardOrders(rows);
    }).catch((failure: unknown) => { if (current()) setDashboardError(adminSafeErrorMessage(failure, ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE)); });
    return () => { active = false; };
  }, [allowed, dashboardDays, reloadKey, dashboardRetryKey, loadDashboard]);
  // Dashboard retry keeps the current period and the error banner mounted, so focus stays on Retry if it fails again.
  const retryDashboard = useCallback(async (): Promise<boolean> => {
    const seq = ++dashboardSeq.current;
    try {
      const rows = await loadDashboard({ data: { days: dashboardDays } });
      // A newer load replaced this retry: leave its result alone and report no failure.
      if (seq !== dashboardSeq.current) return true;
      setDashboardOrders(rows);
      setDashboardError("");
      return true;
    } catch (failure) {
      if (seq !== dashboardSeq.current) return true;
      setDashboardError(adminSafeErrorMessage(failure, ADMIN_DASHBOARD_LOAD_FAILED_MESSAGE));
      return false;
    }
  }, [dashboardDays, loadDashboard]);
  const updateOrderStatusFn = useServerFn(updateOrderStatusServer);
  // Synchronous per-row locks: a double change before React re-renders must not send the same write twice.
  const orderStatusGuard = useRef(createSubmissionGuard());
  const reviewGuard = useRef(createSubmissionGuard());
  const archiveGuard = useRef(createSubmissionGuard());
  const [orderStatusBusyId, setOrderStatusBusyId] = useState<string | null>(null);
  const [approvingReviewId, setApprovingReviewId] = useState<string | null>(null);
  const archiveProductFn = useServerFn(archiveProductServer);
  const approveReviewFn = useServerFn(approveReviewServer);

  const updateOrderStatus = async (id: string, status: string) => {
    if (orderStatusGuard.current.pending()) return;
    const current = orders.find((row) => row.id === id);
    const confirmMessage = current ? orderStatusChangeConfirmMessage(current.order_number, current.status, status) : null;
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    if (!orderStatusGuard.current.begin()) return;
    setOrderStatusBusyId(id);
    try {
      try {
        await updateOrderStatusFn({ data: { id, status: status as never } });
      } catch (error) {
        const message = adminSafeErrorMessage(error, "Could not update that order status. Please try again.");
        setLoadError(message);
        toast.error(message);
        return;
      }
      setOrders((rows) => rows.map((row) => (row.id === id ? { ...row, status } : row)));
    } finally {
      orderStatusGuard.current.end();
      setOrderStatusBusyId(null);
    }
  };

  const approveReview = async (id: string) => {
    if (!reviewGuard.current.begin()) return;
    setApprovingReviewId(id);
    try {
      try {
        await approveReviewFn({ data: { id } });
      } catch {
        setLoadError("Could not approve that review. Please try again.");
        toast.error("Could not approve that review. Please try again.");
        return;
      }
      setPendingReviews((rows) => rows.filter((row) => row.id !== id));
      setReviewCount((count) => Math.max(0, count - 1));
    } finally {
      reviewGuard.current.end();
      setApprovingReviewId(null);
    }
  };

  // Loads the overview, catalog, orders, support and review data. Returns false when any part failed.
  // It never clears an existing load error until the reload finishes, so a retry keeps the error banner mounted.
  const loadAdminData = useCallback(async (isActive: () => boolean = () => true): Promise<boolean> => {
      setSupportMetrics({ status: "loading" });

      const supportIssueTypesPromise = loadSupportIssueTypes()
        .then((data) => ({ data, failed: false as const }))
        .catch(() => ({ data: null, failed: true as const }));
      const [productRows, orderRows, ticketRows, reviewRows, supportIssueTypes] = await Promise.all([
        loadAllAdminProducts(),
        (async () => {
          const primary = await supabase
            .from("orders")
            .select("id, order_number, status, currency, market_journey, total_minor, created_at", { count: "exact" })
            .order("created_at", { ascending: false })
            .limit(10);
          if (primary.error && isMissingJourneyColumnError(primary.error)) {
            return supabase
              .from("orders")
              .select("id, order_number, status, currency, total_minor, created_at", { count: "exact" })
              .order("created_at", { ascending: false })
              .limit(10);
          }
          return primary;
        })(),
        supabase
          .from("support_tickets")
          .select("id, order_number, issue_type, status, created_at", { count: "exact" })
          .order("created_at", { ascending: false })
          .limit(10),
        supabase
          .from("reviews")
          .select("id, rating, body, created_at", { count: "exact" })
          .eq("is_approved", false)
          .order("created_at", { ascending: false })
          .limit(10),
        supportIssueTypesPromise,
      ]);
      if (!isActive()) return false;
      const failed = Boolean(
        productRows.error ||
        orderRows.error ||
        ticketRows.error ||
        reviewRows.error ||
        supportIssueTypes.failed,
      );
      if (failed) {
        setLoadError(ADMIN_DATA_LOAD_FAILED_MESSAGE);
      } else {
        setLoadError(null);
      }
      setProducts((productRows.data ?? []) as ProductRow[]);
      setOrders((orderRows.data ?? []) as OrderRow[]);
      setTickets((ticketRows.data ?? []) as TicketRow[]);
      setPendingReviews((reviewRows.data ?? []) as ReviewRow[]);
      setOrderCount(orderRows.count ?? 0);
      setTicketCount(ticketRows.count ?? 0);
      setReviewCount(reviewRows.count ?? 0);

      if (
        orderRows.error ||
        ticketRows.error ||
        supportIssueTypes.failed ||
        orderRows.count === null ||
        ticketRows.count === null ||
        !supportIssueTypes.data ||
        supportIssueTypes.data.length !== ticketRows.count
      ) {
        setSupportMetrics({ status: "error" });
      } else {
        setSupportMetrics({
          status: "ready",
          categories: countSupportCategories(supportIssueTypes.data),
        });
      }
      return !failed;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const user = userData.user;
      if (!user) return;
      const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: user.id, _role: "admin" });
      if (!active) return;
      setAllowed(Boolean(isAdmin));
      if (!isAdmin) return;
      await loadAdminData(() => active);
    })();
    return () => {
      active = false;
    };
  }, [reloadKey, loadAdminData]);

  const archiveProduct = async (id: string) => {
    if (archiveGuard.current.pending()) return;
    const product = products.find((row) => row.id === id);
    if (!window.confirm(productArchiveConfirmMessage(product?.name ?? "this product"))) return;
    if (!archiveGuard.current.begin()) return;
    try {
      await archiveProductFn({ data: { id } });
      setProducts((rows) => rows.map((r) => r.id === id ? { ...r, status: "archived", is_published: false } : r));
    } catch {
      setLoadError("Could not archive that product. Please try again.");
      toast.error("Could not archive that product. Please try again.");
    } finally {
      archiveGuard.current.end();
    }
  };

  const retryAdminData = () => {
    void dataRetry.run(async () => {
      const ok = await loadAdminData();
      if (ok) setDashboardRetryKey((k) => k + 1);
      return ok;
    });
  };

  const supportRate =
    supportMetrics.status === "ready"
      ? supportTicketsPer100Orders(ticketCount, orderCount)
      : null;

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-5xl px-4 pb-28 pt-6">
        <h1 ref={adminHeadingRef} tabIndex={-1} className="font-display text-[26px] font-medium focus:outline-none md:text-4xl">Admin</h1>

        {allowed === null && <p role="status" className="mt-4 text-sm text-muted-foreground">Checking your access.</p>}

        {allowed === false && (
          <p className="mt-4 text-sm text-muted-foreground">
            This area is for MTDGC staff accounts. Your account does not have the admin role.
          </p>
        )}

        {allowed && (
          <>
            <div role="tablist" aria-label="Admin sections" className="mt-6 flex max-w-full gap-2 overflow-x-auto pb-2">
              {ADMIN_TABS.map((t, index) => (
                <Button key={t} ref={(element: HTMLButtonElement | null) => { tabRefs.current[t] = element; }} type="button" role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} variant={tab === t ? "primary" : "outline"} size="sm" className="min-h-11 shrink-0" aria-controls={adminTabPanelId(t)} id={adminTabId(t)} onClick={() => setTab(t)} onKeyDown={(event) => onTabKeyDown(event, index)}>
                  {ADMIN_TAB_LABELS[t]}
                </Button>
              ))}
            </div>
            {/* Inactive tabs keep a hidden, empty tabpanel so every tab's aria-controls resolves to a rendered element. Their lazy panels stay unmounted. */}
            {ADMIN_TABS.filter((t) => t !== tab).map((t) => (
              <div key={t} role="tabpanel" id={adminTabPanelId(t)} aria-labelledby={adminTabId(t)} hidden />
            ))}
            <Suspense fallback={<div role="tabpanel" id={adminTabPanelId(tab)} aria-labelledby={adminTabId(tab)} tabIndex={0}><AdminPanelFallback /></div>}>
            {tab === "verify" && <div role="tabpanel" id="admin-verify" aria-labelledby="admin-tab-verify" tabIndex={0} className="mt-6"><VerifyPanel /></div>}
            {tab === "payments" && <div role="tabpanel" id="admin-payments" aria-labelledby="admin-tab-payments" tabIndex={0} className="mt-6"><PaymentsPanel /></div>}
            {tab === "disputes" && <div role="tabpanel" id="admin-disputes" aria-labelledby="admin-tab-disputes" tabIndex={0} className="mt-6"><DisputesPanel /></div>}
            {tab === "suppliers" && <div role="tabpanel" id="admin-suppliers" aria-labelledby="admin-tab-suppliers" tabIndex={0} className="mt-6"><SuppliersEconomicsPanel /></div>}
            {tab === "audit" && <div role="tabpanel" id="admin-audit" aria-labelledby="admin-tab-audit" tabIndex={0} className="mt-6"><AuditLogPanel /></div>}
            {tab === "overview" && (
            <div role="tabpanel" id="admin-overview" aria-labelledby="admin-tab-overview" tabIndex={0}>
            <OrderDashboardPanel orders={dashboardOrders} error={dashboardError} days={dashboardDays} onPeriodChange={setDashboardDays} onSelectOrder={setSelectedOrderId} onRetry={() => void dashboardRetry.run(retryDashboard)} retrying={dashboardRetry.retrying} retryStatus={dashboardRetry.status} retryOutcome={dashboardRetry.outcome} />
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
              {[
                ["Products", String(products.length)],
                ["Orders recorded", String(orderCount)],
                ["Support tickets", String(ticketCount)],
                ["Reviews awaiting approval", String(reviewCount)],
              ].map(([label, value]) => (
                <div key={label} className="border-b border-border py-4">
                  <p className="font-display text-xs uppercase tracking-[0.1em] text-muted-foreground">{label}</p>
                  <p className="mt-1 font-display text-2xl font-semibold">{value}</p>
                </div>
              ))}
            </div>

            <section
              className="mt-6 rounded-2xl border border-border p-4 md:p-5"
              aria-labelledby="support-metrics-heading"
            >
              <div className="grid gap-5 md:grid-cols-2">
                <div>
                  <p className="font-display text-xs uppercase tracking-[0.1em] text-muted-foreground">
                    Recorded support tickets per 100 orders
                  </p>
                  <p className="mt-1 font-display text-3xl font-semibold">
                    {supportMetrics.status === "ready" && supportRate !== null
                      ? supportRate.toFixed(1)
                      : "Not set"}
                  </p>
                  {supportMetrics.status === "ready" ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {orderCount === 0
                        ? "No orders are recorded yet, so a rate cannot be calculated."
                        : String(ticketCount) + " recorded support tickets across " + String(orderCount) + " orders."}
                    </p>
                  ) : supportMetrics.status === "loading" ? (
                    <p className="mt-1 text-sm text-muted-foreground">Loading support metrics.</p>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">
                      Support metrics could not be loaded. Use Try again below to reload.
                    </p>
                  )}
                </div>

                <div>
                  <h2 id="support-metrics-heading" className="font-display text-lg font-medium">
                    Most common recorded issue categories
                  </h2>
                  {supportMetrics.status === "ready" && supportMetrics.categories.length > 0 ? (
                    <ol className="mt-2 space-y-2">
                      {supportMetrics.categories.slice(0, 5).map((item) => (
                        <li
                          key={item.category}
                          className="flex items-center justify-between gap-3 text-sm"
                        >
                          <span>{item.category}</span>
                          <span className="shrink-0 text-muted-foreground">
                            {item.count} {item.count === 1 ? "ticket" : "tickets"}
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : supportMetrics.status === "ready" ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      No support tickets have been recorded yet.
                    </p>
                  ) : supportMetrics.status === "loading" ? (
                    <p className="mt-2 text-sm text-muted-foreground">Loading issue categories.</p>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">
                      Issue categories could not be loaded.
                    </p>
                  )}
                </div>
              </div>
              <p className="mt-4 text-xs text-muted-foreground">
                This report includes only requests submitted through the MTDGC support form.
                WhatsApp conversations and other off-platform contacts are not recorded here.
              </p>
            </section>

            </div>
            )}
            {tab === "catalog" && (
            <div role="tabpanel" id="admin-catalog" aria-labelledby="admin-tab-catalog" tabIndex={0}>
              <CatalogPanel products={products} draftsOnly={draftsOnly} setDraftsOnly={setDraftsOnly} editing={editing} setEditing={setEditing} onReload={() => setReloadKey((k) => k + 1)} onArchive={archiveProduct} />
            </div>
            )}
            {tab === "orders" && (
            <div role="tabpanel" id="admin-orders" aria-labelledby="admin-tab-orders" tabIndex={0}>
              <OrdersPanel orders={orders} orderQuery={orderQuery} setOrderQuery={setOrderQuery} onSelectOrder={setSelectedOrderId} onStatusChange={updateOrderStatus} statusBusyId={orderStatusBusyId} />
            </div>
            )}
            {tab === "support" && <div role="tabpanel" id="admin-support" aria-labelledby="admin-tab-support" tabIndex={0}><SupportPanel tickets={tickets} /></div>}
            {tab === "reviews" && <div role="tabpanel" id="admin-reviews" aria-labelledby="admin-tab-reviews" tabIndex={0}><ReviewsPanel pendingReviews={pendingReviews} approveReview={approveReview} approvingId={approvingReviewId} /></div>}
            </Suspense>
            {loadError && (
              <AdminLoadError message={loadError} retrying={dataRetry.retrying} retryStatus={dataRetry.status} onRetry={retryAdminData} statusId="admin-data-retry-status" className="mt-6" />
            )}
          </>
        )}
      </main>
      <SiteFooter />
      <Toaster position="top-center" />
      {allowed && selectedOrderId !== null && (
        <Suspense fallback={null}>
          <OrderDetailPanel key={selectedOrderId} orderId={selectedOrderId} onClose={() => setSelectedOrderId(null)} onUpdated={(id, status) => setOrders((rows) => rows.map((row) => row.id === id ? { ...row, status } : row))} />
        </Suspense>
      )}
    </div>
  );
}
