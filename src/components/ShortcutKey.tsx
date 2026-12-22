import { useCallback, useEffect, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'

interface Key { id: string; name: string; hint: string; created_at: string; last_used_at: string | null }

const URL_ = import.meta.env.VITE_SUPABASE_URL as string
const APP_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

/** Settings section: personal key for the Apple Pay Shortcut. */
export default function ShortcutKey() {
  const [keys, setKeys] = useState<Key[]>([])
  const [fresh, setFresh] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('api_tokens')
      .select('id,name,hint,created_at,last_used_at').order('created_at')
    setKeys((data ?? []) as Key[])
  }, [])
  useEffect(() => { load() }, [load])

  async function create() {
    setMsg(null)
    const { data, error } = await supabase.rpc('create_shortcut_token')
    if (error) return setMsg(error.message)
    setFresh(data as string)
    load()
  }

  async function revoke(k: Key) {
    if (!confirm('Remove this key? The Shortcut using it will stop working.')) return
    const { error } = await supabase.from('api_tokens').delete().eq('id', k.id)
    if (error) return setMsg(error.message)
    setMsg('Key removed.')
    load()
  }

  const values: [string, string][] = fresh
    ? [['Server', URL_], ['App key', APP_KEY], ['Your key', fresh]]
    : []

  return (
    <>
      <div className="setting">
        <div>
          <h2>Apple Pay Shortcut <Info>A private key so the Shortcut can save payments to franco.</Info></h2>
        </div>
        <button className="btn" onClick={create}>New key</button>
      </div>

      {fresh && (
        <div className="keybox" role="status">
          <p className="note">Copy these into the Shortcut now. Your key is shown only once.</p>
          {values.map(([label, v]) => (
            <div key={label} className="keyrow">
              <span className="muted">{label}</span>
              <code>{v}</code>
              <button className="btn small" onClick={async () => setMsg(await copy(v) ? `${label} copied.` : 'Copy failed, select the text instead.')}>Copy</button>
            </div>
          ))}
          <button className="link" onClick={() => setFresh(null)}>Done</button>
        </div>
      )}

      {keys.length > 0 && (
        <ul className="passkeys">
          {keys.map(k => (
            <li key={k.id}>
              <span>
                <span>Key ending {k.hint}</span>
                <span className="muted">
                  Created {when(k.created_at)}{k.last_used_at ? `, last used ${when(k.last_used_at)}` : ', not used yet'}
                </span>
              </span>
              <button className="link danger-text" onClick={() => revoke(k)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
    </>
  )
}
