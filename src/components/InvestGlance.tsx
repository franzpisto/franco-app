import { curve } from './Growth'
import Info from './Info'
import FireGlance from './FireGlance'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountValue, HoldingValue } from '../lib/types'
import { money, monthKey, pct } from '../lib/format'
import { Gain, pctLabel } from './AccountSheet'
import { xirr } from './Investments'

const DAY = 86_400_000
const COLORS = ['var(--k-equity)', 'var(--k-crypto)', 'var(--k-bank)', 'var(--k-pension)', 'var(--k-property)', 'var(--k-other)', 'var(--k-cash)']

/** your investing rules (Settings → Investing rules) */
export interface Rules { reserve_months: number; etf_only: boolean; crypto_hold: boolean }
const DEFAULT_RULES: Rules = { reserve_months: 12, etf_only: true, crypto_hold: true }
interface Flow { week: string; equity: number; world: number; bond: number; commodity: number }
const isEtf = (h: HoldingValue) => /\b(etf|ucits|index|fund|vanguard|ishares|xtrackers|spdr|amundi|invesco)\b/i.test(`${h.name ?? ''} ${h.symbol}`)

interface Mood { vix: number; world: number; ma200: number; high: number; asof: string; line?: [string, number, number][] }

/**
 * Home: investments at a glance, what your rules suggest doing with your
 * money, and the mood of the markets (facts, not forecasts).
 */
export default function InvestGlance({ openWealth }: { openWealth: () => void }) {
  const { currency, version, summaries } = useStore()
  const C = currency === 'CHF' ? 'chf' : 'eur'
  const [holdings, setHoldings] = useState<HoldingValue[] | null>(null)
  const [accounts, setAccounts] = useState<AccountValue[]>([])
  const [buys, setBuys] = useState<{ date: string; eur: number; chf: number }[]>([])
  const [mood, setMood] = useState<Mood | null>(null)
  const [rules, setRules] = useState<Rules>(DEFAULT_RULES)
  const [flows, setFlows] = useState<Flow[]>([])
  const [news, setNews] = useState<News | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('holding_values').select('*'),
      supabase.from('account_values').select('*').eq('archived', false),
      supabase.rpc('investment_buys'),
    ]).then(([h, a, b]) => {
      if (!live) return
      setHoldings(((h.data ?? []) as HoldingValue[]).filter(x => Number(x.quantity) > 0))
      setAccounts((a.data ?? []) as AccountValue[])
      setBuys((b.data ?? []) as { date: string; eur: number; chf: number }[])
    })
    // the day's story, while it is fresh (written by a daily task, not by the app)
    supabase.from('market_news').select('day,sentiment,headline,effect,source_url')
      .gte('day', new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)).order('day', { ascending: false }).limit(1)
      .then(({ data }) => { if (live) setNews((data?.[0] as News | undefined) ?? null) })
    supabase.rpc('market_mood').then(({ data }) => { if (live && data) setMood(data as Mood) })
    supabase.from('user_settings').select('reserve_months,etf_only,crypto_hold').maybeSingle()
      .then(({ data }) => { if (live && data) setRules({ ...DEFAULT_RULES, ...(data as Partial<Rules>) }) })
    supabase.from('fund_flows').select('week,equity,world,bond,commodity').order('week', { ascending: false }).limit(13)
      .then(({ data }) => { if (live) setFlows(((data ?? []) as Flow[]).reverse()) })
    return () => { live = false }
  }, [version])

  const k = useMemo(() => {
    if (!holdings) return null
    const val = (h: HoldingValue) => Number((C === 'chf' ? h.value_chf : h.value_eur) ?? 0)
    const accVal = (a: AccountValue) => Number((C === 'chf' ? a.value_chf : a.value_eur) ?? 0)
    const value = holdings.reduce((s, h) => s + val(h), 0)
    const cost = holdings.reduce((s, h) => s + Number((C === 'chf' ? h.cost_chf : h.cost_eur) ?? 0), 0)
    const costed = holdings.reduce((s, h) => s + Number((C === 'chf' ? h.costed_value_chf : h.costed_value_eur) ?? 0), 0)
    const flows = [...buys.map(b => ({ t: Date.parse(b.date), v: -Number(C === 'chf' ? b.chf : b.eur) })), { t: Date.now(), v: costed }]
    const first = buys.length ? Date.parse(buys[0].date) : null
    const irr = first && Date.now() - first >= 180 * DAY && costed > 0 ? xirr(flows) : null
    const items = [...holdings].sort((a, b) => val(b) - val(a)).map((h, i) => ({ h, v: val(h), color: COLORS[i % COLORS.length] }))
    // cash sitting in broker and exchange accounts
    const inv = accounts.filter(a => a.kind === 'equity' || a.kind === 'crypto')
    const brokers = inv.map(a => ({ a, cash: Math.max(0, accVal(a) - holdings.filter(h => h.account_id === a.id).reduce((s, h) => s + val(h), 0)) }))
      .filter(x => x.cash > 1)
    const brokerCash = brokers.reduce((s, x) => s + x.cash, 0)

    // the reserve: bank accounts and cash against a year of spending (last 12 full months)
    const thisMonth = monthKey(new Date())
    const past = summaries.filter(s => monthKey(s.month) < thisMonth).slice(-12)
    const spentMo = past.length ? past.reduce((s, m) => s + Number((C === 'chf' ? m.outcome_chf : m.outcome_eur) ?? 0), 0) / past.length : 0
    const savedMo = past.length ? past.reduce((s, m) => s + Number((C === 'chf' ? m.net_chf : m.net_eur) ?? 0), 0) / past.length : 0
    const liquid = accounts.filter(a => a.kind === 'bank' || a.kind === 'cash').reduce((s, a) => s + accVal(a), 0)
    const reserve = spentMo * rules.reserve_months
    const extra = liquid - reserve
    const notEtf = rules.etf_only ? items.filter(({ h }) => h.source !== 'coingecko' && !isEtf(h)) : []
    // share of ETFs against everything else invested (crypto included)
    const etfValue = items.filter(({ h }) => h.source !== 'coingecko' && isEtf(h)).reduce((s, x) => s + x.v, 0)
    const etfShare = value > 0 ? etfValue / value : null
    const crypto = items.filter(({ h }) => h.source === 'coingecko')
    // what's in net worth but neither invested nor cash: rental deposit, pension, card debts…
    const others = [
      // a pension account with holdings (the 3a) is already in Investments
      ...accounts.filter(a => !['bank', 'cash', 'equity', 'crypto', 'debt'].includes(a.kind) && !holdings.some(h => h.account_id === a.id))
        .map(a => ({ name: a.name, v: accVal(a) })),
      ...(accounts.some(a => a.kind === 'debt') ? [{ name: 'debts', v: accounts.filter(a => a.kind === 'debt').reduce((s, a) => s + accVal(a), 0) }] : []),
    ].filter(o => Math.abs(o.v) >= 1)
    const other = others.reduce((s, o) => s + o.v, 0)
    const net = accounts.reduce((s, a) => s + accVal(a), 0)
    return {
      others, other, net,
      value, cost, gain: costed - cost, irr, items, first,
      brokers, brokerCash, liquid, reserve, extra, spentMo, savedMo, notEtf, crypto, etfShare,
      investable: brokerCash + Math.max(0, extra),
      months: spentMo > 0 ? liquid / spentMo : null,
    }
  }, [holdings, accounts, buys, summaries, C, rules])

  if (!k) return null

  // two columns on big screens: your money, then the markets
  return (
    <>
      <div>
      <section className="block">
        <div className="block-head">
          <h2 className="block-title">Investments <Info>
            {k.cost > 0 && <>Paid in {money(k.cost, currency, { round: true })}{k.first ? ` since ${new Date(k.first).getFullYear()}` : ''}. “If sold today” is the gain on what you paid.<br /><br /></>}
            Reserve: {rules.reserve_months} months of your average spending (last 12 months, {money(k.spentMo, currency, { round: true })} a month)
            {' '}= {money(k.reserve, currency, { round: true })} kept in the bank. Cash above it, and cash left in a broker, could be invested.
            {k.other !== 0 && <><br /><br />Investments {money(k.value, currency, { round: true })} + reserve {money(Math.min(k.liquid, k.reserve), currency, { round: true })} + cash {money(k.investable, currency, { round: true })}
              {k.others.map(o => ` ${o.v < 0 ? '−' : '+'} ${o.name} ${money(Math.abs(o.v), currency, { round: true })}`).join('')}
              {' '}= net worth <b>{money(k.net, currency, { round: true })}</b>.</>}
            <br /><br />Rules in Settings. Figures, not financial advice.
          </Info></h2>
          <button className="link" onClick={openWealth}>Details</button>
        </div>
        <div className="card inv-card">
          {k.items.length > 0 && <>
            <p className="inv-label">Worth today</p>
            <p className="inv-head"><span className="display inv-big">{money(k.value, currency, { round: true })}</span>
              {k.cost ? <span className="inv-gain-inline"><Gain value={k.gain} base={k.cost} currency={currency} /></span> : null}</p>
            <div className="alloc-bar" role="img" aria-label="Investments by holding">
              {k.items.map(({ h, v, color }) => <i key={h.id} style={{ width: `${(v / (k.value || 1)) * 100}%`, background: color }} />)}
            </div>
            <ul className="inv-rows">
              {k.items.map(({ h, v, color }) => (
                <li key={h.id}>
                  <span className="inv-name"><i className="dot" style={{ background: color }} /><b>{h.symbol}</b><HoldingReturn h={h} C={C} /></span>
                  <span className="inv-val">{money(v, currency, { round: true })}<small className="muted"> · {pct(k.value ? v / k.value : null)}</small></span>
                </li>
              ))}
            </ul>
            {k.etfShare != null && (
              <p className="inv-alloc">ETFs {Math.round(k.etfShare * 100)} % · other {100 - Math.round(k.etfShare * 100)} %
                <Info>Your rule: all new money into ETFs, keep the crypto you have, buy no more. Shown for information only.</Info></p>
            )}
          </>}
          {k.investable > 100 && (
            <button className="inv-cta" onClick={openWealth}>
              <span><b>{money(k.investable, currency, { round: true })} could be invested</b>
                <small>{[
                  k.extra > 100 ? `Bank above the reserve ${money(k.extra, currency, { round: true })}` : null,
                  ...k.brokers.map(b => `${b.a.name} ${money(b.cash, currency, { round: true })}`),
                ].filter(Boolean).join(' · ')}</small></span>
              <i aria-hidden="true">›</i>
            </button>
          )}
          {k.months != null && (
            <p className={`inv-reserve ${k.extra >= 0 ? 'ok' : 'todo'}`}>
              {k.extra >= 0
                ? <>✓ Reserve reached: {Math.floor(k.months)} months in the bank (goal {rules.reserve_months} months)</>
                : <>Reserve: {money(-k.extra, currency, { round: true })} to go · {Math.floor(k.months)} of {rules.reserve_months} months</>}
            </p>
          )}
        </div>
      </section>
      <FireGlance openWealth={openWealth} />
      </div>

      <div>{mood && <MarketMood m={mood} flows={flows} news={news} avg={(() => { const v = (holdings ?? []).find(h => h.symbol === 'VT' && h.avg_currency === 'USD'); return v?.avg_price ? Number(v.avg_price) : null })()}
        now={(() => { const v = (holdings ?? []).find(h => h.symbol === 'VT' && h.price_currency === 'USD'); return v?.price ? Number(v.price) : null })()} />}</div>
    </>
  )
}

/** VIX and the world index against its trend: what the market is doing now. */
interface News { day: string; sentiment: 'negative' | 'neutral' | 'positive'; headline: string; effect: string | null; source_url: string | null }

function MarketMood({ m, flows, avg, now, news }: { m: Mood; flows: Flow[]; avg: number | null; now: number | null; news: News | null }) {
  const vix = m.vix < 15 ? ['calm', 'gain-pos'] : m.vix < 20 ? ['normal', ''] : m.vix < 30 ? ['nervous', 'warn-text'] : ['fearful', 'gain-neg']
  const trend = (m.world - m.ma200) / m.ma200
  const fromHigh = (m.world - m.high) / m.high
  const phase = fromHigh <= -0.2 ? 'a bear market (20%+ below its high)'
    : fromHigh <= -0.1 ? 'a correction (10%+ below its high)'
    : trend >= 0 ? 'an uptrend' : 'a downtrend'
  const when = new Date(m.asof).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return (
    <section className="block">
      <h2 className="block-title">Markets <Info>World stocks are in {phase}, and the market’s fear gauge reads {vix[0]}.
          For a long-term ETF investor this changes little: investing regularly has beaten waiting for the right moment for most people.<br /><br />
          <b>Mood (VIX)</b>: how much big swings in US stocks are expected over the next month. Under 15 calm, 15–20 normal, 20–30 nervous, over 30 fearful.<br /><br />
          <b>World trend</b>: how far VT (Vanguard Total World, about 9’500 stocks worldwide) is above or below its average of the last 200 trading days, the dashed line.
          Above it, the market is going up over time; below it, down.<br /><br />
          <b>World from top</b>: how far VT is below its highest price of the last 12 months. Down to −10% is ordinary ups and downs, from −10% a correction, past −20% a bear market.<br /><br />
          {avg != null && <>The orange line is your average buy price of VT, in USD.<br /><br /></>}VIX and Vanguard Total World (VT) via Yahoo Finance, {when}.
          {news && <> What moved: your portfolio’s change today against the previous close, from your own prices, written once a day after markets close.</>}
          {flows.length > 0 && <> Flows: <a href="https://www.ici.org/research/stats/combined_flows" target="_blank" rel="noreferrer">Investment Company Institute</a>, US mutual funds and ETFs.</>} Outlooks:{' '}
          <a href="https://corporate.vanguard.com/content/corporatesite/us/en/corp/who-we-are/pressroom/press-release-vanguard-releases-2026-economic-and-market-outlook-121025.html" target="_blank" rel="noreferrer">Vanguard 2026</a>{' · '}
          <a href="https://www.blackrock.com/corporate/insights/blackrock-investment-institute" target="_blank" rel="noreferrer">BlackRock Investment Institute</a></Info></h2>
      <div className="card mood">
        <dl className="mood-grid">
          <div><dt>Mood (VIX)</dt><dd className={vix[1]}>{vix[0]}</dd><small>{m.vix.toFixed(1)}</small></div>
          <div><dt>World trend</dt><dd className={trend >= 0 ? 'gain-pos' : 'gain-neg'}>{trend >= 0 ? '+' : '−'}{Math.abs(trend * 100).toFixed(1)}%</dd><small>vs 200-day avg</small></div>
          <div><dt>World from top</dt><dd>{fromHigh > -0.001 ? 'at the high' : `−${Math.abs(fromHigh * 100).toFixed(1)}%`}</dd><small>vs 12-month high</small></div>
        </dl>
        {news && (
          <div className="mood-news">
            <p className="mood-news-top">
              <span>{news.day === new Date().toISOString().slice(0, 10) ? 'Today’s move' : `Move, ${new Date(news.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}</span>
              <span className={`wi-tag ${news.sentiment === 'negative' ? 'up' : news.sentiment === 'positive' ? 'dn' : 'eq'}`}>{news.sentiment[0].toUpperCase() + news.sentiment.slice(1)}</span>
            </p>
            <p className="mood-news-head">{news.source_url ? <a href={news.source_url} target="_blank" rel="noreferrer">{news.headline}</a> : news.headline}</p>
            {news.effect && <p className="mood-news-effect">{news.effect}</p>}
          </div>
        )}
        {m.line && m.line.length > 2 && <TrendLine line={m.line} avg={avg} now={now} />}
        {flows.length > 0 && <Flows flows={flows} />}
      </div>
    </section>
  )
}

/**
 * Where money is going: net flows into funds and ETFs per asset class, over the
 * weeks we have (up to 3 months). The typical week (median) keeps one-off
 * moves, like a pension plan switching vehicles, from hiding the trend.
 */
function Flows({ flows }: { flows: Flow[] }) {
  const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0 }
  const rows = [
    { name: 'US stocks', xs: flows.map(f => Number(f.equity) - Number(f.world)) },
    { name: 'World stocks', xs: flows.map(f => Number(f.world)) },
    { name: 'Bonds', xs: flows.map(f => Number(f.bond)) },
    { name: 'Commodities', xs: flows.map(f => Number(f.commodity)) },
  ].map(r => ({ ...r, typ: median(r.xs), inWeeks: r.xs.filter(x => x > 0).length }))
  const max = Math.max(1, ...rows.map(r => Math.abs(r.typ)))
  const bn = (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v / 1000).toFixed(1)}bn`
  const verdict = (r: typeof rows[number]) => r.typ >= 0
    ? (r.inWeeks === r.xs.length ? 'flowing in every week' : `in, ${r.inWeeks} of ${r.xs.length} weeks`)
    : (r.inWeeks === 0 ? 'flowing out every week' : `out, ${r.xs.length - r.inWeeks} of ${r.xs.length} weeks`)
  return (
    <div className="flows">
      <p className="flows-title">Where money is going <Info>Net money into US funds and ETFs by asset class: the typical week (median) of the last {flows.length} weeks, so one-off moves don’t hide the trend.
        The little squares are those weeks, oldest first: green when more money came in than went out, red when more left.</Info></p>
      <p className="flows-sub">Investors’ money in a typical week, last {flows.length} weeks</p>
      <div className="flows-axis" aria-hidden="true"><span /><span><b className="gain-neg">← out</b><b className="gain-pos">in →</b></span><span /></div>
      <ul>
        {rows.map(r => (
          <li key={r.name}>
            <span className="flow-name">{r.name}<small>{verdict(r)}</small></span>
            <span className="flow-mid">
              <span className="flow-track"><i className={r.typ >= 0 ? 'in' : 'out'}
                style={{ width: `${(Math.abs(r.typ) / max) * 50}%`, [r.typ >= 0 ? 'left' : 'right']: '50%' }} /></span>
              <span className="flow-weeks" title="Each week, oldest first">{r.xs.map((x, i) => <i key={i} className={x > 0 ? 'in' : 'out'} />)}</span>
            </span>
            <span className={`flow-val ${r.typ >= 0 ? 'gain-pos' : 'gain-neg'}`}>{bn(r.typ)}<small>/week</small></span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** a holding's return since bought, small, next to its name */
function HoldingReturn({ h, C }: { h: HoldingValue; C: 'chf' | 'eur' }) {
  const c = Number((C === 'chf' ? h.cost_chf : h.cost_eur) ?? 0)
  const v = Number((C === 'chf' ? h.costed_value_chf : h.costed_value_eur) ?? 0)
  if (!c) return null
  const r = (v - c) / c
  return <>
    <small className={`hold-ret ${r < 0 ? 'gain-neg' : 'gain-pos'}`}>{pctLabel(r)}</small>
  </>
}

const monYr = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' })

/** VT over the last 12 months (weekly) with its 200-day average (dashed) and your average buy
 *  price (orange). Point at it, or slide a finger along it, for the price that week. */
function TrendLine({ line, avg, now: nowPx }: { line: [string, number, number][]; avg: number | null; now: number | null }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 300, H = 120, pad = 6
  const vals = [...line.flatMap(p => [p[1], p[2]]), ...(avg != null ? [avg] : [])]
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const xs = line.map((_, i) => (i / (line.length - 1)) * W)
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * pad)
  const first = line[0], last = line[line.length - 1]
  const change = (last[1] - first[1]) / first[1]
  const now = nowPx ?? last[1]
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setHover(Math.max(0, Math.min(line.length - 1, Math.round(((e.clientX - r.left) / r.width) * (line.length - 1)))))
  }
  const p = hover != null ? line[hover] : null
  const usd = (v: number) => `$${v.toFixed(2)}`
  return (
    <figure className="trend" aria-label={`World stocks (VT) ${change >= 0 ? 'up' : 'down'} ${Math.abs(change * 100).toFixed(0)}% in 12 months`}>
      <div className="trend-plot" onPointerMove={at} onPointerDown={at} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-hidden="true">
          <path className="trend-ma" d={curve(xs, line.map(p => y(p[2])))} />
          {avg != null && <line className="trend-avg" x1="0" x2={W} y1={y(avg)} y2={y(avg)} />}
          <path className="trend-px" d={curve(xs, line.map(p => y(p[1])))} />
          {hover != null && <line className="trend-rule" x1={xs[hover]} x2={xs[hover]} y1="0" y2={H} />}
        </svg>
        {hover != null && <i className="trend-dot" style={{ left: `${(xs[hover] / W) * 100}%`, top: `${(y(line[hover][1]) / H) * 100}%` }} />}
        {avg != null && <span className="trend-avg-label" style={{ top: `${(y(avg) / H) * 100}%` }}>your avg {usd(avg)} · now {usd(now)} <b className={now >= avg ? 'gain-pos' : 'gain-neg'}>{now >= avg ? '+' : '−'}{Math.abs((now / avg - 1) * 100).toFixed(1)}%</b></span>}
        {p && (
          <div className="tip trend-tip" style={{ left: `${Math.min(78, Math.max(22, (xs[hover!] / W) * 100))}%` }}>
            <b>{new Date(p[0]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })}</b>
            <span>VT {usd(p[1])}</span>
            <span className="muted">200-day avg {usd(p[2])}</span>
            {avg != null && <span className={p[1] >= avg ? 'gain-pos' : 'gain-neg'}>{p[1] >= avg ? '+' : '−'}{Math.abs((p[1] / avg - 1) * 100).toFixed(1)}% vs your avg</span>}
          </div>
        )}
      </div>
      <figcaption>
        <span>{monYr.format(new Date(first[0]))}</span>
        <span className="trend-key"><i className="px" />VT {change >= 0 ? '+' : '−'}{Math.abs(change * 100).toFixed(0)}% in 12 months <i className="ma" />200-day avg
          {avg != null && <><i className="avg" />your avg</>}</span>
        <span>{monYr.format(new Date(last[0]))}</span>
      </figcaption>
    </figure>
  )
}
