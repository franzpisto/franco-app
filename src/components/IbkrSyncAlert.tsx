import { useEffect, useState } from 'react'
import Info from './Info'
import { supabase, storedSession } from '../lib/supabase'
import { isDemo } from '../lib/demo'
import { useStore } from '../lib/store'
import { useSync } from '../lib/outbox'

export type IbkrRun = {
  started_at: string
  status: 'running' | 'ok' | 'error' | 'not_configured' | string
  counts: { token_days_left?: unknown } | null
  error: string | null
}

export type IbkrAlert = { text: string; info?: string }

const DAY = 86_400_000
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const fmtTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * What, if anything, to warn about. `rows` are the latest runs, newest first.
 * Rows that are still running or never configured are ignored.
 */
export function ibkrAlert(rows: IbkrRun[], now: Date): IbkrAlert | null {
  const runs = rows.filter(r => r.status !== 'not_configured' && r.status !== 'running')
  const last = runs[0]
  if (!last) return null
  if (last.status === 'error') {
    return { text: `IBKR sync failed · ${fmtTime.format(new Date(last.started_at))}`, info: (last.error ?? '').slice(0, 160) || undefined }
  }
  const ok = runs.find(r => r.status === 'ok')
  if (ok && now.getTime() - new Date(ok.started_at).getTime() > 3 * DAY) {
    return { text: `IBKR sync has not run since ${fmt.format(new Date(ok.started_at))}` }
  }
  const days = last.counts?.token_days_left
  if (typeof days === 'number' && Number.isFinite(days) && days <= 30) {
    return {
      text: days <= 0 ? 'IBKR token has expired' : `IBKR token expires in ${Math.floor(days)} ${Math.floor(days) === 1 ? 'day' : 'days'}`,
      info: 'Create a new token in IBKR and update the IBKR_FLEX_TOKEN secret in Supabase.',
    }
  }
  return null
}

/** A one-line warning on Home when the automatic Interactive Brokers sync needs attention; nothing otherwise. */
export default function IbkrSyncAlert() {
  const { version } = useStore()
  const { online } = useSync()
  const [alert, setAlert] = useState<IbkrAlert | null>(null)

  useEffect(() => {
    let live = true
    if (!online || isDemo(storedSession())) { setAlert(null); return }
    supabase.from('ibkr_sync_runs').select('started_at,status,counts,error')
      .order('started_at', { ascending: false }).limit(10)
      .then(({ data, error }) => {
        if (!live) return
        setAlert(error || !data ? null : ibkrAlert(data as IbkrRun[], new Date()))
      }, () => { if (live) setAlert(null) })
    return () => { live = false }
  }, [version, online])

  if (!alert) return null
  return (
    <p className="ibkr-alert" role="status"><i aria-hidden="true" />
      <span>{alert.text}</span>{alert.info && <Info>{alert.info}</Info>}</p>
  )
}
