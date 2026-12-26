import { useCallback, useEffect, useMemo } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { useWatchesBetween, watchesBetweenQuery } from '../../media/hooks/useWatchesBetween'
import { shopCostsSpentQuery, shopItemsSpentQuery, useShopSpentBetween } from '../../shop/hooks/useShopMoney'
import { moneyCtx } from '../../shop/ownModel'
import { datesOn } from '../../dates/dateRules'
import { useImportantDates } from '../../dates/hooks/useImportantDates'
import { moneyEvents } from '../../shop/statsModel'
import { hevyWorkoutsRangeQuery, useHevyWorkoutsRange } from '../../training/hooks/useHevyWorkouts'
import { stravaActivitiesQuery, useStravaActivities } from '../../training/hooks/useStravaActivities'
import { useTrainingPlansByDate } from '../../training/hooks/useTrainingPlans'
import { usePlanContext } from '../../training/hooks/usePlanContext'
import { localDayBoundsIso } from '../../training/workoutDates'
import { dayDataFor, getWorkoutDuration, type CalendarPlanItem } from '../../training/components/calendar/calendarModel'
import { planStartHHMM } from '../../training/components/calendar/calendarSessions'
import { tasksByMonthQuery } from '../../todo/hooks/useTodos'
import { mediaByDay, moneyByDay, plansByDay, type MonthDayFacts, type MonthKind, type TrainingThing } from '../monthLines'
import { moneyName, shownActivities, type HappenedInput, type HappenedMoney } from '../monthHappened'
import { timeBlocksRangeQuery, trainingBlocksQuery, trainingDayTasksQuery, useTimeBlocksRange } from './useSchedule'

/** Strava's month read: the local days' bounds, at most 500 activities. */
const stravaMonth = (from: string, to: string) => {
  const b = localDayBoundsIso(from, to)
  return { from: b.fromISO, to: b.toISO, limit: 500 }
}

/**
 * The month calendar's lines besides tasks (Personal → Month): every kind read
 * ONCE for the month — never one read per day, and only the month (never a whole
 * library or every shop row) — through its feature's own hooks, and turned into
 * per-day facts by `monthLines.ts`. A hidden kind reads nothing (`enabled`).
 * `from` / `to`: yyyy-MM-dd, the month's first and last day.
 */
export function useMonthLines(from: string, to: string, hidden: readonly MonthKind[]) {
  const qc = useQueryClient()
  const today = useTodayStr()
  const on = (k: MonthKind) => !hidden.includes(k)

  // Important dates (254): one short list, the days worked out from it.
  const dates = useImportantDates({ enabled: on('dates') })
  const { data: dateRows } = dates

  // Training: Training's month calendar's own reads and rules (dayDataFor → dayMarkOf).
  const workouts = useHevyWorkoutsRange(from, to, { enabled: on('training') })
  const strava = useMemo(() => stravaMonth(from, to), [from, to])
  const activities = useStravaActivities(strava, { enabled: on('training') })
  const plans = useTrainingPlansByDate(from, to, { enabled: on('training') })
  const { skips, routineOf } = usePlanContext({ enabled: on('training') })
  const routineOfPlan = useCallback((p: CalendarPlanItem, date: string) => routineOf({ title: p.title, date, startHHMM: planStartHHMM(p) }), [routineOf])

  // Plans: the month's slots (the app's own; Google Calendar's events went with it, 25.11.2026).
  const slots = useTimeBlocksRange(from, to, { enabled: on('plans') })

  // Media: every dated watch in the month, each on its own day (the year review's count, one ranged read).
  const media = useWatchesBetween(from, to, { enabled: on('media') })

  // Money: Shop's Stats definition of spent (moneyEvents), at each row's own day's rate — over the month's rows only.
  const money = useShopSpentBetween(from, to, { enabled: on('money') })

  // Workouts and activities keep the last range's answer while the next loads (placeholderData): that is not
  // this month's answer.
  const workoutsIn = workouts.isPlaceholderData ? undefined : workouts.data
  const activitiesIn = activities.isPlaceholderData ? undefined : activities.data

  // Each day as Training's month calendar has it (dayDataFor): its workouts, the plans no workout that day covered
  // (with THE status, and the other day a workout closed one on), and its Strava activities. A plan a Strava activity
  // covered stands for that activity (the plan names it): on the line and in What happened alike, that activity is
  // left out — each thing once.
  const training = useMemo(() => {
    const out = new Map<string, { things: TrainingThing[]; unplanned: NonNullable<HappenedInput['workouts']>; activities: NonNullable<HappenedInput['activities']> }>()
    if (!workoutsIn && !plans.data.size) return out
    for (let d = new Date(`${from}T12:00:00`); ; d.setDate(d.getDate() + 1)) {
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      if (day > to) break
      const data = dayDataFor(day, new Date(d), workoutsIn ?? [], activitiesIn ?? [], plans.data, today, skips, routineOfPlan)
      const shown = shownActivities(data)
      const things: TrainingThing[] = [
        ...data.sessions.map(s => ({ kind: 'workout' as const, title: s.workout.title })),
        ...data.openPlans.map(o => ({ kind: 'plan' as const, title: o.plan.title, state: o.status, elsewhere: o.doneByOther ? { date: o.doneByOther.date, shift: o.doneByOther.shift } : null })),
        ...shown.map(a => ({ kind: 'activity' as const, title: a.title })),
      ]
      if (!things.length) continue
      out.set(day, {
        things,
        unplanned: data.sessions.filter(s => s.plans.length === 0).map(s => ({ id: s.workout.id, title: s.workout.title, start_time: s.workout.start_time, minutes: getWorkoutDuration(s.workout) })),
        activities: shown.map(a => ({ id: a.id, title: a.title, start_date: a.start_date, minutes: a.duration_seconds ? Math.round(a.duration_seconds / 60) : null })),
      })
    }
    return out
  }, [from, to, workoutsIn, activitiesIn, plans.data, today, skips, routineOfPlan])

  const planTitles = useMemo(() => plansByDay(slots.data ?? []), [slots.data])
  const watched = useMemo(() => mediaByDay(media.watches), [media.watches])
  const spent = useMemo(() => {
    const byDay = new Map<string, HappenedMoney[]>()
    if (!money.data) return { sums: new Map(), byDay }
    const events = moneyEvents(money.data.items, moneyCtx(money.data.costs, null), from.slice(0, 7), to.slice(0, 7))
    const titles = new Map(money.data.items.map(i => [i.id, i.title]))
    for (const e of events) {
      if (e.kind === 'sold') continue
      byDay.set(e.day, [...(byDay.get(e.day) ?? []), { key: e.key, id: e.id, kind: e.kind, label: e.label, amount: e.amount, title: titles.get(e.id) ?? null }])
    }
    return { sums: moneyByDay(events), byDay }
  }, [money.data, from, to])

  const factsOf = useCallback((day: string): Omit<MonthDayFacts, 'tasks'> => ({
    dates:    dateRows && { on: datesOn(dateRows, day), day },
    training: training.get(day)?.things,
    plans:    planTitles.get(day),
    media:    watched.get(day),
    money:    spent.sums.get(day),
    moneyNames: spent.byDay.get(day)?.map(moneyName),
  }), [dateRows, training, planTitles, watched, spent])

  /** The picked day's What happened (monthHappened.happenedRows): the kinds shown, from the same reads. */
  const happenedOn = useCallback((day: string): HappenedInput => ({
    watches:    hidden.includes('media') ? undefined : watched.get(day),
    money:      hidden.includes('money') ? undefined : spent.byDay.get(day),
    workouts:   hidden.includes('training') ? undefined : training.get(day)?.unplanned,
    activities: hidden.includes('training') ? undefined : training.get(day)?.activities,
  }), [training, watched, spent, hidden])

  // A failed read is named, never read as "nothing" (THEME §5); Try again reads the failed ones again.
  const failed: MonthKind[] = []
  if (on('dates') && dates.isError) failed.push('dates')
  if (on('training') && (workouts.isError || activities.isError || plans.isError)) failed.push('training')
  if (on('plans') && slots.isError) failed.push('plans')
  if (on('media') && media.failed) failed.push('media')
  if (on('money') && money.isError) failed.push('money')
  const retry = useCallback(() => {
    void qc.refetchQueries({ type: 'active', predicate: q => q.state.status === 'error' })
  }, [qc])

  // Each kind has answered (or failed) for THIS month: its line may show (monthLines.landedKinds).
  const answered: Record<Exclude<MonthKind, 'tasks'>, boolean> = {
    dates:    !!dateRows || dates.isError,
    training: (!!workoutsIn || workouts.isError) && (!!activitiesIn || activities.isError) && (!plans.isLoading || plans.isError),
    plans:    slots.data !== undefined || slots.isError,
    media:    !media.loading || media.failed,
    money:    !!money.data || money.isError,
  }

  return { factsOf, happenedOn, failed, retry, answered }
}

/** Reads a month's shown kinds into the cache without showing them (a neighbouring month, so the arrows switch at
 *  once). The same options as the hooks above; a fresh answer is not read again. */
export function prefetchMonth(qc: QueryClient, from: string, to: string, hidden: readonly MonthKind[]): void {
  const on = (k: MonthKind) => !hidden.includes(k)
  if (on('tasks')) void qc.prefetchQuery(tasksByMonthQuery(from, to))
  if (on('tasks') || on('plans')) void qc.prefetchQuery(timeBlocksRangeQuery(from, to))
  if (on('training')) {
    void qc.prefetchQuery(hevyWorkoutsRangeQuery(from, to))
    void qc.prefetchQuery(stravaActivitiesQuery(stravaMonth(from, to)))
    void qc.prefetchQuery(trainingBlocksQuery(from, to))
    void qc.prefetchQuery(trainingDayTasksQuery(from, to))
  }
  if (on('media')) void qc.prefetchQuery(watchesBetweenQuery(from, to))
  if (on('money')) {
    void qc.prefetchQuery(shopItemsSpentQuery(from, to))
    void qc.prefetchQuery(shopCostsSpentQuery(from, to))
  }
}

/** Once this month's lines have all landed, the month before and the month after (yyyy-MM-dd bounds) are read in
 *  the background, so the arrows switch at once. */
export function useNeighbourMonths(before: { from: string; to: string }, after: { from: string; to: string }, hidden: readonly MonthKind[], landed: boolean): void {
  const qc = useQueryClient()
  const { from: bFrom, to: bTo } = before
  const { from: aFrom, to: aTo } = after
  useEffect(() => {
    if (!landed) return
    const t = setTimeout(() => {
      prefetchMonth(qc, aFrom, aTo, hidden)
      prefetchMonth(qc, bFrom, bTo, hidden)
    }, 0)
    return () => clearTimeout(t)
  }, [qc, bFrom, bTo, aFrom, aTo, hidden, landed])
}
