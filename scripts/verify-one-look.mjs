#!/usr/bin/env node
/* Verification — one look per job (owner, 26.12.2026: "same thing with different visuals they should look identical in order to
 * have consistency all around the app", "Look for more and fix them all"; THEME §5). Static: a job that has a shared component
 * is not drawn a second time by hand. A look of its own stands in `own` below, with the reason. Run: node scripts/verify-one-look.mjs */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []))
const files = walk('src').map(f => [f, fs.readFileSync(path.join(root, f), 'utf8').replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/(^|\s)\/\/.*$/gm, '$1')])
let passed = 0, failed = 0

/** `re` stands only in the job's own component and in `own` (file → why). An `own` that no longer needs its place fails too. */
function job(name, re, home, own = {}) {
  const at = files.filter(([, s]) => re.test(s)).map(([f]) => f)
  const extra = at.filter(f => !home.includes(f) && !(f in own)), stale = Object.keys(own).filter(f => !at.includes(f))
  if (extra.length + stale.length === 0) { passed++; console.log(`  ✓ ${name}`); return }
  failed++
  console.log(`  ✗ ${name}`)
  for (const f of extra) console.log(`      by hand: ${f}`)
  for (const f of stale) console.log(`      named here, but it no longer has its own look: ${f}`)
}
const UI = 'src/shared/ui/', C = 'src/shared/components/'

console.log('One look per job')
job('opens and closes in place: FoldArrow, never a › that turns', /-?rotate-90/, [`${UI}FoldArrow.tsx`], {
  [`${C}plan-modal/ItemRows.tsx`]: 'a settings-style row whose editor opens under it (THEME §8)',
  'src/features/settings/components/CalendarTab.tsx': 'the same kind of row',
  [`${C}DateCalendar.tsx`]: 'the month\'s ›, from the owner\'s own picture of the date picker',
  [`${UI}ProgressRing.tsx`]: 'a ring that starts at the top, not an arrow',
})
job('…never the browser\'s own <details>', /<details\b/, [])
job('how far something is: ProgressBar', /role="progressbar"/, [`${UI}ProgressBar.tsx`])
job('the ⋯: RowMenu or MoreButton', /\bMoreHorizontal\b/, [`${UI}RowMenu.tsx`], { 'src/app/shell/BottomTabBar.tsx': 'the tab bar\'s More, a page of its own' })
job('ask for the newest: RefreshButton', /RefreshCw[^/]*animate-spin/, [`${UI}RefreshButton.tsx`], {
  'src/features/games/test-game/page/GamesMore.tsx': 'a line of the ⋯ menu, with its word',
  'src/features/training/components/HevySyncButton.tsx': 'Sync: it asks an outside service and writes what it answers',
})
job('search over a list: ListSearch', /<Search\b[^>]*\babsolute\b/, [`${C}ListBar.tsx`], { 'src/features/recipes/components/FoodSearchField.tsx': 'picks one food, with the scanner and the online search in the field' })
job('filters: FiltersButton', /<SlidersHorizontal\b/, [`${C}ListBar.tsx`], {
  'src/features/notifications/components/NotificationList.tsx': 'one choice only (Type): a FieldSelect (THEME §5)',
  'src/features/recipes/components/QuickGuessCard.tsx': 'a preset that asks its options first, nothing is filtered',
  'src/features/training/components/RoutineModals.tsx': 'opens an exercise\'s set details',
})
job('the order of a list: SortPick', /<ArrowDownUp\b|<ArrowUpDown\b/, [`${C}ListBar.tsx`], {
  'src/features/home/components/CurrencyConverter.tsx': 'swaps the two currencies',
  'src/features/home/components/ruter/RoutesTab.tsx': 'swaps from and to',
})
job('edit: Pencil', /\b(PencilLine|SquarePen|Edit2|Edit3|FilePen)\b/, [], {
  'src/features/items/components/QuickAddLine.tsx': 'opens a new item\'s full screen',
  [`${C}CommandPalette.tsx`]: 'the same, from the search bar',
})
job('Save, Cancel, Delete: FormFooter, never stacked bars', /flex-col-reverse/, [])
job('your rating: StarRating', />★<|text-2xl text-star/, [`${C}StarRating.tsx`])
job('a number with − and +: Stepper', /<Minus\b/, [`${UI}Stepper.tsx`], { 'src/features/devRequests/composer/ComposerFrame.tsx': 'makes the window small' })
job('the phone\'s task row: its geometry only from todo/phoneRow.ts', /--tick-w,/, ['src/features/todo/phoneRow.ts'])
{
  // Every list a task is a row of draws it on a phone (owner, 26.12.2026: "B both"); a board's card keeps its pills.
  const of = f => files.find(([p]) => p === f)?.[1] ?? '', F = 'src/features/'
  const rows = ['todo/components/ToDoItem.tsx', 'daily/components/DayAgendaRows.tsx', 'work/components/WorkListView.tsx', 'projects/components/ProjectTaskRow.tsx']
  const bad = rows.filter(f => !['PHONE_ROW.row', 'PHONE_ROW.tick', 'PHONE_ROW.menu'].every(k => of(F + f).includes(k)) || !/useBreakpoint\(\) === 'phone'/.test(of(F + f)))
  // The ring's colour is the priority there: its word goes with it, in the ring's name and tip.
  const silent = rows.filter(f => f !== 'daily/components/DayAgendaRows.tsx' && !/mark=\{phone \? priorityMark\(task\) : undefined\}/.test(of(F + f)))
  const named = /label=\{mark \? `\$\{label\}, \$\{mark\.word\}` : label\}/.test(of(`${UI}Tick.tsx`)) && /title=\{title \?\? mark\?\.word\}/.test(of(`${UI}Tick.tsx`)) && /mark\?: \{ tone: Tone; word: string \}/.test(of(`${UI}Tick.tsx`))
  if (!bad.length && !silent.length && named && !/PHONE_ROW|compact/.test(of(`${F}work/components/WorkTaskCard.tsx`))) { passed++; console.log('  ✓ the phone\'s task row in every task list, its priority said in words too') }
  else { failed++; console.log('  ✗ the phone\'s task row in every task list, its priority said in words too', JSON.stringify({ bad, silent, named })) }
}

console.log('\nOne way to write it (THEME §11)')
const U = 'src/shared/utils/'
job('a number: num, never the browser\'s own format', /\.toLocaleString\(|Intl\.NumberFormat/, [`${U}number.ts`])
job('a percentage: no space before the sign', /\} %[^\w(]/, [])
job('how long: formatDuration.ts', /\}\s?h \$\{[^}]+\}\s?m/, [`${U}formatDuration.ts`], {
  'src/features/games/gameStats.ts': 'play time rounds down: half a minute is never a whole one',
})
const bus = 'how long until it leaves: minutes are the unit, and past 90 it names the time', spread = 'how far a clock time moves', week = "the week's active minutes, as the guideline counts them (150 min)"
job('minutes: "45m", unless minutes are the unit itself', /[^=]\{[^{}]*\} min\b(?!=|-|imum)/, [], {
  'src/features/home/components/ruter/DeparturesTab.tsx': bus, 'src/features/home/components/ruter/CardTrips.tsx': bus, 'src/features/home/components/ruter/TripCard.tsx': bus,
  'src/features/home/components/ruter/TravelProfileFields.tsx': 'a walk of 400 m', 'src/features/home/api/vehicleRules.ts': 'how late a bus is',
  'src/features/health/components/overview/SleepTimingCard.tsx': spread, 'src/features/health/components/overview/HealthHero.tsx': week, 'src/features/health/components/overview/HeroDetailsActivity.tsx': week,
  'src/features/health/benchmarks/aimGuidance.ts': week, 'src/features/health/benchmarks/healthGuidance.ts': week,
})

console.log('\nThe same words, drawings and room (THEME §5, §11)')
job('how many days: dayWords.ts', /days ago[`'"]|\}d ago|mo ago|'yesterday'|`in \$\{[^}]+\} days?`/, [`${U}dayWords.ts`], {
  'src/features/notifications/notificationKinds.ts': 'copied into push-send word for word (verify-notifications)',
  'src/features/home/briefRules.ts': 'copied into phone-gateway word for word (sync-brief-shared)',
  'src/features/training/coach/coachFormat.ts': 'what the coach model reads, never shown',
})
job('nothing there: "—", never "–"', /(\?\?|\|\||:|\?) '–'|placeholder="–"|<option[^>]*>–<|aria-hidden>–</, [], {
  'src/features/home/articleExtract.ts': 'the dash a news page wrote',
})
job('busy: Spinner', /animate-spin/, ['src/shared/ui/Spinner.tsx'], {
  'src/shared/ui/RefreshButton.tsx': 'its own arrows turn', 'src/features/training/components/HevySyncButton.tsx': 'its own arrows turn', 'src/features/games/test-game/page/GamesMore.tsx': 'its own arrows turn',
  'src/app/shell/PullToRefreshIndicator.tsx': 'the arrow the finger pulls', 'src/shared/components/Toaster.tsx': 'the toast icon',
})
job('one drawing per job: Pencil writes, Clock tells time, Spinner is busy', /\b(PenLine|PencilLine|Clock3|Loader2|LoaderCircle|HelpCircle|Wand2)\b.*from 'lucide-react'/, [], {
  'src/shared/components/Toaster.tsx': 'the toast\'s own icon while it waits',
})
job('a message has no ✓ or emoji of its own', /(successMessage|toast\.\w+\().*(✓|✅|🎮|🎉)|[\w})] ✓[`']/, [])
job('a card: p-4, sm:p-5', /["'`]card(?: @container| flex| relative| hidden)?[^"'`]*(?<![\w:-])p-(2\.5|3|3\.5)(?![\w.])/, [], {
  'src/features/games/test-game/components/scrape/TgScrapeResults.tsx': 'a result is a row of a list',
  'src/features/home/components/GlanceCarousel.tsx': 'Home\'s tile: its picture and dots are placed by this room',
})
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
