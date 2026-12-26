import { memo } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { StarIcon } from '../../../../shared/components/StarRating'
import { ToneDot, Truncate } from '../../../../shared/ui'
import { formatPlaytime } from '../../api/playtimeFormat'
import { formatLength } from '../../igdb/igdbMatch'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import type { PlayStatus } from '../../types'
import {
  extraVariants, formatDay, formatRating, gameLengthSeconds, lastPlayedIso, platformInfo, playCount, playSeconds, ratingOf, subtitleParts,
  type TgGame, type TgSort,
} from '../testGameModel'
import { useTestGameStore } from '../testGameStore'
import { TgCover } from '../components/TgCover'
import { cardStatus } from '../components/TgStatusMeta'
import { useArrowWalk } from './useGameWalk'
import { useGridWindow } from '../../../../shared/list/useGridWindow'
import { num } from '../../../../shared/utils/number'

// Play time, last played and length (IGDB's time to beat) are the low-priority
// columns: only where the card is wide enough; platforms, genres and launches
// appear on the widest.
const COLUMNS = 'grid-cols-[40px_minmax(0,1fr)_112px_56px] @[52rem]:grid-cols-[40px_minmax(0,1fr)_112px_56px_84px_108px_72px] @[72rem]:grid-cols-[40px_minmax(0,1fr)_112px_56px_84px_108px_72px_110px_150px_64px]'
const MID = 'hidden @[52rem]:block'
const WIDE = 'hidden @[72rem]:block'

const Row = memo(function Row({ game, tabIndex, onOpen }: { game: TgGame; tabIndex: number; onOpen: (id: string) => void }) {
  const seconds = playSeconds(game)
  const rating = ratingOf(game.rating)
  const launches = playCount(game)
  const length = formatLength(gameLengthSeconds(game))
  const status = cardStatus(game)
  const tone = PLAY_STATUS_TONE[status.status as PlayStatus] ?? 'neutral'
  const systems = game.platforms.map(p => p.system).join(', ')
  const genres = game.genres ?? []
  const more = extraVariants(game)
  return (
    <button
      type="button"
      data-game-id={game.id}
      tabIndex={tabIndex}
      onClick={() => onOpen(game.id)}
      className={`grid min-h-[64px] w-full scroll-mt-10 ${COLUMNS} items-center gap-x-4 rounded-row px-2.5 py-1.5 text-left text-body tabular-nums text-fg-2 transition-colors focus-visible:!-outline-offset-2 [@media(hover:hover)]:hover:bg-surface-hover`}
    >
      <span data-popup-origin="" className="block h-[54px] w-10 overflow-hidden rounded-md bg-surface-2"><TgCover game={game} mode="contain" /></span>
      {/* The row is the button: cut text gets the hover tooltip only. */}
      <span className="min-w-0">
        <Truncate className="font-semibold text-fg">{game.title}</Truncate>
        <Truncate className="text-meta text-fg-muted">{subtitleParts(game).join(' · ')}</Truncate>
      </span>
      <span data-tone={tone} className="tone-text flex min-w-0 items-center gap-1.5 font-medium">
        <ToneDot tone={tone} /><Truncate>{status.label}</Truncate>
      </span>
      {rating == null
        ? <span aria-label="Not rated" className="text-fg-faint">—</span>
        : <span className="flex items-center gap-1"><StarIcon />{formatRating(rating)}</span>}
      <span className={MID}>{seconds == null ? '—' : formatPlaytime(seconds / 60)}</span>
      <span className={MID}>{formatDay(lastPlayedIso(game))}</span>
      <span className={MID} title={length ? 'How long to beat (IGDB)' : undefined}>{length ?? '—'}</span>
      {/* These two cells abbreviate (a short platform name, two genres), so the
          full list stays in a title even when nothing is cut. */}
      <span className={`min-w-0 ${WIDE}`} title={systems || undefined}>
        <Truncate fullText={systems || undefined}>{`${platformInfo(game.platformKey).short}${more > 0 ? ` +${more}` : ''}`}</Truncate>
      </span>
      <span className={`min-w-0 text-meta text-fg-muted ${WIDE}`} title={genres.length > 2 ? genres.join(', ') : undefined}>
        <Truncate fullText={genres.join(', ') || undefined}>{genres.slice(0, 2).join(', ') || '—'}</Truncate>
      </span>
      <span className={`text-right ${WIDE}`}>{launches != null && launches > 0 ? num(launches) : '—'}</span>
    </button>
  )
})

/** A column heading that sorts by it (a second press turns it round). */
function SortHead({ label, sorts, className = '' }: { label: string; sorts: TgSort[]; className?: string }) {
  const sort = useTestGameStore(s => s.sort)
  const setSort = useTestGameStore(s => s.setSort)
  const active = sorts.includes(sort)
  const next = active ? sorts[(sorts.indexOf(sort) + 1) % sorts.length] : sorts[0]
  const Arrow = sorts.indexOf(sort) > 0 ? ArrowUp : ArrowDown
  return (
    <button
      type="button" onClick={() => setSort(next)} aria-pressed={active} title={`${label} — sort by it${active ? ' (current)' : ''}`}
      className={`flex min-h-[32px] items-center gap-1 whitespace-nowrap text-left uppercase tracking-[inherit] [@media(pointer:coarse)]:min-h-[44px] ${active ? 'text-fg' : ''} ${className}`}
    >
      {label}{active && <Arrow aria-hidden className="h-3 w-3" />}
    </button>
  )
}

/** The Library as one dense row per game (More → List, wide screens). Only the rows around the screen are in the page. */
export function GameList({ games, listKey, onOpen }: { games: TgGame[]; listKey: string; onOpen: (id: string) => void }) {
  const { from, to, room, gridRef, aboveRef, belowRef, bring } = useGridWindow({ kind: 'rows', count: games.length, listKey })
  const { here, stop, onFocus, onKeyDown } = useArrowWalk({ gridRef, games, from, to, bring, oneColumn: true })
  return (
    <div role="region" aria-label="Games list" className="[overflow-anchor:none]">
      <div className={`section-label sticky top-0 z-[1] grid ${COLUMNS} items-center gap-x-4 bg-surface px-2.5 pb-1`}>
        <span aria-hidden />
        <SortHead label="Title" sorts={['title', 'title-desc']} />
        <span>Status</span>
        <SortHead label="Rating" sorts={['rating', 'rating-asc']} />
        <SortHead label="Playtime" sorts={['playtime', 'playtime-asc']} className="!hidden @[52rem]:!flex" />
        <SortHead label="Last played" sorts={['recent', 'recent-asc']} className="!hidden @[52rem]:!flex" />
        <SortHead label="Length" sorts={['length', 'length-desc']} className="!hidden @[52rem]:!flex" />
        <span className={WIDE}>Platform</span>
        <span className={WIDE}>Genres</span>
        <span className={`text-right ${WIDE}`}>Launches</span>
      </div>
      <div ref={aboveRef} aria-hidden style={{ height: room.above }} />
      <div ref={gridRef} className="grid grid-cols-1" onFocus={onFocus} onKeyDown={onKeyDown}>
        {here.map(g => <Row key={g.id} game={g} tabIndex={g.id === stop ? 0 : -1} onOpen={onOpen} />)}
      </div>
      <div ref={belowRef} aria-hidden style={{ height: room.below }} />
    </div>
  )
}
