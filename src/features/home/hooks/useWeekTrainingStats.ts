import { useMemo } from 'react'
import { useHevyWorkoutsRange, useRecentHevyWorkouts } from '../../training/hooks/useHevyWorkouts'
import { useStravaActivities } from '../../training/hooks/useStravaActivities'
import { useTodayStr } from '../../training/hooks/useTrainingSessions'
import { useTrainingWeek } from '../../training/hooks/useTrainingWeek'
import { weekCount } from '../../training/plan/sessionState'
import { localDayBoundsIso, workoutLocalDay } from '../../training/workoutDates'
import { currentStreakWeeks, mondayOf, sessionsThisWeek, weeklySessionCounts, type DatedSession } from '../../training/progressAggregate'
import { localDayOf, shiftDateStr } from '../../../shared/utils/dateUtils'
import type { HevyWorkout } from '../../training/types.hevy'

// hevy_created_at is the SYNC time, not when the workout happened — every
// date here prefers start_time (workoutDates.ts).
const workoutAt = (w: HevyWorkout) => w.start_time ?? w.hevy_created_at

export interface WeekTrainingStats {
  /** Hevy workouts + Strava activities since Monday. */
  sessions: number
  hevySessions: number
  stravaSessions: number
  /** Minutes trained this week (Hevy start→end + Strava moving time). */
  minutes: number
  km: number
  lastWorkout: HevyWorkout | null
  lastWorkoutAt: string | null
  hasData: boolean
  isLoading: boolean
  /** A read failed with nothing to show. */
  isError: boolean
}

/** What "this week so far" reads on `today`: Monday to today as local days, and the same days as instants for Strava. */
export function weekSoFarReads(today: string): { weekStart: string; strava: { from: string; to: string; limit: number } } {
  const weekStart = mondayOf(today)
  const bounds = localDayBoundsIso(weekStart, today)
  return { weekStart, strava: { from: bounds.fromISO, to: bounds.toISO, limit: 100 } }
}

/**
 * This week's training at a glance, for Home and Daily. The week is read as
 * a date RANGE (Monday → today, local days) rather than "the latest 50", and
 * sessions are counted with the same sessionsThisWeek rule Progress uses, so
 * Home and Training agree on "N sessions this week". The last workout comes
 * from the shared recent-workouts read (already newest-first at the source).
 */
export function useWeekTrainingStats(): WeekTrainingStats {
  const today = useTodayStr()
  const reads = useMemo(() => weekSoFarReads(today), [today])
  const week = useHevyWorkoutsRange(reads.weekStart, today)
  const recent = useRecentHevyWorkouts()
  const strava = useStravaActivities(reads.strava)

  return useMemo(() => {
    const workouts = week.data ?? []
    const activities = strava.data ?? []
    const hevyDated: DatedSession[] = workouts.map(w => ({ id: `h:${w.id}`, date: workoutLocalDay(w) }))
    const stravaDated: DatedSession[] = activities
      .map(a => ({ id: `s:${a.id}`, date: localDayOf(a.start_date) ?? '' }))
      .filter(s => s.date)
    const hevySessions = sessionsThisWeek(hevyDated, today)
    const stravaSessions = sessionsThisWeek(stravaDated, today)

    const hevyMin = workouts.reduce((sum, w) => {
      if (!w.start_time || !w.end_time) return sum
      return sum + Math.max(0, new Date(w.end_time).getTime() - new Date(w.start_time).getTime()) / 60_000
    }, 0)
    const stravaMin = activities.reduce((sum, a) => sum + (a.duration_seconds ?? 0) / 60, 0)
    const km = activities.reduce((sum, a) => sum + (a.distance_meters ?? 0) / 1000, 0)

    const lastWorkout = recent.data?.[0] ?? workouts[0] ?? null

    return {
      sessions: hevySessions + stravaSessions,
      hevySessions,
      stravaSessions,
      minutes: Math.round(hevyMin + stravaMin),
      km: Math.round(km * 10) / 10,
      lastWorkout,
      lastWorkoutAt: lastWorkout ? workoutAt(lastWorkout) : null,
      hasData: (recent.data?.length ?? 0) > 0 || workouts.length > 0 || activities.length > 0,
      isLoading: week.isLoading || recent.isLoading || strava.isLoading,
      isError: (week.isError && !week.data) || (recent.isError && !recent.data) || (strava.isError && !strava.data),
    }
  }, [week.data, recent.data, strava.data, week.isLoading, recent.isLoading, strava.isLoading, week.isError, recent.isError, strava.isError, today])
}

/**
 * This week's planned sessions, done of planned — what Home says wherever it says "of N": the one count
 * (sessionState.weekCount) the strip, Personal's Training card and Results' Consistency read. A Strava walk or an
 * unplanned workout is none of them. Null when nothing is planned this week or a read failed: then Home says the plain
 * count of every session ("3 this week", useWeekTrainingStats).
 */
export function useWeekPlanned(): { planned: { done: number; planned: number } | null; isLoading: boolean } {
  const { week, isLoading, isError } = useTrainingWeek()
  return useMemo(() => {
    const count = isLoading || isError ? null : weekCount(week)
    return { planned: count && count.planned > 0 ? count : null, isLoading }
  }, [week, isLoading, isError])
}

/** Weeks of history read for the streak — longer streaks read as "26+". */
export const STREAK_LOOKBACK_WEEKS = 26

/**
 * Consecutive weeks with at least one session — Hevy workouts and Strava
 * activities, the same sessions "N this week" counts — this week included once
 * it has one (a Tuesday hasn't broken the streak yet). Progress's
 * currentStreakWeeks over the last STREAK_LOOKBACK_WEEKS weeks.
 */
export function useTrainingWeekStreak(enabled = true): { weeks: number; capped: boolean; isLoading: boolean } {
  const today = useTodayStr()
  const thisWeek = mondayOf(today)
  const from = shiftDateStr(thisWeek, -7 * (STREAK_LOOKBACK_WEEKS - 1))
  const bounds = useMemo(() => localDayBoundsIso(from, today), [from, today])
  const q = useHevyWorkoutsRange(from, today, { enabled })
  const strava = useStravaActivities({ from: bounds.fromISO, to: bounds.toISO, limit: 300 }, { enabled })
  return useMemo(() => {
    const sessions: DatedSession[] = [
      ...(q.data ?? []).map(w => ({ id: `h:${w.id}`, date: workoutLocalDay(w) })),
      ...(strava.data ?? []).map(a => ({ id: `s:${a.id}`, date: localDayOf(a.start_date) ?? '' })).filter(s => s.date),
    ]
    const weeks = currentStreakWeeks(weeklySessionCounts(sessions, thisWeek), 1, thisWeek)
    return { weeks, capped: weeks >= STREAK_LOOKBACK_WEEKS, isLoading: q.isLoading }
  }, [q.data, strava.data, q.isLoading, thisWeek])
}
