import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { IconButton, cx, dayCircle } from '../ui'
import { formatWeekday, formatWeekdayDate } from '../utils/dateFormat'
import { formatLocalDate } from '../utils/dateUtils'
import { useTodayStr } from '../hooks/useToday'

/**
 * A week to pick a day in, one look on Home, Personal and the meal plan: MON–SUN over the number, marked as on the date
 * picker (chosen: a filled circle, today: the accent on its soft circle), and a line under it for what the page counts.
 * ‹ › (`onWeek`) step a week. Always seven cells of one size, so nothing moves from week to week.
 */
export function DayStrip({ days, chosen, onPick, onWeek, note, faded, holiday, className }: {
  /** The seven days, Monday first. */
  days: readonly Date[]
  /** yyyy-MM-dd */
  chosen: string
  onPick: (day: string) => void
  onWeek?: (step: -1 | 1) => void
  /** Under the number: open tasks, kcal. Given on any day, every day keeps its line. */
  note?: (day: string) => ReactNode
  /** Days that are over, dimmed. */
  faded?: (day: string) => boolean
  /** A public holiday's name: its number is red, as on a Norwegian calendar, and the name is read aloud. */
  holiday?: (day: string) => string | null
  className?: string
}) {
  const today = useTodayStr()
  const arrow = (step: -1 | 1) => onWeek && (
    <IconButton label={step < 0 ? 'Previous week' : 'Next week'} onClick={() => onWeek(step)} className="!w-8 shrink-0 text-fg-faint hover:text-fg-2">{step < 0 ? <ChevronLeft /> : <ChevronRight />}</IconButton>
  )
  return (
    <div className={cx('flex items-center gap-0.5', className)}>
      {arrow(-1)}
      <div role="group" aria-label="Week" data-step-view={formatLocalDate(days[0])} className="grid min-w-0 flex-1 grid-cols-7 gap-1">
        {days.map(d => {
          const day = formatLocalDate(d), isChosen = day === chosen, isToday = day === today, off = holiday?.(day) ?? null
          return (
            <button key={day} type="button" onClick={() => onPick(day)} aria-pressed={isChosen} aria-current={isToday ? 'date' : undefined} aria-label={[formatWeekdayDate(d, 'long'), off].filter(Boolean).join(' · ')} title={off ?? undefined}
              className="group flex min-w-0 flex-col items-center gap-0.5 rounded-control py-1">
              <span className="text-micro font-semibold uppercase leading-none text-fg-faint">{formatWeekday(d)}</span>
              <span data-tone={off ? 'danger' : undefined} className={cx(dayCircle({ chosen: isChosen, today: isToday }, 'w-8 text-ui font-semibold'), !isChosen && !isToday && 'group-hover:bg-surface-hover', !isChosen && !isToday && (off ? 'tone-text' : faded?.(day) ? 'text-fg-muted' : 'text-fg'))}>{d.getDate()}</span>
              {note && <span className="flex h-4 items-center text-micro leading-none tabular-nums text-fg-muted">{note(day)}</span>}
            </button>
          )
        })}
      </div>
      {arrow(1)}
    </div>
  )
}
