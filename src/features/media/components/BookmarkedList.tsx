import { useMemo } from 'react'
import { Bookmark, X } from 'lucide-react'
import { Poster } from '../../../integrations/tmdb/Poster'
import { Rolling, IconButton, RowList, Truncate } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { bookmarkDate, sortBookmarks } from '../bookmarks/bookmarkRules'
import { useBookmarkStates, useBookmarks, useRemoveBookmark } from '../bookmarks/useBookmarks'
import { useTmdbBasics } from '../hooks/useTMDB'
import type { OpenMediaDetail } from '../types'
import { CollapsibleCard } from '../../../shared/components/CollapsibleCard'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useTodayStr } from '../../../shared/hooks/useToday'

/**
 * The films bookmarked for the weekly report (owner, 03.12.2026), nearest date first: poster, title, the Norwegian
 * cinema date the daily check found (else TMDB's release date), and Remove — which asks, then "Bookmark removed · Undo".
 * The page shows it only while something is bookmarked or the read failed (`useBookmarkedCardShown`).
 */
export function BookmarkedList({ onOpenDetail }: { onOpenDetail: OpenMediaDetail }) {
  const list = useBookmarks()
  const count = list.data?.length ?? 0
  return (
    <CollapsibleCard title="Bookmarked" icon={<Bookmark />} loading={list.isLoading}
      badge={count > 0 ? <span className="count-badge"><Rolling>{count}</Rolling></span> : undefined}>
      {list.isError ? (
        <FailedRead what="the bookmarks" error={list.error} where="Media → Bookmarked" onRetry={() => { void list.refetch() }} retrying={list.isFetching} />
      ) : count === 0 ? null : (
        <BookmarkRows onOpenDetail={onOpenDetail} />
      )}
    </CollapsibleCard>
  )
}

function BookmarkRows({ onOpenDetail }: { onOpenDetail: OpenMediaDetail }) {
  const { data: bookmarks = [] } = useBookmarks()
  const ids = useMemo(() => bookmarks.map(b => b.tmdb_id), [bookmarks])
  const states = useBookmarkStates(ids)
  const tmdb = useTmdbBasics('movie', ids)
  const remove = useRemoveBookmark()
  const today = useTodayStr()

  const rows = useMemo(() => {
    const norway = new Map((states.data ?? []).map(s => [s.tmdb_id, s.no_cinema_date]))
    return sortBookmarks(bookmarks.map(b => {
      const when = bookmarkDate(norway.get(b.tmdb_id), tmdb.byId.get(b.tmdb_id)?.release_date)
      return { ...b, date: when?.date ?? null, norway: !!when?.norway }
    }), today)
  }, [bookmarks, states.data, tmdb.byId, today])
  const sequence = rows.map(r => ({ tmdbId: r.tmdb_id, mediaType: 'movie' as const }))

  return (
    <RowList as="ul" className="-mx-2 space-y-0.5">
      {rows.map(r => (
        <li key={r.id} className="flex items-center gap-1">
          <button type="button" onClick={() => onOpenDetail(r.tmdb_id, 'movie', sequence)} className="row row-interactive min-w-0 flex-1 py-1.5 text-left">
            <Poster data-popup-origin="" path={r.poster_path} size="w92" className="h-14 w-9 shrink-0 rounded-md" />
            <span className="min-w-0 flex-1">
              <Truncate className="text-body font-medium text-fg">{r.title}</Truncate>
              <span className="block text-meta text-fg-muted tabular-nums">
                {r.date
                  ? `${r.date <= today ? 'Out' : r.norway ? 'Cinemas' : 'Release'} ${formatDate(r.date)}${r.norway ? ' · Norway' : ''}`
                  : states.isLoading || tmdb.loading ? '…' : tmdb.failed.has(r.tmdb_id) ? 'Date unknown' : 'No date yet'}
              </span>
            </span>
          </button>
          <IconButton size="sm" label={`Remove the bookmark on ${r.title}`} disabled={remove.busy}
            onClick={() => { void remove.run([r.id], { title: `Remove “${r.title}” from your bookmarks?`, message: 'It leaves the weekly report.', confirmLabel: 'Remove', done: 'Bookmark removed' }) }}>
            <X />
          </IconButton>
        </li>
      ))}
    </RowList>
  )
}
