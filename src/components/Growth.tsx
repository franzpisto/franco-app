import { useEffect, useId, useMemo, useRef, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountKind } from '../lib/types'
import { money } from '../lib/format'
import { KINDS } from '../lib/wealth'

interface Cover { account_id: string; name: string; kind?: string; opened_on: string | null; known_from: string | null; reason: string | null; value_eur: number | null }
const DAY = 86_400_000
interface Point { d: string; kind: AccountKind; value_eur: number | null; value_chf: number | null }
type Range = '1Y' | '3Y' | 'All'
const MONTHS: Record<Range, number> = { '1Y': 12, '3Y': 36, All: 1200 }

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' })
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Smooth path through points that never overshoots (monotone cubic, like
 * Apple's charts): a balance that stays flat is drawn flat.
 * `reverse` walks it backwards, to close the bottom of a band.
 */
export function curve(xs: number[], ys: number[], reverse = false) {
  const n = xs.length
  if (n < 2) return `M${xs[0] ?? 0},${ys[0] ?? 0}`
  const d = xs.slice(1).map((x1, i) => (ys[i + 1] - ys[i]) / (x1 - xs[i]))
  const m = xs.map((_, i) => i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i] }
  }
  const f = (v: number) => v.toFixed(1)
  const seg = (i: number) => {
    const h = (xs[i + 1] - xs[i]) / 3
    return [[xs[i] + h, ys[i] + m[i] * h], [xs[i + 1] - h, ys[i + 1] - m[i + 1] * h]] as const
  }
  if (!reverse) {
    let p = `M${f(xs[0])},${f(ys[0])}`
    for (let i = 0; i < n - 1; i++) { const [c1, c2] = seg(i); p += `C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(xs[i + 1])},${f(ys[i + 1])}` }
    return p
  }
  let p = `M${f(xs[n - 1])},${f(ys[n - 1])}`
  for (let i = n - 2; i >= 0; i--) { const [c1, c2] = seg(i); p += `C${f(c2[0])},${f(c2[1])} ${f(c1[0])},${f(c1[1])} ${f(xs[i])},${f(ys[i])}` }
  return p
}

const list = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

function niceStep(max: number) {
  const raw = max / 3
  const p = 10 ** Math.floor(Math.log10(raw || 1))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}

/**
 * Net worth over time: what you own stacked by kind (bank, equities, crypto…),
 * net worth (after debts) as a line on top. Month ends, plus today.
 */
export default function Growth({ onFirst }: { onFirst?: (first: { d: string; net: number } | null) => void }) {
  const { currency, version } = useStore()
  const [rows, setRows] = useState<Point[] | null>(null)
  const [cover, setCover] = useState<Cover[]>([])
  const [range, setRange] = useState<Range>('1Y')
  const [hover, setHover] = useState<number | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const uid = useId().replace(/:/g, '')

  useEffect(() => {
    let live = true
    supabase.rpc('wealth_history', { p_months: 1200 }).then(({ data }) => {
      if (live) setRows((data ?? []) as Point[])
    })
    supabase.rpc('wealth_coverage').then(async ({ data }) => {
      const list = (data ?? []) as Cover[]
      // an account that opened earlier, with a single balance and nothing moving
      // in or out (a rental deposit, a term deposit) held that amount all along
      const ids = list.filter(c => c.opened_on && c.known_from && c.opened_on < c.known_from).map(c => c.account_id)
      if (ids.length) {
        const [b, f] = await Promise.all([
          supabase.from('balances').select('account_id').in('account_id', ids),
          supabase.from('account_flows').select('account_id').in('account_id', ids),
        ])
        if (!b.error && !f.error) {
          const n = (rows: { account_id: string }[] | null, id: string) => (rows ?? []).filter(r => r.account_id === id).length
          for (const c of list) if (ids.includes(c.account_id) && n(b.data, c.account_id) === 1 && n(f.data, c.account_id) === 0) c.known_from = c.opened_on
        }
      }
      if (live) setCover(list)
    })
    return () => { live = false }
  }, [version])

  const C = currency === 'CHF' ? 'value_chf' : 'value_eur'

  const all = useMemo(() => {
    const byDay = new Map<string, Partial<Record<AccountKind, number>>>()
    for (const r of rows ?? []) {
      const e = byDay.get(r.d) ?? {}
      e[r.kind] = (e[r.kind] ?? 0) + Number(r[C] ?? 0)
      byDay.set(r.d, e)
    }
    return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, k]) => ({
      d, k, net: Object.values(k).reduce((s, x) => s + (x ?? 0), 0),
    }))
  }, [rows, C])

  // the earliest point in the chosen range, for "+€ … since …" in the card above
  const pts = useMemo(() => {
    if (!all.length) return all
    const cut = new Date(); cut.setMonth(cut.getMonth() - MONTHS[range])
    const from = cut.toISOString().slice(0, 10)
    const inRange = all.filter(p => p.d >= from)
    return inRange.length >= 2 ? inRange : all
  }, [all, range])

  // the day from which every account is known; before it the chart is incomplete.
  // An account opened (opened_on) within a month of its first data counts as complete.
  // Small accounts (under 2% of everything) don't hold the chart back.
  const gaps = useMemo(() => {
    const total = cover.reduce((s, c) => s + Math.abs(Number(c.value_eur ?? 0)), 0)
    return cover.filter(c => c.known_from
      && Math.abs(Number(c.value_eur ?? 0)) >= total * 0.02
      && !(c.opened_on && Date.parse(c.known_from) - Date.parse(c.opened_on) <= 35 * DAY))
  }, [cover])
  // before your first bank account the money in the bank is estimated backwards
  // from your monthly savings (franco's history): drawn dashed too
  const estUntil = useMemo(() => {
    const total = cover.reduce((s, c) => s + Math.abs(Number(c.value_eur ?? 0)), 0)
    const starts = cover.filter(c => (c.kind === 'bank' || c.kind === 'cash') && Math.abs(Number(c.value_eur ?? 0)) >= total * 0.02)
      .map(c => [c.opened_on, c.known_from].filter(Boolean).sort()[0]!).filter(Boolean).sort()
    return starts[0] && all.length && all[0].d < starts[0] ? starts[0] : null
  }, [cover, all])
  const gapsFrom = gaps.reduce<string | null>((m, c) => (!m || c.known_from! > m ? c.known_from : m), null)
  const completeFrom = [gapsFrom, estUntil].filter(Boolean).sort().at(-1) ?? null
  const limiting = gaps.filter(c => c.known_from === gapsFrom)
  // with an opening date the account is drawn from then, at its first balance
  const estimated = limiting.filter(c => c.opened_on && c.opened_on < c.known_from!)
  const missing = limiting.filter(c => !estimated.includes(c))

  useEffect(() => {
    const ok = pts.filter(p => !completeFrom || p.d >= completeFrom)
    onFirst?.(ok.length > 1 ? { d: ok[0].d, net: ok[0].net } : null)
  }, [pts, onFirst, completeFrom])

  if (!rows) return <p className="empty">Loading…</p>
  if (all.length < 2) {
    return <p className="note">The chart fills in as franco learns your history: add older balances (e.g. each 31 Dec)
      or the date of each purchase, and it draws from there.</p>
  }

  const kinds = KINDS.filter(k => k.kind !== 'debt' && pts.some(p => (p.k[k.kind] ?? 0) > 0))
  const W = 640, H = 220, padT = 8, padB = 4
  const tops = pts.map(p => kinds.reduce((s, k) => s + Math.max(0, p.k[k.kind] ?? 0), 0))
  const max = Math.max(1, ...tops, ...pts.map(p => p.net))
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  const x = (i: number) => (i / (pts.length - 1)) * W
  const y = (v: number) => padT + (1 - Math.max(0, v) / top) * (H - padT - padB)

  // stacked bands, bottom (bank) first, drawn as smooth (monotone) curves
  let base = pts.map(() => 0)
  const xs = pts.map((_, i) => x(i))
  const bands = kinds.map(k => {
    const lo = base
    const hi = pts.map((p, i) => lo[i] + Math.max(0, p.k[k.kind] ?? 0))
    base = hi
    const up = curve(xs, hi.map(y))
    const down = curve(xs, lo.map(y), true)
    return { ...k, d: `${up}L${xs.at(-1)!.toFixed(1)},${y(lo.at(-1)!).toFixed(1)}${down.replace(/^M[^C]*/, '')}Z`, edge: up }
  })
  const netLine = curve(xs, pts.map(p => y(p.net)))
  const last = pts.length - 1

  function onMove(e: React.PointerEvent) {
    const r = plotRef.current!.getBoundingClientRect()
    const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1))
    setHover(Math.max(0, Math.min(pts.length - 1, i)))
  }

  const h = hover != null ? pts[hover] : null
  // grey out the incomplete part (from the left edge to the first complete point)
  const ci = completeFrom ? pts.findIndex(p => p.d >= completeFrom) : 0
  const greyTo = ci < 0 ? W : x(ci)
  const labelIdx = [0, Math.floor((pts.length - 1) / 2), pts.length - 1]

  return (
    <figure className="growth" aria-label={`Net worth from ${dayFmt.format(new Date(pts[0].d))} to today`}>
      <div className="growth-head">
        <div className="legend">
          {kinds.map(k => <span key={k.kind}><i className="key" style={{ background: k.color }} />{k.label}</span>)}
          <span><i className="key line" />Net worth</span>
          {(limiting.length > 0 || estUntil) && greyTo > 0 && <span><i className="key line dashed" />Estimate <Info>Dashed: an estimate.
          {estUntil && <> Before {monthFmt.format(new Date(estUntil))} the money in the bank is worked out backwards from what you saved each month (income − spending in your history), so it’s approximate.</>}
          {limiting.length > 0 && <> Before {dayFmt.format(new Date(gapsFrom!))}{' '}</>}
          {limiting.length > 0 && [
            estimated.length > 0 && `${list(estimated.map(c => c.name))} ${estimated.length > 1 ? 'are' : 'is'} counted at ${estimated.length > 1 ? 'their' : 'its'} first known balance from the day it opened`,
            missing.length > 0 && `franco doesn’t know ${list(missing.map(c => c.name + (c.reason ? ` (${c.reason})` : '')))}, so the total there is too low`,
          ].filter(Boolean).join('; ') + '.'}
          {limiting.length > 0 && <>{' '}{missing.some(c => c.reason) ? 'Add the purchase dates and it fills in.' : 'An older statement makes it exact.'}</>}</Info></span>}
        </div>
        <div className="seg" role="radiogroup" aria-label="Period">
          {(['1Y', '3Y', 'All'] as Range[]).map(r => (
            <button key={r} type="button" role="radio" aria-checked={range === r} onClick={() => setRange(r)}>{r}</button>
          ))}
        </div>
      </div>

      <div className="growth-plot" ref={plotRef} onPointerMove={onMove} onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map(t => <line key={t} x1="0" x2={W} y1={y(t)} y2={y(t)} className="growth-grid" />)}
          <defs>
            <clipPath id={`${uid}-est`}><rect x="0" y="0" width={greyTo} height={H} /></clipPath>
            <clipPath id={`${uid}-ok`}><rect x={greyTo} y="0" width={W - greyTo} height={H} /></clipPath>
          </defs>
          {/* estimated / incomplete stretch: faded bands, dashed net worth */}
          {greyTo > 0 && <g clipPath={`url(#${uid}-est)`}>
            {bands.map(b => <path key={b.kind} d={b.d} style={{ fill: b.color }} className="growth-band est" />)}
            <path d={netLine} className="growth-net est" vectorEffect="non-scaling-stroke" />
          </g>}
          <g clipPath={greyTo > 0 ? `url(#${uid}-ok)` : undefined}>
            {bands.map(b => <path key={b.kind} d={b.d} style={{ fill: b.color }} className="growth-band" />)}
            {bands.map(b => <path key={b.kind + 'e'} d={b.edge} className="growth-edge" style={{ stroke: b.color }} vectorEffect="non-scaling-stroke" />)}
            <path d={netLine} className="growth-net" vectorEffect="non-scaling-stroke" />
          </g>
          <circle cx={x(last)} cy={y(pts[last].net)} r="3.5" className="growth-dot" vectorEffect="non-scaling-stroke" />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} className="growth-rule" vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="growth-ticks" aria-hidden="true">
          {ticks.map(t => (
            <span key={t} style={{ top: `${(y(t) / H) * 100}%` }}>{money(t, currency, { round: true })}</span>
          ))}
        </div>
        {h && (
          <div className="tip growth-tip" style={{ left: `${(hover! / (pts.length - 1)) * 100}%` }}
            data-side={hover! > pts.length / 2 ? 'left' : 'right'}>
            <b>{dayFmt.format(new Date(h.d))}</b>
            {completeFrom && h.d < completeFrom && <span className="tip-warn">Estimate: not every account is known yet</span>}
            <span>Net worth {money(h.net, currency, { round: true })}</span>
            {[...kinds, KINDS.find(k => k.kind === 'debt')!].filter(k => h.k[k.kind]).map(k => (
              <span key={k.kind}><i className="key" style={{ background: k.color }} />{k.label} {money(h.k[k.kind]!, currency, { round: true })}</span>
            ))}
          </div>
        )}
      </div>
      <div className="growth-x" aria-hidden="true">
        {labelIdx.map((i, n) => <span key={n}>{i === pts.length - 1 ? 'Today' : monthFmt.format(new Date(pts[i].d))}</span>)}
      </div>
    </figure>
  )
}
