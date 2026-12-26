// One item (migration 155) — the database calls. Every write is ONE RPC
// (one transaction → one entry in Developer → Activity); what follows a save
// (Apple Calendar, Google Tasks) lives in calendar/api/itemCalendar.ts.
// The website can meet a database without 155 (a failed migration, a
// revert): a missing RPC answers the named NOT_MIGRATED error. Remove the
// fallbacks once 155 has been live for a while.
import { supabase } from '../../integrations/supabase/client'
import type { ConvertPreview, ConvertResult, ItemInput, SavedItem } from './itemTypes'

export const ITEMS_NOT_MIGRATED = 'Saving items needs migration 155 — migration 155 not applied yet.'
/** A save with a link (app_save_item's p_link) on a database without 210. Remove once 210 has been live a while. */
export const TASK_LINKS_NOT_MIGRATED = 'Planning this needs migration 210 — migration 210 not applied yet.'
/** A save with details (app_save_item's p_details) on a database without 215: nothing was written. Remove once 215 has
 *  been live a while (with saveItem's retry). */
export const ITEM_DETAILS_NOT_MIGRATED = 'Saving its details needs migration 215 — migration 215 not applied yet.'
/** A rule on a database without 256: the item is saved, the rule isn't. */
export const AFTER_DONE_NOT_MIGRATED = 'Saved, but it won’t come back after done — that needs migration 256, not applied yet'
/** p_link's "take the movie, show or game off" (215). */
export const LINK_NONE = { kind: 'none' } as const

interface PgError { code?: string; message?: string; details?: string; hint?: string }

const isMissingRpc = (e: PgError | null | undefined) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''))

/** The database's own refusals (155's IT0xx codes) read as what they say. */
function rpcError(e: PgError): Error {
  if (isMissingRpc(e)) return new Error(ITEMS_NOT_MIGRATED)
  if (/^IT\d{3}$/.test(e.code ?? '')) return new Error(e.message ?? 'The item could not be saved')
  return Object.assign(new Error(e.message ?? 'The item could not be saved'), { code: e.code, details: e.details })
}

/** app_save_item's answer (migration 155). */
export interface SaveItemAnswer {
  taskId: string | null
  blockId: string | null
  scheduleBlockId: string | null
  created: boolean
  /** The save edited one day of a repeat (that day is an item of its own now). */
  occurrence: boolean
  occurrenceDate: string | null
  /** A slot the item no longer needs that still has its Google event: the event goes first, then the slot. */
  blockToDrop: string | null
  /** A one-off turned into a repeat (its task went) / a repeat turned into a one-off (its rule went). */
  replacedTaskId: string | null
  replacedScheduleBlockId: string | null
  /** That replaced row's Google event (series), removed right after the save. */
  replacedEventId: string | null
  /** Google Tasks sync before and after the save (Tasks → Calendar keeps it on until Calendar is confirmed). */
  googleSyncWas: boolean
  googleSync: boolean
  /** A repeat saved (156): today's day task, when the repeat has today — on
   *  Google Tasks it is the new copy a series' removal waits for. */
  dayTaskId: string | null
  /** The labels the task now has; null when the database didn't say (one before migration 180 keeps none). */
  labels: string[] | null
  /** The database took the calendar fields (193); false = one without 193, which drops them without a word —
   *  the save says so (itemCalendarFields.CALENDAR_FIELDS_NOT_MIGRATED). Remove once 193 has been live a while. */
  calendarFields: boolean
  /** The database knows "after done" (256); false = one without 256, which drops the rule — the save says so
   *  (AFTER_DONE_NOT_MIGRATED). Remove once 256 has been live a while. */
  afterDone: boolean
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

export function saveAnswerOf(raw: unknown): SaveItemAnswer {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    taskId: str(r.taskId), blockId: str(r.blockId), scheduleBlockId: str(r.scheduleBlockId),
    created: r.created === true, occurrence: r.occurrence === true, occurrenceDate: str(r.occurrenceDate),
    blockToDrop: str(r.blockToDrop), replacedTaskId: str(r.replacedTaskId), replacedScheduleBlockId: str(r.replacedScheduleBlockId),
    replacedEventId: str(r.replacedEventId), googleSyncWas: r.googleSyncWas === true, googleSync: r.googleSync === true,
    dayTaskId: str(r.dayTaskId),
    labels: Array.isArray(r.labels) ? r.labels.filter((l): l is string => typeof l === 'string') : null,
    calendarFields: r.calendarFields === true, afterDone: r.afterDone === true,
  }
}

/** The saved item as the save's callers know it. */
export const savedItemOf = (a: SaveItemAnswer): SavedItem => ({
  taskId: a.taskId, blockId: a.blockId, scheduleBlockId: a.scheduleBlockId,
  created: a.created, occurrenceDate: a.occurrence ? a.occurrenceDate : null,
})

export interface SaveItemContext { section: string | null; today: string; googleConnected: boolean }

/** What app_save_item receives — also what a save that wraps it passes on (163's app_football_plan). */
export function itemPayload(input: ItemInput, ctx: SaveItemContext): Record<string, unknown> {
  // The link and the details travel as their own arguments (p_link, p_details), never inside the item.
  const item: Record<string, unknown> = { ...input }
  delete item.link
  delete item.details
  return { ...item, section: ctx.section, today: ctx.today, googleConnected: ctx.googleConnected }
}

/** THE item save (app_save_item). `section`: itemRules.sectionForItem; `today`: the device's day. A link goes with
 *  it as p_link (210): the task and its link in one transaction, the thing checked as the caller's own. */
export async function saveItem(input: ItemInput, ctx: SaveItemContext): Promise<SaveItemAnswer> {
  const p_item = itemPayload(input, ctx)
  // A link taken off (215) goes only with the details, through the save that knows "none".
  if (input.link === null && input.details === undefined) throw new Error('A link is taken off together with the details')
  // The details (215) go with the item and its link: app_save_item(p_item, p_link, p_details), one transaction.
  if (input.details !== undefined) {
    const p_link = input.link === null ? LINK_NONE : input.link ?? null
    const { data, error } = await supabase.rpc('app_save_item', { p_item, p_link, p_details: input.details })
    if (!error) return saveAnswerOf(data)
    if (!isMissingRpc(error)) throw rpcError(error)
    // A database without 215 refused before writing anything. Details that are only the category (stored on the slot
    // as before) are saved without them; real add-on fields are said, never dropped without a word.
    if (input.link === null || (input.details && Object.keys(input.details).some(k => k !== 'category'))) throw new Error(ITEM_DETAILS_NOT_MIGRATED)
    return saveItem({ ...input, details: undefined }, ctx)
  }
  const { data, error } = await supabase.rpc('app_save_item', input.link ? { p_item, p_link: input.link } : { p_item })
  if (error) throw input.link && isMissingRpc(error) ? new Error(TASK_LINKS_NOT_MIGRATED) : rpcError(error)
  return saveAnswerOf(data)
}

/** A new item saved once per `key` (251, app_save_item_once): the same key again answers as the first time and writes
 *  nothing. Null = a database without 251 — nothing was written. `userId`: whose tap it is — refused under another session. */
export async function saveItemOnce(key: string, input: ItemInput, ctx: SaveItemContext, userId?: string): Promise<SaveItemAnswer | null> {
  // Its details (a picked earlier item's category) go inside the item here: 256's app_save_item_once hands them on, one before it leaves them out.
  const p_item = { ...itemPayload(input, ctx), ...(input.details ? { details: input.details } : {}) }
  const { data, error } = await supabase.rpc('app_save_item_once', { p_key: key, p_item, p_user: userId ?? null })
  if (isMissingRpc(error)) return null
  if (error) throw rpcError(error)
  // A kept answer comes from a table the browser can write: a new item drops and replaces nothing, whatever it says.
  return { ...saveAnswerOf(data), blockToDrop: null, replacedTaskId: null, replacedScheduleBlockId: null, replacedEventId: null }
}

/** What the owner wrote in earlier items' details (215) with each one's place: Games' On, the names, the cinemas
 *  (suggestions — never a seeded list). Newest first, at most 200; values are input — categoryDetails cleans them again.
 *  A database without 215 has none. */
export async function fetchEarlierDetails(): Promise<{ details: unknown; place: unknown }[]> {
  const { data, error } = await supabase.from('tasks').select('details, updated_at, time_blocks(place)')
    .not('details', 'is', null).order('updated_at', { ascending: false }).limit(200)
  if (error) {
    if (isMissingColumn(error) || error.code === 'PGRST200') return []
    throw rpcError(error)
  }
  return (data ?? []).map(r => {
    const row = r as { details?: unknown; time_blocks?: { place?: unknown }[] | null }
    return { details: row.details ?? null, place: (row.time_blocks ?? []).map(b => b.place).find(p => p) ?? null }
  })
}

/** The presence slot an item no longer needs, once its event is gone (true = it went). */
export async function dropItemBlock(blockId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('app_item_drop_block', { p_block: blockId })
  if (error) throw rpcError(error)
  return data === true
}

/** app_repeat_day's answer. */
export interface RepeatDayAnswer {
  scheduleBlockId: string
  date: string
  action: string
  changed: boolean
  created: boolean
  taskId: string | null
  blockId: string | null
  previousStatus: string | null
  blockEventId: string | null
  seriesEventId: string | null
  /** An undo of a day that has passed: the day is Missed again (219), not open. */
  missed: boolean
}

/** One day of a repeating item: done / skip / undo, or remove / restore ("only this day"). */
export async function repeatDay(scheduleBlockId: string, date: string, action: 'done' | 'skip' | 'undo' | 'remove' | 'restore', today: string): Promise<RepeatDayAnswer> {
  const { data, error } = await supabase.rpc('app_repeat_day', { p_plan: scheduleBlockId, p_date: date, p_action: action, p_today: today })
  if (error) throw rpcError(error)
  const r = (data ?? {}) as Record<string, unknown>
  return {
    scheduleBlockId, date, action, changed: r.changed === true, created: r.created === true,
    taskId: str(r.taskId), blockId: str(r.blockId), previousStatus: str(r.previousStatus),
    blockEventId: str(r.blockEventId), seriesEventId: str(r.seriesEventId), missed: r.missed === true,
  }
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

const isMissingColumn = (e: PgError | null | undefined) =>
  !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist|could not find the .* column/i.test(e.message ?? ''))

/** The task one day of a repeat already is — its split-off slot's (142), or
 *  the one made on its day (156) — or null (the day is only the repeat's). */
export async function fetchRepeatDayTaskId(scheduleBlockId: string, date: string): Promise<string | null> {
  const slot = await supabase.from('time_blocks').select('task_id')
    .eq('schedule_block_id', scheduleBlockId).eq('occurrence_date', date).maybeSingle()
  if (slot.error) {
    if (isMissingColumn(slot.error)) return null
    throw rpcError(slot.error)
  }
  if (slot.data?.task_id) return slot.data.task_id as string
  const day = await supabase.from('tasks').select('id')
    .eq('schedule_block_id', scheduleBlockId).eq('occurrence_date', date).maybeSingle()
  if (day.error) {
    if (isMissingColumn(day.error)) return null
    throw rpcError(day.error)
  }
  return (day.data?.id as string | undefined) ?? null
}

/** What the day's repeats run did (app_repeat_days_today, 156). */
export interface RepeatDaysRun {
  /** Days that passed unticked, closed as missed. */
  missed: number
  /** Today's days made tasks. */
  created: number
  /** Training sessions whose week ended, skipped on their first day (167). */
  skipped: number
  failed: number
  /** The day it ran for (the device's, within a day of Europe/Oslo's). */
  today: string | null
}

/**
 * The app's own call when it opens (the hourly job's fallback, 156): this
 * account's repeats on `today` — yesterday's unticked days closed as missed,
 * today's days made tasks. A database without 156 answers null (nothing to do).
 */
export async function runRepeatDaysToday(today: string): Promise<RepeatDaysRun | null> {
  const { data, error } = await supabase.rpc('app_repeat_days_today', { p_today: today })
  if (error) {
    if (isMissingRpc(error)) return null
    throw rpcError(error)
  }
  const r = (data ?? {}) as Record<string, unknown>
  return { missed: count(r.missed), created: count(r.created), skipped: count(r.skipped), failed: count(r.failed), today: str(r.today) }
}

/** Google Tasks on or off for a repeat's days from `today` on that are still
 *  to do (156) — the browser's step once a series is confirmed (the new copy
 *  first, then the old one goes). */
export async function setRepeatDaysGoogleTasks(scheduleBlockId: string, today: string, on: boolean): Promise<number> {
  const { data, error } = await supabase.rpc('app_repeat_days_google_tasks', { p_plan: scheduleBlockId, p_today: today, p_on: on })
  if (error) throw rpcError(error)
  return count(data)
}

export async function fetchConvertPreview(today: string): Promise<ConvertPreview> {
  const { data, error } = await supabase.rpc('app_convert_preview', { p_today: today })
  if (error) throw rpcError(error)
  const r = (data ?? {}) as Record<string, unknown>
  const examples = Array.isArray(r.examples) ? r.examples : []
  return {
    futureStandaloneBlocks: count(r.futureStandaloneBlocks),
    pastStandaloneBlocks: count(r.pastStandaloneBlocks),
    plans: count(r.plans),
    tasksWithSlots: count(r.tasksWithSlots),
    autoClearedEpisodes: count(r.autoClearedEpisodes),
    examples: examples.map(e => ({ title: String((e as Record<string, unknown>)?.title ?? ''), date: String((e as Record<string, unknown>)?.date ?? '') })),
  }
}

export async function convertOldItems(today: string): Promise<ConvertResult> {
  const { data, error } = await supabase.rpc('app_convert_apply', { p_today: today })
  if (error) throw rpcError(error)
  const r = (data ?? {}) as Record<string, unknown>
  return { converted: count(r.converted), conversionId: str(r.conversionId) }
}

export async function undoConversion(conversionId: string): Promise<{ undone: number; kept: number; already: boolean }> {
  const { data, error } = await supabase.rpc('app_convert_undo', { p_conversion: conversionId })
  if (error) throw rpcError(error)
  const r = (data ?? {}) as Record<string, unknown>
  return { undone: count(r.undone), kept: count(r.kept), already: r.already === true }
}
