import type { InputHTMLAttributes } from 'react'

/**
 * A native date field shown as dd/mm/yyyy whatever the phone's region: the
 * native input sits invisible on top, so a tap still opens the system picker.
 */
export default function DateInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const v = String(props.value ?? '')
  const shown = /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : 'dd/mm/yyyy'
  return (
    <span className="date-in">
      <span className={v ? 'date-in-text' : 'date-in-text muted'} aria-hidden="true">{shown}</span>
      <input type="date" {...props}
        onClick={e => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.() } catch { /* not allowed here */ } props.onClick?.(e) }} />
    </span>
  )
}
