import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { toast } from '../../../app/store'
import { sendHevyTargets } from '../api/hevyApi'
import { sentWords, type SentTargets, type TargetExercise } from '../plan/hevyTargets'

interface SendInput { id: string; exercises: TargetExercise[]; titleOf: (id: string) => string; undo?: boolean }

/** The next session's weights into its routine in Hevy, with Undo (the weights that were there go back the same way). */
export function useSendTargets() {
  const send = useMutationWithFeedback<SentTargets, SendInput>({
    action:         'send_targets',
    loadingMessage: v => (v.undo ? 'Putting the old weights back…' : 'Sending to Hevy…'),
    silent:         'onSuccess says what changed, with Undo',
    mutationFn:     v => sendHevyTargets({ id: v.id, exercises: v.exercises }),
    invalidates:    ['training'],
    onSuccess: (sent, v) => {
      const words = sentWords(sent, v.titleOf)
      if (words.left) toast.warning(words.left)
      if (v.undo) {
        if (sent.changed.length) toast.success('The old weights are back in Hevy')
        else if (!words.left) toast.warning('There was no weight in Hevy before: the new one stays there')
        return
      }
      if (sent.changed.length === 0) { if (!words.left) toast.success(words.done); return }
      toast.undo(words.done, () => send.mutate({
        id: v.id, titleOf: v.titleOf, undo: true,
        exercises: sent.changed.map(c => ({ exercise_template_id: c.exercise_template_id, weights: c.before })),
      }))
    },
  })
  return send
}
