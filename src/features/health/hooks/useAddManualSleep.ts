import { undoManualSleep, upsertManualSleepEntry, type ManualSleepInput, type ManualSleepWrite } from '../api/manualSleepApi'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk } from '../../../shared/query'
import { formatDate } from '../../../shared/utils/dateFormat'
import { toast } from '../../../app/store'

const NIGHTS = [qk.health.metricSeriesAll('sleep_analysis')]

// Logs a night the Watch wasn't worn for (or corrects an existing manual
// entry) as source: 'manual' — see upsertManualSleepEntry for the
// Deep/Core/REM split + upsert-not-insert logic. "Sleep entry saved · Undo":
// Undo puts back what was there (an earlier entry, or the Watch's own night).
export function useAddManualSleep() {
  const undo = useMutationWithFeedback({
    action:         'undo_manual_sleep',
    successMessage: 'Sleep entry undone',
    mutationFn:     (write: ManualSleepWrite) => undoManualSleep(write),
    invalidates:    NIGHTS,
  })
  return useMutationWithFeedback({
    action:      'add_manual_sleep',
    silent:      'its own toast with Undo says it is saved',
    mutationFn:  (input: ManualSleepInput) => upsertManualSleepEntry(input),
    onSuccess:   write => toast.undo('Sleep entry saved', () => undo.mutate(write)),
    invalidates: NIGHTS,
  })
}

/** Removes a night added by hand: asks, then "Night of … removed · Undo". */
export function useRemoveManualSleep() {
  const del = useRowsDelete({ table: 'health_metrics', action: 'delete_manual_sleep', invalidates: NIGHTS })
  return {
    busy: del.busy,
    run: (ids: readonly string[], date: string) => del.run(ids, {
      title: `Remove the sleep entry of ${formatDate(date)}?`,
      message: 'What you added by hand goes. The Watch’s own data for that night, when there is any, shows again.',
      confirmLabel: 'Remove',
      done: 'Sleep entry removed',
    }),
  }
}
