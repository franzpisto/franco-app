import type { AccountKind } from './types'

export const KINDS: { kind: AccountKind; label: string; color: string }[] = [
  { kind: 'bank', label: 'Bank accounts', color: 'var(--k-bank)' },
  { kind: 'cash', label: 'Cash', color: 'var(--k-cash)' },
  { kind: 'equity', label: 'Equities & ETFs', color: 'var(--k-equity)' },
  { kind: 'crypto', label: 'Crypto', color: 'var(--k-crypto)' },
  { kind: 'pension', label: 'Pension fund', color: 'var(--k-pension)' },
  { kind: 'property', label: 'Property', color: 'var(--k-property)' },
  { kind: 'other', label: 'Other assets', color: 'var(--k-other)' },
  { kind: 'debt', label: 'Debts', color: 'var(--critical)' },
]
export const kindLabel = (k: AccountKind) => KINDS.find(x => x.kind === k)!.label

