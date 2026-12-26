import { memo } from 'react'
import { Star } from 'lucide-react'
import { CoverMark } from '../../../../shared/ui'
import { CoverBand, CoverTile } from '../../../../shared/ui/CoverTile'
import { formatPlaytime } from '../../api/playtimeFormat'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import type { PlayStatus } from '../../types'
import {
  cardMeta, coverCandidates, extraVariants, formatRating, platformInfo, ratingOf, sortFigure, type TgGame, type TgSort,
} from '../testGameModel'
import { isScraped } from '../tgFixCounts'
import { NoCover } from '../components/NoCover'
import { TgCover } from '../components/TgCover'
import { STATUS_ICON, cardStatus, gameCardLabel } from '../components/TgStatusMeta'

/** Nothing was ever scraped for it: no ScreenScraper match and no picture from anywhere. */
const neverScraped = (g: TgGame) => g.library === 'retro' && !isScraped(g) && coverCandidates(g).length === 0

interface Props {
  game: TgGame
  sort: TgSort
  /** One tile is a tab stop, the arrow keys walk the rest. */
  tabIndex?: number
  onOpen: (id: string) => void
}

/**
 * One game in the Library's grid, on the frame Media's posters use (CoverTile): its status and the platform on the cover,
 * the title, then the owner's rating — or the number the list is sorted by. A press opens the game's popup, which
 * grows out of the cover (THEME §7).
 */
export const GameTile = memo(function GameTile({ game, sort, tabIndex, onOpen }: Props) {
  const status = cardStatus(game)
  const rating = ratingOf(game.rating)
  const figure = sortFigure(game, sort)
  const more = extraVariants(game)
  const platform = platformInfo(game.platformKey)
  const unscraped = neverScraped(game)
  const play = status.status as PlayStatus
  // The tooltip has the whole of what the band may cut (fixed words, so no <Truncate> each: a grid
  // puts dozens of tiles into the page at once and each one measures).
  const facts = [
    platform.name, game.hidden ? status.label : null, cardMeta(game, sort, formatPlaytime),
    more > 0 ? `${more} more cop${more === 1 ? 'y' : 'ies'}: ${game.platforms.map(p => p.system).join(', ')}` : null,
    game.needs_review ? 'Flagged for review' : null,
  ]
  return (
    <CoverTile
      title={game.title}
      aspect="aspect-[3/4]"
      coverTip={facts.filter(Boolean).join(' · ')}
      data-game-id={game.id}
      aria-label={`${gameCardLabel(game)}${unscraped ? ', not scraped' : ''}`}
      tabIndex={tabIndex}
      onClick={() => onOpen(game.id)}
      coverClassName={game.hidden ? 'opacity-60' : undefined}
      cover={(
        <>
          <TgCover game={game} mode="tile" empty={<NoCover game={game} band unscraped={unscraped} />} />
          <CoverMark icon={STATUS_ICON[play] ?? STATUS_ICON.backlog} tone={PLAY_STATUS_TONE[play] ?? 'neutral'} word={status.label} />
          {game.needs_review && <span data-tone="warn" className="tone-solid absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface" />}
          <CoverBand className="justify-center">
            <span className="truncate">{more > 0 ? `${platform.short} +${more}` : platform.short}</span>
          </CoverBand>
        </>
      )}
      line={(
        // Always one line, also with nothing to say: every row of the grid has one height.
        <span className="flex items-center gap-0.5 font-semibold text-fg-2">
          {figure ?? (rating == null ? '\u00a0' : <><Star aria-hidden className="h-3 w-3 fill-star text-star" strokeWidth={0} />{formatRating(rating)}</>)}
        </span>
      )}
    />
  )
})
