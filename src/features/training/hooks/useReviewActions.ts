import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { toast } from '../../../app/store'
import { qk } from '../../../shared/query'
import { formatDate } from '../../../shared/utils/dateFormat'
import { changeHevyRoutine } from '../api/hevyApi'
import { removeReview, saveReview, saveReviewOutcome, type LastReview, type NewReview } from '../api/trainingReviewsApi'
import { NOT_CHANGED, changeWords, hevyChangeOf, hevyUndoOf, type RoutineChange } from '../plan/reviewChange'
import type { ReviewOutcome, StoredReview } from '../plan/blockReview'

/** What Undo takes back: the review, and what the tap wrote in Hevy. `canUndo`: false when Hevy's old value can't be written. */
interface Saved { review: StoredReview; back: { routineId: string; change: RoutineChange } | null; inHevy: boolean; canUndo: boolean }

function savedWords({ review, inHevy }: Saved): string {
  if (review.decision !== 'accepted' || !review.change) return review.check_on ? `Next look on ${formatDate(review.check_on)}` : 'Review closed'
  const words = changeWords(review.change)
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}${inHevy ? ': in Hevy' : ': noted'}`
}

/** Closes the review: "Do it" writes the change into the routine in Hevy first, and only then is the review stored; when
 *  Hevy says no or can't be reached, nothing is. The toast's Undo takes both back, and leaves what was edited in Hevy
 *  since as it is. */
export function useCloseReview() {
  const qc = useQueryClient()
  const undo = useMutationWithFeedback<{ stays: 'edited' | 'had' | null }, Saved>({
    action:         'undo_training_review',
    loadingMessage: v => (v.back ? 'Putting the old plan back…' : undefined),
    silent:         'onSuccess says what was taken back',
    mutationFn: async ({ review, back, inHevy }) => {
      const answer = back && await changeHevyRoutine(back.routineId, back.change)
      await removeReview(review.id)
      return { stays: !back && inHevy ? 'had' : answer && !answer.changed && answer.why !== 'same' ? 'edited' : null }
    },
    invalidates: (_d, v) => (v.back ? ['training'] : [qk.training.lastReview()]),
    onSuccess: ({ stays }) => {
      if (stays === 'edited') toast.warning('The review is open again. The routine was edited in Hevy since, so it stays as it is there.')
      else if (stays === 'had') toast.warning('The review is open again. Hevy had the change already, so the routine stays as it is there.')
      else toast.success('Taken back')
    },
  })
  return useMutationWithFeedback<Saved, NewReview>({
    action:         'close_training_review',
    loadingMessage: v => (v.decision === 'accepted' && v.change && hevyChangeOf(v.change) ? 'Changing it in Hevy…' : undefined),
    silent:         'onSuccess says it, with Undo',
    mutationFn: async v => {
      const change = v.decision === 'accepted' && v.change ? hevyChangeOf(v.change) : null
      const id = crypto.randomUUID()
      if (!v.change || !change) return { review: await saveReview(v, id), back: null, inHevy: false, canUndo: true }
      const routineId = v.change.routine_id
      const answer = await changeHevyRoutine(routineId, change)
      // 'same': Hevy has it already, so there is nothing to put back.
      if (!answer.changed && answer.why !== 'same') throw new Error(NOT_CHANGED[answer.why ?? 'changed'])
      const back = hevyUndoOf(change, answer)
      try {
        return { review: await saveReview(v, id), back: back && { routineId, change: back }, inHevy: true, canUndo: !answer.changed || back != null }
      } catch (e) {
        // Not stored, so not done: Hevy goes back too. A lost answer may have stored it: that row goes first, and while it
        // may still be there Hevy keeps the change it speaks of.
        const gone = await removeReview(id).then(() => true, () => false)
        const isBack = gone && (!answer.changed || (back != null && await changeHevyRoutine(routineId, back).then(b => b.changed, () => false)))
        throw isBack ? e : new Error(`The review could not be saved, but “${v.change.routine}” is changed in Hevy: ${changeWords(v.change)}.`)
      }
    },
    invalidates: (_d, v) => (v.decision === 'accepted' ? ['training'] : [qk.training.lastReview()]),
    onSuccess: saved => {
      // The row the write answered with: the card is gone at once, not after the next read.
      qc.setQueryData<LastReview>(qk.training.lastReview(), { ready: true, last: saved.review })
      if (saved.canUndo) toast.undo(savedWords(saved), () => undo.mutate(saved))
      else toast.success(savedWords(saved))
    },
  })
}

/** Closes the look back four weeks later, with what it said. */
export function useCloseCheck() {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, { id: string; outcome: ReviewOutcome }>({
    action:         'close_review_check',
    successMessage: 'Noted',
    mutationFn:     v => saveReviewOutcome(v.id, v.outcome),
    invalidates:    [qk.training.lastReview()],
    onSuccess: (_d, v) => {
      qc.setQueryData<LastReview>(qk.training.lastReview(), old => (old?.last?.id === v.id ? { ...old, last: { ...old.last, outcome: v.outcome } } : old))
    },
  })
}
