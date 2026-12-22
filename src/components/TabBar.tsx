import type { ReactNode } from 'react'
import SyncStatus from './SyncStatus'

export type Tab = 'home' | 'stats' | 'wealth' | 'settings'

// filled, like the system apps: house, columns, wallet, sliders
const icons: Record<Tab, ReactNode> = {
  home: <path className="f" d="M12.7 3.3a1 1 0 0 0-1.4 0l-8 7.3A1 1 0 0 0 3 11.3V19a2 2 0 0 0 2 2h3.5v-5.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5V21H19a2 2 0 0 0 2-2v-7.7a1 1 0 0 0-.3-.7z" />,
  stats: <><rect className="f" x="3.5" y="12" width="4.6" height="9" rx="1.6" /><rect className="f" x="9.7" y="4" width="4.6" height="17" rx="1.6" /><rect className="f" x="15.9" y="8.5" width="4.6" height="12.5" rx="1.6" /></>,
  wealth: <path className="f" fillRule="evenodd" d="M6 4h10.5A1.5 1.5 0 0 1 18 5.5V7H6a3 3 0 0 0-2.6 1.5V6.6A2.6 2.6 0 0 1 6 4zM6 8.5h13a2.5 2.5 0 0 1 2.5 2.5v6.5A2.5 2.5 0 0 1 19 20H6a2.6 2.6 0 0 1-2.6-2.6v-6.3A2.6 2.6 0 0 1 6 8.5zm11 4.2a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" />,
  // three sliders: each bar is cut around its knob (even-odd), so it works on any background
  settings: <path className="f" fillRule="evenodd" d="M4.4 5.6h1.5a3.4 3.4 0 0 1 6.200 0h7.500a1.4 1.4 0 0 1 0 2.800h-7.500a3.4 3.4 0 0 1-6.200 0H4.400a1.4 1.4 0 0 1 0-2.800zM9 4.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400zM4.400 10.600h8a3.400 3.400 0 0 1 6.200 0h1a1.400 1.400 0 0 1 0 2.800h-1a3.400 3.400 0 0 1-6.200 0h-8a1.400 1.400 0 0 1 0-2.800zM15.500 9.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400zM4.400 15.600h.5a3.400 3.400 0 0 1 6.200 0h8.500a1.400 1.400 0 0 1 0 2.800h-8.500a3.400 3.400 0 0 1-6.200 0h-.5a1.400 1.400 0 0 1 0-2.800zM8 14.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z" />,
}
const labels: Record<Tab, string> = {
  home: 'Home', stats: 'Stats', wealth: 'Wealth', settings: 'Settings',
}

function Item({ t, tab, go }: { t: Tab; tab: Tab; go: (t: Tab) => void }) {
  return (
    <button className="tab" aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{icons[t]}</svg>
      <span>{labels[t]}</span>
    </button>
  )
}

/** Wide screens: a sidebar replaces the bottom tab bar (CSS shows one or the other). */
export function Sidebar({ tab, go, onAdd }: { tab: Tab; go: (t: Tab) => void; onAdd: () => void }) {
  return (
    <nav className="sidebar" aria-label="Main">
      <p className="display brand"><img src="/icon.svg" alt="" />franco</p>
      <SyncStatus side />
      <button className="btn primary side-add" onClick={onAdd}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        Add transaction
      </button>
      {(['home', 'stats', 'wealth', 'settings'] as Tab[]).map(t => (
        <button key={t} className="side-item" aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{icons[t]}</svg>
          <span>{labels[t]}</span>
        </button>
      ))}
    </nav>
  )
}

export default function TabBar({ tab, go, onAdd }: { tab: Tab; go: (t: Tab) => void; onAdd: () => void }) {
  // iOS 26/27: the tabs in a floating glass capsule, the main action in its own circle beside it
  return (
    <>
      <nav className="tabbar" aria-label="Main">
        <Item t="home" tab={tab} go={go} />
        <Item t="stats" tab={tab} go={go} />
        <Item t="wealth" tab={tab} go={go} />
        <Item t="settings" tab={tab} go={go} />
      </nav>
      <button className="add" onClick={onAdd} aria-label="Add transaction">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </>
  )
}
