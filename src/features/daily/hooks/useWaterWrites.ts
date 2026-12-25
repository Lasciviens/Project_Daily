import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query'
import { addWaterMl, undoLastWaterMl } from '../api/waterApi'
import { amountsOf, type WaterAmount } from './useWater'

const patchDay = (qc: QueryClient, date: string, fn: (day: WaterAmount[]) => WaterAmount[]) =>
  qc.setQueryData<WaterAmount[]>(qk.water.day(date), day => (day === undefined ? day : fn(amountsOf(day))))

// Each write puts in and takes out only its own amount, so taps in a row all count and one that fails never stays.
const WATER_WRITE = [...qk.water.all, 'write']
/** Read again once none of them is on its way: a read from before a write would take its tap off the screen. */
const whenLast = (qc: QueryClient) => () => (qc.isMutating({ mutationKey: WATER_WRITE }) > 1 ? [] : [qk.water.all])

let taps = Date.now()
const adding = new Set<Promise<void>>()

export function useAddWater(date: string) {
  const qc = useQueryClient()
  return useMutationWithFeedback<void, number, number>({
    action:      'add_water',
    mutationKey: WATER_WRITE,
    onMutate:    async ml => {
      const tap = ++taps
      await qc.cancelQueries({ queryKey: qk.water.all })
      patchDay(qc, date, day => [...day, { ml, tap }])
      return tap
    },
    mutationFn:  ml => {
      const write = addWaterMl(date, ml)
      adding.add(write)
      return write.finally(() => adding.delete(write))
    },
    successMessage: (_r, ml) => `Added ${ml} ml`,
    onSuccess:   (_r, ml, tap) => { patchDay(qc, date, day => day.map(a => (a.tap === tap ? { ml } : a))) },
    onError:     (_e, _ml, tap) => { patchDay(qc, date, day => day.filter(a => a.tap !== tap)) },
    invalidates: whenLast(qc),
  })
}

/** Takes the last amount back. The database picks which one that is: another device's newer one is what its toast then says. */
export function useUndoWater(date: string) {
  const qc = useQueryClient()
  return useMutationWithFeedback<number | null, void, number | undefined>({
    action:      'undo_water',
    mutationKey: WATER_WRITE,
    // One after another: two at once would both take back the same amount.
    scope:       { id: 'undo_water' },
    onMutate:    async () => {
      await qc.cancelQueries({ queryKey: qk.water.all })
      let last: WaterAmount | undefined
      patchDay(qc, date, day => { last = day.at(-1); return day.slice(0, -1) })
      return last?.ml
    },
    mutationFn:  async () => {
      // An add still on its way is the one to take back: wait for it, and when it failed there is nothing to undo.
      const sent = await Promise.allSettled([...adding])
      return sent.at(-1)?.status === 'rejected' ? null : undoLastWaterMl(date)
    },
    successMessage: ml => (ml ? `Took back ${ml} ml` : 'Nothing to take back'),
    onError:     (_e, _v, ml) => { if (ml) patchDay(qc, date, day => [...day, { ml }]) },
    invalidates: whenLast(qc),
  })
}
