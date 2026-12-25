import { cx } from './cx'

/**
 * The browser's own switch, see-through, laid over a control the app draws itself (Tick, Switch). Why: Safari gives the
 * iPhone's small tap in the hand for `<input type="checkbox" switch>` (iOS 18 on) and for nothing else a web app has —
 * the Vibration API does not exist there. The owner felt it on the demo page (25.12.2026: "Haptic feedback worked here").
 * Only a real finger on the switch does it, so it must be the thing that is tapped, never clicked by code. Every other
 * browser sees a plain checkbox. The parent is `relative`; keyboard: Space, as any checkbox, and Enter as the buttons it
 * replaced had.
 */
export function HapticInput({ checked, onChange, label, disabled, role, className }: {
  checked: boolean
  onChange: () => void
  label: string
  disabled?: boolean
  role: 'checkbox' | 'switch'
  className?: string
}) {
  return (
    <input type="checkbox" switch="" role={role} aria-label={label} checked={checked} disabled={disabled}
      onChange={onChange}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onChange() } e.stopPropagation() }}
      className={cx('haptic-input absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default', className)} />
  )
}
