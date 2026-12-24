import type { Held, HeldKind } from './traktTypes'

// What the Trakt card says about removals a sync held back (24.12.2026): how many wait for the owner's
// OK, and for a list that came back empty or cut, that what is here was kept. Pure (scripts/verify-trakt-sync-plan.cjs).

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const NAMES: Record<HeldKind, [one: string, many: string]> = {
  films: ['film', 'films'], shows: ['episode or show', 'episodes or shows'],
  filmWishes: ['film on your watchlist', 'films on your watchlist'], showWishes: ['show on your watchlist', 'shows on your watchlist'],
  filmRatings: ['film rating', 'film ratings'], showRatings: ['show rating', 'show ratings'], watches: ['single watch', 'single watches'],
}
const EMPTY: Record<HeldKind, string> = {
  films: 'watched films', shows: 'watched shows', filmWishes: 'films on your watchlist', showWishes: 'shows on your watchlist',
  filmRatings: 'film ratings', showRatings: 'show ratings', watches: 'watches',
}

const waitingForOk = (n: number) => `${plural(n, 'removal')} from Trakt ${n === 1 ? 'is' : 'are'} waiting for your OK`

/** The card's lines. `held` is missing in a result stored before 24.12.2026: then only the number is known. */
export function heldLines(total: number, held: readonly Held[] = []): string[] {
  if (total <= 0) return []
  const why = (w: Held['why']) => held.filter(h => h.why === w)
  const many = held.length ? why('many').reduce((n, h) => n + h.count, 0) : total
  const short = why('short').reduce((n, h) => n + h.count, 0)
  const empty = why('empty').map(h => h.what)
  const ratings = empty.includes('filmRatings') && empty.includes('showRatings')
  const kinds = [...(ratings ? ['ratings'] : []), ...empty.filter(k => !(ratings && /Ratings$/.test(k))).map(k => EMPTY[k])]
  return [
    ...(many ? [`${waitingForOk(many)}.`] : []),
    ...kinds.map(k => `Trakt listed no ${k}, so yours were kept.`),
    ...(short ? [`Trakt’s list stopped early, so ${plural(short, 'item')} it left out ${short === 1 ? 'was' : 'were'} kept. The next sync reads it again.`] : []),
  ]
}

/** The question behind Review: what exactly would go. A list that stopped early is not asked about: no yes covers it. */
export function heldQuestion(all: readonly Held[] = []): { title: string; message: string } {
  const held = all.filter(h => h.why !== 'short')
  const what = held.map(h => plural(h.count, ...NAMES[h.what])).join(', ')
  const maybeDown = held.some(h => h.why === 'empty')
  return {
    title: `Remove ${plural(held.reduce((n, h) => n + h.count, 0), 'item')} here too?`,
    message: `Trakt no longer has these: ${what}. Check trakt.tv first: what goes here can only come back by adding it again.`
      + (maybeDown ? ' If Trakt was only down, leave them: the next sync looks again.' : ''),
  }
}
