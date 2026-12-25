import { queryOptions, useQuery } from '@tanstack/react-query'
import { fetchDayNutrition, type DayNutrition } from '../api/dayNutritionApi'
import { eatenTotals } from '../../recipes/foodIngredients'
import { qk, STALE } from '../../../shared/query'

// Shares the ['meal-plan'] namespace so writes from the Recipes meal planner
// (useSetMealPlanEntry invalidates ['meal-plan']) refresh this card too.
export const dayNutritionQuery = (date: string) => queryOptions({
  queryKey:  qk.mealPlan.dayNutrition(date),
  queryFn:   () => fetchDayNutrition(date),
  staleTime: STALE.live,
})

/** The totals are of the meals as they are now: a line taken out of the cached day (dayCache.ts) leaves them too. */
const withTotals = (day: DayNutrition): DayNutrition => ({ ...day, ...eatenTotals(day.meals) })

export function useDayNutrition(date: string) {
  return useQuery({ ...dayNutritionQuery(date), select: withTotals })
}
