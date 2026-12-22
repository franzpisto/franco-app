import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { configured, storedSession, supabase } from './lib/supabase'
import { StoreProvider } from './lib/store'
import type { MonthKey, SheetInit } from './lib/types'
import { monthKey } from './lib/format'
import Login from './screens/Login'
import { exitDemo, isDemo } from './lib/demo'
import Home from './screens/Home'
import Stats, { useStatsPart } from './screens/Stats'
import Settings from './screens/Settings'
import Wealth from './screens/Wealth'
import SyncStatus from './components/SyncStatus'
import TabBar, { Sidebar, type Tab } from './components/TabBar'
import TxSheet from './components/TxSheet'

export interface ListFilter { month: MonthKey; categoryId?: string; tripId?: string }

function readHash(): Tab {
  const h = location.hash.replace('#/', '').split('?')[0]
  if (h === 'overview') return 'stats'   // old links: the month report lives in Stats now
  return (['home', 'stats', 'wealth', 'settings'] as string[]).includes(h) ? h as Tab : 'home'
}

export default function App() {
  // a saved session opens the app at once, without waiting for the network
  const [session, setSession] = useState<Session | null | undefined>(() => storedSession() ?? undefined)

  useEffect(() => {
    // offline with an expired token: keep the saved session (it refreshes once back online)
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? storedSession()))
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (s || e === 'SIGNED_OUT' || !storedSession()) setSession(s)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (!configured) {
    return (
      <main className="center-screen">
        <div className="login">
          <h1 className="display">franco</h1>
          <p className="muted">Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the environment, then reload.</p>
        </div>
      </main>
    )
  }
  if (session === undefined) return <main className="center-screen" aria-busy="true" />
  if (!session) return <Login />
  return <Shell session={session} />
}

function Shell({ session }: { session: Session }) {
  const [tab, setTab] = useState<Tab>(readHash)
  const [view, setView] = useState<ListFilter>({ month: monthKey(new Date()) })
  const [editing, setEditing] = useState<SheetInit | null | false>(false)
  const [part, setPart] = useStatsPart()

  useEffect(() => {
    const onHash = () => setTab(readHash())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  const go = useCallback((t: Tab) => {
    location.hash = `#/${t}`
    setTab(t)
    window.scrollTo({ top: 0 })
  }, [])

  const onEdit = useCallback((init: SheetInit | null) => setEditing(init), [])

  return (
    <StoreProvider session={session} onEdit={onEdit}>
      <Sidebar tab={tab} go={go} onAdd={() => setEditing(null)} />
      {isDemo(session) && (
        <div className="demo-banner" role="status">
          <span><b>Demo</b> · made-up data, resets every night</span>
          <button className="link" onClick={() => { exitDemo() }}>Exit</button>
        </div>
      )}
      <div className="app">
        <SyncStatus alert />
        {tab === 'home' && <Home openMonth={() => { setView({ month: monthKey(new Date()) }); setPart('month'); go('stats') }} openWealth={() => go('wealth')} />}
        {tab === 'stats' && <Stats view={view} setView={setView} part={part} setPart={setPart} />}
        {tab === 'wealth' && <Wealth />}
        {tab === 'settings' && <Settings />}
      </div>
      <TabBar tab={tab} go={go} onAdd={() => setEditing(null)} />
      {editing !== false && <TxSheet initial={editing} onClose={() => setEditing(false)} />}
    </StoreProvider>
  )
}
