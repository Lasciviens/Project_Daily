import type { Tone } from './Tone'
import { cx } from './cx'

/** How far something is (0–1): one bar, 6 px high. The accent, a status's `tone`, or a colour of its own (a chart's, a macro's). */
export function ProgressBar({ value, label, tone, color, className }: { value: number; label: string; tone?: Tone; color?: string; className?: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label} className={cx('h-1.5 overflow-hidden rounded-full bg-surface-2', className)}>
      <div data-tone={tone} className={cx('bar-fill h-full rounded-full', !tone && !color && 'bg-accent-500')} style={{ width: `${pct}%`, backgroundColor: color ?? (tone && 'rgb(var(--tone))') }} />
    </div>
  )
}
