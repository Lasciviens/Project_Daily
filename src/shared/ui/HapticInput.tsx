import { useLayoutEffect, useRef } from 'react'

/** A tap that changed nothing (a question answered No, a refused write) leaves the switch as it was drawn after this. */
const SETTLE_MS = 600

/**
 * The browser's own switch, see-through, laid over a control the app draws itself (Tick, Switch). Why: Safari gives the
 * iPhone's small tap in the hand for `<input type="checkbox" switch>` (iOS 18 on) and for nothing else a web app has —
 * the Vibration API does not exist there. The owner tried eight ways of building it on their own iPhone (25.12.2026: "All
 * of them works"); this is number 7. Only a real finger on the switch does it, so it must be the thing that is tapped,
 * never clicked by code. Every other browser sees a plain checkbox. The parent is `relative`; keyboard: Space, as any
 * checkbox, and Enter as the buttons it replaced had.
 *
 * Not React's own `checked`: React would turn the switch back in the same moment as the tap and on again once the value
 * has changed, which is not what was tried. The switch keeps the finger's answer and follows the value when it changes.
 */
export function HapticInput({ id, checked, onChange, label, disabled, role }: {
  id?: string
  checked: boolean
  onChange: () => void
  /** Left out only where a `<label htmlFor>` names it (SwitchLine). */
  label?: string
  disabled?: boolean
  role: 'checkbox' | 'switch'
}) {
  const input = useRef<HTMLInputElement>(null)
  const value = useRef(checked)
  const settle = () => { if (input.current) input.current.checked = value.current }
  useLayoutEffect(() => { value.current = checked; settle() }, [checked])
  const tapped = () => { onChange(); setTimeout(settle, SETTLE_MS) }
  return (
    <input ref={input} id={id} type="checkbox" switch="" role={role} aria-label={label} defaultChecked={checked} disabled={disabled}
      onChange={tapped}
      // Its own keys only: a row around it opens on them, and a popup must still hear Escape.
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); onChange() }
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
      }}
      className="haptic-input absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default" />
  )
}
