import { BUCKET_ORDER, SORTS_OF, defaultSortFor, type LibraryBucket, type LibrarySort } from './libraryModel'
import type { MediaType } from './types'

// What the library is open on, and how the address names it, so Back, a link and a reload bring it back. Pure
// (scripts/verify-media-library.cjs). The address is input: a status, an order or a type it doesn't know is left out, a
// filter's value is only ever compared with the library's own (livePicks).

/** The picks of each kind, none = all of it (libraryFilters.ts applies them). What a title can be of each kind, as the address names it. */
export interface LibraryFilters {
  genres: string[]
  /** Services that stream it in Norway, by name; `ON_MINE` for any of the owner's own. */
  watch: string[]
  decades: string[]
  own: string[]
  rt: string[]
  length: string[]
  languages: string[]
  marks: string[]
}
export type FilterKind = keyof LibraryFilters
export const NO_LIBRARY_FILTERS: LibraryFilters = { genres: [], watch: [], decades: [], own: [], rt: [], length: [], languages: [], marks: [] }
export const FILTER_KINDS = Object.keys(NO_LIBRARY_FILTERS) as FilterKind[]

export type StatusPick = LibraryBucket | 'all'
export interface LibraryPlace {
  type: MediaType
  status: StatusPick
  /** An order picked in one status belongs to that status; every other opens in its own default. */
  sort: { by: LibrarySort; status: StatusPick } | null
  filters: LibraryFilters
}

const PARAM: Record<FilterKind, string> = { genres: 'genre', watch: 'on', decades: 'year', own: 'rating', rt: 'rt', length: 'length', languages: 'lang', marks: 'mark' }
/** Not `type`: a push's address has that (useNoticeTitleLanding takes it out). */
const OWN = ['kind', 'status', 'sort', ...Object.values(PARAM)]
/** More picks of one kind than any library offers are not a pick. */
const MOST = 60

export const statusOf = (v: string | null | undefined): StatusPick => BUCKET_ORDER.find(b => b === v) ?? 'all'

export function placeFromQuery(q: URLSearchParams): LibraryPlace {
  const [by, status] = (q.get('sort') ?? '').split('.')
  const sort = SORTS_OF.movie.find(s => s === by)
  const filters = { ...NO_LIBRARY_FILTERS }
  for (const kind of FILTER_KINDS) filters[kind] = [...new Set(q.getAll(PARAM[kind]).filter(Boolean))].slice(0, MOST)
  return { type: q.get('kind') === 'tv' ? 'tv' : 'movie', status: statusOf(q.get('status')), sort: sort ? { by: sort, status: statusOf(status) } : null, filters }
}

/** The address without anything of the library's: the way out of it. */
export function withoutPlace(q: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(q)
  for (const name of OWN) next.delete(name)
  return next
}

/** The same address, naming this place; the rest of it stays. */
export function placeToQuery(p: LibraryPlace, q: URLSearchParams): URLSearchParams {
  const next = withoutPlace(q)
  if (p.type === 'tv') next.set('kind', 'tv')
  if (p.status !== 'all') next.set('status', p.status)
  if (p.sort) next.set('sort', p.sort.status === 'all' ? p.sort.by : `${p.sort.by}.${p.sort.status}`)
  for (const kind of FILTER_KINDS) for (const v of p.filters[kind]) next.append(PARAM[kind], v)
  return next
}

export const samePlace = (a: LibraryPlace, b: LibraryPlace) =>
  a === b || placeToQuery(a, new URLSearchParams()).toString() === placeToQuery(b, new URLSearchParams()).toString()

/** The order the open status is in: the one picked in it, else its own. */
export const sortOf = (p: LibraryPlace): LibrarySort =>
  (p.sort?.status === p.status && SORTS_OF[p.type].includes(p.sort.by) ? p.sort.by : defaultSortFor(p.status))
