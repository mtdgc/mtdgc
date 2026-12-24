import { getBrowserStorage } from "@/lib/safe-storage";
/**
 * Lazy browser loader for the Supabase JS client on public guest routes.
 *
 * Public pages (product detail, checkout, track order, support, order view) only
 * need Supabase when the visitor has a stored session, arrives with an auth
 * callback, or performs an action that must check the signed-in user. Signed-out
 * visitors therefore never download the Supabase chunk on those pages.
 *
 * The client module is imported dynamically, so this file never pulls Supabase
 * into a route chunk statically.
 */
import { hasAuthCallbackParams, hasStoredSupabaseSession, type ReadableStorage } from "./session-presence";

export type SupabaseBrowserClient = (typeof import("./client"))["supabase"];
export type SupabaseClientLoader = () => Promise<SupabaseBrowserClient>;

let clientPromise: Promise<SupabaseBrowserClient> | null = null;

/** Load (and memoise) the browser Supabase client. A failed load is not cached, so a retry can succeed. */
export function loadSupabaseClient(): Promise<SupabaseBrowserClient> {
  if (!clientPromise) {
    clientPromise = import("./client").then(
      (module) => module.supabase,
      (error: unknown) => {
        clientPromise = null;
        throw error;
      },
    );
  }
  return clientPromise;
}

export type GuestSupabaseContext = {
  storage?: ReadableStorage | null;
  location?: { search?: string | null; hash?: string | null } | null;
};

function browserContext(): GuestSupabaseContext {
  if (typeof window === "undefined") return { storage: null, location: null };
  let storage: ReadableStorage | null = null;
  try {
    storage = getBrowserStorage("local");
  } catch {
    storage = null;
  }
  let location: GuestSupabaseContext["location"] = null;
  try {
    location = { search: window.location?.search ?? "", hash: window.location?.hash ?? "" };
  } catch {
    location = null;
  }
  return { storage, location };
}

/**
 * True when a public guest page may need Supabase on mount: a Supabase session is
 * stored in localStorage, or the URL carries an auth callback (?code=, #access_token=, ...).
 * Never throws; returns false on the server.
 */
export function shouldLoadSupabaseForGuest(context?: GuestSupabaseContext): boolean {
  try {
    if (typeof window === "undefined" && context === undefined) return false;
    const ctx = context ?? browserContext();
    if (hasStoredSupabaseSession(ctx.storage)) return true;
    return hasAuthCallbackParams(ctx.location?.search, ctx.location?.hash);
  } catch {
    return false;
  }
}

/**
 * Resolve the Supabase client only when the visitor may be signed in.
 * Returns null (without downloading Supabase JS) for signed-out visitors.
 */
export async function loadSupabaseClientIfSession(
  load: SupabaseClientLoader = loadSupabaseClient,
  context?: GuestSupabaseContext,
): Promise<SupabaseBrowserClient | null> {
  if (!shouldLoadSupabaseForGuest(context)) return null;
  return load();
}

/**
 * Read the current access token for a guest action (order lookup, placing an
 * order, payment proof). Signed-out visitors get undefined without loading
 * Supabase, exactly as getSession() returned no session before.
 */
export async function getGuestAccessToken(
  load: SupabaseClientLoader = loadSupabaseClient,
  context?: GuestSupabaseContext,
): Promise<string | undefined> {
  const supabase = await loadSupabaseClientIfSession(load, context);
  if (!supabase) return undefined;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? undefined;
}
