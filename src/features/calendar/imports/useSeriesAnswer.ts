import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query/keys'
import { answerSeries } from './importApi'
import { seriesAnswerMessage, type SeriesAnswer, type SeriesAnswerResult } from './importCardRules'

export type { SeriesAnswer }

// A repeating iPhone event, answered (docs/features/icloud-import.md §3, §5): from its notice (NotificationList), the
// series sheet and the Settings card. The browser sends only the series' id and the answer; the server reads the
// event fresh and does the rest, and 221's trigger archives the series' notice.

/** The answers that did nothing the owner asked for: said as a warning, not a success. */
const NOT_DONE: ReadonlySet<SeriesAnswerResult['result']> = new Set(['not_picked', 'not_ours', 'gone', 'ignored'])

/** Accept (bring the repeating iPhone event in as a repeat), Decline (never ask about it again) or Ask again (a
 *  declined one goes back to the waiting list). */
export function useSeriesAnswer() {
  return useMutationWithFeedback({
    action: 'icloud_series_answer',
    mutationFn: (v: { id: string; answer: SeriesAnswer }) => answerSeries(v),
    successMessage: (r: SeriesAnswerResult) => (NOT_DONE.has(r.result) ? undefined : seriesAnswerMessage(r)),
    onSuccess: r => { if (NOT_DONE.has(r.result)) toast.warning(seriesAnswerMessage(r)) },
    invalidates: [qk.notifications.all, qk.icloud.all, qk.schedule.all, qk.tasks.all],
  })
}
