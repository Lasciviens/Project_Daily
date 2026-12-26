#!/usr/bin/env node
/* Verification — a food log, water and a supplement dose that wait on the device (shared/outbox): what each `read` lets through,
 * that the same tap sent twice is stored once, that a late one has the tap's time, and what the screen shows until then.
 *   src/features/recipes/hooks/keptFoodLog.ts · daily/hooks/keptWater.ts · supplements/hooks/keptDoses.ts
 * The real modules, on a recording stand-in for Supabase. Run: node scripts/verify-outbox-food.cjs */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const Module = require('module')
const calls = []
let answer = () => ({ data: null, error: null })
const supabase = {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'the-owner' } } } }) },
  rpc: async (name, args) => { calls.push({ op: name, row: args }); return answer(name, args) },
  from: table => {
    let row
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (res, rej) => Promise.resolve(answer(table, row)).then(res, rej)
      : (...a) => { if (k === 'insert' || k === 'upsert') { row = a[0]; calls.push({ op: `${k} ${table}`, row }) } return q }) })
    return q
  },
}
const load = Module._load
Module._load = function (id) {
  if (/integrations\/supabase\/client$/.test(id)) return { supabase }
  if (/security\/supabaseClient$/.test(id)) return { supabase }
  if (/app\/store$/.test(id)) return { toast: {}, useCalendarStore: {} }
  return load.apply(this, arguments)
}
const { QueryClient } = require('@tanstack/react-query')
const { keptFoodLog } = require('../src/features/recipes/hooks/keptFoodLog')
const { keptWater, WATER_MAX_ML } = require('../src/features/daily/hooks/keptWater')
const { dosesTap, keptSkip, keptTake, keptUnskip } = require('../src/features/supplements/hooks/keptDoses')
const { KEPT_WRITES } = require('../src/app/keptWrites')
const { tapIds } = require('../src/shared/outbox/rules')
const { qk } = require('../src/shared/query')
const { itemsToEntries } = require('../src/features/recipes/foodBasket')
const { recentToEntry } = require('../src/features/recipes/api/foodLogApi')
const { eatenTotals } = require('../src/features/recipes/foodIngredients')
const { dosesOn, localNow } = require('../src/features/supplements/supplementDoses')
const { localDayOf } = require('../src/shared/utils/dateUtils')

let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`) } }
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v)
/** As the device gives it back. */
const kept = v => structuredClone(v)

const U = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const HOURS = 3_600_000
const tapAt = ms => ({ id: U(500), at: new Date(ms).toISOString() })
const now = () => tapAt(Date.now()), late = () => tapAt(Date.now() - 2 * HOURS)
const DAY = '2026-12-26'
const rice = { id: U(1), name: 'Rice, cooked', unit: 'g', serving_grams: 150, calories: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4, sugar_g: 0.1 }
const soup = { id: U(2), title: 'Red lentil soup', servings: 4, serving_label: 'bowl', calories: 298, protein_g: 15, carbs_g: 40, fat_g: 7, fiber_g: null, sugar_g: 5, ingredients: [] }
const basket = itemsToEntries([{ ingredient: rice, grams: 200 }, { kind: 'recipe', recipe: soup, servings: 1.5 }], { date: DAY, slot: 'lunch', groupId: U(9) })
const guess = { entries: [{ date: DAY, meal_slot: 'snack', custom_title: 'Beer ×2', calories: 430, protein_g: 3, carbs_g: 30, fat_g: 0, sugar_g: 0 }], what: 'Beer ×2 · 430 kcal', name: 'Beer ×2' }
const dose = (o = {}) => ({ key: 'k', scheduleId: U(20), date: DAY, time: '08:00', title: 'Creatine', label: '5 g', status: 'due', entryId: null, takenAt: null, ...o })

;(async () => {
  console.log('\n1 · What the device gives back')
  {
    const log = { entries: basket, what: 'Rice, cooked + Red lentil soup' }
    check('a basket, a recent food, a picked time and a guess are read back as they were logged', [
      log, guess, { ...log, entries: basket.map(e => ({ ...e, eaten_time: '07:05' })) },
      { entries: [recentToEntry({ library_ingredient_id: null, recipe_id: soup.id, custom_title: null, quantity: 1, unit: 'serving', calories: 298, protein_g: null, carbs_g: 40, fat_g: 7, fiber_g: null, sugar_g: 5 }, DAY, 'dinner')], what: 'x' },
    ].every(v => same(keptFoodLog.read(kept(v)), v)))
    const row = over => keptFoodLog.read(kept({ ...log, entries: [{ ...basket[0], ...over }] }))
    check('a row with a column of its own is refused: whose it is, its id, its status, its times, a dose', ['user_id', 'id', 'status', 'created_at', 'updated_at', 'supplement_schedule_id', 'dose_time', 'notes'].every(k => row({ [k]: U(3) }) === null))
    check('…and so is a made-up id, meal, day, time, number or text', [
      { library_ingredient_id: 'x' }, { recipe_id: "'; drop" }, { meal_group_id: 7 }, { meal_slot: 'brunch' }, { meal_slot: undefined }, { date: '26.12.2026' }, { date: undefined }, { eaten_time: '24:00' }, { eaten_time: '7:05' },
      { calories: -1 }, { calories: Infinity }, { calories: NaN }, { quantity: '200' }, { quantity: 1e9 }, { custom_title: {} }, { custom_title: 'x'.repeat(1001) }, { unit: 5 },
    ].every(o => row(o) === null))
    check('a log is 1 to 60 rows with its name, and nothing else', [null, [], 'x', { ...log, entries: [] }, { ...log, entries: Array(61).fill(basket[0]) }, { ...log, entries: basket[0] }, { entries: basket }, { ...log, what: 3 }, { ...log, table: 'tasks' }].every(v => keptFoodLog.read(v) === null)
      && keptFoodLog.read({ ...log, entries: Array(60).fill(basket[0]) }) !== null)

    check('water is a day and a whole amount up to what the card takes', same(keptWater.read({ date: DAY, ml: WATER_MAX_ML }), { date: DAY, ml: WATER_MAX_ML })
      && [{ date: DAY, ml: 0 }, { date: DAY, ml: -250 }, { date: DAY, ml: 1.5 }, { date: DAY, ml: WATER_MAX_ML + 1 }, { date: DAY, ml: '250' }, { date: 'today', ml: 250 }, { date: DAY, ml: 250, user_id: U(1) }, { date: DAY, ml: 250, logged_at: '2020-01-01' }, null].every(v => keptWater.read(v) === null))

    const three = dosesTap([dose(), dose({ time: '20:00' }), dose({ scheduleId: U(21) })], '07:40')
    check('doses are read back: which ones, what they are called, the picked time', same(keptTake.read(kept(three)), three) && Object.keys(three.doses[0]).join() === 'scheduleId,date,time,title,label')
    const one = o => keptTake.read(kept({ id: 'x', doses: [{ scheduleId: U(20), date: DAY, time: '08:00', title: 'Creatine', label: '5 g', ...o }] }))
    check('…and nothing made up', one({}) !== null && [{ scheduleId: 'x' }, { date: '2026-13-01' }, { time: '8:00' }, { time: '08:00:00' }, { title: 1 }, { p_user_id: U(1) }].every(o => one(o) === null)
      && [{ id: 'x', doses: [] }, { id: 'x', doses: Array(61).fill(three.doses[0]) }, { ...three, at: '25:00' }, { ...three, at: null }, { ...three, p_user_id: U(1) }].every(v => keptTake.read(v) === null))
    check('what a dose tap is about is worked out again, never read', one({}).id === `${U(20)}|${DAY}|08:00`)
    check('a skip has no picked time', [keptSkip, keptUnskip].every(w => w.read(three) === null && w.read(dosesTap([dose()])) !== null))
    const mine = [keptFoodLog, keptWater, keptTake, keptSkip, keptUnskip]
    const listed = await Promise.all(mine.map(w => KEPT_WRITES[w.name]?.()))
    check('each is listed under its own name', mine.every((w, i) => listed[i] === w))
  }

  console.log('\n2 · Sent once, with the time of the tap')
  {
    const sent = async (w, v, tap) => { calls.length = 0; const a = await w.send(v, tap); return { a, rows: calls.map(c => c.row).flat() } }
    const taken = table => (t, row) => (row ? { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` } } : { data: null, error: null })
    answer = (_t, rows) => ({ data: rows?.map?.(r => ({ id: r.id })), error: null })
    const log = { entries: basket, what: 'x' }, t = late(), ids = tapIds(t, 2)
    let r = await sent(keptFoodLog, log, t)
    check('a log\'s rows have the tap\'s ids and answer them', same(r.rows.map(x => x.id), ids) && same(r.a, ids))
    check('sent late, they are made at the tap (181 takes the eaten time from that)', r.rows.every(x => x.created_at === t.at && x.status === 'eaten' && x.user_id === 'the-owner'))
    r = await sent(keptFoodLog, log, now())
    check('sent at once, the database\'s own time stays', r.rows.length === 2 && r.rows.every(x => !('created_at' in x)))
    answer = taken('food_log_entries')
    r = await sent(keptFoodLog, log, t)
    check('the same tap again is stored already: the same ids, no error', same(r.a, ids) && r.rows.length === 2)
    answer = taken('food_log_entries_supplement_dose')
    check('any other clash is the database\'s no', await keptFoodLog.send(log, t).then(() => false, e => e.code === '23505'))
    let n = 0
    answer = (_t, rows) => (n++ === 0 ? { data: null, error: { code: '42703', message: 'column "eaten_time" does not exist' } } : { data: rows.map(x => ({ id: x.id })), error: null })
    r = await sent(keptFoodLog, log, t)
    check('a retry without a missing column keeps the ids and the time', same(r.a, ids) && r.rows.slice(-2).every((x, i) => x.id === ids[i] && x.created_at === t.at))

    answer = () => ({ data: null, error: null })
    r = await sent(keptWater, { date: DAY, ml: 250 }, t)
    check('water has the tap\'s id, and its time when late', same(r.rows, [{ id: t.id, date: DAY, amount_ml: 250, logged_at: t.at }]) && r.a === t.id)
    check('…the database\'s own when not', !('logged_at' in (await sent(keptWater, { date: DAY, ml: 250 }, now())).rows[0]))
    answer = taken('water_log_entries')
    check('…and the same tap again is stored already', (await sent(keptWater, { date: DAY, ml: 250 }, t)).a === t.id)

    answer = () => ({ data: { entry_id: U(77), already: false }, error: null })
    const at = async (d, tap, picked) => (await sent(keptTake, dosesTap([d], picked), tap)).rows[0].p_taken_at
    const n1 = now(), today = localDayOf(n1.at), lateDay = localDayOf(t.at)
    check('today\'s dose taken now is the database\'s now', await at(dose({ date: today }), n1) === null)
    check('…sent late, it was taken at the tap', await at(dose({ date: lateDay }), t) === t.at)
    check('a dose of another day is taken at its own time, a picked time on the dose\'s day, whenever it is sent', await at(dose({ date: '2026-12-01' }), t) === '2026-12-01T07:00:00.000Z'
      && await at(dose({ date: '2026-12-01' }), t, '09:30') === '2026-12-01T08:30:00.000Z' && await at(dose({ date: lateDay }), t, '00:05') === new Date(`${lateDay}T00:05:00`).toISOString())
    answer = () => ({ data: null, error: null })
    check('a skip is stored at the tap, its undo as nothing', (await sent(keptSkip, dosesTap([dose()]), t)).rows[0].skipped_at === t.at && (await sent(keptUnskip, dosesTap([dose()]), t)).rows[0].skipped_at === null)
  }

  console.log('\n3 · Shown until then, once')
  {
    const qc = new QueryClient()
    const line = (id, slot, kcal) => ({ id, meal_slot: slot, title: id, source: 'log', calories: kcal, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0 })
    const dayKey = qk.mealPlan.dayNutrition(DAY), week = qk.foodLog.range('2026-12-20', DAY), past = qk.foodLog.range('2026-12-01', '2026-12-07')
    qc.setQueryData(dayKey, { meals: [line('b', 'breakfast', 100), line('d', 'dinner', 300)], calories: 400 })
    qc.setQueryData(week, []); qc.setQueryData(past, [])
    qc.setQueryData(qk.ingredients.all, [rice]); qc.setQueryData(qk.recipes.all, [soup])
    const tap = tapAt(Date.parse('2026-12-26T12:40:00+01:00')), [first, second] = tapIds(tap, 2), log = { entries: basket, what: 'Rice, cooked + Red lentil soup' }
    keptFoodLog.show(qc, log, tap); keptFoodLog.show(qc, log, tap)
    const day = qc.getQueryData(dayKey)
    check('a log is in the day once, among its meal, by the names of the foods', same(day.meals.map(m => m.id), ['b', first, second, 'd']) && day.meals[1].title === 'Rice, cooked · 200 g' && day.meals[2].title === 'Red lentil soup · 1½ bowls', day.meals.map(m => m.title))
    check('…counted in the day\'s totals, with the time of the tap', eatenTotals(day.meals).calories === 100 + 300 + 260 + 447 && day.meals[1].eaten_time === '12:40' && day.meals[1].meal_group_id === U(9), eatenTotals(day.meals))
    check('…and in every range that holds the day, no other', same(qc.getQueryData(week).map(r => [r.id, r.title]), [[first, 'Rice, cooked'], [second, 'Red lentil soup']]) && qc.getQueryData(past).length === 0)
    keptFoodLog.show(qc, { ...guess, entries: guess.entries.map(e => ({ ...e, date: '2026-12-24' })) }, tap)
    check('a day that is not held stays unread', qc.getQueryData(qk.mealPlan.dayNutrition('2026-12-24')) === undefined)

    const water = qk.water.day(DAY), w = { date: DAY, ml: 250 }, amounts = () => qc.getQueryData(water)
    qc.setQueryData(water, [{ id: 'a', ml: 400 }])
    keptWater.show(qc, w, tap); keptWater.show(qc, w, tap)
    check('water is in the day once, marked as not stored', same(amounts(), [{ id: 'a', ml: 400 }, { id: tap.id, ml: 250, tap: true }]), amounts())
    keptWater.after(qc, tap.id, w)
    check('…and is an amount like the others once it is', same(amounts(), [{ id: 'a', ml: 400 }, { id: tap.id, ml: 250 }]))
    qc.setQueryData(water, [{ id: tap.id, ml: 250 }]); keptWater.show(qc, w, tap)
    check('stored but the answer lost: a new read has it, and it is not added again', amounts().length === 1)

    const facts = qk.supplements.facts(DAY, DAY), schedule = { id: U(20), title: 'Creatine', dose_amount: 5, dose_unit: 'g', times: ['08:00:00', '20:00:00'], repeat_kind: 'weekly', days_of_week: [0, 1, 2, 3, 4, 5, 6], repeat_interval: null, repeat_unit: null, repeat_dates: null, effective_from: '2026-12-01', except_dates: [], ends_on: null, paused_from: null, paused_until: null }
    const doses = () => dosesOn([schedule], DAY, qc.getQueryData(facts), localNow(Date.parse('2026-12-26T21:00:00+01:00')))
    qc.setQueryData(facts, { taken: [], states: [] })
    const morning = dosesTap([doses()[0]]), evening = dosesTap([doses()[1]])
    keptTake.show(qc, morning, tap); keptTake.show(qc, morning, tap)
    check('a taken dose is taken once, at the tap\'s time', qc.getQueryData(facts).taken.length === 1 && doses()[0].status === 'taken' && doses()[0].takenAt === tap.at)
    keptSkip.show(qc, evening, tap); keptSkip.show(qc, evening, tap)
    check('a skipped one is skipped', doses()[1].status === 'skipped' && qc.getQueryData(facts).states.length === 1)
    const before = qc.getQueryState(facts).dataUpdateCount
    keptTake.show(qc, morning, tap); keptSkip.show(qc, evening, tap); keptWater.show(qc, w, tap); keptFoodLog.show(qc, log, tap)
    check('what is shown already is not written again', qc.getQueryState(facts).dataUpdateCount === before)
    keptUnskip.show(qc, evening, tap)
    check('…and not skipped again', doses()[1].status === 'due')
    keptTake.after(qc, [{ line: { id: U(77), supplement_schedule_id: U(20), date: DAY, dose_time: '08:00', created_at: tap.at }, fresh: true }], morning)
    check('the stored line takes the shown one\'s place', same(qc.getQueryData(facts).taken.map(l => l.id), [U(77)]) && doses()[0].entryId === U(77))
  }

  console.log('\n· A row deleted on another device meanwhile (food and shopping: the activity log knows it)')
  {
    const shop = require('../src/features/shop/keptShopWrites'), { deletedSince } = require('../src/shared/utils/deletedRows')
    const keptAdd = Object.values(shop).find(w => w?.name === 'shop_quick_add'), asked = [], was = supabase.from
    // What the log and the table answer; the insert says it stored.
    const world = (log, there) => { calls.length = 0; asked.length = 0; supabase.from = table => { asked.push(table); return was(table) }; answer = (table, row) => (row ? { data: [].concat(row).map(r => ({ id: r.id, title: 'x' })), error: null } : { data: table === 'audit_logs' ? log : there, error: null }) }
    const inserts = () => calls.filter(c => /^insert/.test(c.op)).length
    const tried = { ...late(), tried: true, userId: 'the-owner' }, food = keptFoodLog.read(kept(guess)), milk = keptAdd.read(kept({ title: 'Milk', store: '', noRush: false }))
    const send = (w, input, tap) => w.send(input, tap).then(() => 'sent', e => e.message)
    for (const [name, w, input, table] of [['food', keptFoodLog, food, 'food_log_entries'], ['shopping', keptAdd, milk, 'shop_items']]) {
      check(`${name}: the input of the test reads`, !!input)
      world([{ row_id: 'x' }], []); check(`${name}: stored by the first try and deleted since: it stays deleted, and that is said`, /deleted since your tap/.test(await send(w, input, tried)) && inserts() === 0 && asked.includes(table))
      world([{ row_id: 'x' }], [{ id: 'x' }]); check(`${name}: …deleted and put back by an Undo: it goes on as before`, !/deleted since/.test(await send(w, input, tried)) && inserts() === 1)
      world([], []); check(`${name}: never stored: it is sent`, !/deleted since/.test(await send(w, input, tried)) && inserts() === 1)
      world([{ row_id: 'x' }], []); check(`${name}: a tap on its first try asks nothing`, !/deleted since/.test(await send(w, input, late())) && !asked.includes('audit_logs') && inserts() === 1)
    }
    answer = () => ({ data: null, error: { message: 'TypeError: Failed to fetch' } }); check('no answer to that question: the tap goes on waiting', await deletedSince('shop_items', ['x']).then(() => false, e => /Failed to fetch/.test(e.message)))
    supabase.from = was
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
