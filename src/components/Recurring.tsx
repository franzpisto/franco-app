import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { TxType } from '../lib/types'
import { money, parseAmount, toISODate } from '../lib/format'
import RecurringChanges from './RecurringChanges'
import DateInput from './DateInput'

type Freq = 'monthly' | 'yearly' | 'weekly'
interface Rule {
  id: string; type: TxType; category_id: string; amount: number; currency: string
  payee: string | null; frequency: Freq; interval_n: number; start_date: string; end_date: string | null; active: boolean; spread?: boolean; paid_until?: string | null
  account_id?: string | null
}
interface Suggestion {
  type: TxType; category_id: string; category: string; label: string | null
  amount: number; currency: string; day: number; months: number
}

const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP']
const HIDDEN = 'franco.hiddenRecurring'
/** the words of a name that say what it is ("ZVV monthly pass" → zvv, monthly, pass) */
const words3 = (t: string | null) => (t ?? '').toLowerCase().split(/[^\p{L}\d]+/u).filter(w => w.length >= 3)
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
const monthDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' })

const monthOnly = new Intl.DateTimeFormat('en-GB', { month: 'long' })
const fullDay = (iso: string) => `${monthDay.format(new Date(iso + 'T12:00:00'))} ${iso.slice(0, 4)}`

/** the one thing to know about a rule: how long it's paid for, when it ends, or how often it comes */
function when(r: Pick<Rule, 'frequency' | 'start_date' | 'end_date' | 'spread' | 'paid_until'>, today: string): [string, 'ok' | 'warn' | ''] {
  if (r.paid_until && r.paid_until >= today) return [`Paid until ${fullDay(r.paid_until)}`, 'ok']
  if (r.paid_until && r.spread) return ['Next year to pay', 'warn']
  if (r.end_date) return [`Until ${fullDay(r.end_date)}`, 'warn']
  const d = new Date(r.start_date + 'T12:00:00')
  return [r.frequency === 'monthly' || r.spread ? 'Monthly' : r.frequency === 'yearly' ? `Every ${monthOnly.format(d)}` : `Every ${weekday.format(d)}`, '']
}

/** the full schedule in words, for the edit form */
function describe(r: Pick<Rule, 'frequency' | 'start_date' | 'end_date' | 'spread'>) {
  const d = new Date(r.start_date + 'T12:00:00')
  const base = r.spread && r.frequency === 'yearly' ? 'Yearly, counted 1/12 on the 1st of each month'
    : r.frequency === 'monthly' ? `Monthly on the ${ordinal(d.getDate())}`
    : r.frequency === 'yearly' ? `Every year on ${monthDay.format(d)}` : `Every ${weekday.format(d)}`
  return r.end_date ? `${base}, until ${fullDay(r.end_date)}` : base
}

/** this month's date for a day of the month (the last day if the month is shorter) */
function thisMonth(day: number) {
  const now = new Date()
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  return toISODate(new Date(now.getFullYear(), now.getMonth(), Math.min(day, last)))
}

/**
 * Settings: fixed income and costs. Each shows up as planned in its month
 * ("Coming up" in Overview) and becomes the real entry when that arrives.
 */
export default function Recurring() {
  const { categories, catName, refresh, version } = useStore()
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [hints, setHints] = useState<Suggestion[]>([])
  const [edit, setEdit] = useState<Partial<Rule> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [hidden, setHidden] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]') } catch { return [] }
  })
  const keyOf = (s: Suggestion) => `${s.category_id}|${(s.label ?? '').toLowerCase()}`
  function hide(s: Suggestion) {
    const next = [...hidden, keyOf(s)]
    setHidden(next)
    try { localStorage.setItem(HIDDEN, JSON.stringify(next)) } catch { /* private mode */ }
  }
  // not shown: hidden ones, and those already covered by a rule of the same category
  // that shares a word with them ("ZVV monthly pass…, SBB Half Tax" ↔ "ZVV pass", "SBB half-fare")
  const shown = hints.filter(s => {
    if (hidden.includes(keyOf(s))) return false
    const words = new Set(words3(s.label))
    return !(rules ?? []).some(r => r.category_id === s.category_id && words3(r.payee).some(w => words.has(w)))
  })

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('recurring').select('*').order('type', { ascending: false }).order('amount', { ascending: false }),
      supabase.rpc('suggest_recurring'),
    ]).then(([r, s]) => {
      if (!live) return
      // income first, then the biggest monthly amounts
      const monthly = (x: Rule) => x.spread ? x.amount / 12 : x.amount
      setRules(((r.data ?? []) as Rule[]).sort((a, b) => (a.type === b.type ? monthly(b) - monthly(a) : a.type === 'income' ? -1 : 1)))
      setHints((s.data ?? []) as Suggestion[])
    })
    return () => { live = false }
  }, [version])

  async function add(s: Suggestion) {
    setMsg(null)
    const { data, error } = await supabase.from('recurring').insert({
      type: s.type, category_id: s.category_id, amount: Math.abs(s.amount), currency: s.currency,
      payee: s.label, frequency: 'monthly', start_date: thisMonth(s.day),
    }).select('id').single()
    if (error) return setMsg(error.message)
    await supabase.rpc('replan_recurring', { p_id: data.id })
    refresh()
  }

  return (
    <>
      <div className="block-head">
        <h2 className="block-title">Recurring <Info>Salary, rent, insurance, subscriptions. They’re planned in each month (Coming up), and the real entry replaces them when it arrives.</Info></h2>
        <button className="btn small" onClick={() => setEdit({ type: 'expense', currency: 'CHF', frequency: 'monthly', start_date: toISODate(new Date()) })}>Add</button>
      </div>

      {/* like Accounts: a card per kind of entry */}
      {[
        { label: 'Income', rows: (rules ?? []).filter(r => r.type === 'income') },
        { label: 'Every month', rows: (rules ?? []).filter(r => r.type !== 'income' && !r.spread) },
        { label: 'Paid once a year', rows: (rules ?? []).filter(r => r.type !== 'income' && r.spread) },
      ].filter(g => g.rows.length).map(g => (
        <div key={g.label} className="acc-group">
          <h3 className="day">{g.label}</h3>
          <ul className="acc-list">
            {g.rows.map(r => {
              const [text, tone] = when(r, toISODate(new Date()))
              return (
                <li key={r.id}>
                  <button className="tx acc-row" onClick={() => setEdit(r)}>
                    <span className="tx-main">
                      <span className="tx-cat">{r.payee || catName(r.category_id)}{!r.active && <span className="muted"> · paused</span>}</span>
                      <span className={`tx-detail rec-when ${tone}`}>{text}</span>
                    </span>
                    <span className="tx-amt">
                      <span className={r.type === 'income' ? 'rec-in' : ''}>{r.type === 'income' ? '+' : ''}{money(r.spread ? Math.round(r.amount / 12 * 100) / 100 : r.amount, r.currency)}{r.spread && <small className="muted rec-mo">/mo</small>}</span>
                      {r.spread && <span className="tx-sub">{money(r.amount, r.currency)} a year</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}

      {shown.length > 0 && (
        <div className="acc-group">
          <h3 className="day">Found in your last 6 months</h3>
          <ul className="acc-list">
            {shown.map(s => (
              <li key={s.category_id + (s.label ?? '')}>
                <div className="tx acc-row rec-hint">
                  <span className="tx-main">
                    <span className="tx-cat">{s.label || s.category}</span>
                    <span className="tx-detail">{s.category} · {s.months} months, around the {ordinal(s.day)}</span>
                  </span>
                  <span className="rec-add">
                    <span className={`rec-amt${s.type === 'income' ? ' in' : ''}`}>{s.type === 'income' ? '+' : ''}{money(Math.abs(s.amount), s.currency)}</span>
                    <button className="btn small" onClick={() => add(s)}>Add</button>
                    <button className="icon-btn hide-hint" aria-label="Not recurring, hide" title="Hide" onClick={() => hide(s)}>×</button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <RecurringChanges rules={rules ?? []} />
      {msg && <p className="note" role="status">{msg}</p>}

      {edit && <RuleSheet rule={edit} categories={categories} onClose={() => setEdit(null)} onSaved={refresh} />}
    </>
  )
}

interface Payment { id: string; date: string; amount: number; currency: string; account_id: string }
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5)
/** what to do with the real payment: a date within 180 days of the last one corrects it; the details only follow if that one is recent */
function planPayment(last: Payment | null, paidOn: string, today: string, next: { amount: number; currency: string; account_id: string }) {
  if (!paidOn) return last ? { op: 'delete' as const } : { op: 'none' as const }
  if (last && Math.abs(dayDiff(paidOn, last.date)) <= 180) {
    const patch: Partial<Payment> = {}
    if (paidOn !== last.date) patch.date = paidOn
    if (Math.abs(dayDiff(last.date, today)) <= 180) {
      if (Number(last.amount) !== next.amount) patch.amount = next.amount
      if (last.currency !== next.currency) patch.currency = next.currency
      if (last.account_id !== next.account_id) patch.account_id = next.account_id
    }
    return Object.keys(patch).length ? { op: 'update' as const, patch } : { op: 'none' as const }
  }
  return { op: 'insert' as const }
}

function RuleSheet({ rule, categories, onClose, onSaved }: {
  rule: Partial<Rule>
  categories: ReturnType<typeof useStore>['categories']
  onClose: () => void
  onSaved: () => void
}) {
  const [type, setType] = useState<TxType>(rule.type ?? 'expense')
  const [categoryId, setCategoryId] = useState(rule.category_id ?? '')
  const [amount, setAmount] = useState(rule.amount != null ? String(rule.amount) : '')
  const [currency, setCurrency] = useState(rule.currency ?? 'CHF')
  const [payee, setPayee] = useState(rule.payee ?? '')
  const [frequency, setFrequency] = useState<Freq>(rule.frequency ?? 'monthly')
  const [start, setStart] = useState(rule.start_date ?? toISODate(new Date()))
  const [end, setEnd] = useState(rule.end_date ?? '')
  const [active, setActive] = useState(rule.active ?? true)
  const [spread, setSpread] = useState(rule.spread ?? false)
  const [paidUntil, setPaidUntil] = useState(rule.paid_until ?? '')
  const [accountId, setAccountId] = useState(rule.account_id ?? '')
  const { accounts } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paidOn, setPaidOn] = useState('')
  const [last, setLast] = useState<Payment | null>(null)
  const [loaded, setLoaded] = useState(!rule.id)
  const [loadFailed, setLoadFailed] = useState(false)
  const typed = useRef(false)
  const createdId = useRef<string | null>(null)
  const ref = useRef<HTMLDialogElement>(null)
  // its latest real payment
  useEffect(() => {
    if (!rule.id) return
    let live = true
    supabase.from('recurring_payments').select('id,date,amount,currency,account_id')
      .eq('recurring_id', rule.id).order('date', { ascending: false }).limit(1).maybeSingle()
      .then(({ data, error }) => {
        if (!live) return
        if (error) { setLoadFailed(true); setError(error.message) }
        else if (data) { setLast(data as Payment); if (!typed.current) setPaidOn((data as Payment).date) }
        setLoaded(true)
      })
    return () => { live = false }
  }, [rule.id])
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal() }, [])

  const isSpread = frequency === 'yearly' && spread && type === 'expense'
  const cats = useMemo(() => categories.filter(c => c.type === type && (!c.archived || c.id === categoryId)), [categories, type, categoryId])
  useEffect(() => { if (categoryId && !cats.some(c => c.id === categoryId)) setCategoryId('') }, [cats, categoryId])

  async function save(e: FormEvent) {
    e.preventDefault()
    const n = parseAmount(amount)
    if (n == null || n <= 0) return setError('Enter an amount, like 2240.')
    if (!categoryId) return setError('Pick a category.')
    if (end && end < start) return setError('It ends before it starts.')
    if (isSpread && paidOn && !accountId) return setError('Pick the account it was paid with.')
    setBusy(true); setError(null)
    const row = { type, category_id: categoryId, amount: n, currency, payee: payee.trim() || null,
      frequency, interval_n: 1, start_date: start, end_date: end || null, active, spread: frequency === 'yearly' && spread,
      paid_until: paidUntil || null, ...(accounts.length ? { account_id: accountId || null } : {}) }
    const id = rule.id ?? createdId.current
    const res = id
      ? await supabase.from('recurring').update(row).eq('id', id).select('id').single()
      : await supabase.from('recurring').insert(row).select('id').single()
    if (res.error) { setBusy(false); return setError(res.error.message) }
    if (!rule.id) createdId.current = res.data.id
    // the real payment moves the account; never touched if it failed to load
    if (isSpread && !loadFailed) {
      const plan = planPayment(last, paidOn, toISODate(new Date()), { amount: n, currency, account_id: accountId })
      const pay = supabase.from('recurring_payments')
      const r = plan.op === 'delete' && last ? await pay.delete().eq('id', last.id)
        : plan.op === 'update' && last ? await pay.update(plan.patch).eq('id', last.id)
        : plan.op === 'insert' ? await pay.insert({ recurring_id: res.data.id, account_id: accountId, date: paidOn, amount: n, currency })
        : null
      if (r?.error) { setBusy(false); return setError(r.error.message) }
    }
    // its planned entries follow the change
    await supabase.rpc('replan_recurring', { p_id: res.data.id })
    setBusy(false)
    onSaved(); onClose()
  }

  async function remove() {
    if (!rule.id || !confirm('Delete this recurring entry? What you already paid stays.')) return
    setBusy(true)
    await supabase.from('transactions').delete().eq('recurring_id', rule.id).eq('status', 'planned')
    const { error } = await supabase.from('recurring').delete().eq('id', rule.id)
    setBusy(false)
    if (error) return setError(error.message)
    onSaved(); onClose()
  }

  return (
    <dialog ref={ref} className="sheet tx-sheet" onClose={onClose} onCancel={onClose}
      onClick={e => { if (e.target === ref.current) onClose() }}>
      <form onSubmit={save} className="sheet-body">
        <div className="sheet-head">
          <button type="button" className="link" onClick={onClose}>Cancel</button>
          <h2>{rule.id ? 'Recurring' : 'New recurring'}</h2>
          <button className="link strong" disabled={busy || !loaded}>{busy ? 'Saving…' : 'Save'}</button>
          {error && <p className="error sheet-error" role="alert">{error}</p>}
        </div>

        <div className="seg wide" role="radiogroup" aria-label="Type">
          {(['expense', 'income'] as TxType[]).map(t => (
            <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}>
              {t === 'expense' ? 'Expense' : 'Income'}
            </button>
          ))}
        </div>

        <div className="amount-hero">
          <label className="cur-pill">
            <span className="sr-only">Currency</span>
            <select aria-label="Currency" value={currency} onChange={e => setCurrency(e.target.value)}>
              {CURRENCIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <input className={`display amount-input${type === 'income' ? ' in' : ''}`} inputMode="decimal" placeholder="0.00" aria-label="Amount"
            value={amount} onChange={e => setAmount(e.target.value)} />
        </div>

        <div className="cat-grid" role="radiogroup" aria-label="Category">
          {cats.map(c => (
            <label key={c.id} className="cat">
              <input type="radio" name="rcat" value={c.id} checked={categoryId === c.id} onChange={() => setCategoryId(c.id)} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>

        <div className="form-list">
          <label className="form-row">
            <span>Name</span>
            <input value={payee} placeholder={type === 'income' ? 'Salary' : 'Rent, Helsana, Spotify…'} onChange={e => setPayee(e.target.value)} />
          </label>
          {accounts.length > 0 && (
            <label className="form-row">
              <span>{type === 'income' ? 'Into' : 'Paid with'}</span>
              <select value={accountId} onChange={e => setAccountId(e.target.value)}>
                <option value="">None</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          <label className="form-row">
            <span>Repeats</span>
            <select value={frequency} onChange={e => setFrequency(e.target.value as Freq)}>
              <option value="monthly">Every month</option>
              <option value="yearly">Every year</option>
              <option value="weekly">Every week</option>
            </select>
          </label>
          <label className="form-row">
            <span>From</span>
            <DateInput value={start} required onChange={e => setStart(e.target.value)} />
          </label>
          <label className="form-row">
            <span>Stops on</span>
            <DateInput value={end} onChange={e => setEnd(e.target.value)} />
          </label>
        </div>

        {(frequency === 'yearly' || type === 'expense' || rule.id) && (
          <div className="form-list">
            {frequency === 'yearly' && (
              <label className="form-row switch-row">
                <span>Count 1/12 a month{parseAmount(amount) ? ` (${money(Math.round((parseAmount(amount) ?? 0) / 12 * 100) / 100, currency)})` : ''}</span>
                <input type="checkbox" role="switch" checked={spread} onChange={e => setSpread(e.target.checked)} />
              </label>
            )}
            {isSpread && (
              <label className="form-row">
                <span>Paid on</span>
                <DateInput value={paidOn} onChange={e => { typed.current = true; setPaidOn(e.target.value) }} />
              </label>
            )}
            {type === 'expense' && (
              <label className="form-row">
                <span>Paid until</span>
                <DateInput value={paidUntil} onChange={e => setPaidUntil(e.target.value)} />
              </label>
            )}
            {rule.id && (
              <label className="form-row switch-row">
                <span>Paused</span>
                <input type="checkbox" role="switch" checked={!active} onChange={e => setActive(!e.target.checked)} />
              </label>
            )}
          </div>
        )}
        <p className="form-foot"><Info label="How this is booked">
          {describe({ frequency, start_date: start, end_date: end || null, spread: frequency === 'yearly' && spread })}.
          {frequency === 'yearly' && spread
            ? ' The share is booked on its day each month; enter the yearly payment itself under Paid on, not as an expense.'
            : ' The real payment replaces the planned one when it arrives: same category, within 12 days, with the same name (or, without one, almost the same amount).'}<br /><br />
          <b>Stops on</b>: only if you cancel it; leave it empty if it goes on.<br /><br />
          {isSpread && <><b>Paid on</b>: the day the whole amount left the account; it is taken off its balance that day. On renewal, enter the new date.<br /><br /></>}
          <b>Paid until</b>: {frequency === 'yearly' && spread
            ? 'the monthly shares up to then are booked now; move it on a year when you pay the renewal.'
            : 'optional. Entries up to then are booked now, with no need to confirm them.'}
          <br /><br /><b>{type === 'income' ? 'Into' : 'Paid with'}</b>: {frequency === 'yearly' && spread
            ? 'the account you usually pay it from. The monthly shares don’t move its balance; the payment on Paid on does.'
            : 'the entries it plans move this account’s balance.'}
          {rule.id && <><br /><br /><b>Paused</b>: no more planned entries until you turn it back on.</>}
        </Info></p>

        {rule.id && <button type="button" className="btn danger" onClick={remove} disabled={busy}>Delete</button>}
      </form>
    </dialog>
  )
}
