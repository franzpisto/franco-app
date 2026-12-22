// Subscription radar: regular charges without a rule, and rules whose real charge went up. Pure, no I/O.

export interface RadarTx {
  date: string; type: string; status: string; payee: string | null
  amount: number; currency: string; recurring_id?: string | null
}
export interface RadarRule {
  id: string; type: string; payee: string | null; amount: number; currency: string; active: boolean; spread?: boolean
}
export type RadarItem =
  | { kind: 'new'; name: string; amount: number; currency: string }
  | { kind: 'up'; name: string; from: number; to: number; currency: string }

export const PRICE_UP = 0.05
/** amounts of a regular charge may differ this much from their median */
export const STEADY = 0.1

/** "Netflix.com 1234" -> "netflix com" */
export function normPayee(p: string | null | undefined): string {
  return (p ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !/\d/.test(w)).join(' ')
}

const monthOf = (iso: string) => iso.slice(0, 7)
const addMonth = (k: string, d: number) => {
  const n = Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1 + d
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

export function radar(txs: RadarTx[], rules: RadarRule[], today: string): RadarItem[] {
  const out: RadarItem[] = []
  const paid = txs.filter(t => t.type === 'expense' && t.status === 'confirmed')
  const ruleNames = rules.map(r => normPayee(r.payee)).filter(Boolean)
  const covered = (n: string) => ruleNames.some(r => r === n || n.includes(r) || r.includes(n))

  // (a) one steady charge in each of the last 3 full months, no rule, not linked to one
  const now = monthOf(today)
  const months = [addMonth(now, -1), addMonth(now, -2), addMonth(now, -3)]
  const byPayee = new Map<string, RadarTx[]>()
  for (const t of paid) {
    const n = normPayee(t.payee)
    if (n) byPayee.set(n, [...(byPayee.get(n) ?? []), t])
  }
  for (const [name, list] of byPayee) {
    if (covered(name) || list.some(t => t.recurring_id)) continue
    const inWin = list.filter(t => months.includes(monthOf(t.date)))
    if (!months.every(m => inWin.filter(t => monthOf(t.date) === m).length === 1)) continue
    if (new Set(inWin.map(t => t.currency)).size !== 1) continue
    const amts = inWin.map(t => Math.abs(Number(t.amount)))
    const med = median(amts)
    if (!(med > 0) || amts.some(a => Math.abs(a - med) / med > STEADY)) continue
    const latest = [...inWin].sort((a, b) => b.date.localeCompare(a.date))[0]
    out.push({ kind: 'new', name: (latest.payee ?? name).trim(), amount: Math.abs(Number(latest.amount)), currency: latest.currency })
  }

  // (b) the last real charge of a rule is above what the rule says
  for (const r of rules) {
    if (!r.active || r.type !== 'expense' || !r.payee) continue
    const last = paid.filter(t => t.recurring_id === r.id).sort((a, b) => b.date.localeCompare(a.date))[0]
    if (!last || last.currency !== r.currency) continue
    const expected = r.spread ? Number(r.amount) / 12 : Number(r.amount)
    const got = Math.abs(Number(last.amount))
    if (expected > 0 && got > expected * (1 + PRICE_UP)) {
      const round = (v: number) => Math.round(v * 100) / 100
      out.push({ kind: 'up', name: r.payee, from: round(expected), to: round(got), currency: r.currency })
    }
  }
  return out
}
