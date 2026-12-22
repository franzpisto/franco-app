-- =====================================================================
-- franco 0041 — Swiss tax engine, reference parameters (tax year 2026)
--
-- tax_tariff_steps: shared tariffs defined by thresholds, the way Art. 36
--                   DBG writes the direct federal tax: "für X Franken
--                   Einkommen Y Franken und für je weitere 100 Franken
--                   Einkommen Z Franken mehr".
-- Seed: direct federal tax 2026 (single persons), the 2026 federal and
-- Zurich deductions for an employee with a pension fund, and the Zurich
-- rounding rules and Personalsteuer.
--
-- Sources (all official):
--   ESTV circular 2-215-D-2025 of 11.9.2025 (cold progression, tax year 2026)
--   ESTV form 58c 2026 (federal tax table, natural persons)
--   Kantonales Steueramt Zürich, Wegleitung zur Steuererklärung 2026
--   ZStB 48.1 (cold progression ordinance from 1.1.2026)
--   ZStB 173.1 (Weisung über die Ausstellung von Steuerrechnungen)
--
-- Not seeded (not confirmed in an official source, see the engine report):
--   the Zurich source-tax tariff A0N 2026 (Quellensteuer table).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Shared reference: threshold tariffs
-- ---------------------------------------------------------------------
create table if not exists public.tax_tariff_steps (
  id           uuid primary key default gen_random_uuid(),
  tax_year     int  not null check (tax_year between 2000 and 2100),
  jurisdiction text not null check (jurisdiction in ('CH', 'ZH', 'MUNICIPALITY', 'IT')),
  tariff       text not null check (length(trim(tariff)) > 0),
  seq          int  not null check (seq >= 1),
  threshold    numeric not null check (threshold >= 0),
  base_tax     numeric not null check (base_tax >= 0),
  rate_per_100 numeric check (rate_per_100 is null or rate_per_100 >= 0),
  source_url   text not null check (source_url ~ '^https://'),
  unique (tax_year, jurisdiction, tariff, seq)
);
comment on table public.tax_tariff_steps is
  'Shared tax tariffs defined by thresholds, as Art. 36 DBG writes them. For an income at or above threshold and below the next step''s threshold the tax is base_tax plus rate_per_100 for every further full 100 francs (null = nothing more). Not per user. Written only by migrations or the service role.';
comment on column public.tax_tariff_steps.threshold is 'Income in CHF from which this step applies.';
comment on column public.tax_tariff_steps.base_tax is 'Tax in CHF at exactly the threshold, as printed in the law (not recomputed).';
comment on column public.tax_tariff_steps.rate_per_100 is 'CHF of tax added for every further full 100 CHF of income above the threshold; null = no increase until the next step.';

alter table public.tax_tariff_steps enable row level security;
drop policy if exists read_all on public.tax_tariff_steps;
create policy read_all on public.tax_tariff_steps for select to authenticated using (true);
grant select on public.tax_tariff_steps to authenticated;
grant select, insert, update, delete on public.tax_tariff_steps to service_role;

-- ---------------------------------------------------------------------
-- Seed: direct federal tax 2026, single persons (Art. 36 Abs. 1 DBG as
-- printed in ESTV circular 2-215-D-2025). Seq 1 is "bis 15 200 Franken
-- Einkommen 0 Franken"; seq 11 has no "mehr" in the law.
-- ---------------------------------------------------------------------
insert into public.tax_tariff_steps (tax_year, jurisdiction, tariff, seq, threshold, base_tax, rate_per_100, source_url) values
  (2026, 'CH', 'income_single', 1,       0,     0.00, null,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 2,   15200,     0.00, 0.77,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 3,   33200,   138.60, 0.88,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 4,   43500,   229.20, 2.64,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 5,   58000,   612.00, 2.97,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 6,   76200,  1152.50, 5.94,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 7,   82100,  1502.95, 6.60,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 8,  108900,  3271.75, 8.80,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 9,  141500,  6140.55, 11.00, 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 10, 185100, 10936.55, 13.20, 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 11, 793900, 91298.15, null,  'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf'),
  (2026, 'CH', 'income_single', 12, 794000, 91310.00, 11.50, 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf')
on conflict (tax_year, jurisdiction, tariff, seq) do nothing;

-- ---------------------------------------------------------------------
-- Seed: 2026 parameters
-- ---------------------------------------------------------------------
insert into public.tax_params (tax_year, jurisdiction, key, value, unit, note, source_url, provisional) values
  -- direct federal tax: tariff rules
  (2026, 'CH', 'income_tax_min_amount',      25,   'chf', 'Art. 36 Abs. 3 DBG: Steuerbeträge unter 25 Franken werden nicht erhoben', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'taxable_income_rounding',    100,  'chf', 'Form 58c: Restbeträge von weniger als CHF 100 fallen ausser Betracht (round down)', 'https://www.estv.admin.ch/dam/de/sd-web/gnde9CmEsalK/dbst-tairfe-58c-2026-dfi.pdf', false),
  (2026, 'CH', 'income_tax_rounding_down',   0.05, 'chf', 'Form 58c: die Jahressteuer wird gegebenenfalls auf die nächsten 5 Rp. abgerundet', 'https://www.estv.admin.ch/dam/de/sd-web/gnde9CmEsalK/dbst-tairfe-58c-2026-dfi.pdf', false),
  -- direct federal tax: deductions (ESTV circular 2-215-D-2025)
  (2026, 'CH', 'commute_max',                3300, 'chf', 'Art. 26 Abs. 1 Bst. a DBG', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'commute_car_per_km',         0.75, 'chf', 'Berufskostenverordnung, car, per km', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'commute_motorbike_per_km',   0.40, 'chf', 'Berufskostenverordnung, motorbike, per km', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'commute_bike_flat',          700,  'chf', 'Berufskostenverordnung, bicycle/moped, per year', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'meals_full_per_day',         15,   'chf', 'Berufskostenverordnung, extra meal costs', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'meals_full_per_year',        3200, 'chf', 'Berufskostenverordnung, extra meal costs', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'meals_reduced_per_day',      7.50, 'chf', 'Berufskostenverordnung, subsidised meals (half deduction)', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'meals_reduced_per_year',     1600, 'chf', 'Berufskostenverordnung, subsidised meals (half deduction)', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'professional_expenses_flat_min', 2000, 'chf', 'Berufskostenverordnung, übrige Berufskosten flat rate, minimum', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'professional_expenses_flat_max', 4000, 'chf', 'Berufskostenverordnung, übrige Berufskosten flat rate, maximum', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'education_deduction_max',    13000, 'chf', 'Art. 33 Abs. 1 Bst. j DBG', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'party_donations_max',        10600, 'chf', 'Art. 33 Abs. 1 Bst. i DBG', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  (2026, 'CH', 'donations_min',              100,   'chf', 'Art. 33a DBG, minimum per tax period', 'https://www.estv.admin.ch/dam/de/sd-web/vFK3ntWLQ4s4/2-215-D-2025-d.pdf', false),
  -- direct federal tax: values printed in the ZH Wegleitung 2026 (Bundessteuer column or common to both taxes)
  (2026, 'CH', 'professional_expenses_flat_rate', 3, 'percent', 'Übrige Berufsauslagen: 3 % des Nettolohns (Wegleitung ZH 2026, same for Staats- and Bundessteuer)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'insurance_deduction_max_single_with_pension',    1800, 'chf', 'Art. 33 Abs. 1 Bst. g / 1bis DBG, single, with pillar 2 or 3a contributions (Wegleitung ZH 2026, Bundessteuer column)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'insurance_deduction_max_single_without_pension', 2700, 'chf', 'Art. 33 Abs. 1 Bst. g / 1bis DBG, single, without pillar 2 or 3a contributions (Wegleitung ZH 2026, Bundessteuer column)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'donations_max_percent',      20, 'percent', 'Gemeinnützige Zuwendungen: up to 20 % of Nettoeinkommen (Ziff. 21), Staats- and Bundessteuer', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'medical_threshold_percent',  5,  'percent', 'Krankheitskosten: Selbstbehalt 5 % of Nettoeinkommen (Ziff. 21), Staats- and Bundessteuer', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'pillar_3a_max_without_pension_fund', 36288, 'chf', 'Säule 3a without pension fund: 20 % of earned income, at most this amount (Wegleitung ZH 2026)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'CH', 'pillar_3a_without_pension_fund_percent', 20, 'percent', 'Säule 3a without pension fund: 20 % of earned income (Wegleitung ZH 2026)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),

  -- canton Zurich: deductions (Wegleitung ZH 2026, Staatssteuer column or common to both taxes)
  (2026, 'ZH', 'commute_max',                5200, 'chf', 'Fahrkosten, Staatssteuer maximum', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'meals_full_per_day',         15,   'chf', 'Verpflegung, voller Abzug', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'meals_full_per_year',        3200, 'chf', 'Verpflegung, voller Abzug', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'meals_reduced_per_day',      7.50, 'chf', 'Verpflegung, verbilligt', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'meals_reduced_per_year',     1600, 'chf', 'Verpflegung, verbilligt', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'professional_expenses_flat_rate', 3,  'percent', 'Übrige Berufsauslagen, 3 % des Nettolohns', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'professional_expenses_flat_min', 2000, 'chf', 'Übrige Berufsauslagen, minimum', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'professional_expenses_flat_max', 4000, 'chf', 'Übrige Berufsauslagen, maximum', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'insurance_deduction_max_single_with_pension',    2900, 'chf', 'Versicherungsprämien und Sparzinsen, single, with pillar 2 or 3a contributions', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'insurance_deduction_max_single_without_pension', 4350, 'chf', 'Versicherungsprämien und Sparzinsen, single, without pillar 2 or 3a contributions', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'donations_min',              100, 'chf',     'Gemeinnützige Zuwendungen: deductible when they reach CHF 100 in the tax period', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'donations_max_percent',      20,  'percent', 'Gemeinnützige Zuwendungen: up to 20 % of Nettoeinkommen (Ziff. 21)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'medical_threshold_percent',  5,   'percent', 'Krankheitskosten: Selbstbehalt 5 % of Nettoeinkommen (Ziff. 21)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf', false),
  (2026, 'ZH', 'party_donations_max',        10500, 'chf', '§ 31 Abs. 1 lit. h StG, taxpayers other than married couples', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-48-1/zstb-nr-48-1.pdf', false),
  -- canton Zurich: computation rules (ZStB 173.1)
  (2026, 'ZH', 'taxable_income_rounding',    100,  'chf',      'ZStB 173.1 para. 45: taxable and rate-determining income rounded down to the next 100 francs', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false),
  (2026, 'ZH', 'taxable_wealth_rounding',    1000, 'chf',      'ZStB 173.1 para. 45: taxable and rate-determining wealth rounded down to the next 1000 francs', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false),
  (2026, 'ZH', 'tax_rate_decimals',          3,    'decimals', 'ZStB 173.1 para. 67-68: rates (percent, per mille for wealth) computed to three decimals, further decimals dropped; simple tax = taxable factor x rate from rate-determining factor', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false),
  (2026, 'ZH', 'simple_tax_rounding_down',   1,    'chf',      'ZStB 173.1 para. 71: Staatssteuerbeträge (100 %) rounded down to whole francs', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false),
  (2026, 'ZH', 'tax_amount_rounding',        0.05, 'chf',      'ZStB 173.1 para. 78: Staats- and Gemeindesteuerbeträge rounded commercially to the next 5 Rappen', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false),
  (2026, 'ZH', 'personal_tax',               24,   'chf',      'ZStB 173.1 para. 57 (§ 200 StG): 24 francs per person, no Steuerfuss (para. 77)', 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-173-1.pdf', false)
on conflict (tax_year, jurisdiction, key) do nothing;

-- Pillar 3a with pension fund: replace the provisional secondary source of 0039
-- with the official Wegleitung (same amount, 7258).
update public.tax_params
   set value = 7258,
       note = 'Säule 3a maximum with pension fund (Wegleitung ZH 2026)',
       source_url = 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/natuerlichepersonen/2026/est-wegleitungen-uj/305%20Wegleitung%20ZH%202026%20UJ%20bf.pdf',
       provisional = false
 where tax_year = 2026 and jurisdiction = 'CH' and key = 'pillar_3a_max_with_pension_fund';
