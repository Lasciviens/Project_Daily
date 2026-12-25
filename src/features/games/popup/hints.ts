import { formatLength } from '../igdb/igdbMatch'
import { formatDay, type TgGame } from '../test-game/testGameModel'

// What a closed part of the popup says about itself, from the row alone (nothing is read for it).

/** What IGDB says in one line, from the row: "About 12h · 84/100"; a game not matched there says so. */
export function igdbHint(g: TgGame): string {
  if (g.igdb_id == null) return 'Not matched'
  const length = formatLength(g.ttb_extra_seconds || g.ttb_main_seconds)
  return [length && `About ${length}`, g.igdb_total_rating != null && `${Math.round(g.igdb_total_rating)}/100`].filter(Boolean).join(' · ') || 'Matched'
}

/** Whether ScreenScraper knows this game, in one line, from the row. */
export const scrapeHint = (g: TgGame): string =>
  g.ss_jeu_id ? [`#${g.ss_jeu_id}`, g.ss_scraped_at && formatDay(g.ss_scraped_at)].filter(Boolean).join(' · ') : g.external_source === 'screenscraper' ? 'Matched, old version' : 'Not matched'
