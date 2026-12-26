import { useEffect, useRef, useState } from 'react'
import { SearchX, SlidersHorizontal } from 'lucide-react'
import { Button, EmptyState } from '../../../shared/ui'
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
import { SkeletonGrid } from './DiscoverFilters'
import { MixedLine } from './MixedLine'
import { TypeMissing } from './TypeMissing'
import type { OpenMediaDetail, TypePick } from '../types'
import { Select } from '../../../shared/components/Select'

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

const SELECT = 'input w-auto min-h-[36px] shrink-0 py-0 pl-2.5 pr-7 text-meta [@media(pointer:coarse)]:min-h-[44px]'
const YEARS = [2025, 2020, 2010, 2000, 1990, 1980]
const num = (v: string) => (v === '' ? null : Number(v))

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
  const otherType = other && elsewhere > 0 && <Button variant="primary" tip={`${TYPE_NAME[other]} — ${elsewhere.toLocaleString('en-GB')} found there`} onClick={() => onType(other)}>{TYPE_NAME[other]} · {elsewhere.toLocaleString('en-GB')}</Button>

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
          <Select aria-label="Genre" className={`${SELECT} max-w-[11rem]`} value={filters.genre ?? ''} onChange={e => set({ genre: e.target.value || null })}>
            <option value="">Genre</option>
            {genres.map(g => <option key={g.name} value={g.name}>{g.name}</option>)}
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

      {!active.isLoading && active.missing.map(t => <TypeMissing key={t} type={t} onRetry={active.retry} />)}
      {active.isLoading ? (
        <SkeletonGrid count={9} />
      ) : active.isError ? (
        <p className="text-body text-fg-muted">
          Couldn't search. {(active.error as Error)?.message}{' '}
          <button type="button" className="font-semibold text-accent-600" onClick={active.refetch}>Try again</button>
        </p>
      ) : unique.length === 0 && active.isFetchingNextPage ? (
        <SkeletonGrid count={3} />
      ) : unique.length === 0 && !narrowed && inRow.size > 0 ? (
        <p className="flex min-h-[44px] flex-wrap items-center gap-x-3 text-body text-fg-muted">Nothing else found{otherType}</p>
      ) : unique.length === 0 ? (
        <EmptyState icon={<SearchX />} title={`No ${type === 'all' ? 'movies or shows' : TYPE_NOUN[type]} found`}
          description={narrowed ? 'Nothing matches these filters.' : other && elsewhere > 0 ? `${quoted(q)} is found under ${TYPE_NAME[other]}.` : 'Try another spelling or fewer words.'}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {!narrowed && otherType}
              <Button onClick={onClear}>Clear search</Button>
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
              <Button onClick={active.fetchMore} loading={active.isFetchingNextPage}>
                {left > 0 ? `More · ${left.toLocaleString('en-GB')}` : 'Show more'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
