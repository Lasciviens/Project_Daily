import { Sparkles } from 'lucide-react'
import type { TgGame } from '../testGameModel'
import { fmtScore, worthNextSubline } from './tgAnalyticsCollection'
import { openGame } from '../../openGame'
import { GameThumb } from './GameThumb'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { Truncate } from '../../../../shared/ui/Truncate'
import { TGA_PRESS } from './tgAnalyticsFormat'

/**
 * Games with no recorded play that the community rates highest (80 or more),
 * best first. It reads the whole library, not the time window: an unplayed
 * game has no date to fall inside one.
 */
export function TgAnalyticsWorthNext({ items, windowed = false, className = '' }: {
  items: { game: TgGame; score: number }[]
  /** A time window is picked — say that this card ignores it. */
  windowed?: boolean
  className?: string
}) {
  return (
    <TgAnalyticsCard label="Worth playing next" meta={items.length ? 'by community score' : undefined} className={className}>
      {items.length ? (
        <>
          <ol className="flex flex-col @[40rem]:grid @[40rem]:grid-cols-2 @[40rem]:gap-x-8">
            {items.map(({ game, score }) => (
              <li key={game.id}>
                <button
                  type="button"
                  onClick={() => openGame(game.id)}
                  aria-label={`${game.title}, community score ${fmtScore(score)} of 100. Open details`}
                  className={`${TGA_PRESS} -mx-2 grid w-[calc(100%+1rem)] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 px-2 py-1`}
                >
                  <GameThumb game={game} fit="contain" className="h-11 w-8" />
                  <span className="min-w-0">
                    <Truncate className="text-body font-medium text-fg">{game.title}</Truncate>
                    <Truncate className="mt-0.5 text-meta text-fg-muted">{worthNextSubline(game)}</Truncate>
                  </span>
                  <span
                    title="Community score, out of 100"
                    className="inline-flex h-6 min-w-[2.25rem] items-center justify-center rounded-full bg-accent-50 px-2 text-meta font-semibold tabular-nums text-accent-600"
                  >
                    {fmtScore(score)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-meta leading-relaxed text-fg-muted">
            No recorded play and a community score of 80 or more; dropped and completed games are left out
            {windowed ? '. Reads the whole library — the time window doesn’t apply here.' : '.'}
          </p>
        </>
      ) : (
        <TgAnalyticsEmpty
          icon={Sparkles} title="Nothing to suggest"
          hint="Nothing unplayed scores 80 or more — or scores haven’t been scraped yet."
        />
      )}
    </TgAnalyticsCard>
  )
}
