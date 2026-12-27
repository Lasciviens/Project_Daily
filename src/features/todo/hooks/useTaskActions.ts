import { useEntityModal } from '../../../shared/modals'
import { todayStr } from '../../../shared/utils/dateUtils'
import { formatDate } from '../../../shared/utils/dateFormat'
import { useTrainingPlanActions } from '../../training/hooks/useTrainingPlanActions'
import { useMoveItemToDay, useRepeatDay } from '../../items/useItems'
import { useJobDayQuestion } from '../../items/useJobDayQuestion'
import { isUnsent, UNSENT_TEXT } from '../../items/unsentItems'
import { useUnsentItem } from '../../items/useUnsentItem'
import type { TrainingPlanRef } from '../../training/api/trainingPlanApi'
import { isOpenTask, isTrainingTask, movesToToday } from '../taskRules'
import { comesBack, WONT_COME_BACK } from '../afterDone'
import { useCancelTask, useDeleteTask, useDoneOn, useToggleTask, useUpdateTask } from './useTodos'
import type { Task, TaskStatus } from '../types'
import { UNCHECKED_TEXT, useImportSend } from '../../calendar/imports/useImportMarks'
import { inviteeQuestion, NOT_SENT_TEXT, READ_ONLY_TEXT } from '../../../shared/components/plan-modal/itemScreenWords'
import { toast } from '../../../app/store'

/** The training plan a task row stands for (the session popup's own target). */
export function planRefForTask(task: Task): TrainingPlanRef {
  return {
    target: { kind: 'task', taskId: task.id, blockId: null },
    info: {
      title: task.title, date: task.due_date ?? todayStr(), startHHMM: task.due_time?.slice(0, 5) ?? null,
      minutes: null, routineId: task.hevy_routine_id ?? null,
    },
  }
}

/** A repeat's day that is a task (156): ticked, skipped and undone as that
 *  day of its repeat (useRepeatDay — a skipped day comes off the series on
 *  Google, the result says so with Undo), never by a plain status write. */
function repeatDayOf(task: Task): { scheduleBlockId: string; date: string } | null {
  return task.schedule_block_id && task.occurrence_date ? { scheduleBlockId: task.schedule_block_id, date: task.occurrence_date } : null
}

/** An action on a task the database has; on one added here and still on its way it only says so (Edit and Delete work there:
 *  useUnsentItem). */
function stored<A extends unknown[], R>(act: (task: Task, ...rest: A) => R) {
  return (task: Task, ...rest: A): R | Promise<void> => {
    if (!isUnsent(task.id)) return act(task, ...rest)
    toast.info(UNSENT_TEXT)
    return Promise.resolve()
  }
}

/** Done by its Hevy workout: the workout would close it again, so it can't be reopened. */
export function doneByWorkout(task: Task): boolean {
  return isTrainingTask(task) && task.status === 'done' && !!task.hevy_workout_id
}

/**
 * THE actions on a task (owner, 12.10.2026: one action, one hook, the same on
 * every page). Daily, Home and Work rows used to do these their own way: Work
 * marked done with two writes and a toast, Daily with one silent write; Work
 * asked before a delete, Daily didn't; only Work's Done button took a task out
 * of the focus. Now every surface calls these.
 *
 * A training session is the session's own action (the same hook as its popup):
 * cancel = Skip (asks why), reopen a skip = Undo skip, delete asks and offers
 * Undo. Every action reports its result ("Task done", "Item deleted · Undo");
 * errors are toasted by the mutations; these never throw.
 */
export function useTaskActions() {
  const modal = useEntityModal()
  const toggle = useToggleTask()
  const cancelTask = useCancelTask()
  const update = useUpdateTask()
  const remove = useDeleteTask()
  const session = useTrainingPlanActions()
  const repeatDay = useRepeatDay()
  const askJob = useJobDayQuestion()
  const moveItem = useMoveItemToDay()
  const doneOn = useDoneOn()
  const unsent = useUnsentItem()
  // An iPhone event (220): a read-only calendar's can't be moved or deleted here (IT021); an invited one's move and
  // delete ask D11's question about what waits now, and only Send sends it (useImportSend).
  const importSend = useImportSend()
  const refsOf = (task: Task) => ({ taskId: task.id, scheduleBlockId: task.schedule_block_id })

  const quietly = (p: Promise<unknown>) => p.then(() => undefined, () => undefined)

  function setDone(task: Task, done: boolean): Promise<void> {
    if (done === (task.status === 'done')) return Promise.resolve()
    if (isTrainingTask(task)) {
      if (!done && doneByWorkout(task)) return Promise.resolve()
      const plan = planRefForTask(task)
      return quietly(done ? session.markDone(plan) : session.reopen(plan))
    }
    const day = repeatDayOf(task)
    // The job's day with no Where yet asks Home / Office / On leave first (225); its answer does the tick.
    if (day && done && askJob({ ...day, title: task.title, details: task.details, taskId: task.id },
      () => { void quietly(repeatDay.mutateAsync({ ...day, action: 'done', title: task.title })) })) return Promise.resolve()
    if (day) return quietly(repeatDay.mutateAsync({ ...day, action: done ? 'done' : 'undo', title: task.title }))
    const after = comesBack(task)
    return quietly(toggle.mutateAsync({ id: task.id, isDone: done, title: task.title, ...(after ? { after } : {}) }))
  }

  /** Cancel keeps a record (unlike Delete) — a done task too; a training
   *  session is skipped with a reason (only while still to do). */
  function cancel(task: Task): Promise<void> {
    if (task.status === 'cancelled') return Promise.resolve()
    if (isTrainingTask(task)) {
      if (isOpenTask(task)) session.openSkip(planRefForTask(task))
      return Promise.resolve()
    }
    const day = repeatDayOf(task)
    // A skipped day of an accepted iPhone repeat leaves the series on the iPhone too (an EXDATE): D11 / IT021 first.
    if (day) {
      return quietly(importSend.run(refsOf(task), {
        title: `Skip “${task.title}” on ${formatDate(day.date)}?`,
        change: () => repeatDay.mutateAsync({ ...day, action: 'skip', title: task.title }),
      }))
    }
    // A done plan's effect (a watch, a purchase draft …) is undone and said — the same helper as the untick (216).
    return quietly(cancelTask.mutateAsync({ id: task.id, was: { status: task.status, is_focused: task.is_focused, completed_at: task.completed_at }, returns: !!comesBack(task) }))
  }

  /** Back to open: a done one is unticked, a cancelled one restored (Undo skip for a session). */
  function reopen(task: Task): Promise<void> {
    if (task.status === 'done') return setDone(task, false)
    if (task.status !== 'cancelled') return Promise.resolve()
    if (isTrainingTask(task)) return quietly(session.undoSkip({ taskId: task.id }))
    const day = repeatDayOf(task)
    if (day) return quietly(repeatDay.mutateAsync({ ...day, action: 'undo', title: task.title }))
    return quietly(update.mutateAsync({ id: task.id, patch: { status: 'open' } }))
  }

  /** Any status (Work's columns, list and drag): done/cancelled/reopen go through the actions above. */
  function setStatus(task: Task, status: TaskStatus, opts?: { waitingFor?: string }): Promise<void> {
    if (status === 'done') return setDone(task, true)
    if (status === 'cancelled') return cancel(task)
    if (doneByWorkout(task)) return Promise.resolve()
    // A training session reopens through its own actions first; any other
    // closed task moves in one write (one message, not "reopened" + "started").
    if (!isOpenTask(task) && (status === 'open' || isTrainingTask(task) || repeatDayOf(task))) {
      return reopen(task).then(() => status === 'open' ? undefined : setStatus({ ...task, status: 'open' }, status, opts))
    }
    if (status === task.status && opts?.waitingFor === undefined) return Promise.resolve()
    return quietly(update.mutateAsync({ id: task.id, patch: {
      status,
      ...(opts?.waitingFor !== undefined ? { waiting_for: opts.waitingFor || null } : {}),
    } }))
  }

  /** Work's focus: focusing an open task starts it. A closed task leaves the focus by itself (migration 143). */
  function toggleFocus(task: Task): Promise<void> {
    if (!task.is_focused && !isOpenTask(task)) return Promise.resolve()
    return quietly(update.mutateAsync({ id: task.id, patch: {
      is_focused: !task.is_focused,
      ...(!task.is_focused && task.status === 'open' ? { status: 'in_progress' as TaskStatus } : {}),
    } }))
  }

  /** An open one-off item to a day — its slot and its due together, in the data (useMoveItemToDay says it, with
   *  Undo): Needs a decision's day. A training session moves through its own Move…, a repeat's day never alone. */
  function moveToDay(task: Task, day: string): Promise<void> {
    if (!isOpenTask(task) || isTrainingTask(task) || repeatDayOf(task)) return Promise.resolve()
    return quietly(importSend.run(refsOf(task), { title: `Move “${task.title}”?`, change: () => moveItem.mutateAsync({ task, day }) }))
  }

  /** An overdue item to today (taskRules.movesToToday; `lastDay`: an iPhone event over several days — 220, D9). */
  function moveToToday(task: Task, lastDay?: string | null): Promise<void> {
    const today = todayStr()
    return movesToToday(task, today, lastDay) ? moveToDay(task, today) : Promise.resolve()
  }

  /** A read-only calendar's event (IT021): rows don't offer what would change it (a move, a delete). */
  const readOnly = (task: Task) => importSend.markOf(refsOf(task))?.readOnly === true

  /** Done on (owner, 07.12.2026: "Today, change later"): a done task's day changed afterwards (useDoneOn). */
  const setDoneOn = doneOn.setDoneOn

  /** Asks first, says what happened, offers Undo (the owner's rule for every delete). */
  async function removeTask(task: Task): Promise<void> {
    if (isTrainingTask(task)) return quietly(session.deleteSession(planRefForTask(task)))
    const refs = refsOf(task)
    // Read now (marks not loaded yet too: an iPhone event is never taken for an app item); a failed read of an invited
    // event refuses — the question would go by stale data.
    const mark = await importSend.markForChange(refs)
    if (mark === 'unchecked') { toast.warning(UNCHECKED_TEXT); return }
    if (mark?.readOnly) { toast.warning(READ_ONLY_TEXT); return }
    // An iPhone event's Undo: an invited one's put-back asks for its Send at that moment.
    const afterUndo = mark ? () => importSend.afterUndo(refs, task.title) : undefined
    if (mark && mark.invitees > 0) {
      const title = `Delete “${task.title}”?`
      const outcome = await remove.run([task.id], {
        title, message: inviteeQuestion(mark.invitees, { earlier: mark.confirmNeeded }), confirmLabel: 'Send', done: 'Item deleted', afterUndo,
      })
      if (outcome === 'deleted') await importSend.sendWaiting(refs, title, mark.confirmNeeded ? 2 : 1)
      else if (outcome === 'kept') toast.info(NOT_SENT_TEXT)
      return
    }
    // An open one that repeats after done ends with it (256): the question says so.
    await remove.run([task.id], { title: `Delete “${task.title}”?`, message: isOpenTask(task) && comesBack(task) ? WONT_COME_BACK : undefined, done: 'Item deleted', afterUndo })
  }

  /** The item screen; `row` opens it at that row ("Set parent…", "Move to list…", a Waiting chip — step 3). */
  const edit = (task: Task, row?: 'waiting' | 'parent' | 'list') => modal.open({ kind: 'task', id: task.id, ...(row ? { config: { openRow: row } } : {}) })
  /** A row tap: a training session opens as the session, anything else its editor. */
  const open = (task: Task) => (isTrainingTask(task) ? modal.open({ kind: 'training-session', taskId: task.id }) : edit(task))

  return {
    setDone: stored(setDone), cancel: stored(cancel), reopen: stored(reopen), setStatus: stored(setStatus), toggleFocus: stored(toggleFocus),
    remove: (task: Task) => (isUnsent(task.id) ? quietly(unsent.remove(task.id)) : removeTask(task)), edit, open, moveToDay: stored(moveToDay), moveToToday: stored(moveToToday), setDoneOn, readOnly,
    /** A training session's own: Move (asks the day and time), Skip (asks why). */
    move: (task: Task) => session.openMove(planRefForTask(task)),
    skip: (task: Task) => session.openSkip(planRefForTask(task)),
    /** Only a plain task's own tick is on its way: it may be taken back at once (the writes go in order). */
    ticking: toggle.isPending,
    busy: importSend.busy || toggle.isPending || cancelTask.isPending || update.isPending || remove.busy || session.busy || repeatDay.isPending || moveItem.isPending || doneOn.isPending,
  }
}

export type TaskActions = ReturnType<typeof useTaskActions>
