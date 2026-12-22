import { useEffect, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import { money, toISODate } from '../lib/format'
import { deadlines, type Deadline, type DueRule } from '../lib/deadlines'
import { ibkrAlert, type IbkrRun } from './IbkrSyncAlert'

const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const inDays = (n: number) => n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`

/** Home: what falls due in the next 45 days (yearly costs, tax return, IBKR token). Nothing when nothing does. */
export default function ComingUp() {
  const { version } = useStore()
  const [rows, setRows] = useState<Deadline[]>([])

  useEffect(() => {
    let live = true
    const today = toISODate(new Date())
    Promise.all([
      supabase.from('recurring').select('type,amount,currency,payee,frequency,start_date,end_date,active,spread,paid_until'),
      supabase.from('tax_years').select('tax_year,status'),
      supabase.from('ibkr_sync_runs').select('started_at,status,counts,error').order('started_at', { ascending: false }).limit(10),
    ]).then(([r, t, i]) => {
      if (!live) return
      // a table that can't be read (e.g. for the demo account) is just a source without items
      const runs = (i.error ? [] : i.data ?? []) as IbkrRun[]
      const last = runs.find(x => x.status !== 'not_configured' && x.status !== 'running')
      const days = last?.counts?.token_days_left
      setRows(deadlines({
        today,
        rules: (r.error ? [] : r.data ?? []) as DueRule[],
        taxYears: (t.error ? [] : t.data ?? []) as { tax_year: number; status: string }[],
        tokenDaysLeft: typeof days === 'number' ? days : null,
        ibkrAlertShown: ibkrAlert(runs, new Date()) != null,
      }))
    }, () => { if (live) setRows([]) })
    return () => { live = false }
  }, [version])

  if (!rows.length) return null
  return (
    <section className="block coming-up">
      <h2 className="block-title">Coming up <Info>Yearly costs, the tax return (from February) and the IBKR token, when they fall due in the next 45 days.</Info></h2>
      <div className="card">
        <ul className="wi-list">
          {rows.map(d => (
            <li key={d.id}>
              <div className="wi-row static">
                <span className="wi-name">{d.label}<small>{fmt.format(new Date(d.date + 'T12:00:00'))} · {inDays(d.days)}</small></span>
                <span className="wi-val">{d.amount ? money(d.amount.value, d.amount.currency) : ''}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
