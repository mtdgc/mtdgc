import { createMiddleware } from '@tanstack/react-start'

import { shouldLoadSupabaseAuth } from './session-presence'

type SupabaseAuthClient = {
  auth: { getSession: () => Promise<{ data: { session: { access_token?: string } | null } }> }
}

async function loadSupabaseClient(): Promise<SupabaseAuthClient> {
  const { supabase } = await import('./client')
  return supabase
}

/**
 * Resolve the Authorization header for a server function call.
 *
 * Signed-out storefront visitors (no stored Supabase session, not on /auth or a
 * signed-in page, no auth callback in the URL) skip loading Supabase JS and send
 * no bearer token, exactly as before when getSession() returned no session.
 * Everyone else loads Supabase and attaches the access token identically.
 */
export async function resolveSupabaseAuthHeaders(
  loadClient: () => Promise<SupabaseAuthClient> = loadSupabaseClient,
): Promise<Record<string, string>> {
  if (typeof window === 'undefined') {
    // Server-side execution has no browser session storage to read.
    return {}
  }
  let needsSupabase = true
  try {
    needsSupabase = shouldLoadSupabaseAuth({ location: window.location })
  } catch {
    needsSupabase = true
  }
  if (!needsSupabase) return {}
  const supabase = await loadClient()
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// Must be registered as a global `functionMiddleware` in `src/start.ts`; otherwise
// the browser never attaches the bearer token to serverFn RPCs.
export const attachSupabaseAuth = createMiddleware({ type: 'function' }).client(
  async ({ next }) => {
    return next({
      headers: await resolveSupabaseAuthHeaders(),
    })
  },
)
