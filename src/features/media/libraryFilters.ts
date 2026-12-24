import { languageName } from './discoverModel'
import type { LibraryItem } from './libraryModel'

// The library's filters beside its status and its search: which titles a pick leaves, and how many each choice would
// leave. Pure (scripts/verify-media-library.cjs). Several picks of one kind widen it (Drama or Comedy), kinds narrow each
// other (Drama, from the 2010s).

export type OwnRating = 'top' | 'good' | 'low' | 'none'
export type TomatoRange = 'high' | 'fresh' | 'rotten'
export type LengthRange = 'short' | 'mid' | 'long'
export type LibraryMark = 'favorite' | 'cinema'

export interface LibraryFilters {
  genres: string[]
  decades: string[]
  languages: string[]
  own: OwnRating[]
  rt: TomatoRange[]
  length: LengthRange[]
  marks: LibraryMark[]
}
export type FilterKind = keyof LibraryFilters
export const NO_LIBRARY_FILTERS: LibraryFilters = { genres: [], decades: [], languages: [], own: [], rt: [], length: [], marks: [] }

const OWN: { value: OwnRating; label: string }[] = [
  { value: 'top', label: '9–10' }, { value: 'good', label: '7–8' }, { value: 'low', label: '1–6' }, { value: 'none', label: 'Not rated' },
]
const RT: { value: TomatoRange; label: string }[] = [{ value: 'high', label: '80% +' }, { value: 'fresh', label: '60–79%' }, { value: 'rotten', label: 'Under 60%' }]
const LENGTH: { value: LengthRange; label: string }[] = [{ value: 'short', label: 'Under 90 min' }, { value: 'mid', label: '90–120 min' }, { value: 'long', label: 'Over 2 h' }]
const MARKS: { value: LibraryMark; label: string }[] = [{ value: 'favorite', label: 'Favorites' }, { value: 'cinema', label: 'Seen at a cinema' }]

const decadeOf = (year: number | null) => (year == null ? null : String(Math.floor(year / 10) * 10))
/** What a title is, for each kind of filter: a pick keeps it when one of these is picked. */
const VALUES: Record<FilterKind, (i: LibraryItem) => readonly string[]> = {
  genres: i => i.genres,
  decades: i => [decadeOf(i.year)].filter((d): d is string => d !== null),
  languages: i => (i.language ? [i.language] : []),
  own: i => [i.rating == null ? 'none' : i.rating >= 9 ? 'top' : i.rating >= 7 ? 'good' : 'low'],
  rt: i => (i.rt == null ? [] : [i.rt >= 80 ? 'high' : i.rt >= 60 ? 'fresh' : 'rotten']),
  length: i => (!i.runtime ? [] : [i.runtime < 90 ? 'short' : i.runtime <= 120 ? 'mid' : 'long']),
  marks: i => [...(i.favorite ? ['favorite'] : []), ...(i.cinema ? ['cinema'] : [])],
}
const KINDS = Object.keys(VALUES) as FilterKind[]

const passes = (i: LibraryItem, f: LibraryFilters, but?: FilterKind) =>
  KINDS.every(k => k === but || f[k].length === 0 || VALUES[k](i).some(v => (f[k] as string[]).includes(v)))
export const applyFilters = (items: LibraryItem[], f: LibraryFilters) => (filterCount(f) ? items.filter(i => passes(i, f)) : items)
export const filterCount = (f: LibraryFilters) => KINDS.reduce((n, k) => n + f[k].length, 0)
export const toggleFilter = (f: LibraryFilters, kind: FilterKind, value: string): LibraryFilters => {
  const picked = f[kind] as string[]
  return { ...f, [kind]: picked.includes(value) ? picked.filter(v => v !== value) : [...picked, value] }
}

export interface FilterChoice { value: string; label: string; count: number }
export interface FilterGroup { kind: FilterKind; label: string; choices: FilterChoice[] }

/** Every kind with its choices and how many titles each would leave beside the other kinds' picks; a pick stays offered at 0. */
export function filterGroups(items: LibraryItem[], f: LibraryFilters): FilterGroup[] {
  const counted = (kind: FilterKind) => {
    const c = new Map<string, number>()
    for (const i of items) if (passes(i, f, kind)) for (const v of VALUES[kind](i)) c.set(v, (c.get(v) ?? 0) + 1)
    for (const v of f[kind] as string[]) if (!c.has(v)) c.set(v, 0)
    return c
  }
  const fixed = (kind: FilterKind, all: { value: string; label: string }[]) => { const c = counted(kind); return all.filter(o => c.has(o.value)).map(o => ({ ...o, count: c.get(o.value)! })) }
  const found = (kind: FilterKind, label: (v: string) => string, order: (a: FilterChoice, b: FilterChoice) => number) =>
    [...counted(kind)].map(([value, count]) => ({ value, label: label(value), count })).sort(order)
  const most = (a: FilterChoice, b: FilterChoice) => b.count - a.count || a.label.localeCompare(b.label)
  return [
    { kind: 'genres' as const, label: 'Genre', choices: found('genres', v => v, most) },
    { kind: 'decades' as const, label: 'Year', choices: found('decades', v => `${v}s`, (a, b) => Number(b.value) - Number(a.value)) },
    { kind: 'own' as const, label: 'Your rating', choices: fixed('own', OWN) },
    { kind: 'rt' as const, label: 'Rotten Tomatoes', choices: fixed('rt', RT) },
    { kind: 'length' as const, label: 'Length', choices: fixed('length', LENGTH) },
    { kind: 'languages' as const, label: 'Language', choices: found('languages', v => languageName(v) ?? v.toUpperCase(), most) },
    { kind: 'marks' as const, label: 'More', choices: fixed('marks', MARKS) },
  ].filter(g => g.choices.length > 0)
}
