import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountValue, HoldingValue } from '../lib/types'
import { money, pct } from '../lib/format'
import CurrencyToggle from '../components/CurrencyToggle'
import AccountSheet from '../components/AccountSheet'
import Growth from '../components/Growth'
import Outlook from '../components/Outlook'
import Investments from '../components/Investments'
import FireDetail from '../components/FireDetail'
import { KINDS } from '../lib/wealth'



function Cents({ text }: { text: string }) {
  const i = text.lastIndexOf('.')
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<span className="cents">{text.slice(i)}</span></>
}

export default function Wealth() {
  const { currency, version } = useStore()
  const [accounts, setAccounts] = useState<AccountValue[] | null>(null)
  const [holdings, setHoldings] = useState<HoldingValue[]>([])
  const [first, setFirst] = useState<{ d: string; net: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<string | 'new' | null>(null)
  const [openKind, setOpenKind] = useState<string | null>(null)
  const C = currency === 'CHF' ? 'value_chf' : 'value_eur'
  // big screens: three columns, so growth, investments and outlook are all in view
  const [wide3, setWide3] = useState(() => matchMedia('(min-width: 1400px)').matches)
  useEffect(() => {
    const q = matchMedia('(min-width: 1400px)')
    const on = () => setWide3(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('account_values').select('*').eq('archived', false).order('sort_order').order('name'),
      supabase.from('holding_values').select('*').order('symbol'),
    ]).then(([a, h]) => {
      if (!live) return
      if (a.error) return setError(a.error.message)
      setError(null)
      setAccounts(a.data as AccountValue[])
      setHoldings((h.data ?? []) as HoldingValue[])
    })
    return () => { live = false }
  }, [version])

  const v = (r: { value_eur: number | null; value_chf: number | null }) => Number(r[C] ?? 0)

  const sum = useMemo(() => {
    const list = accounts ?? []
    const byKind = KINDS.map(k => ({ ...k, value: list.filter(a => a.kind === k.kind).reduce((s, a) => s + v(a), 0) }))
    const assets = byKind.filter(k => k.kind !== 'debt').reduce((s, k) => s + Math.max(0, k.value), 0)
    const net = byKind.reduce((s, k) => s + k.value, 0)
    const pricedAt = list.map(a => a.priced_at).filter(Boolean).sort()[0] ?? null
    const cost = list.reduce((s, a) => s + Number((currency === 'CHF' ? a.cost_chf : a.cost_eur) ?? 0), 0)
    const gain = list.reduce((s, a) => s + Number((currency === 'CHF' ? a.gain_chf : a.gain_eur) ?? 0), 0)
    // pension money you can't take out even if you leave (the BVG minimum): shown, not counted
    const locked = list.reduce((s, a) => s + Number((currency === 'CHF' ? a.locked_chf : a.locked_eur) ?? 0), 0)
    return { byKind, assets, net, pricedAt, hasHoldings: holdings.length > 0, cost, gain, locked }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, holdings, C])


  const heroEl = (<>
            <section className="hero card" aria-live="polite">
              <p className="card-title"><i className="dot in" />Net worth</p>
              <p className="display hero-amount" style={{ '--len': money(sum.net, currency).length } as React.CSSProperties}><Cents text={money(sum.net, currency)} /></p>
              {first && (
                <dl className="nw-stats">
                  {first && (
                    <div><dt>Since {new Date(first.d).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' })}</dt>
                      <dd className={sum.net - first.net < 0 ? 'gain-neg' : 'gain-pos'}>{money(sum.net - first.net, currency, { sign: true, round: true })}</dd></div>
                  )}
                </dl>
              )}
              {sum.locked > 0 && (
                <p className="nw-locked">Not counted: {money(sum.locked, currency, { round: true })} locked in your pension fund until 60–65</p>
              )}
            </section>

  </>)
  const ownEl = (<>
            {sum.assets > 0 && (
              <section className="block">
                <div className="block-head">
                  <h2 className="block-title">What you own</h2>
                </div>
                <div className="card own">
                  <div className="alloc-bar" role="img" aria-label="Assets by kind">
                    {sum.byKind.filter(k => k.kind !== 'debt' && k.value > 0).map(k => (
                      <i key={k.kind} style={{ width: `${(k.value / sum.assets) * 100}%`, background: k.color }} />
                    ))}
                  </div>
                  <ul className="own-list">
                    {sum.byKind.filter(k => k.value !== 0).map(k => {
                      const rows = (accounts ?? []).filter(a => a.kind === k.kind && v(a) !== 0)
                      const isOpen = openKind === k.kind
                      return (
                        <li key={k.kind}>
                          <button className="own-row" aria-expanded={isOpen} onClick={() => setOpenKind(isOpen ? null : k.kind)}>
                            <span className="own-name"><i className="dot" style={{ background: k.color }} />
                              <span>{k.label}{k.kind !== 'debt' && <small>{pct(k.value / sum.assets)} of assets</small>}</span></span>
                            <span className={`own-val${k.kind === 'debt' ? ' neg' : ''}`}>{money(k.value, currency, { round: true })}<i className="chev" aria-hidden="true">›</i></span>
                          </button>
                          {isOpen && (
                            <ul className="own-sub">
                              {rows.map(a => (
                                <li key={a.id}><span>{a.name}</span><b>{money(v(a), currency, { round: true })}</b></li>
                              ))}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </section>
            )}

  </>)
  const growthEl = (<>
            <section className="block">
              <h2 className="block-title">Growth</h2>
              <div className="card"><Growth onFirst={setFirst} /></div>
            </section>

  </>)
  const invEl = (<>
            {holdings.length > 0 && (
              <section className="block">
                <h2 className="block-title">Investments</h2>
                <div className="card"><Investments accounts={accounts ?? []} holdings={holdings} /></div>
              </section>
            )}

  </>)
  const fireEl = <FireDetail />
  const outlookEl = (<>
            <section className="block">
              <h2 className="block-title">Outlook</h2>
              <div className="card"><Outlook accounts={accounts ?? []} /></div>
            </section>
  </>)
  return (
    <main className={`screen wide${wide3 ? ' wider' : ''}`}>
      <header className="top">
        <h1 className="display month-title">Wealth</h1>
        <CurrencyToggle />
      </header>
      {error && <p className="error" role="alert">Couldn't load your accounts: {error}</p>}

      {accounts && !accounts.length ? (
        <section className="card hero wealth-empty">
          <p className="card-title">Your net worth, in one place</p>
          <p className="note">Add your bank accounts, cash, crypto, equities, pension and any debts.
            Balances you type in; crypto and equities are valued every day with live prices.</p>
          <button className="btn primary" onClick={() => setSheet('new')}>Add the first account</button>
        </section>
      ) : accounts && (
        wide3 ? (
          <div className="wealth-cols">
            <div>{heroEl}{ownEl}</div>
            <div>{invEl}{fireEl}</div>
            <div>{growthEl}{outlookEl}</div>
          </div>
        ) : (
          <div className="panes">
            <div className="pane-main">{heroEl}{ownEl}{invEl}{fireEl}</div>
            <div className="pane-side">{growthEl}{outlookEl}</div>
          </div>
        )
      )}
      {!accounts && !error && <p className="empty">Loading…</p>}

      {sheet && (
        <AccountSheet
          account={sheet === 'new' ? null : (accounts ?? []).find(a => a.id === sheet) ?? null}
          holdings={sheet === 'new' ? [] : holdings.filter(h => h.account_id === sheet)}
          onCreated={id => setSheet(id)}
          onClose={() => setSheet(null)}
        />
      )}
    </main>
  )
}
