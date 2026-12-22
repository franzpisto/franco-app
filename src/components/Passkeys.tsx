import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

interface Passkey { id: string; friendly_name?: string; created_at: string; last_used_at?: string }

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null

/** Settings section: list, add and remove passkeys for the signed-in user. */
export default function Passkeys() {
  const [items, setItems] = useState<Passkey[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.passkey.list()
    if (error) setItems([]) // list unavailable: keep the section usable, no noise
    else setItems((data ?? []) as Passkey[])
  }, [])

  useEffect(() => { load() }, [load])

  async function add() {
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.registerPasskey()
    setBusy(false)
    if (error) {
      const m = error.message ?? ''
      if (!/cancel|abort|NotAllowed/i.test(m)) setMsg(m)
      return
    }
    setMsg('Passkey added. Next time, sign in with Face ID.')
    load()
  }

  async function remove(p: Passkey) {
    if (!confirm(`Remove ${p.friendly_name || 'this passkey'}? You can still sign in with your password.`)) return
    const { error } = await supabase.auth.passkey.delete({ passkeyId: p.id })
    if (error) return setMsg(error.message)
    setMsg('Passkey removed.')
    load()
  }

  return (
    <>
      <div className="setting">
        <div>
          <h2>Passkeys</h2>
          <p className="muted">
            {supported ? 'Sign in with Face ID instead of your password.' : 'This browser doesn’t support passkeys.'}
          </p>
        </div>
        {supported && <button className="btn" onClick={add} disabled={busy}>{busy ? 'Adding…' : 'Add passkey'}</button>}
      </div>
      {items && items.length > 0 && (
        <ul className="passkeys">
          {items.map(p => (
            <li key={p.id}>
              <span>
                <span>{p.friendly_name || 'Passkey'}</span>
                <span className="muted">
                  Added {when(p.created_at)}{p.last_used_at ? `, last used ${when(p.last_used_at)}` : ''}
                </span>
              </span>
              <button className="link danger-text" onClick={() => remove(p)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
    </>
  )
}
