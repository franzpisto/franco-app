import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountValue, HoldingValue } from '../lib/types'
import { money } from '../lib/format'
import { KINDS } from '../lib/wealth'
import AccountSheet from './AccountSheet'
import Info from './Info'
import { dueOn, everyOf, fmt, iso, next, type Every } from './Statements'


/**
 * Settings: your accounts and how far each is reconciled, in one list.
 * On top, the statements to send next (from the day after the last balance);
 * tap an account to type a balance, add holdings, rename or archive it.
 */
export default function Accounts() {
  const { currency, version } = useStore()
  const [accounts, setAccounts] = useState<AccountValue[] | null>(null)
  const [holdings, setHoldings] = useState<HoldingValue[]>([])
  const [every, setEvery] = useState<Map<string, Every | null>>(new Map())
  const [sheet, setSheet] = useState<string | 'new' | null>(null)
  const C = currency === 'CHF' ? 'value_chf' : 'value_eur'

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('account_values').select('*').eq('archived', false).order('sort_order').order('name'),
      supabase.from('holding_values').select('*').order('symbol'),
      supabase.from('accounts').select('id,statement_every'),
    ]).then(([a, h, e]) => {
      if (!live || a.error) return
      setEvery(new Map(((e.data ?? []) as { id: string; statement_every: Every | null }[]).map(x => [x.id, x.statement_every])))
      setAccounts(a.data as AccountValue[])
      setHoldings((h.data ?? []) as HoldingValue[])
    })
    return () => { live = false }
  }, [version])

  // a link from Wealth (#/settings?account=…) opens that account straight away
  useEffect(() => {
    const m = location.hash.match(/account=([\w-]+)/)
    if (m && accounts?.some(a => a.id === m[1])) { setSheet(m[1]); history.replaceState(null, '', '#/settings') }
  }, [accounts])

  const today = iso(new Date())
  const st = (a: AccountValue) => ({ kind: a.kind, statement_every: every.get(a.id) ?? null, balance_date: a.balance_date })
  const isDue = (a: AccountValue) => { const d = dueOn(st(a)); return d != null && d <= today }
  const due = (accounts ?? []).filter(isDue)
  // accounts with the same last date go together (three currencies of one bank: one statement)
  const dueGroups = [...due.reduce((m, r) => m.set(r.balance_date!, [...(m.get(r.balance_date!) ?? []), r]), new Map<string, AccountValue[]>())]
    .sort((x, y) => x[0].localeCompare(y[0]))
  const groups = KINDS.map(k => ({ ...k, rows: (accounts ?? []).filter(a => a.kind === k.kind) })).filter(g => g.rows.length)

  return (
    <>
      <div className="block-head">
        <h2 className="block-title">Accounts <Info>Under each account: its last known balance and when the next statement is due. Send me a statement from the day after the last one.
          Tap an account to type its balance, add holdings, rename or archive it, and set how often its statement comes.</Info></h2>
        <button className="btn small" onClick={() => setSheet('new')}>Add account</button>
      </div>

      {accounts && (due.length ? (
        <div className="stmt-due" role="status">
          <p className="stmt-due-title">Statements to send</p>
          <ul>
            {dueGroups.map(([d, rs]) => (
              <li key={d}>
                <b>{rs.map(r => r.name).join(', ')}</b>
                <span>from <b>{next(d)}</b></span>
              </li>
            ))}
          </ul>
        </div>
      ) : accounts.length > 0 && (
        <p className="stmt-ok">All statements are up to date.</p>
      ))}

      {groups.map(g => (
        <div key={g.kind} className="acc-group">
          <h3 className="day">{g.label}</h3>
          <ul className="acc-list">
            {g.rows.map(a => {
              const hs = holdings.filter(h => h.account_id === a.id)
              const e = everyOf(st(a)), d = dueOn(st(a)), late = isDue(a)
              // one line: what it holds, then where its statement stands (the rest is in its sheet)
              const sub = [
                hs.length ? hs.slice(0, 4).map(h => h.symbol).join(', ') + (hs.length > 4 ? '…' : '') : null,
                late ? `Statement due · last balance ${fmt(a.balance_date!)}`
                  : d && e !== 'never' ? `Next statement ${fmt(d)}`
                  : a.balance_date ? `Balance ${fmt(a.balance_date)}` : hs.length ? null : 'No balance yet',
                a.unpriced ? `${a.unpriced} without price` : null,
                a.locked ? `+ ${money(Number(a.locked), a.currency, { round: true })} locked, not counted` : null,
              ].filter(Boolean).join(' · ')
              return (
                <li key={a.id}>
                  <button className="tx acc-row" onClick={() => setSheet(a.id)}>
                    <span className="tx-main">
                      <span className="tx-cat"><i className={`acc-led${late ? ' due' : ''}`} aria-hidden="true" />{a.name}</span>
                      {sub && <span className={`tx-detail${late ? ' acc-stmt due' : ''}`}>{sub}</span>}
                    </span>
                    <span className="tx-amt">
                      <span className={a.kind === 'debt' ? 'neg' : ''}>{money(Number(a[C] ?? 0), currency, { round: true })}</span>
                      {a.currency !== currency && a.balance != null && !hs.length && (
                        <span className="tx-sub">{money(a.kind === 'debt' ? -a.balance : a.balance, a.currency)}</span>
                      )}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}

      {sheet && (
        <AccountSheet
          account={sheet === 'new' ? null : (accounts ?? []).find(a => a.id === sheet) ?? null}
          holdings={sheet === 'new' ? [] : holdings.filter(h => h.account_id === sheet)}
          onCreated={id => setSheet(id)}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  )
}
