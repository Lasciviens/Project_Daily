import { ToneDot, Truncate, cx } from '../../../shared/ui'
import { PLAY_STATUS_TONE } from '../playStatusTones'
import { STATUS_TEXT, type TgGame } from '../test-game/testGameModel'

/** The game's series in release order, each with its status; a press opens that game in the popup's place. */
export function GameSeries({ games, current, onOpen }: { games: readonly TgGame[]; current: string; onOpen: (id: string) => void }) {
  return (
    <ol className="-mx-2 md:columns-2 md:gap-x-4">
      {games.map(g => (
        <li key={g.id} className="break-inside-avoid">
          <button
            type="button" onClick={() => onOpen(g.id)} disabled={g.id === current} aria-current={g.id === current ? 'true' : undefined}
            className={cx('flex min-h-[36px] w-full items-center gap-2.5 rounded-control px-2 text-left text-body text-fg-2 [@media(pointer:coarse)]:min-h-[44px]', g.id === current ? 'font-semibold text-fg' : 'hover:bg-surface-hover')}
          >
            <span className="w-9 shrink-0 tabular-nums text-fg-muted">{g.release_year ?? '—'}</span>
            <Truncate className="flex-1">{g.title}</Truncate>
            <ToneDot tone={PLAY_STATUS_TONE[g.play_status]} /><span className="sr-only">{STATUS_TEXT[g.play_status]}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}
