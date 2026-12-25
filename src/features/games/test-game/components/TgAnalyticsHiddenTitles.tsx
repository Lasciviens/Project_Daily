import { ChevronRight, Eye } from 'lucide-react'
import { fmtInt, plural } from './tgAnalyticsFormat'
import { HIDDEN_AUTO_NOTE, HIDDEN_EMPTY_HINT } from './tgAnalyticsHealthCopy'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { hiddenGames } from './tgAnalyticsLists'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { Button, Truncate } from '../../../../shared/ui'

function Tile({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <div className="min-w-0 rounded-row bg-surface-2 px-3 py-2.5">
      <dt className="min-w-0 text-meta font-medium text-fg-2"><Truncate>{label}</Truncate></dt>
      <dd className="mt-1.5 text-head font-semibold leading-none tabular-nums text-fg">{fmtInt(value)}</dd>
      <dd className="mt-1 min-w-0 text-meta text-fg-muted"><Truncate>{sub}</Truncate></dd>
    </div>
  )
}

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
        <TgAnalyticsEmpty icon={Eye} title="Nothing hidden" hint={HIDDEN_EMPTY_HINT} />
      </TgAnalyticsCard>
    )
  }
  return (
    <TgAnalyticsCard label="Hidden titles" meta={plural(hidden.total, 'title')} className={className}>
      {/* Side by side once the card is wide (it spans two columns on a monitor), so the tiles don't stretch. */}
      <div className="flex flex-1 flex-col @[40rem]:grid @[40rem]:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] @[40rem]:gap-x-6">
        <dl className="grid grid-cols-2 gap-2 @[40rem]:self-start">
          <Tile label="Hidden by you" value={hidden.explicit} sub="with Hide game" />
          <Tile label="Hidden automatically" value={hidden.auto} sub="apps and non-games" />
        </dl>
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
