import type { QueryClient } from '@tanstack/react-query'
import { qk } from '../../../shared/query'
import { fieldsOf, isDay, sentLate, type KeptWrite } from '../../../shared/outbox'
import { addWaterMl } from '../api/waterApi'
import { amountsOf, type WaterAmount } from './useWater'

/** Changes a day's amounts where they are held; a change that leaves them as they are writes nothing. */
export function patchWaterDay(qc: QueryClient, date: string, change: (day: WaterAmount[]) => WaterAmount[]): void {
  const held = qc.getQueryData<WaterAmount[]>(qk.water.day(date))
  if (held === undefined) return
  const day = amountsOf(held), next = change(day)
  if (next !== day) qc.setQueryData(qk.water.day(date), next)
}

/** The most one amount can be (the water card's Other says so). */
export const WATER_MAX_ML = 3000

/** One amount of water (useAddWater); its row has the tap's id. */
export const keptWater: KeptWrite<{ date: string; ml: number }, string> = {
  name: 'add_water',
  alone: true,
  read: raw => {
    const v = fieldsOf(raw, ['date', 'ml'])
    return v && isDay(v.date) && typeof v.ml === 'number' && Number.isInteger(v.ml) && v.ml > 0 && v.ml <= WATER_MAX_ML ? { date: v.date, ml: v.ml } : null
  },
  label: v => `${v.ml} ml water`,
  show: (qc, { date, ml }, tap) => patchWaterDay(qc, date, day => (day.some(a => a.id === tap.id) ? day : [...day, { id: tap.id, ml, tap: true }])),
  send: async ({ date, ml }, tap) => {
    await addWaterMl(tap.id, date, ml, sentLate(tap) ? tap.at : undefined, tap.userId)
    return tap.id
  },
  // Stored: no longer the lighter part of the bar.
  after: (qc, id, { date }) => patchWaterDay(qc, date, day => (day.some(a => a.id === id && a.tap) ? day.map(a => (a.id === id ? { id, ml: a.ml } : a)) : day)),
  invalidates: [qk.water.all],
}
