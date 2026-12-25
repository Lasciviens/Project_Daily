import type { TgGame, TgSort } from '../testGameModel'
import { GameTile } from './GameTile'
import { useArrowWalk } from './useGameWalk'
import { useGridWindow } from '../../../../shared/list/useGridWindow'

/**
 * Media's grid at a game box's size: three across a phone, nine on a laptop. Without `.scroll-rise` (THEME §7): the rows
 * around the screen are always the grid's first children, so every one would carry that animation all the time.
 */
const COVERS = 'grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-x-2.5 gap-y-3 @[40rem]:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] @[40rem]:gap-x-3 @[40rem]:gap-y-4'

interface Props {
  games: TgGame[]
  sort: TgSort
  listKey: string
  onOpen: (id: string) => void
}

/** The Library as covers. Only the rows around the screen are in the page (useGridWindow). */
export function GameGrid({ games, sort, listKey, onOpen }: Props) {
  const { from, to, room, gridRef, aboveRef, belowRef, bring } = useGridWindow({ kind: 'covers', count: games.length, listKey })
  const { here, stop, onFocus, onKeyDown } = useArrowWalk({ gridRef, games, from, to, bring })
  return (
    <div role="region" aria-label="Game covers" onFocus={onFocus} onKeyDown={onKeyDown} className="[overflow-anchor:none]">
      <div ref={aboveRef} aria-hidden style={{ height: room.above }} />
      <div ref={gridRef} className={COVERS}>
        {here.map(g => <GameTile key={g.id} game={g} sort={sort} tabIndex={g.id === stop ? 0 : -1} onOpen={onOpen} />)}
      </div>
      <div ref={belowRef} aria-hidden style={{ height: room.below }} />
    </div>
  )
}

/** The same grid while the library loads: as many boxes as a screen holds. */
export function GameGridSkeleton() {
  return (
    <div role="status" aria-label="Loading your library" className={COVERS}>
      {Array.from({ length: 27 }, (_, i) => (
        <span key={i} aria-hidden className="flex flex-col gap-1">
          <span className="skeleton block aspect-[3/4] w-full" />
          <span className="flex h-4 items-center px-0.5"><span className="skeleton h-2.5 w-3/4" /></span>
          <span className="flex h-4 items-center px-0.5"><span className="skeleton h-2 w-1/2" /></span>
        </span>
      ))}
    </div>
  )
}
