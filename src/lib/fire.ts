// Financial independence model: pure functions, no I/O.
//
// Simplifications (all of them are shown to the user in the UI):
//  - constant REAL returns (inflation-adjusted), savings added at the end of each year;
//  - FIRE number = spending x factor / withdrawal rate, then grossed up so that what is
//    left after Italian taxes still covers the spending:
//        net withdrawal = N x wr x (1 - t x g) - N x ivafe  >=  spending
//    where t = Italian tax rate on financial income (only when a confirmed rate is given),
//    g = share of each withdrawal that is gain (default 50 %), ivafe = yearly tax on the
//    value of financial assets held abroad. Nothing else (Swiss exit taxes, health care,
//    state pension, wealth tax on other assets) is modelled;
//  - pension money is never part of the FIRE number: it is listed apart as "available later".

export const SCENARIOS = [0.02, 0.04, 0.06] as const
/** the middle scenario is the one shown on Home */
export const MID = 1
export const MAX_YEARS = 80

export interface FireInputs {
  /** spending of the last 12 full months, a year of it (same currency as everything below) */
  yearlySpending: number
  /** multiplier on today's spending for life in Italy */
  spendingFactor: number
  /** yearly withdrawal rate, percent (3.5 = 3.5 %) */
  withdrawalRatePct: number
  /** liquid investable wealth: no locked pension, no cash reserve */
  wealth: number
  /** cash reserve: counted, but at zero return (it stays a buffer and is not invested) */
  idleWealth?: number
  /** income minus spending of the last 12 full months */
  yearlySavings: number
  /** yearly income of the last 12 full months (for the savings rate) */
  yearlyIncome: number
  /** IVAFE, percent per year (0.2 = 0.2 %), null = unavailable */
  ivafePct: number | null
  /** Italian tax on financial income, percent, null = unavailable (not confirmed) */
  incomeTaxPct: number | null
  /** share of a withdrawal that is gain, 0..1 */
  gainShare?: number
}

export interface Scenario { real: number; years: number | null }

export interface FireResult {
  /** spending in Italy, per year */
  target: number
  /** FIRE number without any tax */
  plain: number
  /** FIRE number grossed up for IVAFE (and income tax when known); null if the rates leave nothing to live on */
  number: number | null
  taxIncluded: boolean
  ivafeIncluded: boolean
  /** wealth / number, 0..1+ */
  progress: number | null
  savingsRate: number | null
  scenarios: Scenario[]
}

/** years until wealth reaches goal, with constant real return r and yearly savings s (end of year) */
export function yearsToGoal(wealth: number, savings: number, goal: number, r: number): number | null {
  if (!(goal > 0)) return null
  if (wealth >= goal) return 0
  if (r === 0) {
    if (savings <= 0) return null
    const n = (goal - wealth) / savings
    return n > MAX_YEARS ? null : n
  }
  const start = wealth * r + savings
  const end = goal * r + savings
  // growth never gets there (e.g. negative savings eating the return)
  if (start <= 0 || end <= 0 || end <= start) return null
  const n = Math.log(end / start) / Math.log(1 + r)
  return n > MAX_YEARS ? null : n
}

export function fire(i: FireInputs): FireResult {
  const target = Math.max(0, i.yearlySpending) * i.spendingFactor
  const wr = i.withdrawalRatePct / 100
  const plain = wr > 0 ? target / wr : 0
  const g = i.gainShare ?? 0.5
  const t = i.incomeTaxPct == null ? 0 : i.incomeTaxPct / 100
  const iv = i.ivafePct == null ? 0 : i.ivafePct / 100
  const keep = wr * (1 - t * g) - iv
  const number = wr > 0 && keep > 0 && target > 0 ? target / keep : null
  const idle = Math.max(0, i.idleWealth ?? 0)
  const progress = number && number > 0 ? (Math.max(0, i.wealth) + idle) / number : null
  const savingsRate = i.yearlyIncome > 0 ? i.yearlySavings / i.yearlyIncome : null
  const scenarios = SCENARIOS.map(real => ({
    real,
    // the reserve does not grow: the invested part has to reach the rest of the number
    years: number == null ? null : yearsToGoal(Math.max(0, i.wealth), i.yearlySavings, number - idle, real),
  }))
  return { target, plain, number, taxIncluded: i.incomeTaxPct != null, ivafeIncluded: i.ivafePct != null, progress, savingsRate, scenarios }
}

/** what is known about pension money outside the FIRE number (official sources, see the UI note) */
export const PENSION_AGES = {
  /** AHV reference age (ch.ch) */
  reference: 65,
  /** pillar 3a: earliest 5 years before the reference age (BSV), or on leaving Switzerland for good */
  pillar3a: 60,
  /** pension fund: earliest early retirement some funds allow (ch.ch) */
  fund: 58,
} as const
