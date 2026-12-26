import { useState } from 'react'
import { Beef, Droplet, Flame, Nut, UtensilsCrossed, Wheat } from 'lucide-react'
import { Cell, Fig, StatBox, StatEmpty, StatNote, StatValue } from './cellKit'
import { FoodDayPopup } from './FoodDayPopup'
import { ProgressBar, Rolling, Skeleton, cx, type Tone } from '../../../../shared/ui'
import { todayStr } from '../../../../shared/utils/dateUtils'
import { useDayNutrition } from '../../hooks/useDayNutrition'
import { useDayTargets } from '../../hooks/useDayTargets'
import { useNutritionCoach } from '../../hooks/useNutritionCoach'
import { useWaterDay } from '../../hooks/useWater'
import { dayMacroTargets } from '../../../health/goal/cutDecision'
import { dayFoodTotals, litres } from '../../foodGlance'
import { MACRO_COLOR } from '../../../recipes/macroColors'
import { num } from '../../../../shared/utils/number'
import { LOOK } from '../../../../shared/look'

// Personal's food summary (owner, 26.10.2026: "Just a clear summary of food,
// which opens a bigger popup with details. Calories, macros.. Water.."):
// five boxes — calories, protein, carbs, fat, water — against the goal, the
// same numbers as Food · Today (its eaten totals, the goal, the worked-out
// carb and fat goals). A tap opens the day's details; logging food stays on
// the Food page. A day still to come shows what is planned for it.

// Food's colours (food rules): a macro's own colour only on that macro
// (MACRO_COLOR), calories over the goal danger, protein reached success.
const BAR = 'mt-1 !bg-line' // the box is the bar's own grey

export function FoodBand({ date }: { date: string }) {
  const [open, setOpen] = useState(false)
  const nut = useDayNutrition(date)
  const { targets } = useDayTargets()
  const coach = useNutritionCoach(targets)
  const water = useWaterDay(date)
  const goal = dayMacroTargets(targets, coach.fatFloorG)
  const totals = dayFoodTotals(nut.data?.meals ?? [], date, todayStr())
  const waterGoal = targets.water > 0 ? targets.water : 2000
  const ml = water.data ?? 0
  const loading = nut.isLoading
  const kcalLeft = goal.kcal - totals.calories
  const show = () => setOpen(true)
  const name = (what: string) => `${what} — open the day's food`

  return (
    <Cell icon={<UtensilsCrossed />} title="Food"
      figures={loading ? undefined : <><Fig>{num(totals.calories)}</Fig> / {num(goal.kcal)} kcal · <Fig>{totals.protein_g} g</Fig> protein</>}
      action={
        <button type="button" onClick={show}
          className="flex min-h-[44px] shrink-0 items-center px-1.5 text-meta font-semibold text-accent-600 transition-colors hover:text-accent-700">
          Details
        </button>
      }>
      {nut.isError && <p className="text-meta text-fg-muted">Couldn't load the day's food — the numbers below may be missing some of it.</p>}
      {LOOK === 'a' ? (
        // Calories on a line of their own, then the four others side by side: each its figure, its goal and its bar.
        <button type="button" onClick={show} aria-label={name('Food')} className="flex flex-col gap-2 rounded-[6px] text-left press-feedback">
          <span className="block w-full">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-meta text-fg-muted">{totals.planned ? 'Calories · planned' : 'Calories'}</span>
              <MeterFigure loading={loading} value={num(totals.calories)} of={`${num(goal.kcal)} kcal`} tone={kcalLeft < 0 ? 'danger' : undefined} />
            </span>
            <ProgressBar className="mt-1 !bg-line" label="Calories of the goal" value={goal.kcal ? totals.calories / goal.kcal : 0} tone={kcalLeft < 0 ? 'danger' : undefined} color={MACRO_COLOR.calories} />
          </span>
          <span className="grid w-full grid-cols-[repeat(3,minmax(0,1fr))_auto] gap-x-3">
            {([
              ['Protein', totals.protein_g, goal.protein, 'g', MACRO_COLOR.protein, true],
              ['Carbs', totals.carbs_g, goal.carbs, 'g', MACRO_COLOR.carbs, false],
              ['Fat', totals.fat_g, goal.fat, 'g', MACRO_COLOR.fat, false],
            ] as const).map(([label, have, of, unit, color, reach]) => {
              const reached = reach && of > 0 && have >= of
              return (
                <span key={label} className="block min-w-0">
                  <span className="block text-meta text-fg-muted">{label}</span>
                  <MeterFigure loading={loading} value={String(have)} of={`${of} ${unit}`} tone={reached ? 'success' : undefined} />
                  <ProgressBar className="mt-1 !bg-line" label={`${label} of the goal`} value={of ? have / of : 0} tone={reached ? 'success' : undefined} color={color} />
                </span>
              )
            })}
            <span className="block min-w-0">
              <span className="block text-meta text-fg-muted">Water</span>
              <MeterFigure loading={water.isLoading} value={litres(ml)} of={`${litres(waterGoal)} L`} tone={ml >= waterGoal ? 'success' : undefined} />
              <ProgressBar className="mt-1 !bg-line" label="Water of the goal" value={ml / waterGoal} tone={ml >= waterGoal ? 'success' : 'info'} />
            </span>
          </span>
        </button>
      ) : <div className="@container">
        <div className="grid grid-cols-2 gap-2 @[25rem]:grid-cols-3 @[40rem]:grid-cols-5">
          <StatBox icon={<Flame aria-hidden />} label={totals.planned ? 'Calories · planned' : 'Calories'} onClick={show} ariaLabel={name('Calories')}>
            {loading ? <StatEmpty loading /> : (
              <>
                <StatValue tone={kcalLeft < 0 ? 'danger' : undefined}><Rolling of={date}>{num(totals.calories)}</Rolling></StatValue>
                <StatNote>of {num(goal.kcal)} kcal</StatNote>
                <ProgressBar className={BAR} label="Calories of the goal" value={goal.kcal ? totals.calories / goal.kcal : 0} tone={kcalLeft < 0 ? 'danger' : undefined} color={MACRO_COLOR.calories} />
              </>
            )}
          </StatBox>
          <StatBox icon={<Beef aria-hidden />} label="Protein" onClick={show} ariaLabel={name('Protein')}>
            {loading ? <StatEmpty loading /> : (
              <>
                <StatValue tone={goal.protein > 0 && totals.protein_g >= goal.protein ? 'success' : undefined}><Rolling of={date}>{totals.protein_g}</Rolling> g</StatValue>
                <StatNote>of {goal.protein} g</StatNote>
                <ProgressBar className={BAR} label="Protein of the goal" value={goal.protein ? totals.protein_g / goal.protein : 0} tone={goal.protein > 0 && totals.protein_g >= goal.protein ? 'success' : undefined} color={MACRO_COLOR.protein} />
              </>
            )}
          </StatBox>
          <StatBox icon={<Wheat aria-hidden />} label="Carbs" onClick={show} ariaLabel={name('Carbs')}>
            {loading ? <StatEmpty loading /> : (
              <>
                <StatValue><Rolling of={date}>{totals.carbs_g}</Rolling> g</StatValue>
                <StatNote>of {goal.carbs} g</StatNote>
                <ProgressBar className={BAR} label="Carbs of the goal" value={goal.carbs ? totals.carbs_g / goal.carbs : 0} color={MACRO_COLOR.carbs} />
              </>
            )}
          </StatBox>
          <StatBox icon={<Nut aria-hidden />} label="Fat" onClick={show} ariaLabel={name('Fat')}>
            {loading ? <StatEmpty loading /> : (
              <>
                <StatValue><Rolling of={date}>{totals.fat_g}</Rolling> g</StatValue>
                <StatNote>of {goal.fat} g</StatNote>
                <ProgressBar className={BAR} label="Fat of the goal" value={goal.fat ? totals.fat_g / goal.fat : 0} color={MACRO_COLOR.fat} />
              </>
            )}
          </StatBox>
          {/* The fifth box fills its row (2 and 3 columns leave one or two cells free), as on Health. */}
          <StatBox icon={<Droplet aria-hidden />} label="Water" onClick={show} ariaLabel={name('Water')} className="col-span-2 @[40rem]:col-span-1">
            {water.isLoading ? <StatEmpty loading /> : (
              <>
                <StatValue tone={ml >= waterGoal ? 'success' : undefined}><Rolling of={date}>{litres(ml)}</Rolling> L</StatValue>
                <StatNote>of {litres(waterGoal)} L</StatNote>
                <ProgressBar className={BAR} label="Water of the goal" value={ml / waterGoal} tone={ml >= waterGoal ? 'success' : 'info'} />
              </>
            )}
          </StatBox>
        </div>
      </div>}
      {open && <FoodDayPopup date={date} onClose={() => setOpen(false)} />}
    </Cell>
  )
}

/** Look a: "98 / 160 g" — the figure strong, its goal small beside it. */
function MeterFigure({ loading, value, of, tone }: { loading: boolean; value: string; of: string; tone?: Tone }) {
  if (loading) return <span className="flex h-5 items-center"><Skeleton className="h-3 w-12" /></span>
  return (
    <span className="block whitespace-nowrap tabular-nums leading-5">
      <span data-tone={tone} className={cx('text-lead font-semibold !leading-5', tone ? 'tone-text' : 'text-fg')}>{value}</span>
      <span className="text-micro text-fg-muted"> / {of}</span>
    </span>
  )
}
