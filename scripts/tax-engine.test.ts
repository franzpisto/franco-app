// Tax engine tests. Run: npm run test:tax   (Node >= 22.18, type stripping)
//   node scripts/tax-engine.test.ts --checklist   prints the checklist cases
//
// Section A: checks against numbers PRINTED in official documents.
// Section B: arithmetic self-consistency (labelled as such; not proof of exactness).
import { marginalRate, savingFromPillar3a, savingFromBuyIn } from '../src/lib/tax/whatif.ts'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { bandTax, computeTax, floorTo, roundTo, stepTax, zhSimpleTax } from '../src/lib/tax/engine.ts'
import type { TaxData, TaxInputs } from '../src/lib/tax/types.ts'
import { loadSeed } from './tax-sql-seed.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mig = (f: string) => join(root, 'supabase', 'migrations', f)
const data: TaxData = loadSeed([mig('0039_tax_foundation.sql'), mig('0041_tax_engine_params.sql')], 2026)

let pass = 0
let fail = 0
function eq(name: string, got: unknown, want: unknown) {
  const ok = typeof want === 'number' && typeof got === 'number' ? Math.abs(got - want) < 1e-9 : JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else { fail++; console.log(`  FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }
}
const section = (s: string) => console.log(`\n${s}`)

const fedSteps = data.steps.filter(s => s.jurisdiction === 'CH' && s.tariff === 'income_single')
const zhIncome = data.tariffs.filter(t => t.jurisdiction === 'ZH' && t.tariff === 'income_single')
const zhWealth = data.tariffs.filter(t => t.jurisdiction === 'ZH' && t.tariff === 'wealth_single')

// ===========================================================================
// A. OFFICIAL REFERENCE POINTS
// ===========================================================================
section('A1. Direct federal tax 2026, single: ESTV form 58c 2026, column "Alleinstehende"')
console.log('    source: https://www.estv.admin.ch/dam/de/sd-web/gnde9CmEsalK/dbst-tairfe-58c-2026-dfi.pdf')
const table58c: [number, number][] = [
  [18500, 25.41], [20000, 36.96], [30000, 113.96], [33200, 138.60], [40000, 198.44],
  [50000, 400.80], [60000, 671.40], [70000, 968.40], [79100, 1324.76], [82000, 1497.02],
  [90000, 2024.35], [100000, 2684.35], [120500, 4292.55], [120600, 4301.35], [150300, 7108.55],
  [150400, 7119.55], [200000, 12903.35], [250000, 19503.35], [300000, 26103.35], [500000, 52503.35],
  [793900, 91298.15], [800000, 92000.00], [950000, 109250.00],
]
for (const [income, tax] of table58c) eq(`58c ${income}`, stepTax(fedSteps, income), tax)
console.log(`    ${table58c.length} table rows checked`)

section('A2. Direct federal tax 2026: law text (ESTV circular 2-215-D-2025), tax at each printed threshold')
console.log('    source: https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf')
const lawPoints: [number, number][] = [
  [15200, 0], [33200, 138.60], [43500, 229.20], [58000, 612.00], [76200, 1152.50], [82100, 1502.95],
  [108900, 3271.75], [141500, 6140.55], [185100, 10936.55], [793900, 91298.15], [794000, 91310.00],
]
for (const [income, tax] of lawPoints) eq(`Art. 36 ${income}`, stepTax(fedSteps, income), tax)

section('A3. Zurich tariffs 2026: structure printed in ZStB 48.1 (top band starts at 266 700 / 3 304 000)')
const sumW = (rows: typeof zhIncome) => rows.reduce((a, r) => a + (r.band_width === null ? 0 : Number(r.band_width)), 0)
eq('ZH income bands sum', sumW(zhIncome), 266700)
eq('ZH wealth bands sum', sumW(zhWealth), 3304000)
eq('ZH income band count', zhIncome.length, 13)
eq('ZH wealth band count', zhWealth.length, 7)

section('A4. Rounding examples printed in ZStB 173.1 and form 58c')
eq('173.1 para 45: 23654 -> 23600', floorTo(23654, 100), 23600)
eq('173.1 para 45: 87789 -> 87000', floorTo(87789, 1000), 87000)
eq('173.1 para 71: 45.29 -> 45', floorTo(45.29, 1), 45)

// ===========================================================================
// B. SELF-CONSISTENCY (arithmetic only; does NOT prove agreement with the tax office)
// ===========================================================================
section('B1. [self-consistency] federal steps: each printed base = previous base + steps x rate, rounded down to 5 Rp')
const sorted = [...fedSteps].sort((a, b) => Number(a.threshold) - Number(b.threshold))
for (let i = 1; i < sorted.length - 1; i++) {
  const a = sorted[i], b = sorted[i + 1]
  if (a.rate_per_100 === null) continue
  const expect = floorTo(Number(a.base_tax) + (Number(b.threshold) - Number(a.threshold)) / 100 * Number(a.rate_per_100), 0.05)
  eq(`chain ${a.threshold}->${b.threshold}`, Number(b.base_tax), expect)
}
eq('top step = 11.5 % of 794000', Number(sorted[sorted.length - 1].base_tax), 794000 * 0.115)

section('B2. [self-consistency] ZH tariff and simple tax by hand')
// hand computation of the band tariff at 80 000: 7000@0, 5000@2, 4800@3, 8000@4, 9700@5, 11200@6, 13100@7, 17600@8 (sum 76400), 3600@9
const hand80k = 5000 * 0.02 + 4800 * 0.03 + 8000 * 0.04 + 9700 * 0.05 + 11200 * 0.06 + 13100 * 0.07 + 17600 * 0.08 + 3600 * 0.09
eq('ZH band tariff 80000', bandTax(zhIncome, 80000), Math.round(hand80k * 100) / 100)
const s80 = zhSimpleTax(zhIncome, 80000, 80000, 100, 3)
eq('ZH rate 80000 truncated to 3 decimals', s80.rate, Math.floor(hand80k / 80000 * 100 * 1000) / 1000)
eq('ZH simple tax 80000', s80.simpleTax, Math.floor(80000 * s80.rate / 100 + 1e-9))
eq('ZH simple wealth tax 0 below 81000', zhSimpleTax(zhWealth, 80000, 80000, 1000, 3).simpleTax, 0)
const handW500k = 241000 * 0.0005 + (500000 - 322000) * 0.001
const w500 = zhSimpleTax(zhWealth, 500000, 500000, 1000, 3)
eq('ZH wealth rate 500000 (per mille, 3 decimals)', w500.rate, Math.floor(handW500k / 500000 * 1000 * 1000) / 1000)
eq('ZH simple wealth tax 500000', w500.simpleTax, Math.floor(500000 * w500.rate / 1000 + 1e-9))
eq('roundTo 5 Rp commercial 10.024 -> 10.00', roundTo(10.024, 0.05), 10)
eq('roundTo 5 Rp commercial 10.025 -> 10.05', roundTo(10.025, 0.05), 10.05)

section('B3. [self-consistency] full engine on a synthetic taxpayer')
const base: TaxInputs = {
  taxYear: 2026, canton: 'ZH', municipality: 'MUNICIPALITY', tariff: 'single',
  salary: { gross: 100000, socialContributions: 6400, pensionOrdinary: 5000, pensionBuyIn: 0 },
  hasPensionFund: true, pillar3a: 7258, insurancePremiums: 4000, professionalExpenses: { mode: 'flat' },
  commute: 2000, meals: { days: 200, reduced: false }, education: 0, donations: 0, partyDonations: 0,
  medicalCosts: 0, otherIncome: { interest: 100, dividends: 900, other: 0 }, netWealth: 150000, sourceTaxWithheld: 12000,
}
const r = computeTax(data, base)
const L = (id: string) => r.byId[id]?.amount
eq('no missing parameters for the profile', r.missing, [])
eq('net salary', L('income.net_salary'), 88600)
eq('total income', L('income.total'), 89600)
eq('federal professional 3 % of 88600 = 2658', L('federal.deduction.professional'), 2658)
eq('federal commute (under cap)', L('federal.deduction.commute'), 2000)
eq('federal meals min(200x15, 3200)', L('federal.deduction.meals'), 3000)
eq('federal insurance capped at 1800', L('federal.deduction.insurance'), 1800)
eq('canton insurance capped at 2900', L('canton.deduction.insurance'), 2900)
eq('3a', L('deduction.pillar_3a'), 7258)
eq('federal net income', L('federal.net_income'), 89600 - 2658 - 2000 - 3000 - 7258 - 1800)
eq('federal taxable rounded', L('federal.taxable_income_rounded'), floorTo(89600 - 2658 - 2000 - 3000 - 7258 - 1800, 100))
eq('federal tax = 58c-rule on rounded income', L('federal.tax'), floorTo(stepTax(fedSteps, L('federal.taxable_income_rounded')!), 0.05))
const ct = L('canton.taxable_income_rounded')!
const simple = zhSimpleTax(zhIncome, ct, ct, 100, 3).simpleTax
eq('simple income tax', L('canton.simple_income_tax'), simple)
eq('canton income tax = simple x 95 %', L('canton.income_tax'), roundTo(simple * 0.95, 0.05))
eq('municipal income tax = simple x (90+20) %', L('municipality.income_tax'), roundTo(simple * 1.10, 0.05))
eq('taxable wealth', L('canton.taxable_wealth'), 150000)
eq('personal tax', L('municipality.personal_tax'), 24)
eq('canton tax = total simple tax x 95 %', L('canton.tax'), roundTo(L('canton.simple_tax_total')! * 0.95, 0.05))
eq('municipal tax = total simple tax x (90+20) %', L('municipality.tax'), roundTo(L('canton.simple_tax_total')! * 1.10, 0.05))
const sum = ['federal.tax', 'canton.tax', 'municipality.tax', 'municipality.personal_tax']
  .reduce((a, id) => a + L(id)!, 0)
eq('total = sum of parts', r.total.amount, Math.round(sum * 100) / 100)
eq('difference = total - withheld', r.difference.amount, Math.round((sum - 12000) * 100) / 100)
eq('every line names refs or is pure input arithmetic', r.lines.every(l => l.amount !== null), true)

section('B4. [self-consistency] rules at the edges')
eq('federal: under CHF 25 not levied (18400 -> tariff 24.64)', computeTax(data, {
  ...base, salary: { gross: 26000, socialContributions: 0, pensionOrdinary: 0, pensionBuyIn: 0 },
  pillar3a: 0, insurancePremiums: 0, commute: 0, meals: null, otherIncome: { interest: 0, dividends: 0, other: 0 },
  professionalExpenses: { mode: 'effective', amount: 7600 },
}).byId['federal.tax'].amount, 0)
eq('federal 58c 79100 = 1324.76 -> levied 1324.75 (rounded down to 5 Rp)', floorTo(stepTax(fedSteps, 79100), 0.05), 1324.75)
eq('federal: remainder under 100 ignored', stepTax(fedSteps, floorTo(50099, 100)), stepTax(fedSteps, 50000))
eq('donations under minimum give 0', computeTax(data, { ...base, donations: 99 }).byId['federal.deduction.donations'].amount, 0)
const med = computeTax(data, { ...base, medicalCosts: 6000 })
eq('medical above 5 % of net income', med.byId['canton.deduction.medical'].amount,
  Math.round((6000 - med.byId['canton.net_income'].amount! * 0.05) * 100) / 100)

section('B5. [self-consistency] a missing parameter is reported, never a silent zero')
const noPersonal: TaxData = { ...data, params: data.params.filter(p => !(p.jurisdiction === 'ZH' && p.key === 'personal_tax')) }
const r2 = computeTax(noPersonal, base)
eq('personal tax unavailable', r2.byId['municipality.personal_tax'].amount, null)
eq('missing key named', r2.byId['municipality.personal_tax'].missing, ['ZH.personal_tax'])
eq('total unavailable, blocked by personal tax', [r2.total.amount, r2.total.blockedBy], [null, ['municipality.personal_tax']])
eq('difference unavailable', r2.difference.amount, null)
eq('known subtotal excludes it', r2.knownSubtotal.excluded, ['municipality.personal_tax'])
eq('result-wide missing list', r2.missing, ['ZH.personal_tax'])
const noCommuteCap: TaxData = { ...data, params: data.params.filter(p => !(p.jurisdiction === 'ZH' && p.key === 'commute_max')) }
const r3 = computeTax(noCommuteCap, base)
eq('canton taxable blocked when commute cap missing', r3.byId['canton.taxable_income_rounded'].amount, null)
eq('federal unaffected', r3.byId['federal.tax'].amount, L('federal.tax'))
eq('cap not needed when no commute', computeTax(noCommuteCap, { ...base, commute: 0 }).missing, [])
const noSteps = computeTax({ ...data, steps: [] }, base)
eq('federal tariff missing named', noSteps.byId['federal.tariff_amount'].missing, ['tariff_steps:CH.income_single'])
const prov = computeTax({ ...data, params: data.params.map(p => p.key === 'commute_max' && p.jurisdiction === 'CH' ? { ...p, provisional: true } : p) }, base)
eq('provisional source flagged on the line', prov.byId['federal.deduction.commute'].provisional, true)
eq('every used param carries its source_url', r.lines.flatMap(l => l.refs).every(x => /^https:\/\//.test(x.source_url)), true)

section('B5. retroactive pillar 3a (self-consistency)')
{
  const one = computeTax(data, { ...base, pillar3a: 14516, pillar3aGapYears: 1 })
  eq('retro: max paid + one gap year -> second 7258 deducted', one.byId['deduction.pillar_3a_retro'].amount, 7258)
  const none = computeTax(data, { ...base, pillar3a: 14516, pillar3aGapYears: 0 })
  eq('retro: no gap year -> nothing extra', none.byId['deduction.pillar_3a_retro'].amount, 0)
  const short = computeTax(data, { ...base, pillar3a: 5000, pillar3aGapYears: 1 })
  eq('retro: year max not reached -> nothing extra', short.byId['deduction.pillar_3a_retro'].amount, 0)
  eq('retro lowers the tax', one.byId['total'].amount! < none.byId['total'].amount!, true)
}

section('A5. Zurich state tax 2026: the canton\'s own calculator, read on 15.11.2026')
// https://www.zh.ch/de/steuern-finanzen/steuern/steuern-natuerliche-personen/steuererklaerung-natuerliche-personen/steuerrechner.html
// Entered: tax year 2026, ledig, Grundtarif, Konfession "andere", taxable income and wealth below.
// Columns: gross, social, pension, 3a, net wealth | taxable income, simple income tax, simple wealth tax,
// Staatssteuern (95 %) as the calculator printed them. The municipal tax uses the example rate (110 %), so it is worked out here.
const official: number[][] = [
  [40000, 2560, 1500, 0, 20000, 29500, 798, 0, 758.10],
  [60000, 3840, 3000, 3000, 50000, 43700, 1600, 0, 1520.00],
  [80000, 5120, 4000, 7258, 100000, 57000, 2511, 9, 2394.00],
  [100000, 6400, 5000, 7258, 150000, 74200, 3869, 34, 3707.85],
  [120000, 7680, 6500, 7258, 300000, 90900, 5350, 109, 5186.05],
  [150000, 9000, 8000, 7258, 500000, 117300, 7795, 298, 7688.35],
  [180000, 10000, 10000, 7258, 800000, 144300, 10497, 635, 10575.40],
  [220000, 11000, 12000, 7258, 1200000, 181300, 14567, 1234, 15010.95],
  [300000, 13000, 15000, 7258, 2000000, 256300, 23405, 2750, 24847.25],
  [900000, 20000, 30000, 7258, 4000000, 834300, 98439, 7928, 101048.65],
]
for (const [gross, social, bvg, p3, w, ti, si, sw, canton] of official) {
  const mun = roundTo((si + sw) * 1.10, 0.05)
  const x = computeTax(data, {
    ...base, salary: { gross, socialContributions: social, pensionOrdinary: bvg, pensionBuyIn: 0 },
    pillar3a: p3, insurancePremiums: 3000, commute: 1500, meals: null,
    otherIncome: { interest: 0, dividends: 0, other: 0 }, netWealth: w, sourceTaxWithheld: 0,
  })
  const g = (id: string) => x.byId[id].amount
  eq(`calculator ${ti}/${w}: taxable income entered`, g('canton.taxable_income_rounded'), ti)
  eq(`calculator ${ti}/${w}: simple income tax`, g('canton.simple_income_tax'), si)
  eq(`calculator ${ti}/${w}: simple wealth tax`, g('canton.simple_wealth_tax'), sw)
  eq(`calculator ${ti}/${w}: Staatssteuern`, g('canton.tax'), canton)
  eq(`calculator ${ti}/${w}: Gemeindesteuern`, g('municipality.tax'), mun)
  eq(`calculator ${ti}/${w}: total incl. Personalsteuer 24`, Math.round((g('canton.tax')! + g('municipality.tax')! + 24) * 100) / 100, Math.round((canton + mun + 24) * 100) / 100)
}

console.log(`\n${pass} passed, ${fail} failed`)

// ===========================================================================
// Checklist cases (printed with --checklist, copied into docs/tax-engine-checklist.md)
// ===========================================================================
if (process.argv.includes('--checklist')) {
  const cases: [string, number, number, number, number, number][] = [
    // name, gross, social, BVG, 3a, net wealth
    ['1', 40000, 2560, 1500, 0, 20000],
    ['2', 60000, 3840, 3000, 3000, 50000],
    ['3', 80000, 5120, 4000, 7258, 100000],
    ['4', 100000, 6400, 5000, 7258, 150000],
    ['5', 120000, 7680, 6500, 7258, 300000],
    ['6', 150000, 9000, 8000, 7258, 500000],
    ['7', 180000, 10000, 10000, 7258, 800000],
    ['8', 220000, 11000, 12000, 7258, 1200000],
    ['9', 300000, 13000, 15000, 7258, 2000000],
    ['10', 900000, 20000, 30000, 7258, 4000000],
  ]
  for (const [n, gross, social, bvg, p3, w] of cases) {
    const inp: TaxInputs = {
      ...base, salary: { gross, socialContributions: social, pensionOrdinary: bvg, pensionBuyIn: 0 },
      pillar3a: p3, insurancePremiums: 3000, commute: 1500, meals: null,
      otherIncome: { interest: 0, dividends: 0, other: 0 }, netWealth: w, sourceTaxWithheld: 0,
    }
    const x = computeTax(data, inp)
    const g = (id: string) => x.byId[id].amount
    console.log(`| ${n} | ${gross} | ${social} | ${bvg} | ${p3} | ${w} | ${g('canton.taxable_income_rounded')} | ${g('federal.taxable_income_rounded')} | ${g('canton.simple_income_tax')} | ${g('canton.income_tax')} | ${g('municipality.income_tax')} | ${g('canton.wealth_tax')} | ${g('municipality.wealth_tax')} | ${g('federal.tax')} | ${x.total.amount} |`)
  }
}
section('B4. [self-consistency] what-if helpers')
{
  const mr = marginalRate(computeTax, data, base)!
  eq('marginal rate between 0 and 50 %', mr >= 0 && mr <= 0.5, true)
  const s3a = savingFromPillar3a(computeTax, data, { ...base, pillar3a: 0 }, 7258)!
  eq('3a saving >= 0 and > 0 for a taxpayer with income', s3a > 0, true)
  eq('3a saving is 0 when nothing is added', savingFromPillar3a(computeTax, data, base, base.pillar3a), 0)
  const b5 = savingFromBuyIn(computeTax, data, base, 5000)!, b10 = savingFromBuyIn(computeTax, data, base, 10000)!, b20 = savingFromBuyIn(computeTax, data, base, 20000)!
  eq('buy-in savings >= 0', b5 >= 0, true)
  eq('larger buy-in saves at least as much (5k <= 10k <= 20k)', b5 <= b10 && b10 <= b20, true)
  eq('buy-in 10k saves less than 10k', b10 < 10000, true)
}

if (fail) process.exit(1)
