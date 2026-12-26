import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query'
import { snapshotCache } from '../../shared/query/cachePatch'
import { fieldsOf, isDay, isUuid, type KeptWrite, type Tap } from '../../shared/outbox'
import { sentLate } from '../../shared/outbox/rules'
import { formatDate } from '../../shared/utils/dateFormat'
import { localDayOf, todayStr } from '../../shared/utils/dateUtils'
import { drainICloudSoon } from '../calendar/areas/appleAreas'
import { fetchTaskById, updateTask } from '../todo/api/tasksApi'
import { syncGoogleTasksSoon } from '../todo/hooks/taskSends'
import { applyTaskPatch, lateTickDay } from '../todo/taskWrites'
import type { Task } from '../todo/types'
import { repeatDay, type RepeatDayAnswer } from './itemApi'
import type { RepeatDayInput } from './itemTypes'

/** One day of a repeat, sent: the RPC, then Apple Calendar and Google Tasks follow. The one send of useRepeatDay —
 *  the job day's answer (useJobDay) uses it for the tick or skip it makes with the Where. */
export async function sendRepeatDay(v: Pick<RepeatDayInput, 'scheduleBlockId' | 'date' | 'action'>, today = todayStr()): Promise<RepeatDayAnswer> {
  const answer = await repeatDay(v.scheduleBlockId, v.date, v.action, today)
  // The day's change in Apple Calendar (its EXDATE, its own event) was queued by the triggers: sent shortly.
  drainICloudSoon()
  // A day on Google Tasks (the iPhone widget) follows now, not at the next sync.
  if (answer.changed && answer.taskId) syncGoogleTasksSoon({ taskId: answer.taskId })
  return answer
}

/** A repeat day's answer, with its day when a tick came late (taskWrites.lateTickDay) and its task to re-date. */
export interface RepeatDayTick extends RepeatDayAnswer { late: { day: string; task: Task } | null }

const STATUS = { done: 'done', skip: 'cancelled', undo: 'open' } as const

/** The day as a task of the lists that hold its day; a day that is no task yet (156) gets a row until it is sent. */
function showDay(qc: QueryClient, v: RepeatDayInput, tap: Tap): void {
  const isIt = (t: Task) => t.schedule_block_id === v.scheduleBlockId && t.occurrence_date === v.date
  const act = (t: Task) => applyTaskPatch(t, { status: STATUS[v.action] }, tap.at)
  for (const [key, data] of snapshotCache(qc, qk.tasks.all)) {
    if (!Array.isArray(data)) continue
    const rows = data as Task[]
    if (rows.some(isIt)) qc.setQueryData(key, rows.map(t => (isIt(t) ? act(t) : t)))
    else if (key[1] === 'day' && key[2] === v.date && v.action !== 'undo') {
      qc.setQueryData(key, [...rows, act({
        id: tap.id, title: v.title ?? '', status: 'open', schedule_block_id: v.scheduleBlockId, occurrence_date: v.date, due_date: v.date,
        domain: 'personal', section: 'today', priority: 'medium', source_type: 'manual', created_at: tap.at, updated_at: tap.at,
        is_focused: false, sort_order: 0,
      } as Task)])
    }
  }
}

/** Done, skip and undo of a repeat's day (useRepeatDay). The database takes the same day twice without a change. */
export const keptRepeatDay: KeptWrite<RepeatDayInput, RepeatDayTick> = {
  name: 'repeat_day',
  read: raw => {
    const v = fieldsOf(raw, ['scheduleBlockId', 'date', 'action', 'title'])
    if (!v || !isUuid(v.scheduleBlockId) || !isDay(v.date) || !(v.action === 'done' || v.action === 'skip' || v.action === 'undo')) return null
    return { scheduleBlockId: v.scheduleBlockId, date: v.date, action: v.action, ...(typeof v.title === 'string' ? { title: v.title.slice(0, 300) } : {}) }
  },
  label: v => v.title || `The day ${formatDate(v.date)}`,
  show: showDay,
  send: async (v, tap) => {
    const late = sentLate(tap)
    const a = await sendRepeatDay(v, late ? localDayOf(tap.at) ?? todayStr() : todayStr())
    // Sent later, it is done at the moment of the tap — also when an earlier try of this tap made it done and only its answer,
    // or this second step, got lost.
    if (late && v.action === 'done' && (a.changed || tap.tried) && a.taskId) await updateTask(a.taskId, { completed_at: tap.at })
    const today = todayStr()
    // Only a late tick reads its task back (its close time and when it was made: Done on's limits).
    const task = v.action === 'done' && a.changed && a.taskId && v.date < today ? await fetchTaskById(a.taskId).catch(() => null) : null
    const day = task ? lateTickDay(task, v.date, today) : null
    return { ...a, late: task && day ? { day, task } : null }
  },
  invalidates: ['taskGraph', qk.items.all],
}
