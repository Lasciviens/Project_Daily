import { useMemo, useState } from 'react'
import { BarChart3, Tags } from 'lucide-react'
import { platformInfo, type TgGame } from '../testGameModel'
import type { TgaBarRow } from './tgAnalyticsModel'
import { TGA_PLATFORM_METRICS, platformRowsBy, type TgaPlatformMetric } from './tgAnalyticsMore'
import { fmtHours } from './tgAnalyticsData'
import { TGA_BAR, TGA_TINT, plural } from './tgAnalyticsFormat'
import { useAnalyticsHandoff } from './tgAnalyticsHandoff'
import { gamesOfPlatform, gamesWithGenre } from './tgAnalyticsLists'
import { TGA_PLATFORM_EMPTY, platformLegend, platformOpenLabel } from './tgAnalyticsCollection'
import { PlatformIcon } from './platformArt'
import { TgAnalyticsBarList } from './TgAnalyticsBarList'
import { TgAnalyticsCard, TgAnalyticsEmpty } from './TgAnalyticsCard'
import { FieldSelect } from '../../../../shared/components/FieldSelect'
import { LIST_PICK, PickChevron } from '../../../../shared/components/ListBar'
import { Truncate, cx } from '../../../../shared/ui'

// The same two tones TgAnalyticsBarList draws a `part` row with.
const SWATCH = 'h-2.5 w-3.5 shrink-0 rounded-sm'

/** Names the two tones of a two-tone bar list: the filled share and the rest of the bar. */
export function TgAnalyticsPartLegend({ filled, rest, className = '' }: { filled: string; rest: string; className?: string }) {
  return (
    <ul aria-label="Legend" className={`mb-2 flex flex-wrap gap-x-4 gap-y-1 text-meta text-fg-muted ${className}`}>
      <li className="flex items-center gap-1.5"><span aria-hidden className={`${SWATCH} ${TGA_BAR}`} />{filled}</li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className={`${SWATCH} ${TGA_TINT}`} />{rest}
      </li>
    </ul>
  )
}

/**
 * Platforms ranked by one metric — games, play time, played share or
 * completions. A row opens exactly that platform's games in view (its
 * completed ones, when ranking by completions).
 */
export function TgAnalyticsPlatforms({ scoped, platforms, className = '' }: { scoped: TgGame[]; platforms: number; className?: string }) {
  const [metric, setMetric] = useState<TgaPlatformMetric>('games')
  const rows = useMemo(() => platformRowsBy(scoped, metric, fmtHours), [scoped, metric])
  const legend = platformLegend(metric)
  const empty = TGA_PLATFORM_EMPTY[metric]
  const handoff = useAnalyticsHandoff()

  return (
    <TgAnalyticsCard label="Platforms" meta={plural(platforms, 'platform')} className={className}>
      <div className="mb-2 flex items-center gap-2">
        <span className="text-meta text-fg-muted">Rank by</span>
        <FieldSelect value={metric} options={TGA_PLATFORM_METRICS.map(m => ({ value: m.key, label: m.label }))} onChange={setMetric}
          label="Rank platforms by" align="start" buttonClassName={cx(LIST_PICK, 'input-sm !w-auto text-meta')}>
          {shown => <><Truncate>{shown?.label ?? ''}</Truncate><PickChevron /></>}
        </FieldSelect>
      </div>
      {rows.length ? (
        <>
          {legend && <TgAnalyticsPartLegend filled={legend.filled} rest={legend.rest} />}
          <TgAnalyticsBarList
            rows={rows}
            icon={row => <PlatformIcon family={row.target ? platformInfo(row.target).family : 'other'} className="h-[18px] w-[18px]" />}
            openLabel={row => platformOpenLabel(metric, row)}
            onOpen={row => {
              if (!row.target) return
              const completed = metric === 'completed'
              handoff.open(completed ? `${row.label} · Completed` : row.label, gamesOfPlatform(scoped, row.target, completed), {
                platform: row.target, status: completed ? 'completed' : undefined,
              })
            }}
          />
        </>
      ) : (
        <TgAnalyticsEmpty icon={BarChart3} title={empty.title} hint={empty.hint} />
      )}
    </TgAnalyticsCard>
  )
}

/** The most common genres. A row opens exactly the games in view with that genre. */
export function TgAnalyticsGenres({ rows, total, tagged, games, className = '' }: {
  rows: TgaBarRow[]; total: number; tagged: number; games: number; className?: string
}) {
  const untagged = games - tagged
  const handoff = useAnalyticsHandoff()
  return (
    <TgAnalyticsCard
      label="Top genres" className={className}
      meta={total ? `${plural(total, 'genre')}${untagged ? ` · ${plural(untagged, 'game')} untagged` : ''}` : undefined}
    >
      {rows.length ? (
        <TgAnalyticsBarList
          rows={rows}
          openLabel={row => `Show ${row.label} games in the library`}
          onOpen={row => { if (row.target) handoff.open(row.label, gamesWithGenre(handoff.base?.scoped ?? [], row.target)) }}
        />
      ) : (
        <TgAnalyticsEmpty icon={Tags} title="No genres recorded" hint="Genres arrive with ScreenScraper, Steam and PlayStation metadata, or from a game's Edit form." />
      )}
    </TgAnalyticsCard>
  )
}
