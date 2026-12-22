import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { getStatus, markOffline, setPending, subscribe, type Pending } from './offline'
import type { Transaction, Transfer } from './types'

export const useSync = () => useSyncExternalStore(subscribe, getStatus)

const synced = new Set<() => void>()
/** called after queued items reached the database */
export const onSynced = (f: () => void) => { synced.add(f); return () => { synced.delete(f) } }

const deviceOffline = () => typeof navigator !== 'undefined' && !navigator.onLine

/**
 * Insert a new transaction or transfer. Without a connection it waits on
 * the phone and goes out later; the id is made here, so sending it twice
 * can't create a duplicate.
 */
export async function addRow(table: Pending['table'], row: Record<string, unknown>): Promise<{ queued?: boolean; error?: string }> {
  const item: Pending = { id: crypto.randomUUID(), table, row, at: Date.now() }
  // already known to be offline (or too slow): keep it on the phone right away
  if (!deviceOffline() && getStatus().online) {
    // a connection that hangs: after 8 s keep it on the phone and send it again later;
    // the same id means the late first attempt and the retry can't both be saved
    const sent = supabase.from(table).insert({ ...row, id: item.id }).then(r => r)
    const res = await Promise.race([sent, new Promise<null>(r => setTimeout(() => r(null), 8000))])
    if (res) {
      if (!res.error || res.error.code === '23505') return {}
      // a server answer (not a network failure) is a real error
      if (getStatus().online) return { error: res.error.message }
    } else {
      markOffline()
    }
  }
  setPending([...getStatus().pending, item])
  setTimeout(flush, 2000)
  return { queued: true }
}

let flushing = false
/** Send what's waiting. Stops at the first network failure. */
export async function flush() {
  if (flushing || !getStatus().pending.length) return
  if (deviceOffline()) return
  flushing = true
  let sent = 0
  try {
    for (const item of getStatus().pending.filter(p => !p.error)) {
      const { error } = await supabase.from(item.table).insert({ ...item.row, id: item.id })
      if (!error || error.code === '23505') {
        setPending(getStatus().pending.filter(p => p.id !== item.id))
        sent++
      } else if (!getStatus().online) {
        break
      } else {
        setPending(getStatus().pending.map(p => p.id === item.id ? { ...p, error: error.message } : p))
      }
    }
  } finally {
    flushing = false
  }
  if (sent) synced.forEach(f => f())
}

export function discard(id: string) {
  setPending(getStatus().pending.filter(p => p.id !== id))
}

/** waiting transactions, shaped like saved ones for the lists */
export function pendingTx(p: Pending[]): Transaction[] {
  return p.filter(x => x.table === 'transactions').map(x => {
    const r = x.row as Partial<Transaction>
    return {
      ...(r as Transaction),
      id: x.id,
      amount_eur: (r.currency === 'EUR' ? r.amount : null) as number,
      amount_chf: (r.currency === 'CHF' ? r.amount : null) as number,
      payment_method: null, trip_item: null, source: 'manual',
      pending: x.error ?? true,
    }
  })
}
export function pendingTransfers(p: Pending[]): Transfer[] {
  return p.filter(x => x.table === 'transfers').map(x => ({ ...(x.row as unknown as Transfer), id: x.id, pending: x.error ?? true }))
}

// send when the connection comes back, when the app returns to the front, and now and then
if (typeof window !== 'undefined') {
  addEventListener('online', () => { flush() })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush() })
  setInterval(() => { if (getStatus().pending.length) flush() }, 30_000)
  setTimeout(flush, 1500)
}
