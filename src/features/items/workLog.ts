// The work log (migration 222; owner, 07.12.2026: "home or office, in and out times"): a work day's Where, In and Out,
// kept in the day's task's details (items/categoryDetails — Work's fields). One line for every row that shows it
// (Daily's repeat row, a task row): "Office · 08:12–16:05". Pure — scripts/verify-work-log.cjs runs it.
import { cleanDetails, type WorkPlace, type WorkWhere } from './categoryDetails'
import { formatDate } from '../../shared/utils/dateFormat'

export const WORK_PLACE_LABEL: Record<WorkPlace, string> = { home: 'Home', office: 'Office' }
/** Where as a row says it — a place, or On leave (225: the job day skipped). */
export const WORK_WHERE_LABEL: Record<WorkWhere, string> = { ...WORK_PLACE_LABEL, leave: 'On leave' }

export interface WorkLog { where?: WorkWhere; in?: string; out?: string; why?: string }

/** A task's work log from its details (input — cleaned again), or null when it has none. */
export function workLogOf(details: unknown): WorkLog | null {
  const d = cleanDetails(details)
  if (!d || (d.category && d.category !== 'work')) return null
  const log: WorkLog = {}
  if (d.where) log.where = d.where
  if (d.in) log.in = d.in
  if (d.out) log.out = d.out
  if (d.why) log.why = d.why
  return log.where || log.in || log.out ? log : null
}

/** The log in one short line: "Office · 08:12–16:05", "Home · in 08:12", "out 16:05"; a day on leave says only that
 *  and its reason — "On leave · Vacation" (225). */
export function workLogLine(log: WorkLog): string {
  if (log.where === 'leave') return [WORK_WHERE_LABEL.leave, log.why ?? ''].filter(Boolean).join(' · ')
  const times = log.in && log.out ? `${log.in}–${log.out}` : log.in ? `in ${log.in}` : log.out ? `out ${log.out}` : ''
  return [log.where ? WORK_PLACE_LABEL[log.where] : '', times].filter(Boolean).join(' · ')
}

/** The same, said in full (a tooltip, a screen reader): "Worked at the office, in 08:12, out 16:05"; "On leave:
 *  Vacation". */
export function workLogText(log: WorkLog): string {
  if (log.where === 'leave') return log.why ? `On leave: ${log.why}` : 'On leave'
  return [
    log.where ? `Worked ${log.where === 'home' ? 'from home' : 'at the office'}` : 'Work day',
    log.in ? `in ${log.in}` : '',
    log.out ? `out ${log.out}` : '',
  ].filter(Boolean).join(', ')
}

/** What a logged trip says: "Work day: in 08:12 · Office", "Work day 08.12.2026: out 16:05" (the day named when it
 *  isn't today). */
export function workTripMessage(a: { day: string; direction: 'to' | 'from'; time: string; where: string | null }, today: string): string {
  const head = a.day === today ? 'Work day' : `Work day ${formatDate(a.day)}`
  const where = a.direction === 'to' && (a.where === 'home' || a.where === 'office') ? ` · ${WORK_PLACE_LABEL[a.where]}` : ''
  return `${head}: ${a.direction === 'to' ? 'in' : 'out'} ${a.time}${where}`
}
