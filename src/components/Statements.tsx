import type { AccountKind } from '../lib/types'

export type Every = 'month' | 'quarter' | 'year' | 'never'
interface Row {
  id: string; name: string; kind: AccountKind; balance_date: string | null; movements: number; holdings: number
  statement_every: Every | null
}

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const DAY = 86_400_000
const at = (iso: string) => new Date(iso + 'T12:00:00')
export const fmt = (iso: string) => day.format(at(iso))
export const iso = (d: Date) => d.toISOString().slice(0, 10)
export const next = (s: string) => fmt(iso(new Date(at(s).getTime() + DAY)))

/** how often: set on the account, or by kind (banks, cards, brokers monthly) */
export const everyOf = (r: Pick<Row, 'kind' | 'statement_every'>): Every =>
  r.statement_every ?? (['bank', 'debt', 'equity'].includes(r.kind) ? 'month' : 'never')
const MONTHS: Record<Every, number> = { month: 1, quarter: 3, year: 12, never: 0 }
export const EVERY_LABEL: Record<Every, string> = { month: 'monthly', quarter: 'quarterly', year: 'yearly', never: '' }

/** the day the next statement should be out: one period after the last known balance */
export function dueOn(r: Pick<Row, 'kind' | 'statement_every' | 'balance_date'>) {
  const m = MONTHS[everyOf(r)]
  if (!m || !r.balance_date) return null
  const d = at(r.balance_date)
  d.setMonth(d.getMonth() + m)
  return iso(d)
}

