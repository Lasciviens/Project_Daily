import type { ReactNode } from 'react'
import { CalendarDays, Clock } from 'lucide-react'
import { cx } from '../ui'
import { formatDate } from '../utils/dateFormat'
import { DatePopover } from './DatePopover'

const FIELD = 'inline-flex min-w-fit items-center gap-2 text-left tabular-nums data-[open]:border-accent-500'

/** A time of day on its own (HH:MM, 24 h), picked on the wheel. `children`: another face for the button than a field's. */
export function TimeInput({ value, start, onChange, label, title, disabled, className = 'input', children }: {
  /** '' or null: no time yet; the wheel then starts at `start`. */
  value: string | null
  start?: string
  onChange: (hhmm: string) => void
  label: string
  title?: string
  disabled?: boolean
  className?: string
  children?: (shown: string) => ReactNode
}) {
  return (
    <DatePopover parts="time" value={{ date: '', time: value || start || '' }} onChange={v => onChange(v.time)} label={`${label}${value ? `: ${value}` : ''}`} title={title} disabled={disabled}
      className="inline-block" buttonClassName={children ? className : cx(className, FIELD)}>
      {(v, open) => {
        const shown = open ? v.time : value || ''
        return children ? children(shown) : <><Clock className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden />{shown || <span className="text-fg-faint">HH:MM</span>}</>
      }}
    </DatePopover>
  )
}

/** A day and its time as one field ("25.12.2026 21:10"), as in the owner's picture (26.12.2026). */
export function DateTimeInput({ date, time, onChange, min, max, optional, label, disabled, className = 'input' }: {
  date: string
  time: string
  onChange: (date: string, time: string) => void
  min?: string
  max?: string
  /** May be empty: Reset empties it. */
  optional?: boolean
  label: string
  disabled?: boolean
  className?: string
}) {
  const full = /(^|\s)w-full(\s|$)/.test(className)
  return (
    <DatePopover parts="both" value={{ date, time }} onChange={v => onChange(v.date, v.time)} min={min} max={max} optional={optional} disabled={disabled}
      label={date ? `${label}: ${formatDate(date)} ${time}` : label} className={full ? 'block w-full' : 'inline-block'} buttonClassName={cx(className, FIELD, full && 'w-full')}>
      {v => <><CalendarDays className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden />{v.date ? `${formatDate(v.date)} ${v.time}` : <span className="text-fg-faint">DD.MM.YYYY</span>}</>}
    </DatePopover>
  )
}
