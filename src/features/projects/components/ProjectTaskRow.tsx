import { ArrowRightLeft } from 'lucide-react'
import { HoverPeek } from '../../../shared/components/HoverPeek'
import { Tick, cx } from '../../../shared/ui'
import { holdTick, releaseTick, useTickedNow } from '../../../shared/hooks/useTickHold'
import { formatDate } from '../../../shared/utils/dateFormat'
import { TaskDuePill, TaskTitle } from '../../todo/components/TaskRowParts'
import { ToDoItemMenu } from '../../todo/components/ToDoItemActions'
import { useTaskActions } from '../../todo/hooks/useTaskActions'
import { useTaskRowActions } from '../../todo/hooks/useTaskRowActions'
import { dueLabel, isClosedTask, isOpenTask } from '../../todo/taskRules'
import type { Task } from '../../todo/types'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import { useMoveProjectTask } from '../hooks/useProjects'
import { DOTTED } from './peekStyle'
import type { ProjectPhase } from '../types'

/**
 * One task of a project. It IS a task (the one task table): its row is the To do row's (todo/components/TaskRowParts),
 * and the tick, the editor (a day, a time, Google) and its ⋯ are every page's own task actions, so a project task
 * planned for today shows on Personal, and a tick there shows here. When it was closed waits behind a tap on its title.
 */
export function ProjectTaskRow({ task, phases }: { task: Task; phases: ProjectPhase[] }) {
  const act = useTaskActions()
  const move = useMoveProjectTask()
  const lastDayOf = useSpanLastDays()
  const { actions, sheet } = useTaskRowActions(task, act, lastDayOf(task.id))
  const done = task.status === 'done'
  const ticked = useTickedNow(task.id)
  // Today's and late ones say so in the row; a later day opens with the task (owner, 18.10.2026: details on a tap).
  const urgent = isOpenTask(task) && !!dueLabel(task)?.urgent
  const title = <TaskTitle task={task} justDone={ticked} lines={2} />

  const toggle = () => {
    if (done) releaseTick(task.id)
    else holdTick(task.id)
    void act.setDone(task, !done)
  }

  return (
    <li className="group/row flex min-h-[44px] items-start gap-1 rounded-row px-1.5 hover:bg-surface-hover">
      <Tick checked={done} onToggle={toggle} justDone={ticked} label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
        className="h-11 w-9" />
      <div className="min-w-0 flex-1 self-center py-1.5">
        {isClosedTask(task) && task.completed_at ? (
          <HoverPeek trigger={title} className={cx(DOTTED, 'block max-w-full')} panelClassName="w-auto">
            {done ? 'Done' : 'Cancelled'} {formatDate(task.completed_at)}
          </HoverPeek>
        ) : (
          <button type="button" onClick={() => act.open(task)} className="block max-w-full text-left hover:underline">{title}</button>
        )}
        {urgent && <div className="ml-4 mt-1 flex"><TaskDuePill task={task} /></div>}
      </div>
      <ToDoItemMenu
        task={task} {...actions} onEdit={() => act.open(task)}
        extra={{ label: 'Move to', lines: phases.filter(p => p.id !== task.project_phase_id).map(p => ({
          key: p.id, icon: <ArrowRightLeft />, label: p.name, onClick: () => move.mutate({ id: task.id, phaseId: p.id, phaseName: p.name }),
        })) }}
        className="[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/row:opacity-100 [&:has([data-open])]:!opacity-100"
      />
      {sheet}
    </li>
  )
}
