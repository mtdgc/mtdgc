import { useState } from "react";
import { Button } from "@/components/ui/button";
import { OrderStatusSelect } from "@/components/admin/order-status-select";
import { formatMoney } from "@/lib/format";
import { getMarketJourneyMeta, inferOrderMarketJourney, MARKET_JOURNEY_LIST, type MarketJourney } from "@/lib/market-journeys";
import { matchesOrderReferenceSearch } from "@/lib/admin-list-filters";
import type { OrderRow } from "./panel-types";
import { formatDateOrFallback } from "@/lib/datetime";

type Props = {
  orders: OrderRow[];
  orderQuery: string;
  setOrderQuery: (query: string) => void;
  onSelectOrder: (id: string) => void;
  onStatusChange: (id: string, status: string) => void;
  /** Order whose status change is being saved; its selector is disabled meanwhile. */
  statusBusyId?: string | null;
};

export function OrdersPanel({ orders, orderQuery, setOrderQuery, onSelectOrder, onStatusChange, statusBusyId = null }: Props) {
  const [journeyFilter, setJourneyFilter] = useState<MarketJourney | "all">("all");
  const visibleOrders = orders.filter((o) => {
    const matchesRef = matchesOrderReferenceSearch(o.order_number, orderQuery);
    if (!matchesRef) return false;
    if (journeyFilter === "all") return true;
    return inferOrderMarketJourney(o) === journeyFilter;
  });

  return (
    <section className="mt-8">
      <h2 className="font-display text-lg font-medium">Latest orders</h2>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          ["Awaiting payment", ["pending", "pending_payment"]],
          ["Processing", ["processing"]],
          ["Delivered", ["delivered", "completed", "fulfilled"]],
        ].map(([label, statuses]) => (
          <div key={String(label)} className="border-b border-border py-3">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="font-display text-2xl">{orders.filter((o) => (statuses as string[]).includes(o.status)).length}</p>
            <p className="text-xs text-muted-foreground">In latest loaded orders</p>
          </div>
        ))}
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="block">
          <span className="sr-only">Search orders by MTD reference</span>
          <input
            value={orderQuery}
            onChange={(e) => setOrderQuery(e.target.value)}
            placeholder="Search by MTD reference"
            className="min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-sm"
          />
        </label>
        <label className="block">
          <span className="sr-only">Filter orders by market journey</span>
          <select
            aria-label="Filter orders by market journey"
            value={journeyFilter}
            onChange={(e) => setJourneyFilter(e.target.value as MarketJourney | "all")}
            className="min-h-11 w-full rounded-md border border-input bg-card px-3 font-display text-sm sm:w-auto"
          >
            <option value="all">All journeys</option>
            {MARKET_JOURNEY_LIST.map((journey) => (
              <option key={journey.id} value={journey.id}>
                {journey.shortBadge}
              </option>
            ))}
          </select>
        </label>
      </div>
      {visibleOrders.length ? (
        <ul className="mt-2 divide-y divide-border text-sm">
          {visibleOrders.map((o) => {
            const journeyMeta = getMarketJourneyMeta(inferOrderMarketJourney(o));
            return (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" className="min-h-11 font-display" onClick={() => onSelectOrder(o.id)}>
                    {o.order_number}
                  </Button>
                  <span className="rounded-full border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-foreground">
                    {journeyMeta.shortBadge}
                  </span>
                </div>
                <OrderStatusSelect
                  ariaLabel={`Status for ${o.order_number}`}
                  status={o.status}
                  disabled={statusBusyId === o.id}
                  onChange={(status) => onStatusChange(o.id, status)}
                  className="min-h-11 rounded-md border border-input bg-card px-2 text-base"
                />
                <span>{formatMoney(o.total_minor, o.currency)}</span>
                <span className="text-xs text-muted-foreground">{formatDateOrFallback(o.created_at)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">
          {!orders.length ? "No orders are recorded yet." : journeyFilter !== "all" ? "No orders match that search and journey filter." : "No orders match that search."}
        </p>
      )}
    </section>
  );
}
