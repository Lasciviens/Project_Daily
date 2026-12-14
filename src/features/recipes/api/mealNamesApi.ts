import { supabase } from '../../../integrations/supabase/client'
import { MEAL_NAME_COLUMNS, readMealNames, readNameBefore, type MealName } from '../mealNames'

// Meal names (migration 229, `meal_names`): the browser reads its own rows and writes only through meal_name_set (the
// owner's name, or '' for the AI's name again), which answers the name before for the Undo. Before 229 runs ("migration
// 229 not applied"): the read is empty (no names shown) and a rename says so; remove the guard once 229 is live.

interface PgError { code?: string; message?: string }
const isMissing = (e: PgError | null): boolean =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || e.code === '42883' || /could not find the (table|function)/i.test(e.message ?? ''))

export const NOT_MIGRATED_229 = 'Naming a meal needs migration 229 (meal_names), which has not been applied yet.'

/** The names of the days from `from` to `to` (yyyy-MM-dd, both included). Paged: a long range can pass 1 000 rows. */
export async function fetchMealNames(from: string, to: string): Promise<Map<string, MealName>> {
  const rows: unknown[] = []
  for (let start = 0; ; start += 1000) {
    const { data, error } = await supabase.from('meal_names').select(MEAL_NAME_COLUMNS).gte('day', from).lte('day', to)
      .order('day').order('sitting').range(start, start + 999)
    if (error) {
      if (isMissing(error)) return new Map()
      throw error
    }
    rows.push(...(data ?? []))
    if ((data ?? []).length < 1000) break
  }
  return readMealNames(rows)
}

/** Names a sitting (the owner's words, as typed) or, with '', puts the AI's name back. Answers the name before. */
export async function setMealName(day: string, sitting: string, name: string): Promise<{ name: string; source: 'ai' | 'owner' } | null> {
  const { data, error } = await supabase.rpc('meal_name_set', { p_day: day, p_sitting: sitting, p_name: name })
  if (error) {
    if (isMissing(error)) throw new Error(NOT_MIGRATED_229)
    throw error
  }
  return readNameBefore(data)
}
