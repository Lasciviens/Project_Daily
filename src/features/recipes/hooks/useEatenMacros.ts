import { useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { fetchEatenMacros } from '../api/foodWindowApi'

/** The window's eaten macros per row, nothing else ("Last 7 / 14 / 28 days"). */
export function useEatenMacros(from: string, to: string) {
  return useQuery({
    queryKey: qk.foodLog.macros(from, to),
    queryFn:  () => fetchEatenMacros(from, to),
    staleTime: STALE.live,
  })
}
