import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { startDemo } from '../lib/demo'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // the password is a way back in (a new phone, no passkey yet), not the usual door
  const [withPassword, setWithPassword] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) setError(error.message === 'Invalid login credentials'
      ? 'Email or password is wrong.'
      : error.message)
  }

  async function demo() {
    setBusy(true)
    setError(null)
    try { await startDemo() } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }
  // a shared link (franco.franzpisto.com/#demo) opens the demo straight away
  useEffect(() => {
    if (/demo/.test(location.hash) || new URLSearchParams(location.search).has('demo')) demo()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function passkey() {
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPasskey()
    setBusy(false)
    if (!error) return
    const msg = error.message ?? ''
    // the user closing the Face ID prompt isn't an error worth showing
    if (/cancel|abort|NotAllowed/i.test(msg + ((error as { code?: string }).code ?? ''))) return
    setError(/not.*(found|registered)|no.*credential/i.test(msg)
      ? 'No passkey for franco on this device. Use your password instead, or try the demo below.'
      : msg)
  }

  return (
    <main className="center-screen">
      <form className="login" onSubmit={submit}>
        <h1 className="display brand-login"><img src="/icon.svg" alt="" />franco</h1>
        <button type="button" className="btn primary" onClick={passkey} disabled={busy}>
          Sign in with passkey
        </button>
        {withPassword ? (<>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="username" required value={email} autoFocus
            onChange={e => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" required value={password}
            onChange={e => setPassword(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in with password'}</button>
        </>) : (<>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="link login-alt" onClick={() => setWithPassword(true)}>Use password instead</button>
        </>)}
        <div className="demo-box">
          <p><b>New here?</b> Look around franco with made-up data: two years of spending, a few accounts and investments. Add or change anything — it all resets every night.</p>
          <button type="button" className="btn wide" onClick={demo} disabled={busy}>Try the demo</button>
        </div>
      </form>
    </main>
  )
}
