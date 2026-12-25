import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query'
import type { DayNutrition } from './api/dayNutritionApi'

export const DAYS_FOOD = [...qk.mealPlan.all, 'day-nutrition']

/** Takes deleted diary lines out of every cached day; its totals follow from its meals (useDayNutrition). */
export function dropFromDays(qc: QueryClient, ids: ReadonlySet<string>): void {
  for (const [key, day] of qc.getQueriesData<DayNutrition>({ queryKey: DAYS_FOOD })) {
    if (day?.meals.some(m => ids.has(m.id))) qc.setQueryData(key, { ...day, meals: day.meals.filter(m => !ids.has(m.id)) })
  }
}
