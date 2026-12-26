import { cx } from './cx'
import { HapticInput } from './HapticInput'

/**
 * An on/off control (THEME §5): the accent track when on. `md` keeps a 44px touch row of its own (a settings row);
 * `sm` sits inside a row that is already the touch target (the item screen's All-day, Date), `xs` in a row of small text. The browser's own switch
 * lies over it, so an iPhone gives its small tap in the hand (HapticInput).
 */
export function Switch({ id, on, onChange, label, disabled, size = 'md' }: {
  id?: string
  on: boolean
  onChange: (v: boolean) => void
  /** What it switches, for screen readers ("All-day"); left out only where a `<label htmlFor>` names it (SwitchLine). */
  label?: string
  disabled?: boolean
  size?: 'xs' | 'sm' | 'md'
}) {
  return (
    <span className={cx('press-feedback relative flex shrink-0 items-center', disabled && 'opacity-50', size === 'md' ? 'min-h-[44px] px-1' : size === 'sm' && 'py-1')}>
      {/* The thumb in rem like the track: at another Display scale it stays inside it (it ran out at 80 % in the harness). */}
      <span aria-hidden className={cx('switch-track relative inline-block rounded-full transition-colors duration-300', size === 'xs' ? 'h-[1.375rem] w-[2.875rem]' : 'h-7 w-[3.75rem]', on ? 'bg-accent-500' : 'bg-fg-faint/40')}>
        <span className={cx('switch-thumb absolute left-[2px] top-[2px] rounded-full', size === 'xs' ? 'h-[1.125rem] w-[1.75rem]' : 'h-6 w-9', on && (size === 'xs' ? 'translate-x-[0.875rem]' : 'translate-x-5'))} />
      </span>
      <HapticInput id={id} checked={on} onChange={() => onChange(!on)} label={label} disabled={disabled} role="switch" />
    </span>
  )
}
