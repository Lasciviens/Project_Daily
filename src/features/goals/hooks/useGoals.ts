import { queryOptions, useQuery } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useOrderSave } from '../../../shared/hooks/useOrderSave'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { mapRowsInCache } from '../../../shared/query/cachePatch'
import { qk, STALE } from '../../../shared/query'
import { countGoal, createGoals, fetchGoals, saveGoalsOrder, updateGoal } from '../api/goalsApi'
import { homeGoals, inLastWeek } from '../goalRules'
import type { Goal, GoalInput, GoalPatch } from '../types'

// One read per year (`goals_progress`): the goals and their figures.
const goalsQuery = (year: number) => queryOptions({ queryKey: qk.goals.year(year), queryFn: () => fetchGoals(year), staleTime: STALE.default })
// The figures move with what is finished, watched, trained and synced elsewhere: a screen that shows them asks again each
// time it opens, and the last answer stands meanwhile.
const shownFresh = (year: number) => ({ ...goalsQuery(year), refetchOnMount: 'always' as const })

export function useGoals(year: number, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...shownFresh(year), enabled })
}

/** The same list for the popup, which needs no newer one to open. */
export function useYearGoals(year: number) {
  return useQuery(goalsQuery(year))
}

/** What Home's card shows: the running year's goals, or in the last week of December the next year's; null for nothing. */
export function useHomeGoals() {
  const today = useTodayStr()
  const year = Number(today.slice(0, 4))
  // Home opens many times a day: it asks again once the answer is five minutes old, or a change in the app moved a figure.
  const running = useQuery(goalsQuery(year))
  const next = useQuery({ ...goalsQuery(year + 1), enabled: inLastWeek(today) && running.data?.length === 0 })
  return {
    today,
    shown: homeGoals(today, running.data ?? [], next.data ?? []),
    isLoading: running.isLoading || next.isLoading,
    isError: running.isError || next.isError,
  }
}

export function useCreateGoal() {
  return useMutationWithFeedback({
    action: 'goal_create',
    mutationFn: (row: GoalInput) => createGoals([row]),
    successMessage: 'Goal added',
    invalidates: [qk.goals.all],
  })
}

/** A year's goals taken over from the year before; Undo takes the copies away again. */
export function useCopyGoals() {
  const remove = useDeleteGoal()
  return useMutationWithFeedback({
    action: 'goals_copy',
    mutationFn: (rows: readonly GoalInput[]) => createGoals(rows),
    silent: 'an Undo message reports it',
    onSuccess: ids => {
      const said = ids.length === 1 ? '1 goal' : `${ids.length} goals`
      toast.undo(`${said} copied`, () => { void remove.run(ids, { ask: false, title: `Remove ${said}?`, done: `${said} removed` }) })
    },
    invalidates: [qk.goals.all],
  })
}

export function useUpdateGoal() {
  return useMutationWithFeedback({
    action: 'goal_update',
    mutationFn: ({ id, patch }: { id: string; patch: GoalPatch }) => updateGoal(id, patch),
    successMessage: 'Goal saved',
    invalidates: [qk.goals.all],
  })
}

/** + and One less: shown on the tap. */
export function useCountGoal() {
  return useMutationWithFeedback({
    action: 'goal_count',
    mutationFn: ({ id, by }: { id: string; by: 1 | -1 }) => countGoal(id, by),
    silent: 'the number on the card is the answer',
    instant: { root: qk.goals.all, patch: (qc, { id, by }) => {
      mapRowsInCache<Goal>(qc, qk.goals.all, new Set([id]), g => { const tally = Math.max(0, g.tally + by); return { ...g, tally, value: tally } })
    } },
    invalidates: [qk.goals.all],
  })
}

export function useDeleteGoal() {
  return useRowsDelete({ table: 'goals', action: 'goal_delete', invalidates: [qk.goals.all], cache: qk.goals.all })
}

/** A new order (a drag, Up, Down): shown at once, saved in one call. */
export function useSaveGoalsOrder(year: number) {
  return useOrderSave<Goal[], Goal[], void>({
    action: 'goals_order',
    successMessage: 'Goal order saved',
    queryKey: qk.goals.year(year),
    show: (_rows, order) => order.map((g, i) => ({ ...g, sort_order: i + 1 })),
    send: order => saveGoalsOrder(order.map(g => g.id)),
  })
}
