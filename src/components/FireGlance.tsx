import Info from './Info'
import { useFire } from '../lib/useFire'
import { MID } from '../lib/fire'

/** Home: financial independence in one compact row; opens the detail on Wealth */
export default function FireGlance({ openWealth }: { openWealth: () => void }) {
  const { data } = useFire()
  if (!data || !data.res.number || data.months === 0) return null
  const { progress, scenarios } = data.res
  const y = scenarios[MID].years
  const pctNow = Math.round((progress ?? 0) * 100)
  const when = y == null ? 'not reachable' : y === 0 ? 'reached' : y < 1 ? 'under a year' : `${Math.round(y)} y`
  const go = () => { sessionStorage.setItem('franco.fire', '1'); openWealth() }
  return (
    <section className="block fire-glance">
      <div role="button" tabIndex={0} className="card fire-row"
        onClick={go} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go() } }}>
        <span className="fire-name">Financial independence
          <Info>Projection with constant real returns. Not financial advice.</Info></span>
        <span className="fire-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, pctNow)}%` }} /></span>
        <span className="fire-val"><b>{pctNow}%</b><small className="muted"> · {when}</small></span>
      </div>
    </section>
  )
}
