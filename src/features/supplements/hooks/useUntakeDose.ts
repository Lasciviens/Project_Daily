import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { entityModal } from '../../../shared/modals/useEntityModal'
import { useRemoveFoodLogEntries } from '../../recipes/hooks/useFoodLog'
import type { Dose } from '../supplementDoses'
import { DOSE_WRITE, dropLines, lineOf, whenLast } from './useSupplements'

/** "Not taken" (the ⋯ menu): asks, then the dose is open again at once while the diary's own delete (with its Undo) takes
 *  its line out. */
export function useUntakeDose() {
  const qc = useQueryClient()
  const remove = useRemoveFoodLogEntries()
  const title = (d: Dose) => `Not taken: ${d.title} ${d.time}?`
  const untake = useMutationWithFeedback({
    action: 'untake_supplement',
    mutationKey: DOSE_WRITE,
    silent: 'the diary delete reports the result',
    onMutate: (d: Dose) => dropLines(qc, [lineOf(d, d.entryId!, d.takenAt)]),
    mutationFn: (d: Dose) => remove.run([d.entryId!], { ask: false, title: title(d), done: `${d.title} not taken` }),
    onSuccess: (end, _d, putBack) => { if (end === 'failed') putBack() },
    // The delete reads its own groups again.
    invalidates: whenLast(qc),
  })
  return async (d: Dose) => {
    if (!d.entryId) return
    const yes = await entityModal.confirm({
      title: title(d), message: 'Its line leaves the diary; the dose is open again.', confirmLabel: 'Delete', destructive: true,
    })
    if (yes) untake.mutate(d)
  }
}
