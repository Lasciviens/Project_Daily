import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { confirmImportChange, fetchImportMarks } from './importApi'
import { marksIndex, type ConfirmAnswer, type ImportMark } from './importCardRules'

// Which items are iPhone events (app_icloud_import_marks, 220) — for P6: the item screen (calendar name and colour,
// read-only, invitees, a Send waiting) and the lists (Shared and the calendar as marks; `hidden` items left out in
// the view, never in a query — NEVER_HIDES). No address is ever in a mark.

const EMPTY: ImportMark[] = []

export function useImportMarks(opts: { enabled?: boolean } = {}) {
  const q = useQuery({ queryKey: qk.icloud.importMarks(), queryFn: fetchImportMarks, staleTime: STALE.default, enabled: opts.enabled ?? true })
  const marks = q.data ?? EMPTY
  const index = useMemo(() => marksIndex(marks), [marks])
  return {
    ...q,
    marks,
    /** The mark of a slot or a plan. */
    markOf: (entity: 'slot' | 'plan', id: string | null | undefined) => (id ? index.byEntity.get(`${entity}:${id.toLowerCase()}`) ?? null : null),
    /** The mark of a task (a one-off's own task). */
    markOfTask: (taskId: string | null | undefined) => (taskId ? index.byTask.get(taskId.toLowerCase()) ?? null : null),
  }
}

// `dropped` covers an edit (the iPhone's version comes back) and an Undo not put back (the item stays in the app only);
// an Undo of an invited event waiting to be put back is found by the confirm (220), so it never reads `not_needed`.
const CONFIRM_TEXT: Record<ConfirmAnswer, string> = {
  confirmed: 'Sending · iCloud tells the invitees',
  dropped: 'Not sent · nothing changes on the iPhone',
  not_needed: 'No invitees on this event · nothing to confirm',
  nothing: 'Nothing waits to be sent',
}

/** D11: the owner's Send (or Don't send) for the change waiting on an event with invitees (P6's item screen). */
export function useConfirmImportChange() {
  return useMutationWithFeedback({
    action: 'icloud_import_confirm',
    mutationFn: confirmImportChange,
    successMessage: (r: ConfirmAnswer) => CONFIRM_TEXT[r],
    invalidates: [qk.icloud.importMarks(), qk.icloud.status()],
  })
}
