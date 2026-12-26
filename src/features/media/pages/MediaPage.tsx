import { Suspense, useCallback, useMemo, type ReactNode } from 'react'
import { preconnect } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { MediaHeroArt } from '../components/MediaHeroArt'
import { MediaSearch } from '../components/MediaSearch'
import { MediaTypeSwitch } from '../components/MediaTypeSwitch'
import { useSearchTitles } from '../hooks/useTMDB'
import { useMediaSearchSession } from '../hooks/useMediaSearchSession'
import { DiscoveryTabs } from '../components/DiscoveryTabs'
import { WhatToWatchButton } from '../components/WhatToWatchButton'
import { ReleaseCalendar } from '../components/ReleaseCalendar'
import { BookmarkedList } from '../components/BookmarkedList'
import { useBookmarkedCardShown } from '../bookmarks/useBookmarks'
import { useNoticeTitleLanding } from '../../notifications/hooks/useNoticeLanding'
import { LazyLibraryView, LazyListsView, LazyMediaStats, LazySearchResults, MEDIA_PARTS } from '../components/mediaParts'
import { ContinueWatching } from '../components/ContinueWatching'
import { libraryItems } from '../libraryModel'
import { foundCounts, typesOf } from '../typePick'
import { useMovies } from '../hooks/useMovies'
import { useTVSeries } from '../hooks/useTVSeries'
import { useCinemaMovieIds } from '../hooks/useLibraryIndex'
import { useEntityModal } from '../../../shared/modals'
import { PageBoard, PageContainer, PageHeader, SegmentedControl, SkeletonTab } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { IMAGE_HOST } from '../../../integrations/tmdb/client'
import { MEDIA_BOARD, type MediaSection } from '../mediaBoard'
import type { OpenMediaDetail, TypePick } from '../types'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** One empty list for a read not in yet, so nothing is worked out again for it. */
const NONE: never[] = []
type View = 'overview' | 'library' | 'lists' | 'stats'

/**
 * Media, laid out by PageBoard (mediaBoard.ts says which card goes where at
 * each width). Only the sections a step places are mounted.
 */
export function MediaPage() {
  // The posters' host is known before the lists that name them: its connection opens while they load.
  preconnect(IMAGE_HOST)
  const [params] = useSearchParams()
  const viewParam = params.get('view')
  // ?view=year is the old address of Stats.
  const view: View = viewParam === 'library' || viewParam === 'lists' ? viewParam : viewParam === 'stats' || viewParam === 'year' ? 'stats' : 'overview'
  // The words, All | Shows | Movies and the library's status, order and filters are the page's: kept in every view.
  const search = useMediaSearchSession(view === 'overview')
  const { searching, type } = search
  const modal = useEntityModal()
  // A push about a film or show (218's media alerts) opens its popup here.
  useNoticeTitleLanding()
  useIdlePreload(MEDIA_PARTS)

  // Each type's result count rides on the type switch (the results read the same queries).
  const searchedMovies = useSearchTitles('movie', searching && !search.pending ? search.settled : '')
  const searchedTv = useSearchTitles('tv', searching && !search.pending ? search.settled : '')
  const countOf = (r: typeof searchedMovies) => {
    return r.isError ? '!' : r.data?.pages[0]?.total ?? '…'
  }
  const searchCounts = searching && !search.pending && search.settled.trim()
    ? foundCounts({ movie: countOf(searchedMovies), tv: countOf(searchedTv) })
    : undefined

  // Each view is a step in the address, so Back returns to the one before.
  // Overview pressed on the results leaves the search (one Back), like ✕.
  const setView = (v: View) => { if (v === 'overview' && searching) search.clear(); else search.go(v === 'overview' ? null : v) }

  const movies = useMovies(), tv = useTVSeries()
  const { data: movieEntries = NONE, isLoading: moviesLoading } = movies
  const { data: tvEntries = NONE, isLoading: tvLoading } = tv
  const reads = typesOf(type).map(t => ({ type: t, read: t === 'movie' ? movies : tv }))
  const failed = reads.filter(r => r.read.isError)

  const { remember } = search
  const openDetail: OpenMediaDetail = useCallback((tmdbId, mediaType, sequence) => { remember(); modal.open({ kind: 'media', tmdbId, mediaType, sequence }) }, [modal, remember])
  const isPhone = useBreakpoint() === 'phone'

  const libraryLoading = moviesLoading || tvLoading
  const cinema = useCinemaMovieIds()
  const today = useTodayStr()
  const itemsOf = useCallback((pick: TypePick) => typesOf(pick).flatMap(t => libraryItems(t === 'movie' ? 'movies' : 'tv', movieEntries, tvEntries, today, cinema)), [movieEntries, tvEntries, cinema, today])
  const items = useMemo(() => itemsOf(type), [itemsOf, type])
  // Library posters by type:tmdb, so Trakt-only tiles (Continue watching) skip a TMDB read when the title is known.
  const posters = useMemo(() => new Map<string, string | null>([
    ...movieEntries.map(e => [`movie:${e.movie.tmdb_id}`, e.movie.poster_path] as const),
    ...tvEntries.map(e => [`tv:${e.tv_series.tmdb_id}`, e.tv_series.poster_path] as const),
  ]), [movieEntries, tvEntries])

  const bookmarksShown = useBookmarkedCardShown()
  const sections: Record<MediaSection, ReactNode> = {
    // The search box is its own card, What to watch? an icon beside it;
    // Continue watching and Coming soon
    // (collapsed) are cards under it, hidden while searching.
    // Cards keep their own width (56rem, the main track); only Discover takes the whole page.
    library: (
      <div className="flex max-w-[56rem] flex-col gap-4">
        {/* Above the cards under it, for the search's recent chips. */}
        <section className="card relative z-10 p-4 sm:p-5">
          {/* One row from the tablet up; on a phone the type switch wraps under the box. */}
          <div className="flex flex-wrap items-center gap-2">
            <MediaSearch className="w-full max-w-md" value={search.text} onChange={search.change} onClear={search.clear} label="Search movies and shows" placeholders={['Search movies and shows', 'Search']} />
            <MediaTypeSwitch value={type} onChange={search.setType} counts={searchCounts} />
            <WhatToWatchButton movieEntries={movieEntries} tvEntries={tvEntries} onOpenDetail={openDetail} />
          </div>
        </section>
        {!searching && <ContinueWatching posters={posters} onOpenDetail={openDetail} />}
        {!searching && <ReleaseCalendar movieEntries={movieEntries} tvEntries={tvEntries} onOpenDetail={openDetail} loading={libraryLoading} />}
      </div>
    ),
    // The films bookmarked for the weekly report: only while there are some (hidden while searching, like Coming soon).
    bookmarks: searching || !bookmarksShown ? null : <div className="max-w-[56rem]"><BookmarkedList onOpenDetail={openDetail} /></div>,
    discovery: <DiscoveryTabs type={type} onOpenDetail={openDetail} />,
  }
  // While searching, the results take Discover's place (the search card stays
  // mounted, so typing keeps focus).
  const shown: Record<MediaSection, ReactNode> = searching
    ? {
        ...sections,
        discovery: <Suspense fallback={<SkeletonTab />}><LazySearchResults words={search.text} query={search.settled} pending={search.pending} type={type} onOpenDetail={openDetail} onClear={search.clear} onType={search.setType} onLibrary={() => search.go('library', true)} /></Suspense>,
      }
    : sections

  return (
    <PageContainer>
      {/* One control in the header (with the film strip behind it, the page's
          header art); the All | Shows | Movies switch sits with what it scopes (the
          search card, the Library view). */}
      <PageHeader title="Media" art={<MediaHeroArt />}>
        <SegmentedControl<View>
          view
          value={view}
          onChange={setView}
          fullWidth={isPhone}
          options={[{ value: 'overview', label: 'Overview' }, { value: 'library', label: 'Library' }, { value: 'lists', label: 'Lists' }, { value: 'stats', label: 'Stats' }]}
        />
      </PageHeader>

      {view === 'library'
        ? (
          <Suspense key="library" fallback={<SkeletonTab />}>
            <LazyLibraryView
              type={type} onType={search.setType} words={search.text} onWords={search.change} onClearWords={search.clear} onEverywhere={() => setView('overview')}
              items={items} itemsOf={itemsOf} loading={reads.some(r => r.read.isLoading)} error={failed[0]?.read.error} onRetry={() => { for (const r of failed) void r.read.refetch() }}
              missing={failed.find(r => !r.read.data)?.type ?? null}
              place={search.place} onPlace={search.setPlace} onOpenDetail={openDetail}
            />
          </Suspense>
        )
        : view === 'lists'
        ? <Suspense key="lists" fallback={<SkeletonTab />}><LazyListsView onOpenDetail={openDetail} /></Suspense>
        : view === 'stats'
        ? <Suspense key="stats" fallback={<SkeletonTab />}><LazyMediaStats onOpenDetail={openDetail} /></Suspense>
        : <PageBoard sections={shown} layout={MEDIA_BOARD} stackGap="gap-5" stackClassName="stagger-in" />}
    </PageContainer>
  )
}
