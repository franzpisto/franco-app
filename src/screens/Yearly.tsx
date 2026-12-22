import { useEffect, useMemo, useRef, useState } from 'react'
import Info from '../components/Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { CategoryMonth } from '../lib/types'
import { money, monthKey, monthShort, pct } from '../lib/format'
import BarChart from '../components/BarChart'
import CurrencyToggle from '../components/CurrencyToggle'
import { useWide } from '../lib/useWide'
import Trips from '../components/Trips'
import { Cents, DeltaInline, Ring } from './Overview'

/**
 * A year at a glance (savings, averages next to the year before), month by
 * month, where the money went, and every year side by side.
 */
export default function Yearly({ openTrip, openMonth, switcher }: { openTrip: (id: string) => void; openMonth: (k: string) => void; switcher: React.ReactNode }) {
  const wide = useWide()
  const { summaries, currency, version } = useStore()
  const C = currency === 'CHF' ? 'chf' : 'eur'

  const years = useMemo(() => {
    const m = new Map<string, { income: number; spent: number; months: number }>()
    for (const s of summaries) {
      const y = s.month.slice(0, 4)
      const e = m.get(y) ?? { income: 0, spent: 0, months: 0 }
      e.income += Number(s[`income_${C}`] ?? 0)
      e.spent += Number(s[`outcome_${C}`] ?? 0)
      e.months += 1
      m.set(y, e)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([year, v]) => ({ year, ...v, net: v.income - v.spent }))
  }, [summaries, C])

  const [year, setYear] = useState<string>(() => String(new Date().getFullYear()))
  const yi = years.findIndex(y => y.year === year)
  const sel = years[yi]
  const prev = years.find(y => y.year === String(Number(year) - 1))

  // months of the selected year
  const months = useMemo(() => {
    const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    return keys.map(k => {
      const s = summaries.find(x => monthKey(x.month) === k)
      return { k, income: Number(s?.[`income_${C}`] ?? 0), spent: Number(s?.[`outcome_${C}`] ?? 0) }
    })
  }, [summaries, year, C])

  // categories for the selected year
  const [cats, setCats] = useState<CategoryMonth[] | null>(null)
  useEffect(() => {
    let live = true
    setCats(null)
    supabase.from('monthly_by_category').select('*')
      .eq('status', 'confirmed').eq('type', 'expense')
      .gte('month', `${Number(year) - 1}-01-01`).lte('month', `${year}-12-01`)
      .then(({ data }) => { if (live) setCats((data ?? []) as CategoryMonth[]) })
    return () => { live = false }
  }, [year, version])


  const catTotals = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of cats ?? []) if (r.month.startsWith(year)) m.set(r.category, (m.get(r.category) ?? 0) + Number(r[`total_${C}`]))
    return [...m.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  }, [cats, C, year])
  // the year before, per category, for the tags
  const prevCats = useMemo(() => {
    const m = new Map<string, number>()
    const py = String(Number(year) - 1)
    for (const r of cats ?? []) if (r.month.startsWith(py)) m.set(r.category, (m.get(r.category) ?? 0) + Number(r[`total_${C}`]))
    return m
  }, [cats, C, year])

  if (!summaries.length) {
    // same frame as the loaded page (and as Monthly), so switching doesn't jump
    return (
      <main className="screen wide wider">
        <header className="top">
          <h1 className="display month-title">{year} <span className="year">Stats</span></h1>
          <CurrencyToggle />
        </header>
        {switcher}
        <div className="ychart ychart-wait" aria-hidden="true" />
      </main>
    )
  }

  const n = Math.max(1, sel?.months ?? 1)
  const rate = sel && sel.income > 0 ? sel.net / sel.income : null
  // per month, so a year still running compares fairly with a full one
  const perMo = (y?: { income: number; spent: number; months: number }) => y ? { income: y.income / Math.max(1, y.months), spent: y.spent / Math.max(1, y.months) } : null
  const cur = perMo(sel), before = perMo(prev)
  const change = (a?: number, b?: number) => (a != null && b ? (a - b) / Math.abs(b) : null)
  const isNow = year === String(new Date().getFullYear())

  return (
    <main className="screen wide wider">
      <header className="top">
        <h1 className="display month-title">{year} <span className="year">Stats</span></h1>
        <CurrencyToggle />
      </header>
      {switcher}

      <YearChart years={years} year={year} setYear={setYear} currency={currency} />

      <div className="cols3">
        <div>
          {sel && (
            <section className="hero card" aria-live="polite">
              <p className="card-title"><i className={`dot ${sel.net < 0 ? 'out' : 'in'}`} />
                {sel.net >= 0 ? (isNow ? 'Saved so far' : 'Saved') : 'Overspent'}</p>
              <p className={`display hero-amount ${sel.net < 0 ? 'neg' : ''}`}
                style={{ '--len': money(Math.abs(sel.net), currency).length } as React.CSSProperties}>
                <Cents text={money(Math.abs(sel.net), currency)} />
              </p>
              <div className="ring-row">
                <Ring share={rate == null ? 0 : Math.max(0, Math.min(1, rate))} label={`Savings rate ${pct(rate)}`} />
                <span><b>{pct(rate)}</b> of income</span>
                {prev && <span className="ring-spent">{prev.year}: {money(prev.net, currency, { round: true })} · {pct(prev.income ? prev.net / prev.income : null)}</span>}
              </div>
              {cur && (
                <div className="hero-rows">
                  <div className="kv">
                    <span className="kv-name">Income <small className="muted">monthly avg</small></span>
                    <span className="kv-val">{money(cur.income, currency, { round: true })}</span>
                    {change(cur.income, before?.income) != null && <span className="kv-sub"><DeltaInline v={change(cur.income, before?.income)!} good="up" vs={prev!.year} /></span>}
                  </div>
                  <div className="kv">
                    <span className="kv-name">Spent <small className="muted">monthly avg</small></span>
                    <span className="kv-val">{money(cur.spent, currency, { round: true })}</span>
                    {change(cur.spent, before?.spent) != null && <span className="kv-sub"><DeltaInline v={change(cur.spent, before?.spent)!} good="down" vs={prev!.year} /></span>}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="block">
            <h2 className="block-title">Month by month</h2>
            <div className="card chart-card">
              <BarChart
                ariaLabel={`Income and spending per month in ${year}`}
                labels={months.map(m => monthShort(m.k).slice(0, wide ? 3 : 1))}
                series={[
                  { name: 'Income', cls: 'in', values: months.map(m => m.income) },
                  { name: 'Spent', cls: 'out', values: months.map(m => m.spent) },
                ]}
                currency={currency}
                height={wide ? 240 : 170}
                onSelect={i => { if (months[i].income || months[i].spent) openMonth(months[i].k) }}
              />
              <p className="chart-hint muted">Tap a month to open its report</p>
            </div>
          </section>
        </div>

        <div>
        <section className="block">
          <div className="block-head">
            <h2 className="block-title">Where it went <Info>Under each category: its share of the year’s spending and of your income; the amount is the monthly average.
              A tag shows when its monthly average is more than 10% off {Number(year) - 1}’s: red above, green below.</Info></h2>
          </div>
          {cats && !catTotals.length && <p className="empty">No spending recorded in {year}.</p>}
          {catTotals.length > 0 && (
            <ul className="card wi-list">
              {catTotals.map(([name, v]) => {
                const pv = prevCats.get(name) ?? 0, pn = Math.max(1, prev?.months ?? 12)
                const d = pv > 0 ? (v / n) / (pv / pn) - 1 : null
                return (
                  <li key={name}>
                    <div className="wi-row static">
                      <span className="wi-name">{name}
                        <small>{pct(sel?.spent ? v / sel.spent : null)} of spending · {pct(sel?.income ? v / sel.income : null)} of income</small></span>
                      {d != null && Math.abs(d) >= 0.1
                        ? <span className={`wi-tag ${d > 0 ? 'up' : 'dn'}`}>{d > 0 ? '+' : '−'}{Math.abs(Math.round(d * 100))}%</span>
                        : <span />}
                      <span className="wi-val">{money(v, currency, { round: true })}<small className="muted wi-tot">{money(v / n, currency, { round: true })}/mo</small></span>
                      <span className="wi-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, sel?.spent ? v / sel.spent : 0) * 100}%` }} /></span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        </div>

        <div>
      <section className="block">
        <h2 className="block-title">All years</h2>
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th scope="col">Year</th><th scope="col">Income/mo</th><th scope="col">Spent/mo</th><th scope="col">Saved</th><th scope="col">Rate</th></tr>
            </thead>
            <tbody>
              {[...years].reverse().map(y => (
                <tr key={y.year} className={y.year === year ? 'on' : ''} onClick={() => { setYear(y.year); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                  <th scope="row"><button className="link">{y.year}</button></th>
                  <td>{money(y.income / Math.max(1, y.months), currency, { round: true })}</td>
                  <td>{money(y.spent / Math.max(1, y.months), currency, { round: true })}</td>
                  <td className={y.net < 0 ? 'neg' : ''}>{money(y.net, currency, { round: true })}</td>
                  <td>{pct(y.income ? y.net / y.income : null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="block trips-block">
        <h2 className="block-title">Trips</h2>
        <Trips openTrip={openTrip} />
      </section>

        </div>
      </div>
    </main>
  )
}

/**
 * The years side by side, as navigation: income rising above the line (blue),
 * spending going below it (orange), both as a monthly average so a year still
 * running, or a first year with a few months, compares fairly.
 */
function YearChart({ years, year, setYear, currency }: {
  years: { year: string; income: number; spent: number; months: number; net: number }[]
  year: string; setYear: (y: string) => void; currency: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const per = years.map(y => ({ ...y, inc: y.income / Math.max(1, y.months), out: y.spent / Math.max(1, y.months) }))
  const max = Math.max(1, ...per.flatMap(y => [y.inc, y.out]))
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' as ScrollBehavior })
  }, [year, years.length])
  return (
    <div className="ychart" ref={ref} role="radiogroup" aria-label="Year">
      {per.map(y => (
        <button key={y.year} type="button" role="radio" aria-checked={y.year === year} onClick={() => setYear(y.year)}
          title={`${y.year}: income ${money(y.inc, currency, { round: true })}, spent ${money(y.out, currency, { round: true })} a month`}>
          <span className="ychart-plot">
            <i className="in" style={{ height: `${(y.inc / max) * 50}%` }} />
            <i className="out" style={{ height: `${(y.out / max) * 50}%` }} />
          </span>
          <span className="ychart-label">{y.year}</span>
        </button>
      ))}
    </div>
  )
}
