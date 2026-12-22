import type { QueryClient } from '@tanstack/react-query'
import { todayStr } from '../../shared/utils/dateUtils'
import { dayTargetsQuery } from '../daily/hooks/useDayTargets'
import { athleteProfileQuery, exerciseTargetOverridesQuery } from './hooks/useAthleteProfile'
import { hevySyncStateQuery } from './hooks/useHevySync'
import { bodyweightHistoryQuery, trainingHistoryQuery } from './hooks/useTrainingProgress'
import { startNextSessionReads, startTrainingWeekReads } from './weekReads'

/**
 * Training's first reads (app/openedPageReads.ts starts them when the app may read): the Today tab — the next
 * session and this week, the six months of sets and bodyweight every target is worked out from, the profile, the
 * goal and the Sync button's state. The recovery line and the muscle watch's Health windows read when the tab
 * mounts. A link to another tab (`?tab=`) starts none of these (startReadsRules.readsPageOf).
 */
export function startReads(qc: QueryClient): void {
  const today = todayStr()
  startNextSessionReads(qc, today)
  startTrainingWeekReads(qc, today)
  void qc.prefetchQuery(trainingHistoryQuery())
  void qc.prefetchQuery(bodyweightHistoryQuery())
  void qc.prefetchQuery(athleteProfileQuery())
  void qc.prefetchQuery(exerciseTargetOverridesQuery())
  void qc.prefetchQuery(dayTargetsQuery())
  void qc.prefetchQuery(hevySyncStateQuery())
}
