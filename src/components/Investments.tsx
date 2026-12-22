import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountValue, HoldingValue } from '../lib/types'
import { money, pct } from '../lib/format'
import { Gain, NativeReturn } from './AccountSheet'
import LookThrough from './LookThrough'
import Info from './Info'

interface Point { d: string; kind: string; value_eur: number; value_chf: number; cost_eur: number; cost_chf: number }
interface Buy { date: string; symbol: string; eur: number; chf: number }

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' })
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const sinceFmt = new Intl.DateTimeFormat('en-GB', { month: 'short' })
const DAY = 86_400_000

/** Annual return of a series of dated cash flows (money-weighted, like XIRR). */
export function xirr(flows: { t: number; v: number }[]) {
  if (flows.length < 2) return null
  const t0 = flows[0].t
  const npv = (r: number) => flows.reduce((s, f) => s + f.v / (1 + r) ** ((f.t - t0) / (365 * DAY)), 0)
  let lo = -0.99, hi = 10
  if (npv(lo) * npv(hi) > 0) return null
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2
    if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid
  }
  return (lo + hi) / 2
}

/**
 * Only what is invested: holdings' value against what you paid, the real
 * gain, annual return, income from them, and the cash still waiting.
 */
export default function Investments({ accounts, holdings }: { accounts: AccountValue[]; holdings: HoldingValue[] }) {
  const { currency, version } = useStore()
  const [hist, setHist] = useState<Point[]>([])
  const [buys, setBuys] = useState<Buy[]>([])
  const [income, setIncome] = useState<{ y: number; all: number }>({ y: 0, all: 0 })
  const [hover, setHover] = useState<number | null>(null)
  // what's inside each fund, by currency (refreshed every quarter)
  const [expo, setExpo] = useState<{ symbol: string; currency: string; weight: number; as_of: string }[]>([])
  const plotRef = useRef<HTMLDivElement>(null)
  const C = currency === 'CHF' ? 'chf' : 'eur'

  useEffect(() => {
    let live = true
    supabase.rpc('investments_history_by_kind', { p_months: 120 }).then(({ data }) => { if (live) setHist((data ?? []) as Point[]) })
    supabase.rpc('investment_buys').then(({ data }) => { if (live) setBuys((data ?? []) as Buy[]) })
    supabase.from('exposure').select('symbol,currency,weight,as_of').then(({ data }) => { if (live) setExpo((data ?? []) as typeof expo) })
    supabase.from('monthly_by_category').select('month,total_eur,total_chf')
      .eq('type', 'income').eq('status', 'confirmed').eq('category', 'Investments')
      .then(({ data }) => {
        if (!live) return
        const since = new Date(); since.setMonth(since.getMonth() - 12)
        const key = since.toISOString().slice(0, 7)
        const rows = (data ?? []) as { month: string; total_eur: number; total_chf: number }[]
        const v = (r: typeof rows[number]) => Number(C === 'chf' ? r.total_chf : r.total_eur)
        setIncome({ y: rows.filter(r => r.month.slice(0, 7) >= key).reduce((s, r) => s + v(r), 0), all: rows.reduce((s, r) => s + v(r), 0) })
      })
    return () => { live = false }
  }, [version, C])

  const k = useMemo(() => {
    const val = (h: HoldingValue) => Number((C === 'chf' ? h.value_chf : h.value_eur) ?? 0)
    const value = holdings.reduce((s, h) => s + val(h), 0)
    // cash sitting in broker / exchange accounts
    const inv = accounts.filter(a => a.kind === 'equity' || a.kind === 'crypto')
    const accVal = inv.reduce((s, a) => s + Number((C === 'chf' ? a.value_chf : a.value_eur) ?? 0), 0)
    const heldThere = holdings.filter(h => inv.some(a => a.id === h.account_id)).reduce((s, h) => s + val(h), 0)
    const waiting = accVal - heldThere
    // currency exposure of the holdings
    const byCur = new Map<string, number>()
    for (const h of holdings) if (val(h) > 0) byCur.set(h.price_currency ?? '?', (byCur.get(h.price_currency ?? '?') ?? 0) + val(h))
    // look-through: the currencies inside the funds; a holding without data counts in its pricing currency
    const inside = new Map<string, number>()
    let asOf = ''
    for (const h of holdings) {
      const w = expo.filter(e => e.symbol === h.symbol)
      if (!w.length) { const c = h.price_currency ?? '?'; inside.set(c, (inside.get(c) ?? 0) + val(h)); continue }
      for (const e of w) {
        const c = e.currency === 'EM' ? 'Emerging' : e.currency === 'other' ? 'Other' : e.currency
        inside.set(c, (inside.get(c) ?? 0) + val(h) * Number(e.weight) / 100)
        if (!asOf || e.as_of < asOf) asOf = e.as_of
      }
    }
    // small ones together, Emerging and Other last
    const big = [...inside.entries()].filter(([c, v]) => !['Emerging', 'Other'].includes(c) && v / (value || 1) >= 0.02).sort((a, b) => b[1] - a[1])
    const rest = value - big.reduce((s, [, v]) => s + v, 0) - (inside.get('Emerging') ?? 0)
    const look = [...big, ...(inside.get('Emerging') ? [['Emerging', inside.get('Emerging')!] as [string, number]] : []), ...(rest > 1 ? [['Other', rest] as [string, number]] : [])]
    const cost = holdings.reduce((s, h) => s + Number((C === 'chf' ? h.cost_chf : h.cost_eur) ?? 0), 0)
    const costed = holdings.reduce((s, h) => s + Number((C === 'chf' ? h.costed_value_chf : h.costed_value_eur) ?? 0), 0)
    const first = buys.length ? Date.parse(buys[0].date) : null
    return { value, cost, costed, gain: costed - cost, waiting, byCur: [...byCur.entries()].sort((a, b) => b[1] - a[1]), first, look, asOf }
  }, [holdings, accounts, buys, C, expo])

  if (!holdings.length) return <p className="note">Add crypto or equities to an account to follow them here.</p>

  // How the investments themselves did, whatever you paid in and when (time-weighted):
  // each period's return is the change in value less the money added, on the money that
  // was at work (what was there, plus each purchase for the days it was in). Chained, a big
  // purchase doesn't move the line and every holding counts for its real weight.
  const byDay = new Map<string, { v: number; c: number }>()
  for (const p of hist) {
    const e = byDay.get(p.d) ?? { v: 0, c: 0 }
    e.v += Number(C === 'chf' ? p.value_chf : p.value_eur); e.c += Number(C === 'chf' ? p.cost_chf : p.cost_eur)
    byDay.set(p.d, e)
  }
  const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).filter(([, e]) => e.c > 0).map(([d, e]) => ({ d, ...e }))
  // from when you had a real stake: before a tenth of today's money was in, it was another portfolio
  const lastC = days.at(-1)?.c ?? 0
  const from = Math.max(0, days.findIndex(p => p.c >= lastC * 0.1))
  const pts: { d: string; v: number; c: number; r: number }[] = []
  let idx = 1
  for (let i = from; i < days.length; i++) {
    const p = days[i]
    if (i > from) {
      const q = days[i - 1], t0 = Date.parse(q.d), t1 = Date.parse(p.d), span = Math.max(1, t1 - t0)
      let flow = 0, weighted = 0
      for (const b of buys) {
        const t = Date.parse(b.date)
        if (t <= t0 || t > t1) continue
        const f = Number(C === 'chf' ? b.chf : b.eur)
        flow += f; weighted += f * (t1 - t) / span
      }
      const base = q.v + weighted
      if (base > 0) idx *= 1 + (p.v - q.v - flow) / base
    }
    pts.push({ ...p, r: idx - 1 })
  }
  const total = pts.at(-1)?.r ?? null
  const spanDays = pts.length > 1 ? (Date.parse(pts.at(-1)!.d) - Date.parse(pts[0].d)) / DAY : 0
  const perYear = total != null && spanDays >= 365 ? (1 + total) ** (365 / spanDays) - 1 : null
  const W = 640, H = 170
  const rs = pts.map(p => p.r)
  const hi = Math.max(0, ...rs), lo0 = Math.min(0, ...rs)
  const step = niceStep(Math.max(hi - lo0, 0.02) * 1.5)
  const top = Math.max(step, Math.ceil(hi / step) * step), bottom = Math.min(lo0 < 0 ? -step : 0, Math.floor(lo0 / step) * step)
  const x = (i: number) => (pts.length > 1 ? (i / (pts.length - 1)) * W : W / 2)
  const y = (v: number) => 6 + (1 - (v - bottom) / (top - bottom)) * (H - 12)
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.r).toFixed(1)}`).join('')
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step)
  const pc = (r: number) => `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r * 100).toFixed(Math.abs(r) < 0.1 ? 1 : 0)}%`
  function onMove(e: React.PointerEvent) {
    const r = plotRef.current!.getBoundingClientRect()
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1)))))
  }
  const hp = hover != null ? pts[hover] : null
  const val = (h: HoldingValue) => Number((C === 'chf' ? h.value_chf : h.value_eur) ?? 0)

  return (
    <figure className="investments">
      <dl className="pair three">
        <div><dt>Worth today</dt><dd>{money(k.value, currency, { round: true })}</dd></div>
        <div><dt>If sold today</dt>
          <dd>{k.cost ? <Gain value={k.gain} base={k.cost} currency={currency} /> : '–'}</dd></div>
        <div><dt>{perYear != null ? 'Per year' : pts.length > 1 ? `Since ${sinceFmt.format(new Date(pts[0].d))}` : 'Return'} <Info>How your investments themselves did, whatever you paid in and when: a big purchase doesn’t change it, and each holding counts for its real weight.
          {perYear != null ? ' As a yearly rate.' : ' It becomes a yearly rate after a full year: before that, a few months stretched to a year would mislead.'}
          {' '}“If sold today” is the gain on what you paid{k.cost > 0 && <> ({money(k.cost, currency, { round: true })}{k.first ? ` since ${dayFmt.format(new Date(k.first))}` : ''})</>}.</Info></dt>
          <dd>{total != null && pts.length > 1 ? pc(perYear ?? total) : '–'}</dd></div>
      </dl>

      {pts.length > 1 && <>
        <div className="legend inv-legend">
          <span><i className="key line" style={{ background: 'var(--in)' }} />How your investments did, purchases aside</span>
        </div>
        <div className="growth-plot inv-plot" ref={plotRef} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {ticks.map(t => <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} className={Math.abs(t) < 1e-9 ? 'inv-cost' : 'growth-grid'} vectorEffect="non-scaling-stroke" />)}
            <path d={line} className="inv-value" vectorEffect="non-scaling-stroke" />
            {hover != null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} className="growth-rule" vectorEffect="non-scaling-stroke" />}
          </svg>
          <div className="growth-ticks" aria-hidden="true">
            {ticks.map(t => <span key={t} style={{ top: `${(y(t) / H) * 100}%` }}>{pc(t)}</span>)}
          </div>
          {hp && (
            <div className="tip growth-tip" style={{ left: `${(hover! / (pts.length - 1)) * 100}%` }} data-side={hover! > pts.length / 2 ? 'left' : 'right'}>
              <b>{hover === pts.length - 1 ? 'Today' : dayFmt.format(new Date(hp.d))}</b>
              <span>Return {pc(hp.r)}</span>
              <span>Worth {money(hp.v, currency, { round: true })}</span>
              <span>Paid in {money(hp.c, currency, { round: true })}</span>
            </div>
          )}
        </div>
        <div className="growth-x" aria-hidden="true">
          <span>{monthFmt.format(new Date(pts[0].d))}</span><span>Today</span>
        </div>
      </>}

      <ul className="inv-list">
        {[...holdings].sort((a, b) => val(b) - val(a)).map(h => {
          const c = Number((C === 'chf' ? h.cost_chf : h.cost_eur) ?? 0)
          const cv = Number((C === 'chf' ? h.costed_value_chf : h.costed_value_eur) ?? 0)
          return (
            <li key={h.id}>
              <span className="inv-name"><b>{h.symbol}</b><small className="muted">{pct(k.value ? val(h) / k.value : null)} of investments</small></span>
              <span className="inv-val">{money(val(h), currency, { round: true })}
                {c > 0 && <small><Gain value={cv - c} base={c} currency={currency} /> <NativeReturn h={h} shown={currency} /></small>}</span>
            </li>
          )
        })}
      </ul>

      <details className="inv-details">
      <summary>Look through</summary>
      <dl className="inv-facts">
        {k.look.length > 0 && <div><dt>Currency exposure</dt>
          <dd>{k.look.map(([cur, v]) => `${cur} ${pct(k.value ? v / k.value : null)}`).join(' · ')}
            <small className="muted expo-note">Inside the funds (VT is priced in USD but holds the whole world), approx.{k.asOf ? `, data of ${new Date(k.asOf).toLocaleDateString('de-CH')}` : ''}</small></dd></div>}
        {k.byCur.length > 0 && <div><dt>Priced in</dt>
          <dd>{k.byCur.map(([cur, v]) => `${cur} ${pct(k.value ? v / k.value : null)}`).join(' · ')}</dd></div>}
        <div><dt>Dividends & interest</dt>
          <dd>{money(income.y, currency, { round: true })} last 12 months{income.all > income.y ? ` · ${money(income.all, currency, { round: true })} in all` : ''}</dd></div>
        {k.waiting > 1 && <div><dt>Cash not invested yet</dt>
          <dd>{money(k.waiting, currency, { round: true })} in your broker and exchange accounts
            {' '}({pct(k.waiting / (k.waiting + k.value))} of them)</dd></div>}
      </dl>

      <LookThrough holdings={holdings} />
      </details>
    </figure>
  )
}

function niceStep(max: number) {
  const raw = max / 3
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}
