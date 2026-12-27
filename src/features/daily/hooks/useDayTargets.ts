import { useCallback } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { fetchDayTargets, upsertDayTargets, fetchDayTargetProfiles, DAY_TARGETS_PLACEHOLDER } from '../api/dayTargetsApi'
import type { DayTargets, DayTargetsState, DayTargetsSaveResult, NutritionGoal, DayTargetProfiles } from '../api/dayTargetsApi'
import { toast } from '../../../app/store'

export type { DayTargets, NutritionGoal, DayTargetProfiles }

// The goal — phase + start date, daily targets and body targets — one DB row
// per user (day_targets, migrations 086 + 113). Every screen reads it here:
// FoodTodayTab, WaterTracker, useNutritionCoach, the goal
// editor, Health's Goal progress and Overview.
//
// `placeholderData` (NOT `initialData`) renders the defaults instantly
// WITHOUT marking the query fresh. REAL BUG this once fixed: `initialData`
// stamps `dataUpdatedAt` as "now", so with a 5-minute staleTime the fetch
// never ran on a normal load and every reload showed the defaults instead of
// the saved goal — reading exactly like "saving doesn't work".
const QK = qk.dayTargets.all
const PROFILES_QK = qk.dayTargets.profiles

export const dayTargetsQuery = () => queryOptions({ queryKey: QK, queryFn: fetchDayTargets, staleTime: STALE.default })

export function useDayTargets({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  const { data, isPlaceholderData } = useQuery({ ...dayTargetsQuery(), placeholderData: DAY_TARGETS_PLACEHOLDER })
  const state = data ?? DAY_TARGETS_PLACEHOLDER
  const targets = state.targets

  // `update` is the immediate-write path — the Coach's one-tap "Apply"
  // suggestions; `save` is the goal editor's Save, which waits for the answer
  // before it closes. Optimistic, so the page behind shows it at once.
  // `loaded` is the goal the edit started from — before migration 113 an
  // edit that leaves the body goals alone doesn't write (or warn about) them.
  const mutation = useMutationWithFeedback<DayTargetsSaveResult, { next: DayTargets; loaded: DayTargetsState }, { previous?: DayTargetsState; previousProfiles?: DayTargetProfiles }>({
    action:         'update_day_targets',
    ...(report ? { successMessage: 'Goal saved' } : { silent: 'the bigger save it is one step of' }),
    mutationFn:     ({ next, loaded }) => upsertDayTargets(next, loaded),
    onMutate: async ({ next }) => {
      await qc.cancelQueries({ queryKey: QK })
      await qc.cancelQueries({ queryKey: PROFILES_QK })
      const previous = qc.getQueryData<DayTargetsState>(QK)
      const previousProfiles = qc.getQueryData<DayTargetProfiles>(PROFILES_QK)
      qc.setQueryData<DayTargetsState>(QK, { targets: next, fromDevice: previous?.fromDevice ?? false })
      // THIS phase's just-saved numbers go into the profiles cache at once, so
      // switching phases right after Save can't read the pre-save profile.
      qc.setQueryData<DayTargetProfiles>(PROFILES_QK, (old) => ({
        ...(old ?? {}),
        [next.goal]: { calories: next.calories, protein: next.protein, water: next.water, carbs: next.carbs, fat: next.fat },
      }))
      return { previous, previousProfiles }
    },
    onSuccess: (r) => {
      qc.setQueryData<DayTargetsState>(QK, r.state)
      if (r.bodyGoalsSavedTo === 'profile') {
        toast.warning('Body targets were saved to your training profile — migration 113 isn’t applied yet, so the goal isn’t in one place.')
      } else if (r.bodyGoalsSavedTo === 'device') {
        toast.warning('Body targets were saved on this device only — migrations 111 and 113 aren’t applied yet.')
      }
    },
    onError: (_err, _next, ctx) => {
      if (ctx?.previous) qc.setQueryData(QK, ctx.previous)
      if (ctx?.previousProfiles) qc.setQueryData(PROFILES_QK, ctx.previousProfiles)
    },
    // The goal weight is also a goal's target (goals_progress).
    invalidates: [QK, PROFILES_QK, qk.athlete.profile, qk.goals.all],
  })

  // Until the real row has loaded, `targets` are the placeholder defaults —
  // spreading them into a write would overwrite the saved goal.
  const update = useCallback((patch: Partial<DayTargets>) => {
    if (isPlaceholderData) { toast.warning('Your goal is still loading — try again in a moment'); return }
    mutation.mutate({ next: { ...targets, ...patch }, loaded: state })
  }, [targets, state, mutation, isPlaceholderData])

  /** The goal editor's Save: waits for the answer; false when it wasn't saved (its toast said why), so the editor stays. */
  const save = useCallback(async (next: DayTargets): Promise<boolean> => {
    if (isPlaceholderData) { toast.warning('Your goal is still loading — try again in a moment'); return false }
    return mutation.mutateAsync({ next, loaded: state }).then(() => true, () => false)
  }, [state, mutation, isPlaceholderData])

  return { targets, update, save, fromDevice: state.fromDevice, isSaving: mutation.isPending, isLoaded: !isPlaceholderData }
}

// One saved {calories, protein, water, carbs, fat} set per phase (088, 153) — the
// editor's per-phase memory: switching Cut → Maintain → Cut recalls what was
// last saved for Cut instead of carrying over Maintain's numbers.
export function useDayTargetProfiles() {
  const { data } = useQuery({
    queryKey: PROFILES_QK,
    queryFn:  fetchDayTargetProfiles,
    staleTime: STALE.default,
    placeholderData: {} as DayTargetProfiles,
  })
  return data ?? {}
}
