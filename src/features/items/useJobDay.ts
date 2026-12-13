// The job day's actions (migration 225; owner, 12.12.2026: "it should ask me if I was home or office and 3d option is
// on leave (when choosed ask why -optional)" … "And lastly mark it skipped"): which repeat is the job, the question a
// tick of its day asks first, the answer (the tick or skip and the Where in one action, said with one Undo), and the
// item screen's My job switch. Which repeat is the job and the question itself: useJobDayQuestion.ts (kept small:
// every task row loads it).
import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../shared/query/keys'
import { toast } from '../../app/store'
import { todayStr } from '../../shared/utils/dateUtils'
import { describeRepeatDay } from './itemRules'
import { sendRepeatDay } from './useItems'
import { repeatDayTaskQuery } from './useWorkLog'
import { saveRepeatDayDetails, setJobPlan } from './workLogApi'
import { cleanDetails, type ItemDetails } from './categoryDetails'
import { jobDayDetails, jobDayMessage, jobUndoAction, type JobAnswer } from './jobDay'

interface AnswerInput { scheduleBlockId: string; date: string; title: string; answer: JobAnswer; why?: string }
interface Answered { before: ItemDetails | null; undo: 'done' | 'undo' | null }
interface UndoInput { scheduleBlockId: string; date: string; title: string; before: ItemDetails | null; action: 'done' | 'undo' | null }

/**
 * The question's answer, one action: Home / Office tick the day and set Where; On leave skips it (useRepeatDay's own
 * send) and keeps the reason. In and Out already logged stay. The day's details are read first (the work log's write
 * replaces them); it says "Job Power: Office · Undo" / "Job Power skipped: on leave · Undo", and Undo puts back both
 * the details and the tick or skip.
 */
export function useAnswerJobDay() {
  const qc = useQueryClient()
  const undo = useMutationWithFeedback<{ missed: boolean }, UndoInput>({
    action: 'job_day_undo',
    logPayload: false, // the On leave reason is the owner's words
    mutationFn: async v => {
      await saveRepeatDayDetails({ scheduleBlockId: v.scheduleBlockId, date: v.date, details: v.before })
      if (!v.action) return { missed: false }
      const a = await sendRepeatDay({ scheduleBlockId: v.scheduleBlockId, date: v.date, action: v.action })
      return { missed: a.missed }
    },
    successMessage: (r, v) => `${v.title}: ${v.action ? describeRepeatDay(v.action, v.date, r.missed) : 'answer undone'}`,
    invalidates: ['taskGraph', qk.items.all],
  })
  return useMutationWithFeedback<Answered, AnswerInput>({
    action: 'job_day_answer',
    logPayload: false, // the On leave reason is the owner's words
    mutationFn: async ({ scheduleBlockId, date, answer, why }) => {
      const task = await qc.fetchQuery(repeatDayTaskQuery(scheduleBlockId, date))
      const before = cleanDetails(task?.details, 'work')
      const day = await sendRepeatDay({ scheduleBlockId, date, action: answer === 'leave' ? 'skip' : 'done' })
      await saveRepeatDayDetails({ scheduleBlockId, date, details: jobDayDetails(before, answer, why) })
      return { before, undo: jobUndoAction(day) }
    },
    silent: 'its onSuccess says it, with Undo',
    onSuccess: ({ before, undo: action }, v) => {
      toast.undo(jobDayMessage(v, todayStr()), () => {
        void undo.mutateAsync({ scheduleBlockId: v.scheduleBlockId, date: v.date, title: v.title, before, action }).catch(() => { /* the mutation said why */ })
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
