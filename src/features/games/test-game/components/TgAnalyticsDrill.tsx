import { useMemo, useState } from 'react'
import { formatDay, type TgGame } from '../testGameModel'
import { SideDrawer } from '../../../../shared/modals/SideDrawer'
import { EmptyLine, ShowMore } from '../../../../shared/ui'
import { TGA_LIBRARIES, tileGames, type TgaLibrary, type TgaTile } from './tgAnalyticsModel'
import { drillFigure, drillNote, drillTitle, shownOf } from './tgAnalyticsDrillCopy'
import { openGame } from '../../openGame'
import { TgAnalyticsDrillList } from './TgAnalyticsDrillList'

// A KPI tile's drill-down: exactly the games its number counts, under the
// current window × library. The list comes from tileGames — the same function
// the tile's figure is computed from — so it always adds up.

const PAGE = 100

function Body({ kind, games, windowed, scope, onPick }: {
  kind: TgaTile; games: TgGame[]; windowed: boolean; scope: string; onPick: (id: string) => void
}) {
  const [limit, setLimit] = useState(PAGE)
  return (
    <>
      <p className="text-lead font-semibold tabular-nums text-fg">{drillFigure(kind, games)}</p>
      <p className="mt-0.5 text-meta text-fg-muted">{scope}</p>
      <p className="mt-2 text-body leading-relaxed text-fg-2">{drillNote(kind, windowed)}</p>
      <div className="mt-3 -mx-2">
        {games.length
          ? <TgAnalyticsDrillList kind={kind} games={games.slice(0, limit)} onPick={onPick} />
          : <EmptyLine className="px-2">No games count towards this figure.</EmptyLine>}
      </div>
      {games.length > limit && (
        <div className="mt-3 flex items-center justify-between gap-3 pb-2">
          <span className="text-meta text-fg-muted">{shownOf(limit, games.length)}</span>
          <ShowMore onMore={() => setLimit(l => l + PAGE)} left={games.length - limit} what="games" />
        </div>
      )}
    </>
  )
}

export function TgAnalyticsDrill({ kind, scoped, start, end, library, onClose }: {
  kind: TgaTile | null; scoped: TgGame[]; start: number | null; end: number; library: TgaLibrary; onClose: () => void
}) {
  // Kept while the sheet animates out, so it doesn't empty mid-transition.
  const [last, setLast] = useState<TgaTile>('games')
  if (kind && kind !== last) setLast(kind)
  const shownKind = kind ?? last
  const games = useMemo(() => tileGames(shownKind, scoped, start, end), [shownKind, scoped, start, end])
  const windowed = start != null
  const libLabel = TGA_LIBRARIES.find(l => l.key === library)?.label ?? 'All'
  const scope = `${windowed ? `Since ${formatDay(new Date(start).toISOString())}` : 'All time'} · ${library === 'all' ? 'all libraries' : libLabel}`

  // The game opens over this list and turns through it; closing it is back on the list.
  const onPick = (id: string) => openGame(id, () => games.map(g => g.id))

  return (
    <SideDrawer open={kind != null} onClose={onClose} title={drillTitle(shownKind, windowed)} widthClassName="w-[30rem]" phoneHeight="auto">
      <div className="scroll-y min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 sm:px-5">
        <Body key={shownKind} kind={shownKind} games={games} windowed={windowed} scope={scope} onPick={onPick} />
      </div>
    </SideDrawer>
  )
}
