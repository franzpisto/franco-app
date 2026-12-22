import type { Currency, MonthKey } from './types'

const num = new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num0 = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 0 })

export const symbol = (c: string) => (c === 'EUR' ? '€' : c)

/** "€ 1’234.50" / "CHF 1’234.50"; negative as "−€ 12.00" */
export function money(v: number | null | undefined, c: Currency | string, opts: { round?: boolean; sign?: boolean } = {}) {
  const n = Number(v ?? 0)
  const body = (opts.round ? num0 : num).format(Math.abs(n))
  const sign = n < 0 ? '−' : opts.sign && n > 0 ? '+' : ''
  return `${sign}${symbol(c)} ${body}`
}

export const pct = (v: number | null | undefined) =>
  v == null || !isFinite(v) ? '–' : `${Math.round(v * 100)}%`

export const monthKey = (d: Date | string): MonthKey => {
  const s = typeof d === 'string' ? d : toISODate(d)
  return s.slice(0, 7)
}

export const toISODate = (d: Date) => {
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}

export const monthStart = (k: MonthKey) => `${k}-01`
export const monthEnd = (k: MonthKey) => {
  const [y, m] = k.split('-').map(Number)
  return toISODate(new Date(y, m, 0))
}

export const addMonths = (k: MonthKey, delta: number): MonthKey => {
  const [y, m] = k.split('-').map(Number)
  return monthKey(new Date(y, m - 1 + delta, 1))
}

export const monthsBetween = (from: MonthKey, to: MonthKey): MonthKey[] => {
  const out: MonthKey[] = []
  for (let k = from; k <= to; k = addMonths(k, 1)) out.push(k)
  return out
}

const longMonth = new Intl.DateTimeFormat('en-GB', { month: 'long' })
const shortMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' })
const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

const keyDate = (k: MonthKey) => {
  const [y, m] = k.split('-').map(Number)
  return new Date(y, m - 1, 1)
}
export const monthName = (k: MonthKey) => longMonth.format(keyDate(k))
export const monthShort = (k: MonthKey) => shortMonth.format(keyDate(k))
export const monthYear = (k: MonthKey) => k.slice(0, 4)
export const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return dayFmt.format(new Date(y, m - 1, d))
}

/** Parse "12.50", "12,50", "1'234.50" → 12.5 */
export function parseAmount(s: string): number | null {
  const clean = s.replace(/[’'\s]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null
  const n = Number(clean)
  return n > 0 ? n : null
}

/** Any number a person types: "1'234.50", "-20", "0,0153" → number, or null */
export function parseNumber(s: string): number | null {
  const clean = s.replace(/[’'\s]/g, '').replace(',', '.').replace('−', '-')
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null
  return Number(clean)
}

const qtyFmt = new Intl.NumberFormat('de-CH', { maximumFractionDigits: 8 })
/** 0.01530000 → "0.0153", 1200 → "1’200" */
export const qty = (v: number) => qtyFmt.format(v)
