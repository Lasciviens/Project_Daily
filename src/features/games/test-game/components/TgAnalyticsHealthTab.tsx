import { PageBoard } from '../../../../shared/ui'
import { useHealthData, type TgaBase } from './tgAnalyticsData'
import { HEALTH_BOARD } from './tgStatsBoards'
import { TgAnalyticsHealthCoverage } from './TgAnalyticsHealthCoverage'
import { TgAnalyticsReview } from './TgAnalyticsReview'
import { TgAnalyticsFreshness } from './TgAnalyticsFreshness'
import { TgAnalyticsAssets } from './TgAnalyticsAssets'
import { TgAnalyticsHiddenTitles } from './TgAnalyticsHiddenTitles'

/**
 * Data health: how complete the metadata is, what needs review, how fresh each source is, what the handheld uploaded
 * and what is hidden. It reads the library as it is, so the time window doesn't apply. Without retro games in view,
 * Needs review and the ES-DE images (both about retro games only) step aside.
 */
export function TgAnalyticsHealthTab({ base }: { base: TgaBase }) {
  const d = useHealthData(base)
  const retro = d.coverage.retro > 0
  return (
    <PageBoard
      layout={HEALTH_BOARD}
      sections={{
        coverage: <TgAnalyticsHealthCoverage coverage={d.coverage} />,
        review: retro && <TgAnalyticsReview review={d.review} />,
        // Sources follows the library filter like every other card.
        sources: <TgAnalyticsFreshness rows={base.library === 'all' ? d.freshness : d.freshness.filter(r => r.library === base.library)} />,
        images: retro && <TgAnalyticsAssets assets={d.assets} />,
        hidden: <TgAnalyticsHiddenTitles hidden={d.hidden} />,
      }}
    />
  )
}
