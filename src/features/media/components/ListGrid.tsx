import { useMemo, useState, type ReactNode } from 'react'
import { ListVideo } from 'lucide-react'
import { SortPick } from '../../../shared/components/ListBar'
import { Button, EmptyLine, EmptyState, RowList, Skeleton } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { todayStr } from '../../../shared/utils/dateUtils'
import { useTmdbBasic } from '../hooks/useTMDB'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { LIST_FILTERS, LIST_FILTER_LABEL, filterList, listCounts, withLibrary, type ListFilter, type ListRow, type ListSort, type ListTitle } from '../listModel'
import { kindMark } from '../typePick'
import type { OpenMediaDetail } from '../types'
import { POSTER_GRID, PosterTile } from './PosterTile'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** Each order's name in the list, and the word a phone's button has room for. */
const SORT: Record<ListSort, [name: string, word: string]> = { order: ['List order', 'List order'], release: ['Release date', 'Release'], title: ['Title', 'Title'], rt: ['Rotten Tomatoes (library titles)', 'RT'] }

function Tile({ row, onOpen, corner }: { row: ListRow; onOpen: () => void; corner?: ReactNode }) {
  // Posters come from the library when the title is known; the rest from TMDB, once each.
  const poster = row.posterPath ?? row.item?.posterPath ?? null
  const { data } = useTmdbBasic(row.type, row.tmdbId, !poster)
  const upcoming = row.release ? row.release > todayStr() : false
  const release = row.release ?? row.item?.releaseDate
  return (
    <PosterTile
      posterPath={poster ?? data?.poster_path ?? null}
      title={row.title}
      meta={[kindMark(row.type, true), row.item?.bucket === 'coming' && release ? formatDate(release) : row.year].filter(Boolean).join(' · ') || undefined}
      bucket={row.item?.bucket} rewatch={row.item?.rewatch}
      rt={row.item?.rt}
      favorite={row.item?.favorite}
      cinema={row.item?.cinema}
      language={row.item?.language}
      dimmed={upcoming && !row.item}
      onOpen={onOpen}
      corner={corner}
      bookmark={row.type === 'movie' ? { tmdbId: row.tmdbId, title: row.title, posterPath: poster ?? data?.poster_path ?? null, releaseDate: release } : null}
    />
  )
}

interface Props {
  titles: ListTitle[] | undefined
  loading?: boolean
  sorts: ListSort[]
  onOpen: OpenMediaDetail
  /** A per-title corner action (remove from a Trakt list). */
  corner?: (row: ListRow) => ReactNode
  empty?: ReactNode
}

/** A list's titles: watched / not watched / library filters with counts, a sort, and big covers with their status marks. */
export function ListGrid({ titles, loading, sorts, onOpen, corner, empty }: Props) {
  const index = useLibraryIndex()
  const [filter, setFilter] = useState<ListFilter>('all')
  const [sort, setSort] = useState<ListSort>(sorts[0])
  const today = useTodayStr()
  const rows = useMemo(() => withLibrary(titles ?? [], index), [titles, index])
  const counts = useMemo(() => listCounts(rows, today), [rows, today])
  const shown = useMemo(() => filterList(rows, filter, sort, today), [rows, filter, sort, today])

  if (loading) {
    return (
      <div className={POSTER_GRID}>
        {Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} rounded="rounded-md" className="aspect-[2/3] w-full" />)}
      </div>
    )
  }
  if (rows.length === 0) return <>{empty ?? <EmptyState bordered icon={<ListVideo />} title="Nothing in this list yet" />}</>

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {LIST_FILTERS.filter(f => f === 'all' || counts[f] > 0).map(f => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
              className={`chip min-h-[44px] press-feedback sm:min-h-[36px] ${filter === f ? 'bg-accent-500 text-on-accent' : ''}`}>
              {LIST_FILTER_LABEL[f]} <span className={`tabular-nums ${filter === f ? '' : 'text-fg-muted'}`}>{counts[f]}</span>
            </button>
          ))}
        </div>
        {sorts.length > 1 && <SortPick value={sort} options={sorts.map(value => ({ value, label: SORT[value][0], short: SORT[value][1] }))} onChange={setSort} className="ml-auto" />}
      </div>
      {shown.length === 0 ? (
        <EmptyLine action={<Button size="sm" tip="Clear the filter" onClick={() => setFilter('all')}>Clear</Button>}>No titles match</EmptyLine>
      ) : (
        <RowList as="ul" scope={`${filter} ${sort}`} className={POSTER_GRID}>
          {shown.map(r => (
            <li key={`${r.type}:${r.tmdbId}`} className="min-w-0">
              <Tile row={r} onOpen={() => onOpen(r.tmdbId, r.type, shown.map(x => ({ tmdbId: x.tmdbId, mediaType: x.type })))} corner={corner?.(r)} />
            </li>
          ))}
        </RowList>
      )}
    </div>
  )
}
