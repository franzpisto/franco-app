import type { ReactNode } from 'react'
import { money } from '../lib/format'
import Info from './Info'

/** Car spending split into rental, fuel, tolls, parking… with a bar of the split. */
export default function CarCard({ total, parts, currency, extra, lines }: {
  total: number
  parts: [string, number][]
  currency: string
  extra?: ReactNode        // after the total (usually…, /mo…)
  lines?: ReactNode        // more lines under the split
}) {
  return (
    <div className="card fixed-card car-card">
      <span><i className="dot out" />Car <b>{money(total, currency, { round: true })}</b>{extra}
        <Info>Expenses in the Car category, split by what the payee or note says: rental (Hertz, Sixt, “noleggio”…),
          fuel (Eni, Avia, “benzina”…), tolls and vignette, parking, insurance; the rest as other.</Info></span>
      <span className="muted">{parts.length ? parts.map(([p, v]) => `${p} ${money(v, currency, { round: true })}`).join(' · ') : 'nothing yet'}</span>
      {lines}
      {total > 0 && (
        <span className="car-bar" aria-hidden="true">
          {parts.map(([p, v]) => <i key={p} className={`cp-${p.toLowerCase()}`} style={{ width: `${(v / total) * 100}%` }} />)}
        </span>
      )}
    </div>
  )
}
