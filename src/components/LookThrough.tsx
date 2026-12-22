import { useEffect, useMemo, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { HoldingValue } from '../lib/types'
import { money, pct } from '../lib/format'

type Dim = 'asset' | 'region' | 'sector' | 'top'
interface Row { symbol: string; dim: Dim; label: string; weight: number; as_of: string }
const TABS: { dim: Dim; label: string }[] = [
  { dim: 'region', label: 'Regions' }, { dim: 'sector', label: 'Sectors' },
  { dim: 'top', label: 'Companies' }, { dim: 'asset', label: 'Assets' },
]

/**
 * What you own through your funds: regions, sectors, the largest companies,
 * asset classes — each fund's contents weighted by what you hold of it.
 * Fund data from the fund fact sheets, refreshed every quarter.
 */
export default function LookThrough({ holdings }: { holdings: HoldingValue[] }) {
  const { currency, version } = useStore()
  const C = currency === 'CHF' ? 'chf' : 'eur'
  const [rows, setRows] = useState<Row[]>([])
  const [dim, setDim] = useState<Dim>('region')

  useEffect(() => {
    let live = true
    supabase.from('lookthrough').select('symbol,dim,label,weight,as_of').then(({ data }) => { if (live) setRows((data ?? []) as Row[]) })
    return () => { live = false }
  }, [version])

  const k = useMemo(() => {
    const val = (h: HoldingValue) => Number((C === 'chf' ? h.value_chf : h.value_eur) ?? 0)
    const total = holdings.reduce((s, h) => s + val(h), 0)
    const by = new Map<string, number>()
    let covered = 0, asOf = ''
    const missing: string[] = []
    for (const h of holdings) {
      const w = rows.filter(r => r.symbol === h.symbol && r.dim === dim)
      // a single company held directly is itself
      if (!w.length && dim === 'top' && val(h) > 0) { by.set(h.symbol, (by.get(h.symbol) ?? 0) + val(h)); covered += val(h); continue }
      if (!w.length) { if (val(h) > 0) missing.push(h.symbol); continue }
      covered += val(h)
      for (const r of w) {
        by.set(r.label, (by.get(r.label) ?? 0) + val(h) * Number(r.weight) / 100)
        if (!asOf || r.as_of < asOf) asOf = r.as_of
      }
    }
    // sectors: only stocks are split by sector, so shares are of the part that is
    const base = dim === 'sector' ? covered : total
    const list = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, dim === 'top' ? 10 : 12)
    return { total, base, list, missing, asOf, max: Math.max(1, ...list.map(([, v]) => v)) }
  }, [holdings, rows, dim, C])

  if (!rows.length || !k.total) return null

  return (
    <section className="lookthrough">
      <div className="block-head">
        <h3 className="small-title">What’s inside <Info>{dim === 'top' ? 'Largest companies across all your funds, as a share of your investments. '
          : dim === 'sector' ? 'Share of the stocks split by sector. ' : ''}
        {k.missing.length > 0 && `${k.missing.join(', ')} not broken down here. `}
        From the funds’ fact sheets{k.asOf ? ` (${new Date(k.asOf).toLocaleDateString('de-CH')})` : ''}, updated every quarter; small parts estimated.</Info></h3>
      </div>
      <div className="seg wide" role="radiogroup" aria-label="Look-through">
        {TABS.map(t => <button key={t.dim} type="button" role="radio" aria-checked={dim === t.dim} onClick={() => setDim(t.dim)}>{t.label}</button>)}
      </div>
      <ul className="lt-list">
        {k.list.map(([label, v]) => (
          <li key={label}>
            <span className="lt-name">{label}</span>
            <span className="lt-val">{pct(k.base ? v / k.base : null)}<small className="muted"> {money(v, currency, { round: true })}</small></span>
            <span className="lt-bar" aria-hidden="true"><i style={{ width: `${(v / k.max) * 100}%` }} /></span>
          </li>
        ))}
      </ul>
    </section>
  )
}
