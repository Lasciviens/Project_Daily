import { formatDay, lastPlayedIso, platformInfo, starsFromRating, type TgGame } from '../testGameModel'
import type { TgaTile } from './tgAnalyticsModel'
import { hoursOf } from './tgAnalyticsDrillCopy'
import { GameThumb } from './GameThumb'
import { TgStars } from './TgStars'
import { Truncate } from '../../../../shared/ui/Truncate'


/** The right-hand figure for a row: what this tile is about. */
function Figure({ kind, game }: { kind: TgaTile; game: TgGame }) {
  if (kind === 'rating') {
    const stars = starsFromRating(game.rating) ?? 0
    return (
      <span className="flex flex-col items-end gap-1">
        <span className="text-body font-semibold tabular-nums text-fg">{stars.toFixed(1)}</span>
        <TgStars stars={stars} size={11} />
      </span>
    )
  }
  if (kind === 'completed') {
    return <span className="text-body font-semibold tabular-nums text-fg">{game.finished_at ? formatDay(game.finished_at) : 'No date'}</span>
  }
  return <span className="text-body font-semibold tabular-nums text-fg">{hoursOf(game) ?? '—'}</span>
}

/** The muted second line: platform, then whatever the figure doesn't already say. */
function detail(kind: TgaTile, game: TgGame): string {
  const parts = [platformInfo(game.platformKey).short]
  const last = lastPlayedIso(game)
  if (kind === 'completed') {
    const h = hoursOf(game)
    if (h) parts.push(`${h} played`)
  } else {
    const h = hoursOf(game)
    parts.push(last ? `last played ${formatDay(last)}` : h ? `${h} played` : 'no recorded play')
  }
  return parts.join(' · ')
}

/** One button per game; a tap opens that game's details. */
export function TgAnalyticsDrillList({ kind, games, onPick }: {
  kind: TgaTile
  games: TgGame[]
  onPick: (id: string) => void
}) {
  return (
    <ol className="flex flex-col">
      {games.map((game, i) => (
        <li key={game.id}>
          <button
            type="button"
            onClick={() => onPick(game.id)}
            className="grid min-h-12 w-full grid-cols-[1.4rem_1.875rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-control px-2 py-1.5 text-left transition-colors [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:none)]:active:bg-surface-hover"
          >
            <span className="text-right text-meta font-semibold tabular-nums text-fg-muted">{i + 1}</span>
            <GameThumb game={game} fit="contain" className="h-10 w-[1.875rem]" />
            <span className="min-w-0">
              <Truncate className="text-body font-medium text-fg">{game.title}</Truncate>
              <Truncate className="mt-0.5 text-meta text-fg-muted">{detail(kind, game)}</Truncate>
            </span>
            <Figure kind={kind} game={game} />
          </button>
        </li>
      ))}
    </ol>
  )
}
