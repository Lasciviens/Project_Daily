import { platformInfo } from '../testGameModel'
import type { TgaLibrary } from './tgAnalyticsModel'
import type { TgaPlayCoverage } from './tgAnalyticsMore'
import { TGA_BAR, TGA_TINT, fmtInt, fmtPct, plural } from './tgAnalyticsFormat'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { gamesOfPlatform } from './tgAnalyticsLists'
import { coverageNote } from './tgAnalyticsPlay'
import { PlatformIcon } from './platformArt'
import { TgAnalyticsBarList } from './TgAnalyticsBarList'
import { TgAnalyticsCard } from './TgAnalyticsCard'

// The same two tones TgAnalyticsBarList draws a `part` row with.
const SWATCH = 'h-2.5 w-3.5 shrink-0 rounded-sm'
const FILLED = TGA_BAR
const TINT = TGA_TINT

/**
 * How much of the library has recorded play: the headline, then one bar per
 * platform — the whole bar is the platform's games, the filled part the ones
 * with recorded play. A row opens that platform's games in view.
 */
export function TgAnalyticsCoverage({ coverage, library }: { coverage: TgaPlayCoverage; library: TgaLibrary }) {
  const { total, played, unplayed, rows } = coverage
  const handoff = useAnalyticsHandoff()
  return (
    <TgAnalyticsCard label="Play coverage" meta={plural(total, 'game')}>
      <p className="flex items-baseline gap-2">
        <span className="text-kpi font-semibold leading-none tracking-[-0.02em] tabular-nums text-fg">{fmtInt(played)}</span>
        <span className="text-body font-medium text-fg-2">played</span>
      </p>
      <p className="mt-2 text-body text-fg-2">
        {fmtInt(unplayed)} with no recorded play <span className="tabular-nums text-fg-muted">({fmtPct(unplayed, total)})</span>
      </p>
      <p className="mt-1 text-meta leading-relaxed text-fg-muted">{coverageNote(library)}</p>

      <ul aria-label="Legend" className="mb-2 mt-4 flex flex-wrap gap-x-4 gap-y-1 text-meta text-fg-muted">
        <li className="flex items-center gap-1.5"><span aria-hidden className={`${SWATCH} ${FILLED}`} />Played</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className={`${SWATCH} ${TINT}`} />No recorded play</li>
      </ul>
      <TgAnalyticsBarList
        rows={rows}
        icon={row => <PlatformIcon family={row.target ? platformInfo(row.target).family : 'other'} className="h-[18px] w-[18px]" />}
        openLabel={row => `Show the ${row.label} games in the library`}
        onOpen={row => { if (row.target) handoff.open(row.label, gamesOfPlatform(handoff.base?.scoped ?? [], row.target), { platform: row.target }) }}
      />
    </TgAnalyticsCard>
  )
}
