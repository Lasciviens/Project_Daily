import { DISCOVER_TABS, NO_FILTERS, activeFilterCount, sameFilters, type DiscoverFilters, type DiscoverTab } from './discoverModel'
import type { GenreChoice, HiddenGenres } from './genres'
import { covers, typesOf } from './typePick'
import type { MediaType, TypePick } from './types'

// Discover's filters as they are picked, for films and shows at once: a genre by its name, the hidden ones per type.
// Each type's request takes its own part (filtersOf). Pure (scripts/verify-media-lists.cjs).

export interface DiscoverPicks extends Omit<DiscoverFilters, 'genre' | 'hideGenres'> {
  genre: GenreChoice | null
  hideGenres: HiddenGenres
}
export const NO_PICKS: DiscoverPicks = { ...NO_FILTERS, genre: null, hideGenres: { movie: [], tv: [] } }

/** The lists a pick offers. This week stands under Trending. */
export const tabsOf = (pick: TypePick) => DISCOVER_TABS.filter(t => t.key !== 'week' && t.types.some(type => covers(pick, type)))

/** One type's part; null: the picked genre is none of that type's, so it has nothing to show. */
export function filtersOf(p: DiscoverPicks, type: MediaType): DiscoverFilters | null {
  const id = p.genre?.ids[type]
  return p.genre && id == null ? null : { ...p, genre: id ?? null, hideGenres: p.hideGenres[type] }
}
/** The types a list is asked for: those the pick covers that have such a list, and the genre. */
export const askedTypes = (pick: TypePick, tab: DiscoverTab, p: DiscoverPicks): readonly MediaType[] =>
  typesOf(pick).filter(t => DISCOVER_TABS.find(x => x.key === tab)?.types.includes(t) && filtersOf(p, t) !== null)

/** All of it as one set, to count and compare. */
const flat = (p: DiscoverPicks, pick: TypePick): DiscoverFilters => ({ ...p, genre: p.genre ? 0 : null, hideGenres: typesOf(pick).flatMap(t => p.hideGenres[t]) })
export const pickCount = (p: DiscoverPicks, pick: TypePick, tab?: DiscoverTab) => activeFilterCount(flat(p, pick), tab)
export const samePicks = (a: DiscoverPicks, b: DiscoverPicks) => a.genre?.name === b.genre?.name
  && (['movie', 'tv'] as const).every(t => sameFilters({ ...a, genre: null, hideGenres: a.hideGenres[t] }, { ...b, genre: null, hideGenres: b.hideGenres[t] }))

/** Clear: nothing picked, nothing hidden — of the types the pick covers; the other's hidden genres stay. */
export const clearedPicks = (p: DiscoverPicks, pick: TypePick): DiscoverPicks =>
  ({ ...NO_PICKS, hideGenres: { movie: covers(pick, 'movie') ? [] : p.hideGenres.movie, tv: covers(pick, 'tv') ? [] : p.hideGenres.tv } })
