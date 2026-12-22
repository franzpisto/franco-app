import { useEffect, useState } from 'react'

const Q = '(min-width: 1024px)'

/** true on screens where the desktop layout applies */
export function useWide() {
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(Q).matches)
  useEffect(() => {
    const m = matchMedia(Q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}
