import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Brain, ChevronRight, CircleCheck, Copy, Plus, X } from 'lucide-react'
import { useDayNutrition } from '../../daily/hooks/useDayNutrition'
import { useDayTargets } from '../../daily/hooks/useDayTargets'
import { GoalSummary } from '../../daily/components/GoalSummary'
import { useEntityModal } from '../../../shared/modals/useEntityModal'
import { useNutritionCoach } from '../../daily/hooks/useNutritionCoach'
import { CoachDecisionView } from '../../daily/components/CoachDecision'
import { coachShort } from '../../health/goal/cutDecision'
import { useRemoveFoodLogEntries, useRecentFoods, useAddFoodLogEntries } from '../hooks/useFoodLog'
import { recentToEntry } from '../api/foodLogApi'
import { usualForSlot } from '../foodSearch'
import { useCopyYesterdayMeals } from '../../daily/hooks/useQuickMeals'
import { FitsLeftCard } from './FitsLeftCard'
import { RecentDaysCard } from './RecentDaysCard'
import { QuickGuessCard } from './QuickGuessCard'
import { useEatPlannedEntry } from '../hooks/useMealPlan'
import { MacroBar } from './MacroBar'
import { MacroLine } from './MacroLine'
import { MacroFigure } from './MacroTotalPeek'
import { eatenTotals, plannedTotals, splitTitleQty, withPlannedTotals } from '../foodIngredients'
import { WaterTracker } from '../../daily/components/summary/WaterTracker'
import { AnimatedNumber, Button, Card, CardHeader, IconButton, MetaLine, PageBoard, ProgressRing, Rolling, RowList, Skeleton, TonePill, Truncate, cx } from '../../../shared/ui'
import { DoneMark } from '../../../shared/ui/DoneMark'
import { formatLocalDate } from '../../../shared/utils/dateUtils'
import { MACRO_COLOR } from '../macroColors'
import type { MealSlot } from '../types'
import { groupDayMeals, type DayMeal, type MealGroupRow } from '../../daily/api/dayNutritionApi'
import { rememberLayout, rememberedLayout, useRememberedFlag } from '../../../shared/hooks/useLayoutMemory'
import { FOOD_TODAY_BOARD } from '../foodBoards'
import { DishItemMenu, DishMenu } from './DishActions'
import { GUESS_MARK, isGuessLine } from '../quickGuess'
import { SupplementDosesCard } from '../../supplements/components/SupplementDosesCard'
import { SLOT_OPTIONS, eatenTimeLabel } from './foodLogUtils'
import { MealNameLine } from './MealNameLine'
import { useMealNames } from '../hooks/useMealNames'
import { slotSittings } from '../mealNames'

// The wide meal-row grid: name · amount · kcal · protein · carbs · fat · fiber · ✓ · ✕.
// Shared by the rows, their column-heading row and the meal's header totals,
// so all three always line up (owner, 16.10.2026: "should be aligned with below").
const MACRO_COLS = '@[40rem]:grid-cols-[minmax(0,1fr)_3.5rem_3rem_3.25rem_3rem_3rem_3rem_2.75rem_2.75rem]'
const MACRO_GRID = cx('hidden items-center gap-x-2 @[40rem]:grid', MACRO_COLS)
const HEAD_NUM = 'hidden text-meta tabular-nums text-right @[40rem]:block'
/** A grams cell: "42 g", or a dash when the line has none (an empty cell read as "not loaded"). */
const grams = (v: number) => (v > 0 ? `${v} g` : '–')

// ─────────────────────────────────────────────────────────────────────────────
//  Food · Today — the full nutrition surface. The day's totals, water and the
//  quick-log cards beside the meal slots, the last days and the coach under
//  them, placed per width by FOOD_TODAY_BOARD
//  (foodBoards.ts). A check on a PLANNED row confirms it as
//  EATEN so it starts counting toward the day.
// ─────────────────────────────────────────────────────────────────────────────

// The one list of meal slots (Meal plan and the logger read it too).
const SLOTS = SLOT_OPTIONS.map(o => ({ slot: o.id, label: o.label, icon: o.icon }))

// `size` is the SVG geometry basis; `sizeClass` sets the displayed box so the
// ring can shrink on a phone (the viewBox scales the stroke with it).
// `overIs`: what going over the target means — too many calories is a warning
// (danger), more protein than the target is the goal reached (success).
// `withPlanned`: the day with its planned meals — a lighter arc past the eaten
// one, in the over colour once the plan passes the target; the number in the
// middle stays what was eaten.
function Ring({ consumed, withPlanned, target, size, stroke, color, label, overLabel, sizeClass, ready, overIs }: {
  consumed: number; withPlanned: number; target: number; size: number; stroke: number; color: string; label: string; overLabel: string; sizeClass: string; ready: boolean
  overIs: 'danger' | 'success'
}) {
  const over = consumed > target
  const remaining = Math.abs(Math.round(target - consumed))
  const share = (v: number) => (target > 0 ? v / target : 0)
  return (
    <ProgressRing value={share(consumed)} size={size} stroke={stroke} ready={ready}
      color={over ? `rgb(var(--${overIs}))` : color} className={sizeClass}
      ghost={share(withPlanned)} ghostColor={withPlanned > target ? `rgb(var(--${overIs}))` : color}>
      <AnimatedNumber value={remaining} ready={ready} align="center" className={cx('font-bold leading-none text-fg', size > 100 ? 'text-title sm:text-kpi' : 'text-ui sm:text-lead')} />
      <span className={cx('mt-0.5 text-micro leading-none', over ? (overIs === 'danger' ? 'text-danger' : 'text-success') : 'text-fg-muted')}>{over ? overLabel : label}</span>
    </ProgressRing>
  )
}

/**
 * What the day comes to with its planned meals (owner: "Total calories should
 * not include planned ones but should show the result some where"). The dot
 * matches the rings' lighter arc; going over the target is said, in the danger tone.
 */
function PlannedLine({ kcal, target }: { kcal: number; target: number }) {
  const left = Math.round(target - kcal)
  const over = target > 0 && left < 0
  return (
    <p className="mt-0.5 flex items-center gap-1.5 text-meta tabular-nums text-fg-muted" title="Planned meals count once you tick them eaten">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full opacity-40"
        style={{ backgroundColor: over ? 'rgb(var(--danger))' : MACRO_COLOR.calories }} />
      <MetaLine as="span" items={[
        <>With planned <strong className="font-semibold text-fg-2">{kcal}</strong> kcal</>,
        target > 0 && (over ? <span className="text-danger">{-left} over</span> : `${left} left`),
      ]} />
    </p>
  )
}

const PLANNED_PILL = <TonePill tone="neutral" className="shrink-0">Planned</TonePill>

export function FoodTodayTab({ date }: { date: string }) {
  const { data: nut, isError: nutError, isFetching: nutFetching, refetch: refetchNut } = useDayNutrition(date)
  const { targets, update, isLoaded: goalRead } = useDayTargets()
  const modal = useEntityModal()
  const coach = useNutritionCoach(targets)
  const remove  = useRemoveFoodLogEntries()
  const copyYesterday = useCopyYesterdayMeals()
  const { data: recent = [] } = useRecentFoods()
  const addEntries = useAddFoodLogEntries()
  const eatPlan = useEatPlannedEntry()
  // The meals' names (229: the night's AI, or the owner's own): a named meal lists its foods under its name.
  const mealNames = useMealNames(date, date)
  const [coachOpen, setCoachOpen] = useState(false)   // phone-only collapse
  // "As meal" groups expanded to their individual items (collapsed by default).
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())

  // The goal lives in the shared `day-targets` popup (draft → Save), shown
  // by GoalSummary. The Coach's "Apply" buttons stay one deliberate tap that
  // writes immediately.
  const openLog = (slot: MealSlot) => modal.open({ kind: 'food-log', date, slot })
  function applyProtein(g: number) { update({ protein: g }) }
  function applyCalories(kcal: number, adjustDate: string) { update({ calories: kcal, lastCalorieAdjust: adjustDate }) }
  function toggleGroup(id: string) {
    setExpandedGroups(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }

  const consumed = nut?.calories ?? 0
  const protein  = nut?.protein_g ?? 0
  const proteinLeft = Math.round(targets.protein - protein)
  const proteinHit  = targets.protein > 0 && proteinLeft <= 0
  // The day's planned meals (not ticked eaten yet) are never in a total: the
  // rings and the macro bar draw them lighter, and one line says what the day
  // comes to with them.
  const planned = plannedTotals(nut?.meals ?? [])
  const withPlanned = withPlannedTotals(nut?.meals ?? [])
  const hasPlanned = planned.calories > 0 || planned.protein_g > 0

  // One-line status in the collapsed (phone) Coach header.
  const coachSummary = coach.weightKg == null ? (coach.isLoading ? '…' : 'Set up') : coachShort(coach.decision)

  const bySlot = new Map<string, DayMeal[]>()
  for (const m of nut?.meals ?? []) {
    const arr = bySlot.get(m.meal_slot) ?? []; arr.push(m); bySlot.set(m.meal_slot, arr)
  }

  // While the day loads, the macro bar and each slot's rows keep their room only where they showed when a day
  // last loaded on this device (THEME.md §5): an empty day has neither, so room kept for them pulled it up.
  const ready = nut != null
  // A failed read is one line with Try again: never rings at zero or empty slots, and never loading rows that stay.
  const failed = !ready && nutError
  const loading = !ready && !failed
  const macrosShown = !!nut && (nut.calories > 0 || planned.protein_g + planned.carbs_g + planned.fat_g > 0)
  const macrosRoom = useRememberedFlag('food:macros', macrosShown, ready)
  const slotsWithRows = SLOTS.map(({ slot }) => ((bySlot.get(slot)?.length ?? 0) > 0 ? '1' : '0')).join('')
  useEffect(() => {
    if (ready) SLOTS.forEach(({ slot }, i) => rememberLayout(`food:slot:${slot}`, slotsWithRows[i] === '1'))
  }, [ready, slotsWithRows])

  // A meal slot's header — the same for every slot, Supplement included (its
  // Schedule button comes in as `extra`). A wide card puts the totals in the
  // rows' own columns (kcal · protein · carbs · fat · fiber); a narrow one keeps
  // them on one line beside the name, and "Log" becomes its + (still read out).
  function slotHeader(slot: MealSlot, label: string, icon: string, totals: ReturnType<typeof eatenTotals>, extra?: ReactNode) {
    const kcal = totals.calories
    const head = (v: number) => kcal > 0 && <Rolling of={date}>{grams(v)}</Rolling>
    return (
      <header className={cx('flex items-center gap-2 border-b border-line py-1 pl-4 pr-2 @[40rem]:grid @[40rem]:gap-x-2', MACRO_COLS)}>
        <div className="flex min-w-0 flex-auto shrink-0 items-center gap-1">
          {/* The title (and Supplement's Schedule) never shrinks; the totals beside it wrap instead. */}
          <h3 className="flex shrink-0 items-center gap-2 text-ui font-semibold text-fg">
            <span aria-hidden className="text-base leading-none">{icon}</span>{label}
          </h3>
          {extra}
        </div>
        {kcal > 0 && (
          <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 text-meta tabular-nums text-fg-muted @[40rem]:hidden">
            <span><Rolling of={date}>{kcal}</Rolling> kcal</span>
            <MacroLine protein={totals.protein_g} carbs={totals.carbs_g} fat={totals.fat_g} of={date} className="flex-nowrap" />
          </span>
        )}
        <span aria-hidden className="hidden @[40rem]:block" />
        <span className={cx(HEAD_NUM, 'font-semibold text-fg')}>{kcal > 0 && <Rolling of={date}>{kcal}</Rolling>}</span>
        <span className={cx(HEAD_NUM, 'font-medium text-fg-2')}>{head(totals.protein_g)}</span>
        <span className={cx(HEAD_NUM, 'font-medium text-fg-2')}>{head(totals.carbs_g)}</span>
        <span className={cx(HEAD_NUM, 'font-medium text-fg-2')}>{head(totals.fat_g)}</span>
        <span className={cx(HEAD_NUM, 'font-medium text-fg-2')}>{head(totals.fiber_g)}</span>
        <button type="button" onClick={() => openLog(slot)}
          className="btn-ghost btn-sm gap-1 !px-2.5 text-accent-600 @[40rem]:col-span-2 @[40rem]:justify-self-end">
          <Plus aria-hidden className="h-4 w-4" /><span className="sr-only @[26rem]:not-sr-only">Log</span>
        </button>
      </header>
    )
  }

  // One logged/planned item, standalone or indented inside an expanded dish.
  // Two markups (stacked phone vs aligned desktop grid) because the column
  // count would otherwise change under one fixed set of children. Inside a
  // dish the ⋯ column offers Edit and "Move out of meal".
  function mealLine(meal: DayMeal, dish?: MealGroupRow) {
    const indent = !!dish
    const planned = meal.source === 'plan'
    const { name, qty } = splitTitleQty(meal.title)
    const onOpen = () => {
      if (planned) {
        if (meal.planEntry) modal.open({ kind: 'meal-plan', date, slot: meal.planEntry.meal_slot, entryId: meal.planEntry.id })
      } else {
        modal.open({ kind: 'food-log-edit', entryId: meal.id, date })
      }
    }
    const onDelete = () => void remove.run([meal.id], { title: `Remove “${name}”?`, done: `Removed ${name}` })
    const approx = isGuessLine(meal.logEntry ?? meal.planEntry, meal.calories) ? GUESS_MARK : ''
    const macroLine = [
      qty,
      meal.calories > 0 && `${approx && `${approx} `}${meal.calories} kcal`,
      meal.protein_g > 0 && `${meal.protein_g} g protein`,
      meal.carbs_g > 0 && `${meal.carbs_g} g carbs`,
      meal.fat_g > 0 && `${meal.fat_g} g fat`,
      meal.fiber_g > 0 && `${meal.fiber_g} g fiber`,
    ]
    // When it was eaten (181), before its name; a planned row or a log from before 181 has none.
    const at = planned ? null : eatenTimeLabel(meal.eaten_time)
    const nameBtn = (
      <button type="button" onClick={onOpen} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left transition-colors hover:text-accent-600">
        {at && <span className="shrink-0 text-meta tabular-nums text-fg-muted" title="When it was eaten">{at}</span>}
        <Truncate className={planned ? 'italic text-fg-muted' : 'text-fg'}>{name}</Truncate>
        {planned && PLANNED_PILL}
      </button>
    )
    const actionBtn = planned && meal.planEntry ? (
      // An outline circle — a green ✓ elsewhere means "eaten" (Meal plan), never "tap to eat".
      <IconButton label={`Mark ${name} eaten`} onClick={() => eatPlan.mutate(meal.planEntry!)} disabled={eatPlan.isPending}
        className="text-fg-muted hover:!text-success focus-visible:!text-success disabled:opacity-50"><CircleCheck /></IconButton>
    ) : dish ? <DishItemMenu entryId={meal.id} item={name} dish={dish.title} date={date} /> : null
    const delBtn = (
      <IconButton label={`Remove ${name}`} onClick={onDelete} className="text-fg-faint hover:!text-danger"><X /></IconButton>
    )
    const num = 'text-meta tabular-nums text-right text-fg-muted'
    return (
      <li key={meal.id} className={indent ? 'bg-surface-2/60' : undefined}>
        {/* Narrow card: name + actions, macro line underneath */}
        <div className="@[40rem]:hidden">
          <div className={cx('flex items-center gap-1 text-body', indent ? 'pl-9 pr-2' : 'pl-4 pr-2')}>
            {nameBtn}{actionBtn}{delBtn}
          </div>
          <MetaLine items={macroLine} className={cx('-mt-1.5 pb-2 text-meta tabular-nums text-fg-muted', indent ? 'pl-9 pr-4' : 'px-4')} />
        </div>

        {/* Wide card: every macro in its own aligned column */}
        <div className={cx(MACRO_GRID, 'text-body', indent ? 'pl-9 pr-2' : 'pl-4 pr-2')}>
          {nameBtn}
          {qty ? <Truncate className={num}>{qty}</Truncate> : <span />}
          <span className={cx(num, !planned && 'font-medium text-fg-2')}>{meal.calories > 0 ? `${approx}${meal.calories}` : '–'}</span>
          <span className={num}>{grams(meal.protein_g)}</span>
          <span className={num}>{grams(meal.carbs_g)}</span>
          <span className={num}>{grams(meal.fat_g)}</span>
          <span className={num}>{grams(meal.fiber_g)}</span>
          <span className="grid place-items-center">{actionBtn}</span>
          {delBtn}
        </div>
      </li>
    )
  }

  // A dish (rows sharing a meal_group_id) as ONE row on the same columns as
  // the single rows: its name and item count, the summed amount and macros,
  // ⋯ (DishMenu) and ×; tap to expand into its items.
  function dishLine(group: MealGroupRow, slot: MealSlot) {
    const expanded = expandedGroups.has(group.groupId)
    const n = group.items.length
    const num = 'text-meta tabular-nums text-right text-fg-muted'
    // A dish holding a guessed line has an estimated total.
    const approx = group.items.some(m => isGuessLine(m.logEntry ?? m.planEntry, m.calories)) ? GUESS_MARK : ''
    const totals = [
      group.amount,
      `${approx && `${approx} `}${group.calories} kcal`,
      group.protein_g > 0 && `${group.protein_g} g protein`,
      group.carbs_g > 0 && `${group.carbs_g} g carbs`,
      group.fat_g > 0 && `${group.fat_g} g fat`,
      group.fiber_g > 0 && `${group.fiber_g} g fiber`,
    ]
    // A dish is one sitting (181 gives its foods its time): its earliest, as its items show it.
    const dishAt = group.items.map(m => eatenTimeLabel(m.eaten_time)).filter((t): t is string => !!t).sort()[0] ?? null
    const nameBtn = (
      <button type="button" onClick={() => toggleGroup(group.groupId)} aria-expanded={expanded}
        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left transition-colors hover:text-accent-600">
        <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform', expanded && 'rotate-90')} />
        {dishAt && <span className="shrink-0 text-meta font-normal tabular-nums text-fg-muted" title="When it was eaten">{dishAt}</span>}
        <Truncate className="font-medium text-fg">{group.title}</Truncate>
        <span className="count-badge shrink-0" title={`${n} items`}>{n}<span className="sr-only"> items</span></span>
      </button>
    )
    const menu = <DishMenu group={group} date={date} slot={slot} />
    const delBtn = (
      <IconButton label={`Delete ${group.title} (${n} items)`} className="text-fg-faint hover:!text-danger"
        onClick={() => void remove.run(group.items.map(m => m.id), { title: `Delete “${group.title}”?`, message: `The whole meal: ${n} items.`, confirmLabel: 'Delete meal', done: `Removed ${group.title}` })}><X /></IconButton>
    )
    return (
      <li key={group.groupId}>
        <div className="@[40rem]:hidden">
          <div className="flex items-center gap-1 pl-3 pr-2 text-body">{nameBtn}{menu}{delBtn}</div>
          <MetaLine items={totals} className="-mt-1.5 pb-2 px-4 text-meta tabular-nums text-fg-muted" />
        </div>
        <div className={cx(MACRO_GRID, 'pl-3 pr-2 text-body')}>
          {nameBtn}
          <span className={num}>{group.amount}</span>
          <span className={cx(num, 'font-medium text-fg-2')}>{approx}{group.calories}</span>
          <span className={num}>{grams(group.protein_g)}</span>
          <span className={num}>{grams(group.carbs_g)}</span>
          <span className={num}>{grams(group.fat_g)}</span>
          <span className={num}>{grams(group.fiber_g)}</span>
          <span className="grid place-items-center">{menu}</span>
          {delBtn}
        </div>
        {expanded && (
          <RowList as="ul" className="divide-y divide-line border-t border-line">
            {group.items.map(m => mealLine(m, group))}
          </RowList>
        )}
      </li>
    )
  }

  // The wide layout's column headings, then the slot's dishes and single rows. A meal with something eaten (229; owner,
  // 14.12.2026: "Name the meals f.ex could be great") lists each sitting under its name line — the AI's, the owner's, or
  // "No name" with the pen, so a meal can be named before the AI does — its foods beneath, then anything planned; a
  // name that only repeats its one food reads as "No name", so it can still be named there. A meal with nothing eaten lists its rows as it always did.
  function slotRows(meals: DayMeal[], slot: MealSlot) {
    const rows = (list: DayMeal[]) => groupDayMeals(list).map(row => row.kind === 'group' ? dishLine(row, slot) : mealLine(row.meal))
    const named = slotSittings(date, slot, meals, mealNames)
    return (
      <>
        <li aria-hidden className={cx(meals.length > 0 ? MACRO_GRID : 'hidden', 'pl-4 pr-2 py-1 text-micro font-semibold uppercase tracking-[0.06em] text-fg-faint')}>
          <span />
          <span className="text-right">Amount</span>
          <span className="text-right">kcal</span>
          <span className="text-right">Protein</span>
          <span className="text-right">Carbs</span>
          <span className="text-right">Fat</span>
          <span className="text-right">Fiber</span>
          <span /><span />
        </li>
        {named ? (
          <>
            {named.sittings.map(s => (
              <Fragment key={s.key}>
                <li><MealNameLine day={date} sitting={s.key} time={named.sittings.length > 1 ? s.time : undefined} name={s.name} className="pl-4 pr-2 text-body" /></li>
                {rows(s.items)}
              </Fragment>
            ))}
            {rows(named.planned)}
          </>
        ) : rows(meals)}
      </>
    )
  }

  // An empty slot's quick actions: Log usual, Same as yesterday.
  function quickActions(slot: MealSlot, label: string) {
    return (
      <>
        {usualForSlot(recent, slot).length > 0 && (
          <button type="button" disabled={addEntries.isPending}
            onClick={() => addEntries.mutate(usualForSlot(recent, slot).map(r => recentToEntry(r, date, slot)))}
            title={usualForSlot(recent, slot).map(r => r.title).join(', ')}
            aria-label={`Log usual (${usualForSlot(recent, slot).length})`}
            className="btn-ghost btn-sm shrink-0 !px-2.5 text-accent-600">
            <span className="@[26rem]:hidden">Usual ({usualForSlot(recent, slot).length})</span><span className="hidden @[26rem]:inline">Log usual ({usualForSlot(recent, slot).length})</span>
          </button>
        )}
        <button type="button" disabled={copyYesterday.isPending}
          onClick={() => copyYesterday.mutate({ date, filledSlots: new Set(bySlot.keys()), slots: [slot] })}
          className="btn-ghost btn-sm shrink-0 gap-1 !px-2.5 text-fg-muted" title={`Log the same ${label.toLowerCase()} as the day before`}
          aria-label={`Same ${label.toLowerCase()} as yesterday`}>
          <Copy aria-hidden className="h-3.5 w-3.5" /><span className="@[26rem]:hidden">Yesterday</span><span className="hidden @[26rem]:inline">Same as yesterday</span>
        </button>
      </>
    )
  }

  return (
    // Placed by PageBoard (foodBoards.ts): the totals rail on the left, the meal slots in main.
    <div data-step-view={date}>
    <PageBoard layout={FOOD_TODAY_BOARD} stackGap="gap-3 sm:gap-4" sections={{
      nutrition: (
        <Card>
          <CardHeader title="Nutrition" variant="label" />
          <GoalSummary date={date} className="-mt-2 mb-2" />
          {failed ? (
            <p className="flex flex-wrap items-center gap-2 text-body text-fg-muted">
              Couldn't load the day's food.
              <Button variant="ghost" size="sm" loading={nutFetching} onClick={() => void refetchNut()}>Try again</Button>
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-4 sm:gap-5">
              <Ring consumed={consumed} withPlanned={withPlanned.calories} target={targets.calories} size={134} stroke={11} color={MACRO_COLOR.calories}
                label="kcal left" overLabel="kcal over" sizeClass="h-[104px] w-[104px] sm:h-[128px] sm:w-[128px]" ready={nut != null} overIs="danger" />
              <Ring consumed={protein} withPlanned={withPlanned.protein_g} target={targets.protein} size={92} stroke={9} color={MACRO_COLOR.protein}
                label="protein left" overLabel="protein over" sizeClass="h-[88px] w-[88px]" ready={nut != null} overIs="success" />
              <div className="min-w-[10rem] flex-1">
                <p className="text-body text-fg-muted tabular-nums">
                  <AnimatedNumber value={consumed} ready={nut != null} className="text-title font-bold text-fg" /> / {targets.calories} kcal
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-meta tabular-nums">
                  <DoneMark done={proteinHit} of={nut && goalRead ? date : null} />
                  {proteinHit
                    ? <span className="inline-flex items-center gap-1 font-medium text-success">Protein hit{proteinLeft < 0 ? ` (+${-proteinLeft} g)` : ''}</span>
                    : <span className="text-fg-muted"><strong className="font-semibold text-fg-2"><Rolling of={nut ? date : null}>{protein}</Rolling> g</strong> / {targets.protein} g protein · {proteinLeft} g left</span>}
                </p>
                {hasPlanned && <PlannedLine kcal={withPlanned.calories} target={targets.calories} />}
              </div>
            </div>
          )}
          {/* The macro bar and its figures keep their room while the day loads, when a day had them last time. */}
          {loading && macrosRoom && (
            <div aria-hidden className="mt-4 border-t border-line pt-3">
              <Skeleton rounded="rounded-full" className="h-2 w-full" />
              <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1">
                {[0, 1, 2, 3].map(i => <span key={i} className="flex h-4 items-center"><Skeleton className="h-3 w-16" /></span>)}
              </div>
            </div>
          )}
          {nut && macrosShown && (
            <div className="mt-4 border-t border-line pt-3">
              {/* The gram figures carry the colour key, so the bar's own % legend is off. */}
              <MacroBar protein={nut.protein_g} carbs={nut.carbs_g} fat={nut.fat_g} showLegend={false}
                planned={hasPlanned ? { protein: planned.protein_g, carbs: planned.carbs_g, fat: planned.fat_g } : null} />
              {/* Each total opens a peek: the exact amount and the foods it came from. */}
              {nut.calories > 0 && (
                <div className="mt-2 grid grid-cols-3 justify-items-start gap-x-3 gap-y-1 text-meta tabular-nums text-fg-2">
                  <MacroFigure macro="protein_g" label="protein" value={nut.protein_g} color={MACRO_COLOR.protein} meals={nut.meals} of={date} />
                  <MacroFigure macro="carbs_g" label="carbs" value={nut.carbs_g} color={MACRO_COLOR.carbs} meals={nut.meals} of={date} />
                  <MacroFigure macro="fat_g" label="fat" value={nut.fat_g} color={MACRO_COLOR.fat} meals={nut.meals} of={date} />
                  <MacroFigure macro="fiber_g" label="fiber" value={nut.fiber_g} color={MACRO_COLOR.fiber} meals={nut.meals} of={date} />
                  {nut.sugar_g > 0 && <MacroFigure macro="sugar_g" label="sugar" value={nut.sugar_g} color={MACRO_COLOR.sugar} meals={nut.meals} of={date} />}
                </div>
              )}
            </div>
          )}
        </Card>),

      water: (<Card className="!py-3">
          <WaterTracker date={date} />
        </Card>),

      history: <RecentDaysCard date={date} weightKg={coach.weightKg} />,

      // Coach — collapsible on phones so the meal slots stay reachable.
      coach: (<Card>
          <button type="button" onClick={() => setCoachOpen(o => !o)} aria-expanded={coachOpen}
            className="-my-2 flex min-h-[44px] w-full items-center gap-2.5 text-left sm:hidden">
            <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-control bg-accent-50 text-accent-600"><Brain className="h-4 w-4" /></span>
            <span className="section-label flex-1">Coach</span>
            <Truncate className="text-meta tabular-nums text-fg-muted">{coachSummary}</Truncate>
            <ChevronRight aria-hidden className={cx('h-4 w-4 shrink-0 text-fg-faint transition-transform', coachOpen && 'rotate-90')} />
          </button>
          <CardHeader title="Coach" variant="label" icon={<Brain />} className="hidden sm:flex" />
          <div className={cx(coachOpen ? 'mt-3 block' : 'hidden', 'text-body sm:mt-0 sm:block')}>
            <CoachDecisionView coach={coach} currentProtein={targets.protein}
              onApplyCalories={kcal => applyCalories(kcal, formatLocalDate(new Date()))}
              onApplyProtein={applyProtein} />
          </div>
        </Card>),


      fits: <FitsLeftCard date={date} goal={targets} eaten={nut} fatFloorG={coach.fatFloorG} />,

      guess: <QuickGuessCard date={date} />,

      meals: (
      <div className="grid min-w-0 grid-cols-1 content-start gap-3 stagger-in sm:gap-4">
        {SLOTS.map(({ slot, label, icon }) => {
          const meals = bySlot.get(slot) ?? []
          // Scheduled doses with Take / Skip / Snooze, then the slot's other lines (160).
          if (slot === 'supplement') {
            return (
              <SupplementDosesCard key={slot} date={date} meals={meals} mealsReady={ready}
                renderHeader={extra => slotHeader(slot, label, icon, eatenTotals(meals), extra)}
                renderRows={rows => slotRows(rows, slot)} emptyActions={quickActions(slot, label)} />
            )
          }
          // What was eaten in the slot (planned rows never count), summed exactly and rounded once — the Nutrition total's rule.
          const slotTotals = eatenTotals(meals)
          return (
            <Card key={slot} padded={false} className="@container overflow-hidden">
              {slotHeader(slot, label, icon, slotTotals)}
              {/* A failed read: the slot's header alone (its Log still works) — the one error line is on Nutrition. */}
              {failed ? null : loading ? (
                // While the day loads: a logged or planned row's room (with the column labels from 40rem) where the
                // slot had rows last time — the empty "Add" row is shorter — else the "Add" row's.
                rememberedLayout(`food:slot:${slot}`) === true ? (
                  <div aria-hidden className="flex flex-col">
                    <span className="hidden h-6 @[40rem]:block" />
                    <span className="flex h-[2.8125rem] items-center px-4"><Skeleton className="h-3 w-1/2" /></span>
                  </div>
                ) : <span aria-hidden className="flex h-11 items-center px-4"><Skeleton className="h-3 w-1/4" /></span>
              ) : (
                // The rows and the empty line are one list: the last row closes up while "Add" opens, and the other way.
                <RowList scope={date}>
                  <RowList as="ul" key="rows" scope={date} className="divide-y divide-line">
                    {slotRows(meals, slot)}
                  </RowList>
                  {meals.length === 0 && (
                    <div key="add" className="flex items-center pr-2">
                      <button type="button" onClick={() => openLog(slot)}
                        className="flex min-h-[44px] min-w-0 flex-1 items-center whitespace-nowrap px-4 text-left text-body text-fg-faint transition-colors hover:text-accent-600">
                        {/* Short labels in a narrow card so the three actions keep one row. */}
                        Add<span className="hidden @[26rem]:inline">&nbsp;something</span>
                      </button>
                      {quickActions(slot, label)}
                    </div>
                  )}
                </RowList>
              )}
            </Card>
          )
        })}
      </div>),
    }} />
    </div>
  )
}
