import { Suspense, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, UtensilsCrossed } from 'lucide-react'
import { useEntityModal } from '../../../shared/modals/useEntityModal'
import { formatDate } from '../../../shared/utils/dateFormat'
import { tabAddress } from '../../../shared/utils/tabAddress'
import { formatLocalDate, shiftDateStr, todayStr } from '../../../shared/utils/dateUtils'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { Button, PageContainer, PageHeader, SegmentedControl, SkeletonTab, SteadySlot, type SegmentedOption } from '../../../shared/ui'
import { FoodTodayTab } from '../components/FoodTodayTab'
import { DateNav } from '../../../shared/components/DateNav'
import { FoodHeroArt } from '../components/FoodHeroArt'
import { useDoseLink } from '../../supplements/hooks/useDoseLink'
import { useFollowToday } from '../../../shared/hooks/useToday'
import { useTodayStr } from '../../../shared/hooks/useToday'

// Today is in the page's own code; the other tabs load when opened, and in idle time once the page shows.
const LibraryTab = lazyPart('food-library', () => import('../components/LibraryTab').then(m => m.LibraryTab))
const IngredientManager = lazyPart<{ focusId?: string | null; onFocused?: () => void }>('food-ingredients', () => import('../components/IngredientManager').then(m => m.IngredientManager))
const MealPlanWeek = lazyPart('food-plan', () => import('../components/MealPlanWeek').then(m => m.MealPlanWeek))
const FoodInsightsTab = lazyPart('food-insights', () => import('../components/FoodInsightsTab').then(m => m.FoodInsightsTab))
const OTHER_TABS = [LibraryTab, IngredientManager, MealPlanWeek, FoodInsightsTab]

type Tab = 'today' | 'library' | 'ingredients' | 'plan' | 'insights'

const TABS: SegmentedOption<Tab>[] = [
  { value: 'today', label: 'Today' },
  { value: 'library', label: 'Library' },
  // Five tabs fit a 393 px phone only with the short names.
  { value: 'ingredients', label: 'Foods' },
  { value: 'plan', label: 'Plan' },
  { value: 'insights', label: 'Insights' },
]

/** The tab in the address; `?food=<id>` alone (Edit entry's "Edit food", the search) is Foods, with that food in the form. */
function tabOf(params: URLSearchParams): Tab {
  const asked = params.get('tab')
  return TABS.find(t => t.value === asked)?.value ?? (params.get('food') ? 'ingredients' : 'today')
}

export function RecipesPage() {
  const modal = useEntityModal()
  // The open tab is in the address (?tab=; Today leaves none), so a reload and Back land on it.
  const [params, setParams] = useSearchParams()
  const focusFood = params.get('food')
  const tab = tabOf(params)
  // The Today tab's day — `?date=` from Personal's food popup ("Open the Food page"), else today.
  const [foodDate, setFoodDate] = useState(() => {
    const asked = params.get('date')
    return asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : formatLocalDate(new Date())
  })
  // A supplement reminder's tap shows its day on Today, whichever tab was open (its address names no tab).
  useDoseLink(setFoodDate)
  const today = useTodayStr()
  // In place of the last one, as Training's and Health's tabs. A tapped tab ends what a link asked of the one left.
  const setTab = (next: Tab) => {
    if (next !== tab) setParams(tabAddress(params, 'tab', next === 'today' ? null : next, foodDate, today, 'food'), { replace: true })
  }
  useFollowToday(foodDate, setFoodDate)
  /** Another day: a linked one (?date=) leaves the address with the first step, or a reload would log to it again. */
  const pickDay = (day: string) => {
    setFoodDate(day)
    if (params.get('date')) setParams(tabAddress(params, 'tab', tab === 'today' ? null : tab, day, today), { replace: true })
  }
  useIdlePreload(OTHER_TABS)

  const addRecipe = () => modal.open({ kind: 'recipe' })
  // Logs into the VIEWED day, never a hardcoded today.
  const logFood = () => modal.open({ kind: 'food-log', date: foodDate })
  const logButton = <Button size="sm" variant="primary" icon={<UtensilsCrossed />} onClick={logFood}>Log food</Button>

  // Two rows on a phone: the tabs, then the day picker with the actions on
  // its right (owner, 06.10.2026 — fewer rows before the first meal). They
  // share one row once both fit: the second group sizes on its content
  // (`flex-auto`), so it wraps under the tabs instead of running out of the
  // card. Shop is its own page now (no Food | Shop switch).
  // The second group is the same on every tab (owner, 03.11.2026: a tab switch
  // never reshapes the bar): each tab's version — Today: the day + Log food,
  // Library: Add recipe + Log food, the rest: Log food — sits in one slot as
  // wide as the widest, so whether it wraps depends on the width only and a
  // phone keeps its second row on every tab.
  return (
    <PageContainer>
      <PageHeader title="Food" art={<FoodHeroArt />}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="w-full sm:w-auto [&_.seg-btn]:px-1.5 [&_.seg]:w-full sm:[&_.seg-btn]:px-3 sm:[&_.seg]:w-auto">
            <SegmentedControl view options={TABS} value={tab} onChange={setTab} />
          </div>
          <SteadySlot className="min-w-0 flex-auto" show={tab === 'today' || tab === 'library' ? tab : 'other'} items={{
            today: (
              <div className="flex items-center gap-2">
                <DateNav
                  label={foodDate === today ? 'Today' : formatDate(foodDate)} labelClassName="input-ground min-w-[7rem] text-ui font-semibold text-fg"
                  value={foodDate} onPick={pickDay} onPrev={() => pickDay(shiftDateStr(foodDate, -1))} onNext={() => pickDay(shiftDateStr(foodDate, 1))}
                  onToday={() => pickDay(todayStr())} isToday={foodDate === today}
                />
                <div className="ml-auto shrink-0">{logButton}</div>
              </div>
            ),
            library: (
              <div className="flex items-center justify-end gap-2">
                {/* Never a bare "+" beside Log food on a phone: it says what it adds. */}
                <Button size="sm" icon={<Plus />} onClick={addRecipe} aria-label="New recipe" title="Recipe — new recipe"><span className="sm:hidden">Recipe</span><span className="max-sm:hidden">New recipe</span></Button>
                {logButton}
              </div>
            ),
            other: <div className="flex justify-end">{logButton}</div>,
          }} />
        </div>
      </PageHeader>

      {/* One per tab: a tab whose code is still on its way shows its loading copy, not the tab before it. */}
      <Suspense key={tab} fallback={<SkeletonTab />}>
        {tab === 'today' && <FoodTodayTab date={foodDate} />}
        {tab === 'ingredients' && <IngredientManager focusId={focusFood} onFocused={() => setParams(tabAddress(params, 'tab', 'ingredients', foodDate, today, 'food'), { replace: true })} />}
        {tab === 'plan' && <MealPlanWeek />}
        {tab === 'insights' && <FoodInsightsTab />}

        {tab === 'library' && <LibraryTab />}
      </Suspense>
    </PageContainer>
  )
}
