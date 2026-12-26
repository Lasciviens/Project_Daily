import { ChevronRight } from 'lucide-react'
import { fmtInt, plural } from './tgAnalyticsFormat'
import { HIDDEN_AUTO_NOTE, HIDDEN_EMPTY_HINT } from './tgAnalyticsHealthCopy'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { hiddenGames } from './tgAnalyticsLists'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { Button, StatTile } from '../../../../shared/ui'

/**
 * What is left out of every figure: titles you hid, and the apps and
 * non-games hidden until someone gives them a status. The button shows them
 * in the Library, where each one can be unhidden.
 */
export function TgAnalyticsHiddenTitles({ hidden, className = '' }: {
  hidden: { total: number; explicit: number; auto: number }
  className?: string
}) {
  const handoff = useAnalyticsHandoff()
  if (hidden.total === 0) {
    return (
      <TgAnalyticsCard label="Hidden titles" className={className}>
        <TgAnalyticsEmpty title="Nothing hidden" hint={HIDDEN_EMPTY_HINT} />
      </TgAnalyticsCard>
    )
  }
  return (
    <TgAnalyticsCard label="Hidden titles" meta={plural(hidden.total, 'title')} className={className}>
      {/* Side by side once the card is wide (it spans two columns on a monitor), so the tiles don't stretch. */}
      <div className="flex flex-1 flex-col @[40rem]:grid @[40rem]:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] @[40rem]:gap-x-6">
        <div className="grid grid-cols-2 gap-2 @[40rem]:self-start">
          <StatTile inset label="By you" value={fmtInt(hidden.explicit)} hint="with Hide game" />
          <StatTile inset label="Automatically" value={fmtInt(hidden.auto)} hint="apps and non-games" />
        </div>
        <div className="flex flex-1 flex-col">
          <p className="mt-3 text-meta leading-relaxed text-fg-muted @[40rem]:mt-0">
            Hidden titles are left out of the counts, charts and play time in Stats.{hidden.auto > 0 && ` ${HIDDEN_AUTO_NOTE}`}
          </p>
          <div className="mt-auto pt-4">
            <Button size="sm" tip="Hidden titles — show them" onClick={() => { const b = handoff.base; if (b) handoff.open('Hidden', hiddenGames(b.games, b.library), { status: 'hidden', wholeLibrary: true }) }}>Hidden titles<ChevronRight aria-hidden className="h-4 w-4" /></Button>
          </div>
        </div>
      </div>
    </TgAnalyticsCard>
  )
}
