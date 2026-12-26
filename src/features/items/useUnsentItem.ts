import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { confirmDelete } from '../../shared/modals'
import { changeTap, takeTapBack, useKeptWrite } from '../../shared/outbox'
import { qk } from '../../shared/query'
import { removeRowsFromCache } from '../../shared/query/cachePatch'
import { keptQuickAdd, type QuickAddTap } from './keptQuickAdd'
import { ON_ITS_WAY_TEXT, unsentItem } from './unsentItems'

/** Edit and Delete of an item that waits on this device (unsentItems): the tap itself changes, nothing is asked of the server. */
export function useUnsentItem() {
  const qc = useQueryClient()
  // Undo of a delete adds it anew; the delete flow says "Restored".
  const again = useKeptWrite(keptQuickAdd, { root: qk.tasks.all, logPayload: false })
  const takeOff = (id: string) => removeRowsFromCache(qc, qk.tasks.all, new Set([id]))

  /** True once the waiting item holds `input` instead. */
  async function change(id: string, input: QuickAddTap): Promise<boolean> {
    const was = unsentItem(id)
    if (!was || !await changeTap(id, input)) { toast.info(ON_ITS_WAY_TEXT); return false }
    takeOff(id)
    keptQuickAdd.show(qc, input, { id, at: was.at })
    toast.success(`${input.title} saved · sent later`)
    return true
  }

  function remove(id: string): Promise<unknown> {
    const was = unsentItem(id)
    if (!was) return Promise.resolve()
    return confirmDelete<QuickAddTap>({
      title: `Delete “${was.input.title}”?`,
      remove: async () => {
        if (!await takeTapBack(id)) { toast.info(ON_ITS_WAY_TEXT); throw new Error(ON_ITS_WAY_TEXT) }
        takeOff(id)
        return was.input
      },
      restore: async input => { await again.mutateAsync(input); return undefined },
      done: 'Item deleted',
    })
  }
  return { change, remove }
}
