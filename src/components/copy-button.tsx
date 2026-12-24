import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { accountNumberForCopy, copyFeedbackResetMs, type CopyButtonState } from "@/lib/copy-feedback";
import { COPY_FAILURE_MESSAGE, COPY_SUCCESS_MESSAGE, copyTextSafely } from "@/lib/safe-clipboard";
import { SafeImage } from "@/components/safe-image";

/**
 * One-tap copy button shared by payment details. Uses the safe clipboard helper (Clipboard API, then the
 * legacy fallback, never rejects), keeps a >=44px tap target, announces the result in a polite live region
 * and resets to idle afterwards.
 */
export function CopyButton({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<CopyButtonState>("idle");
  const timer = useRef<number | undefined>(undefined);
  // False after unmount, so a copy that finishes after the button is gone never schedules a new reset timer.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          const ok = await copyTextSafely(value);
          if (!mounted.current) return;
          setState(ok ? "copied" : "failed");
          window.clearTimeout(timer.current);
          // Keep the manual-copy hint visible longer so it can be read and acted on.
          timer.current = window.setTimeout(() => setState("idle"), copyFeedbackResetMs(ok));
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

function PaymentDetailRow({ label, value, copyValue, mono = false }: { label: string; value: string; copyValue?: string; mono?: boolean }) {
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

export type NepalPaymentDetails = {
  qrUrl?: string | null | undefined;
  bankName?: string | null | undefined;
  accountName?: string | null | undefined;
  accountNumber?: string | null | undefined;
  instructions?: string | null | undefined;
};

/**
 * Nepal (NPR) manual QR or bank transfer details for a pending order, used on the checkout confirmation
 * and on the order page, so a customer who returns later still sees the same details. The account number
 * gets a one-tap Copy button.
 */
export function NepalPaymentInstructions({ details, amountLabel }: { details: NepalPaymentDetails; amountLabel: string }) {
  const accountNumber = details.accountNumber?.trim() ?? "";
  return (
    <div className="mt-2 space-y-2">
      <p>Pay {amountLabel} using the details below, then keep your transaction reference.</p>
      {details.qrUrl && <SafeImage src={details.qrUrl} alt="Payment QR code" width={220} height={220} decoding="async" className="size-[220px] max-w-full rounded-lg border border-border bg-white object-contain p-2" fallback={<p role="status" className="text-sm text-muted-foreground">The QR code could not be loaded. Use the bank details below if they are shown, or contact support from this page.</p>} />}
      <div className="space-y-2">
        {details.bankName && <PaymentDetailRow label="Bank" value={details.bankName} />}
        {details.accountName && <PaymentDetailRow label="Account name" value={details.accountName} />}
        {accountNumber && <PaymentDetailRow label="Account number" value={accountNumber} copyValue={accountNumberForCopy(accountNumber)} mono />}
      </div>
      {details.instructions && <p className="break-words text-muted-foreground">{details.instructions}</p>}
    </div>
  );
}
