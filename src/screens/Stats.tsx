import { useState } from 'react'
import type { ListFilter } from '../App'
import Overview from './Overview'
import Yearly from './Yearly'
import Taxes from './Taxes'
import { useStore } from '../lib/store'
import { isDemo } from '../lib/demo'

type Part = 'month' | 'year' | 'tax'
const KEY = 'franco.statsPart'

/** Stats: the month report (one month in detail) or the yearly stats. */
export default function Stats({ view, setView, part, setPart }: {
  view: ListFilter
  setView: (f: ListFilter) => void
  part: Part
  setPart: (p: Part) => void
}) {
  const { session } = useStore()
  const showTax = !isDemo(session)
  if (part === 'tax' && !showTax) part = 'month'
  const switcher = (
    <div className="seg wide stats-seg" role="radiogroup" aria-label="Report">
      <button type="button" role="radio" aria-checked={part === 'month'} onClick={() => setPart('month')}>Monthly reports</button>
      <button type="button" role="radio" aria-checked={part === 'year'} onClick={() => setPart('year')}>Yearly stats</button>
      {showTax && <button type="button" role="radio" aria-checked={part === 'tax'} onClick={() => setPart('tax')}>Taxes</button>}
    </div>
  )
  if (part === 'tax') return <Taxes switcher={switcher} />
  return part === 'month'
    ? <Overview view={view} setView={setView} switcher={switcher} />
    : <Yearly switcher={switcher} openTrip={id => { setView({ month: view.month, tripId: id }); setPart('month') }}
        openMonth={k => { setView({ month: k as typeof view.month }); setPart('month'); window.scrollTo({ top: 0 }) }} />
}

export function useStatsPart() {
  const [part, setPartState] = useState<Part>(() => {
    try { return (localStorage.getItem(KEY) as Part) || 'month' } catch { return 'month' }
  })
  const setPart = (p: Part) => {
    setPartState(p)
    try { localStorage.setItem(KEY, p) } catch { /* private mode */ }
    window.scrollTo({ top: 0 })
  }
  return [part, setPart] as const
}
