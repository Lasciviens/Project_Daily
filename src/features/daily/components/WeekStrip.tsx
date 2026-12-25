import { useState } from 'react'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cx } from '../../../shared/ui'
import { addDays, addWeeks, startOfWeek, isToday, isSameDay, getISOWeek } from 'date-fns'
import { formatWeekdayDate, formatWeekday } from '../../../shared/utils/dateFormat'
import { useTasksByWeek } from '../../todo/hooks/useTodos'
import { useCalendarTasks } from '../hooks/useCalendarTasks'

// ─────────────────────────────────────────────────────────────────────────────
//  WeekStrip — the hero surface's top band: 7 fixed day cells for the week
//  containing the viewed date — the one week view since the Week tab and its
//  week card went (owner, 23.11.2026). Chevrons
//  browse weeks WITHOUT changing the viewed day; clicking a cell commits it.
//  Fixed-slot by construction: always 7 cells, always the same geometry.
// ─────────────────────────────────────────────────────────────────────────────

interface Props {
  viewDate:   Date
  onDayClick: (d: Date) => void
}

export function WeekStrip({ viewDate, onDayClick }: Props) {
  // Browse offset relative to the viewed date's week; resets whenever the
  // viewed date changes (adjust-during-render — no setState-in-effect).
  const viewKey = formatLocalDate(viewDate)
  const [nav, setNav] = useState({ key: viewKey, offset: 0 })
  if (nav.key !== viewKey) setNav({ key: viewKey, offset: 0 })
  const offset = nav.key === viewKey ? nav.offset : 0

  const weekStart = addWeeks(startOfWeek(viewDate, { weekStartsOn: 1 }), offset)
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))

  const weekEnd = addDays(weekStart, 6)
  const { data: tasks } = useTasksByWeek(weekStart, weekEnd)

  // The month's rule (owner, 07.12.2026: "Every task without a time" stays off the calendar, and the week strip
  // follows it): a day's number is its open tasks with a time that day plus the repeat days with a time still to
  // do (useCalendarTasks). Anytime tasks — dated, undated or overdue — are the Day plan's ANYTIME rows only.
  const calendar = useCalendarTasks(formatLocalDate(weekStart), formatLocalDate(weekEnd), tasks)
  const openCount = (d: Date) => (tasks && calendar.answered ? calendar.countsOn(formatLocalDate(d)).open : 0)

  const chevron = 'grid min-h-[44px] min-w-[32px] place-items-center rounded-control text-fg-faint transition-colors duration-150 hover:bg-surface-hover hover:text-fg'

  return (
    <div className="flex items-center gap-1 border-b border-line px-2 py-1.5 sm:px-3">
      <button type="button" onClick={() => setNav({ key: viewKey, offset: offset - 1 })} className={chevron} aria-label="Previous week">
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </button>

      <div data-step-view={formatLocalDate(days[0])} className="grid max-w-[25rem] flex-1 grid-cols-7 gap-1">
        {days.map(d => {
          const viewed = isSameDay(d, viewDate)
          const today  = isToday(d)
          const count  = openCount(d)
          return (
            <button
              key={d.toISOString()}
              type="button"
              onClick={() => onDayClick(d)}
              aria-pressed={viewed}
              aria-label={formatWeekdayDate(d, 'long')}
              className={cx(
                'slide-tab flex min-h-[48px] flex-col items-center justify-center rounded-control px-1 py-1 transition-colors duration-150',
                viewed ? 'text-on-accent'
                  : today ? 'ring-1 ring-inset ring-accent-500/60 hover:bg-surface-hover'
                  : 'hover:bg-surface-hover',
              )}
            >
              <span className={cx('text-micro font-semibold uppercase leading-none', viewed ? 'opacity-80' : 'text-fg-faint')}>
                {formatWeekday(d)}
              </span>
              <span className={cx('text-ui font-bold leading-tight tabular-nums', !viewed && 'text-fg')}>
                {d.getDate()}
              </span>
              <span className="flex h-3 items-center gap-0.5 leading-none">
                {count > 0 && (
                  // The soft badge on the filled day too: white on accent-700 is 2.1:1 in dark.
                  <span className="rounded-sm bg-accent-50 px-1 text-micro font-semibold leading-none tabular-nums text-accent-700">
                    {count}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <button type="button" onClick={() => setNav({ key: viewKey, offset: offset + 1 })} className={chevron} aria-label="Next week">
        <ChevronRight className="h-4 w-4" aria-hidden />
      </button>
      <span className="ml-auto hidden whitespace-nowrap pr-1 text-micro font-semibold tabular-nums text-fg-faint sm:block">
        Wk {getISOWeek(weekStart)}
      </span>
    </div>
  )
}
