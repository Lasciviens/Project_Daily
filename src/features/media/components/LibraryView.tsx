import { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { ErrorNotice } from '../../../shared/components/ErrorNotice'
import { ListPageProvider, useListPage } from '../../../shared/list/listPage'
import { pickRandom } from '../../../shared/list/pickRandom'
import { useRandomKey } from '../../../shared/list/useRandomKey'
import { useScreenScroll } from '../../../shared/list/useScreenScroll'
import { Button, EmptyState } from '../../../shared/ui'
import { useWatchServices } from '../hooks/useWatchServices'
import { ON_MINE, applyFilters, chipLabel, filterCount, livePicks, toggleFilter, uncheckedCount } from '../libraryFilters'
import { bucketCounts, searchLibrary, sortLibrary, type LibraryItem } from '../libraryModel'
import { FILTER_KINDS, NO_LIBRARY_FILTERS, sortOf, type FilterKind, type LibraryFilters, type LibraryPlace } from '../libraryPlace'
import type { OpenMediaDetail } from '../types'
import { withServices } from '../watchServices'
import { LibraryBar } from './LibraryBar'
import { LibraryGrid, LibraryGridSkeleton } from './LibraryGrid'
import { LazyLibraryFilters } from './mediaParts'

const n = (x: number) => x.toLocaleString('en-GB')

/** What is picked, over the covers: how many titles are left, each pick to take off, and Clear. */
function PickedLine({ filters, shown, total, unchecked, onToggle, onClear }: {
  filters: LibraryFilters; shown: number; total: number
  /** Titles nobody has looked up yet, while a service is picked and applied. */
  unchecked: number | null
  onToggle: (kind: FilterKind, value: string) => void; onClear: () => void
}) {
  const picks = FILTER_KINDS.flatMap(kind => filters[kind].map(value => ({ kind, value, label: chipLabel(kind, value) })))
  return (
    <div className="flex flex-col gap-1 text-meta text-fg-muted">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 tabular-nums" aria-live="polite">{n(shown)} of {n(total)}</span>
        {picks.map(p => (
          <button key={`${p.kind}:${p.value}`} type="button" title={`${p.label} — take it off`} aria-label={`${p.label} — take it off`} onClick={() => onToggle(p.kind, p.value)} className="chip min-h-[32px] gap-1 press-feedback">
            {p.label}<X aria-hidden className="h-3.5 w-3.5 opacity-60" />
          </button>
        ))}
        <button type="button" title="Clear every filter" onClick={onClear} className="min-h-[32px] px-1 font-semibold text-accent-600">Clear</button>
      </div>
      {unchecked != null && <p className="tabular-nums">{unchecked > 0 && `${n(unchecked)} not checked yet · `}{JUSTWATCH_CREDIT}</p>}
    </div>
  )
}

interface Props {
  /** The open type's titles. */
  items: readonly LibraryItem[]
  loading: boolean; error: unknown; onRetry: () => void
  place: LibraryPlace
  onPlace: (change: (p: LibraryPlace) => LibraryPlace) => void
  onOpenDetail: OpenMediaDetail
}

/** The whole library of one type as covers, with its search, status, order and filters. */
export function LibraryView(props: Props) {
  return <ListPageProvider value={useListPage('media', true)}><Library {...props} /></ListPageProvider>
}

function Library({ items: titles, loading, error, onRetry, place, onPlace, onOpenDetail }: Props) {
  const root = useRef<HTMLElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const { type, status } = place

  const watch = useWatchServices(type, open || place.filters.watch.length > 0)
  const items = useMemo(() => withServices(titles, watch.byId), [titles, watch.byId])
  const picks = useMemo(() => livePicks(items, place.filters), [items, place.filters])
  // A service picked before its read has answered: the covers wait for it, rather than show the wrong ones first.
  const waiting = loading || (picks.watch.length > 0 && watch.isLoading)
  // It could not be read: said over the covers, which are narrowed by the rest.
  const watchFailed = !waiting && place.filters.watch.length > 0 && (watch.isError || (watch.mineFailed && place.filters.watch.includes(ON_MINE)))
  const filters = useMemo(() => (watch.byId ? picks : { ...picks, watch: [] }), [picks, watch.byId])

  // Deferred, as in Games: a letter or a pick shows at once, the covers follow a moment later.
  const sort = sortOf(place)
  const now = useDeferredValue(useMemo(() => ({ items, type, status, sort, filters, query }), [items, type, status, sort, filters, query]))
  const sorted = useMemo(() => sortLibrary(now.items, now.sort), [now.items, now.sort])
  const left = useMemo(() => applyFilters(sorted, now.filters), [sorted, now.filters])
  const counts = useMemo(() => bucketCounts(left), [left])
  const shown = useMemo(() => searchLibrary(left, now.status, now.query), [left, now.status, now.query])
  const inStatus = useMemo(() => searchLibrary(items, status, ''), [items, status])
  const listKey = ['library', now.type, now.status, now.sort, ...FILTER_KINDS.map(k => now.filters[k].join(',')), now.query.trim()].join('|')
  useScreenScroll(root, listKey)

  const list = useRef(shown)
  useEffect(() => { list.current = shown }, [shown])
  const openTitle = useCallback((i: LibraryItem) => {
    onOpenDetail(i.tmdbId, i.mediaType, list.current.map(x => ({ tmdbId: x.tmdbId, mediaType: x.mediaType })))
  }, [onOpenDetail])
  const last = useRef<number | null>(null)
  const openRandom = useCallback(() => {
    const pick = pickRandom(list.current, i => i.tmdbId, last.current)
    last.current = pick?.tmdbId ?? null
    if (pick) openTitle(pick)
  }, [openTitle])
  const onRandom = !waiting && shown.length > 0 ? openRandom : undefined
  useRandomKey(onRandom)

  const toggle = useCallback((kind: FilterKind, value: string) => onPlace(p => ({ ...p, filters: toggleFilter(p.filters, kind, value) })), [onPlace])
  const clear = () => onPlace(p => ({ ...p, filters: NO_LIBRARY_FILTERS }))
  const picked = filterCount(picks)

  return (
    <section ref={root} aria-label="Library" className="card @container flex flex-col gap-3 p-3 sm:p-5">
      <LibraryBar
        type={type} onType={t => onPlace(p => ({ ...p, type: t }))} total={titles.length} query={query} onQuery={setQuery}
        status={status} counts={counts} onStatus={s => onPlace(p => ({ ...p, status: s }))}
        sort={sort} onSort={by => onPlace(p => ({ ...p, sort: { by, status: p.status } }))}
        picked={picked} onFilters={() => setOpen(true)} onRandom={onRandom}
      />
      {picked > 0 && <PickedLine filters={picks} shown={shown.length} total={inStatus.length} unchecked={filters.watch.length > 0 ? uncheckedCount(inStatus, picks) : null} onToggle={toggle} onClear={clear} />}
      {watchFailed && (
        <p role="alert" className="text-meta text-fg-muted">Services couldn't be read, so not applied. <button type="button" onClick={watch.retry} className="font-semibold text-accent-600">Try again</button></p>
      )}
      {waiting ? <LibraryGridSkeleton />
        : error != null && titles.length === 0 ? <ErrorNotice where="Media library" title="Couldn't load your library." error={error} onRetry={onRetry} />
        : shown.length > 0 ? <LibraryGrid items={shown} listKey={listKey} onOpen={openTitle} />
        : picked > 0 || now.query.trim()
          ? <EmptyState title="Nothing matches" action={<Button tip="Clear the search and the filters" onClick={() => { setQuery(''); clear() }}>Clear</Button>} />
          : <EmptyState title="Nothing here yet" />}
      {open && (
        <Suspense fallback={null}>
          <LazyLibraryFilters items={inStatus} filters={picks} shown={shown.length} watch={watch} onToggle={toggle} onReset={clear} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </section>
  )
}
