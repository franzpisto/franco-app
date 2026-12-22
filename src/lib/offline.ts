/**
 * Offline support.
 *
 * - Every successful read from the database is kept on the phone (Cache
 *   Storage). A read with a copy answers at once with it, like a native
 *   app; the network carries on behind and, if something changed, the
 *   screens reload from the new copy (onFresh). No copy yet: the network.
 * - Connection status and the time of the last successful read, for the
 *   status line on each screen.
 * - New transactions and transfers made offline wait in an outbox (see
 *   outbox.ts) and are sent when the connection is back.
 */

type Listener = () => void
const listeners = new Set<Listener>()

export interface Pending {
  id: string
  table: 'transactions' | 'transfers'
  row: Record<string, unknown>
  at: number
  error?: string
}

export interface Status { online: boolean; syncedAt: number | null; pending: Pending[] }

const SYNCED = 'franco.syncedAt'
const OUTBOX = 'franco.outbox'
const DATA_CACHE = 'franco-data-v1'

// newer data arrived behind a copy already shown: the screens reload (once, shortly after)
const fresh = new Set<() => void>()
let freshTimer: ReturnType<typeof setTimeout> | undefined
export const onFresh = (f: () => void) => { fresh.add(f); return () => { fresh.delete(f) } }
export function emitFresh() {
  clearTimeout(freshTimer)
  freshTimer = setTimeout(() => fresh.forEach(f => f()), 250)
}

function read<T>(k: string, fallback: T): T {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : fallback } catch { return fallback }
}
function write(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode / full */ }
}

let status: Status = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncedAt: read<number | null>(SYNCED, null),
  pending: read<Pending[]>(OUTBOX, []),
}

function set(next: Partial<Status>) {
  status = { ...status, ...next }
  listeners.forEach(l => l())
}

export const subscribe = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l) } }
export const getStatus = () => status

export function markOnline() {
  const now = Date.now()
  write(SYNCED, now)
  // re-render at most once a minute just for the clock
  const changed = !status.online || !status.syncedAt || Math.floor(now / 60_000) !== Math.floor(status.syncedAt / 60_000)
  if (changed) set({ online: true, syncedAt: now })
  else status = { ...status, syncedAt: now }
}
export function markOffline() { if (status.online) set({ online: false }) }

export function setPending(pending: Pending[]) {
  write(OUTBOX, pending)
  set({ pending })
}

/** Signed out: nothing of the account stays on the phone. */
export async function clearOffline() {
  try { localStorage.removeItem(OUTBOX); localStorage.removeItem(SYNCED) } catch { /* ignore */ }
  set({ pending: [], syncedAt: null })
  try { await caches.delete(DATA_CACHE) } catch { /* no Cache Storage */ }
}

// ---------------------------------------------------------------------------
// fetch for the Supabase client
// ---------------------------------------------------------------------------

/** RPCs that only read: kept like any other read */
const READ_RPC = /\/rpc\/(wealth_history|wealth_coverage|investments_history|investment_buys|market_mood|suggest_recurring)$/

function hash(s: string) {
  let a = 0x811c9dc5, b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = Math.imul(b ^ c, 2246822519)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

const isNetworkError = (e: unknown) => e instanceof TypeError || (e instanceof DOMException && e.name !== 'AbortError')

/** right after a change you made, reads wait for the database (the copies are older than it) */
let wroteAt = 0
const AFTER_WRITE_MS = 15_000
const SLOW_MS = 5000

export function offlineFetch(baseUrl: string): typeof fetch {
  const rest = baseUrl.replace(/\/$/, '') + '/rest/v1/'
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const body = typeof init?.body === 'string' ? init.body : ''
    const path = url.split('?')[0]
    const isRest = url.startsWith(rest)
    const isRead = isRest && (method === 'GET' || (method === 'POST' && READ_RPC.test(path))) && !url.includes('ilike')
    const accept = new Headers(init?.headers).get('accept') ?? ''
    const key = isRead ? `https://franco.offline/${hash(`${method} ${accept} ${url} ${body}`)}` : ''

    const cached = async () => {
      try { return (await (await caches.open(DATA_CACHE)).match(key)) ?? null } catch { return null }
    }
    if (isRest && !isRead && method !== 'GET') wroteAt = Date.now()
    const network = fetch(input, init).then(res => {
      if (isRest) markOnline()
      return res
    })

    if (isRead && Date.now() - wroteAt > AFTER_WRITE_MS) {
      const hit = await cached()
      if (hit) {
        // the copy now; the network behind it updates the copy and, if it changed, the screens
        const shown = await hit.clone().text()
        network.then(async res => {
          if (!res.ok) return
          const text = await res.clone().text()
          if (text === shown) return
          await (await caches.open(DATA_CACHE)).put(key, res)
          emitFresh()
        }, e => { if (isNetworkError(e)) markOffline() }).catch(() => {})
        return hit
      }
    }

    // no copy shown (none yet, or just after a change): wait for the database, but on
    // a connection that hangs fall back to the copy after a few seconds
    if (isRead) {
      const res = await Promise.race([network.catch(() => null), new Promise<null>(r => setTimeout(() => r(null), SLOW_MS))])
      if (!res) {
        const hit = await cached()
        if (hit) return hit
      }
    }

    try {
      const res = await network
      if (isRead && res.ok) {
        const copy = res.clone()
        caches.open(DATA_CACHE).then(c => c.put(key, copy)).catch(() => {})
      }
      return res
    } catch (e) {
      if (!isNetworkError(e)) throw e
      if (isRest) markOffline()
      if (isRead) { const hit = await cached(); if (hit) return hit }
      throw e
    }
  }
}

// the phone says it lost the connection: show it at once, without waiting for a request to fail
if (typeof window !== 'undefined') addEventListener('offline', markOffline)
