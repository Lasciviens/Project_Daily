import { readByDays } from '../../health/goal/diaryTotalsApi'
import type { UsageRow } from '../foodLibraryModel'
import type { WeekRow } from '../weeklyNutrition'
import { readEatenPages } from './foodLogApi'

// The two reads Food · Today makes over a long window, each with only what it
// adds up. No `id` on purpose: ids don't compress, and with them the 90 days
// were five times the download. A deleted line therefore leaves these through
// the refresh (the `nutrition` group), not through the cache patch.

/** What each eaten row of the window added up to, day by day — "Last 7 / 14 / 28 days". */
export const fetchEatenMacros = (fromDate: string, toDate: string) =>
  readByDays(fromDate, toDate, (from, to) => readEatenPages<WeekRow>('date, calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g',
    q => q.gte('date', from).lte('date', to).order('date', { ascending: true })))

/** Which recipe or library food each eaten row of the window was — how often and when last. */
export const fetchFoodUsageRows = (fromDate: string, toDate: string) =>
  readEatenPages<UsageRow>('date, library_ingredient_id, recipe_id', q => q.gte('date', fromDate).lte('date', toDate))
