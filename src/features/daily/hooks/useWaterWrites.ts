import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { sendWaiting, takeTapBack, useKeptWrite } from '../../../shared/outbox'
import { qk } from '../../../shared/query'
import { dueNow } from '../../../shared/query/instantWrites'
import { removeWaterMl, undoLastWaterMl } from '../api/waterApi'
import { keptWater, patchWaterDay } from './keptWater'
import { amountsOf, type WaterAmount } from './useWater'

// Each write puts in and takes out only its own amount, so taps in a row all count and one that fails never stays. The day
// is read again once none of them is on its way: a read from before a write would take its tap off the screen.
const ROOT = qk.water.all

/** Adds, and undos of an add, on their way: an Undo waits for them. */
const adding = new Set<Promise<unknown>>(), undoing = new Set<Promise<unknown>>()
function follow(set: Set<Promise<unknown>>, write: Promise<unknown>): void {
  set.add(write)
  void write.catch(() => undefined).finally(() => set.delete(write))
}

/** Adds an amount to the day. Never lost (shared/outbox): without a connection it waits on this device, with its own time. */
export function useAddWater(date: string) {
  const add = useKeptWrite(keptWater, {
    root: ROOT,
    success: (_id, { ml }) => `Added ${ml} ml`,
    waiting: ({ ml }) => `Added ${ml} ml`,
  })
  return { mutate: (ml: number, o?: Parameters<typeof add.mutate>[1]) => follow(adding, add.mutateAsync({ date, ml }, o)) }
}

/** Takes the last amount back: one that never left this device here, a stored one in the database — which picks the last
 *  one itself: another device's newer one is what its toast then says. */
export function useUndoWater(date: string) {
  const qc = useQueryClient()
  const same = {
    action: 'undo_water',
    meta: { instant: ROOT[0] },
    successMessage: (ml: number | null) => (ml ? `Took back ${ml} ml` : 'Nothing to take back'),
    invalidates: () => dueNow(qc, ROOT, [ROOT]),
  }
  const out = (id: string) => patchWaterDay(qc, date, day => (day.some(a => a.id === id) ? day.filter(a => a.id !== id) : day))

  const stored = useMutationWithFeedback<number | null, { id?: string }, WaterAmount | undefined>({
    ...same,
    // One after another: two at once would both take back the same amount.
    scope: { id: 'undo_water' },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ROOT })
      let last: WaterAmount | undefined
      patchWaterDay(qc, date, day => { last = day.at(-1); return day.slice(0, -1) })
      return last
    },
    mutationFn: async ({ id }) => {
      await Promise.allSettled([...adding, ...undoing])
      return id ? removeWaterMl(id) : undoLastWaterMl(date)
    },
    onError: (_e, _v, last) => { if (last) patchWaterDay(qc, date, day => [...day, last]) },
  })

  const unstored = useMutationWithFeedback<number | null, { id: string; ml: number }>({
    ...same,
    networkMode: 'always',
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: ROOT })
      out(id)
    },
    mutationFn: async ({ id, ml }) => {
      const unsend = () => removeWaterMl(id)
      if (await takeTapBack(id, unsend)) return ml
      // On its way: once it is through, it is stored, or it waits here after all.
      await Promise.allSettled([...adding])
      await sendWaiting()
      return await takeTapBack(id, unsend) ? ml : removeWaterMl(id)
    },
    onSuccess: (_ml, { id }) => out(id),
    onError: (_e, a) => patchWaterDay(qc, date, day => (day.some(x => x.id === a.id) ? day : [...day, a])),
  })

  return {
    mutate: () => {
      const last = amountsOf(qc.getQueryData(qk.water.day(date))).at(-1)
      if (last?.tap && last.id) follow(undoing, unstored.mutateAsync({ id: last.id, ml: last.ml }))
      // Tapped without a connection it names its amount: once it is sent, the day's last can be one added since.
      else stored.mutate(onlineManager.isOnline() ? {} : { id: last?.id })
    },
  }
}
