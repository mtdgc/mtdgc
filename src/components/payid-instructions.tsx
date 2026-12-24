import { formatMoney } from "@/lib/format";
import { audAmountForCopy } from "@/lib/payments";
import { CopyButton } from "@/components/copy-button";

export const PAYID_NAME_CHECK_PROMPT =
  "Before you send, check that the account name shown in your Australian bank app matches the account name above. If it does not match, do not pay; contact support with your order number.";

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
