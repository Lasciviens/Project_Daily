// STUB — replaced by part C
// Only so part B (the "Check your day" card) compiles before part C (migration 224, diaryChecksApi.ts, the real hooks)
// lands. The lead keeps part C's version of this file on merge. The names and shapes are diaryCheckTypes.ts's contract.
import { useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import type { DiaryCheckAnswerInput, DiaryCheckRow } from '../diaryCheckTypes'

const notBuilt = (): never => { throw new Error('not built yet') }

export function useDiaryChecks(from: string, to: string) {
  return useQuery<DiaryCheckRow[]>({ queryKey: ['diary', 'checks', from, to], queryFn: async () => notBuilt(), retry: false })
}

export function useAnswerDiaryCheck() {
  return useMutationWithFeedback<DiaryCheckRow, DiaryCheckAnswerInput>({
    action: 'diary_check_answer', mutationFn: async () => notBuilt(), silent: 'STUB — part C reports with Undo', logPayload: false,
  })
}

export function useClearDiaryCheck() {
  return useMutationWithFeedback<void, string>({
    action: 'diary_check_clear', mutationFn: async () => notBuilt(), silent: 'STUB — part C reports',
  })
}
