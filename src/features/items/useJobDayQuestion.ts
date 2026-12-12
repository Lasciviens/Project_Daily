// The job day's question on tick (migration 225; owner, 12.12.2026: "it should ask me if I was home or office and 3d
// option is on leave"): which repeat is the job, and the question a tick of its day asks first. Small on purpose —
// every task row loads it through useTaskActions; the answer's actions are useJobDay.ts, loaded with the popup.
import { useCallback } from 'react'
import { useEntityModal } from '../../shared/modals'
import { useScheduleBlocks } from '../daily/hooks/useSchedule'
import { asksJobDay, jobPlanId } from './jobDay'

/** The repeat marked My job, or null (none marked, or the repeats not read yet). */
export function useJobPlanId(): string | null {
  return jobPlanId(useScheduleBlocks().data)
}

/** The day a tick is about. `details`: the day's task's, as the row has them (null when the day is no task yet). */
export interface JobDayTick { scheduleBlockId: string | null | undefined; date: string; title: string; details: unknown; taskId?: string | null }

/**
 * Every way in that ticks a repeat's day calls this first (Daily's repeat row — Today, the Day plan, the month's
 * picked day, Home's day card — and every task row through useTaskActions): true when it is the job's day with no
 * Where yet, and the question is open (its answer does the tick); false: tick as before.
 */
export function useJobDayQuestion() {
  const job = useJobPlanId()
  const modal = useEntityModal()
  return useCallback((t: JobDayTick): boolean => {
    if (!t.scheduleBlockId || !asksJobDay({ scheduleBlockId: t.scheduleBlockId, jobId: job, details: t.details })) return false
    modal.open({ kind: 'job-day', scheduleBlockId: t.scheduleBlockId, date: t.date, title: t.title, taskId: t.taskId ?? null })
    return true
  }, [job, modal])
}

