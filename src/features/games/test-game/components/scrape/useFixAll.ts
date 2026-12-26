import { useMemo } from 'react'
import { platformInfo, type TgGame } from '../../testGameModel'
import { useTestGameStore } from '../../testGameStore'
import { useKnownNoMatches } from '../../../scraper/useScrape'
import { useScrapeQueueStore } from './tgScrapeQueueStore'
import { queueActions } from './useScrapeQueue'
import { handBusy, queueScope, scopeLine, type BatchFilter } from './tgScrapeQueueModel'

export interface FixAllChoice { filter: BatchFilter; system: string }
/** What the Fix tab's card counts and runs, whatever was last chosen on Not scraped. */
export const EVERY_UNSCRAPED: FixAllChoice = { filter: 'todo', system: '' }

/**
 * What Fix all would do right now, for its two buttons: the games of `choice` (Not scraped: the filter and system chosen
 * there; the Fix tab's card: every one not scraped), without the ones it must not ask about again by itself.
 */
export function useFixAll(games: TgGame[], loading: boolean, choice: FixAllChoice) {
  const { filter, system } = choice
  const saved = useTestGameStore(s => s.scrapeBatch.saved)
  const inFlight = useTestGameStore(s => s.scrapeBatch.inFlight)
  const queue = useScrapeQueueStore(s => s.queue)
  const rejected = useScrapeQueueStore(s => s.rejected)
  const noMatches = useKnownNoMatches(true)
  const known = noMatches.data
  const scope = useMemo(() => queueScope(games, {
    filter, system, known: known ?? new Set(), rejected: new Set(rejected),
    handled: new Set(Object.keys(saved).filter(id => saved[id].outcome === 'applied')),
  }), [games, filter, system, known, rejected, saved])
  return {
    queue, scope,
    /** Which games it must not ask about again has been read: starting before that would look them up all the same. */
    ready: !loading && !!known && !handBusy(inFlight, queue),
    /** That read failed (from the first time on, while it is still tried again by itself): Fix all waits for it. */
    unread: noMatches.failureCount > 0 && !known,
    readAgain: () => { void noMatches.refetch() }, reading: noMatches.isFetching,
    line: scopeLine(scope.ids.length, filter, system ? platformInfo(system).name : null),
    start: () => queueActions.start(scope.ids, filter, system),
    /** The games left out (not found last time, "None of these"), asked about again on purpose. */
    retry: () => queueActions.start(scope.skipped, filter, system),
  }
}
