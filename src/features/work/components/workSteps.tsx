import { Circle, Hourglass, Play, Zap } from 'lucide-react'
import type { ExtraActions } from '../../todo/components/ToDoItemActions'
import type { TaskActions } from '../../todo/hooks/useTaskActions'
import { isOpenTask } from '../../todo/taskRules'
import type { Task, TaskStatus } from '../../todo/types'

const STEPS: { status: TaskStatus; label: string; icon: typeof Circle }[] = [
  { status: 'open', label: 'To-do', icon: Circle },
  { status: 'in_progress', label: 'In progress', icon: Play },
  { status: 'waiting', label: 'Waiting', icon: Hourglass },
]

/** Work's own lines in a task's ⋯, on its list and its cards: Focus, then the steps it isn't at (the ring is done). */
export function workSteps(task: Task, focused: boolean, act: TaskActions, onStatusChange: (id: string, status: TaskStatus) => void): ExtraActions | undefined {
  // Focus and the steps are for work still to do (taskRules.isFocusedOpen).
  if (!isOpenTask(task)) return undefined
  return {
    lines: [
      { key: 'focus', icon: <Zap />, label: focused ? 'Remove focus' : 'Focus', tip: focused ? undefined : 'Focus — pin it to the top and start it', onClick: () => { void act.toggleFocus(task) } },
      ...STEPS.filter(s => s.status !== task.status).map(({ status, label, icon: Icon }) => (
        { key: status, icon: <Icon />, label, tip: `${label} — move it to ${label}`, onClick: () => onStatusChange(task.id, status) })),
    ],
  }
}
