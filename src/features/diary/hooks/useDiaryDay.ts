import { useCallback, useMemo } from 'react'
import { onlineManager, useQuery } from '@tanstack/react-query'
import { useDayNutrition } from '../../daily/hooks/useDayNutrition'
import { useDayTargets } from '../../daily/hooks/useDayTargets'
import { useWaterDay } from '../../daily/hooks/useWater'
import { useScheduleBlocks, useSpanBlocks, useTimeBlocks } from '../../daily/hooks/useSchedule'
import { tasksByMonthQuery, useDayTasks } from '../../todo/hooks/useTodos'
import { useHevyWorkoutsRange } from '../../training/hooks/useHevyWorkouts'
import { dayDataFor, getWorkoutDuration, type CalendarPlanItem } from '../../training/components/calendar/calendarModel'
import { planStartHHMM } from '../../training/components/calendar/calendarSessions'
import { useTrainingPlansByDate } from '../../training/hooks/useTrainingPlans'
import { useStravaActivities } from '../../training/hooks/useStravaActivities'
import { usePlanContext } from '../../training/hooks/usePlanContext'
import { shownActivities } from '../../daily/monthHappened'
import { useWatchingGlance } from '../../media/hooks/useYearReview'
import { useLibrary, useReadingEvents } from '../../books/hooks/useLibrary'
import { useLastPlayed } from '../../games/hooks/useGameLibrary'
import { useEnergyWindow, useMetricWindow, useSleepWindow } from '../../health/hooks/useHealthWindow'
import { useLatestBodyweight } from '../../health/hooks/useBodyweight'
import { useHealthDaily, useHealthWorkoutSummaries, useSleepData } from '../../health/hooks/useHealthExport'
import { addDaysIso } from '../../health/healthWindowStats'
import { BODYWEIGHT_SOURCE_LABEL } from '../../health/bodyweight'
import { energyKcal } from '../../health/workoutRaw'
import { dayMacroTargets } from '../../health/goal/cutDecision'
import { useSupplementDoses } from '../../supplements/hooks/useSupplements'
import { useShopSpentBetween } from '../../shop/hooks/useShopMoney'
import { moneyCtx } from '../../shop/ownModel'
import { moneyEvents } from '../../shop/statsModel'
import { useHiddenImport, useImportMarks } from '../../calendar/imports/useImportMarks'
import { buildDiary, diaryHighlights, diaryNight, diarySummary, type DiaryInput, type DiaryRow } from '../diaryTimeline'
import type { DayHighlight, DiaryHistory } from '../dayCompare'
import type { UsualRead } from '../usualRoom'
import { diaryDayRanges } from '../diaryRanges'
import { useDiaryChecks } from './useDiaryChecks'
import { useDayStory } from './useDayStory'
import { mealNamesQuery } from '../../recipes/hooks/useMealNames'
import type { MealNameIndex } from '../../recipes/mealNames'
import { placementsByRow } from '../dayStoryRules'
import { withDayAi } from '../diaryAi'
import { useTodayStr } from '../../../shared/hooks/useToday'

const NO_NAMES: MealNameIndex = new Map()

/** One source of the day's list: its name (said when it fails), whether it is still loading, whether it failed. */
export interface DiarySource { name: string; loading: boolean; failed: boolean }

/**
 * Everything Personal → Diary's "What happened" reads for one day — each through its feature's own hook (the same
 * cache as the feature's own screens, so the numbers can't disagree) — and the rows and the header line built from
 * them (diaryTimeline). Nothing is stored or worked out here. `sources` names each of the day's own reads: the list
 * shows once they have all answered for this day, so no row pops in later, and one that fails is named instead of
 * read as "nothing" (Sleep, Health and Weight are "Health"; Money is "Shop"; Work goes under "Tasks"). `waiting`
 * names the comparisons' reads still on their way: the rows don't wait for those (owner, 22.12.2026: "Diary still
 * takes long time to load."; the owner picked the lead's fix "A + B + C" — A: "Rows show as soon as the day's own data
 * is in (the 'than usual' lines fill in a moment later, in space kept for them)"); a failed one is named too.
 * `answered`: every one of them has really answered for this day, and the device is online. A read that is paused
 * (offline) is neither loading nor failed, so it is not `waiting` and its lines are simply not there — a day like
 * that is shown, but never one to learn from (the kept room, the card's height) or to read ahead from.
 */
export function useDiaryDay(day: string): { rows: DiaryRow[]; highlights: DayHighlight[]; summary: string[]; sources: DiarySource[]; waiting: UsualRead[]; answered: boolean } {
  const today = useTodayStr()
  const r = useMemo(() => diaryDayRanges(day, today), [day, today])
  const daysAgo = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${day}T12:00:00`)) / 86_400_000)
  const nut = useDayNutrition(day)
  const workouts = useHevyWorkoutsRange(day, day)
  const watching = useWatchingGlance(day)
  // The reading window the Personal card and Books → Stats already share.
  const readingDays = daysAgo < 120 ? 120 : 400
  const reading = useReadingEvents(readingDays)
  const library = useLibrary()
  const tasks = useDayTasks(day)
  const blocks = useTimeBlocks(day)
  const spans = useSpanBlocks(day)
  const hidden = useHiddenImport()
  const importMarks = useImportMarks()
  const lastPlayed = useLastPlayed(day)
  const repeats = useScheduleBlocks()

  // Health: the Day view's window hooks, as Daily's Health card reads them (HealthCard.tsx).
  const win = r.win
  const sleep = useSleepWindow(win)
  const steps = useMetricWindow('step_count', win)
  const energy = useEnergyWindow(win)
  const rhr = useMetricWindow('resting_heart_rate', win, { kind: 'average', todayComplete: true })
  const hrv = useMetricWindow('heart_rate_variability', win, { todayComplete: true })
  const weight = useLatestBodyweight(day)
  const appleWorkouts = useHealthWorkoutSummaries(day, day)

  // Strava: the day's activities as the Month's picked day lists them (Training's own day: an activity a plan stands
  // for is the plan's) — the reads Check your day shares.
  const activitiesQ = useStravaActivities(r.activities)
  const plansQ = useTrainingPlansByDate(day, day)
  const planContext = usePlanContext()
  const { skips, routineOf } = planContext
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
  // Check your day's answers of the day (the card's own read): a typed note goes on its row.
  const checks = useDiaryChecks(day, day)

  // What "compared to usual" and the highlights read (dayCompare), each through its feature's own hook: Health's
  // nights and daily steps over the day's month and the weeks before it, Hevy's workouts of the 8 weeks before, the
  // tasks of the 6 weeks before (the job's logged days). Never past today. A read that has not answered for this day
  // (the day before's still held by its hook) says nothing: its lines come when it lands.
  const nightsQ = useSleepData(r.sleepFrom, r.usualTo)
  const stepsQ = useHealthDaily('step_count', r.stepsFrom, r.usualTo)
  const pastWorkouts = useHevyWorkoutsRange(r.workoutsFrom, day)
  const pastTasks = useQuery(tasksByMonthQuery(r.workFrom, r.workTo))
  const history: DiaryHistory = useMemo(() => ({
    nights: nightsQ.data && !nightsQ.isPlaceholderData ? nightsQ.data.nights : null,
    steps: stepsQ.data && !stepsQ.isPlaceholderData ? stepsQ.data : null,
    workouts: pastWorkouts.data && !pastWorkouts.isPlaceholderData
      ? pastWorkouts.data.map(w => ({ id: w.id, title: w.title, routine_id: w.routine_id, start_time: w.start_time, minutes: getWorkoutDuration(w), is_short: w.is_short })) : null,
    workDays: pastTasks.data ?? null,
  }), [nightsQ.data, nightsQ.isPlaceholderData, stepsQ.data, stepsQ.isPlaceholderData, pastWorkouts.data, pastWorkouts.isPlaceholderData, pastTasks.data])

  const input: DiaryInput = useMemo(() => ({
    day, today,
    meals: (nut.data?.meals ?? []).filter(m => m.source === 'log'),
    workouts: (workouts.data ?? []).map(w => ({ id: w.id, title: w.title, start_time: w.start_time, minutes: getWorkoutDuration(w), routine_id: w.routine_id, is_short: w.is_short })),
    watches: watching.last30,
    reading: reading.data ?? [],
    readingFrom: addDaysIso(today, -readingDays),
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
    history,
    checkNotes: checks.data ?? null,
  }), [day, today, readingDays, history, checks.data, nut.data, workouts.data, watching.last30, reading.data, library.data, tasks.done, tasks.cancelled, tasks.repeatDays,
    blocks.data, spans.data, hidden, lastPlayed.data, repeats.data, sleep.points, sleep.nights, steps.summary.value, energy.activeSummary.value,
    rhr.daily, hrv.daily, weight.data, appleWorkouts.data, activities, doses.isLoading, doses.isError, doses.doses, money.data, water.data, targetsLoaded, targets])

  // The night's AI (Diary v2): the meals' names (or the owner's own) and the owner's words placed on their rows. Two
  // small reads of the day: the list waits for their answers (a name's foods line and a placed note are lines of their
  // own — landing later they would move the rows under them), never for their success: a failed one leaves the rows
  // as they are without it.
  const namesQ = useQuery(mealNamesQuery(day, day))
  const mealNames = namesQ.data ?? NO_NAMES
  const story = useDayStory(day, day < today)
  const placed = useMemo(() => placementsByRow(story.data?.story), [story.data])
  const rows = useMemo(() => withDayAi(buildDiary(input), day, mealNames, placed), [input, day, mealNames, placed])
  const highlights = useMemo(() => diaryHighlights(input), [input])
  const summary = useMemo(() => diarySummary(input), [input])

  // The day's own reads. A hook that keeps the last range's answer on screen while the next one loads (Health's
  // windows, the weight, Hevy's and Strava's day) has not answered for THIS day until that is gone: a row never shows
  // the day before's number, and none pops in after the list.
  const held = (q: { isLoading: boolean; isPlaceholderData: boolean }) => q.isLoading || q.isPlaceholderData
  const sources: DiarySource[] = [
    { name: 'Food', loading: nut.isLoading || water.isLoading, failed: nut.isError || water.isError },
    { name: 'Health', loading: held(sleep) || held(steps) || held(energy) || held(rhr) || held(hrv) || held(weight) || held(appleWorkouts),
      failed: sleep.isError || steps.isError || rhr.isError || hrv.isError || weight.isError || appleWorkouts.isError || nightsQ.isError || stepsQ.isError },
    { name: 'Supplements', loading: doses.isLoading, failed: doses.isError },
    // …with what gives a planned session its status and its routine (the skips, the routines, the current program):
    // they don't change with the day, so only the first day waits for them.
    { name: 'Training', loading: held(workouts) || held(activitiesQ) || plansQ.isLoading || planContext.isLoading,
      failed: workouts.isError || activitiesQ.isError || plansQ.isError || planContext.isError || pastWorkouts.isError },
    { name: 'Watching', loading: watching.loading, failed: watching.failed },
    { name: 'Reading', loading: reading.isLoading || library.isLoading, failed: reading.isError || library.isError },
    { name: 'Tasks', loading: tasks.isLoading || repeats.isLoading, failed: tasks.isError || repeats.isError || pastTasks.isError },
    { name: 'Check your day', loading: checks.isLoading, failed: checks.isError },
    // …with the iPhone calendars' marks: a row of an unticked calendar is never drawn and then taken away.
    { name: 'Plans', loading: blocks.isLoading || spans.isLoading || importMarks.isLoading, failed: blocks.isError || spans.isError || importMarks.isError },
    { name: 'Games', loading: lastPlayed.isLoading, failed: lastPlayed.isError },
    { name: 'Shop', loading: money.isLoading, failed: money.isError },
    // Waited for, never named: without the names and the placed notes the rows are whole (the foods, no note).
    { name: 'Names and notes', loading: namesQ.isLoading || story.isLoading, failed: false },
  ]
  // The comparisons' reads still on their way (usualRoom keeps their lines' room meanwhile).
  const nightsWait = held(nightsQ), stepsWait = held(stepsQ), workoutsWait = held(pastWorkouts), workWait = pastTasks.isLoading
  const waiting = useMemo(() => {
    const out: UsualRead[] = []
    if (nightsWait) out.push('nights')
    if (stepsWait) out.push('steps')
    if (workoutsWait) out.push('workouts')
    if (workWait) out.push('workDays')
    return out
  }, [nightsWait, stepsWait, workoutsWait, workWait])
  // Really answered: its own answer for this day is in hand — never a paused read, a failed one, or the last range's.
  // Offline, a read of the day's own may be paused the same way (its row is then missing), so no day is answered.
  const has = (q: { isSuccess: boolean; isPlaceholderData: boolean }) => q.isSuccess && !q.isPlaceholderData
  const answered = has(nightsQ) && has(stepsQ) && has(pastWorkouts) && has(pastTasks) && onlineManager.isOnline()
  return { rows, highlights, summary, sources, waiting, answered }
}
