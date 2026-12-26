import { useMemo } from 'react'
import { toast } from '../../../app/store'
import { needsDecision, reversePatch, somedayPatch, SOMEDAY_LABEL } from '../needsDecision'
import { useTaskActions } from './useTaskActions'
import { useUpdateTask } from './useTodos'
import { useSpanLastDays } from '../../daily/hooks/useSchedule'
import type { Task, UpdateTaskInput } from '../types'
import { useTodayStr } from '../../../shared/hooks/useToday'

/** The tasks that need a decision, from the Tasks tab's own read (the list only adds rows). */
export function useNeedsDecision(tasks: readonly Task[]) {
  const today = useTodayStr()
  // An iPhone event over several days still on is never a decision (220, D9).
  const lastDayOf = useSpanLastDays()
  return useMemo(() => needsDecision(tasks, today, lastDayOf), [tasks, today, lastDayOf])
}

/** The one-tap answers: pick a day, put it under Someday, delete (asks, with Undo). Each says its result with Undo. */
export function useDecisionActions() {
  const update = useUpdateTask({ report: false })
  const back = useUpdateTask({ report: false })
  const actions = useTaskActions()

  async function apply(task: Task, patch: UpdateTaskInput, words: string) {
    try { await update.mutateAsync({ id: task.id, patch }) } catch { return }
    toast.undo(words, () => { back.mutate({ id: task.id, patch: reversePatch(task, patch) }) })
  }

  return {
    // Same job as Move to today: the item moves, task and slot together (useTaskActions.moveToDay → useMoveItemToDay).
    pickDay: (task: Task, day: string) => actions.moveToDay(task, day),
    someday: (task: Task) => apply(task, somedayPatch(task), `Parked under ${SOMEDAY_LABEL} · ${task.title}`),
    remove: (task: Task) => actions.remove(task),
    open: (task: Task) => actions.open(task),
    /** A read-only iPhone calendar's event (IT021): its day isn't the app's to pick. */
    readOnly: (task: Task) => actions.readOnly(task),
    busy: update.isPending || back.isPending || actions.busy,
  }
}
