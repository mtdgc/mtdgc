import { useMemo, useState } from "react";
import { Check, Copy, Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  buildOrderReceiptText,
  buildOrderTimeline,
  type OrderReceiptItem,
  type OrderTimelineEvent,
  type TimelineStepState,
} from "@/lib/order-tracking";
import type { MarketJourney } from "@/lib/market-journeys";

export interface OrderTimelineReceiptOrder {
  orderNumber: string;
  status: string;
  currency?: string | null;
  marketJourney?: MarketJourney | string | null;
  recipientName?: string | null;
  customerContact?: string | null;
  paymentMethod?: string | null;
  createdAt: string;
  totalMinor: number;
  items: readonly OrderReceiptItem[];
  events?: readonly OrderTimelineEvent[] | null;
}

function stepBadgeClass(state: TimelineStepState): string {
  if (state === "completed") {
    return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  }
  if (state === "current") {
    return "border-primary bg-primary text-primary-foreground";
  }
  if (state === "attention") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300";
  }
  return "border-border bg-secondary text-muted-foreground";
}

function formatStepTimestamp(at: string | null): string | null {
  if (!at) return null;
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString("en-NP", { dateStyle: "medium", timeStyle: "short" });
}

export function OrderTimelineReceipt({ order }: { order: OrderTimelineReceiptOrder }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  const timeline = useMemo(
    () => buildOrderTimeline({ status: order.status, createdAt: order.createdAt, events: order.events }),
    [order.status, order.createdAt, order.events],
  );

  const receiptText = useMemo(
    () =>
      buildOrderReceiptText({
        orderNumber: order.orderNumber,
        createdAt: order.createdAt,
        status: order.status,
        currency: order.currency,
        totalMinor: order.totalMinor,
        marketJourney: order.marketJourney,
        paymentMethod: order.paymentMethod,
        recipientName: order.recipientName,
        customerContact: order.customerContact,
        items: order.items,
      }),
    [order],
  );

  async function handleCopyReceipt() {
    setCopyError("");
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(receiptText);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2500);
        return;
      }
      setCopyError("Clipboard copy is unavailable in this browser. Select the receipt text below to copy.");
    } catch {
      setCopyError("Could not copy automatically. Select the receipt text below to copy.");
    }
  }

  function handlePrintReceipt() {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
  }

  return (
    <div className="mt-5 space-y-5">
      <section aria-labelledby="order-timeline-heading" className="rounded-xl border border-border bg-background/60 p-4">
        <h2 id="order-timeline-heading" className="font-display text-base font-medium text-foreground">
          Order timeline
        </h2>
        <ol className="mt-3 space-y-3">
          {timeline.map((step, index) => {
            const ts = formatStepTimestamp(step.at);
            return (
              <li
                key={step.id}
                className="flex items-start gap-3"
                aria-current={step.state === "current" ? "step" : undefined}
              >
                <span
                  aria-hidden="true"
                  className={"mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border font-mono text-xs font-medium " + stepBadgeClass(step.state)}
                >
                  {step.state === "completed" ? <Check className="size-3.5" /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="font-display text-sm font-medium text-foreground">{step.label}</p>
                    {ts && <span className="font-mono text-[11px] text-muted-foreground">{ts}</span>}
                  </div>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
                    {step.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="order-receipt-heading" className="rounded-xl border border-border bg-background/60 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="order-receipt-heading" className="font-display text-base font-medium text-foreground">
              Order receipt
            </h2>
            <p className="text-xs text-muted-foreground">
              Plain-text summary safe to copy or print. Personal contact details are masked.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 gap-1.5"
              onClick={() => void handleCopyReceipt()}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? "Receipt copied" : "Copy receipt"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 gap-1.5"
              onClick={handlePrintReceipt}
            >
              <Printer className="size-4" />
              Print receipt
            </Button>
          </div>
        </div>
        {copyError && (
          <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-300">
            {copyError}
          </p>
        )}
        <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed text-foreground">
          {receiptText}
        </pre>
      </section>
    </div>
  );
}
