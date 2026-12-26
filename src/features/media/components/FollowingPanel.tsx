import { BellRing, Play, RefreshCw } from 'lucide-react'
import { Poster } from '../../../integrations/tmdb/Poster'
import { useEntityModal } from '../../../shared/modals'
import { Button, Truncate } from '../../../shared/ui'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useCheckFollows, useFollowEvents, useFollows, useMarkFollowEventsSeen } from '../hooks/useFollows'
import { isShowableFollowEvent } from '../trakt/followRules'
import { FollowListNotice } from './FollowListNotice'
import { BookmarkToggle } from './BookmarkToggle'

/** What's new in what you follow (self-filling lists and Follows): new titles and new trailers, checked daily. */
export function FollowingPanel() {
  const { data: follows = [] } = useFollows()
  const { data: events = [] } = useFollowEvents()
  const check = useCheckFollows()
  const seen = useMarkFollowEventsSeen()
  const modal = useEntityModal()
  // Rows written under older rules (a long-released film TMDB listed late)
  // stay in the table until the next check clears them; they never show.
  const visible = events.filter(isShowableFollowEvent)
  const unseen = visible.filter(e => !e.seen_at)
  // Every unseen event is listed, so "N unseen" and "Mark N seen" match what is on screen.
  const shown = [...unseen, ...visible.filter(e => e.seen_at)].slice(0, Math.max(20, unseen.length))
  const name = new Map(follows.map(f => [f.id, f.name]))

  if (follows.length === 0) {
    return (
      <section className="card p-4 sm:p-5">
        <h3 className="mb-1 text-lead font-semibold text-fg">What’s new</h3>
        <p className="text-meta text-fg-muted">Make a list that fills itself (or Follow a franchise, director, studio or actor on a movie’s page): new titles and trailers show up here.</p>
      </section>
    )
  }

  return (
    <section className="card flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-lead font-semibold text-fg">What’s new {unseen.length > 0 && <span className="count-badge" title={`${unseen.length} unseen`}>{unseen.length}</span>}</h3>
        <div className="flex gap-1">
          {unseen.length > 0 && <Button size="sm" variant="ghost" onClick={() => seen.mutate(unseen.map(e => e.id))}>Mark {unseen.length} seen</Button>}
          <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={check.isPending} onClick={() => check.mutate()}>Check now</Button>
        </div>
      </div>
      {follows.map(f => <FollowListNotice key={f.id} follow={f} named />)}

      {shown.length > 0 && (
        <ul className="grid grid-cols-1 gap-1 @[40rem]:grid-cols-2">
          {shown.map(e => (
            <li key={e.id} className={`flex items-center gap-2 rounded-row px-1 py-1 ${e.seen_at ? 'opacity-70' : 'bg-accent-50'}`}>
              <button type="button" onClick={() => modal.open({ kind: 'media', tmdbId: e.tmdb_id, mediaType: 'movie' })} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left">
                <Poster data-popup-origin="" path={e.poster_path} size="w92" className="h-10 w-7 shrink-0 rounded" />
                <span className="min-w-0">
                  <Truncate className="text-meta font-medium text-fg">{e.title}</Truncate>
                  <span className="flex items-center gap-1 text-micro text-fg-muted">
                    <BellRing aria-hidden className="h-3 w-3" />
                    {e.kind === 'trailer' ? 'New trailer' : 'New title'} · {name.get(e.follow_id) ?? ''}{e.release_date ? ` · ${formatDate(e.release_date)}` : ''}
                  </span>
                </span>
              </button>
              <BookmarkToggle look="icon" film={{ tmdbId: e.tmdb_id, title: e.title, posterPath: e.poster_path, releaseDate: e.release_date }} />
              {e.video_key && (
                <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(e.video_key)}`} target="_blank" rel="noopener noreferrer" className="icon-btn" aria-label={`Watch the trailer for ${e.title}`}>
                  <Play aria-hidden className="h-4 w-4" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
