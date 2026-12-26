import { useState, type ReactNode } from 'react'
import { toast, useCalendarStore } from '../../../app/store'
import { opensListRow } from '../../../shared/components/plan-modal/itemScreenWords'
import { todayStr } from '../../../shared/utils/dateUtils'
import { isUnsent, UNSENT_TEXT } from '../../items/unsentItems'
import { weekIsOver } from '../../training/plan/sessionState'
import { MoveToListSheet } from '../components/MoveToListSheet'
import type { ToDoItemActionHandlers } from '../components/ToDoItemActions'
import { isTrainingTask, movesToToday } from '../taskRules'
import type { Task } from '../types'
import type { TaskActions } from './useTaskActions'

/**
 * What a task row's ⋯ (ToDoItemMenu) and hover strip (ToDoItemHoverActions) do, the same on Personal, Home, Work and in a
 * project: THE task actions (useTaskActions). `sheet` is "Move to list…"; it stands outside the row, which is a button.
 */
export function useTaskRowActions(task: Task, act: TaskActions, lastDay: string | null): { actions: ToDoItemActionHandlers; sheet: ReactNode } {
  const [pickingList, setPickingList] = useState(false)
  const googleConnected = !!useCalendarStore(s => s.accessToken)
  // Not sent yet: a parent and a list need a stored item.
  const unsent = isUnsent(task.id)
  const actions: ToDoItemActionHandlers = {
    onEdit: () => act.edit(task),
    // The item screen at its row (step 3); a task not on Google Tasks keeps the list sheet (opensListRow).
    onSetParent: () => (unsent ? toast.info(UNSENT_TEXT) : act.edit(task, 'parent')),
    onMoveToList: () => (unsent ? toast.info(UNSENT_TEXT) : opensListRow(task, googleConnected) ? act.edit(task, 'list') : setPickingList(true)),
    onCancel: () => { void act.cancel(task) },
    onReopen: () => { void act.reopen(task) },
    onDelete: () => { void act.remove(task) },
    // Not on a read-only iPhone calendar's event (IT021: its day is the iPhone's).
    onMoveToToday: movesToToday(task, todayStr(), lastDay) && !act.readOnly(task) ? () => { void act.moveToToday(task, lastDay) } : undefined,
    busy: act.busy,
    training: isTrainingTask(task) ? {
      onMove: () => act.move(task),
      onSkip: () => act.skip(task),
      // After its week a reopened session is skipped again by the hourly job (167): Move instead.
      onUndoSkip: weekIsOver(task.first_plan_date ?? task.due_date, todayStr()) ? undefined : () => { void act.reopen(task) },
    } : undefined,
  }
  return { actions, sheet: <MoveToListSheet open={pickingList} onClose={() => setPickingList(false)} task={task} /> }
}
