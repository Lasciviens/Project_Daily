import { typesOf } from './typePick'
import type { MediaType, TypePick } from './types'

// TMDB's genres for films and shows by their names: each type has a list and numbers of its own ("Action" is a film's,
// "Action & Adventure" a show's, "Drama" both). Pure (scripts/verify-media-lists.cjs).

export interface Genre { id: number; name: string }
/** A genre as a choice: its name, and its number in each type that has it. */
export interface GenreChoice { name: string; ids: Partial<Record<MediaType, number>> }
export type HiddenGenres = Record<MediaType, number[]>

export function genreChoices(lists: Partial<Record<MediaType, readonly Genre[]>>): GenreChoice[] {
  const out = new Map<string, GenreChoice>()
  for (const type of ['movie', 'tv'] as const) for (const g of lists[type] ?? []) {
    const c = out.get(g.name) ?? { name: g.name, ids: {} }
    c.ids[type] ??= g.id
    out.set(g.name, c)
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}

const hiddenIn = (hidden: HiddenGenres, c: GenreChoice, pick: TypePick) => typesOf(pick).filter(t => c.ids[t] != null && hidden[t].includes(c.ids[t]))
/** The hidden ones among these: hidden in one of the types is hidden. */
export const hiddenNames = (hidden: HiddenGenres, choices: readonly GenreChoice[], pick: TypePick) => choices.filter(c => hiddenIn(hidden, c, pick).length > 0).map(c => c.name)
/** The only type a genre both have is hidden in, on All: its row says so. */
export function hiddenOnlyIn(hidden: HiddenGenres, c: GenreChoice, pick: TypePick): MediaType | null {
  const where = hiddenIn(hidden, c, pick)
  return where.length === 1 && typesOf(pick).every(t => c.ids[t] != null) && typesOf(pick).length > 1 ? where[0] : null
}

/** These names hidden, in every type the pick covers. Only what changed is touched: one hidden in a single type stays so. */
export function withHidden(hidden: HiddenGenres, choices: readonly GenreChoice[], pick: TypePick, names: readonly string[]): HiddenGenres {
  const was = hiddenNames(hidden, choices, pick), next = { ...hidden }
  for (const t of typesOf(pick)) {
    const ids = (keep: (name: string) => boolean) => choices.flatMap(c => (c.ids[t] != null && keep(c.name) ? [c.ids[t]] : []))
    const shown = ids(n => was.includes(n) && !names.includes(n))
    next[t] = names.length === 0 ? [] : [...hidden[t].filter(id => !shown.includes(id)), ...ids(n => names.includes(n) && !was.includes(n))]
  }
  return next
}
