import { memo } from 'react'
import { Star, WandSparkles } from 'lucide-react'
import { ToneDot } from '../../../../shared/ui'
import { CoverBand, CoverTile } from '../../../../shared/ui/CoverTile'
import type { Tone } from '../../../../shared/ui/Tone'
import { formatPlaytime } from '../../api/playtimeFormat'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import type { PlayStatus } from '../../types'
import {
  cardMeta, coverCandidates, extraVariants, formatStars, platformInfo, sortFigure, starsFromRating, type TgGame, type TgSort,
} from '../testGameModel'
import { isScraped } from '../tgFixCounts'
import { NoCover } from '../components/NoCover'
import { TgCover } from '../components/TgCover'
import { cardStatus, gameCardLabel } from '../components/TgStatusMeta'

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
 * One game in the Library's grid, on the frame Media's posters use (CoverTile): the platform on the cover, the title,
 * then its status and the owner's stars — or the number the list is sorted by. A press opens the game's popup, which
 * grows out of the cover (THEME §7).
 */
export const GameTile = memo(function GameTile({ game, sort, tabIndex, onOpen }: Props) {
  const status = cardStatus(game)
  const stars = starsFromRating(game.rating)
  const figure = sortFigure(game, sort)
  const more = extraVariants(game)
  const platform = platformInfo(game.platformKey)
  // A game the owner has done something with keeps its status; the plain Backlog of an unscraped one says what is missing.
  const unscraped = status.status === 'backlog' && neverScraped(game)
  const tone: Tone = unscraped ? 'warn' : PLAY_STATUS_TONE[status.status as PlayStatus] ?? 'neutral'
  // The tooltip has the whole of what the band and the status line may cut (fixed words, so no <Truncate> each: a grid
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
          <TgCover game={game} mode="tile" empty={<NoCover game={game} band />} />
          {game.needs_review && <span data-tone="warn" className="tone-solid absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface" />}
          <CoverBand className="justify-center">
            <span className="truncate">{more > 0 ? `${platform.short} +${more}` : platform.short}</span>
          </CoverBand>
        </>
      )}
      line={(
        <span className="flex items-center justify-between gap-1">
          <span data-tone={tone} className="tone-text flex min-w-0 items-center gap-1 font-medium">
            {unscraped ? <WandSparkles aria-hidden className="h-2.5 w-2.5 shrink-0" strokeWidth={2.2} /> : <ToneDot tone={tone} className="!h-1.5 !w-1.5" />}
            <span className="truncate">{unscraped ? 'Not scraped' : status.label}</span>
          </span>
          {figure != null
            ? <span className="shrink-0 font-medium text-fg-2">{figure}</span>
            : stars != null && (
              <span className="flex shrink-0 items-center gap-0.5 font-medium text-fg-2">
                <Star aria-hidden className="h-2.5 w-2.5 fill-star text-star" strokeWidth={0} />{formatStars(stars)}
              </span>
            )}
        </span>
      )}
    />
  )
})
