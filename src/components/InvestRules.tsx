import { useEffect, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { Rules } from './InvestGlance'

/** Settings: the rules Home → Next steps works with. Saved as you change them. */
export default function InvestRules() {
  const { session, refresh } = useStore()
  const [r, setR] = useState<Rules | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('user_settings').select('reserve_months,etf_only,crypto_hold').maybeSingle()
      .then(({ data }) => setR({ reserve_months: 12, etf_only: true, crypto_hold: true, ...(data as Partial<Rules> | null ?? {}) }))
  }, [])

  async function save(next: Rules) {
    setR(next); setMsg(null)
    const { error } = await supabase.from('user_settings').upsert({ user_id: session.user.id, ...next })
    if (error) setMsg(error.message)
    else refresh()
  }

  if (!r) return null
  return (
    <>
      <div className="setting">
        <div>
          <h2>Investing rules <Info>What Home → Next steps checks your money against.</Info></h2>
        </div>
      </div>
      <div className="form-list rules-list">
        <label className="form-row">
          <span>Cash reserve</span>
          <select value={r.reserve_months} onChange={e => save({ ...r, reserve_months: Number(e.target.value) })}>
            {[3, 6, 9, 12, 18, 24, 36].map(m => <option key={m} value={m}>{m < 12 ? `${m} months` : m === 12 ? '1 year' : `${m / 12} years`} of spending</option>)}
          </select>
        </label>
        <label className="form-row switch-row">
          <span>Invest only in ETFs</span>
          <input type="checkbox" role="switch" checked={r.etf_only} onChange={e => save({ ...r, etf_only: e.target.checked })} />
        </label>
        <label className="form-row switch-row">
          <span>Keep crypto, buy no more</span>
          <input type="checkbox" role="switch" checked={r.crypto_hold} onChange={e => save({ ...r, crypto_hold: e.target.checked })} />
        </label>
      </div>
      {msg && <p className="note" role="status">{msg}</p>}
    </>
  )
}
