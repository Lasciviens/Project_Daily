import { ChevronLeft, ChevronRight } from 'lucide-react'
import { whenHistorySettled } from '../hooks/useHistoryDismiss'
import { DatePopover } from './DatePopover'
import { cx } from '../ui/cx'

// ─────────────────────────────────────────────────────────────────────────────
//  THE app-wide standard date navigator: ‹ [label] › — previous on the LEFT of
//  the label, next on the RIGHT, label centered between them. Every date-based
//  view (Daily header, week calendar, meal plan, training calendar, Health
//  sections) uses this one component so stepping through time looks and works
//  identically everywhere.
//
//  Optional extras: `onToday` renders a small "Today" reset (only when not
//  already on today — pass `isToday`); with `value` and `onPick` the label
//  itself opens the app's date picker; `size` bumps touch targets for
//  page-level headers vs compact widget headers.
// ─────────────────────────────────────────────────────────────────────────────

export function DateNav({
  label, onPrev, onNext, canGoNext = true, canGoPrev = true,
  onToday, isToday, value, onPick, max, size = 'sm', labelClassName,
}: {
  label: React.ReactNode
  onPrev: () => void
  onNext: () => void
  canGoNext?: boolean
  canGoPrev?: boolean
  onToday?: () => void
  isToday?: boolean
  /** The day (yyyy-MM-dd) it stands on, and what picking another one does. */
  value?: string
  onPick?: (date: string) => void
  max?: string
  size?: 'sm' | 'md'
  labelClassName?: string
}) {
  // A pick may change the page's address: it waits until the picker's own history entry is gone (whenHistorySettled).
  // The hit box always reaches 44px; `sm` keeps a narrower 36px width so
  // compact widget headers still fit their row.
  // One height for the arrows and Today, so showing Today never makes the row taller (Personal's header grew 8px
  // on a switch to Month, where Today appears).
  const height = size === 'md' ? 'min-h-[36px] [@media(pointer:coarse)]:min-h-[44px]' : 'min-h-[44px]'
  const btn = cx(
    'grid place-items-center rounded-control text-fg-muted transition-colors duration-150',
    height,
    'hover:bg-surface-hover hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent',
    size === 'md' ? 'min-w-[44px]' : 'min-w-[36px]',
  )
  const icon = size === 'md' ? 'h-[18px] w-[18px]' : 'h-4 w-4'
  const lbl = labelClassName ?? (size === 'md'
    ? 'min-w-[130px] text-ui font-semibold text-fg'
    : 'min-w-[92px] text-meta font-semibold text-fg-2')

  return (
    <div className="flex items-center gap-0.5">
      <button type="button" onClick={onPrev} disabled={!canGoPrev} aria-label="Previous" className={btn}>
        <ChevronLeft className={icon} aria-hidden />
      </button>
      {value !== undefined && onPick ? (
        <DatePopover value={{ date: value, time: '' }} max={max} onChange={v => { if (v.date) whenHistorySettled(() => onPick(v.date)) }} title="Pick a day" className="inline-flex"
          buttonClassName={cx(lbl, height, 'rounded-control px-1 text-center tabular-nums transition-colors hover:bg-surface-hover data-[open]:text-accent-600')}>
          {() => label}
        </DatePopover>
      ) : <span className={cx(lbl, 'text-center tabular-nums')}>{label}</span>}
      <button type="button" onClick={onNext} disabled={!canGoNext} aria-label="Next" className={btn}>
        <ChevronRight className={icon} aria-hidden />
      </button>
      {onToday && !isToday && (
        <button
          type="button" onClick={onToday}
          className={cx('ml-1 rounded-control px-2.5 text-meta font-semibold text-accent-600 transition-colors duration-150 hover:bg-accent-50', height)}
        >Today</button>
      )}
    </div>
  )
}
