import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react'
import { AlignLeft, Ban, CalendarArrowUp, Hourglass, MoreHorizontal, Pencil, Trash2, Zap } from 'lucide-react'
import type { Task, TaskStatus } from '../../todo/types'
import type { Tone } from '../../../shared/ui'
import { Struck, Tick, Truncate, cx } from '../../../shared/ui'
import { useTickedNow } from '../../../shared/hooks/useTickHold'
import { haptic } from '../../../shared/utils/haptics'
import { DueChip, PriorityMark } from './WorkTaskBits'
import { TaskLabelPills } from '../../todo/components/TaskLabelPills'
import { WorkLogPill } from '../../items/components/WorkLogPill'
import { ItemImportMark } from '../../calendar/imports/ImportMark'
import { useHiddenImport, useReadOnlyImport } from '../../calendar/imports/useImportMarks'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { isOpenTask, movesToToday } from '../../todo/taskRules'
import { todayStr } from '../../../shared/utils/dateUtils'

interface Props {
  task: Task
  accentTone?: Tone
  onStatusChange: (id: string, status: TaskStatus, waitingFor?: string) => void
  onDelete: (id: string) => void
  /** The item screen; `row` opens it at that row (the Waiting chip → Waiting for). */
  onEdit: (task: Task, row?: 'waiting') => void
  onFocus: (task: Task) => void
  /** Move to today, offered on an overdue item (taskRules.movesToToday). */
  onMoveToToday?: (task: Task) => void
  isFocused: boolean
  isDragging?: boolean
}

// 44px on touch, 28px with a mouse: the card's own action row.
const ACTION = 'grid place-items-center rounded-control min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5'

export default function WorkTaskCard({
  task, accentTone, onStatusChange, onDelete, onEdit, onFocus, onMoveToToday,
  isFocused, isDragging,
}: Props) {
  const isDone = task.status === 'done'
  // Ticked here a moment ago: the card waits in its column (WorkPage), then leaves it.
  const ticked = useTickedNow(task.id)

  // dnd-kit (not native HTML5 draggable) — see WorkBoard.tsx for why. The
  // whole card is the drag source; a plain tap still opens the editor since
  // PointerSensor only arms a drag once the pointer moves past its distance.
  const { attributes, listeners, setNodeRef, transform } = useDraggable({ id: task.id })
  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined
  // D8: an unticked iPhone calendar's item is left out of the view.
  const hidden = useHiddenImport()
  // To today: an overdue item, not a span still on (220, D9), not a read-only iPhone calendar's event (IT021).
  const lastDayOf = useSpanLastDays()
  const readOnly = useReadOnlyImport()
  const refs = { taskId: task.id, scheduleBlockId: task.schedule_block_id }
  const toToday = movesToToday(task, todayStr(), lastDayOf(task.id)) && !readOnly(refs)
  if (hidden(refs)) return null

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onEdit(task)}
      className={cx(
        // touch-pan-y (not touch-none): the TouchSensor arms drag on a 200ms
        // press-hold, so vertical panning stays intact under a finger.
        'group relative cursor-pointer select-none touch-pan-y rounded-row border bg-surface p-3 transition-[box-shadow,border-color,opacity]',
        '[@media(hover:hover)]:hover:shadow-card-hover',
        isFocused ? 'border-accent-500/40 ring-1 ring-accent-500/25' : 'border-line [@media(hover:hover)]:hover:border-line-strong',
        isDone && !ticked && 'opacity-60',
        isDragging && 'relative z-10 scale-95 opacity-30 shadow-menu',
      )}
    >
      {accentTone && (
        <span data-tone={accentTone} aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-[rgb(var(--tone))]" />
      )}

      {isFocused && (
        <Zap aria-label="Focused" className="absolute right-2.5 top-3 h-3.5 w-3.5 fill-current text-accent-600" />
      )}

      <Truncate as="p" lines={2} fullText={task.title} className={cx('pr-5 text-body font-medium transition-colors duration-200', isDone ? 'text-fg-faint' : 'text-fg')}>
        <Struck done={isDone} now={ticked}>{task.title}</Struck>
      </Truncate>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <PriorityMark task={task} />
        <DueChip task={task} />
        <TaskLabelPills task={task} />
        <WorkLogPill details={task.details} />
        <ItemImportMark refs={{ taskId: task.id, scheduleBlockId: task.schedule_block_id }} />
        {task.description && <AlignLeft aria-label="Has notes" className="h-3 w-3 text-fg-faint" />}
        {/* Who or what it waits for is the item screen's Waiting for row (step 3 of the item screen plan). */}
        {task.status === 'waiting' && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onEdit(task, 'waiting') }}
            title="Who or what are you waiting for?"
            data-tone="warn"
            className="tone-pill max-w-[10rem] [@media(hover:hover)]:hover:brightness-95"
          >
            <Hourglass aria-hidden className="h-3 w-3 shrink-0" />
            {task.waiting_for ? <Truncate>{task.waiting_for}</Truncate> : <span className="italic opacity-70">add…</span>}
          </button>
        )}
      </div>

      {/* Primary actions inline, the rest in an overflow menu.
          Always visible on touch, hover-reveal with a mouse. */}
      <div
        className="-mb-1 -ml-1 mt-1.5 flex items-center gap-0.5 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
        onClick={e => e.stopPropagation()}
      >
        {/* Held or slid, the tick is no handle of the card: it would lose its own tap. */}
        <span onPointerDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}>
          <Tick checked={isDone} onToggle={() => { haptic('light'); onStatusChange(task.id, isDone ? 'open' : 'done') }} justDone={ticked}
            label={isDone ? 'Reopen' : 'Mark done'} title={isDone ? 'Reopen' : 'Mark done'}
            className="h-11 w-11 md:h-7 md:w-7" />
        </span>
        {/* Focus is for work still to do (taskRules.isFocusedOpen). */}
        {isOpenTask(task) && <button
          type="button"
          onClick={() => { haptic('light'); onFocus(task) }}
          aria-label={isFocused ? 'Remove focus' : 'Focus this task'}
          aria-pressed={isFocused}
          title={isFocused ? 'Remove focus' : 'Focus this task'}
          className={cx(ACTION, isFocused ? 'bg-accent-50 text-accent-600' : 'text-fg-faint [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-fg-2')}
        >
          <Zap />
        </button>}

        {/* onPointerDown stopPropagation so a press-hold opens the menu
            instead of arming the card's drag sensor. */}
        <Menu>
          <MenuButton
            aria-label="More actions"
            onPointerDown={e => e.stopPropagation()}
            className={cx(ACTION, 'text-fg-faint [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-fg-2 data-[open]:bg-surface-hover data-[open]:text-fg')}
          >
            <MoreHorizontal />
          </MenuButton>
          <MenuItems
            anchor="bottom end"
            transition
            className="menu min-w-[10rem] [--anchor-gap:4px] transition duration-150 data-[closed]:scale-95 data-[closed]:opacity-0"
          >
            <MenuItem>
              <button type="button" onClick={() => onEdit(task)} className="menu-item">
                <Pencil aria-hidden className="h-4 w-4" /> Edit
              </button>
            </MenuItem>
            {onMoveToToday && toToday && (
              <MenuItem>
                <button type="button" onClick={() => onMoveToToday(task)} title="To today: moves its day and its slot" className="menu-item">
                  <CalendarArrowUp aria-hidden className="h-4 w-4" /> To today
                </button>
              </MenuItem>
            )}
            {task.status !== 'cancelled' && (
              <MenuItem>
                <button
                  type="button"
                  onClick={() => onStatusChange(task.id, 'cancelled')}
                  title="Cancel (keeps a record, unlike Delete)"
                  className="menu-item"
                >
                  <Ban aria-hidden className="h-4 w-4" /> Cancel task
                </button>
              </MenuItem>
            )}
            <div className="menu-sep" />
            <MenuItem>
              <button type="button" onClick={() => onDelete(task.id)} className="menu-item is-danger">
                <Trash2 aria-hidden className="h-4 w-4" /> Delete
              </button>
            </MenuItem>
          </MenuItems>
        </Menu>
      </div>
    </div>
  )
}
