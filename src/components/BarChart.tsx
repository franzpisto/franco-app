import { useEffect, useRef, useState } from 'react'
import { money } from '../lib/format'

export interface Series { name: string; cls: 'in' | 'out'; values: number[] }

/**
 * Vertical bars, one group per label, 1–2 series. Zero baseline, recessive grid,
 * tap/hover a group to see its values. Text always in ink, never series color.
 */
export default function BarChart({ labels, series, currency, height = 180, selected, onSelect, ariaLabel }: {
  labels: string[]
  series: Series[]
  currency: string
  height?: number
  selected?: number
  onSelect?: (i: number) => void
  ariaLabel: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...series.flatMap(s => s.values))
  const ticks = niceTicks(max)
  const top = ticks.at(-1)!
  const W = 100 / labels.length
  const active = hover ?? selected ?? null
  // the values bubble only while you touch or point at a bar; the selected
  // bar just stays highlighted. A tap elsewhere closes it.
  const fig = useRef<HTMLElement>(null)
  useEffect(() => {
    if (hover == null) return
    const close = (e: PointerEvent) => { if (!fig.current?.contains(e.target as Node)) setHover(null) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [hover])

  return (
    <figure ref={fig} className="chart" aria-label={ariaLabel}>
      {series.length > 1 && (
        <figcaption className="legend">
          {series.map(s => <span key={s.name}><i className={`key ${s.cls}`} />{s.name}</span>)}
        </figcaption>
      )}
      <div className="chart-plot" style={{ height }}>
        {ticks.map(t => (
          <div key={t} className="grid" style={{ bottom: `${(t / top) * 100}%` }}>
            <span>{money(t, currency, { round: true }).replace(/ /, ' ')}</span>
          </div>
        ))}
        <div className="cols">
          {labels.map((l, i) => (
            <button
              key={i}
              className={`col${active === i ? ' on' : ''}`}
              style={{ width: `${W}%` }}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={() => { setHover(i); onSelect?.(i) }}
              aria-label={`${l}: ${series.map(s => `${s.name} ${money(s.values[i], currency)}`).join(', ')}`}
            >
              {series.map(s => (
                <span key={s.name} className={`b ${s.cls}`} style={{ height: `${(Math.max(0, s.values[i]) / top) * 100}%` }} />
              ))}
            </button>
          ))}
        </div>
        {hover != null && (
          <div className="tip" style={{ left: `${Math.min(80, Math.max(20, (hover + 0.5) * W))}%` }} role="status">
            <strong>{labels[hover]}</strong>
            {series.map(s => (
              <span key={s.name}><i className={`key ${s.cls}`} />{s.name} {money(s.values[hover], currency, { round: true })}</span>
            ))}
          </div>
        )}
      </div>
      <div className="xlabels">
        {labels.map((l, i) => (
          <span key={i} style={{ width: `${W}%` }} className={active === i ? 'on' : ''}>{l}</span>
        ))}
      </div>
    </figure>
  )
}

function niceTicks(max: number): number[] {
  const raw = max / 3
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? 10 * p
  const out = []
  for (let v = step; v < max + step; v += step) out.push(v)
  return out
}
