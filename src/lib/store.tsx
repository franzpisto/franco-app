import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { onSynced } from './outbox'
import { onFresh } from './offline'
import type { AccountLite, Category, Currency, MonthSummary, SheetInit, Transaction, Transfer, Trip } from './types'

interface Store {
  session: Session
  categories: Category[]
  trips: Trip[]
  accounts: AccountLite[]
  accName: (id: string | null | undefined) => string
  summaries: MonthSummary[]
  /** future months an entry already paid counts for (e.g. a flight paid now for December) */
  ahead: string[]
  currency: Currency
  setCurrency: (c: Currency) => void
  /** bumps after any write so screens refetch */
  version: number
  refresh: () => void
  catName: (id: string) => string
  /** open the add/edit sheet */
  editTx: (tx: Partial<Transaction> | null) => void
  editTransfer: (t: Partial<Transfer>) => void
}

const Ctx = createContext<Store | null>(null)

export function useStore() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useStore outside provider')
  return s
}

export function StoreProvider({ session, children, onEdit }: {
  session: Session
  children: ReactNode
  onEdit: (init: SheetInit | null) => void
}) {
  const [categories, setCategories] = useState<Category[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [accounts, setAccounts] = useState<AccountLite[]>([])
  const [summaries, setSummaries] = useState<MonthSummary[]>([])
  const [ahead, setAhead] = useState<string[]>([])
  const [currency, setCurrencyState] = useState<Currency>(() => {
    try { return (localStorage.getItem('franco.currency') as Currency) || 'EUR' } catch { return 'EUR' }
  })
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion(v => v + 1), [])

  // reload when entries made offline reached the database, and when the connection is back
  useEffect(() => {
    const offFresh = onFresh(refresh)
    const off = onSynced(refresh)
    addEventListener('online', refresh)
    return () => { off(); offFresh(); removeEventListener('online', refresh) }
  }, [refresh])

  // categories, trips, settings: once (and after writes)
  useEffect(() => {
    let live = true
    ;(async () => {
      const [c, t, s, a] = await Promise.all([
        supabase.from('categories').select('id,type,name,sort_order,archived').order('type').order('sort_order'),
        supabase.from('trips').select('id,name,start_date,end_date').order('start_date', { ascending: false, nullsFirst: false }),
        supabase.from('user_settings').select('display_currency').maybeSingle(),
        supabase.from('accounts').select('id,name,kind,currency,card_names').eq('archived', false).order('sort_order').order('name'),
      ])
      if (!live) return
      if (c.data) setCategories(c.data as Category[])
      if (t.data) setTrips(t.data as Trip[])
      if (a.data) setAccounts(a.data as AccountLite[])
      if (s.data?.display_currency) setCurrencyState(s.data.display_currency as Currency)
    })()
    return () => { live = false }
  }, [version])

  // month summaries for the strip and stats
  useEffect(() => {
    let live = true
    // up to this month: prepaid yearly costs already booked for months to come don't make them months
    const d = new Date(), thisMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
    supabase.from('monthly_summary').select('*').lte('month', thisMonth).order('month').then(({ data }) => {
      if (live && data) setSummaries(data as MonthSummary[])
    })
    // entries paid already that count for a month to come: that month gets a place in the strip
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    supabase.from('transactions').select('budget_month').gt('budget_month', thisMonth).lte('date', today)
      .then(({ data }) => {
        if (live) setAhead([...new Set((data ?? []).map(r => String(r.budget_month).slice(0, 7)))].sort())
      })
    return () => { live = false }
  }, [version])

  const setCurrency = useCallback((c: Currency) => {
    setCurrencyState(c)
    try { localStorage.setItem('franco.currency', c) } catch { /* private mode */ }
    supabase.from('user_settings').upsert({ user_id: session.user.id, display_currency: c }).then(() => {})
  }, [session.user.id])

  const catName = useCallback(
    (id: string) => categories.find(c => c.id === id)?.name ?? '—',
    [categories],
  )

  const accName = useCallback(
    (id: string | null | undefined) => accounts.find(a => a.id === id)?.name ?? '—',
    [accounts],
  )
  const editTransfer = useCallback((t: Partial<Transfer>) => onEdit({ transfer: t }), [onEdit])

  const value = useMemo<Store>(() => ({
    session, categories, trips, accounts, accName, summaries, ahead, currency, setCurrency, version, refresh, catName,
    editTx: onEdit, editTransfer,
  }), [session, categories, trips, accounts, accName, summaries, ahead, currency, setCurrency, version, refresh, catName, onEdit, editTransfer])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** value of a transaction / summary in the chosen currency */
export const inCur = (row: { amount_eur?: number | null; amount_chf?: number | null }, c: Currency) =>
  Number((c === 'CHF' ? row.amount_chf : row.amount_eur) ?? 0)
