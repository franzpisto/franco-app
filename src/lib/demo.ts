import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clearOffline } from './offline'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** the shared demo account (made-up data, reset every night) */
export const isDemo = (s: Session | null | undefined) => s?.user?.app_metadata?.demo === true

/** sign in to the demo: the demo-login function hands back a session */
export async function startDemo() {
  const res = await fetch(`${url}/functions/v1/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key ?? '' },
    body: '{}',
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.access_token) throw new Error(body.error ?? 'The demo is not available right now.')
  // nothing of another account stays on this device
  await clearOffline()
  const { error } = await supabase.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token })
  if (error) throw error
}

export async function exitDemo() {
  await clearOffline()
  await supabase.auth.signOut()
  if (location.hash.includes('demo')) location.hash = ''
}
