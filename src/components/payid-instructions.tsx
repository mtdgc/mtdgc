import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { formatMoney } from "@/lib/format";
import { audAmountForCopy } from "@/lib/payments";
import { COPY_FAILURE_MESSAGE, COPY_SUCCESS_MESSAGE, copyTextSafely } from "@/lib/safe-clipboard";

export const PAYID_NAME_CHECK_PROMPT =
  "Before you send, check that the account name shown in your Australian bank app matches the account name above. If it does not match, do not pay; contact support with your order number.";

function CopyButton({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          const ok = await copyTextSafely(value);
          setState(ok ? "copied" : "failed");
          window.clearTimeout(timer.current);
          // Keep the manual-copy hint visible longer so it can be read and acted on.
          timer.current = window.setTimeout(() => setState("idle"), ok ? 2500 : 8000);
        }}
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary px-3 font-display text-xs font-medium hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        {state === "copied" ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
        <span>{state === "copied" ? COPY_SUCCESS_MESSAGE : "Copy"}</span>
      </button>
      <span role="status" aria-live="polite" className={state === "failed" ? "max-w-40 text-right text-xs text-amber-700 dark:text-amber-300" : "sr-only"}>
        {state === "copied" ? `${label} copied` : state === "failed" ? COPY_FAILURE_MESSAGE : ""}
      </span>
    </div>
  );
}

function Row({ label, value, copyValue, mono = true }: { label: string; value: string; copyValue?: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2">
      <div className="min-w-0">
        <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">{label}</p>
        <p className={`break-all text-sm font-semibold ${mono ? "font-mono" : "font-display"}`}>{value}</p>
      </div>
      {copyValue !== undefined && <CopyButton label={label} value={copyValue} />}
    </div>
  );
}

/**
 * PayID payment details for a pending AUD order: PayID, account name, exact AUD amount and the
 * order number to use as the payment reference, each with a one-tap Copy button where useful.
 */
export function PayIdInstructions({ payId, accountName, totalMinor, orderNumber }: { payId: string; accountName: string; totalMinor: number; orderNumber: string }) {
  const reference = orderNumber.toUpperCase();
  return (
    <div className="mt-2 space-y-2">
      <p>Pay the exact AUD amount by PayID from your Australian bank app, and enter your order number as the payment description or reference.</p>
      <div className="space-y-2">
        <Row label="PayID" value={payId} copyValue={payId} />
        <Row label="Account name" value={accountName} mono={false} />
        <Row label="Amount (AUD)" value={formatMoney(totalMinor, "AUD")} copyValue={audAmountForCopy(totalMinor)} />
        <Row label="Order number (reference)" value={reference} copyValue={reference} />
      </div>
      <p className="rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs leading-relaxed">{PAYID_NAME_CHECK_PROMPT}</p>
      <p className="text-xs text-muted-foreground">After paying, upload your payment receipt with the transaction reference below.</p>
    </div>
  );
}
