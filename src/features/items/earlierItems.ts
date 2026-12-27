// Earlier items offered while a title is typed (migration 256; owner, 26.12.2026: "when I start to type bring similar cases so
// I can easily pick that"): what the database found, what its line says, and what a picked one fills. Pure —
// scripts/verify-after-done.cjs.
import type { TaskDomain, TaskPriority } from '../todo/types'
import { afterDoneOf, afterDoneText, type AfterDone } from '../todo/afterDone'
import { cleanLabels } from '../todo/taskLabels'
import { DOMAIN_LABEL } from '../todo/domainColors'
import { priorityWord } from '../todo/taskTones'
import { formatDate } from '../../shared/utils/dateFormat'
import { formatDurationMinutes } from '../../shared/utils/formatDuration'
import type { TimeBlockCategory } from '../daily/types'
import type { ItemInput } from './itemTypes'
import { parseQuickAdd, type QuickAddResult } from './quickAdd'

/** An earlier item, each title once: an open one, or one as it was last done. */
export interface EarlierItem {
  taskId: string
  title: string
  open: boolean
  /** The open one's day, or the day it was last done (yyyy-MM-dd); null = an open one with no date. */
  day: string | null
  domain: TaskDomain
  category: TimeBlockCategory | null
  priority: TaskPriority
  labels: string[]
  durationMinutes: number | null
  googleTasklistId: string | null
  repeatAfter: AfterDone | null
}

const DOMAINS: readonly TaskDomain[] = ['personal', 'work', 'media']
const PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high']
const CATEGORIES: readonly TimeBlockCategory[] = ['daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other']
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.some(x => x === v)

/** One row of app_similar_items, checked; null for anything else. */
export function earlierItemOf(raw: unknown): EarlierItem | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (typeof r.task_id !== 'string' || typeof r.title !== 'string' || !r.title.trim() || !oneOf(DOMAINS, r.domain)) return null
  const minutes = r.duration_minutes
  return {
    taskId: r.task_id, title: r.title.trim(), open: r.is_open === true,
    day: typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day) ? r.day : null,
    domain: r.domain, category: oneOf(CATEGORIES, r.category) ? r.category : null, priority: oneOf(PRIORITIES, r.priority) ? r.priority : 'medium',
    labels: Array.isArray(r.labels) ? cleanLabels(r.labels.filter((l): l is string => typeof l === 'string')) : [],
    durationMinutes: typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : null,
    googleTasklistId: typeof r.google_tasklist_id === 'string' ? r.google_tasklist_id : null,
    repeatAfter: afterDoneOf(r.after_done_every, r.after_done_unit),
  }
}

/** How many letters bring the list: fewer fit half of everything. */
export const EARLIER_FROM = 3
/** The words to look for, or '' while there are too few. */
export const earlierWords = (title: string): string => {
  const words = title.trim().replace(/\s+/g, ' ')
  return words.replace(/[^\p{L}\p{N}]/gu, '').length >= EARLIER_FROM ? words : ''
}

/** "last done 28.11.2026", "open, 03.01.2027", "open". */
export const earlierWhen = (e: Pick<EarlierItem, 'open' | 'day'>): string =>
  (e.open ? (e.day ? `open, ${formatDate(e.day)}` : 'open') : e.day ? `last done ${formatDate(e.day)}` : 'done before')

/** Its line in words where there is no room for a mark: "last done 28.11.2026 · 4 weeks after done". */
export const earlierLine = (e: EarlierItem): string => [earlierWhen(e), ...(e.repeatAfter ? [afterDoneText(e.repeatAfter)] : [])].join(' · ')

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** A picked one counts while the title is still its own: other words are another item. */
export const stillLike = (picked: EarlierItem | null, title: string): EarlierItem | null => (picked && same(picked.title, title) ? picked : null)

/** A quick add's line once a done one is picked: its title, with the day, time and length already typed. A title that would
 *  itself be read ("Gym 17:30") stays as it is, and nothing is read from it. */
export function pickedLine(e: EarlierItem, parse: QuickAddResult | null, today: string): { text: string; keepText: boolean } {
  return parseQuickAdd(e.title, today) ? { text: e.title, keepText: true } : { text: [e.title, ...(parse?.read ?? [])].join(' '), keepText: false }
}

/** What the text itself says of the item. */
type Said = Pick<ItemInput, 'time' | 'durationMinutes' | 'repeatAfter'> & { repeat?: unknown; google?: ItemInput['google'] }

/**
 * A quick add like a picked earlier one: its area, priority, labels, category, length, Google Tasks list and after-done rule —
 * never its day. A length or a rule in the text beats its own, and so do set days its rule.
 */
export const likeEarlier = (e: EarlierItem, item: ItemInput): ItemInput => ({ ...item, ...likeFields(e, item) })
function likeFields(e: EarlierItem, item: Said): Partial<ItemInput> {
  const rule = item.repeat ? null : item.repeatAfter ?? e.repeatAfter
  return {
    domain: e.domain, priority: e.priority,
    ...(e.labels.length ? { labels: e.labels } : {}),
    ...(e.category ? { category: e.category, ...(item.repeat ? {} : { details: { category: e.category } }) } : {}),
    durationMinutes: item.durationMinutes ?? (item.time ? e.durationMinutes : null),
    ...(rule ? { repeatAfter: rule } : {}),
    ...((item.google === 'tasks' || item.google === 'both') && e.googleTasklistId ? { googleTaskList: e.googleTasklistId } : {}),
  }
}

/** What it brings, in words, for the line under a quick add: "Work · High priority · #Kitchen · 4 weeks after done". A length
 *  or a rule the text itself says is on its Read as line already. */
export function likeParts(e: EarlierItem, read: Said): string[] {
  const item = likeFields(e, read)
  return [
    DOMAIN_LABEL[e.domain],
    ...(e.priority === 'medium' ? [] : [priorityWord(e)]),
    ...e.labels.map(l => `#${l}`),
    ...(item.durationMinutes && !read.durationMinutes ? [formatDurationMinutes(item.durationMinutes)] : []),
    ...(item.repeatAfter && !read.repeatAfter ? [afterDoneText(item.repeatAfter)] : []),
  ]
}
