// The work log's actions (migration 222): a trip to or from work logs the day (the toast says what it wrote, with
// Undo), and one day of a repeat saves its add-on fields without splitting the day off its series.
import { queryOptions } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../shared/query/keys'
import { toast } from '../../app/store'
import { todayStr } from '../../shared/utils/dateUtils'
import { workTripMessage } from './workLog'
import { fetchRepeatDayTask, logWorkTrip, saveRepeatDayDetails, undoWorkTrip, type WorkTripAnswer } from './workLogApi'
import type { ItemDetails } from './categoryDetails'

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
