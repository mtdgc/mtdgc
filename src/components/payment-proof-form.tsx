import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { Button } from "@/components/ui/button";
import { getGuestAccessToken } from "@/integrations/supabase/lazy-client";
import { reportOrderFlowError } from "@/lib/error-reporting";
import { safeStorageGetEither } from "@/lib/safe-storage";
import { submitPaymentProof } from "@/lib/orders.functions";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage } from "@/lib/offline-errors";
import { formatProofFileSize } from "@/lib/payment-proof-form";
import {
  clearPaymentProofFieldError,
  firstInvalidPaymentProofField,
  hasPaymentProofFieldErrors,
  NO_PAYMENT_PROOF_ERRORS,
  validatePaymentProofFile,
  validatePaymentProofForm,
  type PaymentProofFieldErrors,
} from "@/lib/payment-proof-form";

export function PaymentProofForm({ orderNumber, onDone }: { orderNumber: string; onDone?: () => void }) {
  const submit = useServerFn(submitPaymentProof);
  const [ref, setRef] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<PaymentProofFieldErrors>(NO_PAYMENT_PROOF_ERRORS);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Polite confirmation after the customer removes the selected screenshot.
  const [fileCleared, setFileCleared] = useState(false);
  const refInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const submitGuard = useRef(createSubmissionGuard());

  if (done) return <p role="status" className="mt-3 rounded-md bg-panel p-3 text-sm">Thanks, we have your payment proof. We will verify it and update your order.</p>;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || submitGuard.current.pending()) return;
    const r = ref.trim();
    const next = validatePaymentProofForm(ref, file);
    // A file that failed validation is dropped from the input straight away, so retrying always starts from a
    // clean picker and the customer never re-sends the same rejected screenshot by accident.
    if (file && next.file) {
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
    }
    if (hasPaymentProofFieldErrors(next) || !file) {
      setErrors(next);
      const first = firstInvalidPaymentProofField(next);
      if (first === "reference") refInput.current?.focus();
      else if (first === "file") fileInput.current?.focus();
      return;
    }
    if (!submitGuard.current.begin()) return;
    setErrors(NO_PAYMENT_PROOF_ERRORS);
    setBusy(true);
    try {
      const key = `mtdgc-order-${orderNumber.toUpperCase()}`;
      // Safe reads: blocked storage (private mode, in-app browsers) must not stop the proof upload.
      const token = safeStorageGetEither(key) ?? "";
      const bearer = await getGuestAccessToken();
      const fd = new FormData();
      fd.set("orderNumber", orderNumber);
      fd.set("transactionRef", r);
      fd.set("file", file);
      if (token) fd.set("accessToken", token);
      if (bearer) fd.set("bearer", bearer);
      const res = await submit({ data: fd });
      if (res.ok) { setDone(true); onDone?.(); } else setErrors({ ...NO_PAYMENT_PROOF_ERRORS, form: res.error });
    } catch (caught) {
      reportOrderFlowError("payment_proof", caught);
      setErrors({ ...NO_PAYMENT_PROOF_ERRORS, form: customerFailureMessage(caught, "Something went wrong. Please try again.") });
    } finally {
      submitGuard.current.end();
      setBusy(false);
    }
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    setFileCleared(false);
    const problem = picked ? validatePaymentProofFile(picked) : "";
    if (picked && problem) {
      // Report an invalid or oversized screenshot as soon as it is picked, and reset the input for a retry.
      setFile(null);
      e.target.value = "";
      setErrors((current) => ({ ...clearPaymentProofFieldError(current, "file"), file: problem }));
      return;
    }
    setFile(picked);
    setErrors((current) => clearPaymentProofFieldError(current, "file"));
  }

  function clearSelectedFile() {
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
    setErrors((current) => clearPaymentProofFieldError(current, "file"));
    setFileCleared(true);
    fileInput.current?.focus();
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 grid gap-3 rounded-lg border border-border p-4" noValidate>
      <h3 className="font-display text-sm font-medium">I've paid</h3>
      <div>
        <label htmlFor="proof-ref" className="block font-display text-xs">Transaction reference</label>
        <input
          ref={refInput}
          id="proof-ref"
          name="transactionRef"
          value={ref}
          onChange={(e) => { setRef(e.target.value); setErrors((current) => clearPaymentProofFieldError(current, "reference")); }}
          maxLength={64}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={errors.reference ? true : undefined}
          aria-describedby={errors.reference ? "proof-ref-error" : undefined}
          className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm aria-[invalid=true]:border-destructive"
        />
        {errors.reference && <p id="proof-ref-error" className="mt-1 text-xs text-destructive">{errors.reference}</p>}
      </div>
      <div>
        <label htmlFor="proof-file" className="block font-display text-xs">Payment screenshot (JPG, PNG or WebP, up to 5 MB)</label>
        <input
          ref={fileInput}
          id="proof-file"
          name="file"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={onFileChange}
          aria-invalid={errors.file ? true : undefined}
          aria-describedby={errors.file ? "proof-file-error" : undefined}
          className="mt-1 block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-border file:bg-secondary file:px-3 file:text-sm file:text-foreground"
        />
        {file && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="min-w-0 break-all text-muted-foreground">Selected: {file.name} ({formatProofFileSize(file.size)})</span>
            <button
              type="button"
              onClick={clearSelectedFile}
              disabled={busy}
              className="inline-flex min-h-11 min-w-11 items-center rounded-md border border-border bg-secondary px-3 font-display text-xs font-medium hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Remove screenshot
            </button>
          </div>
        )}
        <p role="status" aria-live="polite" className="sr-only">{fileCleared && !file ? "Screenshot removed." : ""}</p>
        {errors.file && <p id="proof-file-error" className="mt-1 text-xs text-destructive">{errors.file}</p>}
      </div>
      {errors.form && <p id="proof-error" role="alert" className="text-xs text-destructive">{errors.form}</p>}
      <Button type="submit" disabled={busy} className="min-h-11">{busy ? "Sending" : "Send payment proof"}</Button>
    </form>
  );
}
