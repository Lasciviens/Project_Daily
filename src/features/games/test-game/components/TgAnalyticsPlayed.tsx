import { useState } from 'react'
import { History, Hourglass, Rocket } from 'lucide-react'
import { formatPlaytime } from '../../api/playtimeFormat'
import { formatDay, type TgGame } from '../testGameModel'
import type { TgaPlayed } from './tgAnalyticsModel'
import { fmtHours } from './tgAnalyticsData'
import { TGA_BAR, TGA_PRESS, plural } from './tgAnalyticsFormat'
import { playedSubline } from './tgAnalyticsPlay'
import { GameThumb } from './GameThumb'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { TgSegmented } from './scrape/TgScrapeParts'
import { openGame } from '../../openGame'
import { Truncate } from '../../../../shared/ui/Truncate'

// Columns follow the card, and the item count follows the columns so no row
// is left half-empty: 3×2 narrow, 4×2 in a monitor's one-column card, 6×1 wide.
const RECENT_GRID = [
  'grid grid-cols-3 gap-x-3 gap-y-4 [&>li:nth-child(n+7)]:hidden',
  '@[26rem]:grid-cols-4 @[26rem]:[&>li:nth-child(n+7)]:block',
  '@[40rem]:grid-cols-6 @[40rem]:gap-x-4 @[40rem]:[&>li:nth-child(n+7)]:hidden',
].join(' ')

const hours = (seconds: number | null) => (seconds ? formatPlaytime(seconds / 60) : '—')

type Rank = 'time' | 'launches'
const RANKS: { value: Rank; label: string }[] = [{ value: 'time', label: 'Play time' }, { value: 'launches', label: 'Launches' }]

interface Launched { game: TgGame; launches: number; seconds: number | null; last: string | null }
interface Line { game: TgGame; last: string | null; amount: number; value: string }

function Row({ line, rank, top, mode }: { line: Line; rank: number; top: number; mode: Rank }) {
  const { game, last, amount, value } = line
  const sub = playedSubline(game, last, fmtHours, mode)
  return (
    <li>
      <button type="button" onClick={() => openGame(game.id)} aria-label={`${game.title}, ${value}. Open details`}
        className={`${TGA_PRESS} -mx-2 grid w-[calc(100%+1rem)] grid-cols-[1.1rem_32px_minmax(0,1fr)_auto] items-center gap-x-3 px-2 py-1`}>
        <span className="text-right text-meta font-semibold tabular-nums text-fg-muted">{rank}</span>
        <GameThumb game={game} fit="contain" className="h-11 w-8" />
        <span className="min-w-0">
          <Truncate className="text-body font-medium text-fg">{game.title}</Truncate>
          {/* Two lines in a narrow card: one cut the last-played date off every row. */}
          <Truncate lines={2} className="mt-0.5 text-meta leading-snug text-fg-muted">{sub}</Truncate>
          <span aria-hidden className={`mt-1 block h-1 rounded-full ${TGA_BAR} opacity-80`} style={{ width: `max(4px, ${(amount / top) * 100}%)` }} />
        </span>
        <span className="self-start whitespace-nowrap pt-px text-right text-body font-semibold tabular-nums text-fg">{value}</span>
      </button>
    </li>
  )
}

/**
 * The games with the most recorded time — or, switched, the most launches
 * (ES-DE and PlayStation count them; Steam doesn't). A thin bar under each
 * title is its share of the leader.
 */
export function TgAnalyticsMostPlayed({ items, launched }: { items: TgaPlayed[]; launched: Launched[] }) {
  const [mode, setMode] = useState<Rank>('time')
  const lines: Line[] = mode === 'time'
    ? items.map(x => ({ game: x.game, last: x.last, amount: x.seconds ?? 0, value: hours(x.seconds) }))
    : launched.map(x => ({ game: x.game, last: x.last, amount: x.launches, value: plural(x.launches, 'launch', 'launches') }))
  const top = lines[0]?.amount || 1
  const any = items.length > 0 || launched.length > 0

  return (
    <TgAnalyticsCard label="Most played" meta={lines.length ? (mode === 'time' ? 'lifetime play time' : 'lifetime launches') : undefined}>
      {any && <TgSegmented size="sm" label="Rank games by" value={mode} options={RANKS} onChange={setMode} />}
      {lines.length ? (
        <ol className="mt-3 flex flex-col @[40rem]:grid @[40rem]:grid-cols-2 @[40rem]:gap-x-8">
          {lines.map((line, i) => <Row key={line.game.id} line={line} rank={i + 1} top={top} mode={mode} />)}
        </ol>
      ) : mode === 'launches' ? (
        <TgAnalyticsEmpty icon={Rocket} title="No launches recorded" hint="ES-DE and PlayStation count them, Steam doesn’t." />
      ) : (
        <TgAnalyticsEmpty icon={Hourglass} title="No play time recorded" hint="ES-DE, Steam and PlayStation report hours here after their next sync." />
      )}
    </TgAnalyticsCard>
  )
}

/** The latest sessions as covers — a grid that wraps, never a sideways scroller. */
export function TgAnalyticsRecent({ items, className = '' }: { items: TgaPlayed[]; className?: string }) {
  return (
    <TgAnalyticsCard label="Recently played" meta={items.length ? 'latest session first' : undefined} className={className}>
      {items.length ? (
        <ul className={RECENT_GRID}>
          {items.map(({ game, seconds, last }) => (
            <li key={game.id} className="min-w-0">
              <button type="button" onClick={() => openGame(game.id)} aria-label={`${game.title}, last played ${formatDay(last)}${seconds ? `, ${hours(seconds)} in total` : ''}. Open details`}
                className="group block w-full rounded-lg text-left">
              <GameThumb game={game} fit="contain" className="aspect-[3/4] w-full !rounded-row transition-[filter] [@media(hover:hover)]:group-hover:brightness-110" />
              <Truncate className="mt-2 text-meta font-medium text-fg">{game.title}</Truncate>
              {/* Date and play time on their own lines: one line cut the hours to "22…". */}
              <Truncate className="mt-0.5 text-micro text-fg-muted">{formatDay(last)}</Truncate>
              {seconds ? <Truncate className="text-micro tabular-nums text-fg-muted">{hours(seconds)}</Truncate> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <TgAnalyticsEmpty icon={History} title="No recent sessions" hint="Games you play show up here, newest first." />
      )}
    </TgAnalyticsCard>
  )
}
