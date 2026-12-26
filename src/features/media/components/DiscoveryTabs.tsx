import { useEffect, useMemo, useRef, useState } from 'react'
import { useScrollEdges } from '../../../shared/hooks/useScrollEdges'
import { ChevronRight } from 'lucide-react'
import { Button, EmptyLine, IconButton, RefreshButton, SegmentedControl, ShowMore } from '../../../shared/ui'
import { FailedRead } from '../../../shared/components/FailedRead'
import { FiltersButton, SortPick, type SortChoice } from '../../../shared/components/ListBar'
import { useDiscoverTitles } from '../hooks/useDiscoverTitles'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { useMediaPrefs } from '../mediaPrefsStore'
import { libraryKey } from '../listModel'
import { ignoredFilters, isTrending, type DiscoverSort, type DiscoverTab } from '../discoverModel'
import { NO_PICKS, clearedPicks, pickCount, tabsOf, type DiscoverPicks } from '../discoverPicks'
import { kindMark } from '../typePick'
import { DiscoverFilterSheet, ServicesPicker, SkeletonGrid } from './DiscoverFilters'
import type { OpenMediaDetail, TypePick } from '../types'
import { DISCOVER_GRID, PosterTile } from './PosterTile'
import { MixedLine } from './MixedLine'
import { TypeMissing } from './TypeMissing'
import { formatDate } from '../../../shared/utils/dateFormat'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { TabTrack } from '../../../shared/components/TabTrack'

// Up to 6 steps (240 titles) fetched by themselves while too few match.
const AUTO_STEPS = 6

/** 1.2k, 34k — how many people the TMDB score comes from. */
const votes = (n?: number) => (!n ? '' : n >= 1000 ? `(${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k)` : `(${n})`)

/** Each list has an order of its own until one is picked. */
const SORTS: readonly SortChoice<'list' | DiscoverSort>[] = [
  { value: 'list', label: 'List order' }, { value: 'popularity', label: 'Popular' }, { value: 'rating', label: 'Best rated' }, { value: 'newest', label: 'Newest' },
]

interface Props {
  type: TypePick
  onOpenDetail: OpenMediaDetail
}

/**
 * Discover: trending, popular, top rated, in cinemas / on the air, upcoming,
 * Norway and your streaming services — filtered by genre, year and score,
 * 40 more of each type per "More", each cover with its library status. On
 * All the films and the shows stand in turns.
 */
export function DiscoveryTabs({ type, onOpenDetail }: Props) {
  const [tab, setTab] = useState<DiscoverTab>('popular')
  const [picked, setFilters] = useState<DiscoverPicks>(NO_PICKS)
  const [showFilters, setShowFilters] = useState(false)
  const [editingServices, setEditingServices] = useState(false)
  const { services, hideGenres, hideLanguages, setHidden } = useMediaPrefs()
  // Hidden genres and languages are kept on this device (per type for genres).
  const filters = useMemo<DiscoverPicks>(() => ({ ...picked, hideGenres, hideLanguages }), [picked, hideGenres, hideLanguages])
  const changeFilters = (f: DiscoverPicks) => { setFilters(f); setHidden(f.hideGenres, f.hideLanguages) }
  const index = useLibraryIndex()
  // Films and shows have genres of their own: switching type drops the genre filter.
  const [filtersFor, setFiltersFor] = useState(type)
  if (filtersFor !== type) { setFiltersFor(type); setFilters(f => ({ ...f, genre: null })) }

  // Today / This week share one "Trending" pill (a toggle under it).
  const tabs = tabsOf(type)
  const current = tab === 'week' || tabs.some(t => t.key === tab) ? tab : 'popular'
  const picking = current === 'services' && (editingServices || services.length === 0)
  const list = useDiscoverTitles(type, current, filters, services, !picking)
  const { items } = list
  const sequence = useMemo(() => items.map(x => ({ tmdbId: x.id, mediaType: x.type })), [items])
  const count = pickCount({ ...filters, sort: null }, type, current)
  const ignored = ignoredFilters(current, filters)
  // The tab row scrolls sideways on a phone; a › button says more lists sit beyond the edge.
  const tabsRef = useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(tabsRef)
  // Filters applied here (hidden languages, trending's genre/score…) can empty
  // a whole step; look a few steps further before saying nothing matches.
  const { isFetching, fetchMore } = list
  const lookingFurther = !picking && list.hasNextPage && !list.isError && list.missing.length === 0 && items.length < 12 && list.asked > 0 && list.asked < AUTO_STEPS
  const further = useRef(fetchMore)
  useEffect(() => { further.current = fetchMore })
  useEffect(() => {
    if (lookingFurther && !isFetching) further.current()
  }, [lookingFurther, isFetching])

  return (
    <section className="@container">
      <div className="mb-3 flex flex-col gap-2 @[64rem]:flex-row @[64rem]:items-center">
        <div className="flex min-w-0 items-center gap-2">
          <TabTrack ref={tabsRef} role="tablist" aria-label="Discover">
            {tabs.map(t => {
              const on = t.key === 'today' ? isTrending(current) : current === t.key
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key === 'today' && isTrending(current) ? current : t.key)} className="pill-tab press-feedback shrink-0">
                  {t.key === 'today' ? 'Trending' : t.label}
                </button>
              )
            })}
          </TabTrack>
          {edges.right && (
            <IconButton label="More lists" onClick={() => tabsRef.current?.scrollBy({ left: tabsRef.current.clientWidth * 0.7, behavior: 'smooth' })}>
              <ChevronRight />
            </IconButton>
          )}
        </div>
        {/* The list's own choice: which days trend, else its order (Trending has none to pick). The same height on every list. */}
        <div className="flex shrink-0 items-center gap-2 @[64rem]:ml-auto">
          {isTrending(current)
            ? <SegmentedControl<DiscoverTab> value={current} onChange={setTab} options={[{ value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }]} />
            : <SortPick value={filters.sort ?? 'list'} options={SORTS} onChange={by => changeFilters({ ...filters, sort: by === 'list' ? null : by })} />}
          <span className="flex-1" />
          <FiltersButton picked={count} label={count ? `Filters (${count} on)` : 'Filters'} onClick={() => setShowFilters(true)} />
          <RefreshButton what="this list" onClick={list.refetch} busy={list.isFetching} />
        </div>
      </div>
      {showFilters && <DiscoverFilterSheet type={type} filters={filters} onChange={changeFilters} onClose={() => setShowFilters(false)} />}
      {ignored.length > 0 && <p className="mb-2 text-meta text-fg-muted">This list ignores: {ignored.join(', ')}.</p>}

      {current === 'services' && !picking && (
        <p className="mb-2 text-meta text-fg-muted">
          On your services · <button type="button" className="font-semibold text-accent-600" onClick={() => setEditingServices(true)}>Edit services</button>
          {' '}<span className="text-micro text-fg-faint">· {JUSTWATCH_CREDIT}</span>
        </p>
      )}

      {picking ? (
        <ServicesPicker type={type} onDone={() => setEditingServices(false)} />
      ) : list.isLoading ? (
        <SkeletonGrid />
      ) : list.isError ? (
        <FailedRead what="this list" error={list.error} where="Media → Discover" onRetry={list.refetch} retrying={list.isFetching} />
      ) : (
        <>
          {list.missing.map(t => <TypeMissing key={t} type={t} onRetry={list.retry} />)}
          {items.length === 0 ? (
            lookingFurther || list.isFetchingNextPage ? <SkeletonGrid count={6} />
              : <EmptyLine action={count > 0 && <Button size="sm" tip="Clear every filter" onClick={() => changeFilters({ ...clearedPicks(filters, type), sort: filters.sort })}>Clear</Button>}>
                  {list.hasNextPage ? `No titles match in the first ${list.looked}` : 'No titles match'}
                </EmptyLine>
          ) : (
          <ul className={DISCOVER_GRID}>
            {items.map(item => {
              const film = item.type === 'movie', lib = index.get(libraryKey(item.type, item.id))
              const date = film ? item.release_date : item.first_air_date
              const when = current === 'upcoming' && date ? formatDate(date) : date?.slice(0, 4)
              const score = item.vote_average > 0 ? `TMDB ${item.vote_average.toFixed(1)}` : null, by = score && votes(item.vote_count)
              return (
                <li key={`${item.type}:${item.id}`} className="min-w-0">
                  <PosterTile
                    posterPath={item.poster_path}
                    title={film ? item.title : item.name}
                    meta={list.mixed
                      ? <MixedLine parts={[kindMark(item.type, true), when, score, by]} />
                      : [when, [score, by].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || undefined}
                    language={item.original_language}
                    bucket={lib?.bucket} rewatch={lib?.rewatch}
                    rt={lib?.rt}
                    favorite={lib?.favorite}
                    cinema={lib?.cinema}
                    bookmark={film ? { tmdbId: item.id, title: item.title, posterPath: item.poster_path, releaseDate: item.release_date } : null}
                    onOpen={() => onOpenDetail(item.id, item.type, sequence)}
                  />
                </li>
              )
            })}
          </ul>
          )}
          {list.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <ShowMore onMore={list.fetchMore} what="titles" loading={list.isFetchingNextPage} />
            </div>
          )}
        </>
      )}
    </section>
  )
}
