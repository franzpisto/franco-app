import { useEffect, useMemo, useRef } from 'react'
import type { MonthKey, MonthSummary } from '../lib/types'
import { useStore } from '../lib/store'
import { money, monthName, monthShort, monthsBetween, monthKey } from '../lib/format'

/**
 * Every month since the first record as a thin bar: what was saved (up, blue)
 * or overspent (down, orange). Doubles as month navigation.
 */
export default function MonthStrip({ month, setMonth }: { month: MonthKey; setMonth: (m: MonthKey) => void }) {
  const { summaries, ahead, currency } = useStore()
  const ref = useRef<HTMLDivElement>(null)

  const { months, byKey, max } = useMemo(() => {
    const byKey = new Map<MonthKey, MonthSummary>()
    summaries.forEach(s => byKey.set(monthKey(s.month), s))
    const now = monthKey(new Date())
    const first = summaries.length ? monthKey(summaries[0].month) : now
    // every month up to now; past it only the months something already paid counts for
    const last = [now, ...(month <= now ? [month] : []), ...summaries.map(s => monthKey(s.month))].sort().at(-1)!
    const later = [...new Set([...ahead, ...(month > last ? [month] : [])])].filter(k => k > last).sort()
    const months = [...monthsBetween(first < month ? first : month, last), ...later]
    // scale to the 90th percentile so one exceptional month (e.g. a relocation
    // package) doesn't flatten all the others; taller months are capped
    const abs = summaries.map(s => Math.abs(net(s, currency))).sort((a, b) => a - b)
    const max = Math.max(1, abs[Math.floor(abs.length * 0.9)] ?? 1)
    return { months, byKey, max }
  }, [summaries, ahead, currency, month])

  // keep the selected month in view
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="date"]')
    el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' as ScrollBehavior })
  }, [month, months.length])

  return (
    <div className="strip" ref={ref} role="listbox" aria-label="Months">
      {months.map(k => {
        const s = byKey.get(k)
        const v = s ? net(s, currency) : 0
        const h = Math.min(100, Math.max(s ? 3 : 0, (Math.abs(v) / max) * 100))
        const jan = k.endsWith('-01')
        return (
          <button
            key={k}
            role="option"
            aria-selected={k === month}
            aria-current={k === month ? 'date' : undefined}
            className={`strip-m${jan ? ' jan' : ''}`}
            onClick={() => setMonth(k)}
            title={`${monthName(k)} ${k.slice(0, 4)}: ${s ? `${v >= 0 ? 'saved' : 'overspent'} ${money(Math.abs(v), currency, { round: true })}` : 'no data'}`}
          >
            <span className="strip-plot">
              {/* baseline sits at 70%: saving months have room to rise, overspent ones dip below */}
              <span className={`strip-bar ${v < 0 ? 'neg' : 'pos'}`}
                style={v < 0 ? { top: '70%', height: `${Math.min(30, h * 0.7)}%` }
                             : { bottom: '30%', height: `${h * 0.7}%` }} />
            </span>
            <span className="strip-label">{jan ? k.slice(0, 4) : monthShort(k).slice(0, 1)}</span>
          </button>
        )
      })}
    </div>
  )
}

const net = (s: MonthSummary, c: string) =>
  Number((c === 'CHF' ? s.net_chf : s.net_eur) ?? 0)
