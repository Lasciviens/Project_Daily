import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { removeRowsFromCache } from '../../../shared/query/cachePatch'
import { qk, STALE } from '../../../shared/query'
import { deleteDiaryCheck, fetchDiaryCheck, fetchDiaryChecks, saveDiaryCheck } from '../api/diaryChecksApi'
import type { DiaryCheckAnswerInput, DiaryCheckRow } from '../diaryCheckTypes'

// Check your day's stored answers (migration 224). The contract part B codes against is at the end of
// diaryCheckTypes.ts. The note is the owner's own words: every mutation here keeps its input out of the error log.

/** The answers stored for the days `from` to `to` (YYYY-MM-DD, both included). */
export const diaryChecksQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.diary.checks(from, to),
  queryFn: () => fetchDiaryChecks(from, to),
  staleTime: STALE.default,
})

export function useDiaryChecks(from: string, to: string) {
  return useQuery(diaryChecksQuery(from, to))
}

const sameSlot = (a: DiaryCheckRow, b: DiaryCheckRow) => a.day === b.day && a.check_code === b.check_code && a.subject === b.subject

/** The stored row (a write's answer) into every cached range that holds its day, at once: its question goes away
 *  before the background re-read. */
function putCheckInCache(qc: QueryClient, row: DiaryCheckRow) {
  for (const [key, data] of qc.getQueriesData<DiaryCheckRow[]>({ queryKey: qk.diary.checksAll })) {
    const [, , from, to] = key as readonly unknown[]
    if (!Array.isArray(data) || typeof from !== 'string' || typeof to !== 'string' || row.day < from || row.day > to) continue
    const rest = data.filter(r => r.id !== row.id && !sameSlot(r, row))
    qc.setQueryData(key, [...rest, row])
  }
}

/** The Undo of an answer: deletes the stored row, so its question asks again. */
export function useClearDiaryCheck() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'diary_check_clear',
    successMessage: 'Answer undone',
    mutationFn: (id: string) => deleteDiaryCheck(id),
    onSuccess: (_, id) => removeRowsFromCache(qc, qk.diary.checksAll, new Set([id])),
    invalidates: [qk.diary.checksAll],
  })
}

/** The Undo of a changed answer: puts the answer and note it had back. */
function useRestoreDiaryCheck() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'diary_check_restore',
    successMessage: 'Answer put back',
    mutationFn: (was: DiaryCheckRow) =>
      saveDiaryCheck({ day: was.day, checkCode: was.check_code, subject: was.subject, answer: was.answer, note: was.note }),
    onSuccess: row => putCheckInCache(qc, row),
    invalidates: [qk.diary.checksAll],
    logPayload: false,
  })
}

/** Stores "Fine", "Not tracked" or "Not sure" (and the owner's note, saved as typed) for one question, and says
 *  "Noted · Undo". Undo deletes a new answer, or puts back the one it replaced. Resolves with the stored row. */
export function useAnswerDiaryCheck() {
  const qc = useQueryClient()
  const clear = useClearDiaryCheck()
  const restore = useRestoreDiaryCheck()
  return useMutationWithFeedback<DiaryCheckRow, DiaryCheckAnswerInput, DiaryCheckRow | null>({
    action: 'diary_check_answer',
    silent: 'its own "Noted · Undo" toast',
    // What was stored before, read first, so Undo puts back exactly that.
    onMutate: input => fetchDiaryCheck(input.day, input.checkCode, input.subject),
    mutationFn: (input: DiaryCheckAnswerInput) => saveDiaryCheck(input),
    onSuccess: (row, _, was) => {
      putCheckInCache(qc, row)
      toast.undo('Noted', () => (was ? restore.mutate(was) : clear.mutate(row.id)))
    },
    invalidates: [qk.diary.checksAll],
    // The note is the owner's own words.
    logPayload: false,
  })
}
