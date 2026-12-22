import { useEffect, useState } from 'react'
import { useStore } from '../lib/store'
import { flush, useSync } from '../lib/outbox'
import { supabase } from '../lib/supabase'

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dayTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function when(ts: number) {
  const d = new Date(ts)
  return d.toDateString() === new Date().toDateString() ? time.format(d) : dayTime.format(d)
}

/** Online or offline, when the data was last updated, and what waits to be sent. */
export default function SyncStatus({ pricedAt: given, side, alert }: { pricedAt?: string | null; side?: boolean; alert?: boolean; settings?: boolean } = {}) {
  const { online, syncedAt, pending } = useSync()
  const { refresh, version } = useStore()
  // it looks up the prices' time itself (the oldest one)
  const [own, setOwn] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    supabase.from('account_values').select('priced_at').eq('archived', false).not('priced_at', 'is', null)
      .order('priced_at').limit(1)
      .then(({ data }) => setOwn((data?.[0] as { priced_at: string } | undefined)?.priced_at ?? null))
  }, [side, version])
  const pricedAt = given ?? own
  const [, tick] = useState(0)
  // "today" vs a date stays right past midnight
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 60_000); return () => clearInterval(t) }, [])

  const waiting = pending.filter(p => !p.error).length
  const failed = pending.length - waiting
  const state = !online ? 'off' : waiting ? 'wait' : 'on'
  const parts = [
    !online ? (syncedAt ? `Offline · data from ${when(syncedAt)}` : 'Offline')
      : waiting ? 'Syncing…' : syncedAt ? `Updated ${when(syncedAt)}` : 'Online',
    waiting ? `${waiting} waiting to sync` : null,
    failed ? `${failed} not saved` : null,
    pricedAt ? `Prices ${when(new Date(pricedAt).getTime())}` : null,
  ].filter(Boolean)

  if (side) return (
    <button type="button" className={`sync side-sync ${state}`} aria-live="polite"
      onClick={() => { if (online) { flush(); refresh() } }}
      title={online ? 'Click to update' : 'Changes are kept on this device until the connection is back'}>
      <i aria-hidden="true" /><span>{parts.map((p, i) => <span key={i}>{p}</span>)}</span>
    </button>
  )

  // phones, on every screen: nothing while all is well, a line when it isn't
  if (alert) return online && !failed ? null : (
    <p className="sync-alert" role="status"><i aria-hidden="true" />
      {!online ? `Offline${syncedAt ? ` · data from ${when(syncedAt)}` : ''}. Changes are kept on this phone.` : `${failed} not saved`}</p>
  )

  // Settings: when the data and the prices were last updated, and a button to update both
  async function update() {
    if (!online) return
    setBusy(true); setMsg(null)
    flush()
    const { data, error } = await supabase.rpc('refresh_prices')
    await supabase.rpc('backfill_price_history')
    setBusy(false)
    refresh()
    if (error) return setMsg(error.message)
    const bad = (data?.failed ?? []) as { symbol: string; error: string }[]
    setMsg(bad.length ? `Couldn't update ${bad.map(f => f.symbol).join(', ')}: ${bad[0].error}` : 'Everything is up to date')
    if (!bad.length) setTimeout(() => setMsg(null), 4000)
  }
  return (
    <div className="setting">
      <div>
        <h2><i className={`sync-led ${state}`} aria-hidden="true" />Data</h2>
        <p className="muted" role="status">{msg ?? parts.join(' · ')}</p>
      </div>
      <button className="btn" onClick={update} disabled={busy || !online}>{busy ? 'Updating…' : 'Update'}</button>
    </div>
  )
}
