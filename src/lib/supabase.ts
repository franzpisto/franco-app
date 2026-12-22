import { createClient, type Session } from '@supabase/supabase-js'
import { emitFresh, offlineFetch } from './offline'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = Boolean(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true },
  global: { fetch: offlineFetch(url ?? 'http://localhost') },
})

const storageKey = (() => {
  try { return `sb-${new URL(url ?? 'http://localhost').hostname.split('.')[0]}-auth-token` } catch { return '' }
})()

/** The session saved on the phone, even if its access token has expired. */
export function storedSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    return s?.access_token && s?.user ? s as Session : null
  } catch { return null }
}

// Offline, or on a connection that doesn't really work, refreshing an expired
// token would hold every read (and the app's start) for a long time. Use the
// saved session instead after a short wait; the refresh carries on and the
// next request uses the new token.
const getSession = supabase.auth.getSession.bind(supabase.auth)
supabase.auth.getSession = (async () => {
  const s = storedSession()
  if (s && typeof navigator !== 'undefined' && !navigator.onLine) return { data: { session: s }, error: null }
  if (!s) return getSession()
  const real = getSession()
  // a valid token answers at once; an expired one is refreshed behind (the saved copies show meanwhile)
  const late = new Promise<null>(r => setTimeout(() => r(null), 600))
  const r = await Promise.race([real, late])
  // no answer yet, or a refresh that failed for the network (the session is still saved):
  // keep using the saved one rather than reading as nobody
  if (!r || (!r.data.session && storedSession())) return { data: { session: storedSession() ?? s }, error: null }
  return r
}) as typeof supabase.auth.getSession

// a token refreshed behind the saved copies: read again with it
supabase.auth.onAuthStateChange(e => { if (e === 'TOKEN_REFRESHED') emitFresh() })
