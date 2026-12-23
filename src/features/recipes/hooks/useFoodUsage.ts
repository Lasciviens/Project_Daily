import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import { buildUsage, type Usage } from '../foodLibraryModel'
import { fetchFoodUsageRows } from '../api/foodWindowApi'

/** How many days of eaten history the Library and Ingredients read. */
export const USAGE_DAYS = 90

/** Times eaten and the last day, per recipe and per library food, over the last 90 days. */
export function useFoodUsage(): { usage: Map<string, Usage>; isLoading: boolean } {
  const today = todayStr()
  const from = shiftDateStr(today, -(USAGE_DAYS - 1))
  const { data, isLoading } = useQuery({
    queryKey: qk.foodLog.usage(from, today),
    queryFn: () => fetchFoodUsageRows(from, today),
    staleTime: STALE.live,
  })
  const usage = useMemo(() => buildUsage(data ?? []), [data])
  return { usage, isLoading }
}
