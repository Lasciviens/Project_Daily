import { FIXED, ON_MINE, VALUES, isEpisodeLength, passes, pickLabel } from './libraryFilters'
import type { LibraryItem } from './libraryModel'
import { FILTER_KINDS, type FilterKind, type LibraryFilters } from './libraryPlace'

export interface FilterChoice { value: string; label: string; tip?: string; count: number }
export interface FilterGroup { kind: FilterKind; label: string; choices: FilterChoice[] }

const LABEL: Record<FilterKind, string> = {
  genres: 'Genre', watch: 'Where to watch', decades: 'Year', own: 'Your rating', rt: 'Rotten Tomatoes', length: 'Length', languages: 'Language', marks: 'More',
}
type Choice = FilterChoice & { all: number }
const most = (a: Choice, b: Choice) => b.all - a.all || a.label.localeCompare(b.label)
const order: Partial<Record<FilterKind, (a: Choice, b: Choice) => number>> = {
  decades: (a, b) => parseInt(b.value) - parseInt(a.value),
  watch: (a, b) => Number(b.value === ON_MINE) - Number(a.value === ON_MINE) || most(a, b),
}

/**
 * Every kind with the choices these titles have and how many each would leave beside the other kinds' picks. A choice
 * that leaves nothing stays, at 0, and the order goes by all the titles: no chip moves under the finger while others are
 * ticked.
 */
export function filterGroups(items: readonly LibraryItem[], f: LibraryFilters): FilterGroup[] {
  return FILTER_KINDS.flatMap(kind => {
    const all = new Map<string, number>(f[kind].map(v => [v, 0])), left = new Map<string, number>()
    for (const i of items) {
      const fits = passes(i, f, kind)
      for (const v of VALUES[kind](i)) {
        all.set(v, (all.get(v) ?? 0) + 1)
        if (fits) left.set(v, (left.get(v) ?? 0) + 1)
      }
    }
    const count = (v: string) => left.get(v) ?? 0
    const choices: FilterChoice[] = FIXED[kind]?.filter(o => all.has(o.value)).map(o => ({ ...o, count: count(o.value) }))
      ?? [...all].map(([value, n]) => ({ value, label: pickLabel(kind, value), count: count(value), all: n })).sort(order[kind] ?? most)
    // A film's length and an episode's are two questions: among both, each has its own heading.
    const episodes = kind === 'length' ? choices.filter(c => isEpisodeLength(c.value)) : []
    if (episodes.length === 0) return { kind, label: LABEL[kind], choices }
    const films = choices.filter(c => !isEpisodeLength(c.value))
    return [...(films.length ? [{ kind, label: 'Movie length', choices: films }] : []), { kind, label: 'Episode length', choices: episodes }]
  })
}
