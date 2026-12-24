import { Suspense, useCallback, useMemo, useState, type ReactNode } from 'react'
import { preconnect } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { MediaHeroArt } from '../components/MediaHeroArt'
import { MediaSearch } from '../components/MediaSearch'
import { MediaSearchResults } from '../components/MediaSearchResults'
import { MediaTypePills } from '../components/MediaTypePills'
import { useSearchTitles } from '../hooks/useTMDB'
import { useMediaSearchSession } from '../hooks/useMediaSearchSession'
import { DiscoveryTabs } from '../components/DiscoveryTabs'
import { WhatToWatchButton } from '../components/WhatToWatchButton'
import { ReleaseCalendar } from '../components/ReleaseCalendar'
import { BookmarkedList } from '../components/BookmarkedList'
import { useBookmarkedCardShown } from '../bookmarks/useBookmarks'
import { useNoticeTitleLanding } from '../../notifications/hooks/useNoticeLanding'
import { ListsView } from '../components/ListsView'
import { LazyLibraryView, MEDIA_PARTS } from '../components/mediaParts'
import { MediaStatsView } from '../components/stats/MediaStatsView'
import { ContinueWatching } from '../components/ContinueWatching'
import { libraryItems } from '../libraryModel'
import { withoutPlace } from '../libraryPlace'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useMovies } from '../hooks/useMovies'
import { useTVSeries } from '../hooks/useTVSeries'
import { useLibraryPlace } from '../hooks/useLibraryPlace'
import { useCinemaMovieIds } from '../hooks/useLibraryIndex'
import { useEntityModal } from '../../../shared/modals'
import { PageBoard, PageContainer, PageHeader, SegmentedControl, SkeletonTab } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { IMAGE_HOST } from '../../../integrations/tmdb/client'
import { MEDIA_BOARD, type MediaSection } from '../mediaBoard'
import type { MediaType, OpenMediaDetail } from '../types'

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
  const [params, setParams] = useSearchParams()
  const viewParam = params.get('view')
  // ?view=year is the old address of Stats.
  const view: View = viewParam === 'library' || viewParam === 'lists' ? viewParam : viewParam === 'stats' || viewParam === 'year' ? 'stats' : 'overview'
  // The library's own type is part of its place (the address); the overview's is the page's, and follows it.
  const [overviewType, setOverviewType] = useState<MediaType>('movie')
  const [place, setPlace] = useLibraryPlace(view === 'library')
  const mediaType = view === 'library' ? place.type : overviewType
  const modal = useEntityModal()
  // A push about a film or show (218's media alerts) opens its popup here.
  useNoticeTitleLanding()
  useIdlePreload(MEDIA_PARTS)

  const search = useMediaSearchSession()
  const searching = view === 'overview' && search.inSearch
  // Each type's result count rides on the type switch (the results read the same queries).
  const searchedMovies = useSearchTitles('movie', searching && !search.pending ? search.settled : '')
  const searchedTv = useSearchTitles('tv', searching && !search.pending ? search.settled : '')
  const countOf = (r: typeof searchedMovies) => {
    const n = r.data?.pages[0]?.total
    return r.isError ? '!' : n == null ? '…' : n.toLocaleString('en-GB')
  }
  const searchCounts = searching && !search.pending && search.settled.trim()
    ? { movie: countOf(searchedMovies), tv: countOf(searchedTv) }
    : undefined

  // Each view is a step in the address, so Back returns to the one before. The library opens whole, on the type the
  // overview shows, and leaves nothing of its own behind (useLibraryPlace keeps ?status=, its filters … while it is open).
  // Overview while searching leaves the search (one Back), like ✕.
  const setView = (v: View) => {
    if (v === 'overview' && search.inSearch) { search.leave(); return }
    if (view === 'library') setOverviewType(place.type)
    setParams(p => {
      const next = withoutPlace(p)
      next.delete('q')
      if (v === 'overview') next.delete('view'); else next.set('view', v)
      if (v === 'library' && mediaType === 'tv') next.set('kind', 'tv')
      return next
    })
  }

  const movies = useMovies(), tv = useTVSeries()
  const { data: movieEntries = NONE, isLoading: moviesLoading } = movies
  const { data: tvEntries = NONE, isLoading: tvLoading } = tv
  const ofType = mediaType === 'movie' ? movies : tv

  const openDetail: OpenMediaDetail = useCallback((tmdbId, mediaType, sequence) => modal.open({ kind: 'media', tmdbId, mediaType, sequence }), [modal])
  const typePills = (counts?: Partial<Record<MediaType, string>>) => <MediaTypePills value={overviewType} onChange={setOverviewType} counts={counts} />
  const isPhone = useBreakpoint() === 'phone'

  const libraryLoading = moviesLoading || tvLoading
  const cinema = useCinemaMovieIds()
  const items = useMemo(() => libraryItems(mediaType === 'movie' ? 'movies' : 'tv', movieEntries, tvEntries, todayStr(), cinema), [mediaType, movieEntries, tvEntries, cinema])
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
        <section className="card p-3 sm:p-4">
          {/* One row from the tablet up; on a phone the type switch wraps under the box. */}
          <div className="flex flex-wrap items-center gap-2">
            <MediaSearch value={search.text} onChange={search.change} onClear={search.leave} active={searching} />
            {typePills(searchCounts)}
            <WhatToWatchButton movieEntries={movieEntries} tvEntries={tvEntries} onOpenDetail={openDetail} />
          </div>
        </section>
        {!searching && <ContinueWatching posters={posters} onOpenDetail={openDetail} />}
        {!searching && <ReleaseCalendar movieEntries={movieEntries} tvEntries={tvEntries} onOpenDetail={openDetail} loading={libraryLoading} />}
      </div>
    ),
    // The films bookmarked for the weekly report: only while there are some (hidden while searching, like Coming soon).
    bookmarks: searching || !bookmarksShown ? null : <div className="max-w-[56rem]"><BookmarkedList onOpenDetail={openDetail} /></div>,
    discovery: <DiscoveryTabs mediaType={mediaType} onOpenDetail={openDetail} />,
  }
  // While searching, the results take Discover's place (the search card stays
  // mounted, so typing keeps focus).
  const shown: Record<MediaSection, ReactNode> = searching
    ? {
        ...sections,
        discovery: <MediaSearchResults query={search.settled} pending={search.pending} mediaType={mediaType} onOpenDetail={openDetail} onClear={search.leave} />,
      }
    : sections

  return (
    <PageContainer>
      {/* One control in the header (with the film strip behind it, the page's
          header art); the Movies | TV switch sits with what it scopes (the
          search card, the Library view). */}
      <PageHeader title="Media" art={<MediaHeroArt />}>
        <SegmentedControl<View>
          value={view}
          onChange={setView}
          fullWidth={isPhone}
          options={[{ value: 'overview', label: 'Overview' }, { value: 'library', label: 'Library' }, { value: 'lists', label: 'Lists' }, { value: 'stats', label: 'Stats' }]}
        />
      </PageHeader>

      {view === 'library'
        ? (
          <Suspense fallback={<SkeletonTab />}>
            <LazyLibraryView items={items} loading={ofType.isLoading} error={ofType.error} onRetry={() => { void ofType.refetch() }} place={place} onPlace={setPlace} onOpenDetail={openDetail} />
          </Suspense>
        )
        : view === 'lists'
        ? <ListsView onOpenDetail={openDetail} />
        : view === 'stats'
        ? <MediaStatsView onOpenDetail={openDetail} />
        : <PageBoard sections={shown} layout={MEDIA_BOARD} stackGap="gap-5" stackClassName="stagger-in" />}
    </PageContainer>
  )
}
