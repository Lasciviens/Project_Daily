import { toast } from '../../../app/store'
import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { addFoodFavorite, fetchFoodFavorites, hideRecentFood, removeFoodFavorite, type RecentFood } from '../api/foodLogApi'

// Pinned shortcuts (migration 087) — separate from "Recent" (which is only
// ever derived from eaten history) so a food can stay reachable even if it
// hasn't been logged in a while.
export function useFoodFavorites() {
  return useQuery({
    queryKey: qk.foodLog.favorites(),
    queryFn:  fetchFoodFavorites,
    staleTime: STALE.short,
  })
}

// A star answers the tap, and a food taken off either list leaves at once. Pinned and unpinned again: in that order.
const FAVORITE_WRITES = { id: 'food_favorite' }
const withoutFood = (key: QueryKey) => ({
  root: key,
  patch: (qc: QueryClient, foodKey: string) => { qc.setQueryData<RecentFood[]>(key, foods => foods?.filter(f => f.key !== foodKey)) },
})

export function useAddFoodFavorite() {
  return useMutationWithFeedback({
    action:         'add_food_favorite',
    scope:          FAVORITE_WRITES,
    silent: 'the star itself fills at the finger (THEME §7)',
    mutationFn:     (food: RecentFood) => addFoodFavorite(food),
    instant:        {
      root:  qk.foodLog.favorites(),
      patch: (qc, food) => { qc.setQueryData<RecentFood[]>(qk.foodLog.favorites(), foods => foods && [...foods.filter(f => f.key !== food.key), food]) },
    },
    invalidates:    [qk.foodLog.favorites()],
  })
}

/** What Undo puts back: the food as it stood in the list before its star was taken. */
let lastRemoved: RecentFood | null = null

export function useRemoveFoodFavorite() {
  const add = useAddFoodFavorite()
  return useMutationWithFeedback({
    action:      'remove_food_favorite',
    scope:       FAVORITE_WRITES,
    silent: 'its own message below, with Undo: in the Favourites list the food leaves with its star',
    mutationFn:  (foodKey: string) => removeFoodFavorite(foodKey),
    instant:     {
      root:  qk.foodLog.favorites(),
      patch: (qc: QueryClient, foodKey: string) => {
        const food = qc.getQueryData<RecentFood[]>(qk.foodLog.favorites())?.find(f => f.key === foodKey)
        if (food) lastRemoved = food
        withoutFood(qk.foodLog.favorites()).patch(qc, foodKey)
      },
    },
    onSuccess: (_, foodKey) => {
      const food = lastRemoved?.key === foodKey ? lastRemoved : null
      if (food) toast.undo('Removed from favourites', () => add.mutate(food))
      else toast.success('Removed from favourites')
    },
    invalidates: [qk.foodLog.favorites()],
  })
}

// "Remove from Recent" — a standing preference (migration 087), not a
// one-off dismissal; persists across sessions/devices.
export function useHideRecentFood() {
  return useMutationWithFeedback({
    action:         'hide_recent_food',
    successMessage: 'Removed from recent',
    mutationFn:     (foodKey: string) => hideRecentFood(foodKey),
    instant:        withoutFood(qk.foodLog.recents()),
    invalidates:    [qk.foodLog.recents()],
  })
}
