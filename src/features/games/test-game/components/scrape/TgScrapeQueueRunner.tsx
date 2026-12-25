import type { TgGame } from '../../testGameModel'
import { useScrapeQueueRunner } from './useScrapeQueue'

/**
 * Carries a Fix all run for the whole Games page: mounted by the page itself
 * (not by Scrape), so the run goes on in every section and pauses when Games
 * is left. Draws nothing — the card on Fix → Not scraped and the badge on
 * the Fix tab show it.
 */
export function TgScrapeQueueRunner({ games, loading }: { games: TgGame[]; loading: boolean }) {
  useScrapeQueueRunner(games, loading)
  return null
}
