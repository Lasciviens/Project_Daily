import { useMemo, useState } from 'react'
import { BookOpen, SearchX } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { FailedRead } from '../../../shared/components/FailedRead'
import { FilterChips, FilterSheet } from '../../../shared/components/FilterSheet'
import { FiltersButton, ListSearch, SortPick, type SortChoice } from '../../../shared/components/ListBar'
import { Button, Card, CardHeader, EmptyState, PageBoard, RowList, SkeletonCard } from '../../../shared/ui'
import { LIBRARY_BOARD, LIBRARY_BROWSE_BOARD } from '../booksBoard'
import { READ_STATUS_LABEL, READ_STATUSES } from '../bookTones'
import { useLibrary } from '../hooks/useLibrary'
import { useAutoCoverLookup } from '../hooks/useAutoCoverLookup'
import { facets, type FacetKind } from '../libraryFacets'
import { matchesSearch, sortForLibrary, upNext, type LibrarySort } from '../readingAggregate'
import type { Book, ReadStatus } from '../types'
import { BookTile } from './BookTile'
import { FacetView } from './library/FacetView'
import { NewsView } from './library/NewsView'
import { AddBook, Duplicates, READING_NOW_MAX, ReadingNow, ReadingNowSkeleton, UpNext } from './library/pieces'
import { useRememberedCount } from '../../../shared/hooks/useLayoutMemory'
import { TabTrack } from '../../../shared/components/TabTrack'

const SORTS: readonly SortChoice<LibrarySort>[] = [
  { value: 'recent', label: 'Recently read', short: 'Read' },
  { value: 'title', label: 'Title' },
  { value: 'author', label: 'Author' },
  { value: 'progress', label: 'Progress', short: '%' },
  { value: 'added', label: 'Recently added', short: 'Added' },
]
type Where = 'all' | 'kobo' | 'not'
const PLACES: readonly { value: Exclude<Where, 'all'>; label: string }[] = [{ value: 'kobo', label: 'On the Kobo' }, { value: 'not', label: 'Not on the Kobo' }]
const isAt = (b: Book, where: Where) => where === 'all' || (where === 'kobo' ? b.on_device : !b.on_device)

type View = 'books' | 'want' | FacetKind | 'news'
const FACET_VIEWS: { id: FacetKind; label: string }[] = [
  { id: 'author', label: 'Authors' },
  { id: 'collection', label: 'Collections' },
  { id: 'category', label: 'Categories' },
  { id: 'subject', label: 'Subjects' },
]
const VIEW_IDS: View[] = ['books', 'want', 'author', 'collection', 'category', 'subject', 'news']

const NONE: Book[] = []

/** Library: every book, what you want to read next, and the library by author, collection, category and subject. News stays apart. */
export function LibraryTab() {
  const library = useLibrary(true, { includeNews: true })
  const { data: all = NONE, isLoading, isError } = library
  const books = useMemo(() => all.filter(b => b.kind !== 'news'), [all])
  const news = useMemo(() => all.filter(b => b.kind === 'news'), [all])
  const [params, setParams] = useSearchParams()
  const view: View = VIEW_IDS.includes(params.get('view') as View) ? params.get('view') as View : 'books'
  const open = params.get('group')
  const setView = (v: View) => setParams(p => { p.set('view', v); p.delete('group'); return p })
  const setOpen = (key: string | null) => setParams(p => { if (key) p.set('group', key); else p.delete('group'); return p })
  const [status, setStatus] = useState<ReadStatus | 'all'>('all')
  const [where, setWhere] = useState<Where>('all')
  const [picking, setPicking] = useState(false)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<LibrarySort>('recent')
  useAutoCoverLookup(books)

  const facetCounts = useMemo(() => Object.fromEntries(FACET_VIEWS.map(f => [f.id, facets(books, f.id).length])), [books])
  const wantCount = useMemo(() => upNext(books).length, [books])
  const found = useMemo(() => books.filter(b => matchesSearch(b, query)), [books, query])
  const shown = useMemo(() => sortForLibrary(found.filter(b => (status === 'all' || b.read_status === status) && isAt(b, where)), sort), [found, status, where, sort])
  const reading = useMemo(() => sortForLibrary(books.filter(b => b.read_status === 'reading'), 'recent'), [books])
  const picked = Number(status !== 'all') + Number(where !== 'all')
  const filtering = picked > 0 || query.trim() !== ''
  const reset = () => { setStatus('all'); setWhere('all') }
  // Reading now comes with the data (a book being read): while the library loads it keeps the room of as many books
  // as it showed last time on this device — none the first time, when a library may have none (THEME.md §5).
  const readingRoom = useRememberedCount('books:reading', Math.min(reading.length, READING_NOW_MAX), !isLoading && !isError, 0)

  const tools = (
    <Card className="@container flex flex-col gap-3">
      {/* One row in every view, so the card keeps its height; the order and the filters are the covers' own. */}
      <div className="flex flex-wrap items-center gap-2">
        <ListSearch name="books-search" label="Search books" placeholder="Search title, author, collection" value={query} onChange={setQuery} />
        {view === 'books' && <SortPick value={sort} options={SORTS} onChange={setSort} />}
        {view === 'books' && <FiltersButton picked={picked} label={picked ? `Filters (${picked} on)` : 'Filters'} onClick={() => setPicking(true)} />}
        <AddBook />
      </div>
      <TabTrack as="nav" aria-label="Browse the library">
        <ViewPill id="books" label="All books" count={books.length} view={view} onSelect={setView} />
        <ViewPill id="want" label="Want to read" count={wantCount} view={view} onSelect={setView} />
        {FACET_VIEWS.map(f => <ViewPill key={f.id} id={f.id} label={f.label} count={facetCounts[f.id]} view={view} onSelect={setView} />)}
        <ViewPill id="news" label="News" count={news.length} view={view} onSelect={setView} />
      </TabTrack>
      {view === 'books' && <Duplicates books={books} />}
      {picking && (
        <FilterSheet shown={shown.length} picked={picked > 0} resetTip="Reset the status and the place" onReset={reset} onClose={() => setPicking(false)}>
          <FilterChips
            label="Status" all="Any" onClear={() => setStatus('all')} picked={status === 'all' ? [] : [status]} onToggle={s => setStatus(s === status ? 'all' : s as ReadStatus)}
            options={READ_STATUSES.map(s => ({ value: s, label: READ_STATUS_LABEL[s], count: found.filter(b => b.read_status === s && isAt(b, where)).length }))}
          />
          <FilterChips
            label="Place" all="Any" onClear={() => setWhere('all')} picked={where === 'all' ? [] : [where]} onToggle={w => setWhere(w === where ? 'all' : w as Where)}
            options={PLACES.map(p => ({ ...p, count: found.filter(b => (status === 'all' || b.read_status === status) && isAt(b, p.value)).length }))}
          />
        </FilterSheet>
      )}
    </Card>
  )
  const failed = isError && all.length === 0 && (
    <Card><FailedRead what="your books" error={library.error} where="Books → Library" onRetry={() => { void library.refetch() }} retrying={library.isFetching} /></Card>
  )

  if (view !== 'books') {
    return (
      <PageBoard layout={LIBRARY_BROWSE_BOARD} stackGap="gap-4" sections={{
        tools,
        grid: isLoading ? <SkeletonCard /> : failed ? failed
          : view === 'want' ? <UpNext books={books.filter(b => matchesSearch(b, query))} limit={500} title="Want to read" onClear={query.trim() && wantCount > 0 ? () => setQuery('') : undefined} />
            : view === 'news' ? <NewsView news={news} query={query} onClear={() => setQuery('')} />
              : <FacetView books={books} kind={view} open={open} onOpen={setOpen} query={query} onClear={() => setQuery('')} />,
      }} />
    )
  }
  return (
    <PageBoard layout={LIBRARY_BOARD} stackGap="gap-4" sections={{
      tools,
      reading: isLoading ? readingRoom > 0 && <ReadingNowSkeleton books={readingRoom} />
        : filtering || reading.length === 0 ? null : <ReadingNow books={reading} />,
      queue: failed ? null : <UpNext books={books} />,
      grid: failed ? failed : !isLoading && books.length === 0 ? (
        <EmptyState bordered icon={<BookOpen />} title="No books yet"
          description="Books appear here after the Kobo's first sync (the Lasci's Board plugin sends the whole library), or add one by hand." />
      ) : (
        <Card>
          <CardHeader title={filtering ? `${shown.length} of ${books.length} books` : 'All books'} icon={<BookOpen />} />
          {isLoading ? <SkeletonCard /> : shown.length === 0 ? (
            <EmptyState bordered icon={<SearchX />} title="No books match"
              action={<Button tip="Clear the search and the filters" onClick={() => { setQuery(''); reset() }}>Clear</Button>} />
          ) : (
            <div className="@container"><RowList as="ul" scope={[status, where, sort, query].join(' ')} className="scroll-rise grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-3 gap-y-4 @[34rem]:grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))]">
              {shown.map(b => <li key={b.id} className="min-w-0"><BookTile book={b} /></li>)}
            </RowList></div>
          )}
        </Card>
      ),
    }} />
  )
}

function ViewPill({ id, label, count, view, onSelect }: { id: View; label: string; count: number; view: View; onSelect: (v: View) => void }) {
  return (
    <button type="button" aria-pressed={view === id} onClick={() => onSelect(id)} className="pill-tab shrink-0">
      {label} <span className="font-medium tabular-nums">{count}</span>
    </button>
  )
}
