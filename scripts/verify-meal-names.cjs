#!/usr/bin/env node
/*
 * Verification — meal names (Diary v2, migration 229), against the real modules through sucrase:
 *
 *   src/features/daily/mealSittings.ts  a meal's sittings and their keys: equal to the Diary's own meal rows
 *                                        (diaryTimeline.buildDiary), and the `claude` function's GENERATED copy
 *                                        (<diary-shared>) equal to the original
 *   src/features/recipes/mealNames.ts    reading the database's rows where they enter (hostile ones), what the owner
 *                                        typed as it is saved, the rename's Undo, Food's sittings under their names
 *   the screens                          Food · Today lists a named meal's foods under its name; one rename popup with
 *                                        Undo; nothing drawn as HTML; no Supabase in a component
 *
 *   Run:  node scripts/verify-meal-names.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { transform } = require('sucrase')
const S = require('../src/features/daily/mealSittings.ts')
const M = require('../src/features/recipes/mealNames.ts')
const { buildDiary } = require('../src/features/diary/diaryTimeline.ts')

let ok = 0, bad = 0
const check = (name, cond, detail) => { if (cond) { ok++; console.log('  ✓', name) } else { bad++; console.log('  ✗', name, detail === undefined ? '' : String(JSON.stringify(detail)).slice(0, 500)) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const DAY = '2026-12-12'
let n = 0
const food = (slot, time, title = 'Food') => ({ id: `m${++n}`, source: 'log', meal_slot: slot, title, calories: 100, protein_g: 1, carbs_g: 1, fat_g: 1, fiber_g: 0, eaten_time: time })
const CASES = [
  [food('dinner', '18:30:00'), food('dinner', '18:32:00'), food('dinner', '18:35:00')],
  [food('snack', '10:30:00'), food('snack', '16:05:00'), food('snack', '11:30:00')],
  [food('snack', '10:00:00'), food('snack', '11:00:00'), food('snack', '12:01:00')],
  [food('breakfast', null), food('breakfast', '07:30:00'), food('lunch', '12:15'), food('lunch', 'garbage')],
  [food('lunch', '23:59:00'), food('lunch', '00:00:00'), food('supplement', '08:05:00')],
  [food('brunch', '10:00:00'), food('dinner', '19:00:00'), food('dinner', '20:00:00'), food('dinner', '21:01:00')],
  [],
]
const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement', 'brunch']
const ours = (meals) => SLOTS.flatMap(slot => S.mealSittings(slot, meals.filter(m => m.meal_slot === slot)).map(s => s.key))
const diarys = (meals) => buildDiary({ day: DAY, meals, workouts: [], watches: [], reading: [], bookTitles: new Map(), tasksDone: [], planned: [], lastPlayed: null }).filter(r => r.kind === 'food').map(r => r.key)

console.log('A meal\'s sittings: one rule with the Diary\'s meal rows')
check('every case: the sittings\' keys are the Diary\'s food rows\' keys (as a set: the Diary orders by time across meals)', CASES.every(c => same([...ours(c)].sort(), [...diarys(c)].sort())), CASES.map(c => [ours(c), diarys(c)]).filter(([a, b]) => !same([...a].sort(), [...b].sort())))
check('three foods 18:30-18:35 are one sitting at 18:30; a gap over an hour starts another (from the last food, so 10:00, 11:00 are one and 12:01 is the next)', same(ours(CASES[0]), ['food:dinner:18:30']) && same(ours(CASES[1]), ['food:snack:10:30', 'food:snack:16:05']) && same(ours(CASES[2]), ['food:snack:10:00', 'food:snack:12:01']))
check('foods with no time are the meal\'s untimed sitting, `food:<slot>`, after the timed ones', same(S.mealSittings('breakfast', CASES[3].filter(m => m.meal_slot === 'breakfast')).map(s => s.key), ['food:breakfast:07:30', 'food:breakfast']))
check('every key a named meal can have fits SITTING_KEY; a supplement or an unknown meal never does', ['food:dinner:18:30', 'food:snack', 'food:breakfast:00:00', 'food:lunch:23:59'].every(k => S.SITTING_KEY.test(k)) && ['food:supplement:08:05', 'food:brunch:10:00', 'food:dinner:24:00', 'food:dinner:8:00', 'training:x', 'food:dinner:18:30 '].every(k => !S.SITTING_KEY.test(k)) && same(S.NAMED_MEAL_SLOTS, ['breakfast', 'lunch', 'dinner', 'snack']))
check('sittingTime is foodLogUtils.eatenTimeLabel\'s rule', [['18:30:00', '18:30'], ['07:05', '07:05'], [null, null], ['', null], ['7:05', null], [undefined, null]].every(([t, want]) => S.sittingTime(t) === want && require('../src/features/recipes/components/foodLogUtils.ts').eatenTimeLabel(t) === want))
check('one rule: the Diary\'s meal rows ARE mealSittings (diaryTimeline calls it; no gap or grouping of its own)', /const sittings = mealSittings\(g\.slot, g\.items\)/.test(code('src/features/diary/diaryTimeline.ts')) && /key: s\.key, kind: 'food'/.test(code('src/features/diary/diaryTimeline.ts')) && !/MEAL_GAP_MINUTES/.test(code('src/features/diary/diaryTimeline.ts')) && S.MEAL_GAP_MINUTES === 60)

const fnSrc = read('supabase/functions/claude/index.ts')
const region = fnSrc.slice(fnSrc.search(/^\/\/ <diary-shared>$/m), fnSrc.search(/^\/\/ <\/diary-shared>$/m))
const C = vm.runInNewContext(`${transform(region, { transforms: ['typescript'] }).code}\n;({ mealSittings, sittingKey, sittingTime, SITTING_KEY, NAMED_MEAL_SLOTS, MEAL_NAME_MAX, MEAL_GAP_MINUTES })`, {})
check('the `claude` function\'s copy (<diary-shared>) equals the original on every case', CASES.every(c => SLOTS.every(slot => same(C.mealSittings(slot, c.filter(m => m.meal_slot === slot)), S.mealSittings(slot, c.filter(m => m.meal_slot === slot))))) && C.SITTING_KEY.source === S.SITTING_KEY.source && same(C.NAMED_MEAL_SLOTS, S.NAMED_MEAL_SLOTS) && C.MEAL_NAME_MAX === S.MEAL_NAME_MAX)
check('the 229 migration\'s patterns are SITTING_KEY\'s (verify-db-meal-names compares them too)', [...read('supabase/migrations/229_meal_names.sql').matchAll(/'(\^food:[^']+\$)'/g)].every(m => m[1] === S.SITTING_KEY.source))

console.log('Reading the names where they enter')
const ROW = { day: DAY, sitting: 'food:dinner:18:30', name: 'Chicken in crème fraîche sauce with rice', source: 'ai', ai_name: 'Chicken in crème fraîche sauce with rice' }
check('a good row reads', same(M.readMealName(ROW), { day: DAY, sitting: 'food:dinner:18:30', name: ROW.name, source: 'ai', aiName: ROW.name }))
for (const [label, over] of [['a bad day', { day: '12.12.2026' }], ['a sitting of another row', { sitting: 'training:x' }], ['a dose\'s sitting', { sitting: 'food:supplement' }], ['an unknown source', { source: 'robot' }], ['an empty name', { name: '  ' }], ['an 81-character name', { name: 'x'.repeat(81) }], ['a name with a zero-width mark', { name: 'Taco\u200bplate' }], ['a name with a line break', { name: 'Taco\nplate' }], ['a number for a name', { name: 5 }]]) {
  check(`a row with ${label} is dropped`, M.readMealName({ ...ROW, ...over }) === null)
}
check('a bad ai_name is read as none (the shown name stands)', M.readMealName({ ...ROW, source: 'owner', name: 'Taco night', ai_name: 'x\u202ey' }).aiName === null)
check('the rows index by day and sitting; not a list reads as none', M.readMealNames([ROW, { ...ROW, sitting: 'food:lunch' }, null]).size === 2 && M.readMealNames([ROW]).get(M.mealNameKey(DAY, 'food:dinner:18:30')).name === ROW.name && M.readMealNames({ x: 1 }).size === 0)
check('what the owner typed is saved as typed: only the spaces around it trimmed (Norwegian kept); empty means the AI\'s name again', M.typedMealName('  Kyllinggryte med ris ') === 'Kyllinggryte med ris' && M.typedMealName('   ') === '' && M.typedMealName('Æ'.repeat(80)) === 'Æ'.repeat(80))
check('…a name that cannot be saved is refused before it is sent: over 80 characters, a line break, a tab, an invisible mark', [ 'x'.repeat(81), 'a\nb', 'a\tb', 'a\u200bb', 'a\u202eb'].every(t => M.typedMealName(t) === null))
{
  // The guardian's list (14.12.2026): every mark that draws nothing, in one client constant and in 229's four checks.
  const { HIDDEN_MARKS } = require('../src/shared/utils/hiddenMarks.ts')
  const marks = ['\u00ad', '\u061c', '\u200b', '\u200e', '\u2028', '\u2029', '\u202a', '\u202e', '\u2060', '\u2061', '\u2064', '\u2066', '\u2069', '\ufeff', '\u0007', '\u009f']
  check('every hidden mark (soft hyphen, Arabic letter mark, zero-width, line and paragraph separators, word joiner, invisible operators, direction marks, BOM, controls) is refused: by the one constant, in a typed name, a stored name and a placed text',
    marks.every(c => HIDDEN_MARKS.test(`Taco${c}night`) && M.typedMealName(`Taco${c}night`) === null && M.readMealName({ ...ROW, name: `Taco${c}night` }) === null && require('../src/features/diary/dayStoryRules.ts').readPlacements([{ row: 'sleep', text: `a${c}b` }]).length === 0)
      && !HIDDEN_MARKS.test('Crème fraîche, æøå & rice') && M.typedMealName('Kylling med ris') === 'Kylling med ris', marks.filter(c => M.typedMealName(`a${c}b`) !== null).map(c => c.codePointAt(0).toString(16)))
  const sqlClasses = [...read('supabase/migrations/229_meal_names.sql').matchAll(/'\[\[:cntrl:\]([^']*)\]'/g)].map(m => m[1])
  const client = HIDDEN_MARKS.source.replace(/^\[\\u0000-\\u001f\\u007f-\\u009f/, '').replace(/\]$/, '')
  check('229\'s four checks refuse the same marks as the client constant (the controls are [[:cntrl:]] there)', sqlClasses.length === 4 && sqlClasses.every(c => c === client) && /mealNames\.ts/.test('mealNames.ts') && /HIDDEN_MARKS/.test(read('src/features/recipes/mealNames.ts')) && /HIDDEN_MARKS/.test(read('src/features/diary/dayStoryRules.ts')), [sqlClasses, client])
}
check('the rename\'s answer (the name before) is read where it enters; Undo sends the owner\'s name before, else "" (the AI\'s again, or none)', same(M.readNameBefore({ name: 'Taco', source: 'owner' }), { name: 'Taco', source: 'owner' }) && M.readNameBefore(null) === null && M.readNameBefore({ name: 'x', source: 'robot' }) === null
  && M.undoNameOf({ name: 'Taco', source: 'owner' }) === 'Taco' && M.undoNameOf({ name: 'AI name', source: 'ai' }) === '' && M.undoNameOf(null) === '')

console.log('Food · Today: a named meal lists its foods under its name')
const names = M.readMealNames([ROW])
const dinner = [food('dinner', '18:30:00', 'Chicken'), food('dinner', '18:35:00', 'Rice'), food('dinner', '21:00:00', 'Late bite'), { ...food('dinner', null, 'Planned soup'), source: 'plan' }]
const ss = M.slotSittings(DAY, 'dinner', dinner, names)
check('the sittings with their names, the planned rows apart (a plan has no sitting)', ss && same(ss.sittings.map(s => [s.key, s.name?.name ?? null, s.items.map(i => i.title)]), [['food:dinner:18:30', ROW.name, ['Chicken', 'Rice']], ['food:dinner:21:00', null, ['Late bite']]]) && same(ss.planned.map(p => p.title), ['Planned soup']), ss)
check('every eaten sitting has its line, named or not (the owner can name a meal before the AI does: owner-critic, 14.12.2026); a meal with nothing eaten and Supplement are listed as before (null)',
  M.slotSittings(DAY, 'lunch', [food('lunch', '12:00:00')], names)?.sittings[0].name === null && M.slotSittings(DAY, 'dinner', dinner, new Map()).sittings.length === 2
    && M.slotSittings(DAY, 'supplement', [food('supplement', '08:00:00')], M.readMealNames([{ ...ROW, sitting: 'food:snack' }])) === null && M.slotSittings(DAY, 'dinner', [{ ...food('dinner', null, 'Soup'), source: 'plan' }], names) === null)
check('a name that only repeats its foods is no name (one food named after itself, or the foods as listed; case and spacing ignored), in Food and the Diary', M.repeatsFoods('apple', ['Apple']) && M.repeatsFoods('Oatmeal,  coffee', ['Oatmeal', 'Coffee']) && !M.repeatsFoods('Apple pie', ['Apple'])
  && M.slotSittings(DAY, 'snack', [food('snack', '15:00:00', 'Apple · 150 g')], M.readMealNames([{ ...ROW, sitting: 'food:snack:15:00', name: 'Apple' }])).sittings[0].name === null)
check('…on Food such a sitting still has its line, as "No name" with the pen, so it can be named there (every way in)', /<li><MealNameLine day=\{date\} sitting=\{s\.key\}[^\n]*?name=\{s\.name\}/.test(code('src/features/recipes/components/FoodTodayTab.tsx')) && !/showLine/.test(code('src/features/recipes/components/FoodTodayTab.tsx')) && /'No name'|>No name</.test(code('src/features/recipes/components/MealNameLine.tsx')))
const tab = code('src/features/recipes/components/FoodTodayTab.tsx'), line = code('src/features/recipes/components/MealNameLine.tsx'), hook = code('src/features/recipes/hooks/useMealNames.ts')
check('Food · Today reads the day\'s names and lists each named sitting under MealNameLine, its foods beneath, then the planned rows; else the rows as before',
  /const mealNames = useMealNames\(date, date\)/.test(tab) && /const named = slotSittings\(date, slot, meals, mealNames\)/.test(tab) && /<MealNameLine day=\{date\} sitting=\{s\.key\}/.test(tab) && /\{rows\(s\.items\)\}/.test(tab) && /\{rows\(named\.planned\)\}/.test(tab) && /\) : rows\(meals\)\}/.test(tab))
check('the name is plain text cut with Truncate, ✨ marks the AI\'s, and the rename is one popup (ModalShell) with "AI’s name" to put the AI\'s back', /<Truncate className="font-medium text-fg">\{shown\}<\/Truncate>/.test(line) && /name\?\.source === 'ai' && <Sparkles aria-label="Named by AI"/.test(line) && /<ModalShell /.test(line) && /AI’s name<\/Button>/.test(line) && !/dangerouslySetInnerHTML|innerHTML|href=/.test(line))
check('a rename is one action with Undo (useMutationWithFeedback, its own toast), sent through the RPC only; no component imports Supabase',
  /export function useRenameMeal\(\)/.test(hook) && /toast\.undo\(msg, \(\) => putBack\.mutate\(\{ day: v\.day, sitting: v\.sitting, name: undoNameOf\(before\) \}\)\)/.test(hook) && /invalidates: \['mealNames'\]/.test(hook)
    && /supabase\.rpc\('meal_name_set'/.test(read('src/features/recipes/api/mealNamesApi.ts')) && !/from\('meal_names'\)\.(insert|update|upsert|delete)/.test(read('src/features/recipes/api/mealNamesApi.ts')) && ![tab, line].some(t => /integrations\/supabase/.test(t)))
check('useMealNames(from, to) answers a map by mealNameKey(day, sitting), empty while loading, on a failed read and before 229', /export function useMealNames\(from: string, to: string, enabled = true\): MealNameIndex/.test(hook) && /return q\.data \?\? EMPTY/.test(hook) && /if \(isMissing\(error\)\) return new Map\(\)/.test(read('src/features/recipes/api/mealNamesApi.ts')))
check('the names\' query keys live under their own root', /mealNames: \{\s*all: \['meal-names'\] as const,\s*range: \(from: string, to: string\) => \['meal-names', from, to\] as const/.test(read('src/shared/query/keys.ts')) && /mealNames: \[qk\.mealNames\.all\]/.test(read('src/shared/query/invalidate.ts')))

console.log('The Diary\'s rows: the meal names and the owner\'s words placed (Diary v2 wiring)')
{
  const { withDayAi } = require('../src/features/diary/diaryAi.ts')
  const R = require('../src/features/diary/dayStoryRules.ts')
  const day = DAY
  const rows = buildDiary({ day, meals: [food('dinner', '18:30:00', 'Chicken breast, cooked (kyllingfilet)'), food('dinner', '18:35:00', 'White rice'), food('lunch', '12:00:00', 'Soup')], workouts: [{ id: 'w1', title: 'Lower A', start_time: '2026-12-12T16:30:00Z', minutes: 58 }], watches: [], reading: [], bookTitles: new Map(), tasksDone: [], planned: [], lastPlayed: null })
  const names = M.readMealNames([ROW, { ...ROW, sitting: 'food:lunch:12:00', name: 'Suppe med brød', source: 'owner', ai_name: 'Soup with bread' }])
  const placed = R.placementsByRow({ placements: R.readPlacements([{ row: 'training:w1', text: 'gym was hard' }, { row: 'training:w1', text: 'new best!' }, { row: 'food:dinner:18:30', text: 'mixed the crème fraîche in' }, { row: 'nothing:here', text: 'lost' }]) })
  const out = withDayAi(rows, day, names, placed)
  const dinner = out.find(r => r.key === 'food:dinner:18:30'), lunch = out.find(r => r.key === 'food:lunch:12:00'), gym = out.find(r => r.key === 'training:w1')
  check('a named meal\'s row: the name as its title (✨ for the AI\'s; the owner\'s as typed, no mark), the foods it had under it, the kcal kept; it opens its name\'s popup',
    dinner.title === ROW.name && dinner.aiNamed === true && dinner.sub === 'Dinner · Chicken breast, cooked (kyllingfilet), White rice' && dinner.detail === rows.find(r => r.key === dinner.key).detail
      && lunch.title === 'Suppe med brød' && lunch.aiNamed === false && dinner.open.kind === 'meal-name' && dinner.open.sitting === 'food:dinner:18:30' && dinner.open.name.name === ROW.name, [dinner, lunch])
  check('the owner\'s words go on their rows as typed, after each other (withNote); a key with no row shows nothing; other rows unchanged', gym.note === 'gym was hard\nnew best!' && dinner.note === 'mixed the crème fraîche in' && out.length === rows.length && !out.some(r => (r.note ?? '').includes('lost')) && gym.title === rows.find(r => r.key === 'training:w1').title)
  const plain = withDayAi(rows, day, new Map(), new Map())
  const same = withDayAi(rows, day, M.readMealNames([{ ...ROW, sitting: 'food:lunch:12:00', name: 'soup', source: 'ai', ai_name: 'soup' }]), new Map()).find(r => r.key === 'food:lunch:12:00')
  check('a name that only repeats the row\'s foods leaves the row as it was (no ✨, no second line)', same.title === rows.find(r => r.key === 'food:lunch:12:00').title && !same.sub && !same.aiNamed)
  check('with no names and no placements the rows are as before, but a meal row opens "Name the meal"', plain.every((r, i) => r.title === rows[i].title && !r.sub && !r.note) && plain.filter(r => r.kind === 'food').every(r => r.open?.kind === 'meal-name' && r.open.name === null))
  const list = code('src/features/diary/components/HappenedList.tsx'), dd = code('src/features/diary/hooks/useDiaryDay.ts'), view = code('src/features/diary/components/DiaryView.tsx')
  check('the Diary wires it: the day\'s names (the names\' own read, mealNamesQuery(day, day) — the list waits for its answer) and the day\'s placements into withDayAi; the list draws ✨, the foods line, and opens the one rename popup (MealNameSheet)',
    /const namesQ = useQuery\(mealNamesQuery\(day, day\)\)\s+const mealNames = namesQ\.data \?\? NO_NAMES/.test(dd) && /placementsByRow\(story\.data\?\.story\)/.test(dd) && /withDayAi\(buildDiary\(input\), day, mealNames, placed\)/.test(dd)
      && /r\.aiNamed && <Sparkles aria-label="Named by AI"/.test(list) && /r\.sub && <Truncate lines=\{2\}/.test(list) && /case 'meal-name': return setNaming\(o\)/.test(list) && /<MealNameSheet day=\{naming\.day\}/.test(list)
      && /sub: r\.sub, aiNamed: r\.aiNamed/.test(view))
}

console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
