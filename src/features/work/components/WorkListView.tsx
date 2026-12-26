import { useState } from 'react'
import { ListChecks, Plus, Zap } from 'lucide-react'
import type { Task, TaskStatus } from '../../todo/types'
import { Button, EmptyState, RowList, Tick, cx } from '../../../shared/ui'
import { useTickedNow } from '../../../shared/hooks/useTickHold'
import { asReal } from './workMeta'
import { workSteps } from './workSteps'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { closedOn, isOverdueOn } from '../../todo/taskRules'
import { NoTasksMatch, WaitingChip } from './WorkTaskBits'
import { TaskPills, TaskTitle } from '../../todo/components/TaskRowParts'
import { ToDoItemHoverActions, ToDoItemMenu } from '../../todo/components/ToDoItemActions'
import type { TaskActions } from '../../todo/hooks/useTaskActions'
import { useTaskRowActions } from '../../todo/hooks/useTaskRowActions'
import { useHiddenImport } from '../../calendar/imports/useImportMarks'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { priorityMark } from '../../todo/taskTones'
import { PHONE_ROW } from '../../todo/phoneRow'
import { useTodayStr } from '../../../shared/hooks/useToday'

interface RowProps {
  act: TaskActions
  onStatusChange: (id: string, status: TaskStatus) => void
}

interface Props extends RowProps {
  tasks: Task[]                 // already search/priority-filtered by the page
  placed: Task[]                // the same, for places: a task ticked a moment ago as it stood before
  scope: string                 // what the page's lists show (RowList)
  focusedTaskIds: string[]
  /** The search or the priority is on: "Clear" takes both off. */
  onClearFilters?: () => void
  onAddTask: () => void
}

const STATUS_RANK: Record<string, number> = { in_progress: 1, waiting: 2, open: 3, done: 4 }
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }

// Triage view: one row per task, the row of Personal's list (TaskRowParts), overdue first, then by activity/priority.
export default function WorkListView({ tasks, placed, scope, focusedTaskIds, onClearFilters, onAddTask, ...row }: Props) {
  const phone = useBreakpoint() === 'phone'
  const today = useTodayStr()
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
    return onClearFilters
      ? <NoTasksMatch onClear={onClearFilters} />
      : <EmptyState bordered icon={<ListChecks />} title="No work tasks" action={<Button size="sm" icon={<Plus />} onClick={onAddTask}>New task</Button>} className="max-w-xl" />
  }

  return (
    <RowList as="ul" scope={scope} className={cx('card max-w-5xl divide-y divide-line overflow-hidden', phone && 'py-1.5')}>
      {rows.map(task => <WorkRow key={task.id} task={task} focused={focusedTaskIds.includes(task.id)} {...row} />)}
    </RowList>
  )
}

/** The To do row (ToDoItem) with Work's own: who it waits for, the focus's bolt, Focus and the steps in ⋯. */
function WorkRow({ task, focused, act, onStatusChange }: RowProps & { task: Task; focused: boolean }) {
  const phone = useBreakpoint() === 'phone'
  const [active, setActive] = useState(false)
  const ticked = useTickedNow(task.id)
  const lastDayOf = useSpanLastDays()
  const { actions, sheet } = useTaskRowActions(task, act, lastDayOf(task.id))
  const own = { ...actions, extra: workSteps(task, focused, act, onStatusChange) }
  const isDone = task.status === 'done'

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={() => act.edit(task)}
        onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); act.edit(task) } }}
        onMouseEnter={() => setActive(true)}
        onMouseLeave={() => setActive(false)}
        onFocus={() => setActive(true)}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setActive(false) }}
        className={cx(phone ? cx(PHONE_ROW.row, '!rounded-none px-1') : 'group relative flex min-h-[44px] cursor-pointer items-start gap-2.5 px-3 py-2 transition-colors duration-150', '[@media(hover:hover)]:hover:bg-surface-hover')}
      >
        <Tick checked={isDone} onToggle={() => onStatusChange(task.id, isDone ? 'open' : 'done')} justDone={ticked}
          label={isDone ? 'Mark as open' : 'Mark as done'}
          mark={phone ? priorityMark(task) : undefined}
          className={phone ? PHONE_ROW.tick : '-ml-3 min-h-[44px] min-w-[44px] lg:ml-0 lg:mt-0.5 lg:min-h-0 lg:min-w-0'} />
        <div className={cx('min-w-0 flex-1', !phone && 'py-0.5')}>
          <TaskTitle task={task} justDone={ticked} compact={phone} before={focused && <Zap aria-label="Focused" className="-mt-0.5 mr-1 inline h-3.5 w-3.5 fill-current text-accent-600" />} />
          <TaskPills task={task} area={false} compact={phone}>{task.status === 'waiting' && task.waiting_for && <WaitingChip text={task.waiting_for} />}</TaskPills>
        </div>
        {/* On a phone, and on any touch screen, one ⋯; with a mouse from `lg`, buttons while the row is under it. */}
        <ToDoItemMenu task={task} {...own} className={phone ? PHONE_ROW.menu : undefined} />
        {active && <ToDoItemHoverActions task={task} {...own} />}
      </div>
      {sheet}
    </li>
  )
}
