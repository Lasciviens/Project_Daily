import { useState } from 'react'
import { addDays, addWeeks, startOfWeek, getISOWeek } from 'date-fns'
import { DayStrip } from '../../../shared/components/DayStrip'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { useTasksByWeek } from '../../todo/hooks/useTodos'
import { useCalendarTasks } from '../hooks/useCalendarTasks'
import { holidayShort } from '../../shop/norwayHolidays'

// ─────────────────────────────────────────────────────────────────────────────
//  WeekStrip — the hero surface's top band: the week containing the viewed
//  date (DayStrip, as on Home) — the one week view since the Week tab and its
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
  const openCount = (d: string) => (tasks && calendar.answered ? calendar.countsOn(d).open : 0)

  return (
    <div className="flex items-center gap-1 border-b border-line px-1 py-1 sm:px-3">
      <DayStrip
        className="min-w-0 flex-1 sm:max-w-[30rem]" days={days} chosen={viewKey}
        holiday={holidayShort} onPick={d => onDayClick(new Date(`${d}T00:00:00`))} onWeek={step => setNav({ key: viewKey, offset: offset + step })}
        note={d => { const n = openCount(d); return n > 0 && <span title={`${n} open with a time`} className="rounded-sm bg-accent-50 px-1 font-semibold text-accent-700">{n}</span> }}
      />
      <span className="ml-auto hidden whitespace-nowrap pr-1 text-micro font-semibold tabular-nums text-fg-faint sm:block">
        Wk {getISOWeek(weekStart)}
      </span>
    </div>
  )
}
