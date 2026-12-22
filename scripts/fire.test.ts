// FIRE model tests. Run: npm run test:fire   (Node >= 22.18, type stripping)
import { fire, yearsToGoal, SCENARIOS } from '../src/lib/fire.ts'

let pass = 0
let fail = 0
function eq(name: string, got: unknown, want: unknown, tol = 1e-9) {
  const ok = typeof want === 'number' && typeof got === 'number' ? Math.abs(got - want) < tol : JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++
  else { fail++; console.log(`  FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }
}
const base = { yearlySpending: 30000, spendingFactor: 1, withdrawalRatePct: 3.5, wealth: 100000, yearlySavings: 20000, yearlyIncome: 60000, ivafePct: null, incomeTaxPct: null }

console.log('FIRE number')
eq('plain = spending / rate', fire(base).plain, 30000 / 0.035)
eq('number without tax = plain', fire(base).number, 30000 / 0.035)
eq('factor scales the target', fire({ ...base, spendingFactor: 0.8 }).target, 24000)
const withIvafe = fire({ ...base, ivafePct: 0.2 })
eq('ivafe gross-up', withIvafe.number, 30000 / (0.035 - 0.002))
eq('ivafe flag', withIvafe.ivafeIncluded, true)
eq('net withdrawal covers spending', withIvafe.number! * 0.035 - withIvafe.number! * 0.002, 30000, 1e-6)
const taxed = fire({ ...base, ivafePct: 0.2, incomeTaxPct: 26, gainShare: 0.5 })
eq('tax gross-up', taxed.number, 30000 / (0.035 * (1 - 0.13) - 0.002))
eq('tax flag', taxed.taxIncluded, true)
eq('rates eating everything -> null', fire({ ...base, withdrawalRatePct: 1, ivafePct: 1 }).number, null)
eq('zero spending -> null', fire({ ...base, yearlySpending: 0 }).number, null)

console.log('Progress and savings rate')
eq('progress', fire(base).progress, 100000 / (30000 / 0.035))
eq('savings rate', fire(base).savingsRate, 20000 / 60000)
eq('no income -> null savings rate', fire({ ...base, yearlyIncome: 0 }).savingsRate, null)

console.log('Years to goal')
eq('already there', yearsToGoal(200, 0, 100, 0.04), 0)
// 0 % real return: linear
eq('r=0 linear', yearsToGoal(0, 10, 100, 0), 10)
// closed form against a year-by-year simulation
function sim(w: number, s: number, goal: number, r: number) { let n = 0; while (w < goal && n < 200) { w = w * (1 + r) + s; n++ } return n }
for (const r of SCENARIOS) {
  const y = yearsToGoal(100000, 20000, 857142.857, r)!
  const n = sim(100000, 20000, 857142.857, r)
  eq(`closed form r=${r} within the simulated year`, y > n - 1 && y <= n, true)
}
eq('no savings, no growth possible -> null', yearsToGoal(100, -50, 1000, 0.02), null)
eq('negative savings but growth wins', yearsToGoal(1000, -10, 2000, 0.04)! > 0, true)
eq('too far -> null', yearsToGoal(1, 1, 1e12, 0.02), null)
const sc = fire(base).scenarios
eq('three scenarios', sc.map(s => s.real), [0.02, 0.04, 0.06])
eq('higher return, fewer years', sc[0].years! > sc[1].years! && sc[1].years! > sc[2].years!, true)

// reserve counted at zero return
{
  const a = fire(base), b = fire({ ...base, idleWealth: 30000 })
  eq('reserve raises progress', b.progress! > a.progress!, true)
  eq('reserve shortens the years', b.scenarios[1].years! < a.scenarios[1].years!, true)
  eq('reserve counts like money that does not grow', b.scenarios[1].years, yearsToGoal(base.wealth, base.yearlySavings, b.number! - 30000, SCENARIOS[1]))
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
