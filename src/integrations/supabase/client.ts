// Browser/SSR Supabase client (publishable key, RLS applies).
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { createSafeStorageAdapter } from '@/lib/safe-storage';

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith('sb_publishable_') || value.startsWith('sb_secret_');
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (isNewSupabaseApiKey(supabaseKey) && headers.get('Authorization') === `Bearer ${supabaseKey}`) {
      headers.delete('Authorization');
    }

    headers.set('apikey', supabaseKey);
    return fetch(input, { ...init, headers });
  };
}


/** Generic message for missing browser authentication configuration. Never names environment variables. */
export const BROWSER_AUTH_CONFIG_UNAVAILABLE_MESSAGE = "Authentication and account services are not available right now.";

function createSupabaseClient() {
  // Use import.meta.env for client-side (Vite build-time replacement)
  // Fall back to process.env for SSR (server-side rendering)
  const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || process.env['SUPABASE_URL'];
  const SUPABASE_PUBLISHABLE_KEY = import.meta.env['VITE_SUPABASE_PUBLISHABLE_KEY'] || process.env['SUPABASE_PUBLISHABLE_KEY'];

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    // Keep configuration names out of logs and out of the thrown error: this message can reach
    // browser error reporting or an error page shown to shoppers.
    console.error('[Supabase] Browser authentication configuration is incomplete.');
    throw new Error(BROWSER_AUTH_CONFIG_UNAVAILABLE_MESSAGE);
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
    },
    auth: {
      // Safe adapter: blocked or full browser storage keeps the session in memory instead of throwing.
      storage: typeof window !== 'undefined' ? createSafeStorageAdapter('local') : undefined,
      persistSession: true,
      autoRefreshToken: true,
      // PKCE returns a one-time ?code= instead of putting tokens in the URL hash.
      flowType: 'pkce',
      detectSessionInUrl: true,
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});

