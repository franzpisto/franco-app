// Loads the shared tax reference data for one year (no UI, no computation).
import { supabase } from '../supabase'
import type { TaxData, TaxParamRow, TaxTariffRow, TaxTariffStepRow } from './types'

export async function loadTaxData(taxYear: number): Promise<TaxData> {
  const [params, tariffs, steps] = await Promise.all([
    supabase.from('tax_params')
      .select('tax_year, jurisdiction, key, value, unit, note, source_url, provisional')
      .eq('tax_year', taxYear),
    supabase.from('tax_tariffs')
      .select('tax_year, jurisdiction, tariff, seq, band_width, rate, source_url')
      .eq('tax_year', taxYear).order('seq'),
    supabase.from('tax_tariff_steps')
      .select('tax_year, jurisdiction, tariff, seq, threshold, base_tax, rate_per_100, source_url')
      .eq('tax_year', taxYear).order('seq'),
  ])
  for (const r of [params, tariffs, steps]) if (r.error) throw r.error
  return {
    params: (params.data ?? []) as TaxParamRow[],
    tariffs: (tariffs.data ?? []) as TaxTariffRow[],
    steps: (steps.data ?? []) as TaxTariffStepRow[],
  }
}
