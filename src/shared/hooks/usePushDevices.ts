import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '../query/keys'
import { STALE } from '../query/stale'
import { removeRowsFromCache } from '../query/cachePatch'
import { confirmDelete } from '../modals/deleteFlow'
import { useMutationWithFeedback } from './useMutationWithFeedback'
import { fetchPushDevices, removePushDevices, restorePushDevices, type PushDevice } from '../push/pushApi'

/** The account's subscribed devices (223), this one first; null before the migration (the list is not shown). */
export function usePushDevices() {
  return useQuery({ queryKey: qk.pushDevices.all, queryFn: fetchPushDevices, staleTime: STALE.short })
}

/**
 * Removes a device from the push list: the question, "iPhone removed · Undo", and Undo puts it back. A removed device
 * gets no push; when it opens the app it lets go of its subscription, and turning notifications on there brings it back.
 */
export function useRemovePushDevice() {
  const qc = useQueryClient()
  const remove = useMutationWithFeedback<string[], readonly string[]>({
    action: 'remove_push_device',
    silent: 'the delete flow reports the result',
    mutationFn: removePushDevices,
    onSuccess: ids => removeRowsFromCache(qc, qk.pushDevices.all, new Set(ids)),
    invalidates: [qk.pushDevices.all],
  })
  const restore = useMutationWithFeedback<number, readonly string[]>({
    action: 'restore_push_device',
    silent: 'the delete flow reports the result',
    mutationFn: restorePushDevices,
    invalidates: [qk.pushDevices.all],
  })

  function run(device: PushDevice) {
    return confirmDelete<string[]>({
      title: `Remove ${device.name}?`,
      message: 'It gets no more pushes. Turning notifications on there brings it back.',
      confirmLabel: 'Remove',
      remove: () => remove.mutateAsync([device.id]),
      restore: async ids => ((await restore.mutateAsync(ids)) > 0 ? undefined : { nothing: 'Not restored — it was turned off there' }),
      done: `${device.name} removed`,
    })
  }

  return { run, busy: remove.isPending || restore.isPending }
}
