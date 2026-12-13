import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { writeDayStory } from '../api/dayStoryApi'

/**
 * Write / Rewrite / Try again / Write anyway — the one action of the day story, shared by the Diary's card and
 * Developer → AI → Batches. The toast says what happened ("Story queued · ready within the hour"); a refusal says the
 * function's own sentence. A rewrite loses nothing (the earlier text stays as "Earlier version"), so there is no Undo.
 */
export function useWriteDayStory() {
  return useMutationWithFeedback({
    action: 'day_story_make',
    successMessage: (message: string) => message,
    // The day is all it sends, but the error log has no need of the owner's day either.
    logPayload: false,
    // `anyway` only from Write anyway (a skipped, thin day).
    mutationFn: ({ day, anyway = false }: { day: string; anyway?: boolean }) => writeDayStory(day, anyway),
    invalidates: ['aiDayStories'],
  })
}
