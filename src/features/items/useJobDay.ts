// The job day's actions (migration 225; owner, 12.12.2026: "it should ask me if I was home or office and 3d option is
// on leave (when choosed ask why -optional)" … "And lastly mark it skipped"): which repeat is the job, the question a
// tick of its day asks first, the answer (the tick or skip and the Where in one transaction, 227, said with one Undo), and the
// item screen's My job switch. Which repeat is the job and the question itself: useJobDayQuestion.ts (kept small:
// every task row loads it).
import { useMutationWithFeedback } from '../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../shared/query/keys'
import { toast } from '../../app/store'
import { todayStr } from '../../shared/utils/dateUtils'
import { answerJobDay, setJobPlan, undoJobDay, type JobDayAnswer, type JobDayState, type JobDayUndone } from './workLogApi'
import { drainICloudSoon } from '../calendar/areas/appleAreas'
import { syncGoogleTasksSoon } from '../todo/hooks/useTodos'
import { jobDayMessage, jobDoneOn, jobSameMessage, jobUndoMessage, type JobAnswer } from './jobDay'

interface AnswerInput { scheduleBlockId: string; date: string; title: string; answer: JobAnswer; why?: string }

/**
 * The question's answer, one transaction (227's app_job_day_answer): Home / Office tick the day and set Where, On leave
 * skips it and keeps the reason; In and Out already logged stay. It says "Job Power: Office · Undo" / "Job Power
 * skipped: on leave · Undo", and Undo (app_job_day_undo) puts back exactly what the day was — its status, a Missed
 * marker, its done date and its details — unless the day changed since. A past day's tick counts as done on that day
 * (owner, 14.12.2026: "on that day"; `jobDoneOn`), today's as now.
 */
export function useAnswerJobDay() {
  const undo = useMutationWithFeedback<JobDayUndone, { scheduleBlockId: string; date: string; title: string; before: JobDayState | null; after: JobDayState }>({
    action: 'job_day_undo',
    logPayload: false, // the On leave reason is the owner's words
    mutationFn: async v => {
      const r = await undoJobDay(v)
      drainICloudSoon()
      return r
    },
    // From what the day is now (227 answers it): done again, skipped again, back to missed, open again.
    successMessage: (r, v) => jobUndoMessage(v.title, r),
    invalidates: ['taskGraph', qk.items.all],
  })
  return useMutationWithFeedback<JobDayAnswer, AnswerInput>({
    action: 'job_day_answer',
    logPayload: false, // the On leave reason is the owner's words
    mutationFn: async ({ scheduleBlockId, date, answer, why }) => {
      // A past day's tick counts as done on that day (owner, 14.12.2026: "on that day"); today's, now.
      const r = await answerJobDay({ scheduleBlockId, date, answer, why: answer === 'leave' ? why : undefined, doneOn: jobDoneOn(answer, date, todayStr()) })
      // The day's change in Apple Calendar was queued by the triggers; a day on Google Tasks follows now.
      drainICloudSoon()
      syncGoogleTasksSoon({ taskId: r.taskId })
      return r
    },
    silent: 'its onSuccess says it, with Undo',
    onSuccess: (r, v) => {
      // Nothing changed (the day already was so): said plainly, with no Undo to offer.
      if (!r.changed) { toast.success(jobSameMessage(v, todayStr())); return }
      toast.undo(jobDayMessage(v, todayStr()), () => {
        void undo.mutateAsync({ scheduleBlockId: v.scheduleBlockId, date: v.date, title: v.title, before: r.before, after: r.after }).catch(() => { /* the mutation said why */ })
      })
    },
    invalidates: ['taskGraph', qk.items.all],
  })
}

/** The item screen's My job switch: "Job Power is your job · Undo" (Undo marks the job there was before, or none). */
export function useSetJob() {
  const undo = useMutationWithFeedback<unknown, { planId: string; on: boolean; title: string }>({
    action: 'set_job_undo',
    mutationFn: setJobPlan,
    successMessage: 'Your job put back',
    invalidates: ['schedule'],
  })
  return useMutationWithFeedback<{ was: boolean; previous: string | null }, { planId: string; on: boolean; title: string }>({
    action: 'set_job',
    mutationFn: setJobPlan,
    silent: 'its onSuccess says it, with Undo',
    onSuccess: ({ was, previous }, v) => {
      if (was === v.on && !previous) { toast.success(v.on ? `${v.title} is your job` : `${v.title} is not your job`); return }
      toast.undo(v.on ? `${v.title} is your job` : `${v.title} is no longer your job`, () => {
        const back = v.on ? (previous ? { planId: previous, on: true } : { planId: v.planId, on: false }) : { planId: v.planId, on: true }
        void undo.mutateAsync({ ...back, title: v.title }).catch(() => { /* the mutation said why */ })
      })
    },
    invalidates: ['schedule'],
  })
}
