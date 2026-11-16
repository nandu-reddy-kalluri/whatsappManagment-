import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'

// Singleton instance — one client shared across the whole browser session.
// Creating multiple clients causes auth-lock contention ("Lock was released
// because another request stole it") and intermittent fetch failures.
let browserClient: SupabaseClient | undefined

/**
 * Resets the cached singleton client. Exported exclusively for testing.
 */
export function resetBrowserClientForTesting(): void {
  browserClient = undefined
}

/**
 * Defensive proxy for server-side static prerendering passes when environment
 * variables are intentionally omitted. Never passes placeholder credentials to
 * Supabase SDK and strictly throws if any live client operations are attempted.
 */
function createPrerenderClientProxy(): SupabaseClient {
  const handler: ProxyHandler<object> = {
    get(_target, prop) {
      if (prop === 'auth') {
        return new Proxy(
          {},
          {
            get(_authTarget, authProp) {
              return () => {
                throw new Error(
                  `Supabase auth.${String(authProp)} cannot be executed during server-side static prerendering without valid configuration.`,
                )
              }
            },
          },
        )
      }
      return () => {
        throw new Error(
          `Supabase client.${String(prop)} cannot be executed during server-side static prerendering without valid configuration.`,
        )
      }
    },
  }
  return new Proxy({}, handler) as unknown as SupabaseClient
}

/**
 * Creates or retrieves the singleton Supabase browser client.
 *
 * Requirements:
 * 1. Never initializes a Supabase client with fabricated/placeholder credentials.
 * 2. In browser runtime (`typeof window !== 'undefined'`), throws an actionable error
 *    if either `NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` is missing.
 * 3. During server-side static prerendering (`typeof window === 'undefined'`) when
 *    env vars are absent, returns a safe proxy that allows static HTML shell prerendering
 *    without crashing the build, while blocking any attempt at live data operations.
 */
export function createClient(): SupabaseClient {
  if (browserClient) return browserClient

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()

  if (!url || !anonKey) {
    if (typeof window === 'undefined') {
      return createPrerenderClientProxy()
    }

    const missing: string[] = []
    if (!url) missing.push('NEXT_PUBLIC_SUPABASE_URL')
    if (!anonKey) missing.push('NEXT_PUBLIC_SUPABASE_ANON_KEY')

    throw new Error(
      `Missing required Supabase browser configuration: ${missing.join(', ')} must be configured in environment.`,
    )
  }

  browserClient = createBrowserClient(url, anonKey)
  return browserClient
}
