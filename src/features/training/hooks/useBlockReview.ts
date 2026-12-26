import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { usePhase } from '../../health/goal/useBodyGoals'
import { fetchLastReview } from '../api/trainingReviewsApi'
import { restrictionsBySlug } from '../muscleMap'
import {
  REVIEW_WEEKS, buildReview, fairTest, inProgramOrder, lookBack, losingOnPurpose, reviewStage, reviewWindow,
  type BlockReview, type ReviewStage, type ReviewWindow, type StoredReview,
} from '../plan/blockReview'
import { previousMondays, tallyWeeks, type WeeksTally } from '../plan/results'
import { weekCount } from '../plan/sessionState'
import { useProgressDataContext } from '../progress/progressDataContext'
import { plannedWeeklySets } from '../coach/coachFacts'
import { useAthleteLimitations, useAthleteProfile } from './useAthleteProfile'
import { useBodyweightHistory, useTrainingHistory } from './useTrainingProgress'
import { useTrainingWeeks } from './useTrainingWeeks'

const useLastReview = () => useQuery({ queryKey: qk.training.lastReview(), queryFn: fetchLastReview, staleTime: STALE.default })

/** What the page shows of the review now (null: nothing, also while the table is not there yet). */
export function useReviewStage(): { stage: ReviewStage | null; last: StoredReview | null; isLoading: boolean; isError: boolean } {
  const today = useTodayStr()
  const q = useLastReview()
  const progress = useProgressDataContext()
  const { data: history, isLoading: loadingHistory, isError: historyError } = useTrainingHistory()
  const last = q.data?.last ?? null
  // Only the first review asks how many weeks hold sessions; else the Consistency card's own 4 weeks, already read.
  const isFirst = q.data?.ready === true && !last
  const weeks = useTrainingWeeks(useMemo(() => previousMondays(today, isFirst ? REVIEW_WEEKS : undefined), [today, isFirst]))
  // Only the look back at an easy week asks how many sets a planned week holds.
  const { data: profile, isLoading: loadingProfile } = useAthleteProfile()
  const isLoading = q.isLoading || progress.isLoading || loadingHistory || (isFirst && weeks.isLoading) || (last?.change?.kind === 'easy' && loadingProfile)
  const isError = q.isError || historyError || (isFirst && weeks.isError)
  const stage = useMemo(() => {
    if (isLoading || isError || !q.data?.ready || progress.needsCurrentProgram || !history) return null
    const look = last?.change ? lookBack(last, progress.sessionsByTemplateId.get(last.change.exercise_template_id) ?? [], history, today, plannedWeeklySets(progress.activeRoutines, profile?.training_days_per_week)) : null
    return reviewStage({ today, last, weeksTrained: weeks.weeks.filter(w => weekCount(w).done > 0).length, look })
  }, [isLoading, isError, q.data, progress.needsCurrentProgram, progress.sessionsByTemplateId, progress.activeRoutines, profile?.training_days_per_week, history, last, today, weeks.weeks])
  return { stage, last, isLoading, isError }
}

export interface BlockReviewView extends BlockReview { window: ReviewWindow; tally: WeeksTally; fair: boolean }

/** The review itself, worked out only where it is shown. */
export function useBlockReview(last: StoredReview | null): { view: BlockReviewView | null; isLoading: boolean; isError: boolean } {
  const today = useTodayStr()
  const progress = useProgressDataContext()
  const window = useMemo(() => reviewWindow(today, last?.to_date ?? null), [today, last?.to_date])
  const { weeks, isLoading: loadingWeeks, isError: weeksError } = useTrainingWeeks(useMemo(() => previousMondays(today, window.weeks), [today, window.weeks]))
  const { data: history, isLoading: loadingHistory, isError: historyError } = useTrainingHistory()
  const { data: weights, isLoading: loadingWeights } = useBodyweightHistory()
  const { phase, isLoaded: phaseKnown } = usePhase()
  const { data: limitations, isLoading: loadingLimits } = useAthleteLimitations(true)
  const isLoading = loadingWeeks || loadingHistory || loadingWeights || loadingLimits || progress.isLoading
  const view = useMemo(() => {
    if (isLoading || !history) return null
    const tally = tallyWeeks(weeks)
    const review = buildReview({
      today, window, history, routines: inProgramOrder(progress.activeRoutines, weeks),
      progress: { ...progress, workloadReview: progress.program?.workload === 'review_workload' },
      losing: losingOnPurpose(phaseKnown ? phase : null, weights ?? [], today, window.weeks),
      restrictions: restrictionsBySlug(limitations ?? []),
    })
    return { ...review, window, tally, fair: fairTest(tally) }
  }, [isLoading, history, weeks, today, window, progress, phaseKnown, phase, weights, limitations])
  return { view, isLoading, isError: weeksError || historyError }
}
