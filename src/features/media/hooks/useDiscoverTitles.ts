import { useMemo } from 'react'
import { asOne, inTurns, joined, rowsOf } from '../bothLists'
import { NO_FILTERS, applyClientFilters, type DiscoverTab } from '../discoverModel'
import { askedTypes, filtersOf, type DiscoverPicks } from '../discoverPicks'
import { libraryKey } from '../listModel'
import type { TypePick } from '../types'
import { useDiscoverList } from './useDiscover'
import { useLibraryIndex } from './useLibraryIndex'
import { useTodayStr } from '../../../shared/hooks/useToday'

/**
 * A Discover list of the picked types, filtered: each type's own list, never asked for a type that isn't picked or has no
 * such list. Both together stand in turns, a film, a show.
 */
export function useDiscoverTitles(pick: TypePick, tab: DiscoverTab, picks: DiscoverPicks, providers: number[], enabled: boolean) {
  const index = useLibraryIndex()
  const today = useTodayStr()
  const types = useMemo(() => askedTypes(pick, tab, picks), [pick, tab, picks])
  const read = {
    movie: useDiscoverList(tab, 'movie', filtersOf(picks, 'movie') ?? NO_FILTERS, providers, enabled && types.includes('movie')),
    tv: useDiscoverList(tab, 'tv', filtersOf(picks, 'tv') ?? NO_FILTERS, providers, enabled && types.includes('tv')),
  }
  const list = asOne(types.map(type => ({ type, read: read[type] })))
  const { steps } = list, films = read.movie.data, shows = read.tv.data
  const found = useMemo(() => types.map(type => ({ type, rows: rowsOf(type, (type === 'movie' ? films : shows)?.pages ?? []) })), [types, films, shows])
  const items = useMemo(() => {
    const kept = found.map(({ type, rows }) => applyClientFilters(tab, rows, filtersOf(picks, type)!, id => index.has(libraryKey(type, id)), today))
    return kept.length ? joined(kept, steps, inTurns) : []
  }, [found, tab, picks, index, steps, today])
  return { ...list, items, /** Films and shows side by side. */ mixed: types.length > 1, /** How many were looked through. */ looked: found.reduce((n, f) => n + f.rows.length, 0) }
}
