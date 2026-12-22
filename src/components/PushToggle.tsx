import { useEffect, useState } from 'react'
import Info from './Info'
import { supabase, storedSession } from '../lib/supabase'
import { isDemo } from '../lib/demo'

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function key(b64: string) {
  const s = (b64 + '='.repeat((4 - b64.length % 4) % 4)).replaceAll('-', '+').replaceAll('_', '/')
  return Uint8Array.from(atob(s), c => c.charCodeAt(0))
}

/** Switch row: push notifications on this device (payments, statements, tax, budget, bills, IBKR). Not shown in the demo. */
export default function PushToggle() {
  const ok = supported()
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!ok) return
    let live = true
    navigator.serviceWorker.ready
      .then(r => r.pushManager.getSubscription())
      .then(s => { if (live) setOn(Boolean(s)) }, () => {})
    return () => { live = false }
  }, [ok])

  if (isDemo(storedSession())) return null

  async function enable() {
    // the permission prompt must start in the tap itself (iOS)
    if (await Notification.requestPermission() !== 'granted') { setMsg('Notifications are blocked: allow them in iOS Settings'); return }
    const reg = await navigator.serviceWorker.ready
    const { data: pub, error } = await supabase.rpc('vapid_public_key')
    if (error || !pub) throw new Error('not ready yet, try again in a minute')
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(pub as string) })
    const j = sub.toJSON()
    const { error: e2 } = await supabase.from('push_subscriptions').upsert(
      { endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, user_agent: navigator.userAgent.slice(0, 200) },
      { onConflict: 'endpoint' })
    if (e2) { await sub.unsubscribe(); throw e2 }
    setOn(true)
    await supabase.functions.invoke('push-alerts', { body: { test: true } })
  }

  async function disable() {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    if (sub) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
      await sub.unsubscribe()
    }
    setOn(false)
  }

  async function toggle(want: boolean) {
    setBusy(true); setMsg('')
    try { await (want ? enable() : disable()) } catch (e) { setMsg((e as { message?: string })?.message || 'Could not change notifications') }
    setBusy(false)
  }

  return (
    <>
      <label className="setting switch-row">
        <div><h2>Notifications <Info>{ok
          ? 'Notifies you about: Apple Pay payments saved, statements due, missing tax documents and tax deadlines, a month over budget, fixed costs to confirm as paid, and the IBKR sync needing attention. On iPhone it works only from the home-screen app.'
          : 'Not available here. On iPhone, add franco to the Home Screen and open it from there.'}</Info></h2></div>
        <input type="checkbox" role="switch" checked={on} disabled={!ok || busy} onChange={e => toggle(e.target.checked)} />
      </label>
      {msg && <p className="note" role="status">{msg}</p>}
    </>
  )
}
