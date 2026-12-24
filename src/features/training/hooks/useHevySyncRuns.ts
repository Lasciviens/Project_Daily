import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { confirmDelete } from '../../../shared/modals/deleteFlow'
import { triggerIncrementalHevySync, triggerInitialHevySync } from '../api/hevyApi'
import { hevySyncNotes, type HevySyncParts } from '../hevyAccountModel'
import { keptByEmptyList, keptNotesQuestion, keptRoutinesQuestion } from '../hevyKept'

// The Training page's Sync and Import all. In their own file: the Hevy card on Settings needs only useHevySync.ts.

// A sync can add workouts, re-read body measurements (the bodyweight series)
// and prune routines the current program points at; a workout logged from a
// routine also deletes its planned-session task (and block) server-side. So
// both syncs refresh every training view plus the task graph. The toast also
// says what this Sync couldn't read (the library, the account — 154).
export function useIncrementalHevySync() {
  const sync = useMutationWithFeedback({
    action:         'hevy_incremental_sync',
    // No toast when a question follows: the question says it.
    successMessage: (r: Awaited<ReturnType<typeof triggerIncrementalHevySync>>) => keptByEmptyList(r) ? undefined : `Synced: +${r.updated} updated, ${r.deleted} deleted${hevySyncNotes(r)}`,
    mutationFn:     () => triggerIncrementalHevySync(),
    invalidates:    ['training', 'taskGraph'],
  })
  const ask = useAskAboutKept()
  return { run: () => sync.mutateAsync().then(ask.run, () => undefined), busy: sync.isPending || ask.busy }
}

/**
 * Hevy listed none at all of something several here are of (24.12.2026): the
 * sync kept them, because an outage looks the same. This asks whether they
 * should go here too — routines like every delete here (with Undo), pinned
 * notes through one more sync that is told so.
 */
function useAskAboutKept() {
  const routines = useRowsDelete({
    table:       'hevy_routines',
    action:      'delete_hevy_routines_not_in_hevy',
    invalidates: ['training', 'taskGraph'],
  })
  const notes = useMutationWithFeedback({
    action:      'delete_hevy_pinned_notes_not_in_hevy',
    silent:      'the delete flow reports the result',
    mutationFn:  async () => {
      const r = await triggerIncrementalHevySync({ acceptNoNotes: true })
      if (r.pinned_notes == null) throw new Error('Hevy’s pinned notes could not be read, so none was removed')
      return r.pinned_notes
    },
    invalidates: ['training'],
  })
  async function run(r: HevySyncParts) {
    const kept = r.routines_kept ?? []
    if (kept.length) await routines.run(kept.map(k => k.id), { ...keptRoutinesQuestion(kept), confirmLabel: 'Remove them' })
    const n = r.pinned_notes_kept ?? 0
    if (n) {
      await confirmDelete({
        ...keptNotesQuestion(n), confirmLabel: 'Remove them',
        remove: () => notes.mutateAsync(),
        done: left => (left ? 'Hevy lists pinned notes again, so they stay' : `${n} pinned notes deleted`),
      })
    }
  }
  return { run, busy: routines.busy || notes.isPending }
}

export function useInitialHevySync() {
  const sync = useMutationWithFeedback({
    action:         'hevy_initial_sync',
    loadingMessage: 'Syncing all Hevy data…',
    successMessage: (r: Awaited<ReturnType<typeof triggerInitialHevySync>>) => keptByEmptyList(r) ? undefined : `Synced ${r.workouts} workouts${hevySyncNotes(r)}`,
    mutationFn:     triggerInitialHevySync,
    invalidates:    ['training', 'taskGraph'],
  })
  const ask = useAskAboutKept()
  return { run: () => sync.mutateAsync().then(ask.run, () => undefined), busy: sync.isPending || ask.busy }
}
