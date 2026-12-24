import type { ReactNode } from 'react'
import { Check, Clock, Film, Heart, ListPlus, Pause, Play, Star, Ticket, X, type LucideIcon } from 'lucide-react'
import { posterUrl } from '../../../integrations/tmdb/client'
import { CoverBand, CoverTile } from '../../../shared/ui/CoverTile'
import { Truncate } from '../../../shared/ui/Truncate'
import { BUCKET_LABEL, BUCKET_TONE, type LibraryBucket } from '../libraryModel'
import { formatDate } from '../../../shared/utils/dateFormat'
import { coverLanguage } from '../discoverModel'
import type { BookmarkFilm } from '../bookmarks/bookmarkRules'
import { BookmarkToggle } from './BookmarkToggle'

// Rotten Tomatoes' own identity colours (fresh tomato / rotten splat) — brand
// literals like Strava orange, never theme tokens.
const RT_FRESH = '#FA320A'
const RT_ROTTEN = '#0AC855'

// Short enough to fit the belt on the smallest cover.
const RIBBON: Record<LibraryBucket, string> = { completed: 'Completed', watching: 'Watching', paused: 'Paused', coming: 'Soon', wishlist: 'Wishlist', dropped: 'Dropped' }

/** Every poster grid's column rule: three covers across a phone, bigger covers (9rem+) from a 40rem grid; columns share the row.
 *  `scroll-rise`: covers fade and rise in as they scroll onto the screen (THEME §7). */
export const POSTER_GRID = 'scroll-rise grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-x-2.5 gap-y-3 @[40rem]:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] @[40rem]:gap-3'
/** Discover, which spans the whole page: bigger posters once the grid is wide (fewer, larger tiles). */
export const DISCOVER_GRID = `${POSTER_GRID} @[70rem]:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] @[70rem]:gap-4`

interface Props {
  look?: 'A' | 'B'
  rating?: number | null
  posterPath: string | null
  title: string
  /** One line under the title (year, type…). Your own rating is never on the cover. */
  meta?: ReactNode
  /** Library status → the corner ribbon. */
  bucket?: LibraryBucket | null
  /** Rotten Tomatoes Tomatometer → the banner along the bottom of the cover. */
  rt?: number | null
  favorite?: boolean
  cinema?: boolean
  onOpen: () => void
  /** A corner action (e.g. remove from a list), drawn over the top right. */
  corner?: ReactNode
  dimmed?: boolean
  /** A small cover (a strip): a status dot instead of the belt, no RT banner. */
  compact?: boolean
  /** TMDB original language (ISO 639-1) → its full name along the bottom, only when not English. */
  language?: string | null
  /** Release date (yyyy-MM-dd) — printed under "Soon" on a coming-soon belt. */
  releaseDate?: string | null
  /** A film: the weekly report's bookmark toggle in the top-right corner while it isn't out yet (BookmarkToggle). */
  bookmark?: BookmarkFilm | null
}

/** One cover (`CoverTile`, shared with Games): status ribbon top-left, Rotten Tomatoes + language band at the bottom, cinema and favourite marks. */
const STATUS_ICON: Record<LibraryBucket, LucideIcon> = { completed: Check, watching: Play, paused: Pause, coming: Clock, wishlist: ListPlus, dropped: X }

export function PosterTile({ look, rating, posterPath, title, meta, bucket, rt, favorite, cinema, onOpen, corner, dimmed, compact, language, releaseDate, bookmark }: Props) {
  const lang = compact ? null : coverLanguage(language)
  const showRt = rt != null && !compact
  const soonDate = bucket === 'coming' && releaseDate ? formatDate(releaseDate) : null
  return (
    <div className="relative min-w-0">
      <CoverTile onClick={onOpen} title={title} line={look !== 'B' ? meta : (
        <span className="flex items-center justify-between gap-1">
          <span>{soonDate ?? meta}</span>
          {rating != null && <span className="flex items-center gap-0.5 font-semibold text-fg-2"><Star aria-label="Your rating" className="h-3 w-3 fill-current text-star" />{rating}</span>}
        </span>
      )} cover={(
        <>
          {!posterPath && <span className="absolute inset-0 grid place-items-center text-fg-faint"><Film aria-hidden className="h-7 w-7" /></span>}
          {posterPath && <img
            src={posterUrl(posterPath, compact ? 'w185' : 'w342')}
            alt=""
            loading="lazy"
            decoding="async"
            className={`h-full w-full object-cover transition-[filter] duration-150 group-hover:brightness-90 ${dimmed ? 'grayscale' : ''}`}
          />}
          {bucket && !compact && look === 'B' && (() => { const I = STATUS_ICON[bucket]; return (
            <span aria-hidden data-tone={BUCKET_TONE[bucket]} title={BUCKET_LABEL[bucket]} className="poster-belt absolute left-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full shadow"><I className="h-3.5 w-3.5" strokeWidth={2.75} /></span>
          ) })()}
          {bucket && !compact && look !== 'B' && (
            // The status as a belt across the top-left corner. Sized in cqw
            // (the cover's own width) so its centre sits on the corner's 45°
            // line at every cover size and the label never meets an edge.
            <span
              aria-hidden
              data-tone={BUCKET_TONE[bucket]}
              className="poster-belt pointer-events-none absolute left-[25cqw] top-[25cqw] w-[110cqw] -translate-x-1/2 -translate-y-1/2 -rotate-45 py-[3px] text-center text-[length:min(0.6875rem,8.4cqw)] font-bold uppercase leading-none tracking-[0.04em] shadow"
            >
              {RIBBON[bucket]}
              {soonDate && <span className="mt-0.5 block text-[0.85em] font-semibold normal-case tracking-normal tabular-nums">{soonDate}</span>}
            </span>
          )}
          {bucket && compact && (
            <span aria-hidden data-tone={BUCKET_TONE[bucket]} title={BUCKET_LABEL[bucket]}
              className="poster-belt absolute left-1 top-1 grid h-5 w-5 place-items-center rounded-full shadow">
              {bucket === 'completed' ? <Check className="h-3 w-3" strokeWidth={3} /> : <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
          )}
          {(showRt || lang) && (
            // One band along the bottom: Rotten Tomatoes on the left, the
            // original language (full name) on the right — either one alone is centred.
            <CoverBand className={showRt && lang ? 'justify-between' : 'justify-center'}>
              {showRt && (
                <span className="flex shrink-0 items-center gap-1">
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: rt! >= 60 ? RT_FRESH : RT_ROTTEN }} />
                  <span aria-hidden className="opacity-80">RT</span> {rt}%<span className="sr-only"> on Rotten Tomatoes</span>
                </span>
              )}
              {lang && <span className="sr-only">Original language </span>}
              {lang && (
                <>
                  {showRt && <span className="font-semibold uppercase @[8rem]:hidden">{language}</span>}
                  <Truncate className={showRt ? 'hidden min-w-0 font-semibold @[8rem]:block' : 'min-w-0 font-semibold'} fullText={`Original language: ${lang}`}>{lang}</Truncate>
                </>
              )}
            </CoverBand>
          )}
          {(cinema || favorite) && (
            <span className="absolute right-1 top-1 flex flex-col items-end gap-1">
              {favorite && <span title="Favorite" className="grid h-6 w-6 place-items-center rounded-full bg-scrim/65 text-white"><Heart aria-label="Favorite" className="h-3 w-3 fill-current" /></span>}
              {cinema && <span title="Watched at a cinema" className="grid h-6 w-6 place-items-center rounded-full bg-scrim/65 text-white"><Ticket aria-label="Watched at a cinema" className="h-3.5 w-3.5" /></span>}
            </span>
          )}
          {bucket && <span className="sr-only">{BUCKET_LABEL[bucket]}</span>}
        </>
      )} />
      {(corner || bookmark) && (
        <div className={`absolute ${cinema || favorite ? 'right-8' : 'right-1'} top-1 flex items-start gap-1`}>
          {bookmark && <BookmarkToggle film={bookmark} look="cover" />}
          {corner}
        </div>
      )}
    </div>
  )
}
