import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import {
  fetchAthleteProfile,
  upsertAthleteProfile,
  fetchAthleteLimitations,
  createAthleteLimitation,
  updateAthleteLimitation,
  fetchCurrentProgramRoutines,
  setCurrentProgramRoutines,
  fetchMusclePreferences,
  upsertMusclePreference,
  fetchExerciseTargetOverrides,
  upsertExerciseTargetOverride,
} from '../api/athleteProfileApi'
import type {
  AthleteProfile, UpsertAthleteProfileInput, CreateLimitationInput, UpdateLimitationInput,
  UpsertMusclePreferenceInput, UpsertExerciseTargetInput,
} from '../types.athlete'
import { toHealthProfile } from '../../health/benchmarks/healthProfile'
import type { HealthProfile } from '../../health/benchmarks/types'

// One profile row per user + a separate list of limitations. Own query
// namespaces; every mutation invalidates its own so the Training settings UI
// and the coach snapshot (both consumers) stay in sync.
const PROFILE_KEY = qk.athlete.profile
const LIMITATIONS_BASE_KEY = qk.athlete.limitations

export function limitationsKey(activeOnly = false) {
  return [...LIMITATIONS_BASE_KEY, activeOnly] as const
}

export const athleteProfileQuery = () => queryOptions({ queryKey: PROFILE_KEY, queryFn: fetchAthleteProfile, staleTime: STALE.default })

export function useAthleteProfile() {
  return useQuery(athleteProfileQuery())
}

const selectHealthProfile = (row: AthleteProfile | null): HealthProfile => toHealthProfile(row)

/** Birth year, sex and height (migration 110) from the same cached profile row —
 *  the Health page's reference ranges read this. Shares the profile query, so
 *  saving through useUpsertAthleteProfile refreshes both. */
export function useHealthProfile() {
  return useQuery({ ...athleteProfileQuery(), select: selectHealthProfile })
}

export function useUpsertAthleteProfile() {
  return useMutationWithFeedback({
    action:         'upsert_athlete_profile',
    successMessage: 'Profile saved',
    mutationFn:     (input: UpsertAthleteProfileInput) => upsertAthleteProfile(input),
    invalidates:    [PROFILE_KEY],
  })
}

export function useAthleteLimitations(activeOnly = false) {
  return useQuery({
    queryKey: limitationsKey(activeOnly),
    queryFn:  () => fetchAthleteLimitations(activeOnly),
    staleTime: STALE.default,
  })
}

export function useCreateLimitation() {
  return useMutationWithFeedback({
    action:         'create_athlete_limitation',
    successMessage: 'Limitation added',
    mutationFn:     (input: CreateLimitationInput) => createAthleteLimitation(input),
    invalidates:    [LIMITATIONS_BASE_KEY],
  })
}

export function useUpdateLimitation() {
  return useMutationWithFeedback({
    action:     'update_athlete_limitation',
    successMessage: 'Limitation saved',
    mutationFn: ({ id, patch }: { id: string; patch: UpdateLimitationInput }) => updateAthleteLimitation(id, patch),
    invalidates:    [LIMITATIONS_BASE_KEY],
  })
}

export function useDeleteLimitation() {
  return useRowsDelete({ table: 'athlete_limitations', action: 'delete_athlete_limitation', invalidates: [LIMITATIONS_BASE_KEY], cache: LIMITATIONS_BASE_KEY })
}

// ─── Current program (explicit, never inferred) ─────────────────────────────
const CURRENT_PROGRAM_KEY = qk.training.currentProgram

export const currentProgramRoutinesQuery = () => queryOptions({ queryKey: CURRENT_PROGRAM_KEY, queryFn: fetchCurrentProgramRoutines, staleTime: STALE.default })

export function useCurrentProgramRoutines({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...currentProgramRoutinesQuery(), enabled })
}

export function useSetCurrentProgramRoutines() {
  return useMutationWithFeedback({
    action:         'set_current_program_routines',
    successMessage: 'Current program saved',
    mutationFn:     (routineIds: string[]) => setCurrentProgramRoutines(routineIds),
    invalidates:    [CURRENT_PROGRAM_KEY],
  })
}

// ─── Muscle preferences ──────────────────────────────────────────────────────
const MUSCLE_PREFS_KEY = qk.athlete.musclePrefs

export function useMusclePreferences() {
  return useQuery({ queryKey: MUSCLE_PREFS_KEY, queryFn: fetchMusclePreferences, staleTime: STALE.default })
}

export function useUpsertMusclePreference({ isNew = false }: { isNew?: boolean } = {}) {
  return useMutationWithFeedback({
    action:         'upsert_muscle_preference',
    successMessage: isNew ? 'Preference added' : 'Preference saved',
    mutationFn:     (input: UpsertMusclePreferenceInput) => upsertMusclePreference(input),
    invalidates:    [MUSCLE_PREFS_KEY],
  })
}

export function useDeleteMusclePreference() {
  return useRowsDelete({ table: 'athlete_muscle_preferences', action: 'delete_muscle_preference', invalidates: [MUSCLE_PREFS_KEY], cache: MUSCLE_PREFS_KEY })
}

// ─── Exercise target overrides ───────────────────────────────────────────────
const EXERCISE_TARGETS_KEY = qk.training.exerciseTargets

export const exerciseTargetOverridesQuery = () => queryOptions({ queryKey: EXERCISE_TARGETS_KEY, queryFn: fetchExerciseTargetOverrides, staleTime: STALE.default })

export function useExerciseTargetOverrides() {
  return useQuery(exerciseTargetOverridesQuery())
}

export function useUpsertExerciseTargetOverride() {
  return useMutationWithFeedback({
    action:         'upsert_exercise_target_override',
    successMessage: 'Target saved',
    mutationFn:     (input: UpsertExerciseTargetInput) => upsertExerciseTargetOverride(input),
    invalidates:    [EXERCISE_TARGETS_KEY],
  })
}

export function useDeleteExerciseTargetOverride() {
  return useRowsDelete({ table: 'exercise_target_overrides', action: 'delete_exercise_target_override', invalidates: [EXERCISE_TARGETS_KEY], cache: EXERCISE_TARGETS_KEY })
}
