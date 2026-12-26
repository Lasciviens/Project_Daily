import { useEffect, useRef, useState } from 'react'
import { SearchX } from 'lucide-react'
import { Button, EmptyLine, EmptyState, ShowMore } from '../../../shared/ui'
import { FailedRead } from '../../../shared/components/FailedRead'
import { FilterSheet } from '../../../shared/components/FilterSheet'
import { FiltersButton, SortPick, type SortChoice } from '../../../shared/components/ListBar'
import { useGenreChoices } from '../hooks/useTypeChoices'
import { NO_SEARCH_FILTERS, applySearchFilters, searchFilterCount, type SearchFilters, type SearchSort } from '../searchFilters'
import { useSearchHits } from '../hooks/useSearchHits'
import { useInYourLibrary } from '../hooks/useInYourLibrary'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { libraryKey } from '../listModel'
import { quoted } from '../mediaSearchRules'
import { TYPE_NAME, TYPE_NOUN, kindMark, typesOf } from '../typePick'
import { InYourLibrary } from './InYourLibrary'
import { PeopleRow } from './PeopleRow'
import { POSTER_GRID, PosterTile } from './PosterTile'
import { SkeletonGrid, TitleChips } from './DiscoverFilters'
import { MixedLine } from './MixedLine'
import { TypeMissing } from './TypeMissing'
import type { OpenMediaDetail, TypePick } from '../types'
import { num } from '../../../shared/utils/number'

interface Props {
  /** The words in the box, ahead of the settled query while typing. */
  words: string
  /** The settled (debounced) query. */
  query: string
  /** Typing has not settled yet (or the box is empty): show placeholders. */
  pending?: boolean
  type: TypePick
  onOpenDetail: OpenMediaDetail
  onClear: () => void
  /** The other type, with the same words. */
  onType: (type: TypePick) => void
  /** The library, with the same words. */
  onLibrary: () => void
}

const SORTS: readonly SortChoice<SearchSort>[] = [
  { value: 'relevance', label: 'Best match' }, { value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, { value: 'rating', label: 'Best rated' },
]

/**
 * Search results in place of the overview: a poster grid with your library
 * status on each cover. A title opens as a popup over this screen, so closing
 * it (or Back) lands right here at the same scroll position. Both types are
 * searched, so the other type's count is one tap away; on All they are one
 * list, best match first (bothLists.ts).
 */
export function MediaSearchResults({ words, query, pending, type, onOpenDetail, onClear, onType, onLibrary }: Props) {
  const q = query.trim()
  const index = useLibraryIndex()
  const genres = useGenreChoices(type)
  const [picked, setFilters] = useState<SearchFilters>(NO_SEARCH_FILTERS)
  const set = (p: Partial<SearchFilters>) => setFilters(f => ({ ...f, ...p }))
  // A genre only the other type has is set aside, and is back with that type.
  const filters = genres.some(g => g.name === picked.genre) ? picked : { ...picked, genre: null }
  const active = useSearchHits(q, type, genres)
  const { hits, total } = active
  const mine = useInYourLibrary(words, type)
  // A title stands once: in the row of your own, or in the grid.
  const inRow = new Set(filters.notInLibrary ? [] : mine.strip.map(i => libraryKey(i.mediaType, i.tmdbId)))
  const unique = applySearchFilters(hits, filters, h => index.has(libraryKey(h.type, h.id))).filter(h => !inRow.has(libraryKey(h.type, h.id)))
  const filterCount = searchFilterCount(filters)
  const narrowed = filterCount > 0
  const [showFilters, setShowFilters] = useState(false)
  const clearFilters = () => setFilters(f => ({ ...NO_SEARCH_FILTERS, sort: f.sort }))
  const sequence = unique.map(h => ({ tmdbId: h.id, mediaType: h.type }))
  const left = typesOf(type).reduce((n, t) => n + total(t), 0) - hits.length

  // Filters run over loaded pages: when they leave too few, load a few more by themselves.
  const { isFetching, fetchMore } = active
  const short = unique.length < (narrowed ? 12 : 1) && active.hasNextPage && !active.isError && active.missing.length === 0 && active.asked < 6
  const further = useRef(fetchMore)
  useEffect(() => { further.current = fetchMore })
  useEffect(() => {
    if (short && !isFetching) further.current()
  }, [short, isFetching])

  const yours = !filters.notInLibrary && <InYourLibrary {...mine} type={type} onLibrary={onLibrary} onOpenDetail={onOpenDetail} />
  const people = <PeopleRow words={words} query={q} titles={active.named} />
  // On one type, the other one: where the same words found something too.
  const other = type === 'all' ? null : type === 'movie' ? 'tv' : 'movie'
  const elsewhere = other ? total(other) : 0
  const otherType = other && elsewhere > 0 && <Button variant="primary" tip={`${TYPE_NAME[other]} — ${num(elsewhere)} found there`} onClick={() => onType(other)}>{TYPE_NAME[other]} · {num(elsewhere)}</Button>

  if (pending || !q) {
    return <section aria-label="Search results" className="card @container p-4 sm:p-5">{people}{yours}<SkeletonGrid count={9} /></section>
  }

  return (
    <section aria-label="Search results" className="card @container p-4 sm:p-5">
      {people}
      <h2 className="sr-only">Results for {q}</h2>
      {yours}
      {/* The type (with each type's count) is the switch beside the search box.
          The order and the filters stand as over Discover's lists. */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <SortPick value={filters.sort} options={SORTS} onChange={sort => set({ sort })} />
        <FiltersButton picked={filterCount} label={narrowed ? `Filters (${filterCount} on)` : 'Filters'} onClick={() => setShowFilters(true)} />
      </div>
      {showFilters && (
        <FilterSheet picked={narrowed} resetTip="Reset every filter" onReset={clearFilters} onClose={() => setShowFilters(false)}>
          <TitleChips genres={genres} picks={filters} onChange={set} />
        </FilterSheet>
      )}

      {!active.isLoading && active.missing.map(t => <TypeMissing key={t} type={t} onRetry={active.retry} />)}
      {active.isLoading ? (
        <SkeletonGrid count={9} />
      ) : active.isError ? (
        <FailedRead what="the results" error={active.error} where="Media → search" onRetry={active.refetch} retrying={active.isFetching} />
      ) : unique.length === 0 && active.isFetchingNextPage ? (
        <SkeletonGrid count={3} />
      ) : unique.length === 0 && !narrowed && inRow.size > 0 ? (
        <EmptyLine action={otherType}>Nothing else found.</EmptyLine>
      ) : unique.length === 0 ? (
        <EmptyState bordered icon={<SearchX />} title={`No ${type === 'all' ? 'movies or shows' : TYPE_NOUN[type]} match`}
          description={narrowed ? undefined : other && elsewhere > 0 ? `${quoted(q)} is found under ${TYPE_NAME[other]}.` : 'Try another spelling or fewer words.'}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {!narrowed && otherType}
              {narrowed ? <Button tip="Clear every filter" onClick={clearFilters}>Clear</Button> : <Button tip="Clear the search" onClick={onClear}>Clear</Button>}
            </div>
          )} />
      ) : (
        <>
          <ul className={`${POSTER_GRID} transition-opacity ${active.isPlaceholderData ? 'opacity-60' : ''}`}>
            {unique.map(h => {
              const lib = index.get(libraryKey(h.type, h.id))
              const year = h.date?.slice(0, 4), score = h.rating > 0 ? `TMDB ${h.rating.toFixed(1)}` : null
              return (
                <li key={`${h.type}:${h.id}`} className="min-w-0">
                  <PosterTile
                    posterPath={h.posterPath}
                    title={h.title}
                    meta={type === 'all' ? <MixedLine parts={[kindMark(h.type, true), year, score]} /> : [year, score].filter(Boolean).join(' · ') || undefined}
                    language={h.language}
                    bucket={lib?.bucket} rewatch={lib?.rewatch}
                    rt={lib?.rt}
                    favorite={lib?.favorite}
                    cinema={lib?.cinema}
                    bookmark={h.type === 'movie' ? { tmdbId: h.id, title: h.title, posterPath: h.posterPath, releaseDate: h.date } : null}
                    onOpen={() => onOpenDetail(h.id, h.type, sequence)}
                  />
                </li>
              )
            })}
          </ul>
          {active.hasNextPage && (
            <div className="mt-3 flex justify-center">
              <ShowMore onMore={active.fetchMore} left={left > 0 ? left : undefined} what="results" loading={active.isFetchingNextPage} />
            </div>
          )}
        </>
      )}
    </section>
  )
}
