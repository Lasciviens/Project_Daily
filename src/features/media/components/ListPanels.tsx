import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { useLibraryIndex } from '../hooks/useLibraryIndex'
import { useSmartListTitles } from '../hooks/useSmartLists'
import { useRemoveFromTraktList } from '../trakt/useListChanges'
import { useTraktListItems } from '../trakt/useTraktExtras'
import type { MediaFollow } from '../api/followsApi'
import { watchedProgress, withLibrary, type ListTitle } from '../listModel'
import type { OpenMediaDetail } from '../types'
import { ListGrid } from './ListGrid'
import { FailedRead } from '../../../shared/components/FailedRead'
import { EmptyLine, ProgressBar, SwitchLine } from '../../../shared/ui'
import { useTodayStr } from '../../../shared/hooks/useToday'

export function ListProgress({ titles }: { titles: ListTitle[] | undefined }) {
  const index = useLibraryIndex()
  const today = useTodayStr()
  const p = useMemo(() => watchedProgress(withLibrary(titles ?? [], index), today), [titles, index, today])
  if (!titles?.length || p.released === 0) return null
  return (
    <div className="flex items-center gap-2">
      <ProgressBar value={p.watched / p.released} tone="success" label="Watched" className="w-32" />
      <span className="text-meta text-fg-muted tabular-nums">{p.watched} of {p.released} watched</span>
    </div>
  )
}

/** A Trakt list's titles (remove from the corner). */
export function TraktListPanel({ listId, onOpen }: { listId: number; onOpen: OpenMediaDetail }) {
  const items = useTraktListItems(listId)
  const removeItems = useRemoveFromTraktList()
  const titles: ListTitle[] | undefined = useMemo(() => items.data?.filter(i => i.tmdb).map((i, n) => ({
    type: i.type === 'show' ? 'tv' : 'movie', tmdbId: i.tmdb!, title: i.title, posterPath: i.posterPath, release: null, year: i.year, order: i.rank ?? n,
  })), [items.data])
  if (items.isError && !items.data) return <FailedRead what="this list" error={items.error} where="Media → Lists" onRetry={() => { void items.refetch() }} retrying={items.isFetching} />
  return (
    <>
      <ListProgress titles={titles} />
      <ListGrid
        titles={titles}
        loading={items.isLoading}
        sorts={['order', 'release', 'title', 'rt']}
        onOpen={onOpen}
        empty={<EmptyLine>Empty — add titles from their page with “Add to list”.</EmptyLine>}
        corner={r => (
          <button type="button" aria-label={`Remove ${r.title} from this list`}
            onClick={() => {
              const item = { type: r.type === 'tv' ? 'show' as const : 'movie' as const, tmdb: r.tmdbId }
              void removeItems(listId, [item], { title: `Remove “${r.title}” from this list?`, done: `${r.title} removed from the list` })
            }}
            className="-m-2 grid h-11 w-11 place-items-center">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-scrim/60 text-white hover:bg-scrim/80"><X aria-hidden className="h-3.5 w-3.5" /></span>
          </button>
        )}
      />
    </>
  )
}

export function SmartListPanel({ follow, onOpen }: { follow: MediaFollow; onOpen: OpenMediaDetail }) {
  // Studio and keyword lists drag in featurettes, specials and documentaries.
  const [hideExtras, setHideExtras] = useState(follow.kind !== 'collection')
  const q = useSmartListTitles(follow.kind, follow.tmdb_id, hideExtras)
  const titles = q.data?.titles
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <ListProgress titles={titles} />
        {follow.kind !== 'collection' && (
          <SwitchLine dense on={hideExtras} onChange={setHideExtras} label="Hide documentaries and TV movies" />
        )}
      </div>
      {q.data?.capped && <p className="text-meta text-fg-muted tabular-nums">The newest {titles?.length} of {q.data.total} films.</p>}
      {q.isError && <FailedRead what="this list" error={q.error} where="Media → Lists" onRetry={() => { void q.refetch() }} retrying={q.isFetching} />}
      {!(q.isError && !q.data) && <ListGrid titles={titles} loading={q.isLoading} sorts={follow.kind === 'collection' ? ['order', 'release', 'title'] : ['release', 'title']} onOpen={onOpen} />}
    </>
  )
}
