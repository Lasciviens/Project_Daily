import type { QueryKey } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { qk } from '../../shared/query'
import { snapshotCache } from '../../shared/query/cachePatch'
import { fieldsOf, isDay, isUuid, type KeptWrite, type Tap, notYet } from '../../shared/outbox'
import { todayStr } from '../../shared/utils/dateUtils'
import { phoneTimeZone } from '../../shared/utils/timeZone'
import { nextOccurrences } from '../daily/recurrence'
import { onDay, sectionForDay } from '../todo/taskRules'
import { afterDoneOf, type AfterDone } from '../todo/afterDone'
import { cleanLabels } from '../todo/taskLabels'
import type { TimeBlockCategory } from '../daily/types'
import type { Task, TaskDomain, TaskPriority } from '../todo/types'
import { saveItemOnce, type SaveItemAnswer } from './itemApi'
import { itemInputProblem, repeatRuleOf } from './itemRules'
import type { GoogleTarget, ItemInput, RepeatInput } from './itemTypes'
import { noteUnsent } from './unsentItems'
import { itemSaved } from './useItems'

// The quick add of an item ("Gym 17:30", "Call the plumber") as a tap that is never lost (shared/outbox): it makes a new
// item once, however often it is sent (251: the tap's id is its key).
//
// Whoever can write this device's store could have the app send a tap with the owner's session. So `read` takes the
// fields quick add fills and nothing else: a forged one can add a new item — a title, a day, a time, a repeat, and what an
// earlier item picked while typing brings (its priority, labels, category, list and "after done" rule, 256) — on the
// owner's own calendar or lists. It can't name an item that exists, nor carry a note, a link, a place or an address.

/** A quick add as it waits: what was typed, as read, and what the save takes from the moment of the tap. */
export interface QuickAddTap {
  title: string
  domain: TaskDomain
  date: string
  time: string | null
  durationMinutes: number | null
  repeat: RepeatInput | null
  google: GoogleTarget
  /** It comes back after done (256), and what a picked earlier item brought; each left out when there is none. */
  repeatAfter?: AfterDone
  priority?: TaskPriority
  labels?: string[]
  category?: TimeBlockCategory
  googleTaskList?: string
  /** The day, the phone's zone and its Google sign-in when it was typed. */
  today: string
  zone: string | null
  googleConnected: boolean
  /** It waited on this device: set by `read`, never taken from there. */
  waited?: true
}

const FIELDS = ['title', 'domain', 'date', 'time', 'durationMinutes', 'repeat', 'google', 'today', 'zone', 'googleConnected',
  'repeatAfter', 'priority', 'labels', 'category', 'googleTaskList'] as const
/** A longer title is saved without being kept (tapOfItem). */
const MAX_TITLE = 2000
const DOMAINS: readonly TaskDomain[] = ['personal', 'work', 'media']
const TARGETS: readonly GoogleTarget[] = ['tasks', 'calendar', 'both', 'none']
const PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high']
const CATEGORIES: readonly TimeBlockCategory[] = ['daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other']
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.some(x => x === v)
const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** A repeat as quick add reads one (never picked dates); undefined when it is anything else. */
function readRepeat(raw: unknown): RepeatInput | null | undefined {
  if (raw === null) return null
  const r = fieldsOf(raw, ['kind', 'daysOfWeek', 'interval', 'unit', 'startsOn'])
  if (!r || !isDay(r.startsOn) || !Array.isArray(r.daysOfWeek) || r.daysOfWeek.length > 7 || !r.daysOfWeek.every(d => whole(d, 0, 6))) return undefined
  const base = { daysOfWeek: [...r.daysOfWeek] as number[], startsOn: r.startsOn }
  if (r.kind === 'weekly' || r.kind === 'monthly') return { kind: r.kind, ...base }
  if (r.kind !== 'interval' || !whole(r.interval, 1, 99) || !oneOf(['day', 'week', 'month'] as const, r.unit)) return undefined
  return { kind: 'interval', ...base, interval: r.interval, unit: r.unit }
}

type Extras = Pick<QuickAddTap, 'repeatAfter' | 'priority' | 'labels' | 'category' | 'googleTaskList'>
/** The fields a quick add may leave out; null when one of them is anything else than its own kind. */
function readExtras(v: Record<string, unknown>, repeats: boolean): Extras | null {
  const out: Extras = {}
  if (v.repeatAfter !== undefined) {
    const r = fieldsOf(v.repeatAfter, ['every', 'unit'])
    const rule = r && !repeats ? afterDoneOf(r.every, r.unit) : null
    if (!rule) return null
    out.repeatAfter = rule
  }
  if (v.priority !== undefined) {
    if (!oneOf(PRIORITIES, v.priority)) return null
    if (v.priority !== 'medium') out.priority = v.priority
  }
  if (v.labels !== undefined) {
    if (!Array.isArray(v.labels) || v.labels.length > 10 || !v.labels.every((l): l is string => typeof l === 'string' && l.length <= 60)) return null
    out.labels = cleanLabels(v.labels)
  }
  if (v.category !== undefined) {
    if (!oneOf(CATEGORIES, v.category)) return null
    out.category = v.category
  }
  if (v.googleTaskList !== undefined) {
    if (!isUuid(v.googleTaskList)) return null
    out.googleTaskList = v.googleTaskList
  }
  return out
}

function readTap(raw: unknown): QuickAddTap | null {
  const v = fieldsOf(raw, FIELDS)
  if (!v || typeof v.title !== 'string' || !v.title.trim() || v.title.length > MAX_TITLE) return null
  if (!oneOf(DOMAINS, v.domain) || !oneOf(TARGETS, v.google) || !isDay(v.date) || !isDay(v.today) || typeof v.googleConnected !== 'boolean') return null
  if (!(v.zone === null || (typeof v.zone === 'string' && /^[A-Za-z0-9/_+-]{1,64}$/.test(v.zone)))) return null
  if (!(v.time === null || (typeof v.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)))) return null
  if (!(v.durationMinutes === null || whole(v.durationMinutes, 1, 1440))) return null
  const repeat = readRepeat(v.repeat)
  if (repeat === undefined) return null
  const extras = readExtras(v, !!repeat)
  if (!extras) return null
  return {
    ...extras,
    title: v.title, domain: v.domain, date: v.date, time: v.time, durationMinutes: v.durationMinutes, repeat, google: v.google,
    today: v.today, zone: v.zone, googleConnected: v.googleConnected,
  }
}

/** What quick add read (sheetRules.itemFromQuickAdd) as a tap, now; null when it can't be kept as it is. */
export const tapOfItem = (item: ItemInput, googleConnected: boolean): QuickAddTap | null => readTap({
  title: item.title, domain: item.domain, date: item.date, time: item.time, durationMinutes: item.durationMinutes, repeat: item.repeat ?? null, google: item.google,
  // A quick add is in the phone's zone; one edited while it waits says its own.
  today: todayStr(), zone: item.timeZone ?? phoneTimeZone(), googleConnected,
  // Only what is there: a tap written before 256 has none of these.
  ...(item.repeatAfter ? { repeatAfter: item.repeatAfter } : {}), ...(item.priority !== 'medium' ? { priority: item.priority } : {}),
  ...(item.labels?.length ? { labels: item.labels } : {}), ...(item.category ? { category: item.category } : {}),
  ...(item.googleTaskList ? { googleTaskList: item.googleTaskList } : {}),
})

/** The item the save takes. One that waited names the zone it was typed in: the database takes the sending phone's. */
export const itemOfTap = (v: QuickAddTap): ItemInput => ({
  title: v.title, domain: v.domain, priority: v.priority ?? 'medium', date: v.date, time: v.time, durationMinutes: v.durationMinutes, repeat: v.repeat, google: v.google,
  ...(v.waited ? { timeZone: v.zone } : {}),
  ...(v.repeatAfter ? { repeatAfter: v.repeatAfter } : {}), ...(v.labels ? { labels: v.labels } : {}), ...(v.googleTaskList ? { googleTaskList: v.googleTaskList } : {}),
  // An item with no slot keeps its category in its details (215); a repeat's rule has no task to keep them on.
  ...(v.category ? { category: v.category, ...(v.repeat ? {} : { details: { category: v.category } }) } : {}),
})

/** Its row in the lists until it is stored: a task on its day (a repeat's: its first), a time as a moment. */
function rowOf(v: QuickAddTap, tap: Tap): Task | null {
  const day = v.repeat ? nextOccurrences(repeatRuleOf(v.repeat), v.date, 1)[0] : v.date
  return day ? {
    id: tap.id, title: v.title, description: null, status: 'open', domain: v.domain, section: sectionForDay(v.date, v.today), priority: v.priority ?? 'medium',
    labels: v.labels ?? [], after_done_every: v.repeatAfter?.every ?? null, after_done_unit: v.repeatAfter?.unit ?? null,
    due_date: day, due_time: v.time && `${v.time}:00`, start_date: null, source_type: 'manual', source_id: null, parent_task_id: null, completed_at: null,
    is_focused: false, sort_order: 0, google_sync_enabled: false, created_at: tap.at, updated_at: tap.at,
  } as Task : null
}

/** Whether a cached task list (qk.tasks) would hold it. */
function holds(key: QueryKey, t: Task): boolean {
  const [, list, a, b] = key as readonly string[]
  switch (list) {
    case 'all': return true
    case 'work': return t.domain === 'work'
    case 'section': return t.section === a
    case 'day': return onDay(t, a, b)
    case 'week':
    case 'month': return !!t.due_date && t.due_date >= a && t.due_date <= b
    default: return false
  }
}

let toldOnce = false
/** A database without 251 (a failed migration, a revert) would make a second item of a tap sent twice: it goes on waiting. */
function cantSendYet(v: QuickAddTap): Error {
  if (!toldOnce) toast.warning(`“${v.title}” can’t be sent yet — it needs the latest database update (migration 251). It stays on this device`)
  toldOnce = true
  return notYet('Sending a kept item needs migration 251 — migration 251 not applied yet.')
}

/** Null: a database without 251, asked with the item just typed — nothing was written, and useQuickAdd saves it as before. */
export const keptQuickAdd: KeptWrite<QuickAddTap, SaveItemAnswer | null> = {
  name: 'quick_add_item',
  alone: true,
  read: raw => {
    const v = readTap(raw)
    return v && { ...v, waited: true }
  },
  label: v => v.title,
  show: (qc, v, tap) => {
    noteUnsent(tap.id, v, tap.at)
    const row = rowOf(v, tap)
    if (!row) return
    for (const [key, data] of snapshotCache(qc, qk.tasks.all)) {
      if (Array.isArray(data) && holds(key, row) && !(data as Task[]).some(t => t.id === row.id)) qc.setQueryData(key, [...data, row])
    }
  },
  send: async (v, tap) => {
    const item = itemOfTap(v)
    const problem = itemInputProblem(item)
    if (problem) throw new Error(problem)
    const answer = await saveItemOnce(tap.id, item, { section: sectionForDay(v.date, v.today), today: v.today, googleConnected: v.googleConnected }, tap.userId)
    if (!answer && v.waited) throw cantSendYet(v)
    return answer
  },
  after: (qc, answer, v) => { if (answer) itemSaved(qc, itemOfTap(v), answer) },
  invalidates: ['taskGraph', qk.items.all],
}
