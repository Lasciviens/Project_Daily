import { queryOptions, useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { fetchTrainingSkips } from '../api/trainingSkipsApi'
import { skipsFromWeek } from '../plan/skippedRoutines'

/** The skips from the lookback's first week on, read on `today` (skipsFromWeek). */
export const trainingSkipsQuery = (today: string) => {
  const fromWeek = skipsFromWeek(today)
  return queryOptions({ queryKey: qk.training.skips(fromWeek), queryFn: () => fetchTrainingSkips(fromWeek), staleTime: STALE.default })
}

export function useTrainingSkips({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...trainingSkipsQuery(useTodayStr()), enabled })
}
