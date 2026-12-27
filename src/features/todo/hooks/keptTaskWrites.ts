import { qk } from '../../../shared/query'
import { mapRowsInCache } from '../../../shared/query/cachePatch'
import { fieldsOf, isUuid, type KeptWrite } from '../../../shared/outbox'
import { CHANGED_SINCE, sentLate } from '../../../shared/outbox/rules'
import { todayStr } from '../../../shared/utils/dateUtils'
import { fetchTaskById, fetchTaskSlotDays } from '../api/tasksApi'
import { afterDoneOf, type AfterDone } from '../afterDone'
import { applyTaskPatch, lateTickDay, plainOwnDay } from '../taskWrites'
import type { Task } from '../types'
import { sendWatchesSoon, type StatusChange } from './taskEffects'
import { writeStatus } from './taskSends'

/** A tick, with the task's own day when it came late (taskWrites.lateTickDay; null for an untick). */
export interface Tick extends StatusChange { lateDay: string | null }

/** `after`: its rule when it repeats after done (256): what is said of it without a connection, and that an untick asks about
 *  the next one. It changes nothing that is written. */
export interface Toggle { id: string; isDone: boolean; title: string; after?: AfterDone }

/** The tick and the untick of a task (useToggleTask). Sent later, it is done at the moment of the tap. */
export const keptToggle: KeptWrite<Toggle, Tick> = {
  name: 'toggle_task',
  read: raw => {
    const v = fieldsOf(raw, ['id', 'isDone', 'title', 'after'])
    const rule = v && fieldsOf(v.after, ['every', 'unit']), after = rule && afterDoneOf(rule.every, rule.unit)
    return v && isUuid(v.id) && typeof v.isDone === 'boolean' && typeof v.title === 'string' && (after || v.after === undefined)
      ? { id: v.id, isDone: v.isDone, title: v.title.slice(0, 300), ...(after ? { after } : {}) } : null
  },
  label: v => v.title,
  show: (qc, { id, isDone }, tap) => mapRowsInCache<Task>(qc, qk.tasks.all, new Set([id]), t => applyTaskPatch(t, { status: isDone ? 'done' : 'open' }, tap.at)),
  send: async ({ id, isDone, after }, tap) => {
    // Its first try may have been stored, and the task changed on another device since: that later change stays.
    if (tap.tried) {
      const now = await fetchTaskById(id)
      if (now && (now.status === 'done') !== isDone && Date.parse(now.updated_at) > Date.parse(tap.at)) throw new Error(CHANGED_SINCE)
    }
    // The slot's day is read beside the write (a tick never moves it); a failed read falls back to the due day.
    const [r, slot] = await Promise.all([
      writeStatus(id, { status: isDone ? 'done' : 'open', ...(isDone && sentLate(tap) ? { completed_at: tap.at } : {}) }, true, !!after),
      isDone ? fetchTaskSlotDays(id).catch(() => null) : Promise.resolve(null),
    ])
    return { ...r, lateDay: isDone ? lateTickDay(r.task, plainOwnDay(r.task, slot), todayStr()) : null }
  },
  after: (qc, r) => sendWatchesSoon(qc, r.outcomes),
  // The schedule reads carry each block's task status (Training's "next session", the agenda's Done); a movie or
  // episode plan's watch (216) moves Media's lists.
  invalidates: ['taskGraph', 'media'],
}
