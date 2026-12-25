import { PageBoard } from '../../../../shared/ui'
import { usePlayData, type TgaBase } from './tgAnalyticsData'
import { PLAY_BOARD } from './tgStatsBoards'
import { TgAnalyticsCoverage } from './TgAnalyticsCoverage'
import { TgAnalyticsLibraries } from './TgAnalyticsLibraries'
import { TgAnalyticsMostPlayed } from './TgAnalyticsPlayed'
import { TgAnalyticsPlaytime } from './TgAnalyticsPlaytime'
import { TgAnalyticsTrophies } from './TgAnalyticsTrophies'

/** Play: how much of the library gets played, the libraries side by side, and where the hours go. */
export function TgAnalyticsPlayTab({ base }: { base: TgaBase }) {
  const d = usePlayData(base)
  return (
    <PageBoard
      layout={PLAY_BOARD}
      sections={{
        coverage: <TgAnalyticsCoverage coverage={d.coverage} library={base.library} />,
        libraries: <TgAnalyticsLibraries rows={d.libraries} />,
        most: <TgAnalyticsMostPlayed items={d.mostPlayed} launched={d.mostLaunched} />,
        spread: <TgAnalyticsPlaytime buckets={d.buckets} concentration={d.concentration} />,
        // Only with a PlayStation connection, and only for a view that holds PlayStation games.
        trophies: <TgAnalyticsTrophies library={base.library} />,
      }}
    />
  )
}
