import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query/keys'
import { call } from '../icloud/icloudApi'

// STUB from Part P4 (notifications), so the notice row's Accept / Decline build before Part P5 lands. P5 owns this file
// and replaces it (its own api in importApi.ts); keep the export's name and shape: useSeriesAnswer().mutate({ id, answer }).
// The contract (the plan's §3): the browser sends only { action: 'seriesAnswer', id: <uuid>, answer: 'accept' | 'decline' };
// the server does the rest, and 221's trigger archives the series' notice.

export type SeriesAnswer = 'accept' | 'decline'

/** Accept (bring the repeating iPhone event in as a repeat) or Decline (never ask about it again). */
export function useSeriesAnswer() {
  return useMutationWithFeedback({
    action: 'icloud_series_answer',
    successMessage: (_r: unknown, v: { id: string; answer: SeriesAnswer }) => (v.answer === 'accept' ? 'Repeat brought in' : 'Declined · not asked again'),
    mutationFn: (v: { id: string; answer: SeriesAnswer }) => call<unknown>('seriesAnswer', { id: v.id, answer: v.answer }),
    invalidates: [qk.notifications.all, qk.icloud.all, qk.schedule.all, qk.tasks.all],
  })
}
