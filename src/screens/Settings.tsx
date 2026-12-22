import { supabase } from '../lib/supabase'
import Info from '../components/Info'
import { useStore } from '../lib/store'
import CurrencyToggle from '../components/CurrencyToggle'
import Passkeys from '../components/Passkeys'
import SyncStatus from '../components/SyncStatus'
import { clearOffline } from '../lib/offline'
import ShortcutKey from '../components/ShortcutKey'
import { isDemo } from '../lib/demo'
import Accounts from '../components/Accounts'
import Recurring from '../components/Recurring'
import InvestRules from '../components/InvestRules'
import PushToggle from '../components/PushToggle'

export default function Settings() {
  const { session } = useStore()

  const signed = (
    <div className="setting">
          <div>
            <h2>Signed in</h2>
            <p className="muted">{isDemo(session) ? 'Demo account, shared: made-up data, reset every night' : session.user.email}</p>
          </div>
          <button className="btn" onClick={async () => { await clearOffline(); await supabase.auth.signOut() }}>Sign out</button>
        </div>
  )

  return (
    <main className="screen wide wider">
      <header className="top"><h1 className="display month-title">Settings</h1></header>

      <div className="cols3 settings-cols">
      <div>
      <section className="block settings">
        <SyncStatus settings />

        <div className="setting">
          <div>
            <h2>Show amounts in <Info>Every entry keeps the rate of its own day, so totals never shift.</Info></h2>
          </div>
          <CurrencyToggle />
        </div>

        <PushToggle />

      </section>

      {/* cards on the page, like the rest of franco: a group per kind */}
      <section className="block acc-block">
        <Accounts />
      </section>
      </div>

      <div>
      <section className="block acc-block">
        <Recurring />
      </section>
      </div>

      <div>
      <section className="block settings">
        <InvestRules />

        {/* rarely touched: closed until needed. The demo account is shared: no passkeys or Apple Pay keys on it */}
        {isDemo(session) ? signed : (
          <details className="fold">
            <summary>
              <span><b>Sign-in and security</b><small>Passkeys · Apple Pay Shortcut · sign out</small></span>
            </summary>
            <Passkeys />
            <ShortcutKey />
            {signed}
          </details>
        )}
      </section>
      </div>
      </div>
    </main>
  )
}
