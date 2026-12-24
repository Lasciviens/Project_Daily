import { useMemo, useReducer, useRef, useState, type SyntheticEvent, type TouchEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { PopupNav } from '../../../shared/modals/usePopupSteps'
import { Truncate, cx } from '../../../shared/ui'
import { heroCandidates, platformInfo, type TgGame } from '../test-game/testGameModel'
import { firstLiveCover, isCoverLoaded, markCoverFailed, markCoverLoaded, reportCoverError } from '../test-game/components/coverCache'
import { NoCover } from '../test-game/components/NoCover'
import { TgCover } from '../test-game/components/TgCover'

// Anything smaller is a tracking pixel or a "no image" placeholder, not art.
const MIN_EDGE = 16
const RETRY_MS = 1200
const TURN = 'icon-btn !rounded-full !text-white hover:!bg-white/15 disabled:opacity-40'
/** How far a finger must go sideways over the picture to turn to the next game. */
const SWIPE_PX = 60

/**
 * The scene behind the head: the game's fan art or a screenshot, else its own cover, blurred. Walks `heroCandidates`
 * past the addresses the session knows are dead and tries a failed one once more before dropping it; the blurred cover
 * stands there until the picture has decoded.
 */
function Art({ game, settled }: { game: TgGame; settled: boolean }) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [retried, setRetried] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  // The attempt whose load just failed: hidden at once, also for an address that loaded fine earlier.
  const [failed, setFailed] = useState<string | null>(null)
  const candidates = useMemo(() => heroCandidates(game), [game])
  const live = firstLiveCover(candidates)
  const cached = isCoverLoaded(live)
  // Turning through the list passes a game every moment: only the one that stays downloads its big picture.
  const url = settled || cached ? live : null
  const attempt = url != null && retried === url ? `${url}#retry` : url

  function onError() {
    if (!url) return
    setFailed(attempt)
    if (reportCoverError(url) === 'retry') window.setTimeout(() => setRetried(url), RETRY_MS)
    else bump()
  }
  function onLoad(e: SyntheticEvent<HTMLImageElement>) {
    if (!url) return
    if (e.currentTarget.naturalWidth < MIN_EDGE || e.currentTarget.naturalHeight < MIN_EDGE) { markCoverFailed(url); bump(); return }
    markCoverLoaded(url)
    setShown(url)
  }
  const visible = url != null && failed !== attempt && (cached || shown === url)
  return (
    <>
      {!visible && <span aria-hidden className="absolute inset-0 scale-125 opacity-60 blur-2xl"><TgCover game={game} mode="cover" /></span>}
      {url && (
        <img
          key={attempt ?? undefined} src={url} alt="" decoding="async" fetchPriority="high" draggable={false} onLoad={onLoad} onError={onError}
          className={cx('absolute inset-0 h-full w-full object-cover object-[center_25%]', !visible && 'opacity-0')}
        />
      )}
    </>
  )
}

/** "Steam · 2024 · Action, Adventure" — only what there is. */
function subtitle(g: TgGame, steamGenre?: string): string {
  const genres = (g.genres ?? []).map(x => x.trim()).filter(Boolean)
  return [platformInfo(g.platformKey).name, g.release_year ? String(g.release_year) : null, genres.join(', ') || steamGenre].filter(Boolean).join(' · ')
}

/**
 * The popup's head, always on screen: the art, the cover over its edge, the title and its line. Previous / next stand
 * beside the ×; a sideways swipe over the picture does the same.
 */
export function GameHead({ game, settled, steamGenre, nav, onBack }: {
  game: TgGame
  /** The popup rests on this game (its big picture may load). */
  settled: boolean
  steamGenre?: string
  nav?: PopupNav
  onBack?: () => void
}) {
  const from = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: TouchEvent) => { from.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }
  const onTouchEnd = (e: TouchEvent) => {
    const start = from.current, end = e.changedTouches[0]
    from.current = null
    if (!start || !end) return
    const dx = end.clientX - start.x
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(end.clientY - start.y) * 1.5) return
    if (dx > 0) nav?.onPrev?.(); else nav?.onNext?.()
  }
  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="relative h-28 overflow-hidden bg-scrim [@media(max-height:499px)]:h-14 [@media(min-height:900px)]:sm:h-40">
        <Art key={game.id} game={game} settled={settled} />
        <span aria-hidden className="absolute inset-0 bg-gradient-to-b from-scrim/45 via-scrim/10 to-transparent" />
        {nav && (
          <>
            <span className="absolute left-3 top-3 [@media(max-height:499px)]:left-auto [@media(max-height:499px)]:right-[9.75rem] rounded-full bg-scrim/55 px-2 py-0.5 text-micro font-semibold tabular-nums text-white">
              {`${nav.position.toLocaleString('en-GB')} / ${nav.total.toLocaleString('en-GB')}`}
            </span>
            <span className="absolute right-16 top-2 flex rounded-full bg-scrim/55 text-white">
              <button type="button" onClick={nav.onPrev} disabled={!nav.onPrev} aria-label="Previous game" title="Previous game (←)" className={TURN}>
                <ChevronLeft aria-hidden className="h-[18px] w-[18px]" />
              </button>
              <button type="button" onClick={nav.onNext} disabled={!nav.onNext} aria-label="Next game" title="Next game (→)" className={TURN}>
                <ChevronRight aria-hidden className="h-[18px] w-[18px]" />
              </button>
            </span>
          </>
        )}
        {onBack && (
          <button type="button" onClick={onBack} title="Back to the game before" className="absolute left-3 top-2 flex min-h-[44px] items-center gap-1 rounded-control bg-surface/90 px-2 text-meta font-semibold text-fg hover:bg-surface">
            <ChevronLeft aria-hidden className="h-4 w-4" /> Back
          </button>
        )}
      </div>
      <div className="flex gap-3.5 px-4 pb-1 sm:px-5">
        {/* The room of a 3:4 box; the art stands on its bottom edge in its own shape. */}
        <span className="relative -mt-16 flex h-[8.5rem] w-[6.375rem] shrink-0 items-end [@media(max-height:499px)]:-mt-8 [@media(max-height:499px)]:h-20 [@media(max-height:499px)]:w-[3.75rem]">
          <span className="block w-full rounded-row bg-surface-2 shadow-float ring-2 ring-surface">
            <TgCover key={game.id} game={game} mode="box" eager empty={<span className="relative block aspect-[3/4]"><NoCover game={game} /></span>} />
          </span>
        </span>
        <div className="min-w-0 flex-1 self-center py-2.5">
          {/* The head keeps its height: a very long title opens a bubble with all of it. */}
          <Truncate as="h2" lines={2} reveal="popover" className="text-title font-bold tracking-tight text-fg">{game.title}</Truncate>
          <Truncate as="p" className="mt-0.5 text-body text-fg-muted">{subtitle(game, steamGenre)}</Truncate>
        </div>
      </div>
    </div>
  )
}
