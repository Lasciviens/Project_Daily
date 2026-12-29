import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { qk, STALE } from '../../../shared/query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { mapRowsInCache } from '../../../shared/query/cachePatch'
import type { WorkWeeklyGoal } from '../types'
import { storeNote, type TypedNote } from '../workNote'
import {
  fetchWorkNote,
  writeWorkNote,
  fetchPinnedLinks,
  createPinnedLink,
  fetchWeeklyGoals,
  createWeeklyGoal,
  toggleWeeklyGoal,
} from '../api/workApi'

export function useWorkNote() {
  return useQuery({ queryKey: qk.work.note(), queryFn: fetchWorkNote, staleTime: STALE.default })
}

// Autosave: silent on success (the widget shows "Saved"), but a failure is
// always toasted + logged — it used to vanish without a trace. The stored row
// is the result; when another device wrote since, both texts are kept and said.
export function useSaveWorkNote() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'save_work_note',
    silent: 'autosave while typing — the widget shows "Saved"; both texts kept is its own toast',
    errorFallback: "Couldn't save your notes",
    // The owner's words stay out of the error log, as the Diary's.
    logPayload: false,
    mutationFn: (typed: TypedNote) => storeNote(typed, writeWorkNote, fetchWorkNote),
    onSuccess: ({ row, both }) => {
      qc.setQueryData(qk.work.note(), row)
      if (both) toast.info('Notes changed on another device too — both are kept')
    },
    invalidates: [qk.work.note()],
  })
}

export function usePinnedLinks() {
  return useQuery({ queryKey: qk.work.links(), queryFn: fetchPinnedLinks, staleTime: STALE.long })
}

export function useCreatePinnedLink() {
  return useMutationWithFeedback({
    action: 'create_pinned_link',
    successMessage: 'Link added',
    mutationFn: ({ title, url }: { title: string; url: string }) => createPinnedLink(title, url),
    invalidates: [qk.work.links()],
  })
}

export function useDeletePinnedLink() {
  return useRowsDelete({ table: 'work_pinned_links', action: 'delete_pinned_link', invalidates: [qk.work.links()], cache: qk.work.links() })
}

export function useWeeklyGoals(weekStart: string) {
  return useQuery({
    queryKey: qk.work.goals(weekStart),
    queryFn: () => fetchWeeklyGoals(weekStart),
    staleTime: STALE.default,
  })
}

export function useCreateWeeklyGoal() {
  return useMutationWithFeedback({
    action: 'create_weekly_goal',
    successMessage: 'Goal added',
    mutationFn: ({ weekStart, title }: { weekStart: string; title: string }) => createWeeklyGoal(weekStart, title),
    invalidates: [qk.work.goalsAll],
  })
}

export function useToggleWeeklyGoal() {
  return useMutationWithFeedback({
    action: 'toggle_weekly_goal',
    successMessage: (_r, { done }) => (done ? 'Goal done' : 'Goal reopened'),
    mutationFn: ({ id, done }: { id: string; done: boolean }) => toggleWeeklyGoal(id, done),
    instant: { root: qk.work.goalsAll, patch: (qc, { id, done }) => mapRowsInCache<WorkWeeklyGoal>(qc, qk.work.goalsAll, new Set([id]), g => ({ ...g, done })) },
    invalidates: [qk.work.goalsAll],
  })
}

export function useDeleteWeeklyGoal() {
  return useRowsDelete({ table: 'work_weekly_goals', action: 'delete_weekly_goal', invalidates: [qk.work.goalsAll], cache: qk.work.goalsAll })
}
