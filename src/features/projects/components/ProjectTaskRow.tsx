import { ArrowRightLeft } from 'lucide-react'
import { Tick, cx } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { holdTick, releaseTick, useTickedNow } from '../../../shared/hooks/useTickHold'
import { formatDate } from '../../../shared/utils/dateFormat'
import { TaskDuePill, TaskTitle } from '../../todo/components/TaskRowParts'
import { ToDoItemMenu } from '../../todo/components/ToDoItemActions'
import { useTaskActions } from '../../todo/hooks/useTaskActions'
import { useTaskRowActions } from '../../todo/hooks/useTaskRowActions'
import { dueLabel, isClosedTask, isOpenTask } from '../../todo/taskRules'
import { priorityMark } from '../../todo/taskTones'
import { PHONE_ROW } from '../../todo/phoneRow'
import type { Task } from '../../todo/types'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { useMoveProjectTask } from '../hooks/useProjects'
import type { ProjectPhase } from '../types'

/**
 * One task of a project. It IS a task (the one task table): its row is the To do row's (todo/components/TaskRowParts),
 * and the tick, the editor (a day, a time, Google) and its ⋯ are every page's own task actions, so a project task
 * planned for today shows on Personal, and a tick there shows here. A tap anywhere on the row opens it, as in every task
 * list; when it was closed is the row's tip (hover, or a long press).
 */
export function ProjectTaskRow({ task, phases }: { task: Task; phases: ProjectPhase[] }) {
  const phone = useBreakpoint() === 'phone'
  const act = useTaskActions()
  const move = useMoveProjectTask()
  const lastDayOf = useSpanLastDays()
  const { actions, sheet } = useTaskRowActions(task, act, lastDayOf(task.id))
  const done = task.status === 'done'
  const ticked = useTickedNow(task.id)
  // Today's and late ones say so in the row; a later day opens with the task (owner, 18.10.2026: details on a tap).
  const urgent = isOpenTask(task) && !!dueLabel(task)?.urgent
  const closed = isClosedTask(task) && task.completed_at ? `${done ? 'Done' : 'Cancelled'} ${formatDate(task.completed_at)}` : undefined
  const open = () => act.open(task)

  const toggle = () => {
    if (done) releaseTick(task.id)
    else holdTick(task.id)
    void act.setDone(task, !done)
  }

  return (
    // A phone: the ring under the first letter of the phase's own lines.
    <li className={phone ? '-mx-1.5' : undefined}>
      <div role="button" tabIndex={0} title={closed} onClick={open}
        onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open() } }}
        className={cx(phone ? PHONE_ROW.row : 'group/row flex min-h-[44px] cursor-pointer items-start gap-1 rounded-row px-1.5', '[@media(hover:hover)]:hover:bg-surface-hover')}>
      <Tick checked={done} onToggle={toggle} justDone={ticked} label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
        mark={phone ? priorityMark(task) : undefined} className={phone ? PHONE_ROW.tick : 'h-11 w-9'} />
      <div className={cx('min-w-0 flex-1', !phone && 'self-center py-1.5')}>
        <TaskTitle task={task} justDone={ticked} lines={2} compact={phone} />
        {urgent && <div className={phone ? 'pill-line' : 'ml-4 mt-1 flex'}><TaskDuePill task={task} /></div>}
      </div>
      <ToDoItemMenu
        task={task} {...actions} onEdit={open}
        extra={{ label: 'Move to', lines: phases.filter(p => p.id !== task.project_phase_id).map(p => ({
          key: p.id, icon: <ArrowRightLeft />, label: p.name, onClick: () => move.mutate({ id: task.id, phaseId: p.id, phaseName: p.name, from: task.project_phase_id ?? null }),
        })) }}
        className={phone ? PHONE_ROW.menu : '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/row:opacity-100 [&:has([data-open])]:!opacity-100'}
      />
      </div>
      {sheet}
    </li>
  )
}
