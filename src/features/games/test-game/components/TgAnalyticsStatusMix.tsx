import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import { STATUS_TEXT } from '../testGameModel'
import type { TgaStatus } from './tgAnalyticsModel'
import { TGA_ROW_H, fmtInt, fmtPct } from './tgAnalyticsFormat'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { gamesWithStatus } from './tgAnalyticsLists'
import { TgStatusIcon } from './TgStatusIcon'
import { TgAnalyticsCard } from './TgAnalyticsCard'
import { Truncate } from '../../../../shared/ui/Truncate'

const ROW = `-mx-2 grid w-[calc(100%+1rem)] grid-cols-[15px_minmax(0,1fr)_auto_2.5rem_14px] items-center gap-x-3 rounded-control px-2 text-left transition-colors ${TGA_ROW_H}`

/**
 * Part-to-whole in one bar: each status's share of the games in view, in the
 * status tones, a sliver of the card between them. Colour
 * never works alone — every segment has its glyph, name, count and share in
 * the legend, and pointing at either one highlights both. A status with games
 * opens exactly those games in the Library.
 */
export function TgAnalyticsStatusMix({ mix, total }: {
  mix: { status: TgaStatus; count: number }[]
  total: number
}) {
  const [hot, setHot] = useState<TgaStatus | null>(null)
  const handoff = useAnalyticsHandoff()
  const present = mix.filter(m => m.count > 0)

  return (
    <TgAnalyticsCard label="Status mix" meta={`${fmtInt(total)} ${total === 1 ? 'game' : 'games'}`}>
      <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-md" onPointerLeave={() => setHot(null)}>
        {present.map(m => (
          <span
            key={m.status}
            data-tone={PLAY_STATUS_TONE[m.status]}
            onPointerEnter={() => setHot(m.status)}
            className="tone-solid h-full min-w-1 transition-opacity duration-150"
            style={{ flexGrow: m.count, flexBasis: 0, opacity: hot && hot !== m.status ? 0.28 : 1 }}
          />
        ))}
      </div>

      <ul className="mt-3 flex flex-col @[40rem]:grid @[40rem]:grid-cols-2 @[40rem]:gap-x-8" onPointerLeave={() => setHot(null)}>
        {mix.map(m => {
          const body = (
            <>
              <TgStatusIcon status={m.status} size={15} />
              <Truncate className={`text-body ${m.count ? 'text-fg-2' : 'text-fg-muted'}`}>
                {STATUS_TEXT[m.status]}
              </Truncate>
              <span className="text-body font-semibold tabular-nums text-fg">{fmtInt(m.count)}</span>
              <span className="text-right text-meta tabular-nums text-fg-muted">{fmtPct(m.count, total)}</span>
              <span className="grid place-items-center text-fg-faint">
                {m.count > 0 && <ChevronRight size={14} strokeWidth={2.2} aria-hidden />}
              </span>
            </>
          )
          return (
            <li key={m.status} onPointerEnter={() => setHot(m.count ? m.status : null)}>
              {m.count > 0 ? (
                <button
                  type="button"
                  onClick={() => handoff.open(STATUS_TEXT[m.status], gamesWithStatus(handoff.base?.scoped ?? [], m.status), { status: m.status })}
                  aria-label={`Show ${fmtInt(m.count)} ${STATUS_TEXT[m.status]} ${m.count === 1 ? 'game' : 'games'} in the library, ${fmtPct(m.count, total)}`}
                  className={`${ROW} ${hot === m.status ? 'bg-surface-hover' : ''} [@media(hover:none)]:active:bg-surface-hover`}
                >
                  {body}
                </button>
              ) : (
                <div className={ROW}>{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </TgAnalyticsCard>
  )
}
