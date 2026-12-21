// The job day's question on tick (migration 225; owner, 12.12.2026: "when I comple Job Power task(i dont know how you
// identify that task as my job?) it should ask me if I was home or office and 3d option is on leave (when choosed ask
// why -optional)"; "Not all work tasks are same.. This one is the one that represent my physical working env. So just
// this one spesfic task should be like this not other work tasks. And lastly mark it skipped").
//
// The job is the one Work repeat marked My job (`schedule_blocks.is_job`, the item screen's switch). Ticking one of its
// days that has no Where yet asks Home / Office / On leave first (`JobDayModal`, every way in that ticks it); Home and
// Office tick the day and set Where through the work log's own write, On leave skips it and keeps the reason. Pure —
// scripts/verify-job-day.cjs runs it.
import { cleanText, DETAIL_LIMITS } from './categoryDetails'
import { WORK_WHERE_LABEL } from './workLog'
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

export { asksJobDay, jobPlanId } from './jobDayRule'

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


/** What an answer says (with Undo): "Job Power: Office", "Job Power skipped: on leave" — the day named when it isn't
 *  today ("Job Power 09.12.2026: Home"). */
export function jobDayMessage(a: { title: string; date: string; answer: JobAnswer }, today: string): string {
  const head = a.date === today ? a.title : `${a.title} ${formatDate(a.date)}`
  return a.answer === 'leave' ? `${head} skipped: on leave` : `${head}: ${WORK_WHERE_LABEL[a.answer]}`
}


/** What the Undo says, from what the day is now (227's app_job_day_undo): "Job Power: done again", "…: skipped again",
 *  "…: back to missed", "…: open again"; a day that changed since is left alone and says so. */
export function jobUndoMessage(title: string, r: { changed: boolean; status: string | null; missed: boolean }): string {
  if (!r.changed) return 'Changed since — left as it is'
  const now = r.status === 'done' ? 'done again' : r.status === 'cancelled' ? (r.missed ? 'back to missed' : 'skipped again') : 'open again'
  return `${title}: ${now}`
}

/** An answer that changed nothing (the day already was so) says it plainly, with no Undo. */
export function jobSameMessage(a: { title: string; date: string; answer: JobAnswer }, today: string): string {
  return `${jobDayMessage(a, today)} — already so`
}

/** The day a Home / Office answer dates its tick to (owner, 14.12.2026, asked whether a past work day answered Home or
 *  Office counts as done on that day or today: "on that day"): the day itself when it is before today, else none —
 *  today's counts as done now. On leave is a skip, never dated. */
export function jobDoneOn(answer: JobAnswer, date: string, today: string): string | null {
  return answer !== 'leave' && date < today ? date : null
}
