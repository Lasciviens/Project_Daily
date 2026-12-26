import { useState } from 'react'
import { CalendarArrowUp, CornerDownRight } from 'lucide-react'
import type { Task } from '../types'
import { useTaskById, useSubtasks } from '../hooks/useTodos'
import { doneByWorkout, useTaskActions } from '../hooks/useTaskActions'
import { useTaskRowActions } from '../hooks/useTaskRowActions'
import { FoldArrow, Tick, Truncate, cx } from '../../../shared/ui'
import { holdTick, releaseTick, useTickedNow } from '../../../shared/hooks/useTickHold'
import { useSwipeToReveal } from '../../../shared/hooks/useSwipeToReveal'
import { ToDoItemHoverActions, ToDoItemMenu } from './ToDoItemActions'
import { TaskPills, TaskTitle, type TaskSpan } from './TaskRowParts'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { priorityMark, priorityWord } from '../taskTones'
import { PHONE_ROW } from '../phoneRow'

interface Props {
  task:         Task
  canMoveUp?:   boolean
  canMoveDown?: boolean
  onMoveUp?:    () => void
  onMoveDown?:  () => void
  /** Its old place on a past day (Daily, dayItems.carriedToToday): today's list carries it, so here it is dimmed,
   *  says "On today" and has no tick of its own — Mark done and every other action stay in its menu. */
  carried?:     boolean
  /** One day of an iPhone event over several days (Daily, dayItems: "Day 2 of 5"; 220, D9) — said instead of its due. */
  span?:        TaskSpan
}

export function ToDoItem(props: Props) {
  // D8: an item of an iPhone calendar the owner unticked is left out of the view (its reads are untouched).
  const hidden = useHiddenImport()
  if (hidden({ taskId: props.task.id, scheduleBlockId: props.task.schedule_block_id })) return null
  return <TaskRow {...props} />
}

function TaskRow({ task, canMoveUp, canMoveDown, onMoveUp, onMoveDown, carried = false, span = null }: Props) {
  const phone = useBreakpoint() === 'phone'
  const [hovered, setHovered] = useState(false)
  const [subtasksOpen, setSubtasksOpen] = useState(false)
  // Ticked here a moment ago: the row waits in its place, ticked, then its list moves it (useTickHold).
  const justDone = useTickedNow(task.id)
  // THE task actions (useTaskActions) — the same as Work's cards and the
  // session popup: a planned training session's tick, Move, Skip and Delete
  // are the session's own (Skip asks why, Delete asks and offers Undo).
  const act = useTaskActions()
  const lastDayOf = useSpanLastDays()
  const row = useTaskRowActions(task, act, span?.last ?? lastDayOf(task.id))
  const isDone = task.status === 'done'
  // Mobile-only affordance (lg:hidden on the reveal panel below) — desktop
  // already has hover-revealed action buttons including delete.
  const swipe = useSwipeToReveal()

  const { data: parentTask } = useTaskById(task.parent_task_id)
  // Always fetched (cheap, indexed by parent_task_id) rather than gated on
  // subtasksOpen — the count badge needs a number before the row is ever
  // expanded, and react-query dedupes this against the expanded view's key.
  const { data: subtasks = [] } = useSubtasks(task.id)

  const trainedByWorkout = doneByWorkout(task)
  const handleToggle = () => {
    if (isDone) releaseTick(task.id)
    else holdTick(task.id)
    void act.setDone(task, !isDone)
  }

  const actions = {
    ...row.actions,
    // No tick on a carried row: Mark done is in its menu.
    onMarkDone: carried && !isDone ? handleToggle : undefined,
    onMoveUp, onMoveDown, canMoveUp, canMoveDown,
  }

  return (
    <>
      <div className="relative overflow-hidden rounded-row">
        {/* Delete panel revealed behind the row on swipe-left (mobile only).
            Hidden (not unmounted) at rest: the row's overflow-hidden clip and
            this button's own corner radius are coincident, so a resting row
            leaked an antialiased arc at its top-right corner. Hiding it also
            stops screen readers announcing a Delete button per row. */}
        <button
          type="button"
          onClick={() => { void act.remove(task); swipe.close() }}
          disabled={act.busy}
          aria-hidden={!swipe.isOpen}
          tabIndex={swipe.isOpen ? undefined : -1}
          className={cx(
            'absolute inset-y-0 right-0 flex w-[76px] items-center justify-center rounded-r-row bg-danger text-ui font-semibold text-white press-feedback lg:hidden',
            swipe.isOpen ? 'opacity-100 transition-opacity duration-150' : 'pointer-events-none opacity-0',
          )}
        >
          Delete
        </button>

        {/* Entire row opens the editor (a training session: the session); inline controls stopPropagation. */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => { if (!swipe.isOpen) act.open(task) }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act.open(task) } }}
          className={cx(
            phone ? PHONE_ROW.row : 'group relative flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-row px-3 py-2 transition-colors duration-150 press-feedback',
            swipe.isOpen ? 'bg-pane-solid' : 'bg-surface',
            hovered && 'bg-surface-hover',
            carried && 'opacity-60',
          )}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          {...swipe.rowProps}
        >
          {/* Circle checkbox — matches Google Tasks iPhone style; a carried row's tick is today's row's. */}
          {carried ? (
            <span role="img" aria-label={`Carried to today: still open, overdue${phone ? `, ${priorityWord(task)}` : ''}`}
              className={cx('text-fg-faint [&_svg]:h-4 [&_svg]:w-4', phone ? PHONE_ROW.mark : '-ml-3 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center lg:ml-0 lg:mt-0.5 lg:h-auto lg:min-h-0 lg:w-5 lg:min-w-0')}>
              <CalendarArrowUp aria-hidden />
            </span>
          ) : <Tick checked={isDone} onToggle={handleToggle} justDone={justDone}
            // A session a Hevy workout completed stays done (the session popup
            // offers no Reopen either: the workout would close it again).
            disabled={(act.busy && !act.ticking) || trainedByWorkout}
            title={trainedByWorkout ? 'Done by a Hevy workout' : undefined}
            label={trainedByWorkout ? 'Done by a Hevy workout' : isDone ? 'Mark as open' : 'Mark as done'}
            mark={phone ? priorityMark(task) : undefined}
            className={phone ? PHONE_ROW.tick : '-ml-3 min-h-[44px] min-w-[44px] lg:ml-0 lg:mt-0.5 lg:min-h-0 lg:min-w-0'}
          />}

          <div className={cx('min-w-0 flex-1', !phone && 'py-0.5')}>
            <TaskTitle task={task} justDone={justDone} compact={phone} />
            <TaskPills task={task} carried={carried} span={span} compact={phone} />
            {/* Description gets its OWN line — sharing the chip row squeezed it
                to a 1px-wide slot that rendered nothing on a phone. */}
            {task.description && (
              <Truncate as="p" className={cx('text-meta text-fg-muted', !phone && 'ml-4 mt-0.5')}>{task.description}</Truncate>
            )}
            {parentTask && (
              <p className={cx('flex min-w-0 items-center gap-1 text-meta text-fg-faint', !phone && 'ml-4 mt-0.5')}>
                <CornerDownRight className="h-3 w-3 shrink-0" aria-hidden />
                <span className="shrink-0">Subtask of</span> <Truncate className="text-fg-muted">{parentTask.title}</Truncate>
              </p>
            )}
            {subtasks.length > 0 && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); setSubtasksOpen(o => !o) }}
                aria-expanded={subtasksOpen}
                className={cx('inline-flex items-center gap-0.5 text-meta font-semibold text-accent-600', phone ? '-my-1 py-1' : 'ml-4 mt-1')}
              >
                {subtasks.length} subtask{subtasks.length === 1 ? '' : 's'}
                <FoldArrow open={subtasksOpen} />
              </button>
            )}
          </div>

          <ToDoItemMenu task={task} {...actions} className={phone ? PHONE_ROW.menu : undefined} />
          {hovered && <ToDoItemHoverActions task={task} {...actions} />}
        </div>
      </div>

      {/* Google's own subtask depth cap (a subtask can't itself be a parent)
          means this never recurses more than one level. */}
      {subtasksOpen && subtasks.length > 0 && (
        <div className="ml-6 mt-1 flex flex-col gap-1 border-l border-line pl-2">
          {subtasks.map(st => <ToDoItem key={st.id} task={st} />)}
        </div>
      )}

      {row.sheet}
    </>
  )
}
