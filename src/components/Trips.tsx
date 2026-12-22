import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { inCur, useStore } from '../lib/store'
import type { Transaction, Trip } from '../lib/types'
import { money, pct, toISODate } from '../lib/format'
import DateInput from './DateInput'

type Row = Pick<Transaction, 'trip_id' | 'type' | 'category_id' | 'amount' | 'currency' | 'amount_eur' | 'amount_chf' | 'date' | 'status' | 'trip_item'>

const DAY = 86_400_000
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function span(t: Trip) {
  if (!t.start_date) return null
  const a = new Date(t.start_date), sameYear = t.end_date?.slice(0, 4) === t.start_date.slice(0, 4)
  if (!t.end_date) return `Since ${long.format(a)}`
  if (t.end_date === t.start_date) return long.format(a)
  return `${(sameYear ? short : long).format(a)} – ${long.format(new Date(t.end_date))}`
}

/** Spending per trip, with a per-category breakdown and the trip's dates editable. */
export default function Trips({ openTrip }: { openTrip: (id: string) => void }) {
  const { trips, currency, version, catName, refresh } = useStore()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ id: string; name: string; start: string; end: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    supabase.from('transactions')
      .select('trip_id,type,category_id,amount,currency,amount_eur,amount_chf,date,status,trip_item')
      .not('trip_id', 'is', null).eq('status', 'confirmed')
      .then(({ data }) => { if (live) setRows((data ?? []) as Row[]) })
    return () => { live = false }
  }, [version])

  const list = useMemo(() => {
    const today = toISODate(new Date())
    return trips.map(t => {
      const own = (rows ?? []).filter(r => r.trip_id === t.id && r.type === 'expense')
      const spent = own.reduce((s, r) => s + inCur(r as Transaction, currency), 0)
      const cats = new Map<string, number>()
      // trip items (Planes, Campervan… from the sheet) when present, otherwise the category
      for (const r of own) {
        const k = r.trip_item ? `item:${r.trip_item}` : r.category_id
        cats.set(k, (cats.get(k) ?? 0) + inCur(r as Transaction, currency))
      }
      const n = t.start_date ? days(t.start_date, t.end_date ?? (today > t.start_date ? today : t.start_date)) : null
      const last = own.reduce((m, r) => (r.date > m ? r.date : m), '')
      return {
        trip: t, spent, n, count: own.length, sortKey: t.start_date ?? last, year: (t.start_date ?? last).slice(0, 4) || '–',
        cats: [...cats.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]),
      }
    }).sort((a, b) => b.sortKey.localeCompare(a.sortKey))
  }, [trips, rows, currency])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!edit) return
    if (!edit.name.trim()) return setError('Give the trip a name.')
    if (edit.start && edit.end && edit.end < edit.start) return setError('The trip ends before it starts.')
    const { error } = await supabase.from('trips')
      .update({ name: edit.name.trim(), start_date: edit.start || null, end_date: edit.end || null }).eq('id', edit.id)
    if (error) return setError(error.message)
    setError(null); setEdit(null); refresh()
  }

  if (!trips.length) return <p className="empty">No trips yet. Pick “New trip…” when you add a transaction.</p>

  // a group per year, newest first, with what the year's trips cost
  const years = [...list.reduce((m, r) => m.set(r.year, [...(m.get(r.year) ?? []), r]), new Map<string, typeof list>())]

  return (
    <div className="trip-years">
    {years.map(([y, rs]) => (
    <div key={y}>
    <h3 className="day trip-year"><span>{y}</span><span>{money(rs.reduce((t, r) => t + r.spent, 0), currency, { round: true })}</span></h3>
    <ul className="trips">
      {rs.map(({ trip: t, spent, n, count, cats }) => {
        const isOpen = open === t.id
        const max = Math.max(1, ...cats.map(([, v]) => v))
        return (
          <li key={t.id}>
            <button className="trip-row" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : t.id); setEdit(null) }}>
              <span className="trip-main">
                <span className="trip-name">{t.name}</span>
                <span className="trip-sub">{[span(t), n ? `${n} ${n === 1 ? 'day' : 'days'}` : null].filter(Boolean).join(' · ') || `${count} ${count === 1 ? 'entry' : 'entries'}`}</span>
              </span>
              <span className="trip-amt">
                <span>{money(spent, currency, { round: true })}</span>
                {n ? <span className="trip-sub">{money(spent / n, currency, { round: true })}/day</span> : null}
              </span>
            </button>
            {isOpen && (
              <div className="trip-detail">
                {cats.length > 0 ? (
                  <ul className="bars flat">
                    {cats.map(([id, v]) => (
                      <li key={id}>
                        <div className="bar-row static">
                          <span className="bar-name">{id.startsWith('item:') ? id.slice(5) : catName(id)}</span>
                          <span className="bar-val">{money(v, currency, { round: true })}</span>
                          <span className="bar-track" aria-hidden="true">
                            <span className="bar-fill" style={{ width: `${Math.max(0, v / max) * 100}%` }} />
                          </span>
                          <span className="bar-share shares"><span className="share out">{pct(spent ? v / spent : null)}</span></span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <p className="empty">No spending on this trip yet.</p>}

                {edit?.id === t.id ? (
                  <form className="trip-edit" onSubmit={save}>
                    <label className="field"><span>Name</span>
                      <input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
                    <div className="grid2">
                      <label className="field"><span>From</span>
                        <DateInput value={edit.start} onChange={e => setEdit({ ...edit, start: e.target.value })} /></label>
                      <label className="field"><span>To</span>
                        <DateInput value={edit.end} onChange={e => setEdit({ ...edit, end: e.target.value })} /></label>
                    </div>
                    {error && <p className="error" role="alert">{error}</p>}
                    <div className="trip-actions">
                      <button type="button" className="btn" onClick={() => { setEdit(null); setError(null) }}>Cancel</button>
                      <button className="btn">Save trip</button>
                    </div>
                  </form>
                ) : (
                  <div className="trip-actions">
                    <button className="btn" onClick={() => openTrip(t.id)}>Transactions ({count})</button>
                    <button className="btn" onClick={() => setEdit({ id: t.id, name: t.name, start: t.start_date ?? '', end: t.end_date ?? '' })}>
                      {t.start_date && !t.end_date ? 'Set end date' : 'Edit trip'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
    </div>
    ))}
    </div>
  )
}
