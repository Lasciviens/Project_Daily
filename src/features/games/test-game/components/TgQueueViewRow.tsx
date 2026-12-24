import { memo, type KeyboardEvent } from 'react'
import { CalendarPlus, ChevronDown, ChevronUp, GripVertical, Play, X } from 'lucide-react'
import { formatPlaytime } from '../../api/playtimeFormat'
import {
  STATUS_TEXT, formatDay, lastPlayedIso, playSeconds, subtitleParts,
  type TgGame, type TgStatusFilter,
} from '../testGameModel'
import { IconButton, ToneDot, Truncate, cx } from '../../../../shared/ui'
import { GameThumb } from './GameThumb'
import { PLAY_STATUS_TONE } from '../../playStatusTones'
import { useDragReorderRow } from '../../../../shared/ui/dragReorder/dragReorderRow'

interface Props {
  game: TgGame
  /** The 1-based places in the whole queue, in list order (a search can show a subset). */
  slots: readonly number[]
  onOpen: (id: string) => void
  onRemove: (id: string) => void
  /** Start playing it now (stamps the start date) — absent when it already is. */
  onPlay?: (id: string) => void
  /** Plan a session in the calendar. */
  onPlan?: (game: TgGame) => void
}

const CONTROL = 'shrink-0 disabled:pointer-events-none disabled:opacity-30'

export const TgQueueViewRow = memo(function TgQueueViewRow({
  game, slots, onOpen, onRemove, onPlay, onPlan,
}: Props) {
  // A row of the shared drag (DragReorderList), by its grip: a mouse drags once it moves, a finger holds, then drags.
  const row = useDragReorderRow(game.id, { handle: true })
  const { index, count, dragging } = row
  const canMoveUp = index > 0
  const canMoveDown = index < count - 1
  // While a row is dragged every row shows the place it gets if it drops now.
  const position = slots[row.place] ?? row.place + 1
  const seconds = playSeconds(game)
  const last = lastPlayedIso(game)
  const status = (game.play_status ?? 'backlog') as TgStatusFilter
  const statusText = STATUS_TEXT[status] ?? status
  const tone = PLAY_STATUS_TONE[game.play_status ?? 'backlog']
  const playtime = seconds != null ? formatPlaytime(seconds / 60) : null

  // Alt+↑/↓ anywhere in the row; plain ↑/↓ on the grip, which owns no other keys.
  function onKeyDown(e: KeyboardEvent<HTMLLIElement>) {
    if (e.defaultPrevented) return // the grip's Alt+↑/↓ (the shared row) already moved it
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    const onGrip = (e.target as HTMLElement).dataset.queueGrip != null
    if (!dir || !(e.altKey || onGrip) || (dir < 0 ? !canMoveUp : !canMoveDown)) return
    e.preventDefault()
    row.move(index + dir, e.target as HTMLElement)
  }

  return (
    <li
      {...row.rowProps}
      data-queue-id={game.id}
      onKeyDown={onKeyDown}
      className={cx(row.rowClassName, '@container/qrow flex items-center gap-1 rounded-row pr-1 @[30rem]/qrow:gap-2', dragging ? 'z-[2] cursor-grabbing bg-surface-2 shadow-menu [&_*]:cursor-grabbing' : 'transition-colors hover:bg-surface-hover')}
    >
      <button
        type="button"
        data-queue-grip=""
        {...row.handleProps}
        onClick={e => e.preventDefault()}
        aria-label={`Reorder ${game.title}, #${position}. Drag, or use the up and down arrow keys`}
        title="Drag to reorder"
        className={cx(row.handleClassName, 'icon-btn -mr-1 shrink-0 cursor-grab text-fg-faint @[30rem]/qrow:mr-0')}
      >
        <GripVertical className="h-[18px] w-[18px]" />
      </button>
      <button
        type="button"
        onClick={() => onOpen(game.id)}
        aria-label={`#${position} ${game.title}, ${statusText}${playtime ? `, ${playtime} played` : ''}`}
        className="flex-1 min-w-0 min-h-[76px] flex items-center gap-3 @[30rem]/qrow:gap-4 py-2 text-left rounded-row"
      >
        <span
          className={`hidden @[38rem]/qrow:block w-11 shrink-0 text-right text-head font-bold leading-none tabular-nums ${position === 1 ? 'text-accent-600' : 'text-fg-faint'}`}
        >
          <span className="mr-px align-top text-body font-semibold opacity-70">#</span>{position}
        </span>

        <span data-popup-origin="" className="relative block shrink-0 overflow-hidden rounded-md">
          <GameThumb game={game} fit="contain" className="h-[60px] w-[45px]" />
          <span className="absolute left-0 top-0 min-w-[18px] rounded-br-md bg-accent-500 px-1 text-center text-micro font-bold leading-[16px] text-on-accent tabular-nums @[38rem]/qrow:hidden">
            {position}
          </span>
        </span>

        <span className="flex-1 min-w-0">
          <Truncate className="text-ui font-semibold text-fg">{game.title}</Truncate>
          <Truncate className="text-meta text-fg-muted">{subtitleParts(game).join(' · ')}</Truncate>
          <span data-tone={tone} className="tone-text mt-1 flex items-center gap-1.5 text-meta font-medium"><ToneDot tone={tone} />{statusText}</span>
        </span>

        <span className="hidden @[48rem]/qrow:flex w-40 shrink-0 flex-col pr-2 items-end text-right text-meta">
          <span className="font-medium text-fg-2 tabular-nums">
            {playtime ?? '—'}
          </span>
          <span className="text-fg-muted">{last ? `Last played ${formatDay(last)}` : 'No recorded play'}</span>
        </span>
      </button>

      <div className="flex shrink-0 items-center">
        {/* Start it / plan it — the queue's two next steps. The controls follow the ROW's
            width: a phone row keeps only Remove (the grip reorders; the game's popup starts or plans it). */}
        {onPlay && status !== 'playing' && <IconButton className={cx(CONTROL, '!hidden @[38rem]/qrow:!inline-flex')} onClick={() => onPlay(game.id)} title="Mark as playing" label={`Mark ${game.title} as playing`}><Play aria-hidden /></IconButton>}
        {onPlan && <IconButton className={cx(CONTROL, '!hidden @[38rem]/qrow:!inline-flex')} onClick={() => onPlan(game)} title="Plan a session" label={`Plan a session of ${game.title}`}><CalendarPlus aria-hidden /></IconButton>}
        <IconButton className={cx(CONTROL, '!hidden @[30rem]/qrow:!inline-flex')} disabled={!canMoveUp} onClick={e => row.move(index - 1, e.currentTarget)} title="Move up" label={`Move ${game.title} up`}><ChevronUp aria-hidden /></IconButton>
        <IconButton className={cx(CONTROL, '!hidden @[30rem]/qrow:!inline-flex')} disabled={!canMoveDown} onClick={e => row.move(index + 1, e.currentTarget)} title="Move down" label={`Move ${game.title} down`}><ChevronDown aria-hidden /></IconButton>
        <IconButton className={cx(CONTROL, 'hover:!text-danger')} onClick={() => onRemove(game.id)} title="Remove from queue" label={`Remove ${game.title} from the queue`}><X aria-hidden /></IconButton>
      </div>
    </li>
  )
})
