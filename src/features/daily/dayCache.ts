import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query'
import { SLOT_OPTIONS } from '../recipes/components/foodLogUtils'
import type { DayMeal, DayNutrition } from './api/dayNutritionApi'

export const DAYS_FOOD = [...qk.mealPlan.all, 'day-nutrition']

/** Takes deleted diary lines out of every cached day; its totals follow from its meals (useDayNutrition). */
export function dropFromDays(qc: QueryClient, ids: ReadonlySet<string>): void {
  for (const [key, day] of qc.getQueriesData<DayNutrition>({ queryKey: DAYS_FOOD })) {
    if (day?.meals.some(m => ids.has(m.id))) qc.setQueryData(key, { ...day, meals: day.meals.filter(m => !ids.has(m.id)) })
  }
}

const slotPlace = (m: DayMeal) => SLOT_OPTIONS.findIndex(o => o.id === m.meal_slot)

/** Puts logged lines into the cached day, each after its meal's others (as fetchDayNutrition sorts); one that is there stays. */
export function putInDay(qc: QueryClient, date: string, meals: readonly DayMeal[]): void {
  const day = qc.getQueryData<DayNutrition>(qk.mealPlan.dayNutrition(date))
  const fresh = meals.filter(m => !day?.meals.some(x => x.id === m.id))
  if (day && fresh.length) qc.setQueryData(qk.mealPlan.dayNutrition(date), { ...day, meals: [...day.meals, ...fresh].sort((a, b) => slotPlace(a) - slotPlace(b)) })
}
