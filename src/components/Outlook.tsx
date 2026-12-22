import { useEffect, useMemo, useRef, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { inCur, useStore } from '../lib/store'
import type { AccountKind, AccountValue, Transaction } from '../lib/types'
import { money, monthKey } from '../lib/format'

type Horizon = 1 | 3 | 5
interface Cover { known_from: string | null; opened_on: string | null; value_eur: number | null }
interface Hist { d: string; kind: AccountKind; value_eur: number | null; value_chf: number | null }
interface Bal { account_id: string; date: string; amount: number; locked: number | null }
interface Rule { id: string; category_id: string; amount: number; currency: string; payee: string | null; frequency: string; start_date: string; end_date: string | null }
interface Inc { date: string; category_id: string; amount_eur: number; amount_chf: number }
const DAY = 86_400_000

/** invested money grows with the market; everything else is cash */
const INVESTED: AccountKind[] = ['equity', 'crypto', 'pension']
const SCENARIOS = [
  { key: 'low', label: 'Cautious', inv: 0.01, cash: 0 },
  { key: 'mid', label: 'Expected', inv: 0.045, cash: 0.005 },
  { key: 'high', label: 'Optimistic', inv: 0.07, cash: 0.01 },
] as const

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' })
const shortFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' })

function endOfMonth(from: Date, plus: number) {
  return new Date(from.getFullYear(), from.getMonth() + plus + 1, 0)
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), n = s.length
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0
}

/**
 * Where net worth is heading: monthly savings of the last 12 months, investments
 * growing at three assumed returns, and any planned one-off expenses.
 */
export default function Outlook({ accounts }: { accounts: AccountValue[] }) {
  const { currency, summaries, version, editTx } = useStore()
  const [horizon, setHorizon] = useState<Horizon>(3)
  const [hist, setHist] = useState<Hist[]>([])
  const [planned, setPlanned] = useState<Transaction[]>([])
  const [cover, setCover] = useState<Cover[]>([])
  const [bals, setBals] = useState<Bal[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [incs, setIncs] = useState<Inc[]>([])
  // pension funds (no holdings): what goes in every month comes from the salary, not from savings
  const funds = accounts.filter(a => a.kind === 'pension' && !a.holdings)
  const fundIds = funds.map(a => a.id).join(',')
  const [hover, setHover] = useState<number | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const C = currency === 'CHF' ? 'chf' : 'eur'

  useEffect(() => {
    let live = true
    supabase.rpc('wealth_history', { p_months: 13 }).then(({ data }) => { if (live) setHist((data ?? []) as Hist[]) })
    supabase.rpc('wealth_coverage').then(({ data }) => { if (live) setCover((data ?? []) as Cover[]) })
    supabase.from('transactions').select('*').eq('status', 'planned').eq('type', 'expense')
      .is('recurring_id', null).gt('date', new Date().toISOString().slice(0, 10)).order('date')
      .then(({ data }) => { if (live) setPlanned((data ?? []) as Transaction[]) })
    if (fundIds) supabase.from('balances').select('account_id,date,amount,locked').in('account_id', fundIds.split(','))
      .order('date').then(({ data }) => { if (live) setBals((data ?? []) as Bal[]) })
    else setBals([])
    // income rules (salary, a yearly bonus) and the income they brought in the last 13 months
    supabase.from('recurring').select('id,category_id,amount,currency,payee,frequency,start_date,end_date')
      .eq('active', true).eq('type', 'income').then(({ data }) => { if (live) setRules((data ?? []) as Rule[]) })
    const since = new Date(); since.setMonth(since.getMonth() - 13)
    supabase.from('transactions').select('date,category_id,amount_eur,amount_chf').eq('type', 'income')
      .eq('status', 'confirmed').gte('date', since.toISOString().slice(0, 10))
      .then(({ data }) => { if (live) setIncs((data ?? []) as Inc[]) })
    return () => { live = false }
  }, [version, fundIds])

  // complete months only: the last 12
  const saving = useMemo(() => {
    const thisMonth = monthKey(new Date())
    const done = summaries.filter(s => monthKey(s.month) < thisMonth)
    const months = done.slice(-12)
    const nets = months.map(s => Number(s[`net_${C}`] ?? 0))
    const mean = nets.length ? nets.reduce((a, b) => a + b, 0) / nets.length : 0
    return { mean, median: median(nets), n: nets.length, from: months[0]?.month, to: months.at(-1)?.month }
  }, [summaries, C])

  const now = useMemo(() => {
    const v = (a: AccountValue) => Number((C === 'chf' ? a.value_chf : a.value_eur) ?? 0)
    const invested = accounts.filter(a => INVESTED.includes(a.kind)).reduce((s, a) => s + v(a), 0)
    const net = accounts.reduce((s, a) => s + v(a), 0)
    return { invested, cash: net - invested, net }
  }, [accounts, C])

  // extra money the savings average doesn't see
  const extra = useMemo(() => {
    // 1. the pension fund grows by your and your employer's contributions, taken from the
    //    salary before it reaches you: the part you could take out, a month, over the last year
    let fundMo = 0
    for (const a of funds) {
      const bs = bals.filter(b => b.account_id === a.id)
      const last = bs.at(-1)
      if (!last) continue
      const year = Date.parse(last.date) - 365 * DAY
      const first = [...bs].reverse().find(b => Date.parse(b.date) <= year) ?? bs[0]
      const mos = (Date.parse(last.date) - Date.parse(first.date)) / (30.44 * DAY)
      const free = (b: Bal) => Number(b.amount) - Number(b.locked ?? 0)
      // the account's value is in your currency: same ratio for the growth
      const rate = free(last) ? Number((C === 'chf' ? a.value_chf : a.value_eur) ?? 0) / free(last) : 1
      if (mos >= 3) fundMo += Math.max(0, (free(last) - free(first)) / mos) * rate
    }
    // 2. a yearly income (a bonus) bigger than last time: the average saw only last year's
    const rate = (() => {
      const t = incs.find(i => Number(i.amount_chf) && Number(i.amount_eur))
      return t ? Number(t.amount_eur) / Number(t.amount_chf) : 1
    })()
    const conv = (v: number, cur: string) => cur === currency ? v : cur === 'CHF' ? v * rate : v / rate
    const thisMonth = monthKey(new Date())
    const yearAgo = monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 12, 1))
    const yearly = rules.filter(r => r.frequency === 'yearly').map(r => {
      const m = Number(r.start_date.slice(5, 7)) - 1
      // last year's: that month's income in the same category, less the monthly rules (the salary)
      // (the last 12 full months, like the savings average; the bonus's own entry included)
      const inMonth = incs.filter(i => i.category_id === r.category_id && new Date(i.date).getMonth() === m
        && monthKey(new Date(i.date)) < thisMonth && monthKey(new Date(i.date)) >= yearAgo)
        .reduce((s, i) => s + Number(C === 'chf' ? i.amount_chf : i.amount_eur), 0)
      const monthly = rules.filter(o => o.frequency === 'monthly' && o.category_id === r.category_id)
        .reduce((s, o) => s + conv(Number(o.amount), o.currency), 0)
      const before = inMonth ? Math.max(0, inMonth - monthly) : 0
      return { month: m, from: r.start_date, until: r.end_date, name: r.payee || 'Yearly income', more: conv(Number(r.amount), r.currency) - before }
    }).filter(y => Math.abs(y.more) >= 1)
    return { fundMo, yearly }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bals, rules, incs, accounts, C, currency])

  const months = horizon * 12
  const today = new Date()

  const proj = useMemo(() => {
    const out: Record<string, number[]> = {}
    const plannedBy = new Map<number, number>()
    for (const t of planned) {
      const d = new Date(t.date)
      const i = (d.getFullYear() - today.getFullYear()) * 12 + d.getMonth() - today.getMonth()
      plannedBy.set(Math.max(1, i), (plannedBy.get(Math.max(1, i)) ?? 0) + inCur(t, currency))
    }
    for (const s of SCENARIOS) {
      const save = s.key === 'low' ? Math.min(saving.mean, saving.median) : s.key === 'high' ? Math.max(saving.mean, saving.median) : saving.mean
      let inv = now.invested, cash = now.cash
      const vals = [now.net]
      for (let m = 1; m <= months; m++) {
        const d = new Date(today.getFullYear(), today.getMonth() + m, 15)
        const iso = d.toISOString().slice(0, 10)
        const bonus = extra.yearly.filter(y => y.month === d.getMonth() && iso >= y.from && (!y.until || iso <= y.until))
          .reduce((s, y) => s + y.more, 0)
        inv = inv * (1 + s.inv) ** (1 / 12) + extra.fundMo
        cash = cash * (1 + s.cash) ** (1 / 12) + save + bonus - (plannedBy.get(m) ?? 0)
        vals.push(inv + cash)
      }
      out[s.key] = vals
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saving, now, planned, months, currency, extra])

  // past 12 month ends from the growth history
  const past = useMemo(() => {
    const by = new Map<string, number>()
    for (const r of hist) by.set(r.d, (by.get(r.d) ?? 0) + Number((C === 'chf' ? r.value_chf : r.value_eur) ?? 0))
    const todayKey = today.toISOString().slice(0, 10)
    // only months where every account is known (same rule as the growth chart)
    const total = cover.reduce((s, c) => s + Math.abs(Number(c.value_eur ?? 0)), 0)
    const from = cover.filter(c => c.known_from && Math.abs(Number(c.value_eur ?? 0)) >= total * 0.02
      && !(c.opened_on && Date.parse(c.known_from) - Date.parse(c.opened_on) <= 35 * 86_400_000))
      .reduce((m, c) => (c.known_from! > m ? c.known_from! : m), '')
    return [...by.entries()].filter(([d]) => d < todayKey && d >= from).sort().slice(-12)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist, C, cover])

  if (saving.n < 3 || !accounts.length) return <p className="note">The outlook needs a few months of history and your accounts.</p>

  // one x axis: past month ends, today, then future month ends
  const xs = [...past.map(([d]) => ({ d: new Date(d), past: true })), { d: today, past: false },
    ...Array.from({ length: months }, (_, i) => ({ d: endOfMonth(today, i + (today.getDate() > 25 ? 1 : 0)), past: false }))]
  const t0 = past.length
  const all = [...past.map(p => p[1]), ...proj.low, ...proj.high]
  const lo = Math.min(0, ...all), hi = Math.max(...all)
  const step = niceStep(hi - lo)
  const top = Math.ceil(hi / step) * step, bottom = Math.floor(lo / step) * step
  const W = 640, H = 200
  const x = (i: number) => (i / (xs.length - 1)) * W
  const y = (v: number) => 6 + (1 - (v - bottom) / (top - bottom)) * (H - 12)
  const line = (vals: number[], off: number) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const band = line(proj.high, t0) + proj.low.map((v, i) => `L${x(t0 + i).toFixed(1)},${y(v).toFixed(1)}`).reverse().join('') + 'Z'
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step)

  function onMove(e: React.PointerEvent) {
    const r = plotRef.current!.getBoundingClientRect()
    setHover(Math.max(0, Math.min(xs.length - 1, Math.round(((e.clientX - r.left) / r.width) * (xs.length - 1)))))
  }
  const hp = hover != null ? (hover < t0 ? { d: xs[hover].d, past: past[hover][1] } : {
    d: xs[hover].d, low: proj.low[hover - t0], mid: proj.mid[hover - t0], high: proj.high[hover - t0] }) : null
  const end = proj.mid.length - 1

  return (
    <figure className="outlook">
      <div className="growth-head">
        <p className="outlook-big">
          <span className="muted">In {horizon} {horizon === 1 ? 'year' : 'years'}, about <Info>Saving {money(saving.mean, currency, { round: true })} a month (average of {saving.n} months,
        {' '}{saving.from && shortFmt.format(new Date(saving.from))} – {saving.to && shortFmt.format(new Date(saving.to))};
        median {money(saving.median, currency, { round: true })}). Investments ({money(now.invested, currency, { round: true })}:
        equities, crypto, pension) grow 1% / 4.5% / 7% a year; cash 0–1%.
        {extra.fundMo > 0 && <> Plus {money(extra.fundMo, currency, { round: true })} a month into your pension fund (the part you could take out), from your salary and your employer.</>}
        {extra.yearly.map(y => <span key={y.name + y.month}> {y.name}: {money(y.more, currency, { round: true, sign: true })} every {new Date(2000, y.month, 1).toLocaleDateString('en-GB', { month: 'long' })} compared with last time.</span>)}
        {' '}Returns before tax on dividends and wealth (your savings are already after income tax), at today's EUR/CHF rate.</Info></span>
          <b className="display">{money(proj.mid[end], currency, { round: true })}</b>
          <span className="muted">{money(proj.low[end], currency, { round: true })} – {money(proj.high[end], currency, { round: true })}</span>
        </p>
        <div className="seg" role="radiogroup" aria-label="Horizon">
          {([1, 3, 5] as Horizon[]).map(h => (
            <button key={h} type="button" role="radio" aria-checked={horizon === h} onClick={() => setHorizon(h)}>{h}Y</button>
          ))}
        </div>
      </div>

      <div className="growth-plot outlook-plot" ref={plotRef} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map(t => <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} className="growth-grid" />)}
          <path d={band} className="outlook-band" />
          <line x1={x(t0)} x2={x(t0)} y1="0" y2={H} className="outlook-today" vectorEffect="non-scaling-stroke" />
          {past.length > 1 && <path d={line([...past.map(p => p[1]), now.net], 0)} className="growth-net" vectorEffect="non-scaling-stroke" />}
          <path d={line(proj.mid, t0)} className="outlook-mid" vectorEffect="non-scaling-stroke" />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} className="growth-rule" vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="growth-ticks" aria-hidden="true">
          {ticks.map(t => <span key={t} style={{ top: `${(y(t) / H) * 100}%` }}>{money(t, currency, { round: true })}</span>)}
        </div>
        {hp && (
          <div className="tip growth-tip" style={{ left: `${(hover! / (xs.length - 1)) * 100}%` }} data-side={hover! > xs.length / 2 ? 'left' : 'right'}>
            <b>{hover === t0 ? 'Today' : monthFmt.format(hp.d)}</b>
            {'past' in hp ? <span>Net worth {money(hp.past!, currency, { round: true })}</span> : <>
              <span>Expected {money(hp.mid!, currency, { round: true })}</span>
              <span>Range {money(hp.low!, currency, { round: true })} – {money(hp.high!, currency, { round: true })}</span>
            </>}
          </div>
        )}
      </div>
      <div className="growth-x outlook-x" aria-hidden="true">
        {/* the first month only when there's room for it before Today */}
        {past.length > 1 && x(t0) / W > 0.18 && <span style={{ left: 0 }}>{shortFmt.format(xs[0].d)}</span>}
        <span style={{ left: `${(x(t0) / W) * 100}%`, transform: x(t0) / W > 0.08 ? 'translateX(-50%)' : undefined }}>Today</span>
        <span style={{ right: 0 }}>{shortFmt.format(xs[xs.length - 1].d)}</span>
      </div>

      <div className="planned-ahead">
        <div className="block-head">
          <h3 className="day">Planned expenses</h3>
          <button className="btn small" onClick={() => editTx({ status: 'planned', type: 'expense' })}>Add</button>
        </div>
        {planned.length ? (
          <ul className="acc-list">
            {planned.map(t => (
              <li key={t.id}>
                <button className="tx" onClick={() => editTx(t)}>
                  <span className="tx-main"><span className="tx-cat">{t.payee || t.note || 'Planned'}</span>
                    <span className="tx-detail">{monthFmt.format(new Date(t.date))}</span></span>
                  <span className="tx-amt"><span>{money(inCur(t, currency), currency, { round: true })}</span></span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">None yet <Info>Big one-offs (a car, a move…) added here with a future date lower the outlook from that month.</Info></p>}
      </div>
    </figure>
  )
}

function niceStep(span: number) {
  const raw = span / 3
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}
