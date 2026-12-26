import { useDeferredValue, useRef } from 'react'
import { Inbox, SearchX } from 'lucide-react'
import { Button, EmptyState, Truncate } from '../../../../shared/ui'
import { STATUS_TEXT } from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import { useReadOnScreen } from '../useTextsReadAhead'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useGameList, type GamesFrame } from '../useGamesPage'
import { TgProviderSync } from '../components/TgProviderSync'
import { GameGrid, GameGridSkeleton } from './GameGrid'
import { GameList } from './GameList'
import { LibraryEmpty, LibraryFailed, ProviderFailed } from './GamesStates'
import { LibraryBar } from './LibraryBar'
import { useOpenFromList } from './useOpenFromList'
import { useScreenScroll } from '../../../../shared/list/useScreenScroll'
import { num as n } from '../../../../shared/utils/number'


/** The search or the filters leave nothing. */
function Nothing() {
  const search = useTestGameStore(s => s.search).trim()
  const statuses = useTestGameStore(s => s.statuses)
  const openWhole = useTestGameStore(s => s.openWholeLibrary)
  const setSearch = useTestGameStore(s => s.setSearch)
  const otherFilters = useTestGameStore(s => s.genres.length > 0 || s.studios.length > 0 || s.libraryScope != null)
  const all = <Button tip="All games — clear the search and the filters" onClick={() => { setSearch(''); openWhole() }}>All games</Button>
  if (search || otherFilters) {
    return <EmptyState bordered icon={<SearchX />} title="No games match" description={search ? `Nothing here matches “${search}”.` : 'The filters leave nothing.'} action={all} />
  }
  const what = statuses.map(s => STATUS_TEXT[s].toLowerCase()).join(' or ')
  return <EmptyState bordered icon={<Inbox />} title="Nothing here yet" description={what ? `No ${what} games here. A game shows up once you give it that status.` : 'No games on this platform.'} action={all} />
}

/** Under the bar only while it says something the bar doesn't: the list is narrowed, some of its games count nowhere, or it is a Steam / PlayStation list, which syncs from here. */
function ListLine({ lib, platform, shown, total, uncounted }: { lib: TestGameLibrary; platform: string; shown: number; total: number; uncounted: number }) {
  const narrowed = useTestGameStore(s => s.statuses.length > 0 || s.genres.length > 0 || s.studios.length > 0 || s.search.trim() !== '' || s.libraryScope != null)
  const scope = useTestGameStore(s => s.libraryScope)
  const clearFilters = useTestGameStore(s => s.clearFilters)
  const setSearch = useTestGameStore(s => s.setSearch)
  const provider = platform === 'steam' || platform === 'playstation' ? platform : null
  if (!narrowed && !provider && uncounted === 0) return null
  return (
    <div className="flex min-h-[28px] flex-wrap items-center gap-x-3 gap-y-1 text-meta text-fg-muted">
      <Truncate className="tabular-nums">{`${narrowed ? `${n(shown)} of ` : ''}${n(total)} game${total === 1 ? '' : 's'}${uncounted > 0 ? ` · ${n(uncounted)} more on left-out platforms` : ''}${scope ? ` · from Stats: ${scope.label}` : ''}`}</Truncate>
      {narrowed && (
        <button type="button" title="Clear the search and the filters" onClick={() => { clearFilters(); setSearch('') }} className="min-h-[28px] font-semibold text-accent-600">Clear</button>
      )}
      {provider && <TgProviderSync library={provider} games={lib.games} />}
    </div>
  )
}

/** The Library tab: the bar, then every game that fits it as covers (or, on a wide screen, as a list). */
export function GamesLibrary({ lib, frame, phone }: {
  lib: TestGameLibrary
  frame: GamesFrame
  phone: boolean
}) {
  const root = useRef<HTMLElement>(null)
  const list = useGameList(lib, false)
  const view = useTestGameStore(s => s.view)
  const sort = useDeferredValue(useTestGameStore(s => s.sort))
  const rows = view === 'list' && !phone
  // Covers and rows are two lists: each is returned to where it was left.
  const listKey = rows ? `${list.listKey}|rows` : list.listKey
  useScreenScroll(root, listKey)
  const open = useOpenFromList(list.visible)
  useReadOnScreen({ root, games: list.visible, active: !lib.isLoading, listKey: list.listKey })
  // Steam or PlayStation may still bring this list's games: wait for them rather than say "nothing".
  const waiting = lib.isLoading || (list.visible.length === 0 && lib.providersLoading)
  return (
    <section ref={root} aria-label="Library" className="card @container flex flex-col gap-3 p-3 sm:p-5">
      <LibraryBar lib={lib} groups={frame.groups} platform={list.platform} counts={list.statusCounts} total={lib.isLoading ? 0 : list.total} shown={list.shown} phone={phone} />
      {!lib.isLoading && !lib.isError && <ListLine lib={lib} platform={list.platform} shown={list.shown} total={list.total} uncounted={list.visible.length - list.shown} />}
      {!lib.isError && lib.providerError != null && <ProviderFailed lib={lib} />}
      {waiting ? <GameGridSkeleton />
        : lib.isError ? <LibraryFailed lib={lib} />
        : lib.games.length === 0 ? <LibraryEmpty />
        : list.visible.length === 0 ? <Nothing />
        : rows ? <GameList games={list.visible} listKey={listKey} onOpen={open} />
        : <GameGrid games={list.visible} sort={sort} listKey={listKey} onOpen={open} />}
    </section>
  )
}
