import { useMemo, type ReactNode } from 'react'
import { MetaLine, Truncate } from '../../../../shared/ui'
import { useDayTasks } from '../../../todo/hooks/useTodos'
import { useScheduleBlocks } from '../../hooks/useSchedule'
import { dayRowCounts, repeatDayKeys, repeatsToDoOn } from '../../dayItems'
import { useHevyWorkoutsRange } from '../../../training/hooks/useHevyWorkouts'
import { getWorkoutDuration } from '../../../training/components/calendar/calendarModel'
import { makeWindow } from '../../../health/healthWindowStats'
import { useMetricWindow } from '../../../health/hooks/useHealthWindow'
import { useDayNutrition } from '../../hooks/useDayNutrition'
import { useWatchesBetween } from '../../../media/hooks/useWatchesBetween'
import { RECENT_READING_DAYS, useReadingEvents } from '../../../books/hooks/useLibrary'
import { secondsByDay } from '../../../books/readingAggregate'
import { useSubscriptions } from '../../../settings/hooks/useSubscriptions'
import { dayFoodTotals } from '../../foodGlance'
import { dayLineItems } from '../../personalGlance'
import { mediaLine } from '../../monthLines'
import { useTodayStr } from '../../../../shared/hooks/useToday'

// The day in one line, under the date in Personal's header (owner,
// 26.10.2026: "I should see basically a daily summary for anything I plan or
// do"): tasks done of the day's, training, steps, food, what was watched (by
// name, as the month's Media line names it — owner, 11.12.2026) and read, and a
// subscription renewing that day — only what the day has. Every
// figure is the one its card (or the Day plan) shows; this line only puts
// them side by side. In the header it shows at every width (beside the
// schedule too) and never moves the cards.

/** `oneLine`: one line of whole parts (the full line in the tooltip), so a long day never makes the header taller (Personal's
 *  header keeps one size between sections — owner, 31.10.2026). */
export function DayLine({ date, lead, oneLine = false }: { date: string; lead?: ReactNode; oneLine?: boolean }) {
  const today = useTodayStr()
  const tasks = useDayTasks(date)
  const { data: templates = [] } = useScheduleBlocks()
  const workouts = useHevyWorkoutsRange(date, date)
  const win = useMemo(() => makeWindow(date, date, today), [date, today])
  const steps = useMetricWindow('step_count', win)
  const nut = useDayNutrition(date)
  // The day's watches from one ranged read, never the library: the line shows on every tab (Month too).
  const watching = useWatchesBetween(date, date)
  const reading = useReadingEvents(RECENT_READING_DAYS)
  const { data: subs = [] } = useSubscriptions()

  const items = useMemo(() => {
    const watched = watching.watches
    const minutes = (workouts.data ?? []).reduce((a, w) => a + (getWorkoutDuration(w) ?? 0), 0)
    // The Day plan's own counts (a repeat's day still to do counts as open there too).
    const counts = dayRowCounts(tasks.counts, repeatsToDoOn(templates, date, today, repeatDayKeys([...tasks.repeatDays, ...tasks.open, ...tasks.done, ...tasks.cancelled])))
    return dayLineItems({
      tasks: { done: counts.done, total: counts.done + counts.open },
      trainedMinutes: minutes,
      steps: steps.summary.value,
      kcal: date <= today ? dayFoodTotals(nut.data?.meals ?? [], date, today).calories : null,
      watched: mediaLine(watched)?.text ?? null,
      readMinutes: Math.floor((secondsByDay(reading.data ?? []).get(date) ?? 0) / 60),
      renewals: subs.filter(s => s.active && s.renews_on === date).map(s => s.name || s.service),
    })
  }, [tasks.counts, tasks.repeatDays, tasks.open, tasks.done, tasks.cancelled, templates, workouts.data, steps.summary.value, nut.data, watching.watches, reading.data, subs, date, today])

  const line = <MetaLine as="span" items={[lead, ...items]} className="tabular-nums" />
  if (!oneLine) return line
  // One line: whole parts only (review, 14.12.2026: never "7,073 st…"). The parts wrap between them and every row past
  // the first is clipped, so a part that doesn't fit drops whole with its dot; the full line is the tooltip (a long
  // press on touch).
  const full = [typeof lead === 'string' ? lead : null, ...items].filter(Boolean).join(' · ')
  const parts = [lead, ...items].filter(p => p !== false && p != null && p !== '')
  return (
    <span title={full} className="flex h-[1lh] flex-wrap overflow-hidden tabular-nums">
      {parts.map((part, i) => (i === 0
        // The first part is cut with an ellipsis if even it doesn't fit (a long greeting on a narrow phone).
        ? <Truncate key={i} className="max-w-full">{part}</Truncate>
        : (
          <span key={i} className="whitespace-nowrap">
            <span aria-hidden>{'\u00a0·\u00a0'}</span>{part}
          </span>
        )))}
    </span>
  )
}
