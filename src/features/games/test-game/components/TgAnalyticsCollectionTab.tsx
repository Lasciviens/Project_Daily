import type { ReactNode } from 'react'
import { PageBoard } from '../../../../shared/ui'
import { useCollectionData, type TgaBase } from './tgAnalyticsData'
import { COLLECTION_BOARD } from './tgStatsBoards'
import { TgAnalyticsScores } from './TgAnalyticsScores'
import { TgAnalyticsWorthNext } from './TgAnalyticsWorthNext'
import { TgAnalyticsGenres, TgAnalyticsPlatforms } from './TgAnalyticsBreakdowns'
import { TgAnalyticsStudios } from './TgAnalyticsStudios'
import { TgAnalyticsDecades } from './TgAnalyticsDecades'
import { TgAnalyticsPlayers } from './TgAnalyticsPlayers'
import { TgAnalyticsSeriesCard } from './TgAnalyticsSeriesCard'

/** Two cards of about one height, side by side where the page has the room (Stats is the container), else one above the other. */
const Pair = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-3 sm:gap-4 @[46rem]:grid-cols-2">{children}</div>
)

/** Collection: what the library is made of — scores, platforms, genres, studios, eras, players and series. */
export function TgAnalyticsCollectionTab({ base }: { base: TgaBase }) {
  const d = useCollectionData(base)
  return (
    <PageBoard
      layout={COLLECTION_BOARD}
      sections={{
        scores: <Pair><TgAnalyticsScores ratings={d.ratings} scores={d.scores} /><TgAnalyticsDecades decades={d.decades} /></Pair>,
        worth: <TgAnalyticsWorthNext items={d.worthNext} windowed={base.start != null} />,
        platforms: <TgAnalyticsPlatforms scoped={base.scoped} platforms={d.platformCount} />,
        lists: (
          <Pair>
            <TgAnalyticsGenres rows={d.genres.rows} total={d.genres.total} tagged={d.genres.tagged} games={base.scoped.length} />
            <TgAnalyticsStudios developers={d.developers} publishers={d.publishers} />
          </Pair>
        ),
        players: <TgAnalyticsPlayers players={d.players} />,
        series: <TgAnalyticsSeriesCard series={d.series} />,
      }}
    />
  )
}
