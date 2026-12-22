import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { fetchHevyWorkouts, fetchHevyWorkoutsInRange, fetchHevyWorkoutDetail, fetchHevyWorkoutPictures, callHevyApi } from '../api/hevyApi'

interface WorkoutsPage {
  limit?: number
  offset?: number
  from?: string
  to?: string
  includeExercises?: boolean
}

/** A page of workouts, newest performed first (start_time). */
export const hevyWorkoutsQuery = (opts: WorkoutsPage = {}) => queryOptions({
  queryKey: qk.hevy.workouts(opts),
  queryFn:  () => fetchHevyWorkouts(opts),
  staleTime: STALE.default,
})

export function useHevyWorkouts(opts: WorkoutsPage = {}) {
  return useQuery({ ...hevyWorkoutsQuery(opts), placeholderData: keepPreviousData })
}

/** How many recent workouts "recent" means everywhere (last trained, Daily,
 *  Home, the coach) — one shared limit so they share one cached request. */
export const RECENT_WORKOUTS_LIMIT = 50

export const recentHevyWorkoutsQuery = () => hevyWorkoutsQuery({ limit: RECENT_WORKOUTS_LIMIT })

export function useRecentHevyWorkouts() {
  return useQuery({ ...recentHevyWorkoutsQuery(), placeholderData: keepPreviousData })
}

/** Every workout performed on the local days [from, to] ('yyyy-MM-dd'). */
export const hevyWorkoutsRangeQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.hevy.workoutsRange(from, to),
  queryFn:  () => fetchHevyWorkoutsInRange(from, to),
  staleTime: STALE.default,
})

export function useHevyWorkoutsRange(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...hevyWorkoutsRangeQuery(from, to), placeholderData: keepPreviousData, enabled })
}

export function useHevyWorkoutDetail(id: string | null) {
  return useQuery({
    queryKey: qk.hevy.workout(id ?? ''),
    queryFn:  () => fetchHevyWorkoutDetail(id!),
    enabled:  !!id,
    staleTime: STALE.long,
  })
}

/** One workout's picture addresses (migration 243), read through hevy-api — only while the session popup shows a
 *  workout whose row says it has pictures (`enabled`). An address opens the picture for anyone who holds it, so it
 *  is asked fresh each time and dropped as soon as the popup closes (`gcTime: 0`), and its key is never kept on the
 *  device (persistRules NEVER_KEPT). */
export function useHevyWorkoutPictures(workoutId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.hevy.workoutPictures(workoutId),
    queryFn:  () => fetchHevyWorkoutPictures(workoutId),
    staleTime: 0,
    gcTime:    0,
    enabled:   enabled && !!workoutId,
  })
}

// Payload comes from routineForm.workoutFormToPayload (the strict Hevy shape).
// The stored workout completes its routine's session (141/167), so the task
// graph refreshes too — as after every Hevy sync.
export function useLogHevyWorkout() {
  return useMutationWithFeedback({
    action:         'create_workout',
    loadingMessage: 'Saving workout…',
    successMessage: 'Workout logged',
    mutationFn:     (payload: unknown) => callHevyApi('create_workout', payload),
    invalidates:    ['training', 'taskGraph'],
  })
}
