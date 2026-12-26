import { languageName } from './discoverModel'
import type { LibraryItem } from './libraryModel'
import { FILTER_KINDS, type FilterKind, type LibraryFilters } from './libraryPlace'

// The library's filters beside its status and its search: which titles the picks leave. Pure, like libraryFilterGroups.ts
// (what the sheet offers) and libraryPlace.ts (the address) — scripts/verify-media-library.cjs. Several picks of one kind
// widen it (Drama or Comedy), kinds narrow each other (Drama, from the 2010s).

/** "My services" among the services: no service's name starts with a sign. */
export const ON_MINE = '~mine'

/** The kinds whose choices are fixed, in their order. A show's length is one episode's, so it has steps of its own. */
export const FIXED: Partial<Record<FilterKind, { value: string; label: string; tip?: string }[]>> = {
  own: [{ value: '9-10', label: '9–10' }, { value: '7-8', label: '7–8' }, { value: '1-6', label: '1–6' }, { value: 'none', label: 'Not rated' }],
  rt: [{ value: '80', label: '80% +' }, { value: '60', label: '60–79%' }, { value: '0', label: '< 60%', tip: 'Under 60%' }],
  length: [
    { value: 'film-90', label: '< 90 min', tip: 'Under 90 minutes' }, { value: 'film-120', label: '90–120 min' }, { value: 'film-long', label: '> 2 h', tip: 'Over 2 hours' },
    { value: 'episode-30', label: '< 30 min', tip: 'Episodes under 30 minutes' }, { value: 'episode-50', label: '30–50 min' }, { value: 'episode-long', label: '> 50 min', tip: 'Episodes over 50 minutes' },
  ],
  marks: [{ value: 'favorite', label: 'Favorites' }, { value: 'cinema', label: 'Cinema', tip: 'Cinema — seen at a cinema' }],
}

export const isEpisodeLength = (value: string) => value.startsWith('episode')
const ownOf = (r: number | null) => (r == null ? 'none' : r >= 9 ? '9-10' : r >= 7 ? '7-8' : '1-6')
const lengthOf = (i: LibraryItem) => (min => (i.mediaType === 'tv'
  ? min < 30 ? 'episode-30' : min <= 50 ? 'episode-50' : 'episode-long'
  : min < 90 ? 'film-90' : min <= 120 ? 'film-120' : 'film-long'))(i.runtime!)

/** What a title is, for each kind: a pick keeps it when one of these is picked. A fact nobody knows is no choice's. */
export const VALUES: Record<FilterKind, (i: LibraryItem) => readonly string[]> = {
  genres: i => i.genres,
  watch: i => i.services ?? [],
  decades: i => (i.year == null ? [] : [`${Math.floor(i.year / 10) * 10}s`]),
  own: i => [ownOf(i.rating)],
  rt: i => (i.rt == null ? [] : [i.rt >= 80 ? '80' : i.rt >= 60 ? '60' : '0']),
  length: i => (i.runtime ? [lengthOf(i)] : []),
  languages: i => (i.language ? [i.language] : []),
  marks: i => [...(i.favorite ? ['favorite'] : []), ...(i.cinema ? ['cinema'] : [])],
}

export const passes = (i: LibraryItem, f: LibraryFilters, but?: FilterKind) =>
  FILTER_KINDS.every(k => k === but || f[k].length === 0 || VALUES[k](i).some(v => f[k].includes(v)))
export const filterCount = (f: LibraryFilters) => FILTER_KINDS.reduce((n, k) => n + f[k].length, 0)
export const applyFilters = (items: readonly LibraryItem[], f: LibraryFilters) => (filterCount(f) ? items.filter(i => passes(i, f)) : items)

export const toggleFilter = (f: LibraryFilters, kind: FilterKind, value: string): LibraryFilters =>
  ({ ...f, [kind]: f[kind].includes(value) ? f[kind].filter(v => v !== value) : [...f[kind], value] })

/** Titles the filters would leave but for the services, whose services the daily check has not read yet: not "nowhere". */
export const uncheckedCount = (items: readonly LibraryItem[], f: LibraryFilters) => items.reduce((n, i) => n + (i.services == null && passes(i, f, 'watch') ? 1 : 0), 0)

/**
 * The picks this library has a title for. Films and shows share the address but not every choice (a cinema visit, "Sci-Fi
 * & Fantasy"): a pick the open type has nothing of is set aside, not shown and not applied, and is back with the type it
 * was made for. The services are known only once their read has answered: until then their picks stay.
 */
export function livePicks(items: readonly LibraryItem[], f: LibraryFilters): LibraryFilters {
  if (filterCount(f) === 0) return f
  const live = { ...f }
  for (const kind of FILTER_KINDS) {
    if (!f[kind].length || (kind === 'watch' && !items.some(i => i.services !== undefined))) continue
    live[kind] = f[kind].filter(v => items.some(i => VALUES[kind](i).includes(v)))
  }
  return live
}

/** A choice under its own heading in the sheet. */
export function pickLabel(kind: FilterKind, value: string): string {
  if (kind === 'languages') return languageName(value) ?? value.toUpperCase()
  if (value === ON_MINE) return 'My services'
  return FIXED[kind]?.find(o => o.value === value)?.label ?? value
}
/** The same pick on its own, over the covers. `mixed`: films and shows together, where a length says whose it is. */
export function chipLabel(kind: FilterKind, value: string, mixed = false): string {
  const label = pickLabel(kind, value)
  if (mixed && kind === 'length') return `${isEpisodeLength(value) ? 'Episode' : 'Movie'} ${label}`
  return kind === 'rt' ? `RT ${label}` : kind === 'own' && value !== 'none' ? `★ ${label}` : label
}
