// The job day's question on tick (migration 225; owner, 12.12.2026: "it should ask me if I was home or office and 3d
// option is on leave"): which repeat is the job, and the question a tick of its day asks first. Small on purpose —
// every task row loads it through useTaskActions; the answer's actions are useJobDay.ts, loaded with the popup.
import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useEntityModal } from '../../shared/modals'
import { scheduleBlocksQuery, useScheduleBlocks } from '../daily/hooks/useSchedule'
import { asksJobDay, jobPlanId } from './jobDayRule'

/** The repeat marked My job, or null (none marked, or the repeats not read yet). */
export function useJobPlanId(): string | null {
  return jobPlanId(useScheduleBlocks().data)
}

/** The day a tick is about. `details`: the day's task's, as the row has them (null when the day is no task yet). */
export interface JobDayTick { scheduleBlockId: string | null | undefined; date: string; title: string; details: unknown; taskId?: string | null }

/**
 * Every way in that ticks a repeat's day calls this first (Daily's repeat row — Today, the Day plan, the month's
 * picked day, Home's day card — and every task row through useTaskActions). It returns true when it took the tick
 * over: the job's day with no Where opens the question (its answer does the tick). Before the repeats have answered
 * it takes every repeat day's tick over, waits for them, then asks or calls `tick` — a job tick never slips through
 * unasked. False: tick as before.
 */
export function useJobDayQuestion() {
  const blocks = useScheduleBlocks()
  const qc = useQueryClient()
  const modal = useEntityModal()
  const loaded = blocks.data !== undefined
  const job = jobPlanId(blocks.data)
  return useCallback((t: JobDayTick, tick: () => void): boolean => {
    if (!t.scheduleBlockId) return false
    const planId = t.scheduleBlockId
    const open = () => modal.open({ kind: 'job-day', scheduleBlockId: planId, date: t.date, title: t.title, taskId: t.taskId ?? null })
    if (loaded) {
      if (!asksJobDay({ scheduleBlockId: planId, jobId: job, details: t.details })) return false
      open()
      return true
    }
    void qc.fetchQuery(scheduleBlocksQuery()).then(
      data => (asksJobDay({ scheduleBlockId: planId, jobId: jobPlanId(data), details: t.details }) ? open() : tick()),
      // The repeats can't be read: tick as before (a job day then waits for Check your day).
      () => tick(),
    )
    return true
  }, [loaded, job, modal, qc])
}
