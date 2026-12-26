import { useQuery } from '@tanstack/react-query'
import { qk, STALE } from '../../../shared/query'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { fetchNextOf, fetchTaskById } from '../api/tasksApi'

/** The two ends of a task that repeats after done (256): when it was last done (the task it came after), and the day the open
 *  one a done task came back as is on. Read when its screen asks; null = neither, or not known. */
export function useAfterDonePair(taskId: string | null | undefined): { lastDone: string | null; backOn: string | null } {
  const { data } = useQuery({
    queryKey: qk.tasks.afterDone(taskId ?? ''),
    queryFn: async () => {
      const task = await fetchTaskById(taskId as string)
      const [before, next] = await Promise.all([
        task?.after_done_of ? fetchTaskById(task.after_done_of) : null,
        task?.status === 'done' ? fetchNextOf(task.id) : null,
      ])
      return { lastDone: before?.status === 'done' ? localDayOf(before.completed_at) : null, backOn: next?.due_date ?? null }
    },
    enabled: !!taskId,
    staleTime: STALE.live,
  })
  return data ?? { lastDone: null, backOn: null }
}
