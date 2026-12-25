import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { CalendarArrowUp, Check, MoreHorizontal, RotateCcw, Trash2, Zap } from 'lucide-react'
import type { Task, TaskStatus } from '../../todo/types'
import { EmptyState, RowList, Struck, Tick, TonePill, cx, Truncate } from '../../../shared/ui'
import { useTickHold } from '../../../shared/hooks/useTickHold'
import { STATUS_CYCLE, asReal, taskStatusMeta } from './workMeta'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { closedOn, isOpenTask, isOverdueOn, movesToToday } from '../../todo/taskRules'
import { todayStr } from '../../../shared/utils/dateUtils'
import { DueChip, PriorityMark, WaitingChip } from './WorkTaskBits'
import { TaskLabelPills } from '../../todo/components/TaskLabelPills'
import { WorkLogPill } from '../../items/components/WorkLogPill'
import { ItemImportMark } from '../../calendar/imports/ImportMark'
import { useHiddenImport, useReadOnlyImport } from '../../calendar/imports/useImportMarks'

interface Props {
  tasks: Task[]                 // already search/priority-filtered by the page
  placed: Task[]                // the same, for places: a task ticked a moment ago as it stood before
  scope: string                 // what the page's lists show (RowList)
  focusedTaskIds: string[]
  onStatusChange: (id: string, status: TaskStatus) => void
  onDelete: (id: string) => void
  onEdit: (task: Task) => void
  onFocus: (task: Task) => void
  onMoveToToday: (task: Task) => void
}

const STATUS_RANK: Record<string, number> = { in_progress: 1, waiting: 2, open: 3, done: 4 }
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }

const ACTION = 'grid place-items-center rounded-control min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5'

// Dense triage view: one row per task, overdue first, then by activity/priority.
// Click the status dot to cycle status; click the row to edit.
export default function WorkListView({
  tasks, placed, scope, focusedTaskIds, onStatusChange, onDelete, onEdit, onFocus, onMoveToToday,
}: Props) {
  const held = useTickHold()
  const today = todayStr()
  // D8: an unticked iPhone calendar's items are left out of the view (the read stays as it is).
  const hidden = useHiddenImport()
  // An iPhone event over several days still on is never overdue (220, D9).
  const lastDayOf = useSpanLastDays()
  const late = (t: Task) => isOverdueOn(t, today, lastDayOf(t.id))
  const rows = asReal(placed
    .filter(t => (t.status !== 'done' || closedOn(t, today)) && !hidden({ taskId: t.id, scheduleBlockId: t.schedule_block_id }))
    .sort((a, b) => {
      const oa = late(a) ? 0 : 1
      const ob = late(b) ? 0 : 1
      if (oa !== ob) return oa - ob
      const sa = STATUS_RANK[a.status] ?? 3
      const sb = STATUS_RANK[b.status] ?? 3
      if (sa !== sb) return sa - sb
      const pa = PRIORITY_RANK[a.priority] ?? 1
      const pb = PRIORITY_RANK[b.priority] ?? 1
      if (pa !== pb) return pa - pb
      return (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
    }), tasks)

  if (rows.length === 0) {
    return <EmptyState bordered title="No tasks match" description="Clear the search or priority filter to see everything." className="max-w-xl" />
  }

  return (
    <RowList as="ul" scope={scope} className="card max-w-5xl divide-y divide-line overflow-hidden">
      {rows.map(task => {
        const isDone  = task.status === 'done'
        const ticked  = held.has(task.id)
        const meta    = taskStatusMeta(task, lastDayOf(task.id))
        const focused = focusedTaskIds.includes(task.id)

        return (
          <li
            key={task.id}
            onClick={() => onEdit(task)}
            className="group flex min-h-[48px] cursor-pointer items-center gap-2.5 px-2 py-1 transition-colors sm:px-3 [@media(hover:hover)]:hover:bg-surface-hover"
          >
            {/* Status cycle button */}
            <button
              type="button"
              onClick={e => {
                e.stopPropagation()
                const idx  = STATUS_CYCLE.indexOf(task.status)
                const next = STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length]
                onStatusChange(task.id, next)
              }}
              aria-label={`${meta.label} — advance status`}
              title={`${meta.label} — click to advance`}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center md:min-h-[28px] md:min-w-[28px]"
            >
              <span
                data-tone={meta.tone}
                className={cx('block h-3 w-3 rounded-full border-2 border-[rgb(var(--tone))]', isDone && 'bg-[rgb(var(--tone))]', isDone && ticked && 'motion-check-pop')}
              />
            </button>

            <PriorityMark task={task} />

            <Truncate fullText={task.title} className={cx('flex-1 text-body transition-colors duration-200', isDone ? 'text-fg-faint' : 'text-fg')}>
              {focused && <Zap aria-label="Focused" className="-mt-0.5 mr-1 inline h-3.5 w-3.5 fill-current text-accent-600" />}
              <Struck done={isDone} now={ticked}>{task.title}</Struck>
            </Truncate>

            {task.status === 'waiting' && task.waiting_for && (
              <WaitingChip text={task.waiting_for} className="hidden sm:inline-flex" />
            )}

            <TonePill tone={meta.tone} className="hidden shrink-0 md:inline-flex">{meta.label}</TonePill>

            <TaskLabelPills task={task} className="hidden shrink-0 lg:inline-flex" />
            {/* The phone's one-line rows leave it to the card and the item screen, as the labels. */}
            <WorkLogPill details={task.details} className="hidden shrink-0 md:inline-flex" />
            <ItemImportMark refs={{ taskId: task.id, scheduleBlockId: task.schedule_block_id }} className="shrink-0" />

            <DueChip task={task} />

            <WorkRowActions task={task} lastDay={lastDayOf(task.id)} focused={focused} ticked={ticked} onStatusChange={onStatusChange} onFocus={onFocus} onDelete={onDelete} onMoveToToday={onMoveToToday} />
          </li>
        )
      })}
    </RowList>
  )
}

interface RowActionProps {
  task: Task
  /** An iPhone event over several days: its last day (never overdue, no To today while it lasts). */
  lastDay: string | null
  focused: boolean
  ticked: boolean
  onStatusChange: (id: string, status: TaskStatus) => void
  onFocus: (task: Task) => void
  onMoveToToday: (task: Task) => void
  onDelete: (id: string) => void
}

// Done, Focus and Delete. On a phone, and on any touch screen, they sit in one
// ⋯ menu so the title keeps the row's width; from `md` with a mouse they are a
// button row, revealed on hover.
function WorkRowActions({ task, lastDay, focused, ticked, onStatusChange, onFocus, onDelete, onMoveToToday }: RowActionProps) {
  // To today: an overdue item, not a span still on (220, D9), not a read-only iPhone calendar's event (IT021).
  const readOnly = useReadOnlyImport()
  const toToday = movesToToday(task, todayStr(), lastDay) && !readOnly({ taskId: task.id, scheduleBlockId: task.schedule_block_id })
  const isDone = task.status === 'done'
  const toggleDone = () => onStatusChange(task.id, isDone ? 'open' : 'done')
  return (
    <div className="flex shrink-0 items-center" onClick={e => e.stopPropagation()}>
      <Menu>
        <MenuButton
          aria-label="More actions"
          className={cx(ACTION, 'text-fg-faint data-[open]:bg-surface-hover data-[open]:text-fg md:[@media(hover:hover)]:hidden')}
        >
          <MoreHorizontal />
        </MenuButton>
        <MenuItems
          anchor="bottom end"
          transition
          className="menu min-w-[10rem] [--anchor-gap:4px] transition duration-150 data-[closed]:scale-95 data-[closed]:opacity-0"
        >
          <MenuItem>
            <button type="button" onClick={toggleDone} className="menu-item">
              {isDone ? <RotateCcw aria-hidden className="h-4 w-4" /> : <Check aria-hidden className="h-4 w-4" />}
              {isDone ? 'Reopen' : 'Mark done'}
            </button>
          </MenuItem>
          {toToday && (
            <MenuItem>
              <button type="button" onClick={() => onMoveToToday(task)} title="To today: moves its day and its slot" className="menu-item">
                <CalendarArrowUp aria-hidden className="h-4 w-4" /> To today
              </button>
            </MenuItem>
          )}
          {isOpenTask(task) && (
            <MenuItem>
              <button type="button" onClick={() => onFocus(task)} className="menu-item">
                <Zap aria-hidden className="h-4 w-4" /> {focused ? 'Remove focus' : 'Focus'}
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

      <div className="hidden items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 md:[@media(hover:hover)]:flex">
        <Tick checked={isDone} onToggle={toggleDone} justDone={ticked} className="h-7 w-7"
          label={isDone ? 'Reopen' : 'Mark done'} title={isDone ? 'Reopen' : 'Mark done'} />
        {isOpenTask(task) && <button
          type="button"
          onClick={() => onFocus(task)}
          aria-label={focused ? 'Remove focus' : 'Focus'}
          aria-pressed={focused}
          title={focused ? 'Remove focus' : 'Focus'}
          className={cx(ACTION, focused ? 'bg-accent-50 text-accent-600' : 'text-fg-faint [@media(hover:hover)]:hover:bg-surface-hover')}
        >
          <Zap />
        </button>}
        {toToday && <button
          type="button"
          onClick={() => onMoveToToday(task)}
          aria-label="To today"
          title="To today: moves its day and its slot"
          className={cx(ACTION, 'text-fg-faint [@media(hover:hover)]:hover:bg-surface-hover')}
        >
          <CalendarArrowUp />
        </button>}
        <button
          type="button"
          onClick={() => onDelete(task.id)}
          aria-label="Delete"
          title="Delete"
          className={cx(ACTION, 'text-fg-faint [@media(hover:hover)]:hover:bg-danger-soft [@media(hover:hover)]:hover:text-danger')}
        >
          <Trash2 />
        </button>
      </div>
    </div>
  )
}
