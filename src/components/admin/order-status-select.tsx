import { Badge } from "@/components/ui/badge";
import { adminOrderStatusLabel, getAllowedNextOrderStatuses, isKnownOrderStatus, isTerminalOrderStatus } from "@/lib/order-transitions";

const statusText = (status: string) => adminOrderStatusLabel(status);

/**
 * Admin order status selector limited to the current status plus the statuses the
 * server-side transition graph allows next. Terminal orders (cancelled, refunded)
 * and unrecognised statuses show a read-only badge instead of a selector.
 * The server remains the authority; this only avoids offering changes it would refuse.
 */
export function OrderStatusSelect({ id, status, disabled, ariaLabel, onChange, className }: {
  id?: string;
  status: string;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (next: string) => void;
  className: string;
}) {
  const next = getAllowedNextOrderStatuses(status);
  if (next.length === 0) {
    const note = isTerminalOrderStatus(status) ? "Final status, no further changes" : isKnownOrderStatus(status) ? "No changes available" : "Unrecognised status, cannot be changed here";
    return (
      <span className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-2">
        <Badge variant="outline">{statusText(status)}</Badge>
        <span className="text-xs text-muted-foreground">{note}</span>
      </span>
    );
  }
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={status}
      disabled={disabled}
      onChange={(event) => { if (event.target.value !== status) onChange(event.target.value); }}
      className={`max-w-full ${className}`}
    >
      <option value={status}>{statusText(status)} (current)</option>
      {next.map((s) => <option key={s} value={s}>{statusText(s)}</option>)}
    </select>
  );
}
