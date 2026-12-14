// The work log's actions (migration 222): a trip to or from work logs the day (the toast says what it wrote, with
// Undo), and one day of a repeat saves its add-on fields without splitting the day off its series.
import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../shared/query/keys'
import { toast } from '../../app/store'
import { todayStr } from '../../shared/utils/dateUtils'
import { formatDate } from '../../shared/utils/dateFormat'
import { workLogLine, workTripMessage, type WorkLog } from './workLog'
import { fetchRepeatDayTask, logWorkTrip, saveRepeatDayDetails, undoWorkTrip, type WorkTripAnswer } from './workLogApi'
import { cleanDetails, type ItemDetails } from './categoryDetails'

/** A trip to or from the saved Work place, logged on its day's work item. */
export function useWorkTrip() {
  const undo = useMutationWithFeedback<boolean, WorkTripAnswer>({
    action: 'work_trip_undo',
    mutationFn: undoWorkTrip,
    successMessage: changed => (changed ? 'Trip log undone' : 'Changed since — left as it is'),
    invalidates: ['taskGraph'],
  })
  return useMutationWithFeedback<WorkTripAnswer, { day: string; direction: 'to' | 'from'; at: string }>({
    action: 'work_trip',
    mutationFn: logWorkTrip,
    silent: 'its onSuccess says it, with Undo',
    onSuccess: a => {
      toast.undo(workTripMessage(a, todayStr()), () => { void undo.mutateAsync(a).catch(() => { /* the mutation said why */ }) })
    },
    invalidates: ['taskGraph'],
  })
}

/** One day of a repeat: its add-on fields only (the item screen's This day when nothing else changed). The screen's
 *  own line says "Saved". */
export function useRepeatDayDetails() {
  return useMutationWithFeedback<{ taskId: string | null }, { scheduleBlockId: string; date: string; details: ItemDetails | null }>({
    action: 'repeat_day_details',
    logPayload: false, // a day's details may hold the On leave reason (the owner's words)
    mutationFn: saveRepeatDayDetails,
    silent: 'the item screen\'s save line',
    invalidates: ['taskGraph', qk.items.all],
  })
}

/** The task a repeat's day already is (or null), read fresh when its sheet opens: its add-on fields (a work day's log)
 *  are the day's, not the repeat's. */
export const repeatDayTaskQuery = (scheduleBlockId: string, date: string) => queryOptions({
  queryKey: qk.tasks.repeatDay(scheduleBlockId, date),
  queryFn: () => fetchRepeatDayTask(scheduleBlockId, date),
  staleTime: 0,
})

/** One day of a repeat's work log from a one-tap answer (Diary → Check your day: Office, Home, the planned in and
 *  out): the day's details are read first (the RPC replaces them), only the given fields change, and it says so with
 *  Undo — "Work day 10.12.2026: Office · Undo", which puts the read details back. */
export function useSetWorkDayLog() {
  const qc = useQueryClient()
  const undo = useMutationWithFeedback<{ taskId: string | null }, { scheduleBlockId: string; date: string; details: ItemDetails | null }>({
    action: 'work_day_log_undo',
    logPayload: false, // a day's details may hold the On leave reason (the owner's words)
    mutationFn: saveRepeatDayDetails,
    successMessage: (_r, v) => `Work day ${formatDate(v.date)}: log put back`,
    invalidates: ['taskGraph', qk.items.all],
  })
  return useMutationWithFeedback<{ before: ItemDetails | null }, { scheduleBlockId: string; date: string; log: WorkLog }>({
    action: 'work_day_log',
    logPayload: false, // a day's details may hold the On leave reason (the owner's words)
    mutationFn: async ({ scheduleBlockId, date, log }) => {
      const task = await qc.fetchQuery(repeatDayTaskQuery(scheduleBlockId, date))
      const before = cleanDetails(task?.details, 'work')
      await saveRepeatDayDetails({ scheduleBlockId, date, details: cleanDetails({ ...before, ...log }, 'work') })
      return { before }
    },
    silent: 'its onSuccess says it, with Undo',
    onSuccess: ({ before }, v) => {
      toast.undo(`Work day ${formatDate(v.date)}: ${workLogLine(v.log)}`, () => {
        void undo.mutateAsync({ scheduleBlockId: v.scheduleBlockId, date: v.date, details: before }).catch(() => { /* the mutation said why */ })
      })
    },
    invalidates: ['taskGraph', qk.items.all],
  })
}
