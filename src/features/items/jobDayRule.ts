// Which repeat is the job and which tick asks (225) — the two rules every task row needs (useJobDayQuestion, through
// useTaskActions), kept apart from the answer's helpers (jobDay.ts) so the pages every task row loads carry only these.
import { workLogOf } from './workLog'

/** The one job among the repeats (a Work repeat marked My job), or null when none is. */
export function jobPlanId(repeats: readonly { id: string; category?: string | null; is_job?: boolean | null }[] | undefined): string | null {
  return repeats?.find(r => r.is_job === true && r.category === 'work')?.id ?? null
}

/** Whether ticking this repeat's day asks first: it is the job's day and its Where isn't answered yet (a trip that
 *  logged Office, an earlier answer). Every other item ticks as before. */
export function asksJobDay(a: { scheduleBlockId: string | null | undefined; jobId: string | null; details: unknown }): boolean {
  return !!a.scheduleBlockId && a.scheduleBlockId === a.jobId && !workLogOf(a.details)?.where
}
