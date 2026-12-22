// Tests of the "Coming up" and subscription radar helpers. Run: npm run test:extras   (Node >= 22.18, type stripping)
import { deadlines, nextYearlyDue, type DueRule } from '../src/lib/deadlines.ts'
import { radar, normPayee, type RadarTx, type RadarRule } from '../src/lib/radar.ts'

let pass = 0
let fail = 0
function eq(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else { fail++; console.log(`  FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }
}

console.log('Deadlines')
const yearly: DueRule = { type: 'expense', amount: 300, currency: 'CHF', payee: 'Insurance', frequency: 'yearly', start_date: '2024-12-15', end_date: null, active: true }
eq('next yearly due', nextYearlyDue(yearly, '2026-11-16'), '2026-12-15')
eq('after the day: next year', nextYearlyDue(yearly, '2026-12-16'), '2027-12-15')
eq('paid until covers it', nextYearlyDue({ ...yearly, paid_until: '2027-01-31' }, '2026-11-16'), null)
eq('ended', nextYearlyDue({ ...yearly, end_date: '2026-06-01' }, '2026-11-16'), null)
eq('paused', nextYearlyDue({ ...yearly, active: false }, '2026-11-16'), null)
eq('monthly is not yearly', nextYearlyDue({ ...yearly, frequency: 'monthly' }, '2026-11-16'), null)
eq('spread counts as yearly', nextYearlyDue({ ...yearly, frequency: 'monthly', spread: true }, '2026-11-16'), '2026-12-15')
eq('29 Feb start', nextYearlyDue({ ...yearly, start_date: '2024-02-29' }, '2026-02-01'), '2026-02-28')

const base = { today: '2026-11-16', rules: [yearly], taxYears: [{ tax_year: 2026, status: 'open' }], tokenDaysLeft: null, ibkrAlertShown: false }
eq('one rule row', deadlines(base).map(d => [d.label, d.days]), [['Insurance due', 29]])
eq('out of window hidden', deadlines({ ...base, rules: [{ ...yearly, start_date: '2024-03-01' }] }), [])
eq('tax hidden before February', deadlines({ ...base, rules: [] }), [])
const feb = deadlines({ ...base, today: '2027-02-01', rules: [] })
eq('tax from February', feb.map(d => [d.label, d.date]), [['Tax return due', '2027-03-31']])
eq('tax filed: hidden', deadlines({ ...base, today: '2027-02-10', rules: [], taxYears: [{ tax_year: 2026, status: 'filed' }] }), [])
eq('no tax year, too early', deadlines({ ...base, today: '2026-02-05', rules: [], taxYears: [] }), [])
eq('ibkr token shown', deadlines({ ...base, rules: [], tokenDaysLeft: 40 }).map(d => [d.label, d.days]), [['IBKR token expires', 40]])
eq('ibkr hidden when alert shows', deadlines({ ...base, rules: [], tokenDaysLeft: 20, ibkrAlertShown: true }), [])
eq('ibkr beyond 45 days', deadlines({ ...base, rules: [], tokenDaysLeft: 46 }), [])
const many = Array.from({ length: 6 }, (_, i) => ({ ...yearly, payee: `R${i}`, start_date: `2024-12-${String(10 + i).padStart(2, '0')}` }))
eq('max 4 rows, soonest first', deadlines({ ...base, rules: many }).map(d => d.label), ['R0 due', 'R1 due', 'R2 due', 'R3 due'])

console.log('Radar')
eq('payee normalised', normPayee('Netflix.com 1234 ZÜRICH'), 'netflix com zurich')
const tx = (date: string, payee: string, amount: number, extra: Partial<RadarTx> = {}): RadarTx =>
  ({ date, type: 'expense', status: 'confirmed', payee, amount, currency: 'CHF', recurring_id: null, ...extra })
const steady = [tx('2026-08-12', 'Spotify', 12.9), tx('2026-09-12', 'Spotify', 12.9), tx('2026-10-12', 'Spotify', 13)]
eq('new regular charge', radar(steady, [], '2026-11-16'), [{ kind: 'new', name: 'Spotify', amount: 13, currency: 'CHF' }])
eq('a month missing', radar(steady.slice(1), [], '2026-11-16'), [])
eq('amounts vary: groceries-like', radar([tx('2026-08-12', 'Migros', 40), tx('2026-09-12', 'Migros', 95), tx('2026-10-12', 'Migros', 60)], [], '2026-11-16'), [])
eq('two charges in a month', radar([...steady, tx('2026-10-20', 'Spotify', 13)], [], '2026-11-16'), [])
eq('linked to a rule', radar(steady.map(t => ({ ...t, recurring_id: 'r1' })), [], '2026-11-16'), [])
const rule: RadarRule = { id: 'r1', type: 'expense', payee: 'Spotify', amount: 12.9, currency: 'CHF', active: true }
eq('payee has a rule', radar(steady, [rule], '2026-11-16'), [])
eq('planned does not count', radar(steady.map(t => ({ ...t, status: 'planned' })), [], '2026-11-16'), [])
eq('price up', radar([tx('2026-10-12', 'Spotify', 14, { recurring_id: 'r1' })], [rule], '2026-11-16'), [{ kind: 'up', name: 'Spotify', from: 12.9, to: 14, currency: 'CHF' }])
eq('within 5 %', radar([tx('2026-10-12', 'Spotify', 13.4, { recurring_id: 'r1' })], [rule], '2026-11-16'), [])
eq('uses the last charge', radar([tx('2026-09-12', 'Spotify', 16, { recurring_id: 'r1' }), tx('2026-10-12', 'Spotify', 12.9, { recurring_id: 'r1' })], [rule], '2026-11-16'), [])
eq('spread rule compares 1/12', radar([tx('2026-10-01', 'Hosting', 10, { recurring_id: 'r2' })], [{ ...rule, id: 'r2', payee: 'Hosting', amount: 120, spread: true }], '2026-11-16'), [])

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
