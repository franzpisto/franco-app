import type { FireSettings } from '../lib/useFire'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import Info from './Info'
import { useFire } from '../lib/useFire'
import { PENSION_AGES } from '../lib/fire'
import { money, pct } from '../lib/format'

const yrs = (y: number | null) => y == null ? 'not reachable' : y === 0 ? 'reached' : y < 1 ? 'under a year' : `${y.toFixed(1)} years`

/** Wealth: financial independence (retiring in Italy), the three scenarios, the inputs, the pension apart */
export default function FireDetail() {
  const { data, settings, save, currency } = useFire()
  const [sheet, setSheet] = useState(false)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (data && sessionStorage.getItem('franco.fire')) {
      sessionStorage.removeItem('franco.fire')
      ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }, [data])
  if (!data || data.months === 0) return null
  const m = (v: number) => money(v, currency, { round: true })
  const { res, inputs } = data
  return (
    <section className="block" ref={ref}>
      <div className="block-head">
        <h2 className="block-title">Financial independence <Info>Projection with constant real returns. Not financial advice.
          <br /><br />Spending is a usual month (average of the last {data.months} full months) × 12, times your factor for life in Italy.
          The FIRE number is that spending divided by the withdrawal rate{res.ivafeIncluded ? ', raised so that the yearly Italian tax on investments is covered too: 0.2 % of their value, as IVAFE if held abroad (e.g. IBKR) or as stamp duty (imposta di bollo) at an Italian broker, the same rate either way' : ''}.
          {!res.taxIncluded && <> Italian tax on gains and income is not included: its rate could not be confirmed in an official source.</>}
          <br /><br />Wealth counts investments, your cash and pillar 3a. The cash reserve ({m(data.reserve)}) counts at zero return: it stays a buffer, so it does not grow. Pillar 3a counts because it can be paid out when you leave Switzerland for good, also to Italy. It is counted after the Swiss source tax on a payout from abroad, set by the canton of the foundation (finpension 3a: Schwyz, 2.5 % plus one fifth of the federal tariff). That tax is refunded only if Italy taxes the payout, and the Italian tax on it is not included. The pension fund is not counted.</Info></h2>
        <button className="link" onClick={() => setSheet(true)}>Settings</button>
      </div>
      <div className="card">
        {res.number == null ? (
          <p className="note">Needs some months of spending and income to work out.</p>
        ) : (<>
          <p className="fire-head"><b>{pct(res.progress ?? 0)}</b> of {m(res.number)}</p>
          <span className="fire-bar big" aria-hidden="true"><i style={{ width: `${Math.min(100, (res.progress ?? 0) * 100)}%` }} /></span>
          <ul className="wi-list">
            {res.scenarios.map(s => (
              <li key={s.real}><div className="wi-row static">
                <span className="wi-name">{s.real * 100}% real return a year</span>
                <span className="wi-val">{yrs(s.years)}</span>
              </div></li>
            ))}
          </ul>
        </>)}
      </div>

      <div className="card fire-inputs">
        <ul className="wi-list">
          <li><div className="wi-row static"><span className="wi-name">Spending a year<small>usual month × 12 × {settings.factor}</small></span><span className="wi-val">{m(res.target)}</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Withdrawal rate</span><span className="wi-val">{settings.rate}%</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Gain share of withdrawals</span><span className="wi-val">{settings.gain}%</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Wealth counted<small>investments + cash (reserve {m(data.idle)} at 0 %){data.pillar3a > 0 ? ` + pillar 3a ${m(data.pillar3a)}${data.pillar3aTax > 0 ? ` (after ${m(data.pillar3aTax)} Swiss source tax)` : ''}` : ''}</small></span><span className="wi-val">{m(inputs.wealth + data.idle)}</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Saved a year<small>income − spending, last 12 months</small></span><span className="wi-val">{m(inputs.yearlySavings)}</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Savings rate</span><span className="wi-val">{res.savingsRate == null ? '–' : pct(res.savingsRate)}</span></div></li>
          <li><div className="wi-row static"><span className="wi-name">Extra for Italian taxes<small>0.2 % a year on investments {res.ivafeIncluded ? 'included' : 'n/a'} · 26 % on gains {res.taxIncluded ? 'included' : 'not included'}</small></span><span className="wi-val">{res.number ? m(res.number - res.plain) : '–'}<small className="muted"> extra</small></span></div></li>
        </ul>
      </div>

      <div className="card fire-pension">
        <p className="card-title">Pension fund, available later <Info>Not part of the FIRE number (pillar 3a is: it can be paid out when you leave Switzerland for good, BSV). A pension fund allows early retirement from 58 at the earliest, if the fund permits (ch.ch).
          When you move to an EU country the mandatory (BVG) part is not paid out in cash but stays in a vested-benefits account; only the extra-mandatory part can be taken in cash (EDA, Auffangeinrichtung).</Info></p>
        <p className="fire-pension-val"><b>{m(data.pension)}</b>
          <small className="muted"> from {PENSION_AGES.fund}–{PENSION_AGES.reference}{data.locked > 0 ? ` · plus ${m(data.locked)} locked` : ''}</small></p>
      </div>

      {sheet && <FireSheet value={settings} onSave={save} onClose={() => setSheet(false)} />}
    </section>
  )
}

function FireSheet({ value, onSave, onClose }: { value: FireSettings; onSave: (v: FireSettings) => Promise<string | null>; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [rate, setRate] = useState(String(value.rate))
  const [factor, setFactor] = useState(String(value.factor))
  const [gain, setGain] = useState(String(value.gain))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { const d = dialogRef.current; if (d && !d.open) d.showModal() }, [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    const r = Number(rate.replace(',', '.')), f = Number(factor.replace(',', '.')), g = Number(gain.replace(',', '.'))
    if (!(r >= 1 && r <= 10)) return setError('Withdrawal rate: between 1 and 10 %.')
    if (!(f >= 0.3 && f <= 3)) return setError('Spending factor: between 0.3 and 3.')
    if (!(g >= 0 && g <= 100)) return setError('Gain share: between 0 and 100 %.')
    setBusy(true); setError(null)
    const err = await onSave({ rate: r, factor: f, gain: g })
    setBusy(false)
    if (err) setError(err); else onClose()
  }
  return (
    <dialog ref={dialogRef} className="sheet tx-sheet" onClose={onClose} onCancel={onClose}
      onClick={e => { if (e.target === dialogRef.current) onClose() }}>
      <form onSubmit={submit} className="sheet-body">
        <div className="sheet-head">
          <button type="button" className="link" onClick={onClose}>Cancel</button>
          <h2>Financial independence</h2>
          <button className="link strong" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          {error && <p className="error sheet-error" role="alert">{error}</p>}
        </div>
        <div className="form-list">
          <label className="form-row"><span>Withdrawal rate % <Info>The share of your portfolio you take out each year. Lower is more cautious.</Info></span>
            <input inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} /></label>
          <label className="form-row"><span>Spending factor <Info>Multiplier on today's spending for life in Italy: 0.8 means 20 % less than now.</Info></span>
            <input inputMode="decimal" value={factor} onChange={e => setFactor(e.target.value)} /></label>
          <label className="form-row"><span>Gain share % <Info>Part of each withdrawal that is gain, taxed at 26 % in Italy. If you sell everything before moving and buy again in Italy, early withdrawals are almost all capital: a lower value fits the first years, 50 % is a long-run average.</Info></span>
            <input inputMode="decimal" value={gain} onChange={e => setGain(e.target.value)} /></label>
        </div>
      </form>
    </dialog>
  )
}
