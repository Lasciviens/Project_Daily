import { useEffect, useRef, useState, type TouchEvent } from 'react'
import { ArrowUp, ChevronLeft, ChevronRight, Repeat } from 'lucide-react'
import { posterUrl } from '../../../integrations/tmdb/client'
import { useNextEpisode } from '../hooks/useNextEpisode'
import { useMovieFull, useTVFull } from '../hooks/useTMDB'
import { rewatchOf, rewatchingWords } from '../rewatch'
import type { MediaType, UserMovieEntry, UserTVEntry } from '../types'
import { PosterLightbox } from './PosterLightbox'

const NAV_BTN = 'absolute bottom-3 z-10 grid h-11 w-11 place-items-center sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 rounded-full bg-scrim/55 text-white backdrop-blur-sm transition-colors hover:bg-scrim/80 disabled:pointer-events-none disabled:opacity-0'

/** Hero height; MediaDetailBody's sticky rail subtracts it to fit under it. A short screen (a phone on its side) keeps most of it for the page. */
const HERO_H = 'h-36 sm:h-56', HERO_MOST = '36dvh'

interface Props {
  tmdbId: number
  mediaType: MediaType
  userEntry?: UserMovieEntry | UserTVEntry | null
  /** Shown when something was opened inside this popup: back to the one before. */
  onBack?: () => void
  /** The page went down to an episode by itself: the way back up. */
  onUp?: () => void
  /** Previous / next title of the list this popup was opened from. */
  nav?: { position: number; total: number; onPrev?: () => void; onNext?: () => void }
}

/** The title popup's header: the backdrop with the poster, the name and TMDB's score, and the way to the list's titles before and after it. */
export function TitleHero({ tmdbId, mediaType, userEntry, onBack, onUp, nav }: Props) {
  const again = rewatchOf(userEntry)
  const show = again && mediaType === 'tv' && userEntry && 'tv_series' in userEntry ? userEntry : null
  const round = useNextEpisode(show?.id ?? null, show ? tmdbId : null, show?.tv_series.number_of_episodes ?? null).data?.rewatch
  // Phones: both arrows sit bottom-right, clear of the close button; sm+: one on each side.
  // ← / → step through the list, except while typing (the note, a date).
  const navRef = useRef(nav)
  useEffect(() => { navRef.current = nav })
  // The header poster opens big; while it is open the arrows don't step titles.
  const [zoom, setZoom] = useState(false)
  const zoomRef = useRef(zoom)
  useEffect(() => { zoomRef.current = zoom })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (zoomRef.current || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || t?.closest('input, textarea, select, .select-button, [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft' && navRef.current?.onPrev) { e.preventDefault(); navRef.current.onPrev() }
      if (e.key === 'ArrowRight' && navRef.current?.onNext) { e.preventDefault(); navRef.current.onNext() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // A horizontal swipe on the picture does the same on a touch screen.
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const onSwipeStart = (e: TouchEvent) => { const t = e.touches[0]; swipe.current = { x: t.clientX, y: t.clientY } }
  const onSwipeEnd = (e: TouchEvent) => {
    const start = swipe.current
    swipe.current = null
    const t = e.changedTouches[0]
    if (!start || !t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    if (dx > 0) navRef.current?.onPrev?.()
    else navRef.current?.onNext?.()
  }
  const movie = useMovieFull(mediaType === 'movie' ? tmdbId : null).data
  const tv = useTVFull(mediaType === 'tv' ? tmdbId : null).data
  const detail = movie ?? tv

  const title = movie?.title ?? tv?.name ?? ''
  const year = (movie?.release_date ?? tv?.first_air_date)?.slice(0, 4) ?? ''

  const backdrop = detail?.backdrop_path
    ? `https://image.tmdb.org/t/p/w780${detail.backdrop_path}`
    : null

  return (
    <>
      <div className={`relative ${HERO_H} shrink-0 bg-scrim`} style={{ maxHeight: HERO_MOST }} onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd}>
        {backdrop && <img src={backdrop} alt="" className="h-full w-full object-cover object-[center_25%]" />}
        {/* The picture loses its light from top to bottom: 90 % at the top, none at the bottom edge. */}
        <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(var(--scrim)/0.1)_0%,rgb(var(--scrim)/0.45)_55%,rgb(var(--scrim)/1)_100%)]" />
        {nav && (
          <>
            <button type="button" onClick={nav.onPrev} disabled={!nav.onPrev} aria-label="Previous title" className={`${NAV_BTN} right-14 sm:left-2 sm:right-auto`}>
              <ChevronLeft aria-hidden className="h-5 w-5" />
            </button>
            <button type="button" onClick={nav.onNext} disabled={!nav.onNext} aria-label="Next title" className={`${NAV_BTN} right-2`}>
              <ChevronRight aria-hidden className="h-5 w-5" />
            </button>
            <span className="absolute left-3 top-3 rounded-full bg-scrim/55 px-2 py-0.5 text-micro font-semibold text-white tabular-nums">
              {nav.position} / {nav.total}
            </span>
          </>
        )}
        {onBack && (
          <button type="button" onClick={onBack} className="absolute left-3 top-2 flex min-h-[44px] items-center gap-1 rounded-control bg-surface/90 px-2 text-meta font-semibold text-fg hover:bg-surface">
            <ChevronLeft aria-hidden className="h-4 w-4" /> Back
          </button>
        )}
        {onUp && (
          <button type="button" title="Details — back up to the facts and your controls" onClick={onUp} className="absolute right-16 top-2 flex min-h-[44px] items-center gap-1 rounded-control bg-surface/90 px-2 text-meta font-semibold text-fg hover:bg-surface">
            <ArrowUp aria-hidden className="h-4 w-4" /> Details
          </button>
        )}
        <div className={`absolute bottom-0 left-0 p-4 ${nav ? 'pr-28 sm:px-14' : ''}`}>
          <div className="flex items-end gap-3">
            {detail?.poster_path && (
              <button
                type="button"
                onClick={() => setZoom(true)}
                aria-label={`Show the ${title} poster bigger`}
                title="Show the poster bigger"
                className="relative w-10 shrink-0 overflow-hidden rounded-md ring-1 ring-white/20 transition hover:ring-white/70 after:absolute after:-inset-1 after:content-['']"
              >
                <img src={posterUrl(detail.poster_path, 'w92')} alt="" className="block w-full" />
              </button>
            )}
            <div>
              {title && <h2 className="text-title font-semibold leading-tight text-white">{title}</h2>}
              <div className="flex items-center gap-2 text-meta text-white/70 tabular-nums">
                {year && <span>{year}</span>}
                {detail?.vote_average ? <span title="Average rating from TMDB users, out of 10">TMDB ★ {detail.vote_average.toFixed(1)}/10</span> : null}
              </div>
              {again && (
                <p className="mt-0.5 flex items-center gap-1 text-meta font-semibold text-white tabular-nums">
                  <Repeat aria-hidden className="h-3.5 w-3.5 shrink-0" />
                  <span>{rewatchingWords(again.time)}{round && ` · ${round.done} of ${round.total}`}</span>
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
      {zoom && detail?.poster_path && <PosterLightbox path={detail.poster_path} title={title} onClose={() => setZoom(false)} />}
    </>
  )
}
