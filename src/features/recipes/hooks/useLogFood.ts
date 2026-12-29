import { useRef } from 'react'
import { toast } from '../../../app/store'
import { countsAsTap } from '../../../shared/ui/oneTap'
import { useKeptWrite } from '../../../shared/outbox'
import { num } from '../../../shared/utils/number'
import { DAYS_FOOD } from '../../daily/dayCache'
import { SLOT_OPTIONS } from '../components/foodLogUtils'
import type { GuessMacros } from '../quickGuess'
import type { MealSlot } from '../types'
import { keptFoodLog, type FoodLog } from './keptFoodLog'
import { useRemoveFoodLogEntries } from './useFoodLog'

/**
 * THE diary log, from every screen (the logger, a recipe, Library's +, Fits,
 * Log usual): it says so with Undo — "Logged Køfte · 3 pieces to dinner · Undo"
 * (the logger stays open after a one-tap log, so the Undo is the way back).
 * Undo removes those rows without asking; that toast can put them back.
 * Never lost (shared/outbox): without a connection it waits on this device and
 * is sent later, with the time of the tap.
 */
export function useLogWithUndo() {
  const remove = useRemoveFoodLogEntries()
  const said = ({ entries, what }: FoodLog) =>
    `Logged ${what} to ${SLOT_OPTIONS.find(o => o.id === entries[0]?.meal_slot)?.label.toLowerCase() ?? 'the diary'}`
  const last = useRef<{ key: string; at: number } | null>(null)
  const write = useKeptWrite(keptFoodLog, {
    root: DAYS_FOOD,
    waiting: said,
    onStored: (ids, v) => {
      const name = v.name ?? v.what
      toast.undo(said(v), () => { void remove.run(ids, { ask: false, title: `Remove “${name}”?`, done: `${name} removed` }) })
    },
  })
  // The second of two hurried taps on the same food is the same log (Library's +, a Quick guess, Fits); a second portion is a tap later.
  const mutate: typeof write.mutate = (v, o) => {
    const key = JSON.stringify(v), at = performance.now()
    if (last.current?.key === key && !countsAsTap(last.current.at, at)) return
    last.current = { key, at }
    write.mutate(v, o)
  }
  return { ...write, mutate }
}

export interface GuessLog extends GuessMacros {
  date: string
  slot: MealSlot
  /** The diary line's title ("Beer ×2"). */
  title: string
}

/**
 * Logs a guess as a one-off diary line and says so with Undo: "Logged Beer ×2
 * · 430 kcal to snack · Undo" — the diary's one log (useLogWithUndo).
 */
export function useLogGuess() {
  const log = useLogWithUndo()
  return {
    isPending: log.isPending,
    mutate: (g: GuessLog, o?: Parameters<typeof log.mutate>[1]) => log.mutate({
      entries: [{
        date: g.date, meal_slot: g.slot, custom_title: g.title,
        calories: g.kcal, protein_g: g.protein, carbs_g: g.carbs, fat_g: g.fat, sugar_g: g.sugar,
      }],
      what: `${g.title} · ${num(g.kcal)} kcal`, name: g.title,
    }, o),
  }
}
