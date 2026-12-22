import { useEffect, useRef, useState, type FormEvent } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountKind, AccountValue, HoldingValue, PriceSource } from '../lib/types'
import { money, parseNumber, qty, toISODate } from '../lib/format'
import { KINDS } from '../lib/wealth'
import DateInput from './DateInput'

const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'NOK', 'SEK', 'DKK', 'CZK', 'PLN', 'JPY', 'CAD', 'AUD']
const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const SOURCES: { s: PriceSource; label: string; hint: string }[] = [
  { s: 'coingecko', label: 'CoinGecko', hint: 'Crypto by ticker or name: BTC, ETH, solana' },
  { s: 'yahoo', label: 'Yahoo', hint: 'Yahoo Finance ticker: VWRL.SW, NESN.SW, AAPL, BTC-EUR' },
  { s: 'manual', label: 'Manual', hint: 'You type the price; update it when you like' },
]

interface Buy { id: string; date: string; quantity: number; price: number; currency: string }
interface Found { source_id: string; name: string; price: number; currency: string }

/** Add or edit an account: its balance, and (crypto, equities) its holdings. */
export default function AccountSheet({ account, holdings, onCreated, onClose }: {
  account: AccountValue | null
  holdings: HoldingValue[]
  onCreated: (id: string) => void
  onClose: () => void
}) {
  const { refresh, currency: shown } = useStore()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [id, setId] = useState(account?.id ?? null)
  const [name, setName] = useState(account?.name ?? '')
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? 'bank')
  const [currency, setCurrency] = useState(account?.currency ?? 'CHF')
  const [cards, setCards] = useState((account?.card_names ?? []).join(', '))
  const [opened, setOpened] = useState('')
  const [every, setEvery] = useState('')
  useEffect(() => {
    if (!account?.id) return
    supabase.from('accounts').select('opened_on,statement_every').eq('id', account.id).maybeSingle()
      .then(({ data }) => { setOpened(data?.opened_on ?? ''); setEvery(data?.statement_every ?? '') })
  }, [account?.id])
  const [balance, setBalance] = useState('')
  // pension: the part you can't take out (the BVG minimum on the certificate)
  const [locked, setLocked] = useState('')
  const [balDate, setBalDate] = useState(toISODate(new Date()))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // new holding
  const [source, setSource] = useState<PriceSource>(kind === 'crypto' ? 'coingecko' : 'yahoo')
  const [symbol, setSymbol] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [hQty, setHQty] = useState('')
  const [mPrice, setMPrice] = useState('')
  const [mCur, setMCur] = useState('CHF')
  const [hMsg, setHMsg] = useState<string | null>(null)
  const [cPrice, setCPrice] = useState('')
  const [cCur, setCCur] = useState('CHF')
  const [cDate, setCDate] = useState('')
  // purchases of one holding, shown when you tap its "Paid …" line
  const [costFor, setCostFor] = useState<string | null>(null)
  const [buys, setBuys] = useState<Buy[]>([])
  const [eCost, setECost] = useState({ qty: '', price: '', cur: 'CHF', date: toISODate(new Date()) })

  useEffect(() => {
    const d = dialogRef.current
    if (d && !d.open) d.showModal()
  }, [])
  useEffect(() => { setSource(kind === 'crypto' ? 'coingecko' : 'yahoo'); setFound(null) }, [kind])

  const invested = kind === 'crypto' || kind === 'equity' || kind === 'other'
  const cardList = () => cards.split(',').map(c => c.trim()).filter(Boolean)
  const payable = kind === 'bank' || kind === 'cash' || kind === 'debt'
  const balanceLabel = kind === 'debt' ? 'Amount owed' : invested ? 'Cash in this account' : 'Balance'

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError('Give the account a name.')
    const b = balance.trim() ? parseNumber(balance) : null
    if (balance.trim() && b == null) return setError('The balance should be a number, like 12500 or 1’250.40.')
    const lk = kind === 'pension' && locked.trim() ? parseNumber(locked) : null
    if (kind === 'pension' && locked.trim() && lk == null) return setError('The locked part should be a number, like 6021.85.')
    setBusy(true); setError(null)
    let accId = id
    if (accId) {
      const { error } = await supabase.from('accounts').update({ name: name.trim(), kind, currency, card_names: cardList(), opened_on: opened || null, statement_every: every || null }).eq('id', accId)
      if (error) { setBusy(false); return setError(error.message) }
    } else {
      const { data, error } = await supabase.from('accounts').insert({ name: name.trim(), kind, currency, card_names: cardList(), opened_on: opened || null, statement_every: every || null }).select('id').single()
      if (error) { setBusy(false); return setError(error.message) }
      accId = data.id as string
      setId(accId)
    }
    if (b != null) {
      const { error } = await supabase.from('balances')
        .upsert({ account_id: accId, date: balDate, amount: b, created_at: new Date().toISOString(),
          ...(kind === 'pension' ? { locked: lk } : {}) }, { onConflict: 'account_id,date' })
      if (error) { setBusy(false); return setError(error.message) }
    }
    setBusy(false)
    setBalance(''); setLocked('')
    refresh()
    // a new crypto/equity account stays open so you can add what's in it
    if (!account && invested) onCreated(accId!)
    else onClose()
  }

  async function lookup() {
    if (!symbol.trim()) return
    setHMsg('Looking it up…'); setFound(null)
    const { data, error } = await supabase.rpc('lookup_holding', { p_source: source, p_symbol: symbol.trim() })
    if (error) return setHMsg(error.message)
    if (!data?.ok) return setHMsg(data?.message ?? 'Not found.')
    setFound(data as Found)
    setCCur((data as Found).currency)
    setHMsg(null)
  }

  // the symbol you found is already in this account → this is another purchase of it
  const existing = found ? holdings.find(h => h.source === source && h.source_id === found.source_id) : undefined

  async function addHolding() {
    if (!id) return
    const q = parseNumber(hQty)
    if (q == null || q <= 0) return setHMsg('Type how many you bought, like 0.15 or 120.')
    const cp = cPrice.trim() ? parseNumber(cPrice) : null
    if (cPrice.trim() && (cp == null || cp < 0)) return setHMsg('The buy price should be a number, like 42500 or 98.40.')
    let args
    if (source === 'manual') {
      const p = parseNumber(mPrice)
      if (!symbol.trim() || p == null) return setHMsg('Give it a name and a price.')
      args = { p_source_id: symbol.trim().toLowerCase(), p_symbol: symbol.trim(), p_name: symbol.trim(),
               p_manual_price: p, p_manual_currency: mCur }
    } else {
      if (!found) return setHMsg('Find the symbol first.')
      args = { p_source_id: found.source_id, p_symbol: existing?.symbol ?? symbol.trim().toUpperCase(), p_name: found.name }
    }
    const { error } = await supabase.rpc('add_buy', {
      p_account: id, p_source: source, p_quantity: q, ...args,
      p_price: cp, p_currency: cp != null ? cCur : null, p_date: cDate || toISODate(new Date()),
    })
    if (error) return setHMsg(error.message)
    setSymbol(''); setHQty(''); setMPrice(''); setFound(null); setHMsg(null); setCPrice(''); setCDate('')
    if (costFor) loadBuys(costFor)
    refresh()
    // past prices for the growth chart (only fetched once per symbol)
    supabase.rpc('backfill_price_history').then(() => refresh())
  }

  async function setQuantity(h: HoldingValue, s: string) {
    const q = parseNumber(s)
    if (q == null || q === Number(h.quantity)) return
    await supabase.from('holdings').update({ quantity: q }).eq('id', h.id)
    refresh()
  }

  async function removeHolding(h: HoldingValue) {
    if (!confirm(`Remove ${h.symbol} from this account?`)) return
    await supabase.from('holdings').delete().eq('id', h.id)
    refresh()
  }

  async function removeAccount() {
    if (!id || !confirm(`Delete ${name} with its balances and holdings?`)) return
    const { error } = await supabase.from('accounts').delete().eq('id', id)
    if (error) return setError(error.message)
    refresh()
    onClose()
  }

  const val = (h: HoldingValue) => (shown === 'CHF' ? h.value_chf : h.value_eur)
  const costOf = (h: HoldingValue) => (shown === 'CHF' ? h.cost_chf : h.cost_eur)
  const costedVal = (h: HoldingValue) => (shown === 'CHF' ? h.costed_value_chf : h.costed_value_eur)

  // the move of the price alone, in the asset's own currency (what brokers show),
  // shown in your currency at today's rate
  function priceOnly(h: HoldingValue) {
    if (h.avg_price == null || h.price == null || !h.avg_currency || h.avg_currency !== h.price_currency) return null
    const units = Math.min(Number(h.quantity), Number(h.bought_qty ?? 0))
    const v = val(h)
    if (!units || v == null || !Number(h.quantity) || !Number(h.price)) return null
    const fx = Number(v) / (Number(h.quantity) * Number(h.price))
    return { gain: (Number(h.price) - Number(h.avg_price)) * units * fx, base: Number(h.avg_price) * units * fx }
  }

  async function loadBuys(holdingId: string) {
    const { data } = await supabase.from('holding_buys').select('id,date,quantity,price,currency')
      .eq('holding_id', holdingId).order('date')
    setBuys((data ?? []) as Buy[])
  }

  function toggleBuys(h: HoldingValue) {
    if (costFor === h.id) return setCostFor(null)
    setCostFor(h.id); setBuys([])
    setECost({ qty: h.bought_qty ? '' : qty(Number(h.quantity)), price: '', cur: h.price_currency ?? 'CHF', date: toISODate(new Date()) })
    loadBuys(h.id)
  }

  // the price of units already in the holding (quantity stays the same)
  async function recordPaid(h: HoldingValue) {
    const q = parseNumber(eCost.qty), p = parseNumber(eCost.price)
    if (q == null || q <= 0 || p == null || p < 0) return setHMsg('Type how many units and the price you paid for each.')
    const { error } = await supabase.from('holding_buys')
      .insert({ holding_id: h.id, date: eCost.date || toISODate(new Date()), quantity: q, price: p, currency: eCost.cur })
    if (error) return setHMsg(error.message)
    setHMsg(null); setECost({ ...eCost, qty: '', price: '' })
    loadBuys(h.id); refresh()
  }

  async function removeBuy(b: Buy, h: HoldingValue) {
    if (!confirm(`Remove this purchase of ${qty(Number(b.quantity))} ${h.symbol}? The quantity goes down by the same amount.`)) return
    await supabase.rpc('remove_buy', { p_buy: b.id })
    loadBuys(h.id); refresh()
  }

  return (
    <dialog ref={dialogRef} className="sheet tx-sheet" onClose={onClose} onCancel={onClose}
      onClick={e => { if (e.target === dialogRef.current) onClose() }}>
      <form onSubmit={save} className="sheet-body">
        <div className="sheet-head">
          <button type="button" className="link" onClick={onClose}>{id && !account ? 'Done' : 'Cancel'}</button>
          <h2>{id ? name || 'Account' : 'New account'}</h2>
          <button className="link strong" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          {error && <p className="error sheet-error" role="alert">{error}</p>}
        </div>

        <div className="form-list acc-name">
          <label className="form-row">
            <span>Name</span>
            <input value={name} placeholder="ZKB, Revolut, 3a VIAC…" onChange={e => setName(e.target.value)} />
          </label>
        </div>

        <div className="cat-grid" role="radiogroup" aria-label="Kind">
          {KINDS.map(k => (
            <label key={k.kind} className="cat">
              <input type="radio" name="kind" checked={kind === k.kind} onChange={() => setKind(k.kind)} />
              <span>{k.label}</span>
            </label>
          ))}
        </div>

        <div className="form-list">
          <label className="form-row">
            <span>{balanceLabel}</span>
            <input inputMode="decimal" value={balance}
              placeholder={account?.balance != null ? `now ${money(account.balance, currency)}` : '0.00'}
              onChange={e => setBalance(e.target.value)} />
          </label>
          <label className="form-row">
            <span>Currency</span>
            <select value={currency} onChange={e => setCurrency(e.target.value)}>
              {CURRENCIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          {balance.trim() && (
            <label className="form-row">
              <span>Balance on</span>
              <DateInput value={balDate} onChange={e => setBalDate(e.target.value)} />
            </label>
          )}
          {kind === 'pension' && balance.trim() && (
            <label className="form-row">
              <span>Of which locked <Info>The BVG part on the certificate. It stays in the fund until 60–65 even if you leave for the EU, so it isn’t counted in your net worth.</Info></span>
              <input inputMode="decimal" value={locked}
                placeholder={account?.locked != null ? `now ${money(Number(account.locked), currency)}` : '0.00'} onChange={e => setLocked(e.target.value)} />
            </label>
          )}
        </div>
        {kind === 'pension' && !balance.trim() && account?.locked != null && (
          <p className="form-foot">{money(Number(account.locked), currency)} of it is locked until 60–65 (the BVG part), so it isn’t counted in your net worth.</p>
        )}
        {account && account.movements > 0 && (
          <p className="form-foot"><Info label="How the balance is worked out">
            {account.stated_balance != null && account.balance_date
              ? `${money(Number(account.stated_balance), currency)} on ${new Date(account.balance_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, then `
              : 'From '}
            {account.movements} {account.movements === 1 ? 'transaction or transfer' : 'transactions and transfers'}.
            Type the figure from your bank when you want to correct it.
          </Info></p>
        )}

        <div className="form-list">
          <label className="form-row">
            <span>Opened on <Info>Optional: before this day the account didn’t exist, so it isn’t counted in your past net worth.</Info></span>
            <DateInput value={opened} onChange={e => setOpened(e.target.value)} />
          </label>
          <label className="form-row">
            <span>Statements <Info>How often this account sends one. Settings reminds you when one is due.</Info></span>
            <select value={every} onChange={e => setEvery(e.target.value)}>
              <option value="">{['bank', 'debt', 'equity'].includes(kind) ? 'Every month (default)' : 'None (default)'}</option>
              <option value="month">Every month</option>
              <option value="quarter">Every quarter</option>
              <option value="year">Every year</option>
              <option value="never">None</option>
            </select>
          </label>
          {payable && (
            <label className="form-row">
              <span>Apple Pay cards <Info>The card names as Apple Pay shows them, comma separated, so the Shortcut knows which account paid.</Info></span>
              <input value={cards} placeholder={kind === 'debt' ? 'Amex, American Express' : 'ZKB Debit'} onChange={e => setCards(e.target.value)} />
            </label>
          )}
        </div>
      </form>

      {id && invested && (
        <div className="sheet-body holdings">
          <h3 className="block-title">Holdings</h3>
          {holdings.length > 0 && (
            <ul className="hold-list">
              {holdings.map(h => (
                <li key={h.id}>
                  <span className="hold-main">
                    <b>{h.symbol}</b>
                    <span className="tx-detail">
                      {h.price != null ? `${money(h.price, h.price_currency ?? '')} · ${h.name ?? h.source_id}` : 'No price yet'}
                    </span>
                  </span>
                  <input key={`${h.id}:${h.quantity}`} className="hold-qty" inputMode="decimal" aria-label={`Quantity of ${h.symbol}`}
                    defaultValue={qty(Number(h.quantity))} onBlur={e => setQuantity(h, e.target.value)} />
                  <span className="hold-val">{val(h) != null ? money(Number(val(h)), shown, { round: true }) : '–'}</span>
                  <button type="button" className="link danger-text" onClick={() => removeHolding(h)} aria-label={`Remove ${h.symbol}`}>×</button>
                  <div className="hold-cost">
                    <button type="button" className="link inline" onClick={() => toggleBuys(h)} aria-expanded={costFor === h.id}>
                      {costOf(h) != null && val(h) != null ? (
                        <>Paid {money(Number(costOf(h)), shown, { round: true })} · {h.buys} {h.buys === 1 ? 'buy' : 'buys'}
                          {(() => {
                            const real = Number(costedVal(h)) - Number(costOf(h))
                            const p = priceOnly(h)
                            return (
                              <span className="gain-lines">
                                <span className="gain-main">If sold today <Gain value={real} base={Number(costOf(h))} currency={shown} /></span>
                                {p && h.price_currency && h.price_currency !== shown && (
                                  <span className="gain-split">
                                    = {h.symbol} price {money(p.gain, shown, { sign: true, round: true })}
                                    {' '}+ {h.price_currency} vs {shown === 'CHF' ? 'CHF' : '€'} {money(real - p.gain, shown, { sign: true, round: true })}
                                  </span>
                                )}
                              </span>
                            )
                          })()}</>
                      ) : 'Add what you paid'}
                    </button>
                  </div>
                  {costFor === h.id && (
                    <div className="hold-cost-edit">
                      {buys.length > 0 && (
                        <ul className="buys">
                          {buys.map(b => (
                            <li key={b.id}>
                              <span>{dateFmt.format(new Date(b.date))}</span>
                              <span>{qty(Number(b.quantity))} × {money(Number(b.price), b.currency)}</span>
                              <button type="button" className="link danger-text" aria-label="Remove this purchase" onClick={() => removeBuy(b, h)}>×</button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {h.bought_qty != null && Number(h.bought_qty) < Number(h.quantity) || !h.bought_qty ? (
                        <>
                          <p className="note">What you paid for the {qty(Number(h.quantity) - Number(h.bought_qty ?? 0))} {h.symbol} already here
                            (the quantity doesn’t change). New purchases go in the form below.</p>
                          <div className="grid2">
                            <label className="field"><span>Units</span>
                              <input inputMode="decimal" value={eCost.qty} onChange={e => setECost({ ...eCost, qty: e.target.value })} /></label>
                            <label className="field"><span>Price each</span>
                              <input inputMode="decimal" value={eCost.price} onChange={e => setECost({ ...eCost, price: e.target.value })} /></label>
                          </div>
                          <div className="grid2">
                            <label className="field"><span>Currency</span>
                              <select value={eCost.cur} onChange={e => setECost({ ...eCost, cur: e.target.value })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
                            <label className="field"><span>Bought on</span>
                              <DateInput value={eCost.date} onChange={e => setECost({ ...eCost, date: e.target.value })} /></label>
                          </div>
                          <button type="button" className="btn small" onClick={() => recordPaid(h)}>Save price paid</button>
                        </>
                      ) : null}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="newtrip">
            <div className="seg wide" role="radiogroup" aria-label="Price from">
              {SOURCES.map(x => (
                <button key={x.s} type="button" role="radio" aria-checked={source === x.s}
                  onClick={() => { setSource(x.s); setFound(null); setHMsg(null) }}>{x.label}</button>
              ))}
            </div>
            <p className="form-foot"><Info label="Where prices come from">{SOURCES.find(x => x.s === source)!.hint}</Info></p>
            <div className="lookup">
              <label className="field">
                <span>{source === 'manual' ? 'Name' : 'Symbol'}</span>
                <input value={symbol} autoCapitalize="characters" placeholder={source === 'coingecko' ? 'BTC' : source === 'yahoo' ? 'VWRL.SW' : 'Gold bar'}
                  onChange={e => { setSymbol(e.target.value); setFound(null) }}
                  onKeyDown={e => { if (e.key === 'Enter' && source !== 'manual') { e.preventDefault(); lookup() } }} />
              </label>
              {source !== 'manual' && <button type="button" className="btn" onClick={lookup}>Find</button>}
            </div>
            {found && <p className="found">{found.name} · {money(found.price, found.currency)}</p>}
            {source === 'manual' && (
              <div className="grid2">
                <label className="field"><span>Price each</span>
                  <input inputMode="decimal" value={mPrice} onChange={e => setMPrice(e.target.value)} /></label>
                <label className="field"><span>Currency</span>
                  <select value={mCur} onChange={e => setMCur(e.target.value)}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
              </div>
            )}
            <label className="field">
              <span>{existing ? `Units bought (you have ${qty(Number(existing.quantity))})` : 'Quantity'}</span>
              <input inputMode="decimal" value={hQty} placeholder="0.15" onChange={e => setHQty(e.target.value)} />
            </label>
            <div className="grid3">
              <label className="field"><span>Price each</span>
                <input inputMode="decimal" value={cPrice} placeholder="optional" onChange={e => setCPrice(e.target.value)} /></label>
              <label className="field"><span>Currency</span>
                <select value={cCur} onChange={e => setCCur(e.target.value)}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
              <label className="field"><span>Bought on</span>
                <DateInput value={cDate} onChange={e => setCDate(e.target.value)} /></label>
            </div>
            {hMsg && <p className="note" role="status">{hMsg}</p>}
            <button type="button" className="btn primary" onClick={addHolding}
              disabled={source !== 'manual' && !found}>{existing ? `Add purchase to ${existing.symbol}` : 'Add holding'}</button>
          </div>
        </div>
      )}

      {id && (
        <div className="sheet-body sheet-foot">
          <button type="button" className="btn danger" onClick={removeAccount}>Delete account</button>
        </div>
      )}
    </dialog>
  )
}

/** "+€ 5'296 (+143%)" in green, losses in red */
/** a return as a percentage: one decimal below 10% (+2.4%), whole above (+17%) */
export const pctLabel = (r: number) =>
  `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r * 100).toFixed(r !== 0 && Math.abs(r) < 0.1 ? 1 : 0)}%`

export function Gain({ value, base, currency }: { value: number; base: number; currency: string }) {
  const cls = value > 0 ? 'gain-pos' : value < 0 ? 'gain-neg' : ''
  const p = base ? value / base : null
  return (
    <span className={cls}>
      {money(value, currency, { sign: true, round: true })}
      {p != null && ` (${pctLabel(p)})`}
    </span>
  )
}

/** the return in the holding's own currency (VT in USD), when you're looking at another one */
export function NativeReturn({ h, shown }: { h: HoldingValue; shown: string }) {
  const price = Number(h.price ?? 0), avg = Number(h.avg_price ?? 0)
  if (!price || !avg || !h.price_currency || h.avg_currency !== h.price_currency || h.price_currency === shown) return null
  const r = (price - avg) / avg
  return <small className={`native-ret ${r < 0 ? 'gain-neg' : r > 0 ? 'gain-pos' : ''}`}>{h.price_currency} {pctLabel(r)}</small>
}
