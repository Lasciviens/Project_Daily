import { ChevronRight, CircleCheckBig } from 'lucide-react'
import { fmtInt } from './tgAnalyticsFormat'
import { REVIEW_EMPTY_HINT, reviewHeadline, reviewOverlap } from './tgAnalyticsHealthCopy'
import { openNeedsReview } from './tgAnalyticsNav'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { TgAnalyticsHealthMeter } from './TgAnalyticsHealthMeter'
import { Button, Truncate } from '../../../../shared/ui'

/**
 * The retro games Needs review would list, and why: each reason with how
 * many games have it (a bar is its share of those games). The button opens
 * the list itself, where each game can be fixed.
 */
export function TgAnalyticsReview({ review, className = '' }: {
  review: { games: number; reasons: { reason: string; count: number }[] }
  className?: string
}) {
  const { games, reasons } = review
  if (!games) {
    return (
      <TgAnalyticsCard label="Needs review" className={className}>
        <TgAnalyticsEmpty icon={CircleCheckBig} title="Nothing needs review" hint={REVIEW_EMPTY_HINT} />
      </TgAnalyticsCard>
    )
  }
  const overlap = reviewOverlap(review)

  return (
    <TgAnalyticsCard label="Needs review" meta="retro games" className={className}>
      <p className="flex items-baseline gap-2">
        <span className="text-kpi font-semibold leading-none tracking-[-0.02em] tabular-nums text-fg">{fmtInt(games)}</span>
        <span className="text-body font-medium text-fg-2">{reviewHeadline(games)}</span>
      </p>
      <ul aria-label="Reasons" className="mt-3 flex flex-col gap-0.5 @[40rem]:grid @[40rem]:grid-cols-2 @[40rem]:gap-x-8">
        {reasons.map(r => (
          <li key={r.reason} className="grid min-h-8 grid-cols-[minmax(0,1fr)_minmax(3rem,32%)_2.75rem] items-center gap-x-3">
            <Truncate className="text-body text-fg-2">{r.reason}</Truncate>
            <TgAnalyticsHealthMeter value={r.count} max={games} />
            <span className="text-right text-body font-semibold tabular-nums text-fg">{fmtInt(r.count)}</span>
          </li>
        ))}
      </ul>
      {overlap && <p className="mt-2 text-meta leading-relaxed text-fg-muted">{overlap}</p>}
      <div className="mt-auto pt-4">
        <Button size="sm" tip="Needs review — open the list" onClick={openNeedsReview}>Needs review<ChevronRight aria-hidden className="h-4 w-4" /></Button>
      </div>
    </TgAnalyticsCard>
  )
}
