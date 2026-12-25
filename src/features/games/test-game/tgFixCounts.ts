// The Fix tab's three numbers and their sum (the tab's badge). Pure, type imports only: scripts/verify-games-places.cjs.

import type { DupChoice } from './tgDupChoices'

export interface FixCounts {
  /** Retro games never matched on ScreenScraper that Fix all can still look up. */
  unscraped: number
  /** …and the ones it leaves alone: not found last time, or answered "None of these". */
  notFound: number
  /** Copies "Merge all" would merge away: the sure duplicates' extra copies, without the groups the owner took out and
   *  without the copies the Odin sent, which stay. */
  duplicates: number
  /** Games in Needs review. */
  review: number
  /** What can still be done, each game counted once however many of the lists it is in. */
  total: number
}

/** Matched on ScreenScraper — by this version (`ss_jeu_id`) or the old one. */
export const isScraped = (g: { ss_jeu_id?: string | null; external_source?: string | null }) =>
  !!g.ss_jeu_id || g.external_source === 'screenscraper'

interface CountedGame { id: string; library: string; ss_jeu_id?: string | null; external_source?: string | null }
interface CountedGroup { key: string; games: readonly { id: string }[]; extra: number }

export function fixCounts(
  games: readonly CountedGame[], sure: readonly CountedGroup[], choices: Readonly<Record<string, DupChoice>>, review: ReadonlySet<string>, leftAlone: ReadonlySet<string>,
): FixCounts {
  const raw = games.filter(g => g.library === 'retro' && !isScraped(g))
  const todo = raw.filter(g => !leftAlone.has(g.id))
  const listed = new Set([...todo.map(g => g.id), ...review])
  let duplicates = 0, total = listed.size
  for (const g of sure) {
    if (choices[g.key]?.out) continue
    duplicates += g.extra
    // A copy that waits in another list too is that game's one entry already.
    total += Math.max(0, g.extra - g.games.filter(x => listed.has(x.id)).length)
  }
  return { unscraped: todo.length, notFound: raw.length - todo.length, duplicates, review: review.size, total }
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
