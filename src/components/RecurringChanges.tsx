import { useEffect, useMemo, useState } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import { addMonths, money, monthKey, monthStart, toISODate } from '../lib/format'
import { radar, type RadarRule, type RadarTx } from '../lib/radar'

/** Recurring: charges that look regular but have no rule, and rules that got more expensive. Hidden when there are none. */
export default function RecurringChanges({ rules }: { rules: RadarRule[] }) {
  const { version } = useStore()
  const [txs, setTxs] = useState<RadarTx[]>([])

  useEffect(() => {
    let live = true
    const from = monthStart(addMonths(monthKey(new Date()), -6))
    supabase.from('transactions').select('date,type,status,payee,amount,currency,recurring_id')
      .eq('type', 'expense').eq('status', 'confirmed').gte('date', from)
      .then(({ data, error }) => { if (live) setTxs(error ? [] : (data ?? []) as RadarTx[]) }, () => { if (live) setTxs([]) })
    return () => { live = false }
  }, [version])

  const items = useMemo(() => radar(txs, rules, toISODate(new Date())), [txs, rules])
  if (!items.length) return null
  return (
    <div className="acc-group">
      <h3 className="day">Changes <Info>From your last 6 months. “New regular charge?”: the same shop, about the same amount, once in each of the last 3 months, without a recurring entry.
        “Price up”: the last payment is more than 5 % above its recurring entry. Only a hint; nothing is changed.</Info></h3>
      <ul className="acc-list">
        {items.map(it => (
          <li key={`${it.kind}:${it.name}`}>
            <div className="tx acc-row">
              <span className="tx-main">
                <span className="tx-cat">{it.name}</span>
                <span className="tx-detail">{it.kind === 'new' ? 'New regular charge?' : `Price up: ${money(it.from, it.currency)} → ${money(it.to, it.currency)}`}</span>
              </span>
              <span className="tx-amt">{it.kind === 'new' ? money(it.amount, it.currency) : ''}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
