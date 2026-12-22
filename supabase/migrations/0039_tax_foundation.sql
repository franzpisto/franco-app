-- =====================================================================
-- franco 0039 — Swiss tax module, data foundation
--
-- tax_params:  shared reference values (tax multipliers, deduction caps,
--              thresholds), one row per year / jurisdiction / key, each
--              with its source. Written only by migrations / service role.
-- tax_tariffs: shared progressive tariffs as bands (width + rate).
-- tax_years:   per user, where each tax year stands (open -> assessed).
-- tax_tag:     optional "this spending is tax-deductible, and how" tag on
--              categories (default) and on single transactions (override).
-- Seed: tax year 2026. Nothing here is computed yet; no functions, no UI.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Shared reference: parameters
-- ---------------------------------------------------------------------
create table if not exists public.tax_params (
  id          uuid primary key default gen_random_uuid(),
  tax_year    int  not null check (tax_year between 2000 and 2100),
  jurisdiction text not null check (jurisdiction in ('CH', 'ZH', 'MUNICIPALITY', 'IT')),
  key         text not null check (length(trim(key)) > 0),
  value       numeric not null,
  unit        text not null,
  note        text,
  source_url  text not null check (source_url ~ '^https://'),
  provisional boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (tax_year, jurisdiction, key)
);
comment on table public.tax_params is
  'Shared tax reference values (multipliers, deduction caps, thresholds), one per year, jurisdiction and key. Not per user. Every row names its source; provisional rows still await a primary source. Written only by migrations or the service role.';
comment on column public.tax_params.jurisdiction is 'CH = federal, ZH = canton Zurich, MUNICIPALITY = the municipality of residence, IT = Italy.';
comment on column public.tax_params.unit is 'What value means, e.g. percent or chf.';
comment on column public.tax_params.source_url is 'Where the value was taken from.';
comment on column public.tax_params.provisional is 'True while the value comes from a secondary source and must be replaced by the official one.';

alter table public.tax_params enable row level security;
drop policy if exists read_all on public.tax_params;
create policy read_all on public.tax_params for select to authenticated using (true);
grant select on public.tax_params to authenticated;
grant select, insert, update, delete on public.tax_params to service_role;

-- ---------------------------------------------------------------------
-- Shared reference: progressive tariffs
-- ---------------------------------------------------------------------
create table if not exists public.tax_tariffs (
  id          uuid primary key default gen_random_uuid(),
  tax_year    int  not null check (tax_year between 2000 and 2100),
  jurisdiction text not null check (jurisdiction in ('CH', 'ZH', 'MUNICIPALITY', 'IT')),
  tariff      text not null check (length(trim(tariff)) > 0),
  seq         int  not null check (seq >= 1),
  band_width  numeric check (band_width is null or band_width > 0),
  rate        numeric not null check (rate >= 0 and rate < 1),
  source_url  text not null check (source_url ~ '^https://'),
  unique (tax_year, jurisdiction, tariff, seq)
);
comment on table public.tax_tariffs is
  'Shared progressive tax tariffs as ordered bands: the first band_width francs are taxed at rate, the next band at its rate, and so on. Not per user. Written only by migrations or the service role.';
comment on column public.tax_tariffs.tariff is 'Which tariff, e.g. income_single or wealth_single.';
comment on column public.tax_tariffs.seq is 'Band order, starting at 1 (lowest band first).';
comment on column public.tax_tariffs.band_width is 'Width of the band in CHF; null means everything above the previous bands.';
comment on column public.tax_tariffs.rate is 'Rate as a fraction, e.g. 0.02 for 2 percent, 0.0005 for 0.5 per mille.';

alter table public.tax_tariffs enable row level security;
drop policy if exists read_all on public.tax_tariffs;
create policy read_all on public.tax_tariffs for select to authenticated using (true);
grant select on public.tax_tariffs to authenticated;
grant select, insert, update, delete on public.tax_tariffs to service_role;

-- ---------------------------------------------------------------------
-- Per user: state of each tax year
-- ---------------------------------------------------------------------
create table if not exists public.tax_years (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tax_year   int  not null check (tax_year between 2000 and 2100),
  status     text not null default 'open' check (status in ('open', 'pack_ready', 'filed', 'assessed')),
  notes      text,
  updated_at timestamptz not null default now(),
  primary key (user_id, tax_year)
);
comment on table public.tax_years is
  'Per user: where each tax year stands (open, pack_ready, filed, assessed) plus free notes.';

alter table public.tax_years enable row level security;
drop policy if exists own_rows on public.tax_years;
create policy own_rows on public.tax_years
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.tax_years to authenticated;

-- ---------------------------------------------------------------------
-- Deductibility tags
-- ---------------------------------------------------------------------
alter table public.categories add column if not exists tax_tag text;
alter table public.transactions add column if not exists tax_tag text;

alter table public.categories drop constraint if exists categories_tax_tag_check;
alter table public.categories add constraint categories_tax_tag_check
  check (tax_tag is null or tax_tag in ('pillar_3a', 'pension_buyin', 'insurance_premium', 'education',
    'professional_expense', 'commute', 'donation', 'medical', 'wealth_management'));
alter table public.transactions drop constraint if exists transactions_tax_tag_check;
alter table public.transactions add constraint transactions_tax_tag_check
  check (tax_tag is null or tax_tag in ('pillar_3a', 'pension_buyin', 'insurance_premium', 'education',
    'professional_expense', 'commute', 'donation', 'medical', 'wealth_management'));

comment on column public.categories.tax_tag is
  'Default tax-deduction tag for spending in this category (null = not deductible). A tax_tag on a transaction overrides this one.';
comment on column public.transactions.tax_tag is
  'Per-transaction tax-deduction tag. Overrides the category tax_tag when set; null means use the category tag.';

-- ---------------------------------------------------------------------
-- Seed: tax year 2026
-- ---------------------------------------------------------------------
insert into public.tax_params (tax_year, jurisdiction, key, value, unit, note, source_url, provisional) values
  (2026, 'ZH',         'steuerfuss_canton',            95,     'percent', null, 'https://www.zh.ch/de/steuern-finanzen/steuern.html', false),
  (2026, 'MUNICIPALITY', 'steuerfuss_municipality',     90,     'percent', 'example value: use your municipality''s own', 'https://example.com', true),
  (2026, 'MUNICIPALITY', 'steuerfuss_secondary_school', 20,     'percent', 'example value: use your municipality''s own', 'https://example.com', true),
  (2026, 'ZH',         'education_deduction_max',      12600,  'chf',     null, 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-48-1/zstb-nr-48-1.pdf', false),
  (2026, 'CH',         'pillar_3a_max_with_pension_fund', 7258, 'chf',    'to be replaced by the ESTV primary source', 'https://www.rsm.global/switzerland/de/node/703', true),
  (2026, 'ZH',         'nov_mandatory_gross_income',   120000, 'chf',     null, 'https://www.zh.ch/de/steuern-finanzen/steuern/quellensteuer/Quellensteuerpflichtige-Personen.html', false),
  (2026, 'ZH',         'nov_mandatory_other_income',   3000,   'chf',     null, 'https://www.zh.ch/de/steuern-finanzen/steuern/quellensteuer/Quellensteuerpflichtige-Personen.html', false),
  (2026, 'ZH',         'nov_mandatory_wealth_single',  80000,  'chf',     null, 'https://www.zh.ch/de/steuern-finanzen/steuern/quellensteuer/Quellensteuerpflichtige-Personen.html', false)
on conflict (tax_year, jurisdiction, key) do nothing;

-- ZH income tariff, single (§ 35 Abs. 1 StG, valid from 1.1.2026); widths sum to 266700
insert into public.tax_tariffs (tax_year, jurisdiction, tariff, seq, band_width, rate, source_url)
select 2026, 'ZH', 'income_single', seq, band_width, rate,
       'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-48-1/zstb-nr-48-1.pdf'
from (values
  (1,   7000::numeric, 0.00::numeric),
  (2,   5000, 0.02),
  (3,   4800, 0.03),
  (4,   8000, 0.04),
  (5,   9700, 0.05),
  (6,  11200, 0.06),
  (7,  13100, 0.07),
  (8,  17600, 0.08),
  (9,  34000, 0.09),
  (10, 33700, 0.10),
  (11, 53300, 0.11),
  (12, 69300, 0.12),
  (13, null,  0.13)
) as v(seq, band_width, rate)
on conflict (tax_year, jurisdiction, tariff, seq) do nothing;

-- ZH wealth tariff, single (§ 47 Abs. 1); rates are per mille as fractions; widths sum to 3304000
insert into public.tax_tariffs (tax_year, jurisdiction, tariff, seq, band_width, rate, source_url)
select 2026, 'ZH', 'wealth_single', seq, band_width, rate,
       'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/steuern-finanzen/steuern/vertreter/steuerbuch/zstb-nr-48-1/zstb-nr-48-1.pdf'
from (values
  (1,   81000::numeric, 0.0000::numeric),
  (2,  241000, 0.0005),
  (3,  404000, 0.0010),
  (4,  645000, 0.0015),
  (5,  968000, 0.0020),
  (6,  965000, 0.0025),
  (7,  null,   0.0030)
) as v(seq, band_width, rate)
on conflict (tax_year, jurisdiction, tariff, seq) do nothing;
