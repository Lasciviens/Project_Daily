import { memo, type MouseEvent } from 'react'
import { useGridWindow } from '../../../shared/list/useGridWindow'
import { Skeleton } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useHoldPress } from '../hooks/useHoldPress'
import type { LibraryItem } from '../libraryModel'
import { libraryKey } from '../listModel'
import { kindMark } from '../typePick'
import { POSTER_COLUMNS, PosterTile } from './PosterTile'

/** Every cover has its line, a title without a year too: the rows are one height (useGridWindow counts on it). */
const NO_YEAR = '\u00a0'

type Press = (item: LibraryItem, e: MouseEvent) => void

const Cover = memo(function Cover({ item: i, mixed, at, of, ticked, onPress }: { item: LibraryItem; mixed: boolean; at: number; of: number; ticked: boolean | undefined; onPress: Press }) {
  return (
    <li data-key={libraryKey(i.mediaType, i.tmdbId)} aria-posinset={at} aria-setsize={of} className="min-w-0">
      <PosterTile
        posterPath={i.posterPath} title={i.title} bucket={i.bucket} rewatch={i.rewatch} rt={i.rt} rating={i.rating} favorite={i.favorite} cinema={i.cinema} language={i.language}
        meta={[kindMark(i.mediaType, mixed), i.bucket === 'coming' && i.releaseDate ? formatDate(i.releaseDate) : i.year].filter(Boolean).join(' · ') || NO_YEAR}
        bookmark={i.mediaType === 'movie' ? { tmdbId: i.tmdbId, title: i.title, posterPath: i.posterPath, releaseDate: i.releaseDate } : null}
        ticked={ticked} hold onOpen={e => onPress(i, e)}
      />
    </li>
  )
})

/**
 * The library's covers. `picked`: the titles ticked, while selecting; `onHold` starts that with one (a press and hold on
 * touch); `mixed`: films and shows together, so a show says it is one. Only the rows around the screen are in the page (useGridWindow), so without `.scroll-rise` (THEME §7).
 */
export function LibraryGrid({ items, mixed, listKey, picked, onPress, onHold }: { items: readonly LibraryItem[]; mixed: boolean; listKey: string; picked: ReadonlySet<string> | null; onPress: Press; onHold: (key: string) => void }) {
  const { from, to, room, gridRef, aboveRef, belowRef } = useGridWindow<HTMLUListElement>({ kind: 'posters', count: items.length, listKey })
  const hold = useHoldPress(el => { const key = el.closest<HTMLElement>('[data-key]')?.dataset.key; if (key) onHold(key) })
  return (
    <div className="[overflow-anchor:none]">
      <div ref={aboveRef} aria-hidden style={{ height: room.above }} />
      <ul ref={gridRef} {...hold} className={POSTER_COLUMNS}>
        {items.slice(from, to).map((i, k) => <Cover key={`${i.mediaType}:${i.tmdbId}`} item={i} mixed={mixed} at={from + k + 1} of={items.length} ticked={picked ? picked.has(libraryKey(i.mediaType, i.tmdbId)) : undefined} onPress={onPress} />)}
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
