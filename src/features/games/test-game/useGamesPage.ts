import { useCallback, useDeferredValue, useMemo } from 'react'
import { useTestGameStore } from './testGameStore'
import {
  ALL_PLATFORMS, applyStatus, foldGenres, needsReviewReasons, platformCounts, platformGroups, queueOrder, queueRanks, scopeGames, sortGames,
  statusCounts, studioOptions, type PlatformGroup, type StatusCounts, type TgGame,
} from './testGameModel'
import type { TestGameLibrary } from './useTestGameLibrary'
import { countedGames } from '../prefs/gamesPrefs'
import { findSureDuplicates, type SureGroup } from './tgSureDuplicates'
import { useDupChoices } from './tgDupChoices'
import { fixCounts, type FixCounts } from './tgFixCounts'

// What the page shows, derived from the library and the page state. The page only renders it.
//  - useGamesFrame: what every screen shares (the platforms, the queue's numbering, the tabs' counts).
//  - useGameList: the open list — the Library's or the Queue's games in order, and its counts.
//  - pickableGames: the same list, asked for once (More → Random), without listening to it.

export interface GamesFrame {
  /** Every platform with games, grouped by maker. */
  groups: PlatformGroup[]
  /** ONE queue numbering for the badges, the queue rows and the detail. */
  ranks: Map<string, number>
  queued: number
  hidden: number
  /** What is left to fix, as the Fix tab counts it; null until it has been counted once. */
  fix: FixCounts | null
  /** The same game twice on one platform, group by group. */
  sure: SureGroup<TgGame>[]
}

export function useGamesFrame(lib: TestGameLibrary): GamesFrame {
  const groups = useMemo(() => platformGroups(platformCounts(lib.games)), [lib.games])
  const ranks = useMemo(() => queueRanks(lib.games), [lib.games])
  const counted = lib.countedGames
  const queued = useMemo(() => queueRanks(counted).size, [counted])
  const hidden = useMemo(() => statusCounts(counted).hidden, [counted])
  // The Fix tab's number may come a moment after the games: working out the duplicates is not worth a slower start.
  const settled = useDeferredValue(counted, NOTHING)
  const choices = useDupChoices(s => s.choices)
  const review = useMemo(() => settled.reduce((n, g) => n + (needsReviewReasons(g).length > 0 ? 1 : 0), 0), [settled])
  const sure = useMemo(() => findSureDuplicates(settled), [settled])
  const fix = useMemo(() => (settled === NOTHING ? null : fixCounts(settled, sure, choices, review)), [settled, sure, choices, review])
  return { groups, ranks, queued, hidden, fix, sure }
}
const NOTHING: TgGame[] = []

/** The Library's platform; a kept one with no games any more (a renamed system) falls back to All — once every library has landed. */
function livePlatform(lib: TestGameLibrary, platform: string): string {
  if (platform === ALL_PLATFORMS || lib.isLoading || lib.providersLoading) return platform
  return lib.games.some(g => !g.hidden && g.platformKey === platform) ? platform : ALL_PLATFORMS
}

export interface GameList {
  /** The Library's platform after the stale-platform fallback. */
  platform: string
  /** The open list's games in display order. */
  visible: TgGame[]
  /** How many of them count (platforms left out in Settings do not, except on their own). */
  shown: number
  /** The list's games before the search and the filters — the "of N". */
  total: number
  /** The status choices' counts: within the platform, the search and the other filters. */
  statusCounts: StatusCounts
  /** What makes the list a different list: a change starts it from the top again; a status edit or a refetch does not. */
  listKey: string
}

export function useGameList(lib: TestGameLibrary, queue: boolean): GameList {
  const platform = livePlatform(lib, useTestGameStore(s => s.platform))
  // Deferred: typing and picks stay instant while the (interruptible) filter and
  // render of ~1,500 games catches up a frame later.
  const statuses = useDeferredValue(useTestGameStore(s => s.statuses))
  const showHidden = useTestGameStore(s => s.showHidden)
  const genres = useDeferredValue(useTestGameStore(s => s.genres))
  const studios = useDeferredValue(useTestGameStore(s => s.studios))
  const sort = useDeferredValue(useTestGameStore(s => s.sort))
  const search = useDeferredValue(useTestGameStore(s => s.search))
  const scope = useTestGameStore(s => s.libraryScope)
  const ids = useMemo(() => (scope ? new Set(scope.ids) : null), [scope])

  // Sorted once per library or sort change; every filter below keeps that
  // order, so a keystroke filters a sorted list instead of sorting again.
  const sorted = useMemo(() => sortGames(lib.games, sort), [lib.games, sort])
  const inScope = useMemo(
    () => scopeGames(sorted, { queue, platform, search, genres, studios, ids }),
    [sorted, queue, platform, search, genres, studios, ids],
  )
  // Platforms left out in Settings: their games still list, but no count
  // includes them — except on that platform's own list, which counts itself.
  const excluded = lib.excludedPlatforms
  const countsSelf = !queue && excluded.includes(platform)
  const countable = useCallback((list: TgGame[]) => (countsSelf ? list : countedGames(list, excluded)), [countsSelf, excluded])
  const counts = useMemo(() => statusCounts(countable(inScope)), [inScope, countable])
  const total = useMemo(() => statusCounts(countable(scopeGames(lib.games, { queue, platform, search: '' }))).all, [lib.games, queue, platform, countable])
  const visible = useMemo(
    () => (queue ? queueOrder(applyStatus(inScope, 'all')) : applyStatus(inScope, statuses, showHidden)),
    [inScope, queue, statuses, showHidden],
  )
  const shown = useMemo(() => countable(visible).length, [countable, visible])
  const listKey = [queue ? 'queue' : 'library', queue ? '' : platform, queue ? '' : statuses.join(','), genres.join(','), studios.join(','), queue ? '' : scope?.label ?? '', queue ? '' : sort, search.trim()].join('|')
  return { platform, visible, shown, total, statusCounts: counts, listKey }
}

/** The genres and studios the open list offers — each narrowed by every OTHER filter, never by itself. Only while the filters are open. */
export function useFilterOptions(lib: TestGameLibrary, queue: boolean) {
  const platform = livePlatform(lib, useTestGameStore(s => s.platform))
  const statuses = useTestGameStore(s => s.statuses)
  const genres = useTestGameStore(s => s.genres)
  const studios = useTestGameStore(s => s.studios)
  const search = useTestGameStore(s => s.search)
  const scope = useTestGameStore(s => s.libraryScope)
  return useMemo(() => {
    const ids = scope ? new Set(scope.ids) : null
    // The Hidden choice lists hidden games, so their genres and studios count too.
    const hidden = !queue && statuses.includes('hidden')
    return {
      genres: foldGenres(scopeGames(lib.games, { queue, platform, search, studios, ids }), hidden),
      studios: studioOptions(scopeGames(lib.games, { queue, platform, search, genres, ids }), hidden),
    }
  }, [lib.games, queue, platform, statuses, genres, studios, search, scope])
}

/** The games More → Random (and R) draws from: exactly what the open list shows, its counted ones first. */
export function pickableGames(lib: TestGameLibrary): TgGame[] {
  const s = useTestGameStore.getState()
  const queue = s.section === 'queue'
  if (!queue && s.section !== 'library') return []
  const platform = livePlatform(lib, s.platform)
  const inScope = scopeGames(lib.games, { queue, platform, search: s.search, genres: s.genres, studios: s.studios, ids: s.libraryScope ? new Set(s.libraryScope.ids) : null })
  const visible = queue ? applyStatus(inScope, 'all') : applyStatus(inScope, s.statuses, s.showHidden)
  const counted = !queue && lib.excludedPlatforms.includes(platform) ? visible : countedGames(visible, lib.excludedPlatforms)
  return counted.length ? counted : visible
}
