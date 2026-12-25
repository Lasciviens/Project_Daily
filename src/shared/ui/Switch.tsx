import { cx } from './cx'
import { HapticInput } from './HapticInput'

/**
 * An on/off control (THEME §5): the accent track when on. `md` keeps a 44px touch row of its own (a settings row);
 * `sm` sits inside a row that is already the touch target (the item screen's All-day, Date). The browser's own switch
 * lies over it, so an iPhone gives its small tap in the hand (HapticInput).
 */
export function Switch({ on, onChange, label, disabled, size = 'md' }: {
  on: boolean
  onChange: (v: boolean) => void
  /** What it switches, for screen readers ("All-day"). */
  label: string
  disabled?: boolean
  size?: 'sm' | 'md'
}) {
  return (
    <span className={cx('press-feedback relative flex shrink-0 items-center', disabled && 'opacity-50', size === 'md' ? 'min-h-[44px] px-1' : 'py-1')}>
      {/* The thumb in rem like the track: at another Display scale it stays inside it (it ran out at 80 % in the harness). */}
      <span aria-hidden className={cx('relative inline-block h-6 w-11 rounded-full border transition-colors duration-200 motion-reduce:transition-none',
        on ? 'border-accent-600 bg-accent-500' : 'border-line-strong bg-surface-2')}>
        <span className={cx('absolute left-0.5 top-0.5 h-[1.125rem] w-[1.125rem] rounded-full bg-surface shadow transition-transform duration-200 ease-out motion-reduce:transition-none',
          on && 'translate-x-[1.25rem]')} />
      </span>
      <HapticInput checked={on} onChange={() => onChange(!on)} label={label} disabled={disabled} role="switch" />
    </span>
  )
}
