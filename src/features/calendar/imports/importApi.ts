// iPhone calendars in the app, P5 (docs/features/icloud-import.md §5): the browser's side of the `icloud-calendar`
// function's import actions and 220's two browser RPCs. The only file of the import that talks to Supabase. Picking
// is by calendar id, never by an address (the browser never sees one); every answer is checked where it enters
// (importCardRules).
import { supabase } from '../../../integrations/supabase/client'
import type { TimeBlockCategory } from '../../daily/types'
import { call } from '../icloud/icloudApi'
import {
  parseCalendarAnswer, parseConfirmAnswer, parseHeldAnswer, parseImportList, parseImportMarks, parseSeriesAnswer,
  type ConfirmAnswer, type HeldAnswer, type ImportCalendar, type ImportList, type ImportMark, type SeriesAnswer, type SeriesAnswerResult,
} from './importCardRules'

const notKnown = () => new Error('The answer from iCloud was not one the app knows')

/** The account's iPhone calendars (the function reads the home and updates their rows), the repeats seen and the
 *  held deletes. */
export async function fetchImportList(): Promise<ImportList> {
  const list = parseImportList(await call<unknown>('importList'))
  if (!list) throw notKnown()
  return list
}

/** Bring a calendar in (the server asks for a recent sign-in) or turn it off (D8: only hides). */
export async function pickImportCalendar(v: { calendarId: string; picked: boolean; category?: TimeBlockCategory }): Promise<ImportCalendar> {
  const c = parseCalendarAnswer(await call<unknown>('importPick', v.category ? { calendarId: v.calendarId, picked: v.picked, category: v.category } : { calendarId: v.calendarId, picked: v.picked }))
  if (!c) throw notKnown()
  return c
}

/** The category of the items a calendar brings in from now on (D6: items already in the app keep theirs). */
export async function setImportCategory(v: { calendarId: string; category: TimeBlockCategory }): Promise<ImportCalendar> {
  const c = parseCalendarAnswer(await call<unknown>('importCategory', { calendarId: v.calendarId, category: v.category }))
  if (!c) throw notKnown()
  return c
}

/** Accept, Decline or Ask again for a repeating iPhone event (§3). */
export async function answerSeries(v: { id: string; answer: SeriesAnswer }): Promise<SeriesAnswerResult> {
  return parseSeriesAnswer(await call<unknown>('seriesAnswer', { id: v.id, answer: v.answer }))
}

/** Held deletes: the app's own (`calendarId` null) or a calendar's removals; Send needs a recent sign-in. */
export async function releaseHeld(v: { calendarId: string | null; send: boolean }): Promise<HeldAnswer> {
  return parseHeldAnswer(await call<unknown>('heldRelease', { calendarId: v.calendarId, send: v.send }))
}

/** Which items are iPhone events (no address in it). */
export async function fetchImportMarks(): Promise<ImportMark[]> {
  const { data, error } = await supabase.rpc('app_icloud_import_marks')
  if (error) throw error
  return parseImportMarks(data)
}

/** D11: the owner's Send (or Don't send) for the change waiting on an event with invitees — the queue row the marks
 *  named, as the owner was shown it (`seen` = its waiting_requested_at): a row changed since answers `changed`. */
export async function confirmImportChange(v: { entity: 'slot' | 'plan'; id: string; send: boolean; seen: string }): Promise<ConfirmAnswer> {
  const { data, error } = await supabase.rpc('app_icloud_import_confirm', { p_entity: v.entity, p_id: v.id, p_send: v.send, p_seen: v.seen })
  if (error) throw error
  return parseConfirmAnswer(data)
}
