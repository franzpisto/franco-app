import { useStore } from '../lib/store'
import type { Currency } from '../lib/types'

export default function CurrencyToggle() {
  const { currency, setCurrency } = useStore()
  return (
    <div className="seg" role="radiogroup" aria-label="Show amounts in">
      {(['EUR', 'CHF'] as Currency[]).map(c => (
        <button key={c} role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)}>
          {c === 'EUR' ? '€' : 'CHF'}
        </button>
      ))}
    </div>
  )
}
