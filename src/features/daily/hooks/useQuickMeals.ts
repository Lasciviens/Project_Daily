import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { fetchFoodLog, addFoodLogEntries } from '../../recipes/api/foodLogApi'
import { useRemoveFoodLogEntries } from '../../recipes/hooks/useFoodLog'
import type { FoodLogEntryInput } from '../../recipes/types'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { toast } from '../../../app/store'

// ─────────────────────────────────────────────────────────────────────────────
//  Quick-add support for the Daily nutrition card. The card is DIARY-first now
//  (food_log_entries — what was actually eaten): recent
//  chips + copy-yesterday all produce real macros. Recent chips live in
//  useFoodLog's useRecentFoods; this file keeps the plan-row delete (an existing
//  planned entry can still be removed) and copy-yesterday.
// ─────────────────────────────────────────────────────────────────────────────

// Copies yesterday's DIARY into today, but only into slots that are still empty
// today (a slot with anything logged is left alone — copy never overwrites).
// An "As meal" group stays one group (a fresh shared id per source group, and its own name);
// totals of rows with a source are recalculated from it (migration 106).
// `slots` narrows the copy to specific slots ("same lunch as yesterday").
// It says so with Undo, which removes exactly the rows the copy made (as the logger's own Undo).
export function useCopyYesterdayMeals() {
  const remove = useRemoveFoodLogEntries()
  return useMutationWithFeedback({
    action:         'copy_yesterday_meals',
    silent:         'its own toast with Undo reports the result',
    mutationFn: async ({ date, filledSlots, slots }: { date: string; filledSlots: Set<string>; slots?: string[] }): Promise<string[]> => {
      const yesterday = shiftDateStr(date, -1)
      const prev = await fetchFoodLog(yesterday)
      // A taken supplement dose's line (160) is never copied: today's dose stays
      // due (its own Take writes today's line) and its reminders go on. fetchFoodLog
      // reads every column, so before 160 the field is simply absent.
      const toCopy = prev.filter(e => !e.supplement_schedule_id && !filledSlots.has(e.meal_slot) && (!slots || slots.includes(e.meal_slot)))
      // Nothing to copy is not a failure — say so without an error toast.
      if (toCopy.length === 0) { toast.warning('Nothing to copy from yesterday'); return [] }
      const newGroup = new Map<string, string>()
      const entries: FoodLogEntryInput[] = toCopy.map(e => {
        let group: string | null = null
        if (e.meal_group_id) {
          group = newGroup.get(e.meal_group_id) ?? crypto.randomUUID()
          newGroup.set(e.meal_group_id, group)
        }
        return {
          date,
          meal_slot:             e.meal_slot,
          library_ingredient_id: e.library_ingredient_id,
          recipe_id:             e.recipe_id,
          custom_title:          e.custom_title,
          quantity:              e.quantity,
          unit:                  e.unit,
          calories:              e.calories,
          protein_g:             e.protein_g,
          carbs_g:               e.carbs_g,
          fat_g:                 e.fat_g,
          fiber_g:               e.fiber_g,
          sugar_g:               e.sugar_g,
          meal_group_id:         group,
          // A renamed dish keeps its name (158); dropped before 158 by addFoodLogEntries.
          ...(group && e.meal_group_title ? { meal_group_title: e.meal_group_title } : {}),
        }
      })
      return addFoodLogEntries(entries)
    },
    invalidates: ['nutrition'],
    onSuccess: ids => {
      if (ids.length === 0) return
      const what = `${ids.length} item${ids.length === 1 ? '' : 's'}`
      toast.undo(`Copied ${what} from yesterday`, () => { void remove.run(ids, { ask: false, title: `Remove the ${what} copied?`, done: `The copied ${ids.length === 1 ? 'item' : `${ids.length} items`} removed` }) })
    },
  })
}
