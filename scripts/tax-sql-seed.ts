// Reads the tax reference rows straight from the migration files, so the tests
// run on exactly the data the migrations seed (no copy of the figures here).
import { readFileSync } from 'node:fs'
import type { TaxData, TaxParamRow, TaxTariffRow, TaxTariffStepRow } from '../src/lib/tax/types.ts'

type Val = string | number | boolean | null

/** Parse "(a, 'b', null), (...)" into rows of values. Handles '' escapes, ::casts and -- comments. */
function tuples(src: string): Val[][] {
  const rows: Val[][] = []
  let i = 0
  let row: Val[] | null = null
  let depth = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '-' && src[i + 1] === '-') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === "'") {
      let s = ''
      i++
      for (;;) {
        if (src[i] === "'" && src[i + 1] === "'") { s += "'"; i += 2; continue }
        if (src[i] === "'") { i++; break }
        s += src[i++]
      }
      row?.push(s)
      continue
    }
    if (c === '(') { depth++; if (depth === 1) row = []; i++; continue }
    if (c === ')') { depth--; if (depth === 0 && row) { rows.push(row); row = null }; i++; continue }
    if (c === ':' && src[i + 1] === ':') { i += 2; while (/[a-z_]/i.test(src[i])) i++; continue }
    const m = /^(-?\d+(?:\.\d+)?|null|true|false)/i.exec(src.slice(i))
    if (m && row && depth === 1) {
      const t = m[1].toLowerCase()
      row.push(t === 'null' ? null : t === 'true' ? true : t === 'false' ? false : Number(m[1]))
      i += m[1].length
      continue
    }
    i++
  }
  return rows
}

export function loadSeed(files: string[], year: number): TaxData {
  const params = new Map<string, TaxParamRow>()
  const tariffs: TaxTariffRow[] = []
  const steps: TaxTariffStepRow[] = []
  for (const f of files) {
    const sql = readFileSync(f, 'utf8')
    for (const m of sql.matchAll(/insert into public\.tax_params \([^)]*\) values(.*?)on conflict/gs)) {
      for (const [tax_year, jurisdiction, key, value, unit, note, source_url, provisional] of tuples(m[1])) {
        const k = `${tax_year}.${jurisdiction}.${key}`
        if (!params.has(k)) params.set(k, { tax_year, jurisdiction, key, value, unit, note, source_url, provisional } as TaxParamRow)
      }
    }
    for (const m of sql.matchAll(/insert into public\.tax_tariff_steps \([^)]*\) values(.*?)on conflict/gs)) {
      for (const [tax_year, jurisdiction, tariff, seq, threshold, base_tax, rate_per_100, source_url] of tuples(m[1])) {
        steps.push({ tax_year, jurisdiction, tariff, seq, threshold, base_tax, rate_per_100, source_url } as TaxTariffStepRow)
      }
    }
    for (const m of sql.matchAll(/select (\d+), '(\w+)', '(\w+)', seq, band_width, rate,\s*'([^']+)'\s*from \(values(.*?)\) as v/gs)) {
      for (const [seq, band_width, rate] of tuples(m[5])) {
        tariffs.push({ tax_year: Number(m[1]), jurisdiction: m[2], tariff: m[3], seq, band_width, rate, source_url: m[4] } as TaxTariffRow)
      }
    }
    for (const m of sql.matchAll(/update public\.tax_params\s+set value = ([\d.]+),\s*note = '([^']*)',\s*source_url = '([^']+)',\s*provisional = (true|false)\s+where tax_year = (\d+) and jurisdiction = '(\w+)' and key = '(\w+)'/g)) {
      const k = `${m[5]}.${m[6]}.${m[7]}`
      const row = params.get(k)
      if (!row) throw new Error(`update of a row that was never inserted: ${k}`)
      params.set(k, { ...row, value: Number(m[1]), note: m[2], source_url: m[3], provisional: m[4] === 'true' })
    }
  }
  return {
    params: [...params.values()].filter(p => p.tax_year === year),
    tariffs: tariffs.filter(t => t.tax_year === year),
    steps: steps.filter(s => s.tax_year === year),
  }
}
