import { useEffect, useMemo, useRef, useState } from "react";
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
import { COPY_FAILURE_MESSAGE, COPY_SUCCESS_MESSAGE, copyTextSafely } from "@/lib/safe-clipboard";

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
  const [copyStatus, setCopyStatus] = useState("");
  const copyTimer = useRef<number | undefined>(undefined);
  // False after unmount, so a copy that finishes after the receipt is gone never schedules a new reset timer.
  const copyMounted = useRef(true);
  useEffect(() => {
    copyMounted.current = true;
    return () => {
      copyMounted.current = false;
      window.clearTimeout(copyTimer.current);
    };
  }, []);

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
    // copyTextSafely never rejects: it tries the Clipboard API, then the legacy fallback.
    const ok = await copyTextSafely(receiptText);
    if (!copyMounted.current) return;
    if (ok) {
      setCopied(true);
      setCopyStatus(COPY_SUCCESS_MESSAGE);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => { setCopied(false); setCopyStatus(""); }, 2500);
      return;
    }
    setCopied(false);
    setCopyStatus("");
    setCopyError(COPY_FAILURE_MESSAGE);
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
              className="min-h-11 min-w-11 gap-1.5"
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
        <p
          role="status"
          aria-live="polite"
          className={copyError ? "mt-2 text-xs text-amber-700 dark:text-amber-300 print:hidden" : "sr-only"}
        >
          {copyError || copyStatus}
        </p>
        <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed text-foreground">
          {receiptText}
        </pre>
      </section>
    </div>
  );
}
