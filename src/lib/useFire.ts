import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { useStore } from './store'
import { monthKey } from './format'
import type { AccountValue } from './types'
import { fire } from './fire'
import { stepTax } from './tax/engine'
import type { TaxTariffStepRow } from './tax/types'

export interface FireSettings { rate: number; factor: number; gain: number }
const DEFAULTS: FireSettings = { rate: 3.5, factor: 1, gain: 50 }

/**
 * Everything the financial-independence card and its detail need, in the display
 * currency: spending and savings of the last 12 full months (as the reserve on Home),
 * liquid investable wealth, pension money apart, the Italian tax rows from tax_params.
 */
export function useFire() {
  const { currency, version, summaries, session } = useStore()
  const C = currency === 'CHF' ? 'chf' : 'eur'
  const [accounts, setAccounts] = useState<AccountValue[] | null>(null)
  const [settings, setSettings] = useState<FireSettings>(DEFAULTS)
  const [reserveMonths, setReserveMonths] = useState(12)
  const [ivafe, setIvafe] = useState<number | null>(null)
  const [incomeTax, setIncomeTax] = useState<number | null>(null)
  // source tax on a 3a payout from abroad: Schwyz (finpension 3a) cantonal rate + a fraction of the federal tariff
  const [src3a, setSrc3a] = useState<{ canton: number; fedFraction: number; steps: TaxTariffStepRow[] } | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('account_values').select('*').eq('archived', false),
      supabase.from('user_settings').select('fire_withdrawal_rate,fire_spending_factor,fire_gain_share,reserve_months').maybeSingle(),
      supabase.from('tax_params').select('key,value').eq('jurisdiction', 'IT').eq('tax_year', 2026),
      supabase.from('tax_params').select('key,value').eq('jurisdiction', 'SZ').eq('tax_year', 2026),
      supabase.from('tax_tariff_steps').select('*').eq('jurisdiction', 'CH').eq('tariff', 'income_single').eq('tax_year', 2026),
    ]).then(([a, s, p, sz, st]) => {
      if (!live) return
      setAccounts((a.data ?? []) as AccountValue[])
      const row = s.data as { fire_withdrawal_rate: number | null; fire_spending_factor: number | null; fire_gain_share: number | null; reserve_months: number | null } | null
      setSettings({
        rate: row?.fire_withdrawal_rate != null ? Number(row.fire_withdrawal_rate) : DEFAULTS.rate,
        factor: row?.fire_spending_factor != null ? Number(row.fire_spending_factor) : DEFAULTS.factor,
        gain: row?.fire_gain_share != null ? Number(row.fire_gain_share) : DEFAULTS.gain,
      })
      if (row?.reserve_months != null) setReserveMonths(Number(row.reserve_months))
      const par = new Map(((p.data ?? []) as { key: string; value: number }[]).map(r => [r.key, Number(r.value)]))
      setIvafe(par.get('ivafe_financial_assets_rate') ?? null)
      setIncomeTax(par.get('financial_income_rate') ?? null)
      const szp = new Map(((sz.data ?? []) as { key: string; value: number }[]).map(r => [r.key, Number(r.value)]))
      const canton = szp.get('capital_source_tax_canton_rate'), frac = szp.get('capital_source_tax_federal_fraction')
      const steps = (st.data ?? []) as TaxTariffStepRow[]
      setSrc3a(canton != null && frac != null && steps.length ? { canton, fedFraction: frac, steps } : null)
    })
    return () => { live = false }
  }, [version])

  const save = useCallback(async (next: FireSettings) => {
    setSettings(next)
    const { error } = await supabase.from('user_settings')
      .upsert({ user_id: session.user.id, fire_withdrawal_rate: next.rate, fire_spending_factor: next.factor, fire_gain_share: next.gain })
    return error?.message ?? null
  }, [session])

  const data = useMemo(() => {
    if (!accounts) return null
    const val = (a: AccountValue) => Number((C === 'chf' ? a.value_chf : a.value_eur) ?? 0)
    const thisMonth = monthKey(new Date())
    const past = summaries.filter(s => monthKey(s.month) < thisMonth).slice(-12)
    const sum = (f: (s: typeof past[number]) => number | null) => past.reduce((t, s) => t + Number(f(s) ?? 0), 0)
    const months = past.length
    // a "usual month" x 12, so a short history still gives a full year
    const yearly = (f: (s: typeof past[number]) => number | null) => months ? (sum(f) / months) * 12 : 0
    const yearlySpending = yearly(s => (C === 'chf' ? s.outcome_chf : s.outcome_eur))
    const yearlyIncome = yearly(s => (C === 'chf' ? s.income_chf : s.income_eur))
    const reserve = (yearlySpending / 12) * reserveMonths
    const invested = accounts.filter(a => a.kind === 'equity' || a.kind === 'crypto').reduce((t, a) => t + val(a), 0)
    const cash = accounts.filter(a => a.kind === 'bank' || a.kind === 'cash').reduce((t, a) => t + val(a), 0)
    // pillar 3a can be paid out when leaving Switzerland for good (BVV 3; also to an EU country, unlike the
    // mandatory pension fund part), so in the Italy scenario it counts. Same 3a rule as the Taxes view.
    const is3a = (a: AccountValue) => a.kind === 'pension' && /(^|[^a-z0-9])3a([^a-z0-9]|$)/i.test(a.name)
    const pillar3aGross = accounts.filter(is3a).reduce((t, a) => t + val(a), 0)
    // paid out from abroad: Swiss source tax at the foundation's seat (Schwyz) on the gross amount, in CHF.
    // Refundable only if Italy taxes the payout; counted here as the tax actually paid.
    const gross3aChf = accounts.filter(is3a).reduce((t, a) => t + Number(a.value_chf ?? 0), 0)
    const tax3aChf = src3a && gross3aChf >= 2000
      ? gross3aChf * src3a.canton / 100 + stepTax(src3a.steps, Math.floor(gross3aChf / 100) * 100) * src3a.fedFraction / 100
      : 0
    const pillar3aTax = gross3aChf > 0 ? pillar3aGross * tax3aChf / gross3aChf : 0
    const pillar3a = pillar3aGross - pillar3aTax
    const wealth = invested + Math.max(0, cash - reserve) + pillar3a
    // the reserve itself counts too, at zero return
    const idle = Math.min(Math.max(0, cash), reserve)
    const pension = accounts.filter(a => a.kind === 'pension' && !is3a(a)).reduce((t, a) => t + val(a), 0)
    const locked = accounts.reduce((t, a) => t + Number((C === 'chf' ? a.locked_chf : a.locked_eur) ?? 0), 0)
    const inputs = {
      yearlySpending, spendingFactor: settings.factor, withdrawalRatePct: settings.rate, gainShare: settings.gain / 100, wealth,
      idleWealth: idle, yearlySavings: yearlyIncome - yearlySpending, yearlyIncome, ivafePct: ivafe, incomeTaxPct: incomeTax,
    }
    return { months, reserve, idle, invested, cash, pillar3a, pillar3aTax, src3aKnown: !!src3a, pension, locked, inputs, res: fire(inputs) }
  }, [accounts, summaries, C, settings, reserveMonths, ivafe, incomeTax, src3a])

  return { data, settings, save, currency }
}
