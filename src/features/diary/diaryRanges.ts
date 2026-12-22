// What a day's Diary reads are asked with — worked out once, for the hooks that read the shown day (useDiaryDay,
// useDayCheckFacts) and for the read-ahead of the day before it (diaryDayReads.ts), so the two can never ask with
// different days: a read ahead under another key would be one request more and no answer for the hook. Pure —
// scripts/verify-diary-speed.cjs runs it.

import { addDaysIso, daysBetweenIso, makeWindow } from '../health/healthWindowStats'
import { mondayOfIso } from '../health/healthTrendStats'
import { INCOMPLETE_NIGHT_RULE } from '../health/sleepCompleteness'
import { EARLY_WINDOW_DAYS, LATE_WINDOW_DAYS } from '../training/plan/sessionState'
import { localDayBoundsIso } from '../training/workoutDates'
import { COMPARE } from './dayCompare'

/** Strava's activities of one local day (the read Training's day, Check your day and the Diary share). */
function dayActivities(day: string) {
  const bounds = localDayBoundsIso(day, day)
  return { from: bounds.fromISO, to: bounds.toISO, limit: 20 }
}

/**
 * What happened's reads (useDiaryDay): Health's Day window, Strava's local day, and the days the comparisons read
 * (dayCompare) — sleep from 28 nights before `day` (or its month's first, if earlier), steps from its week's Monday
 * (or its month's first), both up to its month's (or week's) end, never past today; Hevy's workouts of the 8 weeks
 * before; the tasks of the 6 weeks before (the job's logged days).
 */
export function diaryDayRanges(day: string, today: string) {
  const first = `${day.slice(0, 7)}-01`
  const nextFirst = addDaysIso(first, 32).slice(0, 7) + '-01'
  const monday = mondayOfIso(day)
  const min = (a: string, b: string) => (a < b ? a : b)
  const max = (a: string, b: string) => (a > b ? a : b)
  const end = max(addDaysIso(nextFirst, -1), addDaysIso(monday, 6))
  return {
    win: makeWindow(day, day, today),
    activities: dayActivities(day),
    sleepFrom: min(addDaysIso(day, -COMPARE.sleepDays), first),
    stepsFrom: min(monday, first),
    usualTo: daysBetweenIso(end, today) < 0 ? today : end,
    workoutsFrom: addDaysIso(day, -COMPARE.workoutDays),
    workFrom: addDaysIso(day, -COMPARE.workDays),
    workTo: addDaysIso(day, -1),
  }
}

/**
 * Check your day's own reads (useDayCheckFacts): the sleep baseline's first day (Health's own 28 days), Strava's local
 * day, and the days a session of `day` may have been done on (Training's early and late window, never past today).
 */
export function dayCheckRanges(day: string, today: string) {
  const lateEnd = addDaysIso(day, LATE_WINDOW_DAYS)
  return {
    sleepFrom: addDaysIso(day, -INCOMPLETE_NIGHT_RULE.referenceDays),
    workoutsFrom: addDaysIso(day, -EARLY_WINDOW_DAYS),
    workoutsTo: lateEnd < today ? lateEnd : today,
    activities: dayActivities(day),
  }
}
