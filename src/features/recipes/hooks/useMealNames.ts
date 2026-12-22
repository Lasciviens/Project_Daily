import { queryOptions, useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { toast } from '../../../app/store'
import { fetchMealNames, setMealName } from '../api/mealNamesApi'
import { undoNameOf, type MealNameIndex } from '../mealNames'

// Meal names (migration 229): the night's AI names each eaten sitting from how its foods go together (owner, 14.12.2026:
// "Name the meals f.ex could be great"); the owner can rename one, and the AI never writes over that. Food · Today and
// the Diary show the same names, read here; a rename is one action for every screen (useRenameMeal).

const EMPTY: MealNameIndex = new Map()

export const mealNamesQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.mealNames.range(from, to),
  queryFn: () => fetchMealNames(from, to),
  staleTime: STALE.short,
})

/**
 * The names of the days `from`…`to` (yyyy-MM-dd, both included), by `mealNameKey(day, sitting)` (mealNames.ts). The
 * sitting is the Diary's row key (`food:<slot>:<HH:MM>`, daily/mealSittings.ts). Empty while loading, on a failed read
 * and before migration 229: the screens then show the foods as before.
 */
export function useMealNames(from: string, to: string, enabled = true): MealNameIndex {
  const q = useQuery({ ...mealNamesQuery(from, to), enabled: enabled && !!from && !!to })
  return q.data ?? EMPTY
}

/**
 * Names a meal (the owner's words, saved as typed) or, with '', puts the AI's name back: "Named Taco night · Undo".
 * Undo sends the name before (the owner's own, or '' for the AI's again).
 */
export function useRenameMeal() {
  const putBack = useMutationWithFeedback({
    action: 'meal_name_put_back',
    successMessage: 'Name put back',
    mutationFn: ({ day, sitting, name }: { day: string; sitting: string; name: string }) => setMealName(day, sitting, name),
    invalidates: ['mealNames'],
  })
  return useMutationWithFeedback({
    action: 'meal_name_set',
    silent: 'its own toast with Undo reports the result',
    mutationFn: ({ day, sitting, name }: { day: string; sitting: string; name: string; aiName: string | null }) => setMealName(day, sitting, name),
    invalidates: ['mealNames'],
    onSuccess: (before, v) => {
      const msg = v.name ? `Named ${v.name}` : v.aiName ? `Named ${v.aiName} again` : 'Name removed'
      toast.undo(msg, () => putBack.mutate({ day: v.day, sitting: v.sitting, name: undoNameOf(before) }))
    },
  })
}
