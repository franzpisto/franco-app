// "Coming up" on Home: what falls due soon, from data the app already has. Pure, no I/O.

export interface DueRule {
  type: string; amount: number; currency: string; payee: string | null
  frequency: string; start_date: string; end_date: string | null; active: boolean
  spread?: boolean; paid_until?: string | null
}
export interface Deadline { id: string; label: string; date: string; days: number; amount?: { value: number; currency: string } }

export const WINDOW_DAYS = 45
export const MAX_ROWS = 4

const dayNo = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86_400_000)
const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
/** the day of `iso`'s month and day in year y (29 Feb becomes 28 Feb in other years) */
const inYear = (iso: string, y: number) => {
  const m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10))
  return `${y}-${pad(m)}-${pad(Math.min(d, lastDay(y, m)))}`
}

/** next payment of a yearly rule on or after today, or null if it ended, is paused or is already paid */
export function nextYearlyDue(r: DueRule, today: string): string | null {
  if (!r.active || r.type !== 'expense') return null
  if (!(r.frequency === 'yearly' || r.spread)) return null
  let y = Number(today.slice(0, 4))
  let due = inYear(r.start_date, y)
  if (due < today) due = inYear(r.start_date, ++y)
  if (due < r.start_date) return null
  if (r.end_date && due > r.end_date) return null
  if (r.paid_until && r.paid_until >= due) return null
  return due
}

export interface DeadlineInput {
  today: string
  rules: DueRule[]
  /** tax years of the user, with where each stands */
  taxYears: { tax_year: number; status: string }[]
  /** days left on the IBKR token (latest sync run), if known */
  tokenDaysLeft: number | null
  /** true when the Home alert already shows something about IBKR */
  ibkrAlertShown: boolean
}

export function deadlines(i: DeadlineInput): Deadline[] {
  const t = dayNo(i.today)
  const out: Deadline[] = []
  const push = (d: Omit<Deadline, 'days'>, from = 0) => {
    const days = dayNo(d.date) - t
    if (days >= from && days <= WINDOW_DAYS) out.push({ ...d, days })
  }

  for (const r of i.rules) {
    const due = nextYearlyDue(r, i.today)
    if (due) push({ id: `rule:${r.payee}:${due}`, label: `${r.payee || 'Yearly cost'} due`, date: due, amount: { value: Number(r.amount), currency: r.currency } })
  }

  // tax return: 31 March after the latest tax year; shown from 1 February
  const latest = [...i.taxYears].sort((a, b) => b.tax_year - a.tax_year)[0]
  if (!latest || !['filed', 'assessed'].includes(latest.status)) {
    const y = latest ? latest.tax_year + 1 : Number(i.today.slice(0, 4)) + 1
    const date = `${y}-03-31`
    const days = dayNo(date) - t
    if (days >= 0 && i.today >= `${y}-02-01`) out.push({ id: 'tax', label: 'Tax return due', date, days })
  }

  if (!i.ibkrAlertShown && i.tokenDaysLeft != null && Number.isFinite(i.tokenDaysLeft) && i.tokenDaysLeft <= WINDOW_DAYS) {
    const d = Math.max(0, Math.floor(i.tokenDaysLeft))
    out.push({ id: 'ibkr', label: 'IBKR token expires', date: new Date((t + d) * 86_400_000).toISOString().slice(0, 10), days: d })
  }

  return out.sort((a, b) => a.days - b.days).slice(0, MAX_ROWS)
}
