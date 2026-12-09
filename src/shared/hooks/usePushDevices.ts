import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '../query/keys'
import { STALE } from '../query/stale'
import { removeRowsFromCache } from '../query/cachePatch'
import { confirmDelete } from '../modals/deleteFlow'
import { formatDate } from '../utils/dateFormat'
import { useMutationWithFeedback } from './useMutationWithFeedback'
import { fetchPushDevices, fetchThisDeviceKind, removePushDevices, restorePushDevices, type PushDevice } from '../push/pushApi'

/** The account's subscribed devices (223), this one first. */
export function usePushDevices() {
  return useQuery({ queryKey: qk.pushDevices.list(), queryFn: fetchPushDevices, staleTime: STALE.short })
}

/** This device's kind by the database's own rule: 'desktop' gets no push (owner, 09.12.2026: "Push only to mobile.").
 *  Undefined while it is read or when it can't be: the push switch shows as before. */
export function useThisDeviceKind() {
  return useQuery({ queryKey: qk.pushDevices.kind(), queryFn: fetchThisDeviceKind, staleTime: STALE.never }).data
}

/** A device that gets no push anyway (not mobile, signed out) loses none by its removal. */
const getsPushes = (d: PushDevice) => d.kind === 'mobile' && d.signedIn

/**
 * Removes a device from the push list: "Remove iPhone (opened 09.12.2026)?", then "iPhone removed · Undo", and Undo
 * puts it back. A removed device gets no push; when it opens the app it lets go of its subscription and says so, and
 * turning notifications on there brings it back.
 */
export function useRemovePushDevice() {
  const qc = useQueryClient()
  const remove = useMutationWithFeedback<string[], readonly string[]>({
    action: 'remove_push_device',
    silent: 'the delete flow reports the result',
    mutationFn: removePushDevices,
    onSuccess: ids => removeRowsFromCache(qc, qk.pushDevices.list(), new Set(ids)),
    invalidates: [qk.pushDevices.list()],
  })
  const restore = useMutationWithFeedback<number, readonly string[]>({
    action: 'restore_push_device',
    silent: 'the delete flow reports the result',
    mutationFn: restorePushDevices,
    invalidates: [qk.pushDevices.list()],
  })

  function run(device: PushDevice) {
    return confirmDelete<string[]>({
      title: `Remove ${device.name} (opened ${formatDate(device.lastSeenAt)})?`,
      // A computer has no switch (pushes go to mobile devices only): nothing there brings it back.
      message: device.kind !== 'mobile' ? undefined
        : getsPushes(device) ? 'It gets no more pushes. Turning notifications on there brings it back.'
        : 'Turning notifications on there brings it back.',
      confirmLabel: 'Remove',
      remove: () => remove.mutateAsync([device.id]),
      restore: async ids => ((await restore.mutateAsync(ids)) > 0 ? undefined : { nothing: 'Not restored — it was turned off there' }),
      done: `${device.name} removed`,
    })
  }

  return { run, busy: remove.isPending || restore.isPending }
}
