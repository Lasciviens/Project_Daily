import { loadOpenedPageReads } from './pages'
import { answersRestored, queryClient } from './queryClient'
import { mayStartReads } from './startReadsRules'
import { answersOwner } from '../shared/query/persist'
import { storedSessionIsLive, storedSessionUserId } from '../security/storedSession'

/**
 * The opened page's first reads start the moment the app may read — not after the page's code has arrived and
 * its components have mounted (owner, 22.12.2026: "Main focus is to load data faster without loosing anything.").
 * The reads' code loads beside the page's; they go when the gate the hooks wait behind opens (queryClient.ts →
 * answersRestored), with the page's own query options, so a hook that mounts later joins the read in flight or
 * finds its answer: the same requests, earlier. Never without a stored session, never before the gate, and never
 * when the gate opened for another reason than "this account may read" (startReadsRules.mayStartReads).
 * `hash` is location.hash at the start.
 */
export function startOpenedPageReads(hash: string): void {
  const startedFor = storedSessionUserId()
  const loading = startedFor ? loadOpenedPageReads(hash) : null
  if (!loading) return
  void Promise.all([loading, answersRestored]).then(([startReads]) => {
    const may = mayStartReads({
      startedFor, startedAt: hash,
      storedUser: storedSessionUserId(), storedLive: storedSessionIsLive(), answersOwner: answersOwner(),
      hashNow: window.location.hash,
    })
    if (may) startReads(queryClient)
  // The reads' code didn't load, or one threw: the page's own hooks read as they always did.
  }).catch(() => undefined)
}
