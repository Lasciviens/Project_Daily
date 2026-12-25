import { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Search, SearchX, X } from 'lucide-react'
import { JUSTWATCH_CREDIT } from '../../../integrations/tmdb/client'
import { ErrorNotice } from '../../../shared/components/ErrorNotice'
import { ListPageProvider, useListPage } from '../../../shared/list/listPage'
import { pickRandom } from '../../../shared/list/pickRandom'
import { useRandomKey } from '../../../shared/list/useRandomKey'
import { useScreenScroll } from '../../../shared/list/useScreenScroll'
import { Button, EmptyState } from '../../../shared/ui'
import { useKnownSearchTotal } from '../hooks/useTMDB'
import { useSelection } from '../hooks/useSelection'
import { useWatchServices } from '../hooks/useWatchServices'
import { ON_MINE, applyFilters, chipLabel, filterCount, livePicks, toggleFilter, uncheckedCount } from '../libraryFilters'
import { bucketCounts, inBucket, sortLibrary, type LibraryItem } from '../libraryModel'
import { FILTER_KINDS, NO_LIBRARY_FILTERS, sortOf, type FilterKind, type LibraryFilters, type LibraryPlace } from '../libraryPlace'
import { findTitles, searchLibrary, searchWords } from '../librarySearch'
import { libraryKey } from '../listModel'
import { quoted } from '../mediaSearchRules'
import type { MediaType, OpenMediaDetail } from '../types'
import { withServices } from '../watchServices'
import { LibraryBar } from './LibraryBar'
import { LibraryGrid, LibraryGridSkeleton } from './LibraryGrid'
import { LazyLibraryFilters, LazySelectionBar } from './mediaParts'

const NONE: readonly string[] = []
const n = (x: number) => x.toLocaleString('en-GB')

/** What narrows the covers, over them: how many titles are left, each pick to take off, and the way to the same words on all of TMDB. */
function NarrowedLine({ filters, shown, total, closest, unchecked, onToggle, onClear, everywhere }: {
  filters: LibraryFilters; shown: number; total: number
  /** Nothing has these words: the titles are one typo away. */
  closest: boolean
  /** Titles nobody has looked up yet, while a service is picked and applied. */
  unchecked: number | null
  onToggle: (kind: FilterKind, value: string) => void; onClear: () => void
  everywhere: ReactNode
}) {
  const picks = FILTER_KINDS.flatMap(kind => filters[kind].map(value => ({ kind, value, label: chipLabel(kind, value) })))
  return (
    <div className="flex flex-col gap-1 text-meta text-fg-muted">
      <div className="flex min-h-[32px] flex-wrap items-center gap-1.5">
        <span className="mr-1 tabular-nums" aria-live="polite">{closest && 'Closest match · '}{n(shown)} of {n(total)}</span>
        {picks.map(p => (
          <button key={`${p.kind}:${p.value}`} type="button" title={`${p.label} — take it off`} aria-label={`${p.label} — take it off`} onClick={() => onToggle(p.kind, p.value)} className="chip min-h-[32px] gap-1 press-feedback">
            {p.label}<X aria-hidden className="h-3.5 w-3.5 opacity-60" />
          </button>
        ))}
        {picks.length > 0 && <button type="button" title="Clear every filter" onClick={onClear} className="min-h-[32px] px-1 font-semibold text-accent-600">Clear</button>}
        {everywhere}
      </div>
      {unchecked != null && <p className="tabular-nums">{unchecked > 0 && `${n(unchecked)} not checked yet · `}{JUSTWATCH_CREDIT}</p>}
    </div>
  )
}

interface Props {
  type: MediaType
  onType: (type: MediaType) => void
  /** The page's words, the same as on the overview (useMediaSearchSession). */
  words: string
  onWords: (words: string) => void
  onClearWords: () => void
  /** The same words on all of TMDB: the overview's results. */
  onEverywhere: () => void
  /** The open type's titles. */
  items: readonly LibraryItem[]
  /** …and any type's: the other one's count while searching. */
  itemsOf: (type: MediaType) => readonly LibraryItem[]
  loading: boolean; error: unknown; onRetry: () => void
  place: LibraryPlace
  onPlace: (change: (p: LibraryPlace) => LibraryPlace) => void
  onOpenDetail: OpenMediaDetail
}

/** The whole library of one type as covers, with its search, status, order and filters. */
export function LibraryView(props: Props) {
  return <ListPageProvider value={useListPage('media', true)}><Library {...props} /></ListPageProvider>
}

function Library({ type, onType, words, onWords, onClearWords, onEverywhere, items: titles, itemsOf, loading, error, onRetry, place, onPlace, onOpenDetail }: Props) {
  const root = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const { status } = place

  const watch = useWatchServices(type, open || place.filters.watch.length > 0)
  const items = useMemo(() => withServices(titles, watch.byId), [titles, watch.byId])
  const picks = useMemo(() => livePicks(items, place.filters), [items, place.filters])
  // A service picked before its read has answered: the covers wait for it, rather than show the wrong ones first.
  const waiting = loading || (picks.watch.length > 0 && watch.isLoading)
  // It could not be read: said over the covers, which are narrowed by the rest.
  const watchFailed = !waiting && place.filters.watch.length > 0 && (watch.isError || (watch.mineFailed && place.filters.watch.includes(ON_MINE)))
  const filters = useMemo(() => (watch.byId ? picks : { ...picks, watch: [] }), [picks, watch.byId])

  // Deferred, as in Games: a letter or a pick shows at once, the covers follow a moment later.
  const sort = sortOf(place, type)
  const now = useDeferredValue(useMemo(() => ({ items, type, status, sort, filters, words }), [items, type, status, sort, filters, words]))
  const searching = searchWords(now.words).length > 0
  const sorted = useMemo(() => sortLibrary(now.items, now.sort), [now.items, now.sort])
  // The words first, over every title of the type; status and filters narrow what they find.
  const found = useMemo(() => findTitles(sorted, now.words), [sorted, now.words])
  const left = useMemo(() => applyFilters(found.titles, now.filters), [found, now.filters])
  const counts = useMemo(() => bucketCounts(left), [left])
  const shown = useMemo(() => inBucket(left, now.status), [left, now.status])
  /** What the filters choose from: this status, these words. */
  const offered = useMemo(() => inBucket(found.titles, now.status), [found, now.status])
  const other: MediaType = type === 'movie' ? 'tv' : 'movie'
  const others = useMemo(() => (searching ? searchLibrary(itemsOf(other), now.words).length : 0), [searching, itemsOf, other, now.words])
  const inStatus = useMemo(() => inBucket(items, status), [items, status])
  const listKey = ['library', now.type, now.status, now.sort, ...FILTER_KINDS.map(k => now.filters[k].join(',')), now.words.trim()].join('|')
  useScreenScroll(root, listKey)

  const list = useRef(shown)
  useEffect(() => { list.current = shown }, [shown])
  const openTitle = useCallback((i: LibraryItem) => {
    onOpenDetail(i.tmdbId, i.mediaType, list.current.map(x => ({ tmdbId: x.tmdbId, mediaType: x.mediaType })))
  }, [onOpenDetail])
  const last = useRef<number | null>(null)
  const select = useSelection()
  const { on: selecting, toggle: tick, range } = select
  const keys = useMemo(() => shown.map(i => libraryKey(i.mediaType, i.tmdbId)), [shown])
  const order = useRef(keys)
  useEffect(() => { order.current = keys }, [keys])
  /** A tap opens the title, or ticks it while selecting; Ctrl/⌘ ticks and Shift ticks a range at any time. */
  const press = useCallback((i: LibraryItem, e: MouseEvent) => {
    const key = libraryKey(i.mediaType, i.tmdbId)
    if (e.shiftKey) range(key, order.current)
    else if (selecting || e.ctrlKey || e.metaKey) tick(key)
    else openTitle(i)
  }, [selecting, tick, range, openTitle])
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

  const known = useKnownSearchTotal(type, words)
  const everywhere = { icon: <Search />, tip: `Search all ${type === 'movie' ? 'movies' : 'shows'} on TMDB for ${quoted(words)}`, onClick: onEverywhere }
  return (
    <section ref={root} aria-label="Library" className="card @container flex flex-col gap-3 p-3 sm:p-5">
      <LibraryBar
        type={type} onType={onType} found={searching ? { [type]: n(found.titles.length), [other]: n(others) } as Record<MediaType, string> : undefined} total={titles.length} words={words} onWords={onWords} onClearWords={onClearWords}
        status={status} counts={counts} onStatus={s => onPlace(p => ({ ...p, status: s }))}
        sort={sort} onSort={by => onPlace(p => ({ ...p, sort: { by, status: p.status } }))}
        picked={picked} onFilters={() => setOpen(true)} onRandom={onRandom}
        selecting={selecting} onSelect={selecting ? select.end : !waiting && shown.length > 0 ? select.start : undefined}
      />
      {(picked > 0 || searching) && (
        <NarrowedLine
          filters={picks} shown={shown.length} total={inStatus.length} closest={found.closest && shown.length > 0} unchecked={filters.watch.length > 0 ? uncheckedCount(offered, picks) : null} onToggle={toggle} onClear={clear}
          everywhere={searching && shown.length > 0 && <Button size="sm" variant="ghost" className="ml-auto" {...everywhere}>Search all{known != null && <span className="font-normal tabular-nums text-fg-muted">{n(known)}</span>}</Button>}
        />
      )}
      {watchFailed && (
        <p role="alert" className="text-meta text-fg-muted">Services couldn't be read, so not applied. <button type="button" onClick={watch.retry} className="font-semibold text-accent-600">Try again</button></p>
      )}
      {waiting ? <LibraryGridSkeleton />
        : error != null && titles.length === 0 ? <ErrorNotice where="Media library" title="Couldn't load your library." error={error} onRetry={onRetry} />
        : shown.length > 0 ? <LibraryGrid items={shown} listKey={listKey} picked={selecting ? select.picked : null} onPress={press} onHold={tick} />
        : searching ? (
          <NothingFound
            words={now.words} type={type} everywhere={<Button variant={known === 0 ? 'secondary' : 'primary'} {...everywhere}>Search all{known ? ` · ${n(known)}` : ''}</Button>}
            // Under another status, or without the filters.
            elsewhere={found.titles.length} closest={found.closest} onElsewhere={() => onPlace(p => ({ ...p, status: 'all', filters: NO_LIBRARY_FILTERS }))}
            other={others} sure={known === 0} onOther={() => onType(other)}
          />
        )
        : picked > 0 ? <EmptyState title="Nothing matches" action={<Button tip="Clear every filter" onClick={clear}>Clear</Button>} />
        : <EmptyState title="Nothing here yet" />}
      {selecting && (
        <Suspense fallback={null}>
          <LazySelectionBar picked={select.picked} shown={waiting ? NONE : keys} onAll={select.add} onNone={select.drop} onDone={select.end} onSettle={select.settle} />
        </Suspense>
      )}
      {open && (
        <Suspense fallback={null}>
          <LazyLibraryFilters items={offered} filters={picks} shown={shown.length} watch={watch} onToggle={toggle} onReset={clear} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </section>
  )
}

/** No title here has the words: where they are found instead, each one tap away. */
function NothingFound({ words, type, everywhere, elsewhere, closest, onElsewhere, other, sure, onOther }: {
  words: string; type: MediaType; everywhere: ReactNode
  /** Found, but under another status or left out by the filters; `closest`: one typo away. */
  elsewhere: number; closest: boolean; onElsewhere: () => void
  other: number
  /** TMDB has none of this type either. */
  sure: boolean
  onOther: () => void
}) {
  const noun = type === 'movie' ? 'movies' : 'shows', otherName = type === 'movie' ? 'TV' : 'Movies'
  return (
    <EmptyState
      icon={<SearchX aria-hidden />} title={elsewhere > 0 ? 'Nothing matches here' : `Not in your ${noun}`}
      description={elsewhere > 0 ? `${closest ? `The closest match for ${quoted(words)} is` : `Your ${noun} have ${n(elsewhere)} for ${quoted(words)}`} under another status or filter.` : `No title has ${quoted(words)}.`}
      action={(
        <div className="flex flex-wrap justify-center gap-2">
          {elsewhere > 0 && <Button tip={`Show ${n(elsewhere)} — every status, no filters`} onClick={onElsewhere}>Show {n(elsewhere)}</Button>}
          {other > 0 && <Button variant={sure ? 'primary' : 'secondary'} tip={`${otherName} — ${n(other)} found there`} onClick={onOther}>{otherName} · {n(other)}</Button>}
          {everywhere}
        </div>
      )}
    />
  )
}
