import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { qk } from '../../../shared/query'
import { fieldsOf, isDay, isText, isTime, isUuid, sentLate, tapIds, type KeptWrite, type Tap } from '../../../shared/outbox'
import { DELETED_SINCE } from '../../../shared/outbox/rules'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { deletedSince } from '../../../shared/utils/deletedRows'
import { eatenToMeal, type EatenRow } from '../../daily/api/dayNutritionApi'
import { putInDay } from '../../daily/dayCache'
import { addFoodLogEntries, type RangeFood } from '../api/foodLogApi'
import { defaultEatenTime, SLOT_OPTIONS } from '../components/foodLogUtils'
import { splitTitleQty } from '../foodIngredients'
import type { FoodLogEntryInput, IngredientLibraryItem, Recipe } from '../types'

/** One log: its rows and what it is called — "Køfte · 3 pieces"; `name` when its Undo says it shorter ("Beer ×2"). */
export interface FoodLog { entries: FoodLogEntryInput[]; what: string; name?: string }

const MOST_ROWS = 60, MOST = 1_000_000
const isAmount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MOST

/** What a row may carry beside its day and meal; anything else in a kept log makes it unreadable. */
const FIELDS: Record<Exclude<keyof FoodLogEntryInput, 'date' | 'meal_slot'>, (v: unknown) => boolean> = {
  library_ingredient_id: isUuid, recipe_id: isUuid, meal_group_id: isUuid,
  custom_title: isText, unit: isText, meal_group_title: isText,
  quantity: isAmount, calories: isAmount, protein_g: isAmount, carbs_g: isAmount, fat_g: isAmount, fiber_g: isAmount, sugar_g: isAmount,
  eaten_time: isTime,
}
const NAMES = Object.keys(FIELDS) as (keyof typeof FIELDS)[]

function readEntry(raw: unknown): FoodLogEntryInput | null {
  const r = fieldsOf(raw, ['date', 'meal_slot', ...NAMES])
  const slot = SLOT_OPTIONS.find(o => o.id === r?.meal_slot)?.id
  if (!r || !slot || !isDay(r.date) || !NAMES.every(k => r[k] == null || FIELDS[k](r[k]))) return null
  return { date: r.date, meal_slot: slot, ...Object.fromEntries(NAMES.filter(k => r[k] !== undefined).map(k => [k, r[k]])) }
}

/** The row with this id in any cached list under `root` (a food, a recipe: their names). */
function held<T extends { id: string }>(qc: QueryClient, root: QueryKey, id: string | null | undefined): T | undefined {
  if (!id) return undefined
  for (const [, rows] of qc.getQueriesData<T[]>({ queryKey: root })) {
    const row = Array.isArray(rows) ? rows.find(r => r.id === id) : undefined
    if (row) return row
  }
  return undefined
}

type LogRow = Omit<RangeFood, 'created_at' | 'title'> & Pick<EatenRow, 'meal_group_id' | 'meal_group_title' | 'eaten_time'>

/** The rows as the day's reads will answer them: in the day (the rings, the meals) and in every held range it is in. */
function showLog(qc: QueryClient, { entries, what }: FoodLog, tap: Tap): void {
  const ids = tapIds(tap, entries.length), tapDay = localDayOf(tap.at) ?? ''
  const called = entries.length === 1 ? splitTitleQty(what).name : '—'
  const lines = entries.map((e, i) => {
    const recipe = held<Recipe>(qc, qk.recipes.all, e.recipe_id)
    return {
      row: {
        ...Object.fromEntries(NAMES.map(k => [k, e[k] ?? null])), id: ids[i], date: e.date, meal_slot: e.meal_slot,
        eaten_time: e.eaten_time ?? defaultEatenTime(e.date, e.meal_slot, tapDay, new Date(tap.at)),
      } as LogRow,
      ingredient: e.library_ingredient_id ? { name: held<IngredientLibraryItem>(qc, qk.ingredients.all, e.library_ingredient_id)?.name ?? called } : null,
      recipe: e.recipe_id ? { title: recipe?.title ?? called, serving_label: recipe?.serving_label } : null,
    }
  })
  for (const date of new Set(entries.map(e => e.date))) {
    putInDay(qc, date, lines.filter(l => l.row.date === date).map(({ row, ...names }) => eatenToMeal({ ...row, ...names })))
  }
  for (const [key, list] of qc.getQueriesData<RangeFood[]>({ queryKey: [...qk.foodLog.all, 'range'] })) {
    const [, , from, to] = key as readonly string[]
    const fresh = lines.filter(({ row }) => from <= row.date && row.date <= to && !list?.some(x => x.id === row.id))
    if (!list || fresh.length === 0) continue
    qc.setQueryData<RangeFood[]>(key, [...list, ...fresh.map(({ row, ingredient, recipe }) => (
      { ...row, created_at: tap.at, title: ingredient?.name ?? recipe?.title ?? row.custom_title ?? '—' }))])
  }
}

/** THE diary log (useLogWithUndo; a quick guess is one of its lines). Its rows have the tap's ids. */
export const keptFoodLog: KeptWrite<FoodLog, string[]> = {
  name: 'log_food',
  alone: true,
  read: raw => {
    const v = fieldsOf(raw, ['entries', 'what', 'name'])
    if (!v || !isText(v.what) || !(v.name === undefined || isText(v.name))) return null
    if (!Array.isArray(v.entries) || v.entries.length === 0 || v.entries.length > MOST_ROWS) return null
    const entries = v.entries.map(readEntry)
    return entries.every(e => e !== null) ? { entries, what: v.what, ...(v.name !== undefined && { name: v.name }) } : null
  },
  label: v => v.what,
  show: showLog,
  // Sent late, a row is made at the tap: the database takes its time of day from that (181), unless one was picked.
  send: async ({ entries }, tap) => {
    const ids = tapIds(tap, entries.length)
    if (tap.tried && await deletedSince('food_log_entries', ids)) throw new Error(DELETED_SINCE)
    return addFoodLogEntries(entries, { ids, userId: tap.userId, ...(sentLate(tap) && { at: tap.at }) })
  },
  invalidates: ['nutrition'],
}
