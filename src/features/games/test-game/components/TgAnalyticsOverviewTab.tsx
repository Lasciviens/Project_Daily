import { PageBoard } from '../../../../shared/ui'
import type { TgaTile } from './tgAnalyticsModel'
import { useOverviewData, type TgaBase } from './tgAnalyticsData'
import { OVERVIEW_BOARD, OVERVIEW_BOARD_NO_IDLE } from './tgStatsBoards'
import { TgAnalyticsKpis } from './TgAnalyticsKpis'
import { TgAnalyticsHiddenNote } from './TgAnalyticsHiddenNote'
import { TgAnalyticsActivity } from './TgAnalyticsActivity'
import { TgAnalyticsStatusMix } from './TgAnalyticsStatusMix'
import { TgAnalyticsIdle } from './TgAnalyticsIdle'
import { TgAnalyticsRecent } from './TgAnalyticsPlayed'
import { TgAnalyticsFacts } from './TgAnalyticsFacts'

/** Overview: the headline tiles, then activity, the status mix, recent sessions, what's idle and a few facts. */
export function TgAnalyticsOverviewTab({ base, ready, onDrill }: { base: TgaBase; ready: boolean; onDrill: (t: TgaTile) => void }) {
  const d = useOverviewData(base)
  return (
    <PageBoard
      layout={d.playing.stale.length > 0 ? OVERVIEW_BOARD : OVERVIEW_BOARD_NO_IDLE}
      sections={{
        tiles: (
          <div className="flex flex-col gap-2">
            <TgAnalyticsKpis k={d.kpis} windowed={base.start != null} ready={ready} onOpen={onDrill} />
            <TgAnalyticsHiddenNote hidden={d.hidden} />
          </div>
        ),
        activity: <TgAnalyticsActivity series={d.activity} period={base.period} />,
        status: <TgAnalyticsStatusMix mix={d.mix} total={base.scoped.length} />,
        recent: <TgAnalyticsRecent items={d.recent} />,
        idle: <TgAnalyticsIdle breakdown={d.playing} windowed={base.start != null} />,
        facts: <TgAnalyticsFacts facts={d.facts} />,
      }}
    />
  )
}
