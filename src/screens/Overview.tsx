import { useEffect, useMemo, useRef, useState } from 'react'
import Info from '../components/Info'
import { carCats, carSplit } from '../lib/car'
import { supabase } from '../lib/supabase'
import { inCur, useStore } from '../lib/store'
import type { MonthKey, Transaction, Transfer } from '../lib/types'
import { addMonths, dayLabel, money, monthEnd, monthKey, monthName, monthStart, pct } from '../lib/format'
import MonthStrip from '../components/MonthStrip'
import TxList from '../components/TxList'
import { isFood, useFixedCats } from '../lib/fixed'
import CurrencyToggle from '../components/CurrencyToggle'
import type { ListFilter } from '../App'
import { pendingTransfers, pendingTx, useSync } from '../lib/outbox'

/** "€ 3'924.10" → whole part in ink, ".10" quieter, like Wallet balances */
export function Cents({ text }: { text: string }) {
  const i = text.lastIndexOf('.')
  if (i < 0) return <>{text}</>
  return <>{text.slice(0, i)}<span className="cents">{text.slice(i)}</span></>
}

export function Ring({ share, label }: { share: number; label: string }) {
  const c = 2 * Math.PI * 13
  return (
    <svg className="ring" viewBox="0 0 32 32" role="img" aria-label={label}>
      <circle cx="16" cy="16" r="13" className="ring-track" />
      {share > 0 && <circle cx="16" cy="16" r="13" className="ring-fill"
        strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 16 16)" />}
    </svg>
  )
}

/**
 * The month: what came in and went out, by category, and every transaction.
 * Tap a category to filter the list; search looks through all time; a trip
 * (from Stats) lists everything of that trip.
 */
export default function Overview({ view, setView, switcher }: {
  switcher?: React.ReactNode
  view: ListFilter
  setView: (f: ListFilter) => void
}) {
  const { currency, version, refresh, catName, categories, trips } = useStore()
  const month = view.month
  const setMonth = (m: MonthKey) => setView({ month: m })
  const trip = view.tripId ? trips.find(t => t.id === view.tripId) : undefined
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const t = setTimeout(() => setDebounced(query.trim()), 250); return () => clearTimeout(t) }, [query])
  // search (all time) or a trip: their own list; otherwise the month's
  const [other, setOther] = useState<Transaction[] | null>(null)
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const listRef = useRef<HTMLElement>(null)
  const [txs, setTxs] = useState<Transaction[] | null>(null)
  const [prevTxs, setPrevTxs] = useState<Transaction[]>([])
  const [error, setError] = useState<string | null>(null)
  const { pending } = useSync()
  const fixedCats = useFixedCats()
  useEffect(() => {
    let live = true
    setTxs(null)
    // the month's entries: paid in it, plus those paid earlier that count for it
    // (rent paid on the 25th for the next month); without the ones counting elsewhere
    Promise.all([
      supabase.from('transactions').select('*')
        .gte('date', monthStart(addMonths(month, -13))).lte('date', monthEnd(month))
        .order('date', { ascending: false }).order('created_at', { ascending: false }),
    ]).then(([{ data, error }]) => {
        if (!live) return
        if (error) setError(error.message)
        else {
          setError(null)
          const counts = (t: Transaction) => t.budget_month ? t.budget_month.slice(0, 7) : t.date.slice(0, 7)
          setTxs((data as Transaction[]).filter(t => counts(t) === month))
          // the 12 months before, for “usual”
          const from = addMonths(month, -12)
          setPrevTxs((data as Transaction[]).filter(t => counts(t) >= from && counts(t) < month))
        }
      })
    return () => { live = false }
  }, [month, version])

  useEffect(() => {
    let live = true
    if (!debounced && !view.tripId) { setOther(null); return }
    setOther(null)
    let q = supabase.from('transactions').select('*')
    if (debounced) q = q.or(`note.ilike.%${debounced.replace(/[%,()]/g, ' ')}%,payee.ilike.%${debounced.replace(/[%,()]/g, ' ')}%`).limit(300)
    else q = q.eq('trip_id', view.tripId!)
    q.order('date', { ascending: false }).order('created_at', { ascending: false })
      .then(({ data }) => { if (live) setOther((data ?? []) as Transaction[]) })
    return () => { live = false }
  }, [debounced, view.tripId, version])

  // transfers between your accounts: in the month list, not in searches or filters
  useEffect(() => {
    let live = true
    supabase.from('transfers').select('*').gte('date', monthStart(month)).lte('date', monthEnd(month))
      .then(({ data }) => { if (live) setTransfers((data ?? []) as Transfer[]) })
    return () => { live = false }
  }, [month, version])

  const cars = useMemo(() => carCats(categories), [categories])
  const foods = useMemo(() => new Set(categories.filter(c => c.type === 'expense' && isFood(c.name)).map(c => c.id)), [categories])
  const m = useMemo(() => {
    const confirmed = (txs ?? []).filter(t => t.status === 'confirmed')
    const planned = (txs ?? []).filter(t => t.status === 'planned').sort((a, b) => a.date.localeCompare(b.date))
    // this month's salary still to come counts as income already (as in Yearly stats), until it's confirmed
    const thisMonth = monthKey(new Date())
    const expected = month <= thisMonth ? planned.filter(t => t.type === 'income' && t.recurring_id) : []
    const expectedIncome = expected.reduce((s, t) => s + inCur(t, currency), 0)
    let income = expectedIncome, spent = 0
    const cats = new Map<string, number>()
    const counts = new Map<string, number>()
    for (const t of confirmed) {
      const v = inCur(t, currency)
      if (t.type === 'income') income += v
      else {
        spent += v
        cats.set(t.category_id, (cats.get(t.category_id) ?? 0) + v)
        counts.set(t.category_id, (counts.get(t.category_id) ?? 0) + 1)
      }
    }
    const fixed = [...cats.entries()].filter(([id]) => fixedCats.has(id)).reduce((s, [, v]) => s + v, 0)
    const byCat = [...cats.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1])
    // what's still planned this month (recurring and planned entries)
    const plannedNet = planned.filter(t => !expected.includes(t)).reduce((s, t) => s + (t.type === 'income' ? 1 : -1) * inCur(t, currency), 0)
    const carNow = carSplit(confirmed.filter(t => t.type === 'expense' && cars.has(t.category_id)), t => inCur(t, currency))
    const pick = (ids: (id: string) => boolean) => [...cats.entries()].filter(([id, v]) => ids(id) && v !== 0).sort((a, b) => b[1] - a[1])
    const fixedParts = pick(id => fixedCats.has(id))
    const foodParts = pick(id => foods.has(id))
    const food = foodParts.reduce((s, [, v]) => s + v, 0)
    return { confirmed, planned, income, spent, net: income - spent, byCat, counts, plannedNet, expectedIncome, expected, fixed, carNow,
      fixedParts, foodParts, food }
  }, [txs, currency, month, fixedCats, cars, foods])

  // “usual”: the average month of the 12 before (as in the rest of franco); this month
  // against the usual month up to the same day, so the rent on the 1st doesn't skew it
  const cmp = useMemo(() => {
    const isNow = month === monthKey(new Date())
    const today = new Date().getDate()
    const counts = (t: Transaction) => t.budget_month ? t.budget_month.slice(0, 7) : t.date.slice(0, 7)
    // an entry counting for a month it wasn't paid in (rent) counts from its 1st
    const day = (t: Transaction) => t.budget_month && t.budget_month.slice(0, 7) !== t.date.slice(0, 7) ? 1 : Number(t.date.slice(8, 10))
    const months = new Set<string>()
    let spent = 0, spentToDay = 0, income = 0, car = 0, food = 0, fixed = 0
    const byCat = new Map<string, number>()
    for (const t of prevTxs) {
      if (t.status !== 'confirmed') continue
      months.add(counts(t))
      const v = inCur(t, currency)
      if (t.type === 'income') { income += v; continue }
      spent += v
      byCat.set(t.category_id, (byCat.get(t.category_id) ?? 0) + v)
      if (day(t) <= today) spentToDay += v
      if (cars.has(t.category_id)) car += v
      if (foods.has(t.category_id)) food += v
      if (fixedCats.has(t.category_id)) fixed += v
    }
    const n = months.size
    const avg = (v: number) => n ? v / n : 0
    const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
    return {
      has: n > 0, n, isNow, today, days,
      spent: isNow ? avg(spentToDay) : avg(spent), spentMonth: avg(spent), income: avg(income),
      car: avg(car), food: avg(food), fixed: avg(fixed),
      cat: (id: string) => avg(byCat.get(id) ?? 0),
      label: isNow ? `usual by the ${ordinal(today)}` : 'usual',
    }
  }, [prevTxs, month, currency, cars, foods, fixedCats])

  async function confirm(t: Transaction) {
    await supabase.from('transactions').update({ status: 'confirmed' }).eq('id', t.id)
    refresh()
  }

  function pickCategory(id: string) {
    const on = view.categoryId === id
    setView({ month, categoryId: on ? undefined : id })
    // on a phone the list scrolls out of view: bring the filtered list back
    if (!on && matchMedia('(max-width: 899px)').matches) setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }


  // what the list shows
  const mode = debounced ? 'search' : view.tripId ? 'trip' : 'month'
  const byCatId = (t: Transaction) => !view.categoryId || t.category_id === view.categoryId
  const rows = mode === 'month' ? (txs ? m.confirmed.filter(byCatId) : null) : other?.filter(byCatId) ?? null
  const waitingRows = mode === 'search' ? [] : pendingTx(pending).filter(t =>
    (mode === 'trip' ? t.trip_id === view.tripId : t.date >= monthStart(month) && t.date <= monthEnd(month)) && byCatId(t))
  const waitingTr = mode !== 'month' || view.categoryId ? [] : pendingTransfers(pending).filter(t => t.date >= monthStart(month) && t.date <= monthEnd(month))
  const shownTransfers = mode !== 'month' || view.categoryId ? [] : transfers
  const filtered = mode !== 'month' || Boolean(view.categoryId)
  // the month's list: the latest entries, all of them on request (search and filters show everything)
  // the last two days with entries; the rest on request
  const [showAll, setShowAll] = useState(false)
  useEffect(() => { setShowAll(false) }, [month])
  const lastDays = [...new Set((rows ?? []).map(t => t.date))].sort().reverse().slice(0, 2)
  const cutoff0 = lastDays.length === 2 ? lastDays[1] : null
  const limited = mode === 'month' && !view.categoryId && !showAll && cutoff0 != null && (rows ?? []).some(t => t.date < cutoff0)
  const listRows = limited ? rows!.filter(t => t.date >= cutoff0!) : rows
  const cutoff = limited ? cutoff0 : null
  const listTransfers = cutoff ? shownTransfers.filter(t => t.date >= cutoff) : shownTransfers
  const listTotal = (rows ?? []).filter(t => t.status === 'confirmed')
    .reduce((s, t) => s + (t.type === 'income' ? 1 : -1) * inCur(t, currency), 0)

  // a variable, not a component: the search field keeps focus while typing
  const txSection = (<>
      <div className="block-head">
        <h2 className="block-title">{mode === 'search' ? 'Search' : mode === 'trip' ? (trip?.name ?? 'Trip') : 'Transactions'}</h2>
        {(mode === 'trip' || view.categoryId) && (
          <button className="link" onClick={() => { setQuery(''); setView({ month }) }}>Show all</button>
        )}
      </div>
      <label className="search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" placeholder="Search all transactions" value={query}
          onChange={e => setQuery(e.target.value)} aria-label="Search all transactions" />
      </label>
      {view.categoryId && (
        <p className="list-filter">{catName(view.categoryId)} only · <button className="link inline" onClick={() => setView({ month })}>show all</button></p>
      )}
      {filtered && rows && rows.length > 0 && (
        <p className="list-total">{rows.length} {rows.length === 1 ? 'entry' : 'entries'}, net {money(listTotal, currency, { sign: true })}</p>
      )}
      {mode === 'month' && !view.categoryId && m.planned.length > 0 && (
        <div className="coming-up">
          <h3 className="day">Coming up</h3>
          <ul className="planned">
            {m.planned.map(t => (
              <li key={t.id}>
                <span className="planned-main">
                  <span>{catName(t.category_id)}{t.payee ? ` · ${t.payee}` : ''}</span>
                  <span className="muted">{dayLabel(t.date)}</span>
                </span>
                <span className={`planned-amt${t.type === 'income' ? ' in' : ''}`}>{t.type === 'income' ? '+' : ''}{money(inCur(t, currency), currency)}</span>
                <button className="btn small" onClick={() => confirm(t)}>{t.type === 'income' ? 'Received' : 'Paid'}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {listRows ? <TxList items={[...waitingRows, ...listRows]} transfers={[...waitingTr, ...listTransfers]}
        empty={mode === 'search' ? `Nothing matches “${debounced}”.` : filtered ? 'Nothing for this category.' : 'Nothing recorded this month. Tap + to add the first one.'} />
        : <p className="empty">Loading…</p>}
      {limited && (
        <button className="btn wide show-all" onClick={() => setShowAll(true)}>Show all {rows!.length} transactions</button>
      )}
    </>)

  const year = month.slice(0, 4)
  const isNow = month === monthKey(new Date())
  const rate = m.income > 0 ? m.net / m.income : null

  if (mode === 'trip') {
    return (
      <main className="screen">
        <header className="top">
          <div className="month-nav">
            <button className="icon-btn" aria-label="Back to the month" onClick={() => setView({ month })}>‹</button>
            <h1 className="display month-title">{trip?.name ?? 'Trip'}</h1>
          </div>
          <CurrencyToggle />
        </header>
        {switcher}
        <section className="block tx-block">{txSection}</section>
      </main>
    )
  }

  return (
    <main className="screen wide wider">
      <header className="top">
        {/* the strip below is the month navigation; the title just names the month */}
        <h1 className="display month-title">
          {monthName(month)} <span className="year">{year}</span>
        </h1>
        <CurrencyToggle />
      </header>
      {switcher}

      <MonthStrip month={month} setMonth={setMonth} />

      {error && <p className="error" role="alert">Couldn't load this month: {error}</p>}

      <div className="cols3 month-cols">
      <div>
      <section className="hero card" aria-live="polite">
        <p className="card-title"><i className={`dot ${m.net < 0 ? 'out' : 'in'}`} />
          {m.net >= 0 ? (isNow ? 'Saved so far' : 'Saved') : 'Overspent'}</p>
        <p className={`display hero-amount ${m.net < 0 ? 'neg' : ''}`} style={{ '--len': money(Math.abs(m.net), currency).length } as React.CSSProperties}><Cents text={money(Math.abs(m.net), currency)} /></p>
        <div className="ring-row">
          <Ring share={rate == null ? 0 : Math.max(0, Math.min(1, rate))} label={`Savings rate ${pct(rate)}`} />
          <span><b>{pct(rate)}</b> of income</span>
          {m.planned.length > 0 && <span className="ring-spent">{money(m.net + m.plannedNet, currency, { sign: true, round: true })} expected at month end</span>}
        </div>
        <div className="hero-rows">
          <div className="kv">
            <span className="kv-name">Income</span>
            <span className="kv-val">{money(m.income, currency, { round: true })}</span>
            {cmp.has && cmp.income > 0 && <span className="kv-sub"><DeltaInline v={m.income / cmp.income - 1} good="up" vs={`usual (${money(cmp.income, currency, { round: true })})`} /></span>}
            {m.expectedIncome > 0 && <span className="kv-sub muted">incl. {money(m.expectedIncome, currency, { round: true })} expected on the {m.expected.map(t => ordinal(Number(t.date.slice(8)))).join(', ')}</span>}
          </div>
          <div className="kv">
            <span className="kv-name">Spent</span>
            <span className="kv-val">{money(m.spent, currency, { round: true })}</span>
            {cmp.has && cmp.spentMonth > 0 && (cmp.isNow
              // this month: how much of a usual month is gone so far
              ? <span className="kv-sub"><b className={m.spent > cmp.spentMonth ? 'gain-neg' : 'gain-pos'}>{pct(m.spent / cmp.spentMonth)}</b><span className="muted"> of your usual month ({money(cmp.spentMonth, currency, { round: true })}), {cmp.days - cmp.today} days to go</span></span>
              : <span className="kv-sub"><DeltaInline v={m.spent / cmp.spentMonth - 1} good="down" vs={`usual (${money(cmp.spentMonth, currency, { round: true })})`} /></span>)}
          </div>
        </div>
      </section>

      {(m.fixed > 0 || m.food > 0) && (
        <section className="block">
          <h2 className="block-title">Spending <Info>After each figure, “/ …” is your usual month: the average of the {cmp.n} months before.
            The grey mark is where you’d be today at that pace. The bar turns orange when you’re ahead of it, red past the usual month.</Info></h2>
          <div className="card glance">
            {m.fixed > 0 && (
              <div className="glance-row">
                <div className="glance-head"><span className="glance-name">Fixed costs</span>
                  <span className="glance-val">{money(m.fixed, currency, { round: true })}<small className="muted"> · {pct(m.spent ? m.fixed / m.spent : null)} of spending</small></span></div>
                <span className="glance-bar ahead" aria-hidden="true"><i style={{ width: `${Math.min(1, m.spent ? m.fixed / m.spent : 0) * 100}%` }} /></span>
                <p className="glance-detail muted">{m.fixedParts.map(([id, v]) => `${catName(id)} ${money(v, currency, { round: true })}`).join(' · ')}</p>
              </div>
            )}
            {[
              { id: 'food', name: 'Food', now: m.food, usual: cmp.food, parts: m.foodParts.map(([id, v]) => [catName(id), v] as [string, number]) },
            ].filter(r => r.now > 0 || r.usual > 0).map(r => {
              const pace = cmp.isNow ? r.usual * (cmp.today / cmp.days) : null
              return (
              <div key={r.id} className="glance-row">
                <div className="glance-head"><span className="glance-name">{r.name}</span>
                  <span className="glance-val">{money(r.now, currency, { round: true })}
                    {r.usual > 0 && <small className="muted"> / {money(r.usual, currency, { round: true })}</small>}</span></div>
                {r.usual > 0 && (
                  <span className={`glance-bar${r.now > r.usual ? ' over' : pace != null && r.now > pace * 1.1 ? ' ahead' : ''}`} aria-hidden="true">
                    <i style={{ width: `${Math.min(1, r.now / r.usual) * 100}%` }} />
                    {pace != null && <b style={{ left: `${Math.min(1, pace / r.usual) * 100}%` }} />}
                  </span>
                )}
                <p className="glance-detail muted">{r.parts.length ? r.parts.map(([n, v]) => `${n} ${money(v, currency, { round: true })}`).join(' · ') : 'nothing this month'}</p>
              </div>
              )
            })}
          </div>
        </section>
      )}

      </div>

      <div>
      <section className="block">
        <div className="block-head">
          <h2 className="block-title">Where it went <Info>Under each category: its share of the month’s spending and of your income. The bar is the share of spending.
            A tag shows when it’s more than 10% off its usual month (the average of the {cmp.n} months before): red above, green below.
            While the month is running, only red, once past the usual month.
            Tap a category to list its entries.</Info></h2>
        </div>
        {txs && !m.byCat.length && <p className="empty">No spending recorded this month.</p>}
        {m.byCat.length > 0 && (() => {
          const shown = m.byCat
          // against the usual month: red above, green below, grey about the same.
          // While the month is running, how much of the usual month is gone (red past it)
          const tag = (id: string, v: number) => {
            if (!cmp.has) return <span />
            const u = cmp.cat(id)
            if (u < 1) return <span />
            // this month: only once past the usual month
            const d = v / u - 1
            if (cmp.isNow ? d <= 0.1 : Math.abs(d) < 0.1) return <span />
            return <span className={`wi-tag ${d > 0 ? 'up' : 'dn'}`}>{d >= 0 ? '+' : '−'}{Math.abs(Math.round(d * 100))}%</span>
          }
          return (
            <ul className={`card wi-list${view.categoryId && m.byCat.some(([id]) => id === view.categoryId) ? ' picking' : ''}`}>
              {shown.map(([id, v]) => (
                <li key={id}>
                  <button className="wi-row" aria-pressed={view.categoryId === id} onClick={() => pickCategory(id)}>
                    <span className="wi-name">{catName(id)}{view.categoryId === id && <span className="bar-shown">Shown</span>}
                      <small>{pct(m.spent ? v / m.spent : null)} of spending · {pct(m.income ? v / m.income : null)} of income</small></span>
                    {tag(id, v)}
                    <span className="wi-val">{money(v, currency, { round: true })}</span>
                    <span className="wi-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, m.spent ? v / m.spent : 0) * 100}%` }} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )
        })()}
      </section>
      </div>

      <div>
      <section className="block tx-block" ref={listRef}>
        {txSection}
      </section>
      </div>
      </div>
    </main>
  )
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`


/** “+18% vs Oct by the 11th”, on one line inside the hero */
export function DeltaInline({ v, good, vs }: { v: number; good: 'up' | 'down'; vs: string }) {
  const better = good === 'up' ? v >= 0 : v <= 0
  return <><span className={Math.abs(v) < 0.005 ? 'muted' : better ? 'gain-pos' : 'gain-neg'}>{v >= 0 ? '+' : '−'}{Math.abs(v * 100).toFixed(0)}%</span><span className="muted"> vs {vs}</span></>
}
