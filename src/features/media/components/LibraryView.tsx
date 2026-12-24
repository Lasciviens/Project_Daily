import { useMemo, useState } from 'react'
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react'
import { EmptyState, IconButton, SegmentedControl, ToneDot, Truncate, cx } from '../../../shared/ui'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { POSTER_GRID, PosterTile } from './PosterTile'
import { LibraryFilterSheet } from './LibraryFilterSheet'
import { BUCKET_LABEL, BUCKET_ORDER, BUCKET_TONE, bucketCounts, defaultSortFor, filterLibrary, type LibraryBucket, type LibraryItem, type LibrarySort } from '../libraryModel'
import { NO_LIBRARY_FILTERS, applyFilters, filterCount, filterGroups, toggleFilter } from '../libraryFilters'
import type { MediaType, OpenMediaDetail } from '../types'

interface Props {
  items: LibraryItem[]
  mediaType: MediaType
  onTypeChange: (t: MediaType) => void
  bucket: LibraryBucket | 'all'
  onBucketChange: (b: LibraryBucket | 'all') => void
  onOpenDetail: OpenMediaDetail
}
const LOOK = new URLSearchParams(location.search).get('look') === 'A' ? 'A' : 'B' // prototype only
const SORTS: FieldChoice<LibrarySort>[] = [
  { value: 'added', label: 'Recently added' }, { value: 'title', label: 'Title' }, { value: 'year', label: 'Release year' },
  { value: 'release', label: 'Release date' }, { value: 'rating', label: 'Your rating' }, { value: 'rt', label: 'Rotten Tomatoes' },
]
const n = (x: number) => x.toLocaleString('en-GB')
const PICK = 'input flex cursor-pointer items-center justify-between gap-1.5 text-left font-medium'
const Chevron = () => <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-fg-faint" />

export function LibraryView({ items, mediaType, onTypeChange, bucket, onBucketChange, onOpenDetail }: Props) {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(NO_LIBRARY_FILTERS)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<{ bucket: LibraryBucket | 'all'; sort: LibrarySort } | null>(null)
  const sort = picked?.bucket === bucket ? picked.sort : defaultSortFor(bucket)
  const counts = bucketCounts(applyFilters(items, filters))
  const inBucket = useMemo(() => items.filter(i => bucket === 'all' || i.bucket === bucket), [items, bucket])
  const shown = useMemo(() => filterLibrary(applyFilters(items, filters), bucket, query, sort), [items, filters, bucket, query, sort])
  const groups = useMemo(() => (open || filterCount(filters) ? filterGroups(inBucket, filters) : []), [open, inBucket, filters])
  const sequence = useMemo(() => shown.map(i => ({ tmdbId: i.tmdbId, mediaType })), [shown, mediaType])
  const total = BUCKET_ORDER.reduce((s, b) => s + counts[b], 0)
  const active = filterCount(filters)
  const chosen = groups.flatMap(g => g.choices.filter(c => (filters[g.kind] as string[]).includes(c.value)).map(c => ({ kind: g.kind, ...c })))
  const statuses: FieldChoice<LibraryBucket | 'all'>[] = [{ value: 'all', label: 'All', count: total }, ...BUCKET_ORDER.filter(b => counts[b] > 0 || b === bucket).map(b => ({ value: b, label: BUCKET_LABEL[b], count: counts[b], icon: <ToneDot tone={BUCKET_TONE[b]} /> }))]

  const typeSwitch = <SegmentedControl<MediaType> value={mediaType} onChange={onTypeChange} options={[{ value: 'movie', label: 'Movies' }, { value: 'tv', label: 'TV' }]} />
  const search = (
    <div className="relative min-w-0 flex-1 @[40rem]:max-w-md">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
      <input aria-label="Search the library" className={cx('input pl-9', query && 'pr-10')} value={query} onChange={e => setQuery(e.target.value)} placeholder={`Search ${n(items.length)} ${mediaType === 'movie' ? 'movies' : 'shows'}…`} />
      {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute inset-y-0 right-0 grid w-10 place-items-center text-fg-muted"><X aria-hidden className="h-4 w-4" /></button>}
    </div>
  )
  const sortPick = (
    <FieldSelect value={sort} options={SORTS} onChange={s => setPicked({ bucket, sort: s })} label="Sort" align="end" long buttonClassName={cx(PICK, 'min-w-0 @[40rem]:!w-auto', LOOK === 'B' ? 'flex-1 @[40rem]:flex-none' : 'flex-1 @[40rem]:flex-none')}>
      {s => <><Truncate>{s?.label ?? 'Sort'}</Truncate><Chevron /></>}
    </FieldSelect>
  )
  const statusPick = (
    <FieldSelect value={bucket} options={statuses} onChange={onBucketChange} label="Status" align="start" long buttonClassName={cx(PICK, 'min-w-0 flex-1 @[40rem]:!w-auto @[40rem]:min-w-[10em] @[40rem]:flex-none')}>
      {s => <><span className="flex min-w-0 items-center gap-1.5">{bucket !== 'all' && <ToneDot tone={BUCKET_TONE[bucket]} />}<Truncate>{s?.label ?? 'All'}</Truncate><span className="shrink-0 tabular-nums text-fg-muted">{n(s?.count ?? 0)}</span></span><Chevron /></>}
    </FieldSelect>
  )
  const filterButton = (
    <span className="relative shrink-0">
      <IconButton label={active ? `Filters, ${active} on` : 'Filters'} onClick={() => setOpen(true)} className="input !w-11 justify-center"><SlidersHorizontal className="h-4 w-4" /></IconButton>
      {active > 0 && <span aria-hidden className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent-500 px-1 text-micro font-bold text-on-accent">{active}</span>}
    </span>
  )

  return (
    <section className="card @container flex flex-col gap-3 p-3 sm:p-5">
      {LOOK === 'A' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex min-w-0 flex-1 basis-full items-center gap-2 @[40rem]:basis-0">{search}{filterButton}</span>
            {typeSwitch}{sortPick}
          </div>
          <div className="scroll-x -mx-1 flex gap-1.5 px-1 [&>*]:shrink-0" role="group" aria-label="Status">
            {statuses.map(s => (
              <button key={s.value} type="button" aria-pressed={bucket === s.value} onClick={() => onBucketChange(s.value)} className={cx('chip min-h-[36px] press-feedback', bucket === s.value && 'bg-accent-500 text-on-accent')}>
                {s.icon}{s.label} <span className="tabular-nums opacity-70">{n(s.count ?? 0)}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex min-w-0 flex-1 basis-full items-center gap-2 @[40rem]:basis-0">{search}<span className="shrink-0">{typeSwitch}</span></span>
          <span className="flex min-w-0 flex-1 basis-full items-center gap-2 @[40rem]:flex-none @[40rem]:basis-auto">{statusPick}{sortPick}{filterButton}</span>
        </div>
      )}

      {active > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-meta">
          <span className="mr-1 tabular-nums text-fg-muted">{n(shown.length)} of {n(items.length)}</span>
          {chosen.map(c => (
            <button key={c.kind + c.value} type="button" aria-label={`Remove ${c.label}`} onClick={() => setFilters(f => toggleFilter(f, c.kind, c.value))} className="chip min-h-[32px] press-feedback gap-1">{c.label}<X aria-hidden className="h-3.5 w-3.5 opacity-60" /></button>
          ))}
          <button type="button" onClick={() => setFilters(NO_LIBRARY_FILTERS)} className="min-h-[32px] px-1 font-semibold text-accent-600">Clear</button>
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState title={query || active ? 'Nothing matches' : 'Nothing here yet'} />
      ) : (
        <ul className={POSTER_GRID}>
          {shown.slice(0, 60).map(i => (
            <li key={i.tmdbId} className="min-w-0">
              <PosterTile look={LOOK} posterPath={i.posterPath} title={i.title} meta={i.year ?? undefined} bucket={i.bucket} rt={i.rt} rating={i.rating} favorite={i.favorite} cinema={i.cinema}
                language={i.language} releaseDate={i.releaseDate}
                bookmark={mediaType === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
                onOpen={() => onOpenDetail(i.tmdbId, mediaType, sequence)} />
            </li>
          ))}
        </ul>
      )}
      {open && <LibraryFilterSheet groups={groups} filters={filters} shown={shown.length} onToggle={(k, v) => setFilters(f => toggleFilter(f, k, v))} onReset={() => setFilters(NO_LIBRARY_FILTERS)} onClose={() => setOpen(false)} />}
    </section>
  )
}
