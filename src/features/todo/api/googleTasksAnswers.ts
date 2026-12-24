// ─────────────────────────────────────────────────────────────────────────────
//  Google Tasks — what counts as an answer, and what to do when one never came
//  (24.12.2026). Pure, like googleTasksRules.ts, and apart from it: only what
//  talks to Google needs it, and that is loaded with the first call, not with
//  the app. The block between the <google-tasks-answers> markers is copied by
//  hand into supabase/functions/google-tasks-sync/index.ts, right after the
//  rules' block: edit it here, copy it there; scripts/verify-google-tasks.cjs
//  fails when the two differ. docs/integrations/google-tasks.md → Traps.
// ─────────────────────────────────────────────────────────────────────────────
import { dateToGoogleDue, googleDueToDate } from './googleTasksRules'

// <google-tasks-answers>
/** An id's own characters. The rows the ids come from (google_tasks_outbox, tasks, google_task_lists) can be written by the
 *  browser, and the call carries the owner's sign-in: an id with a slash or a dot in it leads to any other Google address. */
const GOOGLE_ID = /^[A-Za-z0-9_@=-]{1,200}$/
export function googleId(id: unknown): string {
  if (typeof id !== 'string' || !GOOGLE_ID.test(id)) throw new Error('A Google Tasks id stored here is not an id Google gives, so nothing was sent')
  return id
}
/** The only places an id joins an address (verify-google-tasks.cjs). */
export const listAt = (list: unknown): string => `/users/@me/lists/${googleId(list)}`
export const tasksOf = (list: unknown): string => `/lists/${googleId(list)}/tasks`
export const taskAt = (list: unknown, task: unknown): string => `${tasksOf(list)}/${googleId(task)}`

/** What a create row remembers of a task it sent to Google (`payload.create_sent`), written BEFORE it is sent. The Tasks
 *  API takes no id of ours, so a create sent twice is a second task: when the answer never came (a limit, a lost
 *  connection, a closed tab), the next try first looks for a task like this one. */
export interface CreateSent { at: string; list: string; title: string; notes: string; due: string | null; parent: string | null }

export function createToSend(
  task: { title: string; description?: string | null; due_date?: string | null }, list: string, parent: string | undefined, nowMs: number,
): CreateSent {
  return { at: new Date(nowMs).toISOString(), list, title: task.title, notes: task.description ?? '', due: dateToGoogleDue(task.due_date), parent: parent ?? null }
}

/** The row's `create_sent`, or null when there is none — or when it isn't what this app writes (the browser can write
 *  the table): the list becomes part of an address, so only an id's own characters pass. */
export function createSentOf(payload: Record<string, unknown> | null | undefined): CreateSent | null {
  const s = payload?.create_sent as Partial<CreateSent> | null | undefined
  if (!s || typeof s !== 'object' || typeof s.at !== 'string' || !Number.isFinite(Date.parse(s.at))) return null
  if (typeof s.list !== 'string' || !GOOGLE_ID.test(s.list) || typeof s.title !== 'string') return null
  const text = (v: unknown) => (typeof v === 'string' ? v : null)
  return { at: s.at, list: s.list, title: s.title, notes: text(s.notes) ?? '', due: text(s.due), parent: text(s.parent) }
}

/** Google may take a moment to show a task it just took in: one sent less than this ago and not found is waited for. */
export const GOOGLE_SHOWS_WITHIN_MS = 2 * 60_000
export const isJustSent = (sent: CreateSent, nowMs: number): boolean => nowMs - Date.parse(sent.at) < GOOGLE_SHOWS_WITHIN_MS

/** Whether a task found for an unanswered create is surely the one it made: last changed when it was sent. The same words
 *  typed in Google Tasks later, or ours changed there since, is the owner's own task: never deleted from here. */
export const isSurelyOurs = (remote: { updated?: string | null }, sent: CreateSent): boolean =>
  Math.abs(Date.parse(remote.updated ?? '') - Date.parse(sent.at)) <= GOOGLE_SHOWS_WITHIN_MS

/** Google's clock and ours may differ by this much. */
export const GOOGLE_CREATE_MARGIN_MS = 5 * 60_000
/** Where the look for an unanswered create starts (`updatedMin`). */
export const lookFrom = (sent: CreateSent): string => new Date(Date.parse(sent.at) - GOOGLE_CREATE_MARGIN_MS).toISOString()

/** Whether a task on Google is the one an unanswered create made: the same words, day and parent, there since then. */
export function isTaskSent(
  remote: { title?: unknown; notes?: unknown; due?: string | null; parent?: string | null; updated?: string | null; deleted?: boolean | null }, sent: CreateSent,
): boolean {
  const same = (a: unknown, b: string) => (typeof a === 'string' ? a : '').replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim()
  return !remote.deleted && same(remote.title, sent.title) && same(remote.notes, sent.notes)
    && googleDueToDate(remote.due) === googleDueToDate(sent.due) && (remote.parent ?? null) === sent.parent
    && Date.parse(remote.updated ?? '') >= Date.parse(sent.at) - GOOGLE_CREATE_MARGIN_MS
}

/** One page of a list answer, or null when the answer is not one: a list with nothing in it has no `items`, but it
 *  still says what it is (`kind`). An error page read as "no items" once meant "every list is gone". */
export function googlePage<T>(answer: unknown): { items: T[]; next?: string } | null {
  if (!answer || typeof answer !== 'object') return null
  const { items, kind, nextPageToken } = answer as { items?: unknown; kind?: unknown; nextPageToken?: unknown }
  if (items === undefined ? typeof kind !== 'string' : !Array.isArray(items)) return null
  return { items: (items ?? []) as T[], ...(typeof nextPageToken === 'string' && nextPageToken ? { next: nextPageToken } : {}) }
}

/** One task or one list as Google sends it: without its id it is not one. */
export const hasGoogleId = (answer: unknown): boolean =>
  !!answer && typeof answer === 'object' && typeof (answer as { id?: unknown }).id === 'string' && !!(answer as { id: string }).id
// </google-tasks-answers>
