import type { Tone } from './Tone'
import { cx } from './cx'

const share = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100)

/** How far something is (0–1): one bar, 6 px high. The accent, a status's `tone`, or a colour of its own (a chart's, a macro's). */
export function ProgressBar({ value, label, tone, color, saving, className }: {
  value: number; label: string; tone?: Tone; color?: string
  /** With what is not stored yet (0–1): that part shows at once, a shade lighter. */
  saving?: number
  className?: string
}) {
  const fill = (to: number) => <div data-tone={tone} className={cx('bar-fill h-full rounded-full', !tone && !color && 'bg-accent-500')} style={{ width: `${share(to)}%`, backgroundColor: color ?? (tone && 'rgb(var(--tone))') }} />
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share(saving ?? value)} aria-label={label} className={cx('h-1.5 overflow-hidden rounded-full bg-surface-2', saving !== undefined && 'relative', className)}>
      {saving === undefined ? fill(value) : <><div className="is-saving absolute inset-0">{fill(saving)}</div><div className="relative h-full">{fill(value)}</div></>}
    </div>
  )
}
