import { formatDay, platformInfo } from '../testGameModel'
import type { TgaPlayingBreakdown } from './tgAnalyticsMore'
import { TGA_PRESS, fmtInt, plural } from './tgAnalyticsFormat'
import { idleLabel, idleSplit } from './tgAnalyticsDrillCopy'
import { openGame } from '../../openGame'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { GameThumb } from './GameThumb'
import { TgAnalyticsCard } from './TgAnalyticsCard'
import { Button, Truncate } from '../../../../shared/ui'

const SHOWN = 6

/**
 * Games marked Playing that haven't had a session in 60 days, longest idle
 * first. An importer promotes a game with real hours to Playing but never
 * demotes it, so this is where "Playing" quietly stops being true. Always the
 * whole library: an idle game has no session inside a shorter window. Absent
 * when nothing is idle.
 */
export function TgAnalyticsIdle({ breakdown, windowed, className = '' }: {
  breakdown: TgaPlayingBreakdown
  windowed: boolean
  className?: string
}) {
  const handoff = useAnalyticsHandoff()
  const { stale } = breakdown
  if (stale.length === 0) return null
  const more = stale.length - SHOWN

  return (
    <TgAnalyticsCard label="Playing, but idle" meta={`${fmtInt(breakdown.total)} playing`} className={className}>
      {/* The split is too long for the header's one truncating line. */}
      <p className="-mt-1 mb-3 text-meta text-fg-muted">
        {idleSplit(breakdown)}{windowed && ' · across the whole library, not only this window'}
      </p>
      <ul className="flex flex-col @[40rem]:grid @[40rem]:grid-cols-2 @[40rem]:gap-x-8">
        {stale.slice(0, SHOWN).map(({ game, last, idleDays }) => (
          <li key={game.id}>
            <button
              type="button"
              onClick={() => openGame(game.id)}
              aria-label={`${game.title}, ${idleLabel(idleDays)}. Open details`}
              className={`${TGA_PRESS} -mx-2 grid w-[calc(100%+1rem)] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 px-2 py-1`}
            >
              <GameThumb game={game} fit="contain" className="h-11 w-8" />
              <span className="min-w-0">
                <Truncate className="text-body font-medium text-fg">{game.title}</Truncate>
                <Truncate className="mt-0.5 text-meta text-fg-muted">
                  {`${platformInfo(game.platformKey).short} · ${last ? `last played ${formatDay(last)}` : 'no session recorded'}`}
                </Truncate>
              </span>
              <span className="whitespace-nowrap text-right text-body font-semibold tabular-nums text-fg-2">
                {idleDays == null ? '—' : idleLabel(idleDays)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-3">
          <span className="text-meta text-fg-muted">{plural(more, 'more idle game')}</span>
          <Button size="sm" tip={`Show all ${fmtInt(stale.length)} idle Playing games in the library`} onClick={() => handoff.open('Playing, idle 60+ days', stale.map(x => x.game), { status: 'playing', wholeLibrary: true })}>All idle · {fmtInt(stale.length)}</Button>
        </div>
      )}
    </TgAnalyticsCard>
  )
}
