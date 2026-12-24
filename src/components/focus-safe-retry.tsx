import { Button } from "@/components/ui/button";

/**
 * Retry button for failed loads on customer pages.
 * Uses aria-disabled and aria-busy instead of native disabled, so keyboard focus stays on the button
 * while the retry runs instead of dropping to <body>. The button stays mounted while retrying.
 */
export function FocusSafeRetryButton({
  retrying,
  onRetry,
  statusId,
  label = "Retry",
  className = "",
}: {
  retrying: boolean;
  onRetry: () => void;
  statusId: string;
  label?: string;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className={(retrying ? "min-h-11 cursor-not-allowed opacity-60" : "min-h-11") + (className ? " " + className : "")}
      onClick={() => {
        if (retrying) return;
        onRetry();
      }}
      aria-disabled={retrying || undefined}
      aria-busy={retrying || undefined}
      aria-describedby={statusId}
      data-retry-button
    >
      {retrying ? "Retrying" : label}
    </Button>
  );
}

/** Polite live region describing the retry state. Always mounted so updates are announced. */
export function RetryStatus({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="status" aria-live="polite" className={message ? "mt-2 text-sm text-foreground" : "sr-only"} data-retry-status>
      {message}
    </p>
  );
}
