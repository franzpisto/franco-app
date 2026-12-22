import type { Category } from './types'

/** the car categories: Car, Auto, Vehicle… */
export const carCats = (categories: Category[]) =>
  new Set(categories.filter(c => c.type === 'expense' && /^car$|auto|vehicle|moto/i.test(c.name)).map(c => c.id))

/** what a car expense was, from its payee and note */
export function carPart(text: string): string {
  const t = text.toLowerCase()
  if (/nolo|noleggio|rental|rent a car|hertz|sixt|avis|europcar|mobility|sicily by car|miet/.test(t)) return 'Rental'
  if (/benz|fuel|gas|petrol|diesel|tank|\beni\b|avia|shell|esso|agip|tamoil|migrol|socar|\bbp\b|q8|aral|total|\bip\b|coop pronto|ricarica|charging|supercharger/.test(t)) return 'Fuel'
  if (/autostrad|toll|péage|peage|maut|vignett|telepass|pedagg|societa'? di progetto|brebemi|pedemontana|tunnel|gotthard/.test(t)) return 'Tolls'
  if (/park|parcheggio|garage|easypark|parkingpay/.test(t)) return 'Parking'
  if (/insur|assicuraz|versicher|zurich|axa|tax|bollo|strassenverkehr/.test(t)) return 'Insurance'
  return 'Other'
}

/** car spending split by kind, largest first */
export function carSplit<T extends { payee: string | null; note: string | null }>(rows: T[], value: (t: T) => number) {
  const by = new Map<string, number>()
  for (const t of rows) {
    const p = carPart(`${t.payee ?? ''} ${t.note ?? ''}`)
    by.set(p, (by.get(p) ?? 0) + value(t))
  }
  const parts = [...by.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1])
  return { total: parts.reduce((s, [, v]) => s + v, 0), parts }
}
