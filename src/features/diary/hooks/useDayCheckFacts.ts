import { useCallback, useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { STALE } from '../../../shared/query'
import { useNow } from '../../home/hooks/useNow'
import { addDaysIso } from '../../daily/recurrence'
import { useScheduleBlocks } from '../../daily/hooks/useSchedule'
import { useDayNutrition } from '../../daily/hooks/useDayNutrition'
import { repeatDayTaskQuery } from '../../items/useWorkLog'
import { useSleepData } from '../../health/hooks/useHealthExport'
import { useSleepConfirmations } from '../../health/hooks/useSleepConfirmations'
import { manualNightKeys } from '../../health/healthAggregate'
import { findIncompleteNights, INCOMPLETE_NIGHT_RULE } from '../../health/sleepCompleteness'
import { useTrainingPlansByDate } from '../../training/hooks/useTrainingPlans'
import { useHevyWorkoutsRange } from '../../training/hooks/useHevyWorkouts'
import { useStravaActivities } from '../../training/hooks/useStravaActivities'
import { usePlanContext } from '../../training/hooks/usePlanContext'
import { localDayBoundsIso } from '../../training/workoutDates'
import { dayDataFor, type CalendarPlanItem } from '../../training/components/calendar/calendarModel'
import { planStartHHMM } from '../../training/components/calendar/calendarSessions'
import { EARLY_WINDOW_DAYS, LATE_WINDOW_DAYS } from '../../training/plan/sessionState'
import { planRefOf } from '../../training/sessionRef'
import type { PlanTarget } from '../../training/api/trainingPlanApi'
import { useSupplementDoses } from '../../supplements/hooks/useSupplements'
import { useDiaryChecks } from './useDiaryChecks'
import { jobToMark, workRepeatsOn, type DayCheckFacts, type WorkRepeat, type SleepFacts, type TrainingOpen, type WorkFacts } from '../dayChecks'
import type { Dose } from '../../supplements/supplementDoses'

/**
 * The facts "Check your day" asks from, for one day of the last 7 (`isCheckDay`): each feature's own read through its
 * own hook (TanStack shares the cache with the screens that show them), so a question never disagrees with its feature.
 * A part is null until its reads answered; `failed` names the parts whose read failed (never read as "nothing").
 */
export function useDayCheckFacts(day: string, today: string): {
  facts: DayCheckFacts<Dose>
  loading: boolean
  failed: string[]
  answers: ReturnType<typeof useDiaryChecks>
  /** "Mark your job": the Work repeat it opens while none is marked (225), else null. */
  markJob: WorkRepeat | null
} {
  const isToday = day === today
  const past = day < today
  const nowMs = useNow(isToday, 60_000)
  const now = new Date(nowMs)
  const nowMin = now.getHours() * 60 + now.getMinutes()

  const answers = useDiaryChecks(day, day)

  // Sleep: the night of this wake day and Health's incomplete-night baseline (its own 28 days).
  const sleepQ = useSleepData(addDaysIso(day, -INCOMPLETE_NIGHT_RULE.referenceDays), day)
  const confirmQ = useSleepConfirmations()
  const sleepData = sleepQ.isPlaceholderData ? undefined : sleepQ.data
  const confirmed = confirmQ.data
  const sleep = useMemo<SleepFacts | null>(() => {
    if (!sleepData || !confirmed) return null
    return {
      nights: sleepData.nights,
      manual: manualNightKeys(sleepData.points),
      confirmed,
      incomplete: findIncompleteNights(sleepData.points, sleepData.nights, day, day, undefined, confirmed),
    }
  }, [sleepData, confirmed, day])

  // Work: the work repeats on this day, each with its day's task (the item screen's own read).
  const blocksQ = useScheduleBlocks()
  const repeats = useMemo(() => workRepeatsOn(blocksQ.data ?? [], day), [blocksQ.data, day])
  const markJob = useMemo(() => jobToMark(blocksQ.data ?? []), [blocksQ.data])
  const taskQs = useQueries({ queries: repeats.map(r => ({ ...repeatDayTaskQuery(r.id, day), staleTime: STALE.live })) })
  const work: WorkFacts | null = blocksQ.data ? {
    repeats,
    tasks: new Map(repeats.flatMap((r, i) => (taskQs[i]?.isSuccess ? [[r.id, taskQs[i].data ?? null] as const] : []))),
  } : null

  // Training: a past day's sessions as Training's own calendar reads them (dayDataFor's open plans and their state).
  const plansQ = useTrainingPlansByDate(day, day, { enabled: past })
  const lateEnd = addDaysIso(day, LATE_WINDOW_DAYS)
  const workoutsQ = useHevyWorkoutsRange(addDaysIso(day, -EARLY_WINDOW_DAYS), lateEnd < today ? lateEnd : today, { enabled: past })
  const bounds = useMemo(() => localDayBoundsIso(day, day), [day])
  const activitiesQ = useStravaActivities({ from: bounds.fromISO, to: bounds.toISO, limit: 20 }, { enabled: past })
  const { skips, routineOf } = usePlanContext({ enabled: past })
  const routineOfPlan = useCallback((p: CalendarPlanItem, date: string) => routineOf({ title: p.title, date, startHHMM: planStartHHMM(p) }), [routineOf])
  const workouts = workoutsQ.isPlaceholderData ? undefined : workoutsQ.data
  const activities = activitiesQ.isPlaceholderData ? undefined : activitiesQ.data
  const plansReady = past && !plansQ.isLoading && !plansQ.isError
  const training = useMemo<TrainingOpen[] | null>(() => {
    if (!plansReady || !workouts || !activities) return null
    const data = dayDataFor(day, new Date(`${day}T12:00:00`), workouts, activities, plansQ.data, today, skips, routineOfPlan)
    return data.openPlans.filter(o => !o.doneByOther).flatMap(o => {
      const open = trainingOpen(o.plan, day, routineOfPlan)
      return open ? [{ ...open, status: o.status }] : []
    })
  }, [plansReady, workouts, activities, day, plansQ.data, today, skips, routineOfPlan])

  // Supplements and food: the day's doses (their states) and Food's day rows.
  const dosesQ = useSupplementDoses(day)
  const foodQ = useDayNutrition(day)

  const facts: DayCheckFacts<Dose> = {
    day, today, nowMin,
    answers: answers.data ?? [],
    sleep, work, training: past ? training : [],
    doses: dosesQ.isLoading || dosesQ.isError ? null : dosesQ.doses,
    food: foodQ.data ? foodQ.data.meals : null,
  }

  const workLoading = blocksQ.isLoading || taskQs.some(q => q.isLoading)
  const trainingLoading = past && (plansQ.isLoading || workoutsQ.isLoading || activitiesQ.isLoading || (!!workoutsQ.data && workoutsQ.isPlaceholderData))
  const loading = answers.isLoading || sleepQ.isLoading || (!!sleepQ.data && sleepQ.isPlaceholderData) || confirmQ.isPending
    || workLoading || trainingLoading || dosesQ.isLoading || foodQ.isLoading
  const failed = [
    answers.isError && 'Your answers',
    (sleepQ.isError || confirmQ.isError) && 'Sleep',
    (blocksQ.isError || taskQs.some(q => q.isError)) && 'Work',
    past && (plansQ.isError || workoutsQ.isError || activitiesQ.isError) && 'Training',
    dosesQ.isError && 'Supplements',
    foodQ.isError && 'Food',
  ].filter((x): x is string => !!x)
  return { facts, loading, failed, answers, markJob }
}

/** A calendar plan as its session's action target and popup (the session popup's own way: its task first, then its
 *  block, then the weekly plan's day). Null when it has none of them. */
function trainingOpen(item: CalendarPlanItem, day: string, routineOfPlan: (p: CalendarPlanItem, date: string) => string | null): Omit<TrainingOpen, 'status'> | null {
  const block = item.kind === 'block' ? item.timeBlock ?? null : null
  const template = item.kind === 'recurring' ? item.scheduleBlock ?? null : null
  const taskId = item.dayTask?.id ?? block?.task_id ?? null
  const target: PlanTarget | null = taskId ? { kind: 'task', taskId, blockId: block?.id ?? null }
    : block ? { kind: 'block', blockId: block.id }
    : template ? { kind: 'weekly', templateId: template.id, date: day }
    : null
  const ref = planRefOf(item, day)
  if (!target || (!taskId && !ref)) return null
  return {
    subject: taskId ?? block?.id ?? template?.id ?? '',
    title: item.dayTask?.title || item.title,
    ref: {
      target,
      info: {
        title: item.title, date: day, startHHMM: planStartHHMM(item), minutes: null,
        routineId: item.dayTask?.hevy_routine_id ?? block?.task_routine_id ?? routineOfPlan(item, day),
      },
    },
    more: { kind: 'training-session', ...(taskId ? { taskId } : {}), ...(ref ? { plan: ref } : {}) },
  }
}
