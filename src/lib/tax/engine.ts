// Swiss tax engine (pure: no I/O, no React).
//
// Profile covered by version 1: single, no children, no church tax, resident
// in a Zurich municipality, employee, ordinary assessment after source tax.
// Every figure comes from the tax_params / tax_tariffs / tax_tariff_steps rows
// passed in; a figure that is needed but missing makes its line (and every
// line built on it) unavailable, naming the missing key. Nothing defaults to 0.
//
// Computation rules, with their sources (see migration 0041):
// - Federal tariff (Art. 36 Abs. 1 DBG): for an income at or above a threshold,
//   base tax + rate_per_100 for every further full 100 francs. Taxable income
//   rounded down to 100 (form 58c). Amounts under CHF 25 are not levied
//   (Art. 36 Abs. 3 DBG). The annual tax is rounded down to 5 Rappen (58c).
// - Zurich (ZStB 173.1): taxable and rate-determining income rounded down to
//   100, wealth to 1000 (para. 45); the rate (percent for income, per mille for
//   wealth) is computed from the tariff to 3 decimals, further decimals dropped
//   (para. 67); simple tax = taxable factor x rate (para. 68), rounded down to
//   whole francs (para. 71); effective tax = simple tax x Steuerfuss (para. 72);
//   canton and municipal amounts rounded commercially to 5 Rappen (para. 78);
//   Personalsteuer per person, no Steuerfuss (para. 57, 77).

import type {
  Jurisdiction, TaxData, TaxInputs, TaxLine, TaxParamRow, TaxRef, TaxResult,
  TaxTariffRow, TaxTariffStepRow,
} from './types'

// ---------------------------------------------------------------------------
// Small exact helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Round down to a multiple of step (step > 0). Works on whole francs or Rappen. */
export function floorTo(x: number, step: number): number {
  const s = Math.round(step * 100)
  return Math.floor(Math.round(x * 100) / s) * s / 100
}

/** Commercial rounding to a multiple of step (half away from zero, for x >= 0). */
export function roundTo(x: number, step: number): number {
  const s = Math.round(step * 100)
  return Math.round(Math.round(x * 100) / s) * s / 100
}

/** Round to Rappen, to keep sums of CHF amounts clean. */
function r2(x: number): number {
  return Math.round(x * 100) / 100
}

/** Integer division num / den, truncated (both non-negative); 0 when den is 0. */
function truncRatio(num: bigint, den: bigint): bigint {
  return den === 0n ? 0n : num / den
}

function num(v: number | string | null | undefined): number {
  return typeof v === 'number' ? v : Number(v)
}

/** A rate as an exact integer number of millionths. Throws if the rate has more than 6 decimals. */
function micro(rate: number): bigint {
  const m = rate * 1e6
  const r = Math.round(m)
  if (Math.abs(m - r) > 1e-6) throw new Error(`rate ${rate} has more than 6 decimals`)
  return BigInt(r)
}

// ---------------------------------------------------------------------------
// Tariffs
// ---------------------------------------------------------------------------

/**
 * Progressive band tariff (tax_tariffs): exact tax in millionths of a franc.
 * income must be whole francs.
 */
export function bandTaxMicro(bands: TaxTariffRow[], income: number): bigint {
  const sorted = [...bands].sort((a, b) => a.seq - b.seq)
  let rest = BigInt(Math.max(0, Math.floor(income)))
  let tax = 0n
  for (const b of sorted) {
    if (rest <= 0n) break
    const w = b.band_width === null ? rest : BigInt(Math.round(num(b.band_width)))
    const part = rest < w ? rest : w
    tax += part * micro(num(b.rate))
    rest -= part
  }
  return tax
}

/** Band tariff in CHF (unrounded beyond the exact Rappen-fraction). */
export function bandTax(bands: TaxTariffRow[], income: number): number {
  return Number(bandTaxMicro(bands, income)) / 1e6
}

/**
 * Zurich simple tax (einfache Staatssteuer, 100 %), ZStB 173.1 para. 67-71.
 * perUnit = 100 for income (rate in percent), 1000 for wealth (rate in per mille).
 * Returns the truncated rate (in percent or per mille) and the simple tax in whole francs.
 */
export function zhSimpleTax(
  bands: TaxTariffRow[], taxable: number, rateDetermining: number, perUnit: 100 | 1000, decimals: number,
): { rate: number; simpleTax: number } {
  if (rateDetermining <= 0 || taxable <= 0) return { rate: 0, simpleTax: 0 }
  const taxMicro = bandTaxMicro(bands, rateDetermining)
  const scale = 10n ** BigInt(decimals)
  // rate in units of 10^-decimals percent (or per mille): tax * perUnit * 10^d / income
  const rateUnits = truncRatio(taxMicro * BigInt(perUnit) * scale, 1_000_000n * BigInt(Math.floor(rateDetermining)))
  const simple = truncRatio(BigInt(Math.floor(taxable)) * rateUnits, BigInt(perUnit) * scale)
  return { rate: Number(rateUnits) / Number(scale), simpleTax: Number(simple) }
}

/**
 * Threshold tariff (tax_tariff_steps), as Art. 36 DBG writes it: base tax at the
 * highest threshold not above the income, plus rate_per_100 for every further
 * full 100 francs. Returns CHF with Rappen (no other rounding).
 */
export function stepTax(steps: TaxTariffStepRow[], income: number): number {
  const sorted = [...steps].sort((a, b) => num(a.threshold) - num(b.threshold))
  let step: TaxTariffStepRow | undefined
  for (const s of sorted) if (num(s.threshold) <= income) step = s
  if (!step) return 0
  const baseRp = Math.round(num(step.base_tax) * 100)
  const ratePer100Rp = step.rate_per_100 === null ? 0 : Math.round(num(step.rate_per_100) * 100)
  const hundreds = Math.floor((income - num(step.threshold)) / 100)
  return (baseRp + hundreds * ratePer100Rp) / 100
}

// ---------------------------------------------------------------------------
// Line builder
// ---------------------------------------------------------------------------

interface Getter {
  /** A parameter value; records it, or records it as missing and returns NaN. */
  p(j: Jurisdiction, key: string): number
  /** An earlier line's amount; records a block when unavailable and returns NaN. */
  v(line: TaxLine): number
  bands(j: Jurisdiction, tariff: string): TaxTariffRow[] | null
  steps(j: Jurisdiction, tariff: string): TaxTariffStepRow[] | null
}

class Book {
  lines: TaxLine[] = []
  private params: Map<string, TaxParamRow>
  private data: TaxData
  private year: number

  constructor(data: TaxData, year: number) {
    this.data = data
    this.year = year
    this.params = new Map(
      data.params.filter(p => p.tax_year === year).map(p => [`${p.jurisdiction}.${p.key}`, p]),
    )
  }

  line(id: string, label: string, rule: string, compute: (g: Getter) => number): TaxLine {
    const refs: TaxRef[] = []
    const missing: string[] = []
    const blockedBy: string[] = []
    const g: Getter = {
      p: (j, key) => {
        const row = this.params.get(`${j}.${key}`)
        if (!row) { missing.push(`${j}.${key}`); return NaN }
        const value = num(row.value)
        refs.push({ kind: 'param', jurisdiction: j, key, value, source_url: row.source_url, provisional: row.provisional })
        return value
      },
      v: l => {
        if (l.amount === null) { blockedBy.push(l.id); return NaN }
        return l.amount
      },
      bands: (j, tariff) => {
        const rows = this.data.tariffs.filter(t => t.tax_year === this.year && t.jurisdiction === j && t.tariff === tariff)
        if (!rows.length) { missing.push(`tariff:${j}.${tariff}`); return null }
        refs.push({ kind: 'tariff', jurisdiction: j, key: tariff, source_url: rows[0].source_url, provisional: false })
        return rows
      },
      steps: (j, tariff) => {
        const rows = this.data.steps.filter(t => t.tax_year === this.year && t.jurisdiction === j && t.tariff === tariff)
        if (!rows.length) { missing.push(`tariff_steps:${j}.${tariff}`); return null }
        refs.push({ kind: 'tariff_steps', jurisdiction: j, key: tariff, source_url: rows[0].source_url, provisional: false })
        return rows
      },
    }
    const raw = compute(g)
    const ok = !missing.length && !blockedBy.length && Number.isFinite(raw)
    const l: TaxLine = {
      id, label, rule,
      amount: ok ? r2(raw) : null,
      refs, missing, blockedBy,
      provisional: refs.some(r => r.provisional),
    }
    this.lines.push(l)
    return l
  }
}

const NA = NaN

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export function computeTax(data: TaxData, inp: TaxInputs): TaxResult {
  const b = new Book(data, inp.taxYear)
  const C: Jurisdiction = inp.canton
  const M: Jurisdiction = inp.municipality
  const s = inp.salary

  // --- income (same for canton and federal) ---
  const netSalary = b.line('income.net_salary', 'Nettolohn (Lohnausweis Ziff. 11)',
    'Ziff. 8 gross − Ziff. 9 social contributions − Ziff. 10.1 ordinary pension contributions',
    () => s.gross - s.socialContributions - s.pensionOrdinary)
  const other = b.line('income.other', 'Other income (interest, dividends, other)', 'sum of the inputs',
    () => inp.otherIncome.interest + inp.otherIncome.dividends + inp.otherIncome.other)
  const totalIncome = b.line('income.total', 'Total income', 'net salary + other income',
    g => g.v(netSalary) + g.v(other))

  const hasPension = inp.hasPensionFund || inp.pillar3a > 0

  // --- pillar 3a: federal law, same cap for canton and federal ---
  const p3a = b.line('deduction.pillar_3a', 'Säule 3a contributions',
    inp.hasPensionFund
      ? 'min(contributions, CH.pillar_3a_max_with_pension_fund)'
      : 'min(contributions, CH.pillar_3a_without_pension_fund_percent % of net salary, CH.pillar_3a_max_without_pension_fund)',
    g => {
      if (inp.pillar3a <= 0) return 0
      if (inp.hasPensionFund) return Math.min(inp.pillar3a, g.p('CH', 'pillar_3a_max_with_pension_fund'))
      return Math.min(inp.pillar3a,
        g.v(netSalary) * g.p('CH', 'pillar_3a_without_pension_fund_percent') / 100,
        g.p('CH', 'pillar_3a_max_without_pension_fund'))
    })

  // retroactive 3a purchase (from 2026, for gaps since 2025): only once this year's maximum is paid,
  // at most one yearly maximum per gap year; deductible like the ordinary contribution
  const p3aRetro = b.line('deduction.pillar_3a_retro', 'Säule 3a retroactive purchase (Einkauf)',
    'if contributions >= CH.pillar_3a_max_with_pension_fund: min(contributions - max, max x gap years)',
    g => {
      const gaps = Math.max(0, Math.floor(inp.pillar3aGapYears ?? 0))
      if (!inp.hasPensionFund || gaps === 0 || inp.pillar3a <= 0) return 0
      const max = g.p('CH', 'pillar_3a_max_with_pension_fund')
      return inp.pillar3a >= max ? Math.min(inp.pillar3a - max, max * gaps) : 0
    })

  const buyIn = b.line('deduction.pension_buy_in', 'Pension fund buy-ins (Lohnausweis Ziff. 10.2)',
    'fully deductible', () => Math.max(0, s.pensionBuyIn))

  // --- per jurisdiction: deductions, net income, taxable income ---
  const taxable = (j: Jurisdiction, tag: string): TaxLine => {
    const prof = b.line(`${tag}.deduction.professional`, 'Übrige Berufsauslagen',
      inp.professionalExpenses.mode === 'flat'
        ? `clamp(${j}.professional_expenses_flat_rate % of net salary, ${j}.professional_expenses_flat_min, ${j}.professional_expenses_flat_max)`
        : 'effective expenses as entered',
      g => {
        const pe = inp.professionalExpenses
        if (pe.mode === 'effective') return pe.amount
        const ns = g.v(netSalary)
        if (ns <= 0) return 0
        const raw = ns * g.p(j, 'professional_expenses_flat_rate') / 100
        return Math.min(Math.max(raw, g.p(j, 'professional_expenses_flat_min')), g.p(j, 'professional_expenses_flat_max'))
      })
    const commute = b.line(`${tag}.deduction.commute`, 'Fahrkosten', `min(costs, ${j}.commute_max)`,
      g => inp.commute > 0 ? Math.min(inp.commute, g.p(j, 'commute_max')) : 0)
    const meals = b.line(`${tag}.deduction.meals`, 'Mehrkosten Verpflegung',
      inp.meals?.reduced
        ? `min(days × ${j}.meals_reduced_per_day, ${j}.meals_reduced_per_year)`
        : `min(days × ${j}.meals_full_per_day, ${j}.meals_full_per_year)`,
      g => {
        if (!inp.meals || inp.meals.days <= 0) return 0
        const k = inp.meals.reduced ? 'reduced' : 'full'
        return Math.min(inp.meals.days * g.p(j, `meals_${k}_per_day`), g.p(j, `meals_${k}_per_year`))
      })
    const insKey = hasPension ? 'insurance_deduction_max_single_with_pension' : 'insurance_deduction_max_single_without_pension'
    const insurance = b.line(`${tag}.deduction.insurance`, 'Versicherungsprämien und Zinsen von Sparkapitalien',
      `min(premiums + interest income, ${j}.${insKey})`,
      g => {
        const base = inp.insurancePremiums + inp.otherIncome.interest
        return base > 0 ? Math.min(base, g.p(j, insKey)) : 0
      })
    const edu = b.line(`${tag}.deduction.education`, 'Berufsorientierte Aus- und Weiterbildung',
      `min(costs, ${j}.education_deduction_max)`,
      g => inp.education > 0 ? Math.min(inp.education, g.p(j, 'education_deduction_max')) : 0)
    const party = b.line(`${tag}.deduction.party_donations`, 'Parteispenden',
      `min(amount, ${j}.party_donations_max)`,
      g => inp.partyDonations > 0 ? Math.min(inp.partyDonations, g.p(j, 'party_donations_max')) : 0)

    const deductions = [prof, commute, meals, p3a, p3aRetro, buyIn, insurance, edu, party]
    const net = b.line(`${tag}.net_income`, 'Nettoeinkommen (Ziff. 21)', 'total income − deductions above',
      g => g.v(totalIncome) - deductions.reduce((a, d) => a + g.v(d), 0))

    const medical = b.line(`${tag}.deduction.medical`, 'Krankheits- und Unfallkosten',
      `max(0, costs − ${j}.medical_threshold_percent % of net income)`,
      g => inp.medicalCosts > 0
        ? Math.max(0, inp.medicalCosts - Math.max(0, g.v(net)) * g.p(j, 'medical_threshold_percent') / 100)
        : 0)
    const donations = b.line(`${tag}.deduction.donations`, 'Gemeinnützige Zuwendungen',
      `0 if under ${j}.donations_min, else min(amount, ${j}.donations_max_percent % of net income)`,
      g => {
        if (inp.donations <= 0) return 0
        if (inp.donations < g.p(j, 'donations_min')) return 0
        return Math.min(inp.donations, Math.max(0, g.v(net)) * g.p(j, 'donations_max_percent') / 100)
      })
    const t = b.line(`${tag}.taxable_income`, 'Steuerbares Einkommen',
      'net income − medical − donations (no social deductions for a single person without children)',
      g => Math.max(0, g.v(net) - g.v(medical) - g.v(donations)))
    return b.line(`${tag}.taxable_income_rounded`, 'Steuerbares Einkommen, gerundet',
      `rounded down to ${j}.taxable_income_rounding`,
      g => floorTo(g.v(t), g.p(j, 'taxable_income_rounding')))
  }

  // --- federal ---
  const fedTaxable = taxable('CH', 'federal')
  const fedTariff = `income_${inp.tariff}`
  const fedRaw = b.line('federal.tariff_amount', 'Direkte Bundessteuer, tariff amount',
    `tariff_steps CH.${fedTariff} (Art. 36 Abs. 1 DBG): base + rate per further full 100 CHF`,
    g => {
      const st = g.steps('CH', fedTariff)
      return st ? stepTax(st, g.v(fedTaxable)) : NA
    })
  const fedTax = b.line('federal.tax', 'Direkte Bundessteuer',
    '0 if under CH.income_tax_min_amount; else rounded down to CH.income_tax_rounding_down',
    g => {
      const a = g.v(fedRaw)
      const min = g.p('CH', 'income_tax_min_amount')
      const step = g.p('CH', 'income_tax_rounding_down')
      return a < min ? 0 : floorTo(a, step)
    })

  // --- canton and municipality: income ---
  const zhTaxable = taxable(C, 'canton')
  const munKeys: [Jurisdiction, string][] = [[M, 'steuerfuss_municipality'], [M, 'steuerfuss_secondary_school']]
  const incomeTariff = `income_${inp.tariff}`
  const wealthTariff = `wealth_${inp.tariff}`

  const simpleIncome = b.line('canton.simple_income_tax', 'Einfache Staatssteuer Einkommen (100 %)',
    `tariff ${C}.${incomeTariff}; rate to ${C}.tax_rate_decimals decimals (percent); taxable × rate rounded down to ${C}.simple_tax_rounding_down`,
    g => {
      const bands = g.bands(C, incomeTariff)
      const dec = g.p(C, 'tax_rate_decimals')
      const rd = g.p(C, 'simple_tax_rounding_down')
      if (!bands || !Number.isFinite(dec) || !Number.isFinite(rd)) return NA
      const ti = g.v(zhTaxable)
      if (!Number.isFinite(ti)) return NA
      return floorTo(zhSimpleTax(bands, ti, ti, 100, dec).simpleTax, rd)
    })

  const multiplied = (id: string, label: string, simple: TaxLine, keys: [Jurisdiction, string][]): TaxLine =>
    b.line(id, label, `simple tax × (${keys.map(([j, k]) => `${j}.${k}`).join(' + ')}) %, rounded to ${C}.tax_amount_rounding`,
      g => {
        const sf = keys.reduce((a, [j, k]) => a + g.p(j, k), 0)
        return roundTo(g.v(simple) * sf / 100, g.p(C, 'tax_amount_rounding'))
      })

  multiplied('canton.income_tax', 'Staatssteuer Einkommen', simpleIncome, [[C, 'steuerfuss_canton']])
  multiplied('municipality.income_tax', 'Gemeindesteuer Einkommen', simpleIncome, munKeys)

  // --- wealth ---
  const wealthTaxable = b.line('canton.taxable_wealth', 'Steuerbares Vermögen, gerundet',
    `net wealth (not below 0) rounded down to ${C}.taxable_wealth_rounding; no allowance besides the tariff's zero band`,
    g => floorTo(Math.max(0, inp.netWealth), g.p(C, 'taxable_wealth_rounding')))
  const simpleWealth = b.line('canton.simple_wealth_tax', 'Einfache Staatssteuer Vermögen (100 %)',
    `tariff ${C}.${wealthTariff}; rate to ${C}.tax_rate_decimals decimals (per mille); taxable × rate rounded down to ${C}.simple_tax_rounding_down`,
    g => {
      const bands = g.bands(C, wealthTariff)
      const dec = g.p(C, 'tax_rate_decimals')
      const rd = g.p(C, 'simple_tax_rounding_down')
      const tw = g.v(wealthTaxable)
      if (!bands || !Number.isFinite(dec) || !Number.isFinite(rd) || !Number.isFinite(tw)) return NA
      return floorTo(zhSimpleTax(bands, tw, tw, 1000, dec).simpleTax, rd)
    })
  multiplied('canton.wealth_tax', 'Staatssteuer Vermögen', simpleWealth, [[C, 'steuerfuss_canton']])
  multiplied('municipality.wealth_tax', 'Gemeindesteuer Vermögen', simpleWealth, munKeys)

  const personal = b.line('municipality.personal_tax', 'Personalsteuer', `${C}.personal_tax, no Steuerfuss`,
    g => g.p(C, 'personal_tax'))

  // The tax office applies the Steuerfuss to the TOTAL simple tax (income + wealth) and rounds once: that is
  // what is owed. Checked against the canton's calculator on 15.11.2026; rounding income and wealth separately
  // is off by 5 Rappen in some cases. The income / wealth lines above only show the split.
  const simpleTotal = b.line('canton.simple_tax_total', 'Total einfache Staatssteuer (100 %)',
    'simple income tax + simple wealth tax', g => g.v(simpleIncome) + g.v(simpleWealth))
  const cantonTax = multiplied('canton.tax', 'Staatssteuern (Kanton)', simpleTotal, [[C, 'steuerfuss_canton']])
  const munTax = multiplied('municipality.tax', 'Gemeindesteuern', simpleTotal, munKeys)

  // --- totals ---
  const parts = [fedTax, cantonTax, munTax, personal]
  const total = b.line('total', 'Total tax', 'federal + canton + municipality (on the total simple tax) + Personalsteuer',
    g => parts.reduce((a, p) => a + g.v(p), 0))
  const withheld = b.line('source_tax_withheld', 'Quellensteuer withheld', 'as entered', () => inp.sourceTaxWithheld)
  const difference = b.line('difference', 'Difference vs source tax (positive = due, negative = refund)',
    'total − source tax withheld', g => g.v(total) - g.v(withheld))

  const byId: Record<string, TaxLine> = {}
  for (const l of b.lines) byId[l.id] = l
  const missing = [...new Set(b.lines.flatMap(l => l.missing))]
  return {
    taxYear: inp.taxYear,
    lines: b.lines,
    byId,
    total,
    difference,
    knownSubtotal: {
      amount: r2(parts.reduce((a, p) => a + (p.amount ?? 0), 0)),
      excluded: parts.filter(p => p.amount === null).map(p => p.id),
    },
    missing,
  }
}
