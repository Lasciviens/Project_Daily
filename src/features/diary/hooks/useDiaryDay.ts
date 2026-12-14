import { useCallback, useMemo } from 'react'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useDayNutrition } from '../../daily/hooks/useDayNutrition'
import { useDayTargets } from '../../daily/hooks/useDayTargets'
import { useWaterDay } from '../../daily/hooks/useWater'
import { useScheduleBlocks, useSpanBlocks, useTimeBlocks } from '../../daily/hooks/useSchedule'
import { useDayTasks } from '../../todo/hooks/useTodos'
import { useHevyWorkoutsRange } from '../../training/hooks/useHevyWorkouts'
import { dayDataFor, getWorkoutDuration, type CalendarPlanItem } from '../../training/components/calendar/calendarModel'
import { planStartHHMM } from '../../training/components/calendar/calendarSessions'
import { useTrainingPlansByDate } from '../../training/hooks/useTrainingPlans'
import { useStravaActivities } from '../../training/hooks/useStravaActivities'
import { usePlanContext } from '../../training/hooks/usePlanContext'
import { localDayBoundsIso } from '../../training/workoutDates'
import { shownActivities } from '../../daily/monthHappened'
import { useWatchingGlance } from '../../media/hooks/useYearReview'
import { useLibrary, useReadingEvents } from '../../books/hooks/useLibrary'
import { useLastPlayed } from '../../games/hooks/useGames'
import { makeWindow } from '../../health/healthWindowStats'
import { useEnergyWindow, useMetricWindow, useSleepWindow } from '../../health/hooks/useHealthWindow'
import { useLatestBodyweight } from '../../health/hooks/useBodyweight'
import { useHealthWorkoutSummaries } from '../../health/hooks/useHealthExport'
import { BODYWEIGHT_SOURCE_LABEL } from '../../health/bodyweight'
import { energyKcal } from '../../health/workoutRaw'
import { dayMacroTargets } from '../../health/goal/cutDecision'
import { useSupplementDoses } from '../../supplements/hooks/useSupplements'
import { useShopSpentBetween } from '../../shop/hooks/useShopMoney'
import { moneyCtx } from '../../shop/ownModel'
import { moneyEvents } from '../../shop/statsModel'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { buildDiary, diaryNight, diarySummary, type DiaryInput, type DiaryRow } from '../diaryTimeline'

/** One source of the day's list: its name (said when it fails), whether it is still loading, whether it failed. */
export interface DiarySource { name: string; loading: boolean; failed: boolean }

/**
 * Everything Personal → Diary's "What happened" reads for one day — each through its feature's own hook (the same
 * cache as the feature's own screens, so the numbers can't disagree) — and the rows and the header line built from
 * them (diaryTimeline). Nothing is stored or worked out here. `sources` names each read, so none pops in later and
 * one that fails is named instead of read as "nothing" (Sleep, Health and Weight are "Health"; Money is "Shop";
 * Work goes under "Tasks").
 */
export function useDiaryDay(day: string): { rows: DiaryRow[]; summary: string[]; sources: DiarySource[] } {
  const today = todayStr()
  const daysAgo = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${day}T12:00:00`)) / 86_400_000)
  const nut = useDayNutrition(day)
  const workouts = useHevyWorkoutsRange(day, day)
  const watching = useWatchingGlance(day)
  // The reading window the Personal card and Books → Stats already share.
  const reading = useReadingEvents(daysAgo < 120 ? 120 : 400)
  const library = useLibrary()
  const tasks = useDayTasks(day)
  const blocks = useTimeBlocks(day)
  const spans = useSpanBlocks(day)
  const hidden = useHiddenImport()
  const lastPlayed = useLastPlayed(day)
  const repeats = useScheduleBlocks()

  // Health: the Day view's window hooks, as Daily's Health card reads them (HealthCard.tsx).
  const win = useMemo(() => makeWindow(day, day, today), [day, today])
  const sleep = useSleepWindow(win)
  const steps = useMetricWindow('step_count', win)
  const energy = useEnergyWindow(win)
  const rhr = useMetricWindow('resting_heart_rate', win, { kind: 'average', todayComplete: true })
  const hrv = useMetricWindow('heart_rate_variability', win, { todayComplete: true })
  const weight = useLatestBodyweight(day)
  const appleWorkouts = useHealthWorkoutSummaries(day, day)

  // Strava: the day's activities as the Month's picked day lists them (Training's own day: an activity a plan stands
  // for is the plan's) — the reads Check your day shares.
  const bounds = useMemo(() => localDayBoundsIso(day, day), [day])
  const activitiesQ = useStravaActivities({ from: bounds.fromISO, to: bounds.toISO, limit: 20 })
  const plansQ = useTrainingPlansByDate(day, day)
  const { skips, routineOf } = usePlanContext()
  const routineOfPlan = useCallback((p: CalendarPlanItem, date: string) => routineOf({ title: p.title, date, startHHMM: planStartHHMM(p) }), [routineOf])
  const activities = useMemo(() => {
    if (!activitiesQ.data || activitiesQ.isPlaceholderData) return []
    const data = dayDataFor(day, new Date(`${day}T12:00:00`), workouts.data ?? [], activitiesQ.data, plansQ.data, today, skips, routineOfPlan)
    return shownActivities(data).map(a => ({ id: a.id, title: a.title, start_date: a.start_date, minutes: a.duration_seconds ? Math.round(a.duration_seconds / 60) : null }))
  }, [activitiesQ.data, activitiesQ.isPlaceholderData, day, workouts.data, plansQ.data, today, skips, routineOfPlan])

  const doses = useSupplementDoses(day)
  const money = useShopSpentBetween(day, day)
  const water = useWaterDay(day)
  const { targets, isLoaded: targetsLoaded } = useDayTargets()

  const input: DiaryInput = useMemo(() => ({
    day, today,
    meals: (nut.data?.meals ?? []).filter(m => m.source === 'log'),
    workouts: (workouts.data ?? []).map(w => ({ id: w.id, title: w.title, start_time: w.start_time, minutes: getWorkoutDuration(w) })),
    watches: watching.last30,
    reading: reading.data ?? [],
    bookTitles: new Map((library.data ?? []).map(b => [b.id, b.title])),
    tasksDone: tasks.done,
    tasksClosed: tasks.cancelled,
    repeatDays: tasks.repeatDays,
    planned: blocks.data ?? [],
    spans: spans.data ?? [],
    hidden,
    lastPlayed: lastPlayed.data ?? null,
    repeats: repeats.data ?? [],
    sleep: diaryNight(sleep.points, sleep.nights, day),
    health: {
      steps: steps.summary.value, activeKcal: energy.activeSummary.value,
      restingHr: rhr.daily.find(d => d.date === day)?.value ?? null, hrv: hrv.daily.find(d => d.date === day)?.value ?? null,
    },
    weight: weight.data ? { kg: weight.data.kg, date: weight.data.date, sourceLabel: BODYWEIGHT_SOURCE_LABEL[weight.data.source] } : null,
    healthWorkouts: (appleWorkouts.data ?? []).map(w => ({ ...w, kcal: energyKcal(w.active_energy_kj, w.active_energy_raw) })),
    activities,
    doses: doses.isLoading || doses.isError ? null : doses.doses,
    money: money.data ? moneyEvents(money.data.items, moneyCtx(money.data.costs, null), day.slice(0, 7), day.slice(0, 7))
      .filter(e => e.day === day)
      .map(e => ({ ...e, title: money.data!.items.find(i => i.id === e.id)?.title ?? null })) : null,
    waterMl: water.data ?? null,
    kcalGoal: targetsLoaded ? dayMacroTargets(targets).kcal : null,
  }), [day, today, nut.data, workouts.data, watching.last30, reading.data, library.data, tasks.done, tasks.cancelled, tasks.repeatDays,
    blocks.data, spans.data, hidden, lastPlayed.data, repeats.data, sleep.points, sleep.nights, steps.summary.value, energy.activeSummary.value,
    rhr.daily, hrv.daily, weight.data, appleWorkouts.data, activities, doses.isLoading, doses.isError, doses.doses, money.data, water.data, targetsLoaded, targets])

  const rows = useMemo(() => buildDiary(input), [input])
  const summary = useMemo(() => diarySummary(input), [input])

  const sources: DiarySource[] = [
    { name: 'Food', loading: nut.isLoading || water.isLoading, failed: nut.isError || water.isError },
    { name: 'Health', loading: sleep.isLoading || steps.isLoading || energy.isLoading || rhr.isLoading || hrv.isLoading || weight.isLoading || appleWorkouts.isLoading,
      failed: sleep.isError || steps.isError || rhr.isError || hrv.isError || weight.isError || appleWorkouts.isError },
    { name: 'Supplements', loading: doses.isLoading, failed: doses.isError },
    { name: 'Training', loading: workouts.isLoading || activitiesQ.isLoading || plansQ.isLoading, failed: workouts.isError || activitiesQ.isError || plansQ.isError },
    { name: 'Watching', loading: watching.loading, failed: watching.failed },
    { name: 'Reading', loading: reading.isLoading || library.isLoading, failed: reading.isError || library.isError },
    { name: 'Tasks', loading: tasks.isLoading || repeats.isLoading, failed: tasks.isError || repeats.isError },
    { name: 'Plans', loading: blocks.isLoading || spans.isLoading, failed: blocks.isError || spans.isError },
    { name: 'Games', loading: lastPlayed.isLoading, failed: lastPlayed.isError },
    { name: 'Shop', loading: money.isLoading, failed: money.isError },
  ]
  return { rows, summary, sources }
}
