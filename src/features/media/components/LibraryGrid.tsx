import { memo } from 'react'
import { useGridWindow } from '../../../shared/list/useGridWindow'
import { Skeleton } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import type { LibraryItem } from '../libraryModel'
import { POSTER_COLUMNS, PosterTile } from './PosterTile'

/** Every cover has its line, a title without a year too: the rows are one height (useGridWindow counts on it). */
const NO_YEAR = '\u00a0'

const Cover = memo(function Cover({ item: i, at, of, onOpen }: { item: LibraryItem; at: number; of: number; onOpen: (item: LibraryItem) => void }) {
  return (
    <li aria-posinset={at} aria-setsize={of} className="min-w-0">
      <PosterTile
        posterPath={i.posterPath} title={i.title} bucket={i.bucket} rt={i.rt} rating={i.rating} favorite={i.favorite} cinema={i.cinema} language={i.language}
        meta={i.bucket === 'coming' && i.releaseDate ? formatDate(i.releaseDate) : String(i.year ?? NO_YEAR)}
        bookmark={i.mediaType === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
        onOpen={() => onOpen(i)}
      />
    </li>
  )
})

/** The library's covers. Only the rows around the screen are in the page (useGridWindow), so without `.scroll-rise` (THEME §7). */
export function LibraryGrid({ items, listKey, onOpen }: { items: readonly LibraryItem[]; listKey: string; onOpen: (item: LibraryItem) => void }) {
  const { from, to, room, gridRef, aboveRef, belowRef } = useGridWindow<HTMLUListElement>({ kind: 'posters', count: items.length, listKey })
  return (
    <div className="[overflow-anchor:none]">
      <div ref={aboveRef} aria-hidden style={{ height: room.above }} />
      <ul ref={gridRef} className={POSTER_COLUMNS}>
        {items.slice(from, to).map((i, k) => <Cover key={`${i.mediaType}:${i.tmdbId}`} item={i} at={from + k + 1} of={items.length} onOpen={onOpen} />)}
      </ul>
      <div ref={belowRef} aria-hidden style={{ height: room.below }} />
    </div>
  )
}

/** The same grid while the library (or what a filter needs) loads. */
export function LibraryGridSkeleton() {
  return (
    <div role="status" aria-label="Loading your library" className={POSTER_COLUMNS}>
      {Array.from({ length: 24 }, (_, i) => (
        <span key={i} aria-hidden className="flex flex-col gap-1">
          <Skeleton rounded="rounded-md" className="aspect-[2/3] w-full" />
          <span className="flex h-4 items-center px-0.5"><Skeleton className="h-2.5 w-3/4" /></span>
          <span className="flex h-4 items-center px-0.5"><Skeleton className="h-2 w-1/3" /></span>
        </span>
      ))}
    </div>
  )
}
