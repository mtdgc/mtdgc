import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { canonicalLinks } from "@/lib/seo";
import { useEffect, useRef, useState } from "react";

import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_PASSWORD_MAX_LENGTH,
  authFieldErrorId,
  clearAuthErrorsOnEdit,
  firstInvalidAuthField,
  validateAuthForm,
  type AuthField,
  type AuthFieldErrors,
} from "@/lib/auth-form";

import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SITE_URL } from "@/lib/format";
import { safeInternalRedirectParam, sanitizeInternalRedirect } from "@/lib/internal-redirect";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "@/lib/safe-storage";
import { createSubmissionGuard } from "@/lib/submission-guard";
import { customerFailureMessage, isOfflineFailure, OFFLINE_CUSTOMER_MESSAGE } from "@/lib/offline-errors";
import {
  AUTH_LINK_INVALID_MESSAGE,
  authCallbackErrorMessage,
  classifyStoredSessionCheck,
  cleanAuthCallbackUrl,
  hasAuthCode,
  hasRecoveryVerifier,
  isRecoveryUrl,
  hasSensitiveAuthHash,
  readAuthCallbackError,
  browserLocalStorageEntries,
} from "@/lib/auth-callback";

// Google sign-in stays hidden until the provider is configured in Supabase Auth.
const GOOGLE_AUTH_ENABLED = import.meta.env["VITE_ENABLE_GOOGLE_AUTH"] === "true";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    // Strict shared sanitizer: only plain same-origin paths survive, and never back to /auth.
    const redirect = safeInternalRedirectParam(search["redirect"]);
    return redirect ? { redirect } : {};
  },
  head: () => ({
    meta: [
      { title: "Sign in | MTDGC" },
      { name: "description", content: "Sign in to your MTDGC account to see your orders, wishlist and support requests." },
      { property: "og:title", content: "Sign in | MTDGC" },
      { property: "og:description", content: "Sign in to your MTDGC account to see your orders, wishlist and support requests." },
      { name: "twitter:title", content: "Sign in | MTDGC"  },
      { name: "twitter:description", content: "Sign in to your MTDGC account to see your orders, wishlist and support requests."  },
      { property: "og:url", content: `${SITE_URL}/auth` },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: canonicalLinks(`${SITE_URL}/auth`),
  }),
  component: AuthPage,
});

type Mode = "signin" | "signup" | "reset" | "recover";

function friendly(caught: unknown): string {
  const text = caught instanceof Error ? caught.message.toLowerCase() : "";
  if (text.includes("invalid login")) return "That email or password is not right. Please try again.";
  if (text.includes("not confirmed")) return "Your email is not confirmed yet. Check your inbox for the link.";
  if (text.includes("rate") || text.includes("too many")) return "Too many attempts. Please wait a few minutes and try again.";
  if (text.includes("already registered") || text.includes("already exists")) return "An account with this email already exists. Sign in instead.";
  // Offline or dropped connections ("Failed to fetch", "Load failed", ...) get calm connection advice.
  if (isOfflineFailure(caught)) return OFFLINE_CUSTOMER_MESSAGE;
  return "Something went wrong. Please try again.";
}

const RECOVERY_FLAG = "mtdgc-password-recovery";

function readRecoveryFlag(): boolean {
  return safeStorageGet("session", RECOVERY_FLAG) === "1";
}
function writeRecoveryFlag(on: boolean) {
  if (on) safeStorageSet("session", RECOVERY_FLAG, "1"); else safeStorageRemove("session", RECOVERY_FLAG);
}

type CallbackSnapshot = { search: string; hash: string; href: string; recoveryVerifier: boolean };
let snapshot: CallbackSnapshot | null = null;

/**
 * Captures the /auth callback URL and whether the stored PKCE verifier belongs to a password
 * recovery, once, before Supabase reads the URL and removes the ?code= and the verifier.
 * Called during render, which runs before effects and before Supabase finishes its async exchange.
 */
function captureCallback(): CallbackSnapshot | null {
  if (typeof window === "undefined") return null;
  if (!snapshot) {
    const { search, hash, href } = window.location;
    let flowId: string | null = null;
    try { flowId = new URLSearchParams(search).get("sb_flow_id"); } catch { /* ignore */ }
    let stored: Array<[string, string | null]> = [];
    stored = browserLocalStorageEntries();
    snapshot = { search, hash, href, recoveryVerifier: hasAuthCode(search) && hasRecoveryVerifier(stored, flowId) };
  }
  return snapshot;
}

/** Official multi-colour Google "G" mark, inline so no third-party asset is loaded. */
function GoogleGIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 48 48" className="size-[18px] shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function AuthPage() {
  captureCallback();
  const navigate = useNavigate();
  const { redirect } = Route.useSearch();
  // Sanitized again at the point of use, so every post-sign-in navigation stays same-origin.
  const target = sanitizeInternalRedirect(redirect, "/account");
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [validationFailed, setValidationFailed] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const [googleBusy, setGoogleBusy] = useState(false);
  // Set once recovery is detected, so a later session check never redirects away from the new-password form.
  const recoveryRef = useRef(false);
  // Synchronous lock: a rapid double-tap can fire twice before React renders the disabled button.
  const submitGuard = useRef(createSubmissionGuard());

  useEffect(() => {
    const { search, hash, href, recoveryVerifier } =
      captureCallback() ?? { search: "", hash: "", href: window.location.href, recoveryVerifier: false };
    const callbackError = readAuthCallbackError(search, hash);
    const code = hasAuthCode(search);
    // Recovery arrives as type=recovery (query or hash), or with PKCE as ?code= whose stored
    // verifier is marked "/recovery". The session flag keeps the form after a reload.
    const recoveryFromUrl =
      isRecoveryUrl(search, hash) || recoveryVerifier || (!code && !callbackError && readRecoveryFlag());

    const enterRecovery = () => {
      recoveryRef.current = true;
      writeRecoveryFlag(true);
      setMode("recover");
      setError(null);
    };
    if (recoveryFromUrl) enterRecovery();

    // Removes ?code=, tokens and error details from the address bar and history once they are handled;
    // ?redirect= and other unrelated params are kept.
    const scrubCallbackUrl = () => {
      const cleaned = cleanAuthCallbackUrl(window.location.href);
      if (cleaned !== null) window.history.replaceState(window.history.state, "", cleaned);
    };

    if (callbackError) {
      setError(authCallbackErrorMessage(callbackError));
      writeRecoveryFlag(false);
    }
    // Error details, a used ?code= and implicit-flow hash tokens are scrubbed below, after Supabase has
    // finished reading the URL, so the exchange itself is never starved of its code.
    const sensitiveHash = hasSensitiveAuthHash(hash);

    let active = true;
    let redirectTimer: number | undefined;
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") enterRecovery();
    });

    const confirmAndForward = async () => {
      // A cached session alone is not enough: the protected-route guard checks the user with the auth
      // server. Forwarding on a session the server cannot confirm (offline, rejected or revoked) would
      // bounce the visitor between /auth and the protected page, so confirm the user first.
      let userConfirmed = false;
      let failure: unknown = null;
      try {
        const { data, error: userError } = await supabase.auth.getUser();
        userConfirmed = Boolean(data.user) && !userError;
        failure = userError;
      } catch (caught) {
        failure = caught ?? new Error("getUser failed");
      }
      if (!active || recoveryRef.current) return;
      const check = classifyStoredSessionCheck({
        hasSession: true,
        userConfirmed,
        error: failure,
        offline: failure ? isOfflineFailure(failure) : false,
      });
      if (check.status === "signed-in") {
        void navigate({ to: target });
        return;
      }
      if (check.status === "unverified") setError(check.message);
    };

    // getSession waits for Supabase to finish reading the URL. PASSWORD_RECOVERY, when it applies,
    // is delivered just after that, so a PKCE return gets a short grace period before redirecting.
    supabase.auth.getSession().then(({ data }) => {
      // Leaving /auth before the session check finishes must not pull the visitor back later.
      if (!active) return;
      redirectTimer = window.setTimeout(() => {
        if (!active) return;
        const session = data.session;
        if (recoveryRef.current) {
          // A recovery link that could not be exchanged leaves no session, so a new password cannot be set.
          if (!session && (code || sensitiveHash)) {
            recoveryRef.current = false;
            writeRecoveryFlag(false);
            setMode("signin");
            setError(AUTH_LINK_INVALID_MESSAGE);
          }
          scrubCallbackUrl();
          return;
        }
        if (callbackError) {
          scrubCallbackUrl();
          return;
        }
        if (!session && code) {
          // The link returned with ?code= but the exchange failed (expired, already used, or opened in
          // another browser). Say so, and drop the used code from the address bar and history.
          setError(AUTH_LINK_INVALID_MESSAGE);
        }
        scrubCallbackUrl();
        if (active && data.session && !recoveryRef.current) void confirmAndForward();
      }, code || sensitiveHash ? 150 : 0);
    }).catch(() => {
      // A failed session check leaves the sign-in form usable instead of raising an unhandled rejection.
      if (active) scrubCallbackUrl();
    });
    return () => {
      active = false;
      if (redirectTimer !== undefined) window.clearTimeout(redirectTimer);
      sub.subscription.unsubscribe();
      // Forget this callback once the page is left, so a later visit to /auth starts clean.
      // Delayed so React StrictMode's immediate re-run still sees the captured URL.
      window.setTimeout(() => { snapshot = null; }, 1000);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Coming back from Google with the browser Back button can restore this page from cache mid-redirect.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) setGoogleBusy(false); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Switching between sign in, sign up and reset starts with a clean set of inline errors.
  const switchMode = (next: Mode) => {
    setMode(next);
    setFieldErrors({});
    setValidationFailed(false);
    setError(null);
    setMessage(null);
  };

  const editField = (field: AuthField, value: string) => {
    if (field === "email") setEmail(value);
    else if (field === "password") setPassword(value);
    else setConfirm(value);
    setFieldErrors((current) => clearAuthErrorsOnEdit(current, field));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || submitGuard.current.pending()) return;
    setError(null);
    setMessage(null);
    const nextErrors = validateAuthForm(mode, { email, password, confirm });
    const firstInvalid = firstInvalidAuthField(nextErrors, mode);
    setFieldErrors(nextErrors);
    if (firstInvalid) {
      setValidationFailed(true);
      const target = { email: emailRef, password: passwordRef, confirm: confirmRef }[firstInvalid];
      window.setTimeout(() => target.current?.focus(), 0);
      return;
    }
    setValidationFailed(false);
    setBusy(true);
    // Take the synchronous lock before the first await, so a rapid second tap cannot send another request.
    if (!submitGuard.current.begin()) return;
    try {
      if (mode === "signup") {
        // Confirmation links must land on an allow-listed /auth URL; the page then forwards to the target.
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth?redirect=${encodeURIComponent(target)}` },
        });
        if (signUpError) throw signUpError;
        if (data.session) await navigate({ to: target });
        else setMessage("Check your email to confirm your account. The link brings you back here signed in.");
      } else if (mode === "reset") {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          // Keep a safe post-sign-in destination through the reset email; unsafe values are dropped.
          redirectTo: `${window.location.origin}/auth${redirect ? `?redirect=${encodeURIComponent(target)}` : ""}`,
        });
        if (resetError) throw resetError;
        setMessage("If that email has an account, a reset link is on its way.");
      } else if (mode === "recover") {
        const { error: updateError } = await supabase.auth.updateUser({ password });
        if (updateError) throw updateError;
        writeRecoveryFlag(false);
        recoveryRef.current = false;
        await navigate({ to: "/account" });
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
        writeRecoveryFlag(false);
        await navigate({ to: target });
      }
    } catch (caught) {
      setError(friendly(caught));
    } finally {
      submitGuard.current.end();
      setBusy(false);
    }
  };

  const google = async () => {
    if (googleBusy || busy) return;
    setGoogleBusy(true);
    setError(null);
    writeRecoveryFlag(false);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth${redirect ? `?redirect=${encodeURIComponent(target)}` : ""}` },
      });
      // On success the browser leaves for Google, so the button stays disabled until then.
      if (oauthError) {
        setGoogleBusy(false);
        setError(customerFailureMessage(oauthError, "Google sign-in did not start. Please try again, or sign in with your email and password."));
      }
    } catch (caught) {
      // A thrown failure (network or client error) must not leave the button stuck on "Redirecting to Google".
      setGoogleBusy(false);
      setError(customerFailureMessage(caught, "Google sign-in did not start. Please try again, or sign in with your email and password."));
    }
  };

  return (
    <div className="min-h-screen bg-background font-body text-foreground antialiased">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="focus:outline-none mx-auto max-w-md px-4 pb-20 pt-10">
        <h1 className="font-display text-[26px] font-medium">
          {mode === "signup" ? "Create your MTDGC account" : mode === "reset" ? "Reset your password" : mode === "recover" ? "Set a new password" : "Sign in to MTDGC"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          An account is optional. You can order as a guest at any time.
        </p>

        <form onSubmit={submit} className="mt-6 space-y-3" noValidate>
          {mode !== "recover" && (
            <div>
            <label htmlFor="auth-email" className="block">
              <span className="font-display text-xs text-muted-foreground">Email</span>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={AUTH_EMAIL_MAX_LENGTH}
                required
                value={email}
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? authFieldErrorId("email") : undefined}
                onChange={(event) => editField("email", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {fieldErrors.email && <p id={authFieldErrorId("email")} className="mt-1 text-sm text-destructive">{fieldErrors.email}</p>}
            </div>
          )}
          {mode !== "reset" && (
            <div>
            <label htmlFor="auth-password" className="block">
              <span className="font-display text-xs text-muted-foreground">{mode === "recover" ? "New password" : "Password"}</span>
              <input
                ref={passwordRef}
                id="auth-password"
                name={mode === "recover" ? "new-password" : "password"}
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                maxLength={AUTH_PASSWORD_MAX_LENGTH}
                required
                value={password}
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={[mode === "signup" || mode === "recover" ? "auth-password-hint" : null, fieldErrors.password ? authFieldErrorId("password") : null].filter(Boolean).join(" ") || undefined}
                onChange={(event) => editField("password", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {(mode === "signup" || mode === "recover") && <p id="auth-password-hint" className="mt-1 text-xs text-muted-foreground">Use at least 8 characters.</p>}
            {fieldErrors.password && <p id={authFieldErrorId("password")} className="mt-1 text-sm text-destructive">{fieldErrors.password}</p>}
            </div>
          )}
          {mode === "recover" && (
            <div>
            <label htmlFor="auth-confirm" className="block">
              <span className="font-display text-xs text-muted-foreground">Confirm new password</span>
              <input
                ref={confirmRef}
                id="auth-confirm"
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                maxLength={AUTH_PASSWORD_MAX_LENGTH}
                required
                value={confirm}
                aria-invalid={fieldErrors.confirm ? true : undefined}
                aria-describedby={fieldErrors.confirm ? authFieldErrorId("confirm") : undefined}
                onChange={(event) => editField("confirm", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-md border border-border bg-card px-3 font-display text-sm focus:border-primary aria-[invalid=true]:border-destructive"
              />
            </label>
            {fieldErrors.confirm && <p id={authFieldErrorId("confirm")} className="mt-1 text-sm text-destructive">{fieldErrors.confirm}</p>}
            </div>
          )}
          {validationFailed && Object.keys(fieldErrors).length > 0 && (
            <p role="alert" className="sr-only">Please check the highlighted fields.</p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {message && <p role="status" className="text-sm text-success">{message}</p>}
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy ? "Working" : mode === "signup" ? "Create account" : mode === "reset" ? "Send reset link" : mode === "recover" ? "Set a new password" : "Sign in"}
          </Button>
        </form>

        {GOOGLE_AUTH_ENABLED && mode !== "recover" && (
          <div className="mt-4">
            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-border" />
              <span className="font-display text-xs text-muted-foreground">or</span>
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="mt-4 min-h-11 w-full gap-2.5"
              onClick={google}
              disabled={googleBusy || busy}
              aria-busy={googleBusy}
            >
              <GoogleGIcon />
              {googleBusy ? "Redirecting to Google…" : "Continue with Google"}
            </Button>
            <p className="mt-3 text-center text-xs leading-relaxed text-muted-foreground">
              By continuing with Google, you agree to our{" "}
              <Link to="/policies/terms" className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline">terms</Link> and{" "}
              <Link to="/policies/privacy" className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline">privacy policy</Link>.
            </p>
          </div>
        )}

        <div className="mt-6 space-y-2 text-sm">
          {mode !== "signin" && (
            <button type="button" className="inline-flex min-h-11 items-center font-display text-primary" onClick={() => switchMode("signin")}>Back to sign in</button>
          )}
          {mode === "signin" && (
            <>
              <p>
                New to MTDGC?{" "}
                <button type="button" className="inline-flex min-h-11 items-center font-display text-primary" onClick={() => switchMode("signup")}>Create an account</button>
              </p>
              <p>
                Forgot your password?{" "}
                <button type="button" className="inline-flex min-h-11 items-center font-display text-primary" onClick={() => switchMode("reset")}>Reset it</button>
              </p>
            </>
          )}
        </div>

      </main>
      <SiteFooter />
    </div>
  );
}
