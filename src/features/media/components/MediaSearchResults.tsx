import { useEffect, useMemo, useState } from 'react'
import { SearchX, SlidersHorizontal } from 'lucide-react'
import { Button, EmptyState } from '../../../shared/ui'
import { useGenres } from '../hooks/useDiscover'
import { NO_SEARCH_FILTERS, applySearchFilters, searchFilterCount, type SearchFilters, type SearchSort } from '../searchFilters'
import { useSearchTitles } from '../hooks/useTMDB'
import { useInYourLibrary } from '../hooks/useInYourLibrary'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { libraryKey } from '../listModel'
import { quoted } from '../mediaSearchRules'
import { InYourLibrary } from './InYourLibrary'
import { PeopleRow } from './PeopleRow'
import { POSTER_GRID, PosterTile } from './PosterTile'
import { SkeletonGrid } from './DiscoverFilters'
import type { MediaType, OpenMediaDetail, TMDBSearchMovie, TMDBSearchTV } from '../types'
import { Select } from '../../../shared/components/Select'

interface Props {
  /** The words in the box, ahead of the settled query while typing. */
  words: string
  /** The settled (debounced) query. */
  query: string
  /** Typing has not settled yet (or the box is empty): show placeholders. */
  pending?: boolean
  mediaType: MediaType
  onOpenDetail: OpenMediaDetail
  onClear: () => void
  /** The other type, with the same words. */
  onType: (type: MediaType) => void
  /** The library, with the same words. */
  onLibrary: () => void
}

const SELECT = 'input w-auto min-h-[36px] shrink-0 py-0 pl-2.5 pr-7 text-meta [@media(pointer:coarse)]:min-h-[44px]'
const YEARS = [2025, 2020, 2010, 2000, 1990, 1980]
const num = (v: string) => (v === '' ? null : Number(v))

const isMovie = (r: TMDBSearchMovie | TMDBSearchTV): r is TMDBSearchMovie => 'title' in r

/**
 * Search results in place of the overview: a poster grid with your library
 * status on each cover. A title opens as a popup over this screen, so closing
 * it (or Back) lands right here at the same scroll position. Both types are
 * searched, so the other type's count is one tap away.
 */
export function MediaSearchResults({ words, query, pending, mediaType, onOpenDetail, onClear, onType, onLibrary }: Props) {
  const q = query.trim()
  const movies = useSearchTitles('movie', q)
  const tv = useSearchTitles('tv', q)
  const index = useLibraryIndex()
  const { data: genres = [] } = useGenres(mediaType)
  const [filters, setFilters] = useState<SearchFilters>(NO_SEARCH_FILTERS)
  const set = (p: Partial<SearchFilters>) => setFilters(f => ({ ...f, ...p }))
  const active = mediaType === 'movie' ? movies : tv
  const other = mediaType === 'movie' ? tv : movies
  const hits = useMemo(() => {
    const seen = new Set<number>()
    return (active.data?.pages ?? []).flatMap(p => p.results)
      .filter(h => (seen.has(h.id) ? false : (seen.add(h.id), true)))
      .map(h => ({ ...h, date: (isMovie(h) ? h.release_date : h.first_air_date) || null, rating: h.vote_average, votes: h.vote_count ?? 0, genres: h.genre_ids ?? [] }))
  }, [active.data])
  const mine = useInYourLibrary(words, mediaType)
  // A title stands once: in the row of your own, or in the grid.
  const inRow = new Set(filters.notInLibrary ? [] : mine.strip.map(i => i.tmdbId))
  const unique = applySearchFilters(hits, filters, id => index.has(libraryKey(mediaType, id))).filter(h => !inRow.has(h.id))
  const filterCount = searchFilterCount(filters)
  const narrowed = filterCount > 0
  const [showFilters, setShowFilters] = useState(false)
  const sequence = unique.map(h => ({ tmdbId: h.id, mediaType }))
  const total = (r: typeof movies) => r.data?.pages[0]?.total
  const left = (total(active) ?? 0) - hits.length

  // Filters run over loaded pages: when they leave too few, load a few more by themselves.
  const loaded = active.data?.pages.length ?? 0
  useEffect(() => {
    if (unique.length < (narrowed ? 12 : 1) && active.hasNextPage && !active.isFetchingNextPage && loaded < 6) void active.fetchNextPage()
  }, [narrowed, unique.length, active, loaded])

  const yours = !filters.notInLibrary && <InYourLibrary {...mine} type={mediaType} onLibrary={onLibrary} onOpenDetail={onOpenDetail} />
  const named = useMemo(() => [movies.data, tv.data].flatMap(d => d?.pages[0]?.results ?? []).map(h => ({ title: isMovie(h) ? h.title : h.name, votes: h.vote_count ?? 0 })), [movies.data, tv.data])
  const people = <PeopleRow words={words} query={q} titles={named} />
  const elsewhere = total(other) ?? 0, otherName = mediaType === 'movie' ? 'TV' : 'Movies'
  const otherType = <Button variant="primary" tip={`${otherName} — ${elsewhere.toLocaleString('en-GB')} found there`} onClick={() => onType(mediaType === 'movie' ? 'tv' : 'movie')}>{otherName} · {elsewhere.toLocaleString('en-GB')}</Button>

  if (pending || !q) {
    return <section aria-label="Search results" className="card @container p-3 sm:p-5">{people}{yours}<SkeletonGrid count={9} /></section>
  }

  return (
    <section aria-label="Search results" className="card @container p-3 sm:p-5">
      {people}
      <h2 className="sr-only">Results for {q}</h2>
      {yours}
      {/* The type (with each type's count) is the switch beside the search box.
          Sort is always on screen; the filters open under it, like Discover's. */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Select aria-label="Sort" className={SELECT} value={filters.sort} onChange={e => set({ sort: e.target.value as SearchSort })}>
          <option value="relevance">Best match</option>
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="rating">Best rated</option>
        </Select>
        <Button size="sm" variant={narrowed ? 'primary' : 'secondary'} icon={<SlidersHorizontal />} aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}>
          Filters{narrowed ? ` · ${filterCount}` : ''}
        </Button>
        {narrowed && (
          <button type="button" onClick={() => setFilters(f => ({ ...NO_SEARCH_FILTERS, sort: f.sort }))}
            className="min-h-[44px] shrink-0 px-2 text-meta font-semibold text-accent-600 sm:min-h-[36px]">Clear</button>
        )}
      </div>
      {showFilters && (
        <div role="group" aria-label="Filters" className="mb-3 flex flex-wrap items-center gap-1.5">
          <Select aria-label="Genre" className={`${SELECT} max-w-[11rem]`} value={filters.genre ?? ''} onChange={e => set({ genre: num(e.target.value) })}>
            <option value="">Genre</option>
            {genres.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
          <Select aria-label="Released from" className={SELECT} value={filters.fromYear ?? ''} onChange={e => set({ fromYear: num(e.target.value) })}>
            <option value="">Year</option>
            {YEARS.map(y => <option key={y} value={y}>{y}+</option>)}
          </Select>
          <Select aria-label="TMDB score" className={SELECT} value={filters.minRating ?? ''} onChange={e => set({ minRating: num(e.target.value) })}>
            <option value="">Score</option>
            {[6, 7, 8].map(r => <option key={r} value={r}>{r}+</option>)}
          </Select>
          <button type="button" aria-pressed={filters.notInLibrary} onClick={() => set({ notInLibrary: !filters.notInLibrary })}
            title="Not in the library" className="pill-tab min-h-[36px] shrink-0 border border-line aria-pressed:border-transparent">Not mine</button>
        </div>
      )}

      {active.isLoading ? (
        <SkeletonGrid count={9} />
      ) : active.isError ? (
        <p className="text-body text-fg-muted">
          Couldn't search. {(active.error as Error)?.message}{' '}
          <button type="button" className="font-semibold text-accent-600" onClick={() => { void active.refetch() }}>Try again</button>
        </p>
      ) : unique.length === 0 && active.isFetchingNextPage ? (
        <SkeletonGrid count={3} />
      ) : unique.length === 0 && !narrowed && inRow.size > 0 ? (
        <p className="flex min-h-[44px] flex-wrap items-center gap-x-3 text-body text-fg-muted">Nothing else found{elsewhere > 0 && otherType}</p>
      ) : unique.length === 0 ? (
        <EmptyState icon={<SearchX />} title={`No ${mediaType === 'movie' ? 'movies' : 'TV series'} found`}
          description={narrowed ? 'Nothing matches these filters.' : elsewhere > 0 ? `${quoted(q)} is found under ${otherName}.` : 'Try another spelling or fewer words.'}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {!narrowed && elsewhere > 0 && otherType}
              <Button onClick={onClear}>Clear search</Button>
            </div>
          )} />
      ) : (
        <>
          <ul className={`${POSTER_GRID} transition-opacity ${active.isPlaceholderData ? 'opacity-60' : ''}`}>
            {unique.map(h => {
              const lib = index.get(libraryKey(mediaType, h.id))
              return (
                <li key={h.id} className="min-w-0">
                  <PosterTile
                    posterPath={h.poster_path}
                    title={isMovie(h) ? h.title : h.name}
                    meta={[h.date?.slice(0, 4), h.vote_average > 0 ? `TMDB ${h.vote_average.toFixed(1)}` : null].filter(Boolean).join(' · ') || undefined}
                    language={h.original_language}
                    bucket={lib?.bucket} rewatch={lib?.rewatch}
                    rt={lib?.rt}
                    favorite={lib?.favorite}
                    cinema={lib?.cinema}
                    bookmark={isMovie(h) ? { tmdbId: h.id, title: h.title, posterPath: h.poster_path, releaseDate: h.date } : null}
                    onOpen={() => onOpenDetail(h.id, mediaType, sequence)}
                  />
                </li>
              )
            })}
          </ul>
          {active.hasNextPage && (
            <div className="mt-3 flex justify-center">
              <Button onClick={() => { void active.fetchNextPage() }} loading={active.isFetchingNextPage}>
                {left > 0 ? `More · ${left.toLocaleString('en-GB')}` : 'Show more'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
