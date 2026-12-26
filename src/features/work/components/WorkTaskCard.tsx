import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { AlignLeft, Hourglass, Zap } from 'lucide-react'
import type { SyntheticEvent } from 'react'
import type { Task, TaskStatus } from '../../todo/types'
import type { Tone } from '../../../shared/ui'
import { Tick, Truncate, cx } from '../../../shared/ui'
import { useTickedNow } from '../../../shared/hooks/useTickHold'
import { TaskDuePill, TaskTitle } from '../../todo/components/TaskRowParts'
import { TaskLabelPills } from '../../todo/components/TaskLabelPills'
import { ToDoItemMenu } from '../../todo/components/ToDoItemActions'
import type { TaskActions } from '../../todo/hooks/useTaskActions'
import { useTaskRowActions } from '../../todo/hooks/useTaskRowActions'
import { WorkLogPill } from '../../items/components/WorkLogPill'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { workSteps } from './workSteps'

interface Props {
  task: Task
  accentTone?: Tone
  act: TaskActions
  onStatusChange: (id: string, status: TaskStatus) => void
  isFocused: boolean
  isDragging?: boolean
}

/** Pressed there, the card is not picked up: the tick and the ⋯ keep their own tap. */
const NO_DRAG = { onPointerDown: (e: SyntheticEvent) => e.stopPropagation(), onTouchStart: (e: SyntheticEvent) => e.stopPropagation() }

/** A task on Work's board: a card to drag, with a task row's tick, title and ⋯ (todo/components/TaskRowParts). */
export default function WorkTaskCard({ task, accentTone, act, onStatusChange, isFocused, isDragging }: Props) {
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
  const lastDayOf = useSpanLastDays()
  const { actions, sheet } = useTaskRowActions(task, act, lastDayOf(task.id))
  if (hidden({ taskId: task.id, scheduleBlockId: task.schedule_block_id })) return null

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...listeners}
        onClick={() => act.edit(task)}
        className={cx(
          // touch-pan-y (not touch-none): the TouchSensor arms drag on a 200ms
          // press-hold, so vertical panning stays intact under a finger.
          'group relative flex cursor-pointer select-none touch-pan-y items-start gap-2 rounded-row border bg-surface py-2 pl-3 pr-1 transition-[box-shadow,border-color,opacity]',
          '[@media(hover:hover)]:hover:shadow-card-hover',
          isFocused ? 'border-accent-500/40 ring-1 ring-accent-500/25' : 'border-line [@media(hover:hover)]:hover:border-line-strong',
          isDone && !ticked && 'opacity-60',
          isDragging && 'relative z-10 scale-95 opacity-30 shadow-menu',
        )}
      >
        {accentTone && (
          <span data-tone={accentTone} aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-[rgb(var(--tone))]" />
        )}

        <span className="contents" {...NO_DRAG}>
          <Tick checked={isDone} onToggle={() => onStatusChange(task.id, isDone ? 'open' : 'done')} justDone={ticked}
            label={isDone ? 'Mark as open' : 'Mark as done'}
            className="-ml-3 min-h-[44px] min-w-[44px] lg:ml-0 lg:mt-0.5 lg:min-h-0 lg:min-w-0" />
        </span>

        <div className="min-w-0 flex-1 py-0.5">
          <TaskTitle task={task} justDone={ticked} lines={3} before={isFocused && <Zap aria-label="Focused" className="-mt-0.5 mr-1 inline h-3.5 w-3.5 fill-current text-accent-600" />} />
          <div className="ml-4 mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
            <TaskDuePill task={task} />
            <TaskLabelPills task={task} />
            <WorkLogPill details={task.details} />
            {task.description && <AlignLeft aria-label="Has notes" className="h-3 w-3 text-fg-faint" />}
            {/* Who or what it waits for is the item screen's Waiting for row (step 3 of the item screen plan). */}
            {task.status === 'waiting' && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); act.edit(task, 'waiting') }}
                title="Who or what are you waiting for?"
                data-tone="warn"
                className="tone-pill max-w-[10rem] [@media(hover:hover)]:hover:brightness-95"
              >
                <Hourglass aria-hidden className="h-3 w-3 shrink-0" />
                {task.waiting_for ? <Truncate>{task.waiting_for}</Truncate> : <span className="italic opacity-70">add…</span>}
              </button>
            )}
          </div>
        </div>

        {/* A press-hold on it opens the menu instead of picking the card up. */}
        <span className="contents" {...NO_DRAG}>
          <ToDoItemMenu task={task} {...actions} extra={workSteps(task, isFocused, act, onStatusChange)} className="" />
        </span>
      </div>
      {sheet}
    </>
  )
}
