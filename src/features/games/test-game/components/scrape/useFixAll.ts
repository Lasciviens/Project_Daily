import { useMemo } from 'react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { useKnownNoMatches } from '../../../scraper/useScrape'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import { queueActions } from './useScrapeQueue'
import { handBusy, queueScope, scopeLine } from './tgScrapeQueueModel'

/**
 * What Fix all would do right now, for its two buttons (the Fix tab's first card and Not scraped): the games of the
 * filter and system last used, without the ones it must not ask about again by itself.
 */
export function useFixAll(games: TgGame[], loading: boolean) {
  const { filter, system, saved, inFlight } = useTestGameStore(s => s.scrapeBatch)
  const queue = useScrapeQueueStore(s => s.queue)
  const rejected = useScrapeQueueStore(s => s.rejected)
  const noMatches = useKnownNoMatches(true)
  const known = noMatches.data
  const scope = useMemo(() => queueScope(games, {
    filter, system, known: known ?? new Set(), rejected: new Set(rejected),
    handled: new Set(Object.keys(saved).filter(id => saved[id].outcome === 'applied')),
  }), [games, filter, system, known, rejected, saved])
  const manualBusy = handBusy(inFlight, queue)
  return {
    queue, filter, system, scope, manualBusy,
    /** Which games it must not ask about again has been read: starting before that would look them up all the same. */
    ready: !loading && !noMatches.isPending && !manualBusy,
    line: scopeLine(scope.ids.length, filter, system ? platformInfo(system).name : null),
    start: () => queueActions.start(scope.ids, filter, system),
    /** The games left out (not found last time, "None of these"), asked about again on purpose. */
    retry: () => queueActions.start(scope.skipped, filter, system),
  }
}
