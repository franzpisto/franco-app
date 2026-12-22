// "What if" figures: the same engine, run again with one input changed. No tax logic of its own.
import type { TaxData, TaxInputs, TaxResult } from './types'

/** The engine's computeTax, passed in (keeps this file importable by the node test runner). */
export type Compute = (data: TaxData, inp: TaxInputs) => TaxResult

export const BUY_IN_CHOICES = [5000, 10000, 20000] as const

const total = (compute: Compute, data: TaxData, inp: TaxInputs): number | null => {
  const r = compute(data, inp)
  return r.missing.length > 0 ? null : r.total.amount
}

/** Extra tax (all levels together) on `step` more CHF of taxable income, as a fraction (0.3 = 30 %). */
export function marginalRate(compute: Compute, data: TaxData, inp: TaxInputs, step = 100): number | null {
  const a = total(compute, data, inp)
  const b = total(compute, data, { ...inp, otherIncome: { ...inp.otherIncome, other: inp.otherIncome.other + step } })
  return a == null || b == null ? null : (b - a) / step
}

/** Tax saved by raising pillar 3a to `newPillar3a` (CHF, >= 0). */
export function savingFromPillar3a(compute: Compute, data: TaxData, inp: TaxInputs, newPillar3a: number): number | null {
  const a = total(compute, data, inp)
  const b = total(compute, data, { ...inp, pillar3a: newPillar3a })
  return a == null || b == null ? null : Math.max(0, a - b)
}

/** Tax saved by an additional pension fund buy-in of `amount` CHF. */
export function savingFromBuyIn(compute: Compute, data: TaxData, inp: TaxInputs, amount: number): number | null {
  const a = total(compute, data, inp)
  const b = total(compute, data, { ...inp, salary: { ...inp.salary, pensionBuyIn: inp.salary.pensionBuyIn + amount } })
  return a == null || b == null ? null : Math.max(0, a - b)
}
