import type { Transaction, Transfer } from '../lib/types'
import { inCur, useStore } from '../lib/store'
import { dayLabel, money } from '../lib/format'
import { discard } from '../lib/outbox'

/** a row saved on the phone only: tapping offers to delete it */
function tapPending(id: string, why: true | string) {
  const msg = why === true
    ? 'Saved on this phone. It goes to franco as soon as there’s a connection.\n\nDelete it instead?'
    : `franco couldn’t save this: ${why}\n\nDelete it?`
  if (confirm(msg)) discard(id)
}

/** Transactions grouped by day. Tap a row to edit. */
type Row = { tx: Transaction } | { tr: Transfer }
const rowDate = (r: Row) => ('tx' in r ? r.tx.date : r.tr.date)

export default function TxList({ items, transfers = [], empty }: { items: Transaction[]; transfers?: Transfer[]; empty?: string }) {
  const { currency, catName, accName, editTx, editTransfer } = useStore()
  if (!items.length && !transfers.length) return <p className="empty">{empty ?? 'Nothing here yet.'}</p>

  // newest first; a day's transfers after its transactions
  const rows: Row[] = [...items.map(tx => ({ tx })), ...transfers.map(tr => ({ tr }))]
    .sort((a, b) => rowDate(b).localeCompare(rowDate(a)) || (('tx' in a ? 0 : 1) - ('tx' in b ? 0 : 1)))
  const days: [string, Row[]][] = []
  for (const r of rows) {
    const last = days.at(-1)
    if (last && last[0] === rowDate(r)) last[1].push(r)
    else days.push([rowDate(r), [r]])
  }

  return (
    <div className="txlist">
      {days.map(([date, rows]) => (
        <section key={date}>
          <h3 className="day">{dayLabel(date)}</h3>
          <ul>
            {rows.map(r => {
              if ('tr' in r) {
                const f = r.tr
                return (
                  <li key={f.id}>
                    <button className={`tx${f.pending ? ' pending' : ''}`} onClick={() => f.pending ? tapPending(f.id, f.pending) : editTransfer(f)}>
                      <span className="tx-main">
                        <span className="tx-cat">Transfer</span>
                        <span className="tx-detail">{accName(f.from_account)} → {accName(f.to_account)}{f.note ? ` · ${f.note}` : ''}</span>
                      </span>
                      <span className="tx-amt"><span className="transfer">{money(f.amount, f.currency)}</span>
                        {f.pending && <span className="tx-sub wait">{f.pending === true ? 'Waiting to sync' : 'Not saved'}</span>}</span>
                    </button>
                  </li>
                )
              }
              const t = r.tx
              // offline entries in another currency aren't converted yet
              const unconverted = t.pending && (currency === 'CHF' ? t.amount_chf : t.amount_eur) == null
              const v = unconverted ? t.amount : inCur(t, currency)
              const cur = unconverted ? t.currency : currency
              const foreign = t.currency !== currency && !unconverted
              const forMonth = t.budget_month && t.budget_month.slice(0, 7) !== t.date.slice(0, 7)
                ? `for ${new Date(t.budget_month + 'T12:00:00').toLocaleDateString('en-GB', { month: 'long' })}` : null
              const detail = [t.payee, t.note, t.account_id ? accName(t.account_id) : null, forMonth].filter(Boolean).join(' · ')
              return (
                <li key={t.id}>
                  <button className={`tx${t.pending ? ' pending' : ''}`} onClick={() => t.pending ? tapPending(t.id, t.pending) : editTx(t)}>
                    <span className="tx-main">
                      <span className="tx-cat">{catName(t.category_id)}</span>
                      {detail && <span className="tx-detail">{detail}</span>}
                    </span>
                    <span className="tx-amt">
                      {/* expenses plain, income and refunds with a + */}
                      <span className={t.type === 'income' ? 'in' : v < 0 ? 'refund' : ''}>
                        {t.type === 'income'
                          ? money(v, cur, { sign: true })
                          : v < 0 ? money(-v, cur, { sign: true }) : money(v, cur)}
                      </span>
                      {t.pending ? (
                        <span className="tx-sub wait">{t.pending === true ? 'Waiting to sync' : 'Not saved'}</span>
                      ) : (foreign || t.status === 'planned') && (
                        <span className="tx-sub">
                          {t.status === 'planned' ? 'Planned' : money(t.amount, t.currency)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
