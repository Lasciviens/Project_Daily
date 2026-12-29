import { useRef } from 'react'
import { CalendarDays, Timer, X } from 'lucide-react'
import { StarRating } from '../../../shared/components/StarRating'
import { ToneDot } from '../../../shared/ui'
import { haptic } from '../../../shared/utils/haptics'
import { PlannedChip } from '../../items/components/LinkedPlanChips'
import { formatPlaytime } from '../api/playtimeFormat'
import { PLAY_STATUS_TONE } from '../playStatusTones'
import { STATUS_TEXT, formatDay, lastPlayedIso, playSeconds, type TgGame } from '../test-game/testGameModel'
import { useDetailState } from '../test-game/components/TgDetailState'
import type { PlayStatus } from '../types'
import { useTapGuard } from './useTapGuard'

const OPTIONS: PlayStatus[] = ['backlog', 'wishlist', 'playing', 'completed', 'dropped']
const CHIP = 'inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 text-meta font-medium tabular-nums text-fg-2 [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0'

/** What the owner does with a game: how long and when it was played, its status, its stars. One tap writes, so only a meant one does (useTapGuard). */
export function GameProgress({ game }: { game: TgGame }) {
  const { status, hiddenByStatus, autoHidden, rating, setStatus, setRating } = useDetailState(game)
  const box = useRef<HTMLDivElement>(null)
  const guard = useTapGuard(box)
  const seconds = playSeconds(game) ?? 0
  const last = lastPlayedIso(game)
  // A Steam app that is not a game hides itself while its status is undecided: Backlog would hide it again, and so
  // there is nothing to un-hide — only a deliberate status shows it.
  const mustDecide = autoHidden || (game.notAGame && hiddenByStatus)
  const pick = (s: PlayStatus) => { haptic('light'); setStatus(s) }
  return (
    // Held sideways a phone leaves about 160px between the popup's head and its buttons: the six statuses and the stars
    // take them, the facts come after.
    <div ref={box} {...guard} className="flex flex-col gap-4 [@media(max-height:499px)]:gap-1.5">
      <div className="flex flex-wrap items-center gap-2 [@media(max-height:499px)]:order-last">
        {seconds > 0 && <span className={CHIP} title="Play time, all together"><Timer aria-hidden />{formatPlaytime(seconds / 60)}</span>}
        {/* No date is "nothing recorded", not "never": ES-DE counts only what it launched, and old Steam games have hours without a date. */}
        {(last || seconds === 0) && <span className={CHIP}><CalendarDays aria-hidden />{last ? `Last played ${formatDay(last)}` : 'No recorded play'}</span>}
        <PlannedChip kind="game" id={game.id} />
      </div>
      <section>
        <h3 className="section-label mb-1.5 [@media(max-height:499px)]:sr-only">Status</h3>
        <div role="group" aria-label="Status" className="grid grid-cols-3 gap-2 md:grid-cols-2 [@media(max-height:499px)]:grid-cols-3 [@media(max-height:499px)]:gap-1.5 [@media(max-height:499px)]:[&>button]:h-10 md:[&>button]:gap-1.5 md:[&>button]:px-2">
          {OPTIONS.map(s => (
            <button
              key={s} type="button" data-tone={PLAY_STATUS_TONE[s]} aria-pressed={status === s} onClick={() => pick(s)}
              title={game.notAGame && s === 'backlog' ? 'Backlog — hides it: Steam does not list this as a game' : undefined} className="stage-option press-feedback"
            >
              <ToneDot tone={PLAY_STATUS_TONE[s]} /><span className="truncate">{STATUS_TEXT[s]}</span>
            </button>
          ))}
          <button
            type="button" data-tone={PLAY_STATUS_TONE.hidden} aria-pressed={hiddenByStatus} disabled={mustDecide}
            title={hiddenByStatus ? 'Hidden — show it again, as Backlog' : 'Hide — keep it out of the library; it remembers everything else'}
            onClick={() => pick(hiddenByStatus ? 'backlog' : 'hidden')} className="stage-option press-feedback"
          >
            <X aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{hiddenByStatus ? 'Hidden' : 'Hide'}</span>
          </button>
        </div>
        {mustDecide && (
          <p className="mt-1.5 text-meta text-fg-muted">
            {`${autoHidden ? 'Hidden automatically' : 'Hidden'}: ${game.library === 'playstation' ? 'PlayStation lists this as an app, not a game' : 'Steam does not list this as a game'}. Pick Wishlist, Playing, Completed or Dropped to show it.`}
          </p>
        )}
      </section>
      {/* The narrow column of a wide popup has no room for both on one line. */}
      <div className="flex min-h-[44px] items-center justify-between gap-2 md:flex-col md:items-start md:gap-0 [@media(max-height:499px)]:md:flex-row [@media(max-height:499px)]:md:items-center">
        <h3 className="section-label">Your rating</h3>
        <StarRating value={rating} onChange={setRating} onClear={() => setRating(null)} />
      </div>
    </div>
  )
}
