import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useStore } from './store'

/**
 * Fixed costs: the categories of your recurring expenses (Rent, Bills,
 * Medicals, Commute, Subscriptions…). The same rule as Home.
 */
export function useFixedCats() {
  const { version } = useStore()
  const [fixed, setFixed] = useState<Set<string>>(new Set())
  useEffect(() => {
    let live = true
    supabase.from('recurring').select('category_id,type,active').then(({ data }) => {
      if (live) setFixed(new Set(((data ?? []) as { category_id: string; type: string; active: boolean }[])
        .filter(r => r.active && r.type === 'expense').map(r => r.category_id)))
    })
    return () => { live = false }
  }, [version])
  return fixed
}

/** food: groceries, restaurants and cafés, delivery (by category name) */
export const isFood = (name: string) => /grocer|restaurant|caf[eé]|deliver|food|bar\b|lunch/i.test(name)
