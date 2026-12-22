export type TxType = 'income' | 'expense'
export type TxStatus = 'planned' | 'confirmed'
export type Currency = 'EUR' | 'CHF'

export interface Category {
  id: string
  type: TxType
  name: string
  sort_order: number
  archived: boolean
}

export interface Trip {
  id: string
  name: string
  start_date: string | null
  end_date: string | null
}

export interface Transaction {
  id: string
  date: string
  type: TxType
  category_id: string
  amount: number
  currency: string
  amount_eur: number
  amount_chf: number
  payee: string | null
  note: string | null
  payment_method: string | null
  trip_id: string | null
  trip_item: string | null
  account_id: string | null
  recurring_id?: string | null
  /** the month it counts for, when not the month it was paid (rent for next month) */
  budget_month?: string | null
  status: TxStatus
  source: 'manual' | 'apple_pay' | 'recurring' | 'import'
  /** Apple Pay at a shop franco didn't know: category to check */
  needs_review?: boolean
  /** saved on the phone, not sent yet (string: why the server refused it) */
  pending?: true | string
}

export interface MonthSummary {
  month: string // YYYY-MM-01
  income_eur: number | null
  outcome_eur: number | null
  net_eur: number | null
  income_chf: number | null
  outcome_chf: number | null
  net_chf: number | null
}

export interface CategoryMonth {
  month: string
  type: TxType
  status: TxStatus
  category_id: string
  category: string
  total_eur: number
  total_chf: number
  n: number
  notes: string | null
}

/** A month key, "YYYY-MM" */
export type MonthKey = string

export type AccountKind = 'bank' | 'cash' | 'crypto' | 'equity' | 'pension' | 'property' | 'other' | 'debt'
export type PriceSource = 'yahoo' | 'coingecko' | 'manual'

/** a row of the account_values view */
export interface AccountValue {
  id: string
  name: string
  kind: AccountKind
  currency: string
  sort_order: number
  archived: boolean
  note: string | null
  balance_date: string | null
  balance: number | null
  holdings: number
  unpriced: number
  priced_at: string | null
  value_eur: number | null
  value_chf: number | null
  cost_eur: number | null
  cost_chf: number | null
  gain_eur: number | null
  gain_chf: number | null
  stated_balance: number | null
  movements: number
  card_names: string[]
  /** part of the balance you can't use (the BVG minimum of a pension fund): not in the values */
  locked: number | null
  locked_eur: number | null
  locked_chf: number | null
}

/** a row of the holding_values view */
export interface HoldingValue {
  id: string
  account_id: string
  symbol: string
  name: string | null
  source: PriceSource
  source_id: string
  quantity: number
  price: number | null
  price_currency: string | null
  price_date: string | null
  fetched_at: string | null
  value_eur: number | null
  value_chf: number | null
  bought_qty: number | null
  buys: number | null
  first_buy: string | null
  avg_price: number | null
  avg_currency: string | null
  cost_eur: number | null
  cost_chf: number | null
  costed_value_eur: number | null
  costed_value_chf: number | null
}

/** money moved between two of your own accounts */
export interface Transfer {
  id: string
  date: string
  from_account: string
  to_account: string
  amount: number
  currency: string
  note: string | null
  /** saved on the phone, not sent yet (string: why the server refused it) */
  pending?: true | string
}

export interface AccountLite {
  id: string
  name: string
  kind: AccountKind
  currency: string
  card_names: string[]
}

/** what the add/edit sheet opens with */
export type SheetInit = Partial<Transaction> | { transfer: Partial<Transfer> }
