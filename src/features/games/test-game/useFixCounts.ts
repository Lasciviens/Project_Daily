import { useEffect, useMemo } from 'react'
import { useKnownNoMatches } from '../scraper/useScrape'
import { useScrapeQueueStore } from './components/scrape/tgScrapeQueueStore'
import { needsReviewReasons, type TgGame } from './testGameModel'
import { useTestGameStore } from './testGameStore'
import { useDupChoices } from './tgDupChoices'
import { fixCounts, type FixCounts } from './tgFixCounts'
import { findSureDuplicates, type SureGroup } from './tgSureDuplicates'

// Worked out once per library, for the tab's number and the Fix tab's first screen alike.
const worked = new WeakMap<TgGame[], { sure: SureGroup<TgGame>[]; review: Set<string> }>()
function workOut(games: TgGame[]) {
  let hit = worked.get(games)
  if (!hit) worked.set(games, hit = { sure: findSureDuplicates(games), review: new Set(games.filter(g => needsReviewReasons(g).length > 0).map(g => g.id)) })
  return hit
}

/** What is left to fix; null until it is known which games ScreenScraper did not find last time (they are not counted). */
export function useFixCounts(games: TgGame[]): { counts: FixCounts | null; sure: SureGroup<TgGame>[] } {
  const { sure, review } = useMemo(() => workOut(games), [games])
  const choices = useDupChoices(s => s.choices)
  const rejected = useScrapeQueueStore(s => s.rejected)
  const noMatches = useKnownNoMatches(true)
  const known = noMatches.data
  // isLoading, not isPending: without a connection nothing is on its way, and the lists are counted as they are. So are they
  // once a read has failed: the page does not stay empty while it is tried again (useFixAll says what is missing).
  const waiting = noMatches.isLoading && noMatches.failureCount === 0
  const counts = useMemo(
    () => (waiting ? null : fixCounts(games, sure, choices, review, new Set([...(known ?? []), ...rejected]))),
    [games, sure, review, choices, rejected, known, waiting],
  )
  return { counts, sure }
}

/** Keeps the Fix tab's number (the header reads it from the page's store). */
export function useFixLeft(games: TgGame[]): void {
  const total = useFixCounts(games).counts?.total ?? null
  const set = useTestGameStore(s => s.setFixLeft)
  useEffect(() => { set(total) }, [set, total])
  useEffect(() => () => set(null), [set])
}
