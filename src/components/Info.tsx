import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * An (i) that shows an explanation only when tapped: how a figure is worked
 * out, where it comes from. The bubble sits under the button, kept inside the
 * screen; a tap elsewhere, Escape or scrolling closes it.
 */
export default function Info({ children, label }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const w = Math.min(320, innerWidth - 32)
    setPos({ top: r.bottom + 8, left: Math.max(16, Math.min(r.left - 12, innerWidth - 16 - w)) })
  }, [open])

  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    addEventListener('scroll', close, { capture: true, passive: true })
    addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
      removeEventListener('scroll', close, { capture: true })
      removeEventListener('resize', close)
    }
  }, [open])

  return (
    <span className="info">
      <button ref={btn} type="button" className="info-btn" aria-expanded={open} aria-label={label ?? 'How this works'}
        onClick={e => { e.stopPropagation(); e.preventDefault(); setOpen(o => !o) }}>i</button>
      {label && <button type="button" className="info-label" onClick={e => { e.preventDefault(); setOpen(o => !o) }}>{label}</button>}
      {open && pos && (
        <span ref={pop} className="info-pop" role="note" style={{ top: pos.top, left: pos.left }}>{children}</span>
      )}
    </span>
  )
}
