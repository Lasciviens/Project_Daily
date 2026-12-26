import { CalendarClock, Film, Tv } from 'lucide-react'
import { CollapsibleCard } from '../../../shared/components/CollapsibleCard'
import { Poster } from '../../../integrations/tmdb/Poster'
import type { UserMovieEntry, UserTVEntry, OpenMediaDetail } from '../types'
import { formatDate } from '../../../shared/utils/dateFormat'
import { Truncate } from '../../../shared/ui'
import { useTraktCalendar } from '../trakt/useTraktExtras'
import { showsEpisodes } from '../libraryModel'
import { BookmarkToggle } from './BookmarkToggle'
import { inDays, upperFirst } from '../../../shared/utils/dayWords'
import { useTodayStr } from '../../../shared/hooks/useToday'

interface Props {
  movieEntries: UserMovieEntry[]
  tvEntries:    UserTVEntry[]
  onOpenDetail: OpenMediaDetail
  /** The library is still loading: placeholders, not "no upcoming releases". */
  loading?:     boolean
}

interface UpcomingItem {
  id:        string
  tmdbId:    number
  type:      'movie' | 'tv'
  title:     string
  poster:    string | null
  date:      Date
  /** A film's release date (yyyy-MM-dd): its row carries the weekly report's bookmark. */
  release?:  string
  dateLabel: string
  daysAway:  number
}

function daysUntil(date: Date): number {
  return Math.ceil((date.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
}


export function ReleaseCalendar({ movieEntries, tvEntries, onOpenDetail, loading = false }: Props) {
  const today = useTodayStr()

  // Upcoming movies with future release dates. Status-filtered (real bug:
  // the comment always said "from wishlist" but nothing filtered, so
  // completed/dropped titles were listed too): wishlist = wants to watch,
  // upcoming = tracked unreleased, watching = in progress — all relevant;
  // completed/dropped are not.
  const RELEVANT = new Set(['wishlist', 'upcoming', 'watching'])
  const upcomingMovies: UpcomingItem[] = movieEntries
    .filter(e => RELEVANT.has(e.status) && !!e.movie.release_date && e.movie.release_date > today)
    .map(e => {
      const d = new Date(e.movie.release_date! + 'T00:00:00')
      return {
        id:        e.id,
        tmdbId:    e.movie.tmdb_id,
        type:      'movie' as const,
        title:     e.movie.title,
        poster:    e.movie.poster_path,
        date:      d,
        release:   e.movie.release_date!,
        dateLabel: formatDate(d),
        daysAway:  daysUntil(d),
      }
    })

  // Upcoming TV from wishlist with future first air dates
  const upcomingTV: UpcomingItem[] = tvEntries
    .filter(e => RELEVANT.has(e.status) && !!e.tv_series.first_air_date && e.tv_series.first_air_date > today)
    .map(e => {
      const d = new Date(e.tv_series.first_air_date! + 'T00:00:00')
      return {
        id:        e.id,
        tmdbId:    e.tv_series.tmdb_id,
        type:      'tv' as const,
        title:     e.tv_series.title,
        poster:    e.tv_series.poster_path,
        date:      d,
        dateLabel: formatDate(d),
        daysAway:  daysUntil(d),
      }
    })

  // New episodes from Trakt's calendar (next 33 days) — only of shows you're
  // Watching or have Completed; Trakt's "my shows" also holds the watchlist.
  const { data: traktCal = [] } = useTraktCalendar()
  const tvPoster = new Map(tvEntries.map(e => [e.tv_series.tmdb_id, e.tv_series.poster_path]))
  const tvStatus = new Map(tvEntries.map(e => [e.tv_series.tmdb_id, e.status]))
  const episodes: UpcomingItem[] = traktCal
    .filter(c => c.tmdb && c.firstAired && showsEpisodes(tvStatus.get(c.tmdb)))
    .map(c => {
      const d = new Date(c.firstAired!)
      return {
        id:        `ep:${c.tmdb}:${c.season}:${c.episode}`,
        tmdbId:    c.tmdb!,
        type:      'tv' as const,
        title:     c.showTitle,
        poster:    tvPoster.get(c.tmdb!) ?? null,
        date:      d,
        dateLabel: `S${c.season}E${c.episode} · ${formatDate(d)}`,
        daysAway:  daysUntil(d),
      }
    })

  const items = [...upcomingMovies, ...upcomingTV, ...episodes].sort((a, b) => a.daysAway - b.daysAway)

  return (
    <CollapsibleCard
      title="Coming soon"
      icon={<CalendarClock />}
      loading={loading}
      badge={items.length > 0 ? <span className="count-badge">{items.length}</span> : undefined}
    >
      {items.length === 0 ? (
        <p className="text-body text-fg-muted">
          No upcoming releases in your library. Add movies or series with a future release date.
        </p>
      ) : (
        <ul className="-mx-2 space-y-0.5">
          {items.map(item => (
            <li key={item.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onOpenDetail(item.tmdbId, item.type, items.map(x => ({ tmdbId: x.tmdbId, mediaType: x.type })))}
                className="row row-interactive min-w-0 flex-1 py-1.5 text-left"
              >
                <Poster data-popup-origin="" path={item.poster} size="w92" className="h-14 w-9 shrink-0 rounded-md" />
                <span className="min-w-0 flex-1">
                  <Truncate className="text-body font-medium text-fg">{item.title}</Truncate>
                  <span className="flex items-center gap-1 text-meta text-fg-muted tabular-nums">
                    {item.type === 'movie' ? <Film aria-hidden className="h-3 w-3" /> : <Tv aria-hidden className="h-3 w-3" />}
                    {item.dateLabel}
                  </span>
                </span>
                <span
                  data-tone={item.daysAway <= 7 ? 'warn' : undefined}
                  className={`shrink-0 text-meta font-semibold tabular-nums ${item.daysAway <= 7 ? 'tone-text' : 'text-fg-muted'}`}
                >
                  {upperFirst(inDays(item.daysAway))}
                </span>
              </button>
              {item.release && <BookmarkToggle look="icon" film={{ tmdbId: item.tmdbId, title: item.title, posterPath: item.poster, releaseDate: item.release }} />}
            </li>
          ))}
        </ul>
      )}
    </CollapsibleCard>
  )
}
