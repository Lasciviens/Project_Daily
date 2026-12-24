// The Fix tab's three numbers and their sum (the tab's badge). Pure, type imports only: scripts/verify-games-places.cjs.

import type { DupChoice } from './tgDupChoices'

export interface FixCounts {
  /** Retro games never matched on ScreenScraper — Not scraped's own list. */
  unscraped: number
  /** Copies "Merge all" would merge away: the sure duplicates' extra copies, without the groups the owner took out. */
  duplicates: number
  /** Games in Needs review. */
  review: number
  total: number
}

/** Matched on ScreenScraper — by this version (`ss_jeu_id`) or the old one. */
export const isScraped = (g: { ss_jeu_id?: string | null; external_source?: string | null }) =>
  !!g.ss_jeu_id || g.external_source === 'screenscraper'

interface CountedGame { library: string; ss_jeu_id?: string | null; external_source?: string | null }
interface CountedGroup { key: string; games: readonly unknown[] }

export function fixCounts(
  games: readonly CountedGame[], sure: readonly CountedGroup[], choices: Readonly<Record<string, DupChoice>>, review: number,
): FixCounts {
  const unscraped = games.reduce((n, g) => n + (g.library === 'retro' && !isScraped(g) ? 1 : 0), 0)
  const duplicates = sure.reduce((n, g) => n + (choices[g.key]?.out ? 0 : g.games.length - 1), 0)
  return { unscraped, duplicates, review, total: unscraped + duplicates + review }
}

/** The first names of a list that fit one line of a card with "and N more" after them: one at least, three at most. */
export function fewNames(names: readonly string[], room = 34): string[] {
  const out: string[] = []
  for (const name of names.slice(0, 3)) {
    if (out.length && [...out, name].join(', ').length > room) break
    out.push(name)
  }
  return out
}
