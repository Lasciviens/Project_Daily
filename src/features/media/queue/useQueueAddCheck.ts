import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useEntityModal } from '../../../shared/modals'
import { qk } from '../../../shared/query/keys'
import { fetchUserMovieEntries } from '../api/moviesApi'
import { useStartRewatch } from '../hooks/useWatches'
import { toastsAside } from '../toastsAside'
import { queueAddNeedsRewatch } from '../trakt/traktQueue'
import { cacheWatches } from '../watches'
import type { QueueTitle } from './useQueue'

/**
 * Before titles go into the Queue (every way in: "+ Queue", Add to list, several at once).
 * A Completed film would leave it again at the next sync (207), so the owner is
 * asked "Already watched: start a rewatch?": Rewatch starts one (Completed →
 * Watching, `useStartRewatch`) and the add goes ahead; Cancel adds nothing.
 * `check` resolves true when the add may go ahead; `busy` covers the whole
 * check (a second tap meanwhile is refused). A failed read is toasted once.
 */
export function useQueueAddCheck() {
  const qc = useQueryClient()
  const modal = useEntityModal()
  const startRewatch = useStartRewatch()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const read = useMutationWithFeedback({
    action: 'media_queue_add_check',
    silent: 'the add that follows reports the result',
    errorFallback: 'Could not read your library — nothing was added to the Queue',
    mutationFn: async () => qc.ensureQueryData({ queryKey: qk.media.userMovies(), queryFn: fetchUserMovieEntries }),
  })

  async function ask(items: readonly QueueTitle[]): Promise<boolean> {
    const films = new Set(items.filter(i => i.type === 'movie').map(i => i.tmdb))
    if (films.size === 0) return true
    const library = await read.mutateAsync().catch(() => undefined) // toasted by the hook
    if (!library) return false
    const watched = library.filter(e => films.has(e.movie.tmdb_id) && queueAddNeedsRewatch('movie', e.status))
    if (watched.length === 0) return true
    const ok = await toastsAside(() => modal.confirm({
      title: 'Already watched: start a rewatch?',
      message: items.length === 1
        ? `“${items[0].title}” is Completed. Rewatch marks it Watching and adds it to the Queue.`
        : `${watched.length} of the ${items.length} ${watched.length === 1 ? 'is' : 'are'} Completed. Rewatch marks ${watched.length === 1 ? 'it' : 'them'} Watching and adds all ${items.length} to the Queue.`,
      confirmLabel: 'Rewatch',
      cancelLabel: 'Cancel',
      destructive: false,
    }))
    if (!ok) return false
    // The round is only the pre-161 fallback (one more than its watches), as on the title page. The hook reports a failure:
    // then nothing is added, and the ones begun are Watching already when it is tried again.
    for (const e of watched) {
      const started = await startRewatch.mutateAsync({ kind: 'movie', id: e.id, round: (e.watches ?? cacheWatches(e)).length + 1, quiet: watched.length > 1 }).then(() => true, () => false)
      if (!started) return false
    }
    return true
  }

  async function check(items: readonly QueueTitle[]): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setBusy(true)
    try { return await ask(items) } finally { running.current = false; setBusy(false) }
  }

  return { check, busy }
}
