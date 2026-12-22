import type { QueryClient } from '@tanstack/react-query'
import { todayStr } from '../../shared/utils/dateUtils'
import { dayNutritionQuery } from '../daily/hooks/useDayNutrition'
import { dayTargetsQuery } from '../daily/hooks/useDayTargets'
import { waterDayQuery } from '../daily/hooks/useWater'
import { recentFoodsQuery } from './hooks/useFoodLog'
import { mealNamesQuery } from './hooks/useMealNames'

/**
 * Food's first reads (app/openedPageReads.ts starts them when the app may read): the Today tab on today — the
 * day's meals and their names, the goal, the recent foods and the water. The coach's and the history's reads
 * (Health windows whose start is the goal's own date) and the supplements read when they mount. A link to
 * another day or a food (`?date=`, `?food=`) starts none of these (startReadsRules.readsPageOf).
 */
export function startReads(qc: QueryClient): void {
  const today = todayStr()
  void qc.prefetchQuery(dayNutritionQuery(today))
  void qc.prefetchQuery(dayTargetsQuery())
  void qc.prefetchQuery(mealNamesQuery(today, today))
  void qc.prefetchQuery(recentFoodsQuery())
  void qc.prefetchQuery(waterDayQuery(today))
}
