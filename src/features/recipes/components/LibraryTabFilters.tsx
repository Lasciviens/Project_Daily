import { cx } from '../../../shared/ui'
import { RECIPE_FLAGS, RECIPE_SORTS, type RecipeFlag, type RecipeSort } from '../foodLibraryModel'
import { ListSearch, SortPick } from '../../../shared/components/ListBar'
import type { FoodCategory } from '../types'
import { num } from '../../../shared/utils/number'

const CATEGORIES: FoodCategory[] = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement']
const GOAL_FLAGS: RecipeFlag[] = ['fits', 'high-protein', 'light']
/** Each order with the word a phone's button has room for. */
const SHORT: Partial<Record<RecipeSort, string>> = { recent: 'Recent', most: 'Most', protein: 'Protein', density: 'P / kcal', 'kcal-low': 'Low kcal', 'kcal-high': 'High kcal', cooked: 'Cooked' }
const SORTS = RECIPE_SORTS.map(s => ({ ...s, short: SHORT[s.value] }))
const CHIP = 'pill-tab h-9 shrink-0 px-3'
const Divider = () => <span aria-hidden className="my-2 w-px shrink-0 bg-line" />

/**
 * The Library's controls in two rows on every width: one search (recipes and
 * foods) with the sort beside it, then one sideways-scrolling row of chips —
 * the goal filters first (Fits today, High protein, Under 500 kcal), then the
 * meal types, then No macros and Saved meals.
 */
export function LibraryTabFilters({ query, onQuery, sort, onSort, flags, onToggleFlag, category, onCategory, kcalLeft, savedCount }: {
  query: string
  onQuery: (q: string) => void
  sort: RecipeSort
  onSort: (s: RecipeSort) => void
  flags: RecipeFlag[]
  onToggleFlag: (f: RecipeFlag) => void
  category: FoodCategory | 'all'
  onCategory: (c: FoodCategory | 'all') => void
  /** Calories left today (null while loading) — shown on the Fits today chip. */
  kcalLeft: number | null
  savedCount: number
}) {
  const flag = (f: RecipeFlag) => {
    const def = RECIPE_FLAGS.find(x => x.value === f)!
    const label = f === 'fits' && kcalLeft != null ? (kcalLeft > 0 ? `Fits today's ${num(kcalLeft)} kcal` : 'Fits today (0 kcal left)')
      : f === 'saved' ? `${def.label} (${savedCount})` : def.label
    return (
      <button key={f} type="button" aria-pressed={flags.includes(f)} onClick={() => onToggleFlag(f)} title={def.hint} className={cx(CHIP, 'tabular-nums')}>
        {label}
      </button>
    )
  }
  return (
    <div className="@container flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <ListSearch value={query} onChange={onQuery} label="Search recipes and foods" placeholder="Search recipes and foods" name="food-library" />
        <SortPick value={sort} options={SORTS} onChange={onSort} />
      </div>
      <div className="scroll-x -mx-1 flex gap-1.5 px-1" role="group" aria-label="Show only">
        {GOAL_FLAGS.map(flag)}
        <Divider />
        {CATEGORIES.map(c => (
          <button key={c} type="button" aria-pressed={category === c} onClick={() => onCategory(category === c ? 'all' : c)}
            className={cx(CHIP, 'capitalize')}>
            {c}
          </button>
        ))}
        <Divider />
        {flag('no-macros')}
        {savedCount > 0 && flag('saved')}
      </div>
    </div>
  )
}
