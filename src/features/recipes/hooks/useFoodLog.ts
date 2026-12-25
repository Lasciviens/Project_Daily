import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk, STALE } from '../../../shared/query'
import { removeRowsFromCache } from '../../../shared/query/cachePatch'
import { rowsOf } from '../../../shared/utils/deletedRows'
import { dropFromDays } from '../../daily/dayCache'
import {
  fetchFoodLog, addFoodLogEntries, fetchRecentFoods, fetchFoodLogRange,
  fetchFoodLogEntry, saveFoodEntry, undoFoodEntrySave,
  type EntrySave, type EntryUndo, type LoggedFood,
} from '../api/foodLogApi'
import { addPlannedEntries } from '../api/mealPlanApi'
import { SLOT_OPTIONS } from '../components/foodLogUtils'
import { toast } from '../../../app/store'
import { shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import type { FoodLogEntry, FoodLogEntryInput } from '../types'

export function useFoodLog(date: string) {
  return useQuery({
    queryKey: qk.foodLog.day(date),
    queryFn:  () => fetchFoodLog(date),
    staleTime: STALE.live,
  })
}

// The diary over a date range (Meal Plan week view). Same ['food-log'] key
// prefix so the existing invalidation refreshes it after any log/edit/delete.
export const foodLogRangeQuery = (from: string, to: string) => queryOptions({
  queryKey: qk.foodLog.range(from, to),
  queryFn:  () => fetchFoodLogRange(from, to),
  staleTime: STALE.live,
})

export function useFoodLogRange(from: string, to: string) {
  return useQuery(foodLogRangeQuery(from, to))
}

// Most-eaten distinct foods over the last 30 days (from the DIARY), each ready
// to re-log with its own snapshot macros. Feeds the Daily card's recent chips.
export const recentFoodsQuery = () => queryOptions({
  queryKey: qk.foodLog.recents(),
  queryFn:  () => fetchRecentFoods(shiftDateStr(todayStr(), -30)),
  staleTime: STALE.default,
})

export function useRecentFoods() {
  return useQuery(recentFoodsQuery())
}

/** One diary row by id (the edit popup's source of truth). */
export function useFoodLogEntry(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.foodLog.entry(id ?? ''),
    queryFn:  () => fetchFoodLogEntry(id!),
    enabled:  !!id,
    staleTime: STALE.live,
  })
}

// Every write below refreshes the whole `nutrition` group: the Daily card
// reads under ['meal-plan','day-nutrition',date], which a food-log-only
// invalidation would miss (the documented stale-ring bug).
export function useAddFoodLogEntries() {
  return useMutationWithFeedback({
    action:         'add_food_log_entries',
    successMessage: (_ids: string[], entries: FoodLogEntryInput[]) =>
      entries.length > 1 ? `Logged ${entries.length} items` : `Logged to ${entries[0]?.meal_slot ?? 'diary'}`,
    mutationFn:     (entries: FoodLogEntryInput[]) => addFoodLogEntries(entries),
    invalidates:    ['nutrition'],
  })
}

/**
 * THE diary delete — a row, a whole "As meal" group, a planned meal: asks,
 * removes, "Removed Kebab · Undo". Undo puts the same rows back (their totals
 * are computed again from their source, migration 106).
 */
export function useRemoveFoodLogEntries() {
  const qc = useQueryClient()
  return useRowsDelete({
    table: 'food_log_entries', action: 'remove_food_log_entries', invalidates: ['nutrition'], cache: qk.foodLog.all,
    // They leave the day (its rows and totals) and the plan's week with the delete's own answer too.
    afterDelete: snapshot => {
      const ids = new Set(rowsOf<{ id: string }>(snapshot, 'food_log_entries').map(r => r.id))
      dropFromDays(qc, ids)
      removeRowsFromCache(qc, qk.mealPlan.all, ids)
    },
  })
}

/**
 * Logs rows and says so with Undo: "Logged Køfte · 3 pieces to dinner · Undo"
 * (the logger stays open after a one-tap log, so the Undo is the way back).
 * Undo removes those rows without asking; that toast can put them back.
 */
export function useLogWithUndo() {
  const remove = useRemoveFoodLogEntries()
  return useMutationWithFeedback({
    action:      'log_food',
    silent:      'its own toast with Undo reports the result',
    mutationFn:  ({ entries }: { entries: FoodLogEntryInput[]; what: string }) => addFoodLogEntries(entries),
    invalidates: ['nutrition'],
    onSuccess:   (ids, { entries, what }) => {
      const slot = SLOT_OPTIONS.find(o => o.id === entries[0]?.meal_slot)?.label.toLowerCase() ?? 'the diary'
      toast.undo(`Logged ${what} to ${slot}`, () => { void remove.run(ids, { ask: false, title: `Remove ${what}?`, done: `Removed ${what}` }) })
    },
  })
}

/**
 * The logger's plan mode (Meal plan's + / Add): plans rows and says so with
 * Undo — "Planned Karnıyarık · 1 portion for lunch · Undo". Planned rows are
 * the same shapes as logged ones and never count until ticked as eaten.
 */
export function usePlanWithUndo() {
  const remove = useRemoveFoodLogEntries()
  return useMutationWithFeedback({
    action:      'plan_food',
    silent:      'its own toast with Undo reports the result',
    mutationFn:  ({ entries }: { entries: FoodLogEntryInput[]; what: string }) => addPlannedEntries(entries),
    invalidates: ['nutrition'],
    onSuccess:   (ids, { entries, what }) => {
      const slot = SLOT_OPTIONS.find(o => o.id === entries[0]?.meal_slot)?.label.toLowerCase() ?? 'the plan'
      toast.undo(`Planned ${what} for ${slot}`, () => { void remove.run(ids, { ask: false, title: `Remove ${what}?`, done: `Removed ${what}` }) })
    },
  })
}

/**
 * Edit entry's Save: the amount, meal, day and dish of one row — "Saved Rice
 * · moved to lunch · Undo" (a move to another meal or day, or into or out of
 * a dish, is undoable like the dish actions).
 */
export function useSaveFoodEntry() {
  const undo = useMutationWithFeedback({
    action: 'undo_food_entry_save',
    successMessage: (_: void, v: { u: EntryUndo; name: string }) => `${v.name} is as it was`,
    mutationFn: ({ u }: { u: EntryUndo; name: string }) => undoFoodEntrySave(u),
    invalidates: ['nutrition'],
  })
  return useMutationWithFeedback({
    action: 'save_food_entry',
    silent: 'its own toast with Undo reports the result',
    mutationFn: ({ save, before }: { save: EntrySave; before: FoodLogEntry; done: string; name: string }) => saveFoodEntry(save, before),
    invalidates: ['nutrition'],
    onSuccess: (u, v) => toast.undo(v.done, () => undo.mutate({ u, name: v.name })),
  })
}

export type { LoggedFood }
export type { FoodLogEntry }
