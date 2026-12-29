import { useMemo, useRef, useState } from 'react'
import { formatMonthYear } from '../../../shared/utils/dateFormat'
import { startOfMonth } from 'date-fns'
import { ChevronLeft, ChevronRight, Dumbbell, Plus } from 'lucide-react'
import { useHevyWorkouts, useHevyWorkoutsRange } from '../hooks/useHevyWorkouts'
import { useTodayStr } from '../hooks/useTrainingSessions'
import { useOpenTrainingSessionTasks } from '../../todo/hooks/useTodos'
import { useTrainingBlocks } from '../../daily/hooks/useSchedule'
import { mondayOfStr, formatLocalDate } from '../../../shared/utils/dateUtils'
import { entityModal } from '../../../shared/modals'
import { Button, EmptyState, RowList, Skeleton } from '../../../shared/ui'
import { FailedRead } from '../../../shared/components/FailedRead'
import { workoutLocalDay, type HevyWorkoutListItem } from '../api/hevyApi'
import { mayCoverSession } from '../plan/sessionState'
import { sessionsInWeek } from '../progressAggregate'
import { HevyWorkoutCard } from './HevyWorkoutCard'
import type { Task } from '../../todo/types'

const PAGE_SIZE = 20

/** Log → Hevy: this-week / this-month counts (exact, from a date range — not
 *  "however many of the latest 200 fall in the week") with "Log workout",
 *  then the paged workout cards, newest performed first. */
export function HevyWorkoutsList({ onLogWorkout }: { onLogWorkout: () => void }) {
  const [page, setPage] = useState(0)
  const today = useTodayStr()

  const { data: workouts = [], isLoading, isError } = useHevyWorkouts({ limit: PAGE_SIZE, offset: page * PAGE_SIZE, includeExercises: true })

  const weekStart = mondayOfStr(today)
  const monthStart = formatLocalDate(startOfMonth(new Date(`${today}T12:00:00`)))
  const countFrom = weekStart < monthStart ? weekStart : monthStart
  const { data: recent = [], isError: countsFailed } = useHevyWorkoutsRange(countFrom, today)

  const { weekCount, monthCount } = useMemo(() => {
    const sessions = recent.map(w => ({ id: w.id, date: workoutLocalDay(w) }))
    return {
      weekCount:  sessionsInWeek(sessions, weekStart),
      monthCount: sessions.filter(s => s.date >= monthStart && s.date <= today).length,
    }
  }, [recent, weekStart, monthStart, today])
  // "This month" is the calendar month — name it so it's never read as 30 days.
  const monthLabel = formatMonthYear(new Date(`${today}T12:00:00`)).split(' ')[0]

  // Open planned sessions by the day they're SCHEDULED (the linked block's
  // date), falling back to the task's due date — since migration 077 those
  // are independent, so a moved session used to go unmatched.
  const { data: openTasks = [] } = useOpenTrainingSessionTasks()
  const pageDays = workouts.map(workoutLocalDay).filter(Boolean).sort()
  const { data: pageBlocks = [] } = useTrainingBlocks(pageDays[0] ?? today, pageDays[pageDays.length - 1] ?? today)
  const tasksByDay = useMemo(() => {
    const blockDayByTask = new Map<string, string>()
    for (const b of pageBlocks) if (b.task_id) blockDayByTask.set(b.task_id, b.date)
    const map = new Map<string, Task[]>()
    for (const t of openTasks) {
      const day = blockDayByTask.get(t.id) ?? t.due_date
      if (day) map.set(day, [...(map.get(day) ?? []), t])
    }
    return map
  }, [openTasks, pageBlocks])
  const taskFor = (w: HevyWorkoutListItem) =>
    tasksByDay.get(workoutLocalDay(w))?.find(t => mayCoverSession(w.routine_id, t.hevy_routine_id ?? (t.source_type === 'training_session' ? t.source_id : null)))

  // Next and Previous sit under the list: the other page starts at its first workout, not at its end.
  const top = useRef<HTMLDivElement>(null)
  const goTo = (to: number) => { setPage(to); top.current?.scrollIntoView({ block: 'start' }) }

  return (
    <>
      <div ref={top} className="mb-3 flex scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-2">
        {/* A failed read has no count: never "0 this week". */}
        {!(countsFailed && recent.length === 0) && <div className="flex flex-wrap gap-3 text-meta text-fg-muted">
          <span><strong className="tabular-nums text-fg">{weekCount}</strong> this week</span>
          <span className="text-fg-faint" aria-hidden>·</span>
          <span><strong className="tabular-nums text-fg">{monthCount}</strong> in {monthLabel}</span>
        </div>}
        <Button variant="primary" size="sm" icon={<Plus />} onClick={onLogWorkout}>Log workout</Button>
      </div>

      <div data-step-view={page}>
      {isLoading ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} rounded="rounded-card" className="h-[88px]" />
          ))}
        </div>
      ) : isError && workouts.length === 0 ? (
        <FailedRead what="your workouts" />
      ) : workouts.length === 0 ? (
        <EmptyState bordered icon={<Dumbbell />} title="No workouts yet" description="Sync to import your Hevy data." />
      ) : (
        // As many ≥ 19rem columns as fit their tracks, sharing the width (a fixed
        // maximum would make auto-fill count by it and leave a column's worth empty).
        <RowList scope={String(page)} className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]">
          {workouts.map(workout => (
            <HevyWorkoutCard
              key={workout.id}
              workout={workout}
              onClick={() => entityModal.open({ kind: 'training-session', workoutId: workout.id })}
              matchedTask={taskFor(workout)}
            />
          ))}
        </RowList>
      )}
      </div>

      {!isLoading && (page > 0 || workouts.length === PAGE_SIZE) && (
        <div className="flex justify-between gap-2 pt-3">
          {page > 0
            ? <Button icon={<ChevronLeft />} onClick={() => goTo(page - 1)}>Previous</Button>
            : <div />}
          {workouts.length === PAGE_SIZE
            ? <Button onClick={() => goTo(page + 1)}>Next <ChevronRight className="h-4 w-4" aria-hidden /></Button>
            : <div />}
        </div>
      )}
    </>
  )
}
