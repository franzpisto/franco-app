// Swiss tax engine: data shapes. Pure types, no runtime code.

export type Jurisdiction = 'CH' | 'ZH' | 'MUNICIPALITY' | 'IT'

/** A row of public.tax_params. Numeric columns may arrive as strings. */
export interface TaxParamRow {
  tax_year: number
  jurisdiction: Jurisdiction
  key: string
  value: number | string
  unit: string
  note?: string | null
  source_url: string
  provisional: boolean
}

/** A row of public.tax_tariffs: progressive bands (width + rate as a fraction). */
export interface TaxTariffRow {
  tax_year: number
  jurisdiction: Jurisdiction
  tariff: string
  seq: number
  band_width: number | string | null
  rate: number | string
  source_url: string
}

/** A row of public.tax_tariff_steps: thresholds with base tax and CHF per further 100 CHF. */
export interface TaxTariffStepRow {
  tax_year: number
  jurisdiction: Jurisdiction
  tariff: string
  seq: number
  threshold: number | string
  base_tax: number | string
  rate_per_100: number | string | null
  source_url: string
}

export interface TaxData {
  params: TaxParamRow[]
  tariffs: TaxTariffRow[]
  steps: TaxTariffStepRow[]
}

/** Taxpayer inputs for one tax year. All amounts in CHF for the whole year. */
export interface TaxInputs {
  taxYear: number
  /** Canton and municipality of residence on 31.12 (first version: ZH / one example municipality). */
  canton: 'ZH'
  municipality: 'MUNICIPALITY'
  /** Tariff family; first version: 'single' (tariffs income_single / wealth_single). */
  tariff: 'single'
  /** Salary certificate (Lohnausweis): Ziff. 8 gross, Ziff. 9 AHV/IV/EO/ALV/NBUV, Ziff. 10.1 ordinary BVG, Ziff. 10.2 BVG buy-ins. */
  salary: { gross: number; socialContributions: number; pensionOrdinary: number; pensionBuyIn: number }
  /** Affiliated to a pension fund (2nd pillar). */
  hasPensionFund: boolean
  pillar3a: number
  /** past years (from 2025) with no 3a contribution: each can be filled in later, up to that year's maximum, once this year's maximum is paid */
  pillar3aGapYears?: number
  /** Insurance premiums paid (health, accident, life), net of premium reductions. */
  insurancePremiums: number
  professionalExpenses: { mode: 'flat' } | { mode: 'effective'; amount: number }
  /** Commuting costs already computed in CHF (public transport, km x rate, bike flat). */
  commute: number
  /** Working days with extra meal costs; reduced = canteen / subsidised meals. */
  meals: { days: number; reduced: boolean } | null
  education: number
  /** Gifts to tax-exempt organisations. */
  donations: number
  partyDonations: number
  /** Medical and accident costs borne by the taxpayer. */
  medicalCosts: number
  otherIncome: { interest: number; dividends: number; other: number }
  /** Net wealth (assets minus debts) on 31.12, at tax values. */
  netWealth: number
  /** Source tax (Quellensteuer) withheld during the year, all levels together. */
  sourceTaxWithheld: number
}

/** Where a line's figure comes from. */
export interface TaxRef {
  kind: 'param' | 'tariff' | 'tariff_steps'
  jurisdiction: string
  key: string
  value?: number
  source_url: string
  provisional: boolean
}

/** One itemised result line. amount = null means unavailable (see missing / blockedBy). */
export interface TaxLine {
  id: string
  label: string
  amount: number | null
  rule: string
  refs: TaxRef[]
  /** Parameters or tariffs that were needed but not found, as "CH.commute_max" or "tariff:ZH.income_single". */
  missing: string[]
  /** Ids of earlier lines that were unavailable, so this one is too. */
  blockedBy: string[]
  /** True when a figure used comes from a provisional row. */
  provisional: boolean
}

export interface TaxResult {
  taxYear: number
  lines: TaxLine[]
  /** Quick access by id. */
  byId: Record<string, TaxLine>
  total: TaxLine
  /** Positive: amount due; negative: refund. */
  difference: TaxLine
  /** Sum of the available tax parts, and the parts left out because unavailable. */
  knownSubtotal: { amount: number; excluded: string[] }
  /** Every missing parameter or tariff, de-duplicated. */
  missing: string[]
}
