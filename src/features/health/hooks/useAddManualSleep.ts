import { upsertManualSleepEntry, type ManualSleepInput } from '../api/manualSleepApi'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query'

// Logs a night the Watch wasn't worn for (or corrects an existing manual
// entry) as source: 'manual' — see upsertManualSleepEntry for the
// Deep/Core/REM split + upsert-not-insert logic.
export function useAddManualSleep() {
  return useMutationWithFeedback({
    action:         'add_manual_sleep',
    successMessage: 'Sleep entry saved',
    mutationFn:     (input: ManualSleepInput) => upsertManualSleepEntry(input),
    invalidates:    [qk.health.metricSeriesAll('sleep_analysis')],
  })
}
