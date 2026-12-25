import { useQuery } from '@tanstack/react-query'
import { Truncate } from '../../../shared/ui'
import { qk, STALE } from '../../../shared/query'
import { fetchWaitingForGoogle, waitingText } from '../api/googleTasksWaiting'

/** Which change waits, under the Google card's "Not fully synced since …". Nothing when none does, or when the
 *  list can't be read: the line above it still stands. */
export function WaitingForGoogle() {
  const { data } = useQuery({ queryKey: qk.googleTasks.waiting(), queryFn: fetchWaitingForGoogle, staleTime: STALE.live })
  return data ? <Truncate as="p" lines={2} className="mt-0.5 text-meta text-fg-2">{waitingText(data)}</Truncate> : null
}
