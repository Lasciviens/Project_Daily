import type { ReactNode } from 'react'
import { Heart, Star, Ticket } from 'lucide-react'
import { Poster } from '../../../integrations/tmdb/Poster'
import { CoverBand, CoverTile } from '../../../shared/ui/CoverTile'
import { Truncate } from '../../../shared/ui/Truncate'
import { BUCKET_LABEL, type LibraryBucket } from '../libraryModel'
import { coverLanguage } from '../discoverModel'
import type { BookmarkFilm } from '../bookmarks/bookmarkRules'
import { BookmarkToggle } from './BookmarkToggle'
import { StatusMark } from './StatusMark'

// Rotten Tomatoes' own identity colours (fresh tomato / rotten splat) — brand
// literals like Strava orange, never theme tokens.
const RT_FRESH = '#FA320A'
const RT_ROTTEN = '#0AC855'

/** Every poster grid's column rule: three covers across a phone, bigger covers (9rem+) from a 40rem grid; columns share the row. */
export const POSTER_COLUMNS = 'grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-x-2.5 gap-y-3 @[40rem]:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] @[40rem]:gap-3'
/** …in a grid that has all its covers in the page: they fade and rise in as they scroll onto the screen (THEME §7). */
export const POSTER_GRID = `scroll-rise ${POSTER_COLUMNS}`
/** Discover, which spans the whole page: bigger posters once the grid is wide (fewer, larger tiles). */
export const DISCOVER_GRID = `${POSTER_GRID} @[70rem]:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] @[70rem]:gap-4`

interface Props {
  posterPath: string | null
  title: string
  /** One line under the title (year or coming date, type…). */
  meta?: string
  /** Your own rating → the end of that line, never on the cover. The library's covers have it. */
  rating?: number | null
  /** Library status → its mark on the cover (StatusMark). */
  bucket?: LibraryBucket | null
  /** Rotten Tomatoes Tomatometer → the banner along the bottom of the cover. */
  rt?: number | null
  favorite?: boolean
  cinema?: boolean
  onOpen: () => void
  /** A corner action (e.g. remove from a list), drawn over the top right. */
  corner?: ReactNode
  dimmed?: boolean
  /** A small cover (a strip): a smaller mark, no band. */
  compact?: boolean
  /** TMDB original language (ISO 639-1) → its full name along the bottom, only when not English. */
  language?: string | null
  /** A film: the weekly report's bookmark toggle in the top-right corner while it isn't out yet (BookmarkToggle). */
  bookmark?: BookmarkFilm | null
}

/** One cover (`CoverTile`, shared with Games): the status's mark top-left, Rotten Tomatoes + language band at the bottom, cinema and favourite marks. */
export function PosterTile({ posterPath, title, meta, rating, bucket, rt, favorite, cinema, onOpen, corner, dimmed, compact, language, bookmark }: Props) {
  const lang = compact ? null : coverLanguage(language)
  const showRt = rt != null && !compact
  return (
    <div className="relative min-w-0">
      <CoverTile onClick={onOpen} title={title} coverTip={bucket ? BUCKET_LABEL[bucket] : undefined} line={rating == null ? meta : (
        <span className="flex items-center justify-between gap-1">
          <span>{meta}</span>
          <span className="flex shrink-0 items-center gap-0.5 font-semibold text-fg-2"><Star aria-hidden className="h-3 w-3 fill-star text-star" strokeWidth={0} /><span className="sr-only">Your rating </span>{rating}</span>
        </span>
      )} cover={(
        <>
          <Poster path={posterPath} size={compact ? 'w185' : 'w342'} className={`h-full w-full transition-[filter] duration-150 group-hover:brightness-90 ${dimmed ? 'grayscale' : ''}`} />
          {bucket && <StatusMark bucket={bucket} small={compact} />}
          {(showRt || lang) && (
            // One band along the bottom: Rotten Tomatoes on the left, the
            // original language (full name) on the right — either one alone is centred.
            <CoverBand className={showRt && lang ? 'justify-between' : 'justify-center'}>
              {showRt && (
                <span className="flex shrink-0 items-center gap-1">
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: rt! >= 60 ? RT_FRESH : RT_ROTTEN }} />
                  {/* The smallest covers (a small Display scale) have room for the number and the language only. */}
                  <span aria-hidden className={lang ? 'hidden opacity-80 @[92px]:inline' : 'opacity-80'}>RT</span> {rt}%<span className="sr-only"> on Rotten Tomatoes</span>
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
