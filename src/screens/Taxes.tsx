import { useEffect, useMemo, useState } from 'react'
import Info from '../components/Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import { money } from '../lib/format'
import { computeTax } from '../lib/tax/engine'
import { loadTaxData } from '../lib/tax/load'
import type { TaxData, TaxInputs, TaxResult } from '../lib/tax/types'

interface Asset { id: string; name: string; kind: string; chf: number; taxable: boolean }

/** the first tax year with a Swiss tax return; earlier years were taxed at source only */
const FIRST_TAX_YEAR = 2026

/** figures read from the documents (salary certificate first), stored in tax_years.inputs; nothing is typed in the app */
type TaxFigures = {
  grossSalary?: number; socialContributions?: number; pensionOrdinary?: number; pensionBuyIn?: number
  sourceTaxWithheld?: number; insurancePremiums?: number; commute?: number; mealDays?: number
  education?: number; donations?: number; medicalCosts?: number
}
type DocState = boolean | { received?: string }
type TaxInputsJson = TaxFigures & { docs?: Record<string, DocState>; basis?: string }

const DOCS: { key: string; label: string }[] = [
  { key: 'salary', label: 'Salary certificate' },
  { key: 'pension', label: 'Pension fund certificate' },
  { key: 'p3a', label: 'Pillar 3a statement' },
  { key: 'health', label: 'Health insurance statement' },
  { key: 'bank', label: 'Bank year-end statements' },
  { key: 'ibkr', label: 'IBKR annual report' },
]
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const docStatus = (d: DocState | undefined, year: number): { text: string; done: boolean } => {
  if (d && typeof d === 'object' && d.received) return { text: `Received ${dayFmt.format(new Date(d.received + 'T12:00:00'))}`, done: true }
  if (d === true) return { text: 'Received', done: true }
  return { text: `Expected Jan–Feb ${year + 1}`, done: false }
}

/** same rule as take_tax_year_snapshot (0043): pension, pillar 3a and locked money are not taxable wealth here */
const isThreeA = (name: string) => /(^|[^a-z0-9])3a([^a-z0-9]|$)/i.test(name)
/** deduction lines shown in the taxable income breakdown (cantonal values) */
const DEDUCTIONS: [string, string][] = [
  ['deduction.pillar_3a', 'Pillar 3a'],
  ['deduction.pillar_3a_retro', 'Pillar 3a, past years'],
  ['deduction.pension_buy_in', 'Pension fund buy-in'],
  ['canton.deduction.professional', 'Work expenses (flat 3 %)'],
  ['canton.deduction.commute', 'Commute'],
  ['canton.deduction.meals', 'Meals away from home'],
  ['canton.deduction.insurance', 'Insurance premiums'],
  ['canton.deduction.education', 'Training'],
  ['canton.deduction.party_donations', 'Party donations'],
  ['canton.deduction.medical', 'Medical costs'],
  ['canton.deduction.donations', 'Donations'],
]
const chf = (v: number | null | undefined, round = false) => v == null ? '–' : money(v, 'CHF', { round })

/** Taxes: estimate, wealth on 31 Dec, investment income, pillar 3a and the document checklist for one tax year (always CHF). */
export default function Taxes({ switcher }: { switcher: React.ReactNode }) {
  const { categories, accounts, version } = useStore()
  const thisYear = Math.max(FIRST_TAX_YEAR, new Date().getFullYear())
  // until the return is filed (due 31 March) the year being worked on is the one just ended
  const [year, setYear] = useState(() => new Date().getMonth() < 3 ? Math.max(FIRST_TAX_YEAR, thisYear - 1) : thisYear)
  const years = useMemo(() => Array.from({ length: thisYear - FIRST_TAX_YEAR + 1 }, (_, i) => FIRST_TAX_YEAR + i), [thisYear])

  const [inputs, setInputs] = useState<TaxInputsJson>({})
  const [taxData, setTaxData] = useState<TaxData | null>(null)
  const [assets, setAssets] = useState<Asset[] | null>(null)
  const [frozen, setFrozen] = useState(false)
  const [invest, setInvest] = useState<{ dividends: number; interest: number; other: number } | null>(null)
  const [paid3a, setPaid3a] = useState<number | null>(null)
  const [gap3a, setGap3a] = useState(0)
  const [showAssets, setShowAssets] = useState(false)
  const [showIncome, setShowIncome] = useState(false)

  const investCat = categories.find(c => c.type === 'income' && c.name.trim().toLowerCase() === 'investments')?.id
  const threeA = useMemo(() => accounts.filter(a => a.kind === 'pension' && isThreeA(a.name)).map(a => a.id), [accounts])

  // everything for the year; each part stays empty when it can't be read (offline without a copy)
  useEffect(() => {
    let live = true
    setInputs({}); setTaxData(null); setAssets(null); setInvest(null); setPaid3a(null)
    const from = `${year}-01-01`, to = `${year}-12-31`
    ;(async () => {
      try {
        const ty = await supabase.from('tax_years').select('inputs').eq('tax_year', year).maybeSingle()
        if (live && ty.data?.inputs) setInputs(ty.data.inputs as TaxInputsJson)
      } catch { /* offline */ }
      try { const d = await loadTaxData(year); if (live) setTaxData(d) } catch { /* offline */ }
      try {
        const snap = await supabase.from('tax_year_assets').select('account_id,name,kind,value_chf,taxable').eq('tax_year', year)
        if (snap.error) throw snap.error
        if (snap.data?.length) {
          if (live) { setFrozen(true); setAssets(snap.data.map(r => ({ id: r.account_id, name: r.name, kind: r.kind, chf: Number(r.value_chf ?? 0), taxable: r.taxable }))) }
        } else {
          const lv = await supabase.from('account_values').select('id,name,kind,value_chf,locked_chf').eq('archived', false).order('sort_order').order('name')
          if (lv.error) throw lv.error
          if (live) {
            setFrozen(false)
            setAssets((lv.data ?? []).map(r => ({
              id: r.id, name: r.name, kind: r.kind, chf: Number(r.value_chf ?? 0) + Number(r.locked_chf ?? 0),
              taxable: !(r.kind === 'pension' || isThreeA(r.name) || Number(r.locked_chf ?? 0) > 0),
            })))
          }
        }
      } catch { /* offline */ }
      try {
        if (investCat) {
          const tx = await supabase.from('transactions').select('note,amount_chf')
            .eq('type', 'income').eq('status', 'confirmed').eq('category_id', investCat).gte('date', from).lte('date', to)
          if (tx.error) throw tx.error
          const g = { dividends: 0, interest: 0, other: 0 }
          for (const r of tx.data ?? []) {
            const n = (r.note ?? '').toLowerCase(), v = Number(r.amount_chf ?? 0)
            if (/dividend|dividendo|\bdiv\b/.test(n)) g.dividends += v
            else if (/interest|interessi|zins/.test(n)) g.interest += v
            else g.other += v
          }
          if (live) setInvest(g)
        }
      } catch { /* offline */ }
      try {
        let sum = 0
        if (threeA.length) {
          const tr = await supabase.from('transfers').select('date,amount,currency').in('to_account', threeA).gte('date', from).lte('date', to)
          if (tr.error) throw tr.error
          for (const r of tr.data ?? []) {
            if (r.currency === 'CHF') sum += Number(r.amount)
            else {
              const c = await supabase.rpc('convert', { p_amount: Number(r.amount), p_cur: r.currency, p_to: 'CHF', p_date: r.date })
              if (!c.error && c.data != null) sum += Number(c.data)
            }
          }
        }
        if (live) setPaid3a(sum)
        // years since 2025 with nothing paid into 3a: they can be filled in retroactively (from 2026)
        let gaps = 0
        if (threeA.length && year > 2025) {
          const prev = await supabase.from('transfers').select('date').in('to_account', threeA).gte('date', '2025-01-01').lt('date', `${year}-01-01`)
          if (!prev.error) {
            const paidYears = new Set((prev.data ?? []).map(r => String(r.date).slice(0, 4)))
            for (let y = 2025; y < year; y++) if (!paidYears.has(String(y))) gaps++
          }
        }
        if (live) setGap3a(gaps)
      } catch { /* offline */ }
    })()
    return () => { live = false }
  }, [year, investCat, threeA, version])

  const taxableWealth = (assets ?? []).filter(a => a.taxable).reduce((s, a) => s + a.chf, 0)
  const max3a = useMemo(() => {
    const p = taxData?.params.find(r => r.jurisdiction === 'CH' && r.key === 'pillar_3a_max_with_pension_fund')
    return p ? Number(p.value) : null
  }, [taxData])

  const hasFigures = Number(inputs.grossSalary ?? 0) > 0
  const taxInputs = useMemo<TaxInputs | null>(() => {
    if (!taxData || !hasFigures) return null
    const n = (v?: number) => Number(v ?? 0)
    const ti: TaxInputs = {
      taxYear: year, canton: 'ZH', municipality: 'MUNICIPALITY', tariff: 'single',
      salary: { gross: n(inputs.grossSalary), socialContributions: n(inputs.socialContributions), pensionOrdinary: n(inputs.pensionOrdinary), pensionBuyIn: n(inputs.pensionBuyIn) },
      hasPensionFund: true,
      pillar3a: paid3a ?? 0, pillar3aGapYears: gap3a,
      insurancePremiums: n(inputs.insurancePremiums),
      professionalExpenses: { mode: 'flat' },
      commute: n(inputs.commute),
      meals: n(inputs.mealDays) > 0 ? { days: n(inputs.mealDays), reduced: false } : null,
      education: n(inputs.education), donations: n(inputs.donations), partyDonations: 0, medicalCosts: n(inputs.medicalCosts),
      otherIncome: { interest: invest?.interest ?? 0, dividends: invest?.dividends ?? 0, other: invest?.other ?? 0 },
      netWealth: taxableWealth,
      sourceTaxWithheld: n(inputs.sourceTaxWithheld),
    }
    return ti
  }, [taxData, inputs, year, paid3a, gap3a, invest, taxableWealth, hasFigures])
  const result = useMemo<TaxResult | null>(() => {
    if (!taxData || !taxInputs) return null
    try { return computeTax(taxData, taxInputs) } catch { return null }
  }, [taxData, taxInputs])


  const diff = result?.difference.amount ?? null
  const investTotal = invest ? invest.dividends + invest.interest + invest.other : 0
  const docs = inputs.docs ?? {}

  return (
    <main className="screen wide wider">
      <header className="top">
        <h1 className="display month-title">{year} <span className="year">Taxes</span></h1>
        {/* same place and size as the currency switch of the other two reports, so the tabs below don't move */}
        <div className="seg" aria-label="Tax amounts are always in CHF"><button type="button" aria-checked="true" disabled>CHF</button></div>
      </header>
      {switcher}
      {years.length > 1 && (
        <div className="year-chips" role="radiogroup" aria-label="Tax year">
          {years.map(y => (
            <button key={y} type="button" role="radio" aria-checked={y === year} onClick={() => setYear(y)}>{y}</button>
          ))}
        </div>
      )}

      <section className="block">
        <h2 className="block-title">Estimate {year} <Info>Estimate. The tax assessment is what counts. The figures come from your documents: nothing is typed here.</Info>
</h2>
        {hasFigures && inputs.basis && <p className="tax-basis">{inputs.basis}</p>}
        <ul className="card wi-list">
          {!hasFigures && <li><div className="wi-row static"><span className="wi-name muted">Waiting for the salary certificate</span></div></li>}
          {hasFigures && !result && <li><div className="wi-row static"><span className="wi-name muted">{taxData ? 'Not available for this year' : 'Loading…'}</span></div></li>}
          {hasFigures && result && result.missing.length > 0 && (
            <li><div className="wi-row static"><span className="wi-name muted">Not available for this year</span></div></li>
          )}
          {hasFigures && result && result.missing.length === 0 && (() => {
            const L = (id: string) => result.byId[id]?.amount ?? null
            const sf = (id: string) => (result.byId[id]?.refs ?? []).filter(r => r.kind === 'param' && r.key.startsWith('steuerfuss')).map(r => r.value ?? 0)
            const sfCanton = sf('canton.tax').reduce((x, y) => x + y, 0)
            const sfMun = sf('municipality.tax')
            const simple = L('canton.simple_tax_total')
            const taxInc = L('canton.taxable_income_rounded')
            const fedInc = L('federal.taxable_income_rounded')
            const fed = L('federal.tax')
            const total = result.total.amount
            const wealthFree = taxData?.tariffs.find(t => t.tax_year === year && t.jurisdiction === 'ZH' && t.tariff === 'wealth_single' && Number(t.rate) === 0)?.band_width
            const pct = (a: number | null, b: number | null) => a == null || !b ? '–' : `${(a / b * 100).toFixed(1)} %`
            const deductions = DEDUCTIONS.map(([id, label]) => [label, L(id)] as [string, number | null]).filter(([, v]) => (v ?? 0) > 0)
            const row = (label: string, v: number | null | undefined, sub?: string, cls?: string, info?: string) => (
              <li key={label} className={cls}>
                <div className="wi-row static"><span className="wi-name">{info ? <span className="tax-label">{label} <Info>{info}</Info></span> : label}{sub && <small>{sub}</small>}</span><span className="wi-val">{chf(v)}</span></div>
              </li>
            )
            return (
              <>
                <li className="tax-head"><button type="button" className="wi-row" aria-expanded={showIncome} onClick={() => setShowIncome(v => !v)}>
                  <span className="wi-name">Taxable income<small>{showIncome ? 'hide calculation' : 'income − deductions · show calculation'}</small></span>
                  <span className="wi-val">{chf(taxInc)} <span className={`tax-chev ${showIncome ? 'open' : ''}`} aria-hidden="true">›</span></span></button></li>
                {showIncome && (
                  <>
                    {row('Net salary', L('income.net_salary'), 'gross − social contributions − pension fund', 'tax-sub')}
                    {(L('income.other') ?? 0) > 0 && row('Investment income', L('income.other'), 'interest and dividends', 'tax-sub')}
                    {deductions.map(([label, v]) => row(label, v == null ? null : -v,
                      label === 'Insurance premiums' && Number(inputs.insurancePremiums ?? 0) > (v ?? 0) ? `you paid ${chf(Number(inputs.insurancePremiums))}, this is the maximum` : undefined, 'tax-sub'))}
                    {fedInc != null && fedInc !== taxInc && row('Federal taxable income', fedInc, 'different limits for some deductions', 'tax-sub')}
                  </>
                )}
                {row('Taxable wealth', L('canton.taxable_wealth'), 'from Wealth on 31 Dec')}
                {row('State tax', L('canton.tax'), `basic tax ${chf(simple)} × ${sfCanton} %`, undefined,
                  `The basic tax is the Zurich tariff, before the canton and the municipality apply their percentage. ` +
                  `Income: ${chf(taxInc)} taxed in bands from 0 % to 13 % = ${chf(L('canton.simple_income_tax'))} (average ${pct(L('canton.simple_income_tax'), taxInc)}). ` +
                  `Wealth: ${chf(L('canton.taxable_wealth'))}, the first ${chf(wealthFree == null ? null : Number(wealthFree), true)} tax-free = ${chf(L('canton.simple_wealth_tax'))}. ` +
                  `Together ${chf(simple)}.`)}
                {row('Municipal tax', L('municipality.tax'), `basic tax × ${sfMun.reduce((x, y) => x + y, 0)} %${sfMun.length === 2 ? ` (municipality ${sfMun[0]} % + school ${sfMun[1]} %)` : ''}`)}
                {row('Federal tax', fed, `federal tariff on ${chf(fedInc)} · ${pct(fed, fedInc)} average`)}
                {row('Personal tax', L('municipality.personal_tax'), 'flat, per person')}
                {row('Total', total, `${pct(total, taxInc)} of taxable income`, 'tax-total')}
                {row('Source tax withheld', L('source_tax_withheld'), 'already taken from your payslips')}
                {row(diff != null && diff < 0 ? 'Refund expected' : 'Still to pay', diff == null ? null : Math.abs(diff),
                  diff != null && diff < 0 ? 'source tax withheld − total tax' : 'total tax − source tax withheld', 'tax-total')}
              </>
            )
          })()}
        </ul>
      </section>

      <section className="block">
        <h2 className="block-title">Wealth on 31 Dec <Info>Value of each account in CHF. Pension fund, pillar 3a and locked pension money are not taxable wealth, so they are left out of the total.
          The year is frozen automatically on 1 January; until then these are live values.</Info>
</h2>
        {assets && !assets.length && <p className="empty">No accounts yet.</p>}
        {assets && assets.length > 0 && (
          <div className="acc-group">
            <ul className="acc-list">
              <li className="tax-total tax-head"><button type="button" className="wi-row tax-asset" aria-expanded={showAssets} onClick={() => setShowAssets(v => !v)}>
                <span className="wi-name">Taxable wealth<small>{frozen ? 'fixed on 31 Dec' : 'live · fixed on 31 Dec'} · {showAssets ? 'hide accounts' : `show ${assets.length} accounts`}</small></span>
                <span className="wi-val">{chf(taxableWealth, true)} <span className={`tax-chev ${showAssets ? 'open' : ''}`} aria-hidden="true">›</span></span></button></li>
              {showAssets && assets.map(a => (
                <li key={a.id}>
                  <div className={`wi-row static tax-asset ${a.taxable ? '' : 'tax-off'}`}>
                    <span className="wi-name">{a.name}{!a.taxable && <small>not taxable</small>}</span>
                    <span className="wi-val">{chf(a.chf, true)}</span>
                  </div>
                </li>
              ))}

            </ul>
          </div>
        )}
      </section>

      <section className="block">
        <h2 className="block-title">Investment income <Info>Income in the “Investments” category in {year}, in CHF, sorted by its note: dividends, interest or other.</Info></h2>
        {invest && investTotal === 0 && <p className="empty">No investment income recorded in {year}.</p>}
        {invest && investTotal !== 0 && (
          <ul className="card wi-list">
            {([['Dividends', invest.dividends], ['Interest', invest.interest], ['Other', invest.other]] as [string, number][]).map(([l, v]) => (
              <li key={l}><div className="wi-row static"><span className="wi-name">{l}</span><span className="wi-val">{chf(v)}</span></div></li>
            ))}
            <li className="tax-total"><div className="wi-row static"><span className="wi-name">Total</span><span className="wi-val">{chf(investTotal)}</span></div></li>
          </ul>
        )}
      </section>

      <section className="block">
        <h2 className="block-title">Pillar 3a <Info>Transfers in {year} into your pillar 3a account. The maximum is for people with a pension fund.</Info></h2>
        {paid3a != null && (
          <ul className="card wi-list">
            <li><div className="wi-row static"><span className="wi-name">Paid in</span><span className="wi-val">{chf(paid3a)}</span></div></li>
            <li><div className="wi-row static"><span className="wi-name">Yearly maximum</span><span className="wi-val">{chf(max3a)}</span></div></li>
            <li className="tax-total"><div className="wi-row static"><span className="wi-name">Room left{gap3a > 0 && <small>incl. {gap3a} past year{gap3a > 1 ? 's' : ''} to fill in</small>}</span><span className="wi-val">{chf(max3a == null ? null : Math.max(0, max3a * (1 + gap3a) - paid3a))}</span></div></li>
          </ul>
        )}
      </section>


      <section className="block">
        <h2 className="block-title">Documents <Info>Send each document to Claude in the franco project, like a statement: the figures are read from it, the estimate fills in and the document is marked as received.</Info></h2>
        <ul className="card wi-list">
          {DOCS.map(d => {
            const st = docStatus(docs[d.key], year)
            return (
              <li key={d.key}><div className={`wi-row static ${st.done ? '' : 'tax-off'}`}>
                <span className="wi-name">{d.label}</span><span className="wi-val">{st.text}</span>
              </div></li>
            )
          })}
          <li className="tax-total"><div className="wi-row static"><span className="wi-name">Tax return due</span><span className="wi-val">31 Mar {year + 1}</span></div></li>
        </ul>
      </section>
    </main>
  )
}
