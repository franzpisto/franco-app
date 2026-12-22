import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import Info from './Info'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import type { AccountLite, SheetInit, Transaction, Transfer, Trip, TxType } from '../lib/types'
import { parseAmount, toISODate } from '../lib/format'
import { addRow } from '../lib/outbox'
import { getStatus } from '../lib/offline'
import DateInput from './DateInput'

const OFFLINE = 'You’re offline. New entries are kept on the phone, but changing saved ones needs a connection.'
/** a failed request because there's no connection, rather than a refusal */
const lost = () => !getStatus().online || !navigator.onLine

const NEW_TRIP = '__new'

/** The trip whose dates cover this day (no end date = still travelling). */
export function tripFor(date: string, trips: Trip[]) {
  return trips.find(t => t.start_date && t.start_date <= date && (!t.end_date || date <= t.end_date))
}

type Mode = TxType | 'transfer'

const LAST_ACCOUNT = 'franco.account'
function lastAccount(accounts: AccountLite[]) {
  try {
    const id = localStorage.getItem(LAST_ACCOUNT)
    return accounts.some(a => a.id === id) ? id! : ''
  } catch { return '' }
}

const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'NOK', 'SEK', 'DKK', 'CZK', 'HUF', 'PLN', 'JPY', 'CAD', 'AUD']

/** Bottom sheet to add or edit one transaction, or a transfer between your accounts. */
export default function TxSheet({ initial: init, onClose }: { initial: SheetInit | null; onClose: () => void }) {
  const { categories, trips, accounts, refresh } = useStore()
  const tr: Partial<Transfer> | null = init && 'transfer' in init ? init.transfer : null
  const initial: Partial<Transaction> | null = init && !('transfer' in init) ? init : null
  const editing = Boolean(initial?.id || tr?.id)
  const [type, setType] = useState<Mode>(tr ? 'transfer' : initial?.type ?? 'expense')
  const [accountId, setAccountId] = useState(initial?.id ? initial.account_id ?? '' : initial?.account_id ?? lastAccount(accounts))
  const [fromId, setFromId] = useState(tr?.from_account ?? lastAccount(accounts))
  const [toId, setToId] = useState(tr?.to_account ?? '')
  const [amount, setAmount] = useState(
    tr?.amount != null ? String(tr.amount) : initial?.amount != null ? String(Math.abs(initial.amount)) : '')
  const [refund, setRefund] = useState((initial?.amount ?? 0) < 0)
  const [currency, setCurrency] = useState(tr?.currency ?? initial?.currency ?? 'CHF')
  const [categoryId, setCategoryId] = useState(initial?.category_id ?? '')
  const [date, setDate] = useState(tr?.date ?? initial?.date ?? toISODate(new Date()))
  const [payee, setPayee] = useState(initial?.payee ?? '')
  const [note, setNote] = useState(tr?.note ?? initial?.note ?? '')
  const [tripId, setTripId] = useState(initial?.trip_id ?? '')
  const tripTouched = useRef(Boolean(initial?.id))
  const [tripName, setTripName] = useState('')
  const [tripStart, setTripStart] = useState(initial?.date ?? toISODate(new Date()))
  const [tripEnd, setTripEnd] = useState('')
  const [planned, setPlanned] = useState(initial?.status === 'planned')
  // the month it counts for, when not the month it was paid (a race paid now, run in October)
  const [forMonth, setForMonth] = useState(initial?.budget_month ? initial.budget_month.slice(0, 7) : '')
  // refund, trip and planned stay folded away unless used
  const [more, setMore] = useState(Boolean(initial?.trip_id || (initial?.amount ?? 0) < 0 || initial?.status === 'planned' || initial?.budget_month))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialogRef.current
    if (d && !d.open) d.showModal()
    if (!editing) setTimeout(() => amountRef.current?.focus(), 50)
  }, [editing])

  const cats = useMemo(
    () => categories.filter(c => c.type === type && (!c.archived || c.id === categoryId)),
    [categories, type, categoryId],
  )

  // switching type clears a category of the other type
  useEffect(() => {
    if (categoryId && !cats.some(c => c.id === categoryId)) setCategoryId('')
  }, [cats, categoryId])

  // a new transaction dated inside a trip goes to that trip, until you pick one yourself
  useEffect(() => {
    if (tripTouched.current) return
    setTripId(tripFor(date, trips)?.id ?? '')
  }, [date, trips])

  function pickTrip(v: string) {
    tripTouched.current = true
    setTripId(v)
    if (v === NEW_TRIP) setTripStart(date)
  }

  // accounts arrive after the sheet opens on a cold start
  useEffect(() => {
    if (!editing && !accountId && accounts.length) setAccountId(lastAccount(accounts))
    if (!editing && !fromId && accounts.length) setFromId(lastAccount(accounts))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts])

  function pickAccount(id: string) {
    setAccountId(id)
    try { if (id) localStorage.setItem(LAST_ACCOUNT, id) } catch { /* private mode */ }
  }
  function pickFrom(id: string) {
    setFromId(id)
    const a = accounts.find(x => x.id === id)
    if (a && !amount) setCurrency(a.currency)
  }

  const modes = (['expense', 'income', 'transfer'] as Mode[])
    .filter(t => !editing || (t === 'transfer') === Boolean(tr))        // a saved row keeps its kind
    .filter(t => t !== 'transfer' || accounts.length >= 2)

  async function saveTransfer(n: number) {
    if (!fromId || !toId) return setError('Pick both accounts.')
    if (fromId === toId) return setError('From and to are the same account.')
    setBusy(true); setError(null)
    const row = { date, from_account: fromId, to_account: toId, amount: n, currency, note: note.trim() || null }
    if (!tr?.id) {
      const res = await addRow('transfers', row)
      setBusy(false)
      if (res.error) return setError(res.error)
      if (!res.queued) refresh()
      return onClose()
    }
    const res = await supabase.from('transfers').update(row).eq('id', tr.id)
    setBusy(false)
    if (res.error) return setError(lost() ? OFFLINE : res.error.message)
    refresh()
    onClose()
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    const n = parseAmount(amount)
    if (n == null) return setError('Enter an amount, like 12.50.')
    if (type === 'transfer') return saveTransfer(n)
    if (!categoryId) return setError('Pick a category.')
    if (tripId === NEW_TRIP && !tripName.trim()) return setError('Give the trip a name.')
    if (tripId === NEW_TRIP && tripEnd && tripEnd < tripStart) return setError('The trip ends before it starts.')
    setBusy(true)
    setError(null)
    let trip = tripId || null
    if (tripId === NEW_TRIP) {
      if (!navigator.onLine) { setBusy(false); return setError('Creating a trip needs a connection. Save it without the trip, then add it later.') }
      const t = await supabase.from('trips')
        .insert({ name: tripName.trim(), start_date: tripStart || null, end_date: tripEnd || null })
        .select('id').single()
      if (t.error) { setBusy(false); return setError(t.error.message) }
      trip = t.data.id
      setTripId(trip!)
      tripTouched.current = true
    }
    const row = {
      type,
      amount: type === 'expense' && refund ? -n : n,
      currency,
      category_id: categoryId,
      date,
      payee: payee.trim() || null,
      note: note.trim() || null,
      trip_id: trip,
      status: planned ? 'planned' : 'confirmed',
      budget_month: forMonth && forMonth !== date.slice(0, 7) ? `${forMonth}-01` : null,
      ...(accounts.length ? { account_id: accountId || null } : {}),
    }
    if (!editing) {
      const res = await addRow('transactions', row)
      setBusy(false)
      if (res.error) return setError(res.error)
      if (!res.queued) refresh()
      return onClose()
    }
    const res = await supabase.from('transactions').update(row).eq('id', initial!.id!)
    setBusy(false)
    if (res.error) return setError(lost() ? OFFLINE : res.error.message)
    refresh()
    onClose()
  }

  async function remove() {
    const id = tr?.id ?? initial?.id
    if (!id || !confirm(tr ? 'Delete this transfer?' : 'Delete this transaction?')) return
    setBusy(true)
    const { error } = await supabase.from(tr ? 'transfers' : 'transactions').delete().eq('id', id)
    setBusy(false)
    if (error) return setError(lost() ? OFFLINE : error.message)
    refresh()
    onClose()
  }

  return (
    <dialog ref={dialogRef} className="sheet tx-sheet" onClose={onClose} onCancel={onClose}
      onClick={e => { if (e.target === dialogRef.current) onClose() }}>
      <form onSubmit={save} className="sheet-body">
        <div className="sheet-head">
          <button type="button" className="link" onClick={onClose}>Cancel</button>
          <h2>{type === 'transfer' ? (editing ? 'Edit transfer' : 'New transfer') : editing ? 'Edit transaction' : 'New transaction'}</h2>
          <button className="link strong" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          {error && <p className="error sheet-error" role="alert">{error}</p>}
        </div>

        {modes.length > 1 && <div className="seg wide" role="radiogroup" aria-label="Type">
          {modes.map(t => (
              <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}>
                {t === 'expense' ? 'Expense' : t === 'income' ? 'Income' : 'Transfer'}
              </button>
            ))}
        </div>}

        <div className="amount-hero">
          <label className="cur-pill">
            <span className="sr-only">Currency</span>
            <select aria-label="Currency" value={currency} onChange={e => setCurrency(e.target.value)}>
              {CURRENCIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <input ref={amountRef} className={`display amount-input${type === 'income' ? ' in' : ''}`} inputMode="decimal" placeholder="0.00"
            aria-label="Amount" value={amount} onChange={e => setAmount(e.target.value)} />
          {type === 'expense' && refund && <span className="refund-tag">Refund</span>}
        </div>
        {type === 'transfer' ? (
          <TransferFields accounts={accounts} fromId={fromId} toId={toId} pickFrom={pickFrom} setToId={setToId}
            date={date} setDate={setDate} note={note} setNote={setNote} />
        ) : <>
        <div className="cat-grid" role="radiogroup" aria-label="Category">
          {cats.map(c => (
            <label key={c.id} className="cat">
              <input type="radio" name="cat" value={c.id} checked={categoryId === c.id}
                onChange={() => setCategoryId(c.id)} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>

        <div className="form-list">
          <label className="form-row">
            <span>Date</span>
            <DateInput value={date} required onChange={e => setDate(e.target.value)} />
          </label>
          <label className="form-row">
            <span>{type === 'income' ? 'From' : 'Payee'}</span>
            <input value={payee} placeholder={type === 'income' ? 'Employer…' : 'Coop, SBB…'} onChange={e => setPayee(e.target.value)} />
          </label>
          <label className="form-row">
            <span>Note</span>
            <input value={note} placeholder="Optional" onChange={e => setNote(e.target.value)} />
          </label>
          {accounts.length > 0 && (
            <label className="form-row">
              <span>{type === 'income' ? 'Into' : 'Paid with'}</span>
              <select value={accountId} onChange={e => pickAccount(e.target.value)}>
                <option value="">None</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          {(more || tripId) && (
            <label className="form-row">
              <span>Trip</span>
              <select value={tripId} onChange={e => pickTrip(e.target.value)}>
                <option value="">None</option>
                {trips.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                <option value={NEW_TRIP}>New trip…</option>
              </select>
            </label>
          )}
          {more && type === 'expense' && (
            <label className="form-row switch-row">
              <span>Refund or return</span>
              <input type="checkbox" role="switch" checked={refund} onChange={e => setRefund(e.target.checked)} />
            </label>
          )}
          {(more || forMonth) && (
            <label className="form-row">
              <span>Counts for</span>
              <input type="month" value={forMonth || date.slice(0, 7)} aria-label="Month it counts for"
                onChange={e => setForMonth(e.target.value)} />
            </label>
          )}
          {(more || planned) && (
            <label className="form-row switch-row">
              <span>Planned, not paid yet</span>
              <input type="checkbox" role="switch" checked={planned} onChange={e => setPlanned(e.target.checked)} />
            </label>
          )}
        </div>
        {!more && <button type="button" className="link more-link" onClick={() => setMore(true)}>More options</button>}

        {tripId === NEW_TRIP && (
          <div className="form-list newtrip-list">
            <label className="form-row">
              <span>Trip name</span>
              <input value={tripName} placeholder="Valencia 21k" onChange={e => setTripName(e.target.value)} />
            </label>
            <label className="form-row">
              <span>From</span>
              <DateInput value={tripStart} onChange={e => setTripStart(e.target.value)} />
            </label>
            <label className="form-row">
              <span>To</span>
              <DateInput value={tripEnd} onChange={e => setTripEnd(e.target.value)} />
            </label>
            <p className="form-foot"><Info label="How trips work">Everything dated in this range, here or with Apple Pay, goes to this trip. Leave “To” empty while you’re still travelling.</Info></p>
          </div>
        )}
        </>}

        {editing && (
          <button type="button" className="btn danger" onClick={remove} disabled={busy}>{tr ? 'Delete transfer' : 'Delete transaction'}</button>
        )}
      </form>
    </dialog>
  )
}

function TransferFields({ accounts, fromId, toId, pickFrom, setToId, date, setDate, note, setNote }: {
  accounts: AccountLite[]
  fromId: string
  toId: string
  pickFrom: (id: string) => void
  setToId: (id: string) => void
  date: string
  setDate: (d: string) => void
  note: string
  setNote: (n: string) => void
}) {
  return (
    <>
      <div className="form-list">
        <label className="form-row">
          <span>From</span>
          <select value={fromId} onChange={e => pickFrom(e.target.value)}>
            <option value="">Pick…</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="form-row">
          <span>To</span>
          <select value={toId} onChange={e => setToId(e.target.value)}>
            <option value="">Pick…</option>
            {accounts.filter(a => a.id !== fromId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="form-row">
          <span>Date</span>
          <DateInput value={date} required onChange={e => setDate(e.target.value)} />
        </label>
        <label className="form-row">
          <span>Note</span>
          <input value={note} placeholder="WIR monthly" onChange={e => setNote(e.target.value)} />
        </label>
      </div>
      <p className="form-foot"><Info label="What’s a transfer">Moves money between your accounts: it isn’t spending or income. Paying a credit card bill is a transfer from the bank to the card.</Info></p>
    </>
  )
}
