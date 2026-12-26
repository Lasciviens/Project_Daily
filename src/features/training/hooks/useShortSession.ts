import { useMemo } from 'react'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { toast } from '../../../app/store'
import { sendHevyShort } from '../api/hevyApi'
import type { PlanRow } from '../plan/sessionPlan'
import { usualMinutes } from '../plan/sessionRows'
import { hardSets, sentShortWords, shortSession, type KeptExercise, type SentShort, type ShortSession } from '../plan/shortSession'
import type { HevyRoutine } from '../types.hevy'
import { useTrainingHistory } from './useTrainingProgress'

/** The short version of a routine's next session (plan/shortSession.ts); null when there is nothing to make shorter. */
export function useShortSession(routine: HevyRoutine, rows: readonly PlanRow[]): ShortSession | null {
  const today = useTodayStr()
  const { data: history } = useTrainingHistory()
  return useMemo(() => (history ? shortSession({
    exercises: routine.exercises ?? [], rows, templates: history.templates,
    setsOfMuscle: hardSets(history.sets, history.templates, today),
    usual: usualMinutes(history.workouts ?? [], routine.id),
  }) : null), [history, routine, rows, today])
}

/** The short version into Hevy, as a routine of its own. Nothing shown here changes by it, so nothing is read again. */
export function useSendShort() {
  return useMutationWithFeedback<SentShort, { id: string; exercises: KeptExercise[]; titleOf: (id: string) => string }>({
    action:         'send_short',
    loadingMessage: 'Sending to Hevy…',
    silent:         'onSuccess says what to start in Hevy, and what did not come along',
    mutationFn:     v => sendHevyShort({ id: v.id, exercises: v.exercises }),
    onSuccess: (sent, v) => {
      const words = sentShortWords(sent, v.titleOf)
      if (words.left) toast.warning(words.left)
      toast.success(words.done)
    },
  })
}
