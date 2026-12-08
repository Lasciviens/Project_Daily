import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { CATEGORY_LABELS } from '../../../shared/components/plan-modal/planModal.config'
import { drainICloudNow } from '../areas/appleAreas'
import { fetchImportList, pickImportCalendar, releaseHeld, setImportCategory } from './importApi'
import { heldMessage, pickMessage, type HeldAnswer, type ImportCalendar, type ImportList } from './importCardRules'

// iPhone calendars in the app, P5: the Settings card's reads and actions (docs/features/icloud-import.md §5, §7).

/** The account's iPhone calendars, the repeats seen and the held deletes. Each read lists the iCloud home again,
 *  so it is read while the card shows, not in the background. */
export function useImportList(opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.icloud.importList(), queryFn: fetchImportList, staleTime: STALE.short, enabled: opts.enabled ?? true })
}

/** A calendar's answer replaces its row in the list (the write's own answer is the result). */
function patchCalendar(qc: QueryClient, c: ImportCalendar) {
  qc.setQueryData<ImportList>(qk.icloud.importList(), list => list && { ...list, calendars: list.calendars.map(x => (x.id === c.id ? c : x)) })
}

/** What the items' lists show changed: the marks, the list and every list of tasks and slots. */
export function refreshImported(qc: QueryClient) {
  for (const queryKey of [qk.icloud.all, qk.tasks.all, qk.schedule.all, qk.notifications.all]) void qc.invalidateQueries({ queryKey })
}

/** Bring a calendar in (a recent sign-in first; then the queue's run starts its first import) or turn it off (D8:
 *  its items are only hidden, nothing is deleted here or on the iPhone). */
export function usePickImportCalendar() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_import_pick',
    mutationFn: pickImportCalendar,
    successMessage: (c: ImportCalendar) => pickMessage(c),
    onSuccess: c => {
      patchCalendar(qc, c)
      // The first import runs in the function's queue run: start one now, and read the lists again when it answers.
      if (c.picked) void drainICloudNow({ look: true }).then(() => refreshImported(qc))
    },
    invalidates: [qk.icloud.importMarks(), qk.tasks.all, qk.schedule.all],
  })
}

/** The category of the events a calendar brings in from now on (D6: items already in the app keep theirs). */
export function useImportCategory() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_import_category',
    mutationFn: setImportCategory,
    successMessage: (c: ImportCalendar) => `${c.name}: new events come in as ${CATEGORY_LABELS[c.category]}`,
    onSuccess: c => patchCalendar(qc, c),
    invalidates: [qk.icloud.importList()],
  })
}

/** Held deletes, both ways: the app's own (`calendarId` null) and a calendar's iPhone removals. Send needs a recent
 *  sign-in; Keep brings the events (or keeps the items) back. */
export function useHeldRelease() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_import_held',
    mutationFn: releaseHeld,
    successMessage: (r: HeldAnswer, v) => heldMessage(r.count, v.send, v.calendarId === null),
    onSuccess: () => refreshImported(qc),
    invalidates: [qk.icloud.all],
  })
}
