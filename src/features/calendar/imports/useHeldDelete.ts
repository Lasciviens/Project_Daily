import { useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import type { RestoreAnswer } from '../../../shared/modals/deleteFlow'
import { qk } from '../../../shared/query'
import { fetchServerDeleteSaves } from '../../developer/api/logsApi'
import { applyUndo, fetchUndoPlan } from '../../developer/api/undoSaveApi'
import { UNDO_OVERRIDES } from '../../developer/hooks/useUndoSave'
import { drainICloudNow } from '../areas/appleAreas'
import { fetchImportMarks, releaseHeld } from './importApi'
import type { ImportMark } from './importCardRules'
import { refreshImported } from './useImport'

// A calendar's held iPhone removals, Deleted in the app with an Undo (docs/features/icloud-import.md §7; owner-critic
// #6). Its own file: the Undo reuses Activity's "Undo this save", which the Settings card needs and the shell's
// notification list (it imports useImport) doesn't.

/** What a calendar's held removals deleted in the app: how many, and the saves that put them back. */
export interface HeldDeleted { count: number; saves: number[] }

const markKey = (m: ImportMark) => `${m.entity}:${m.entityId}`

/** A calendar's held iPhone removals, applied: its items go from the app too (owner-critic #6: Delete, with Undo).
 *  The server deletes each in its own save (220's `deleted`, audited), so the Undo is Activity's "Undo this save" for
 *  those saves: the items that left the calendar's marks, and the server's deletes of exactly those rows. Said by
 *  confirmDelete ("N deleted · Undo"). */
export function useHeldDelete() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_import_held_delete',
    silent: 'confirmDelete says the result, with its Undo',
    mutationFn: async ({ calendarId }: { calendarId: string }): Promise<HeldDeleted> => {
      // Wide enough for a device clock that is off; the rows are named exactly, so nothing else matches.
      const since = new Date(Date.now() - 30 * 60_000).toISOString()
      const before = (await fetchImportMarks()).filter(m => m.calendarId === calendarId)
      const count = await releaseHeld({ calendarId, send: true })
      if (count === 0) return { count, saves: [] }
      const left = new Set((await fetchImportMarks()).map(markKey))
      const gone = before.filter(m => !left.has(markKey(m)))
      const rows = gone.flatMap(m => (m.taskId ? [m.entityId, m.taskId] : [m.entityId]))
      const saves = rows.length ? await fetchServerDeleteSaves(['tasks', 'time_blocks', 'schedule_blocks'], rows, since) : []
      return { count, saves }
    },
    onSuccess: () => refreshImported(qc),
    invalidates: [qk.icloud.all],
  })
}

/** Undo of a held Delete: each save taken back as Activity's "Undo this save" does (its trial run first, then the run
 *  with that plan's fingerprint). A save changed since (a conflict) or one that can't run is left for Activity. The
 *  items come back in the app, and the queue puts their events back on the iPhone (220's `restore`). */
export function useUndoHeldDelete() {
  return useMutationWithFeedback({
    action: 'icloud_import_held_undo',
    silent: 'confirmDelete says Restored, or what stayed in Activity',
    mutationFn: async (saves: readonly number[]): Promise<RestoreAnswer> => {
      let back = 0
      for (const tx of saves) {
        const plan = await fetchUndoPlan(tx, UNDO_OVERRIDES)
        if (!plan.can_apply || plan.conflicts.length > 0) continue
        await applyUndo(tx, plan.confirm, UNDO_OVERRIDES)
        back++
      }
      if (back > 0) void drainICloudNow()
      const left = saves.length - back
      if (back === 0) return { nothing: 'Not restored · changed since · Developer → Activity can undo each one' }
      return left > 0 ? `${left} stayed deleted · Developer → Activity can undo each one` : undefined
    },
    invalidates: ['saveUndone'],
  })
}
