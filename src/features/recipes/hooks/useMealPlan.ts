import { useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { eatPlannedEntry, fetchMealPlan, fetchMealPlanEntry, planAgain, setMealPlanEntry, type PlannedRow } from '../api/mealPlanApi'
import { toast } from '../../../app/store'
import type { CreateMealPlanEntryInput, MealPlanEntry } from '../types'

export function useMealPlan(weekStart: string, weekEnd: string) {
  return useQuery({
    queryKey:  qk.mealPlan.week(weekStart, weekEnd),
    queryFn:   () => fetchMealPlan(weekStart, weekEnd),
    staleTime: STALE.live,
  })
}

/** One planned row by id — what the plan popup edits. */
export function useMealPlanEntry(id: string | null | undefined) {
  return useQuery({
    queryKey:  qk.mealPlan.entry(id ?? ''),
    queryFn:   () => fetchMealPlanEntry(id!),
    enabled:   !!id,
    staleTime: STALE.live,
  })
}

// A planned row lives in food_log_entries, so every plan write refreshes the
// whole nutrition group (plan grid, day card, diary).
export function useSetMealPlanEntry() {
  return useMutationWithFeedback({
    action:         'set_meal_plan_entry',
    successMessage: 'Planned meal saved',
    mutationFn:     (input: CreateMealPlanEntryInput) => setMealPlanEntry(input),
    invalidates:    ['nutrition'],
  })
}

/** A planned meal is a diary row (migration 061): the same delete, with Undo. */
export { useRemoveFoodLogEntries as useDeleteMealPlanEntry } from './useFoodLog'

/** A planned meal marked eaten: it starts counting in the day's totals — "Salmon with potatoes eaten · Undo". */
export function useEatPlannedEntry() {
  const undo = useMutationWithFeedback({
    action:         'eat_planned_entry_undo',
    successMessage: (_: void, v: { was: PlannedRow; name: string }) => `${v.name} planned again`,
    mutationFn:     ({ was }: { was: PlannedRow; name: string }) => planAgain(was),
    invalidates:    ['nutrition'],
  })
  return useMutationWithFeedback({
    action:         'eat_planned_entry',
    silent:         'its toast with Undo says it',
    mutationFn:     ({ entry }: { entry: MealPlanEntry; name: string }) => eatPlannedEntry(entry),
    onSuccess:      (was, { name }) => { if (was) toast.undo(`${name} eaten`, () => undo.mutate({ was, name })); else toast.success(`${name} eaten`) },
    invalidates:    ['nutrition'],
  })
}
