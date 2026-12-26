import { useMemo } from 'react'
import { doneMessage, removedWatchAt, reopenMessage } from '../../items/tickMessage'
import { changeStatusWithEffects, sendWatchesSoon, type StatusChange } from './taskEffects'
import { keepPreviousData, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchAllTasks,
  fetchTasksBySection,
  fetchTasksForDay,
  fetchTasksByWeek,
  fetchTasksByMonth,
  fetchWorkTasks,
  fetchOpenTrainingSessionTasks,
  fetchTaskById,
  fetchTasksByIds,
  fetchSubtasks,
  createTask,
  updateTask,
  fetchTaskSlotDays,
} from '../api/tasksApi'
import { ensureValidCalendarToken } from '../../calendar/api/calendarTokenSync'
import { googleTasksOutbox } from '../api/googleTasksSync'
import { toast, useCalendarStore, type ToastAction } from '../../../app/store'
import { logError } from '../../../shared/utils/logError'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { mapRowsInCache, putRowsInCache, restoreCache, snapshotCache } from '../../../shared/query/cachePatch'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { rowsOf, type RowOverrides } from '../../../shared/utils/deletedRows'
import { BLOCK_EVENT_RESET } from '../../calendar/areas/restoreResets'
import { drainICloudSoon } from '../../calendar/areas/appleAreas'
import { dayTasks, sectionForDay } from '../taskRules'
import { localDayOf, todayStr, formatLocalDate } from '../../../shared/utils/dateUtils'
import { formatDate, formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { applyTaskPatch, doneAtOnDay, doneOnBounds, lateTickDay, plainOwnDay, taskUpdateMessage } from '../taskWrites'
import { isTrainingTask } from '../taskRules'
import type { CreateTaskInput, UpdateTaskInput, Task, TaskStatus } from '../types'

// Aggregated overview of every active task (+ recently done) — the Daily "Tasks"
// tab groups these into Overdue / Today / Upcoming / No date / Done.
export function useAllTasks() {
  return useQuery({
    queryKey: qk.tasks.list(),
    queryFn: fetchAllTasks,
    staleTime: STALE.live,
  })
}

export function useTasksBySection(section: string, enabled = true) {
  return useQuery({
    queryKey: qk.tasks.section(section),
    queryFn: () => fetchTasksBySection(section),
    staleTime: STALE.live,
    enabled,
  })
}

export function useOpenTrainingSessionTasks() {
  return useQuery({
    queryKey: qk.tasks.trainingOpen(),
    queryFn: fetchOpenTrainingSessionTasks,
    staleTime: STALE.live,
  })
}

/**
 * THE day list (Daily's day pane and rail, Home's tasks card, overview and
 * brief, the week strip's today count): one read, split by taskRules.dayTasks
 * — open (overdue first), done and cancelled on that day, and their counts.
 */
export const dayTasksQuery = (day: string, today: string) => queryOptions({
  queryKey: qk.tasks.day(day, today),
  queryFn: () => fetchTasksForDay(day, today),
  staleTime: STALE.live,
})

const NO_TASKS: readonly Task[] = []

export function useDayTasks(day: string) {
  const today = todayStr()
  const query = useQuery(dayTasksQuery(day, today))
  const split = useMemo(() => dayTasks(query.data ?? [], day, today), [query.data, day, today])
  // The repeat days the read found, whatever day they closed on: a day ticked
  // late (or ahead) closes on the day of the tick, yet is still its own day's
  // state — the split above only lists what closed on `day`.
  const repeatDays = useMemo(() => (query.data ?? []).filter(t => t.schedule_block_id && t.occurrence_date), [query.data])
  return { ...split, all: query.data ?? NO_TASKS, repeatDays, section: sectionForDay(day, today), isLoading: query.isLoading, isFetching: query.isFetching, ready: query.data !== undefined, isError: query.isError && query.data === undefined, refetch: query.refetch }
}

/** Shared options (the start's first reads use them too). yyyy-MM-dd, both in. */
export const tasksByWeekQuery = (startStr: string, endStr: string) => queryOptions({
  queryKey: qk.tasks.week(startStr, endStr),
  queryFn: () => fetchTasksByWeek(startStr, endStr),
})

export function useTasksByWeek(weekStart: Date, weekEnd: Date) {
  return useQuery(tasksByWeekQuery(formatLocalDate(weekStart), formatLocalDate(weekEnd)))
}

/** Shared options (Personal → Month prefetches its neighbouring months with them). yyyy-MM-dd, both in. */
export const tasksByMonthQuery = (startStr: string, endStr: string) => queryOptions({
  queryKey: qk.tasks.month(startStr, endStr),
  queryFn: () => fetchTasksByMonth(startStr, endStr),
})

export function useTasksByMonth(monthStart: Date, monthEnd: Date, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...tasksByMonthQuery(formatLocalDate(monthStart), formatLocalDate(monthEnd)), enabled })
}

// Best-effort: drain whatever migration 071's DB triggers just enqueued so a
// create/edit/toggle/delete still feels instant when Google is reachable.
// The outbox (populated atomically with the tasks write, not by this call)
// is the actual safety net — a failure here just means "will retry later",
// never a lost operation. The token goes through ensureValidCalendarToken:
// the stored one can be past its hour (a phone back from the background),
// and every call then failed with 401 instead of refreshing first. The outbox's
// code comes with the first drain, not with the app's start.
async function drainBestEffort(context: Record<string, unknown>): Promise<string | null> {
  if (!useCalendarStore.getState().accessToken) return null // Google not connected here
  try {
    const token = await ensureValidCalendarToken()
    if (!token) return 'Google sign-in expired: reconnect Google in Settings → Subscriptions'
    const { drainGoogleTasksOutbox } = await googleTasksOutbox()
    const { failed } = await drainGoogleTasksOutbox(token)
    return failed > 0 ? `${failed} Google Tasks sync operation(s) failed — will retry` : null
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError(`Google Tasks outbox drain failed: ${message}`, context)
    return message
  }
}

/**
 * Delivers the Google Tasks outbox in the background: the save is done and
 * reported as soon as the database answers (owner, 13.10.2026: "the UI keeps
 * me waiting while it saves"); Google follows a moment later. Concurrent
 * drains are safe (the outbox claim skips rows another drain holds).
 */
export function syncGoogleTasksSoon(context: Record<string, unknown>, warn = false): void {
  void drainBestEffort(context).then(err => {
    if (err && warn) toast.warning(`Google Tasks sync failed: ${err}`)
  })
}

// Every task mutation below is built on useMutationWithFeedback: errors are
// always toasted + logged, and the result is said once the write answers.
// `report: false` is for a multi-step save that reports the whole result
// itself (the plan editor's "Saved").

export function useCreateTask({ report = true }: { report?: boolean } = {}) {
  return useMutationWithFeedback({
    action: 'create_task',
    // `skipGoogleTasks` is set by the plan modal when this task will also be
    // represented as a linked Google Calendar EVENT (via its time block).
    // Without it the same task shows up on Google Calendar twice — once as a
    // Google Task, once as the event — the "task duplicate" bug. The calendar
    // event is the canonical two-way-linked record (time_blocks
    // .google_calendar_event_id + migrations 038/043), so the Google Task copy
    // is suppressed in that case via google_sync_enabled: false.
    mutationFn: async ({ skipGoogleTasks, ...input }: CreateTaskInput & { skipGoogleTasks?: boolean }) => {
      const token = useCalendarStore.getState().accessToken
      const googleSyncEnabled = !!token && !skipGoogleTasks
      const task = await createTask({ ...input, google_sync_enabled: googleSyncEnabled })
      // The INSERT's own trigger already enqueued the outbox row atomically —
      // this delivers it promptly instead of waiting for the next drain.
      if (googleSyncEnabled) syncGoogleTasksSoon({ taskId: task.id }, true)
      return { task }
    },
    successMessage: () => (report ? 'Task added' : undefined),
    invalidates: [qk.tasks.all],
  })
}

export function useUpdateTask({ report = true }: { report?: boolean } = {}) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'update_task',
    mutationFn: async ({ id, patch }: { id: string; patch: UpdateTaskInput }) => {
      const task = await updateTask(id, patch)
      // Whether this edit touched a Google-synced field is decided by
      // migration 071's DB trigger (it has OLD/NEW); this only delivers what
      // it enqueued — in the background.
      syncGoogleTasksSoon({ taskId: id })
      // Done / reopened ("✓ "), a new title (077's trigger renames its slot), a repeat's day moved (156: the
      // database took its day out of the repeat): the triggers queued the Apple Calendar side — sent shortly.
      if (patch.status !== undefined || patch.title !== undefined || (patch.due_date !== undefined && task.schedule_block_id)) drainICloudSoon()
      return task
    },
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: qk.tasks.all })
      const snapshot = snapshotCache(qc, qk.tasks.all)
      const now = new Date().toISOString()
      mapRowsInCache<Task>(qc, qk.tasks.all, new Set([id]), t => applyTaskPatch(t, patch, now))
      return { snapshot }
    },
    onSuccess: task => putRowsInCache(qc, qk.tasks.all, [task]),
    onError: (_err, _vars, ctx) => { if (ctx) restoreCache(qc, ctx.snapshot) },
    successMessage: (_task, { patch }) => (report ? taskUpdateMessage(patch) : undefined),
    // A task edit can move/retitle a linked schedule block — keep schedule
    // views in sync (the plan modal syncs the block itself).
    invalidates: ['taskGraph'],
  })
}

/** Done, open or cancelled, with what it did to a linked plan's thing (211/216) and the background sends. */
async function writeStatus(id: string, patch: { status: TaskStatus; completed_at?: string }, wasDone?: boolean): Promise<StatusChange> {
  const r = await changeStatusWithEffects(id, patch, wasDone)
  syncGoogleTasksSoon({ taskId: id })
  // Its slot's Apple Calendar event gains or loses "✓ " (155): queued by the triggers, sent shortly.
  drainICloudSoon()
  return r
}

/** Undo of an untick or a cancel that removed a watch (216): ticked again at the tick's own time, so the watch comes
 *  back at its date ("Task done · Dune marked watched"). */
function useRetickTask() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'retick_task',
    mutationFn: ({ id, at }: { id: string; at: string }) => writeStatus(id, { status: 'done', completed_at: at }),
    onSuccess: r => { putRowsInCache(qc, qk.tasks.all, [r.task]); sendWatchesSoon(qc, r.outcomes) },
    successMessage: r => doneMessage(r.outcomes),
    invalidates: ['taskGraph', 'media'],
  })
}

/** An untick or a cancel: its message, with Undo when it removed a watch (Undo ticks it again at its own time). */
function useUntickReport(lead: 'Task reopened' | 'Task cancelled') {
  const retick = useRetickTask()
  return {
    message: (r: StatusChange) => (removedWatchAt(r.outcomes) ? undefined : reopenMessage(r.outcomes, lead)),
    offerUndo: (r: StatusChange) => {
      const at = removedWatchAt(r.outcomes)
      if (at) toast.undo(reopenMessage(r.outcomes, lead), () => { retick.mutate({ id: r.task.id, at }) })
    },
  }
}

/** A tick, with the task's own day when it came late (taskWrites.lateTickDay; null for an untick). */
interface Tick extends StatusChange { lateDay: string | null }

/** The late tick's button (owner, 14.12.2026: "need a solution quick simple"): "On Sat 12.12.2026", its tip starting
 *  with its words; its tap is Done on. One for every tick that offers it (a task, a repeat's day). */
export function lateTickStep(day: string, onClick: () => void): ToastAction {
  const on = `On ${formatWeekdayDate(day)}`
  return { label: on, tip: `${on} — done on its own day, not today (Done on)`, onClick }
}

/**
 * The tick and the untick of a task (every way in: useTaskActions().setDone). A tick that came late — the task's own
 * day is before today (owner, 14.12.2026: "if I have completed a task on some day but it was a task from 2 days ago
 * maybe i did that 2 days ago and forgot to mark. need a solution quick simple.") — still closes it today (owner,
 * 07.12.2026: "Today, change later"), and its Done toast offers that day: "Task done · On Sat 12.12.2026", whose one
 * tap is Done on ("Done on 12.12.2026 · Undo").
 */
export function useToggleTask() {
  const qc = useQueryClient()
  const untick = useUntickReport('Task reopened')
  const doneOn = useDoneOn()
  return useMutationWithFeedback({
    action: 'toggle_task',
    mutationFn: async ({ id, isDone }: { id: string; isDone: boolean }): Promise<Tick> => {
      // The slot's day is read beside the write (a tick never moves it); a failed read falls back to the due day.
      const [r, slot] = await Promise.all([
        writeStatus(id, { status: isDone ? 'done' : 'open' }),
        isDone ? fetchTaskSlotDays(id).catch(() => null) : Promise.resolve(null),
      ])
      return { ...r, lateDay: isDone ? lateTickDay(r.task, plainOwnDay(r.task, slot), todayStr()) : null }
    },
    instant: {
      root: qk.tasks.all,
      patch: (c, { id, isDone }) => {
        const now = new Date().toISOString()
        mapRowsInCache<Task>(c, qk.tasks.all, new Set([id]), t => applyTaskPatch(t, { status: isDone ? 'done' : 'open' }, now))
      },
    },
    onSuccess: (r, { id, isDone }) => {
      // Tapped again meanwhile: this answer is the older one, and the screen shows the newer already.
      const newer = qc.isMutating({ mutationKey: ['toggle_task'], predicate: m => (m.state.variables as { id: string } | undefined)?.id === id }) > 1
      if (!newer) putRowsInCache(qc, qk.tasks.all, [r.task])
      sendWatchesSoon(qc, r.outcomes)
      if (!isDone) untick.offerUndo(r)
      const day = r.lateDay
      if (day) toast.doneOffer(doneMessage(r.outcomes), lateTickStep(day, () => { void doneOn.setDoneOn(r.task, day) }))
    },
    // What the tick did to the thing it plans (211): "Task done · Kettle bought — check it in Shop"; a late tick's toast
    // with its day is onSuccess's.
    successMessage: (r, { isDone }) => (isDone ? (r.lateDay ? undefined : doneMessage(r.outcomes)) : untick.message(r)),
    // The schedule reads carry each block's task status (Training's "next session", the agenda's Done); a movie or
    // episode plan's watch (216) moves Media's lists.
    invalidates: ['taskGraph', 'media'],
  })
}

/**
 * Done on as one action (owner, 07.12.2026: "Today, change later"): a done task's day changed afterwards, between the
 * day it was made and today (taskWrites.doneOnBounds) — the item screen's row (useTaskActions().setDoneOn) and a late
 * tick's "On …" (a task's, a repeat day's). A training session is done by its session or its Hevy workout: never here.
 */
export function useDoneOn() {
  const doneOn = useSetDoneOn()
  function setDoneOn(task: Task, day: string): Promise<void> {
    const { min, max } = doneOnBounds(task, todayStr())
    if (task.status !== 'done' || isTrainingTask(task) || day < min || day > max) return Promise.resolve()
    const at = doneAtOnDay(task, day, new Date())
    if (at === task.completed_at) return Promise.resolve()
    return doneOn.mutateAsync({ id: task.id, at, was: task.completed_at }).then(() => undefined, () => undefined)
  }
  return { setDoneOn, isPending: doneOn.isPending }
}

/**
 * Done on (owner, 07.12.2026: "i just forgot to mark it done so it is wrong that it was done today" — the owner chose
 * "Today, change later"): a done task's close time moved to another day — "Done on 01.12.2026 · Undo" puts the time it
 * had back. Only completed_at is written: every "done on a day" read follows it, and a watch the tick wrote keeps its
 * own date (216 acts on a status change only — no re-dating of watches). The database refuses a future day (219).
 */
export function useSetDoneOn() {
  const qc = useQueryClient()
  const write = (id: string, at: string) => updateTask(id, { completed_at: at }).then(task => {
    // Google Tasks' copy follows from 071's outbox, if this write queued anything.
    syncGoogleTasksSoon({ taskId: id })
    return task
  })
  const undo = useMutationWithFeedback({
    action: 'set_done_on_undo',
    mutationFn: ({ id, at }: { id: string; at: string }) => write(id, at),
    onSuccess: task => putRowsInCache(qc, qk.tasks.all, [task]),
    successMessage: task => `Done on ${formatDate(localDayOf(task.completed_at) ?? '')} again`,
    invalidates: ['taskGraph'],
  })
  return useMutationWithFeedback({
    action: 'set_done_on',
    silent: 'its own toast with Undo says the new day',
    mutationFn: ({ id, at }: { id: string; at: string; was: string | null }) => write(id, at),
    onSuccess: (task, { id, was }) => {
      putRowsInCache(qc, qk.tasks.all, [task])
      const said = `Done on ${formatDate(localDayOf(task.completed_at) ?? '')}`
      if (was) toast.undo(said, () => { undo.mutate({ id, at: was }) })
      else toast.success(said)
    },
    invalidates: ['taskGraph'],
  })
}

/** What Undo of a cancel puts back: the task as it stood. */
export type CancelledFrom = Pick<Task, 'status' | 'is_focused' | 'completed_at'>

/** Cancel (a record kept, unlike Delete): "Task cancelled · Undo". A done plan's effect is undone as a reopen undoes it
 *  (211/216), and it says so: "Task cancelled · watch removed" (Undo ticks it again) / "· your watch kept" (no Undo: a
 *  new tick would act on the thing again). */
export function useCancelTask() {
  const qc = useQueryClient()
  const untick = useUntickReport('Task cancelled')
  const retick = useRetickTask()
  const putBack = useMutationWithFeedback({
    action: 'cancel_task_undo',
    mutationFn: ({ id, was }: { id: string; was: CancelledFrom }) => updateTask(id, { status: was.status, ...(was.is_focused ? { is_focused: true } : {}) }).then(task => {
      syncGoogleTasksSoon({ taskId: id })
      drainICloudSoon()
      return task
    }),
    onSuccess: task => putRowsInCache(qc, qk.tasks.all, [task]),
    successMessage: 'Restored',
    invalidates: ['taskGraph'],
  })
  /** Undo that puts it back exactly: an open task's status and focus, a done one's tick at its own time when it did nothing else. */
  const undoOf = (r: StatusChange, was: CancelledFrom): (() => void) | null => {
    if (was.status !== 'done') return () => putBack.mutate({ id: r.task.id, was })
    const at = was.completed_at
    return at && r.outcomes.length === 0 ? () => { retick.mutate({ id: r.task.id, at }) } : null
  }
  return useMutationWithFeedback({
    action: 'cancel_task',
    mutationFn: ({ id, was }: { id: string; was: CancelledFrom }) => writeStatus(id, { status: 'cancelled' }, was.status === 'done'),
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: qk.tasks.all })
      const snapshot = snapshotCache(qc, qk.tasks.all)
      mapRowsInCache<Task>(qc, qk.tasks.all, new Set([id]), t => applyTaskPatch(t, { status: 'cancelled' }, new Date().toISOString()))
      return { snapshot }
    },
    onSuccess: (r, { was }) => {
      putRowsInCache(qc, qk.tasks.all, [r.task])
      sendWatchesSoon(qc, r.outcomes)
      if (removedWatchAt(r.outcomes)) { untick.offerUndo(r); return }
      const undo = undoOf(r, was)
      if (undo) toast.undo(reopenMessage(r.outcomes, 'Task cancelled'), undo)
    },
    onError: (_err, _vars, ctx) => { if (ctx) restoreCache(qc, ctx.snapshot) },
    successMessage: (r, { was }) => (undoOf(r, was) ? undefined : untick.message(r)),
    invalidates: ['taskGraph', 'media'],
  })
}

/**
 * A task put back by Undo had its Google Task deleted on Google: it comes
 * back without the old Google ids, and the outbox creates a new one (its
 * sync switch and list stay). google_hidden/google_deleted are NOT NULL
 * (migration 071) — false, never null, or the whole Undo fails.
 */
export const TASK_GOOGLE_RESET: RowOverrides = {
  tasks: {
    google_task_id: null, google_etag: null, google_position: null, google_updated_at: null,
    google_web_view_link: null, google_links: null, google_local_edit_at: null,
    // google_calendar_event_id: retired with Google Calendar (208), never brought back.
    google_calendar_event_id: null, google_hidden: false, google_deleted: false,
  },
}

/**
 * THE task delete: one call deletes the task and returns what went with it —
 * its schedule slot (its Apple Calendar event goes through the queue), its
 * training skip, and the subtasks, wish and shopping item that pointed at it
 * (migration 144). Undo puts all of it back with the same ids; its Google Task
 * and Apple Calendar copies are made again. A repeat's day (156) deleted
 * leaves its repeat — its series loses the day; Undo puts it back.
 *   del.run([task.id], { title: 'Delete this task?', done: 'Task deleted' })
 */
export function useDeleteTask() {
  return useRowsDelete({
    table: 'tasks',
    action: 'delete_task',
    invalidates: ['taskGraph', qk.training.skipsAll, qk.wishes.all],
    cache: qk.tasks.all,
    afterDelete: snapshot => {
      for (const t of rowsOf<Task>(snapshot, 'tasks')) syncGoogleTasksSoon({ taskId: t.id })
      drainICloudSoon()
    },
    overrides: () => ({ ...TASK_GOOGLE_RESET, ...BLOCK_EVENT_RESET }),
    afterRestore: async snapshot => {
      for (const t of rowsOf<Task>(snapshot, 'tasks')) if (t.google_sync_enabled) syncGoogleTasksSoon({ taskId: t.id })
      drainICloudSoon()
    },
  })
}

// One task by id — entity popups re-read through this, and ToDoItem's
// "↳ Subtask of …" chip uses it (cached by id, so a parent shared by many
// rows costs one request). The only by-id key is qk.tasks.byId ('by-id').
export function useTaskById(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.tasks.byId(id ?? ''),
    queryFn: () => fetchTaskById(id as string),
    enabled: !!id,
    staleTime: STALE.live,
  })
}

/**
 * Several tasks by id in one request (e.g. the day agenda's linked-task details). A new set of ids (a delete or a
 * move changes the day agenda's) keeps the tasks already read while it loads (`isPlaceholderData`), so the rows on
 * screen keep their tasks instead of dropping them for a round trip.
 */
export function useTasksByIds(ids: readonly string[]) {
  return useQuery({
    queryKey: qk.tasks.byIds(ids),
    queryFn: () => fetchTasksByIds(ids),
    enabled: ids.length > 0,
    staleTime: STALE.live,
    // Only while there is something to read: a disabled query would hold the old tasks for good.
    placeholderData: ids.length > 0 ? keepPreviousData : undefined,
  })
}

// Direct children for ToDoItem's inline "N subtasks" expand.
export function useSubtasks(parentTaskId: string, enabled = true) {
  return useQuery({
    queryKey: qk.tasks.subtasks(parentTaskId),
    queryFn: () => fetchSubtasks(parentTaskId),
    enabled,
    staleTime: STALE.live,
  })
}

export function useSetParentTask() {
  return useMutationWithFeedback({
    action: 'set_parent_task',
    mutationFn: async ({ id, parentTaskId }: { id: string; parentTaskId: string | null }) => {
      const task = await updateTask(id, { parent_task_id: parentTaskId })
      // A parent_task_id change is a Google-visible field (migration 071's
      // trigger enqueues 'update'/'move' for it).
      syncGoogleTasksSoon({ taskId: id })
      return task
    },
    successMessage: (_task, { parentTaskId }) => (parentTaskId ? 'Now a subtask' : 'No longer a subtask'),
    invalidates: [qk.tasks.all],
  })
}

export function useWorkTasks() {
  return useQuery({
    queryKey: qk.tasks.work(),
    queryFn: fetchWorkTasks,
  })
}
