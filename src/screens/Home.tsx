import { useEffect, useMemo, useState } from 'react'
import Info from '../components/Info'
import { supabase } from '../lib/supabase'
import { inCur, useStore } from '../lib/store'
import type { Transaction } from '../lib/types'
import { addMonths, dayLabel, money, monthEnd, monthKey, monthName, monthStart } from '../lib/format'
import CurrencyToggle from '../components/CurrencyToggle'
import { Cents } from './Overview'
import InvestGlance from '../components/InvestGlance'
import IbkrSyncAlert from '../components/IbkrSyncAlert'
import ComingUp from '../components/ComingUp'
import { isFood } from '../lib/fixed'
import { carCats, carPart } from '../lib/car'

type Row = Pick<Transaction, 'id' | 'date' | 'budget_month' | 'type' | 'category_id' | 'amount' | 'currency' | 'amount_eur' | 'amount_chf' | 'trip_id' | 'recurring_id' | 'status' | 'payee' | 'note'>

const MONTHS_BACK = 12

/**
 * The home: how much is left to spend this month. The budget is what you
 * usually spend (average of the last 12 full months), counting only everyday
 * spending: no fixed costs (categories with a recurring entry) and no trips.
 * Below: investments, next steps by your rules, and the markets.
 */
export default function Home({ openMonth, openWealth }: { openMonth: () => void; openWealth: () => void }) {
  const { currency, version, categories, catName, editTx, refresh, trips: tripList } = useStore()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [fixedCats, setFixedCats] = useState<Set<string>>(new Set())
  const [toCheck, setToCheck] = useState<Transaction[]>([])
  const now = monthKey(new Date())
  const from = addMonths(now, -MONTHS_BACK)

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('transactions')
        .select('*')
        .eq('type', 'expense').gte('date', monthStart(from)).lte('date', monthEnd(now)),
      supabase.from('recurring').select('category_id,type,active'),
      supabase.from('transactions').select('*').eq('needs_review', true).order('date', { ascending: false }),
    ]).then(([t, r, c]) => {
      if (!live) return
      setRows((t.data ?? []) as Row[])
      setFixedCats(new Set(((r.data ?? []) as { category_id: string; type: string; active: boolean }[])
        .filter(x => x.active && x.type === 'expense').map(x => x.category_id)))
      setToCheck((c.data ?? []) as Transaction[])
    })
    return () => { live = false }
  }, [version, from, now])

  const travel = useMemo(() => new Set(categories.filter(c => /travel/i.test(c.name)).map(c => c.id)), [categories])
  const food = useMemo(() => new Set(categories.filter(c => c.type === 'expense' && isFood(c.name)).map(c => c.id)), [categories])
  const car = useMemo(() => carCats(categories), [categories])

  const k = useMemo(() => {
    if (!rows) return null
    const everyday = (t: Row) => t.status === 'confirmed' && !t.recurring_id && !t.trip_id
      && !fixedCats.has(t.category_id) && !travel.has(t.category_id)
    const byMonth = new Map<string, number>()
    // food: groceries, restaurants, delivery — wherever you ate, trips included
    const foodBy = new Map<string, number>(), foodPast = new Map<string, number>()
    // car: rental, fuel, tolls, parking… (from the payee and the note), this month and the months before
    const carNowBy = new Map<string, number>(), carPastBy = new Map<string, number>()
    const tripsBy = new Map<string, number>()
    let spent = 0, fixedPaid = 0, fixedLeft = 0, trips = 0
    for (const t of rows) {
      const m = (t.budget_month ?? t.date).slice(0, 7)
      const v = inCur(t, currency)
      if (t.status === 'confirmed' && car.has(t.category_id)) {
        const part = carPart(`${t.payee ?? ''} ${t.note ?? ''}`)
        // months still to come (budget_month set ahead) are not "the months before"
        const into = m === now ? carNowBy : m < now ? carPastBy : null
        into?.set(part, (into.get(part) ?? 0) + v)
      }
      if (t.status === 'confirmed' && food.has(t.category_id)) {
        if (m === now) foodBy.set(t.category_id, (foodBy.get(t.category_id) ?? 0) + v)
        else if (m < now) foodPast.set(m, (foodPast.get(m) ?? 0) + v)
      }
      if (m === now) {
        if (everyday(t)) spent += v
        else if (t.status === 'planned') fixedLeft += v
        else if (t.trip_id || travel.has(t.category_id)) {
          trips += v
          const name = t.trip_id ? tripList.find(x => x.id === t.trip_id)?.name ?? 'Trip' : 'Travels'
          tripsBy.set(name, (tripsBy.get(name) ?? 0) + v)
        }
        else fixedPaid += v
      } else if (m < now && everyday(t)) {
        byMonth.set(m, (byMonth.get(m) ?? 0) + v)
      }
    }
    const past = [...byMonth.values()]
    const budget = past.length ? past.reduce((s, v) => s + v, 0) / past.length : 0
    const d = new Date()
    const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    const today = d.getDate()
    const left = budget - spent
    const daysLeft = days - today + 1
    // where you'd be at an even pace by today
    const pace = budget * (today / days)
    const foodNow = [...foodBy.values()].reduce((s, v) => s + v, 0)
    const foodUsual = foodPast.size ? [...foodPast.values()].reduce((s, v) => s + v, 0) / foodPast.size : 0
    const foodParts = [...foodBy.entries()].sort((a, b) => b[1] - a[1])
    const sum = (m: Map<string, number>) => [...m.values()].reduce((s, v) => s + v, 0)
    const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])
    const carMonths = Math.max(1, past.length)
    return { spent, budget, left, perDay: left > 0 ? left / daysLeft : 0, daysLeft, pace, months: past.length, fixedPaid, fixedLeft, trips,
      foodNow, foodUsual, foodParts, foodPace: foodUsual * (today / days),
      carNow: sum(carNowBy), carParts: sorted(carNowBy), carPast: sum(carPastBy), carPastParts: sorted(carPastBy),
      carUsual: sum(carPastBy) / carMonths, carMonths, tripParts: sorted(tripsBy) }
  }, [rows, fixedCats, travel, food, car, currency, now, tripList])

  async function looksRight(t: Transaction) {
    setToCheck(l => l.filter(x => x.id !== t.id))
    await supabase.from('transactions').update({ needs_review: false }).eq('id', t.id)
    refresh()
  }

  const fixedNames = categories.filter(c => fixedCats.has(c.id)).map(c => c.name)
  const share = k && k.budget > 0 ? Math.min(1, k.spent / k.budget) : 0
  const paceAt = k && k.budget > 0 ? Math.min(1, k.pace / k.budget) : 0
  const over = k ? k.left < 0 : false
  const ahead = k ? k.spent > k.pace * 1.1 && !over : false

  return (
    <main className="screen wide wider">
      <header className="top">
        <h1 className="display month-title">{monthName(now)} <span className="year">{now.slice(0, 4)}</span></h1>
        <CurrencyToggle />
      </header>

      <IbkrSyncAlert />
      <ComingUp />

      {!k ? <p className="empty">Loading…</p> : (
        <div className="cols3">
          <div>
          <section className="block budget-block">
          <div className="block-head">
            <h2 className="block-title">Budget <Info>Your budget is what you usually spend in a month: the average of the last {k.months} {k.months === 1 ? 'month' : 'months'},
                without fixed costs{fixedNames.length ? ` (${fixedNames.join(', ')})` : ''} and without trips.
                {' '}<button className="link inline" onClick={openMonth}>Monthly reports →</button></Info></h2>
            <button className="link" onClick={openMonth}>Details</button>
          </div>
          <section className="hero card home-left" aria-live="polite">
            <p className="card-title"><i className={`dot ${over ? 'out' : 'in'}`} />{over ? 'Over your usual spending' : 'Left to spend'}</p>
            <p className={`display hero-amount ${over ? 'neg' : ''}`}
              style={{ '--len': money(Math.abs(k.left), currency).length } as React.CSSProperties}>
              <Cents text={money(Math.abs(k.left), currency)} />
            </p>
            <div className="budget-bar" role="img"
              aria-label={`Spent ${money(k.spent, currency, { round: true })} of ${money(k.budget, currency, { round: true })}`}>
              <i className={over ? 'over' : ahead ? 'ahead' : ''} style={{ width: `${share * 100}%` }} />
              <b style={{ left: `${paceAt * 100}%` }} title="Even pace for today" />
            </div>
            <p className="budget-line">
              <span>Spent <b>{money(k.spent, currency, { round: true })}</b> of {money(k.budget, currency, { round: true })}</span>
            </p>
          </section>

          {/* this month at a glance: one line each, with its split */}
          {(() => {
            const fmt = (v: number) => money(v, currency, { round: true })
            const split = (parts: [string, number][], name: (k: string) => string = x => x) =>
              parts.map(([p, v]) => `${name(p)} ${fmt(v)}`).join(' · ')
            const rowsList = [
              (k.foodNow > 0 || k.foodUsual > 0) && {
                id: 'food', name: 'Food', now: k.foodNow, usual: k.foodUsual, pace: k.foodPace,
                detail: <>{k.foodParts.length ? split(k.foodParts, catName) : 'Nothing yet this month'}</>,
              },
              (k.carNow > 0 || k.carPast > 0) && {
                id: 'car', name: 'Car', now: k.carNow, usual: k.carUsual, pace: null as number | null,
                detail: <>{k.carParts.length ? split(k.carParts) : 'Nothing yet this month'}</>,
              },
              k.trips > 0 && {
                id: 'trips', name: 'Trips', now: k.trips, usual: null as number | null, pace: null as number | null,
                detail: <>{split(k.tripParts)} · kept apart from the budget</>,
              },
            ].filter(Boolean) as { id: string; name: string; now: number; usual: number | null; pace: number | null;
              detail: React.ReactNode }[]
            if (!rowsList.length) return null
            return (
              <div className="card glance">
                {rowsList.map(r => {
                  return (
                    <div key={r.id} className="glance-row">
                      <div className="glance-head">
                        <span className="glance-name">{r.name}</span>
                        <span className="glance-val">{fmt(r.now)}{r.usual != null && r.usual > 0 && <small className="muted"> / {fmt(r.usual)}</small>}</span>
                      </div>
                      {r.usual != null && r.usual > 0 && (
                        <span className={`glance-bar${r.now > r.usual ? ' over' : r.pace != null && r.now > r.pace * 1.1 ? ' ahead' : ''}`} aria-hidden="true">
                          <i style={{ width: `${Math.min(1, r.now / r.usual) * 100}%` }} />
                          {r.pace != null && <b style={{ left: `${Math.min(1, r.pace / r.usual) * 100}%` }} />}
                        </span>
                      )}
                      <p className="glance-detail muted">{r.detail}</p>
                    </div>
                  )
                })}
              </div>
            )
          })()}
          </section>

          {toCheck.length > 0 && (
            <section className="block to-check">
              <h2 className="block-title">To check <Info>Paid with Apple Pay at {toCheck.length === 1 ? 'a shop' : 'shops'} franco didn’t know yet. Tap to change the category; next time it’s automatic.</Info></h2>
              <ul className="planned">
                {toCheck.map(t => (
                  <li key={t.id}>
                    <button className="planned-main link-row" onClick={() => editTx(t)}>
                      <span>{catName(t.category_id)}?{t.payee ? ` · ${t.payee}` : ''}</span>
                      <span className="muted">{dayLabel(t.date)}</span>
                    </button>
                    <span className="planned-amt">{money(t.amount, t.currency)}</span>
                    <button className="btn small" onClick={() => looksRight(t)}>Right</button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          </div>

          <InvestGlance openWealth={openWealth} />
        </div>
      )}
    </main>
  )
}

