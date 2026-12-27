import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { confirmDelete } from '../../shared/modals'
import { changeTap, stateOfTap, takeTapBack, useKeptWrite } from '../../shared/outbox'
import { qk } from '../../shared/query'
import { removeRowsFromCache } from '../../shared/query/cachePatch'
import { WONT_COME_BACK } from '../todo/afterDone'
import { keptQuickAdd, type QuickAddTap } from './keptQuickAdd'
import { ON_ITS_WAY_TEXT, SENT_TEXT, unsentItem } from './unsentItems'

/** Edit and Delete of an item that waits on this device (unsentItems): the tap itself changes, nothing is asked of the server. */
export function useUnsentItem() {
  const qc = useQueryClient()
  // Undo of a delete adds it anew; the delete flow says "Restored".
  const again = useKeptWrite(keptQuickAdd, { root: qk.tasks.all, logPayload: false })
  const takeOff = (id: string) => removeRowsFromCache(qc, qk.tasks.all, new Set([id]))

  /** Whether it can still be changed here; says why when it can't. */
  async function can(id: string): Promise<boolean> {
    const state = unsentItem(id) ? await stateOfTap(id) : 'gone'
    if (state !== 'free') toast.info(state === 'gone' ? SENT_TEXT : ON_ITS_WAY_TEXT)
    return state === 'free'
  }

  /** True once the waiting item holds `input` instead. */
  async function change(id: string, input: QuickAddTap): Promise<boolean> {
    const was = unsentItem(id)
    if (!was || !await can(id) || !await changeTap(id, input)) return false
    takeOff(id)
    keptQuickAdd.show(qc, input, { id, at: was.at })
    toast.success(`${input.title} saved · sent later`)
    return true
  }

  /** Resolves true once it is off this device. */
  async function remove(id: string): Promise<boolean> {
    const was = unsentItem(id)
    if (!was || !await can(id)) return false
    return await confirmDelete<QuickAddTap>({
      title: `Delete “${was.input.title}”?`,
      message: was.input.repeatAfter ? WONT_COME_BACK : undefined,
      remove: async () => {
        // The connection may have come back while the question stood there.
        if (!await can(id) || !await takeTapBack(id)) throw new Error(ON_ITS_WAY_TEXT)
        takeOff(id)
        return was.input
      },
      restore: async input => { await again.mutateAsync(input); return undefined },
      done: 'Item deleted',
    }) === 'deleted'
  }
  return { can, change, remove }
}
