import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { toast } from '../../../app/store'
import { sendHevyTargets } from '../api/hevyApi'
import { sentWords, undoOf, type NotSent, type SentTargets, type TargetExercise } from '../plan/hevyTargets'

interface SendInput { id: string; exercises: TargetExercise[]; titleOf: (id: string) => string; notSent?: NotSent[]; undo?: boolean }

/** The next session's weights into its routine in Hevy, with Undo (the weights that were there go back the same way, where
 *  Hevy still has the ones that were sent). */
export function useSendTargets() {
  const send = useMutationWithFeedback<SentTargets, SendInput>({
    action:         'send_targets',
    loadingMessage: v => (v.undo ? 'Putting the old weights back…' : 'Sending to Hevy…'),
    silent:         'onSuccess says what changed, with Undo',
    mutationFn:     v => sendHevyTargets({ id: v.id, exercises: v.exercises }),
    invalidates:    ['training'],
    onSuccess: (answer, v) => {
      const sent = { ...answer, skipped: [...v.notSent ?? [], ...answer.skipped] }
      const words = sentWords(sent, v.titleOf, v.undo)
      if (words.left) toast.warning(words.left)
      if (sent.changed.length === 0) { if (!words.left) toast.success(words.done); return }
      if (v.undo) { toast.success(words.done); return }
      toast.undo(words.done, () => send.mutate({ id: v.id, titleOf: v.titleOf, undo: true, exercises: undoOf(sent) }))
    },
  })
  return send
}
