// The job day's question on tick (migration 225; owner, 12.12.2026: "when I comple Job Power task(i dont know how you
// identify that task as my job?) it should ask me if I was home or office and 3d option is on leave (when choosed ask
// why -optional)"; "Not all work tasks are same.. This one is the one that represent my physical working env. So just
// this one spesfic task should be like this not other work tasks. And lastly mark it skipped").
//
// The job is the one Work repeat marked My job (`schedule_blocks.is_job`, the item screen's switch). Ticking one of its
// days that has no Where yet asks Home / Office / On leave first (`JobDayModal`, every way in that ticks it); Home and
// Office tick the day and set Where through the work log's own write, On leave skips it and keeps the reason. Pure —
// scripts/verify-job-day.cjs runs it.
import { cleanDetails, cleanText, DETAIL_LIMITS, type ItemDetails } from './categoryDetails'
import { WORK_WHERE_LABEL, workLogOf } from './workLog'
import { formatDate } from '../../shared/utils/dateFormat'

/** The question's three answers, in the owner's order. */
export const JOB_ANSWERS = ['home', 'office', 'leave'] as const
export type JobAnswer = typeof JOB_ANSWERS[number]

/** Each answer's full meaning (its button's tooltip and accessible name): the job-day popup and the Diary's Check
 *  your day show the same three, in this order, named by `WORK_WHERE_LABEL`. */
export const JOB_ANSWER_TIP: Record<JobAnswer, string> = {
  home: 'Home — worked from home; the day is ticked done',
  office: 'Office — worked at the office; the day is ticked done',
  leave: 'On leave — the day is skipped; say why if you like',
}

/** The reason's limit (225's check). */
export const JOB_REASON_MAX = DETAIL_LIMITS.why

/** The one job among the repeats (a Work repeat marked My job), or null when none is. */
export function jobPlanId(repeats: readonly { id: string; category?: string | null; is_job?: boolean | null }[] | undefined): string | null {
  return repeats?.find(r => r.is_job === true && r.category === 'work')?.id ?? null
}

/** Whether ticking this repeat's day asks first: it is the job's day and its Where isn't answered yet (a trip that
 *  logged Office, an earlier answer). Every other item ticks as before. */
export function asksJobDay(a: { scheduleBlockId: string | null | undefined; jobId: string | null; details: unknown }): boolean {
  return !!a.scheduleBlockId && a.scheduleBlockId === a.jobId && !workLogOf(a.details)?.where
}

/** The reason as it is stored: the owner's words (one line; spaces tidied), or undefined for none. */
export function jobReason(typed: string): string | undefined {
  return cleanText(typed, JOB_REASON_MAX)
}

/** Why the typed reason can't be saved, or null (none is fine). */
export function jobReasonProblem(typed: string): string | null {
  if (!typed.trim()) return null
  if (typed.trim().length > JOB_REASON_MAX) return `At most ${JOB_REASON_MAX} characters`
  return jobReason(typed) ? null : 'Leave out special characters'
}

/** The day's details after an answer: Where set, In and Out kept; On leave keeps its reason (only there). */
export function jobDayDetails(before: unknown, answer: JobAnswer, typed = ''): ItemDetails {
  const base: ItemDetails = { ...cleanDetails(before, 'work') }
  delete base.why
  const why = answer === 'leave' ? jobReason(typed) : undefined
  return cleanDetails({ ...base, where: answer, ...(why ? { why } : {}) }, 'work') ?? { category: 'work', where: answer }
}

/** What an answer says (with Undo): "Job Power: Office", "Job Power skipped: on leave" — the day named when it isn't
 *  today ("Job Power 09.12.2026: Home"). */
export function jobDayMessage(a: { title: string; date: string; answer: JobAnswer }, today: string): string {
  const head = a.date === today ? a.title : `${a.title} ${formatDate(a.date)}`
  return a.answer === 'leave' ? `${head} skipped: on leave` : `${head}: ${WORK_WHERE_LABEL[a.answer]}`
}

/** Undo puts the tick or skip back to what it was: a day that was done before (the Diary's On leave on a ticked day)
 *  is ticked again; any other is undone (open, or Missed on a past day — 219). Nothing when the answer changed no
 *  state. */
export function jobUndoAction(a: { changed: boolean; previousStatus: string | null }): 'done' | 'undo' | null {
  if (!a.changed) return null
  return a.previousStatus === 'done' ? 'done' : 'undo'
}
