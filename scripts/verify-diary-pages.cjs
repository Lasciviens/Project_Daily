// Checks the diary's long reads (Food's "Last N days", the 90-day usage counts, Insights / Meal plan ranges, the recent
// foods and the goal report's totals): the pages after the first are asked at once, two of them in parts of 14 days, and
// every read still gives exactly the rows, the order and the numbers of the loop it replaced (one page after another,
// every column). Runs the real
// api modules against the harness's PostgREST copy and a made-up diary.
//   node scripts/verify-diary-pages.cjs
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { RELATIONS } = require('./harness/seed.cjs')

let n = 0
const check = (name, ok, extra = '') => { assert.ok(ok, `${name} ${extra}`); n++ }
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true } catch { return false } }
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const OWNER = '00000000-0000-4000-8000-000000000001'
const TODAY = '2026-12-23'
const day = back => new Date(Date.parse(`${TODAY}T12:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10)
const id = (kind, i) => `${kind}-${String(i).padStart(4, '0')}-4000-8000-000000000000`
const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement']

// ── A made-up diary ──────────────────────────────────────────────────────────

let seed = 7
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const tenth = v => Math.round(v * 10) / 10

const library = Array.from({ length: 12 }, (_, i) => ({ id: id('f00d0000', i), name: `Food ${i}`, unit: i % 5 ? 'g' : 'ml', calories: 100 + i, protein_g: 5 + i, carbs_g: 10, fat_g: 3 }))
const recipes = Array.from({ length: 5 }, (_, i) => ({ id: id('4ec19e00', i), title: `Recipe ${i}`, servings: 4, batch_started_at: i ? null : `${day(3)}T10:00:00+00:00`, batch_servings: 60 }))

/** `count` eaten rows spread over the last `span` days, with planned rows between them; many share a created_at. */
function makeDiary(count, span) {
  const rows = []
  const push = (i, over) => {
    const back = span - 1 - Math.floor((i / count) * span)
    const kind = rnd()
    rows.push({
      id: id(Math.floor(rnd() * 0xffffffff).toString(16).padStart(8, '0'), i), user_id: OWNER, date: day(back), meal_slot: SLOTS[Math.floor(rnd() * 5)], status: 'eaten',
      library_ingredient_id: kind < 0.7 ? library[Math.floor(rnd() * 12)].id : null, recipe_id: kind >= 0.7 && kind < 0.85 ? recipes[Math.floor(rnd() * 5)].id : null,
      custom_title: kind >= 0.85 ? ['Kebab', 'kebab', 'Ice cream'][Math.floor(rnd() * 3)] : null,
      quantity: tenth(rnd() * 200), unit: 'g', calories: rnd() < 0.05 ? null : tenth(rnd() * 200), protein_g: tenth(rnd() * 20), carbs_g: tenth(rnd() * 20), fat_g: tenth(rnd() * 9),
      fiber_g: tenth(rnd() * 3), sugar_g: rnd() < 0.2 ? null : tenth(rnd() * 5), meal_group_id: null, eaten_time: '12:00:00',
      // Six rows a moment (a dish is logged at once): the order needs `id` to be total. Every 40th was logged days later.
      created_at: `${day(i % 40 ? back : Math.max(0, back - 5))}T10:00:${String(Math.floor(i / 6) % 60).padStart(2, '0')}+00:00`, ...over,
    })
  }
  for (let i = 0; i < count; i++) { push(i); if (i % 9 === 0) push(i, { status: 'planned', calories: 9999 }) }
  return rows.sort(() => rnd() - 0.5) // the table keeps no order of its own
}

// ── The stand-in database ────────────────────────────────────────────────────

const store = new Store({ tables: { recipe_ingredient_library: library, recipes, food_recent_hidden: [] }, relations: RELATIONS, ownerId: OWNER, log: () => {}, defaults: {} })
let calls = []
let turn = 0
let breaks = null // a test's own failure: (address) => body | null
let noCount = false
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const address = decodeURIComponent(url.pathname.replace('/rest/v1/', '') + url.search)
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  // `round`: how many answers had come back when this was asked — reads asked side by side share it.
  calls.push({ address, round: turn, counted: /count=exact/.test(headers.prefer || '') })
  await new Promise(r => setTimeout(r, 1))
  turn++
  const broken = breaks && breaks(address)
  if (broken) return new Response(JSON.stringify(broken), { status: 400, headers: { 'content-type': 'application/json' } })
  const res = handleRest(store, { method: init.method || 'GET', url, headers, body: null }, {})
  const out = { ...res.headers }
  if (noCount) delete out['content-range']
  return new Response(res.body, { status: res.status, headers: out })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })
const load = Module._load
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase }
  return load.apply(this, arguments)
}
const api = require('../src/features/recipes/api/foodLogApi.ts')
const windowApi = require('../src/features/recipes/api/foodWindowApi.ts')
const { fetchEatenDiaryRows } = require('../src/features/health/goal/diaryTotalsApi.ts')
const { summarizePeriod, PERIOD_DAYS } = require('../src/features/recipes/weeklyNutrition.ts')
const { buildUsage } = require('../src/features/recipes/foodLibraryModel.ts')
const { buildFoodInsights } = require('../src/features/recipes/foodInsights.ts')
const { mostUsedIngredients } = require('../src/features/recipes/foodIngredients.ts')
const { batchState } = require('../src/features/recipes/foodAmount.ts')
Module._load = load

/** The loop as it was: 1,000 rows at a time, the next page asked when the last one is in. */
async function oneAfterAnother(build) {
  const data = []
  for (let offset = 0; ; offset += 1000) {
    const { data: page, error } = await build().range(offset, offset + 999)
    if (error) throw error
    data.push(...page)
    if (page.length < 1000) return data
  }
}
const oldRange = async (from, to, eatenOnly = true) => (await oneAfterAnother(() => {
  const q = supabase.from('food_log_entries').select('*, ingredient:recipe_ingredient_library(name), recipe:recipes(title)').gte('date', from).lte('date', to)
  return (eatenOnly ? q.eq('status', 'eaten') : q).order('created_at', { ascending: true }).order('id', { ascending: true })
})).map(({ ingredient, recipe, ...row }) => ({ ...row, title: ingredient?.name ?? recipe?.title ?? row.custom_title ?? '—' }))
const oldTotals = (from, to) => oneAfterAnother(() => supabase.from('food_log_entries').select('date, calories, protein_g').gte('date', from).lte('date', to).eq('status', 'eaten').order('date', { ascending: true }).order('id', { ascending: true }))
/** The recents as they were worked out before: newest first, the first row seen is the snapshot. */
async function oldRecents(from, hidden = new Set()) {
  const rows = (await oneAfterAnother(() => supabase.from('food_log_entries').select('*, ingredient:recipe_ingredient_library(name), recipe:recipes(title)').gte('date', from).eq('status', 'eaten').order('created_at', { ascending: false }).order('id', { ascending: false })))
  const byKey = new Map()
  for (const r of rows) {
    const title = r.ingredient?.name ?? r.recipe?.title ?? r.custom_title ?? '—'
    const key = r.library_ingredient_id ?? r.recipe_id ?? `c:${title.toLowerCase()}`
    if (hidden.has(key)) continue
    const seen = byKey.get(key)
    if (seen) { seen.count++; seen.slotCounts[r.meal_slot] = (seen.slotCounts[r.meal_slot] ?? 0) + 1; continue }
    const pick = Object.fromEntries(['library_ingredient_id', 'recipe_id', 'custom_title', 'quantity', 'unit', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g'].map(k => [k, r[k]]))
    byKey.set(key, { key, title, ...pick, count: 1, slotCounts: { [r.meal_slot]: 1 } })
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count).slice(0, 16)
}
const only = (rows, keys) => rows.map(r => Object.fromEntries(keys.map(k => [k, r[k]])))
const MACROS = ['calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g']
const RANGE = ['id', 'date', 'meal_slot', 'library_ingredient_id', 'recipe_id', 'custom_title', 'quantity', 'unit', ...MACROS, 'created_at', 'title']
/** Runs a read and says what it asked. */
async function asked(run) { calls = []; turn = 0; const rows = await run(); const mine = calls; calls = []; return { rows, calls: mine } }

const byDate = rows => rows.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i)).map(x => x.r)

// name, the read, the loop it replaced, and whether it asks in parts of 14 days (the macros then come by day — inside a
// day in the old order, which is all their sums per day see).
const READS = [
  ['a range (Insights, Meal plan, batches)', (f, t) => api.fetchFoodLogRange(f, t), async (f, t) => only(await oldRange(f, t), RANGE)],
  ['the "Last N days" macros', (f, t) => windowApi.fetchEatenMacros(f, t), async (f, t) => only(byDate(await oldRange(f, t)), ['date', ...MACROS]), true],
  ['the usage counts', (f, t) => windowApi.fetchFoodUsageRows(f, t), async (f, t) => only(await oldRange(f, t), ['date', 'library_ingredient_id', 'recipe_id'])],
  ['the goal report\'s totals', (f, t) => fetchEatenDiaryRows(f, t), oldTotals, true],
]

;(async () => {
  const from = day(89)

  // ── 1. The same rows in the same order, whatever the length ──
  // In one part of days (3 days), then over the whole 90.
  for (const [count, span] of [[0, 3], [999, 3], [1000, 3], [1001, 3], [2000, 3], [3600, 90]]) {
    store.tables.food_log_entries = makeDiary(count, span)
    const start = day(span - 1), of = `${count} rows in ${span} days`
    for (const [name, now, before, inParts] of READS) {
      const { rows, calls: c } = await asked(() => now(start, TODAY))
      check(`${name}, ${of}: the same rows in the same order as one page after another`, rows.length === count && same(rows, await before(start, TODAY)), `${rows.length}`)
      const parts = inParts ? Math.ceil(span / 14) : 1
      const pages = parts > 1 ? parts : Math.max(1, Math.ceil(count / 1000))
      check(`${name}, ${of}: ${pages} request(s), ${parts} at first and any other at once after it`, c.length === pages && c.filter(x => x.round === 0).length === parts && c.slice(parts).every(x => x.round === 1), JSON.stringify(c.map(x => x.round)))
      check(`${name}, ${of}: only a first page counts the rows`, c.every((x, i) => x.counted === i < parts))
    }
    const { rows, calls: c } = await asked(() => api.fetchRecentFoods(start))
    check(`the recent foods, ${of}: the same list as before`, same(rows, await oldRecents(start)))
    check(`the recent foods, ${of}: the hidden ones are asked in the first round`, c.length === Math.max(1, Math.ceil(count / 1000)) + 1 && c.filter(x => x.round === 0).length === 2 && c.some(x => x.round === 0 && x.address.startsWith('food_recent_hidden')))
  }
  {
    const dish = store.tables.food_log_entries.filter(r => r.status === 'eaten' && r.created_at === store.tables.food_log_entries[0].created_at)
    check('(the made-up diary has rows that tie on created_at)', dish.length > 1)
  }

  // ── 2. Nothing is filtered but the days and "eaten" (NEVER_HIDES) ──
  for (const [name, now] of READS) {
    const { calls: c } = await asked(() => now(from, TODAY))
    for (const { address } of c) {
      const p = new URLSearchParams(address.slice(address.indexOf('?') + 1))
      check(`${name}: filters`, same([...p.keys()].filter(k => !['select', 'order', 'offset', 'limit'].includes(k)), ['date', 'date', 'status']) && p.get('status') === 'eq.eaten')
      check(`${name}: names its columns, and its order ends with id (a total order)`, !p.get('select').includes('*') && /,id\.asc$/.test(p.get('order')))
    }
  }

  for (const [first, last, parts] of [[0, 0, 1], [13, 0, 1], [14, 0, 2], [27, 0, 2], [28, 0, 3], [56, 1, 4]]) {
    const { calls: c } = await asked(() => fetchEatenDiaryRows(day(first), day(last)))
    const windows = c.map(x => [/date=gte\.([\d-]+)/.exec(x.address)[1], /date=lte\.([\d-]+)/.exec(x.address)[1]])
    const days = windows.flatMap(([f, t]) => { const out = []; for (let d = f; d <= t; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(d); return out })
    check(`${first - last + 1} days: ${parts} part(s) that hold every day once`, windows.length === parts && same(days, Array.from({ length: first - last + 1 }, (_, i) => day(first - i))))
  }

  // ── 3. The page's numbers ──
  {
    const wide = await oldRange(from, TODAY)
    const targets = { calories: 2100, protein: 160 }
    for (const end of [day(1), day(12)]) {
      const start = new Date(Date.parse(`${end}T12:00:00Z`) - 27 * 86_400_000).toISOString().slice(0, 10)
      const [before, now] = [await oldRange(start, end), await windowApi.fetchEatenMacros(start, end)]
      check('(the 28 days pass 1,000 rows)', before.length > 1000)
      for (const [name, read] of [['"Last N days"', windowApi.fetchEatenMacros], ['the goal report', fetchEatenDiaryRows]]) {
        const { calls: c } = await asked(() => read(start, end))
        check(`${name}: 28 days come in one round trip`, c.length === 2 && c.every(x => x.round === 0))
      }
      for (const n of PERIOD_DAYS) check(`"Last ${n} days" to ${end}: every number is the same`, same(summarizePeriod(now, end, n, targets), summarizePeriod(before, end, n, targets)))
    }
    const counts = buildUsage(wide)
    check('the 90-day counts and last days are the same, key by key, in the same order', counts.size === 17 && same([...buildUsage(await windowApi.fetchFoodUsageRows(from, TODAY))], [...counts]))
    const byId = rows => new Map(rows.map(r => [r.id, r]))
    for (const days of [7, 30, 90]) {
      const [before, now] = [await oldRange(day(days - 1), TODAY), await api.fetchFoodLogRange(day(days - 1), TODAY)]
      check(`Insights, ${days} days: every number is the same`, same(buildFoodInsights(now, days, TODAY), buildFoodInsights(before, days, TODAY)))
      check(`Insights, ${days} days: most used ingredients are the same`, same(mostUsedIngredients(now, new Map(), byId(library)), mostUsedIngredients(before, new Map(), byId(library))))
    }
    const at = new Date(`${TODAY}T12:00:00Z`)
    const batch = batchState(recipes[0], await api.fetchFoodLogRange(day(3), day(-7)), at)
    check('a batch\'s servings left are the same', batch.eaten > 0 && same(batch, batchState(recipes[0], await oldRange(day(3), day(-7)), at)))
  }

  // ── 4. A hidden recent food stays out ──
  {
    const top = (await api.fetchRecentFoods(from))[0].key
    store.tables.food_recent_hidden = [{ user_id: OWNER, food_key: top }]
    const rows = await api.fetchRecentFoods(from)
    check('a hidden recent food stays out, the rest as before', !rows.some(r => r.key === top) && same(rows, await oldRecents(from, new Set([top]))))
    breaks = a => (a.startsWith('food_recent_hidden') ? { code: '42P01', message: 'relation does not exist' } : null)
    check('before migration 087 (no hidden table) nothing is hidden', same(await api.fetchRecentFoods(from), await oldRecents(from)))
    breaks = null
    store.tables.food_recent_hidden = []
  }

  // ── 5. When something is missing or fails ──
  noCount = true
  for (const count of [1000, 2000, 2500]) {
    store.tables.food_log_entries = makeDiary(count, 3)
    for (const [name, now, before] of READS) check(`${name}: no count came back (${count} rows) — read page by page, still whole`, same(await now(from, TODAY), await before(from, TODAY)))
    check(`the recent foods: no count came back (${count} rows)`, same(await api.fetchRecentFoods(from), await oldRecents(from)))
  }
  noCount = false
  const boom = { code: '57014', message: 'canceling statement due to statement timeout' }
  for (const offset of [0, 1000, 2000]) {
    breaks = a => (a.includes('food_log_entries') && a.includes(`offset=${offset}&`) ? boom : null)
    for (const [name, now] of [...READS, ['the recent foods', f => api.fetchRecentFoods(f)]]) {
      const e = await now(from, TODAY).then(() => null, x => x)
      check(`${name}: a failed page (from row ${offset}) fails the read, never a shortened list`, e?.code === '57014')
    }
  }
  // Before migration 061 there is no status column: every row is eaten, read again without the filter.
  breaks = a => (/[?&]status=/.test(a) ? { code: '42703', message: 'column food_log_entries.status does not exist' } : null)
  {
    const all = await oldRange(from, TODAY, false)
    check('no status column: a range has every row', all.length > 2500 && same(await api.fetchFoodLogRange(from, TODAY), only(all, RANGE)))
    check('no status column: the macros too', same(await windowApi.fetchEatenMacros(from, TODAY), only(byDate(all), ['date', ...MACROS])))
    check('no status column: the usage too', (await windowApi.fetchFoodUsageRows(from, TODAY)).length === all.length)
    check('no status column: the goal totals too', (await fetchEatenDiaryRows(from, TODAY)).length === all.length)
    check('no status column: the recents too', (await api.fetchRecentFoods(from)).length > 0)
  }
  breaks = null

  // ── 6. Every edit still reaches the new answers ──
  const keys = src('src/shared/query/keys.ts')
  for (const k of ['macros', 'usage']) check(`the ${k} answer sits under ['food-log'], which the nutrition group refreshes`, new RegExp(`${k}: \\(from: string, to: string\\) => \\['food-log', '${k}', from, to\\]`).test(keys))
  check('the nutrition group refreshes the diary and the goal totals', /nutrition: \[qk\.foodLog\.all, .*qk\.health\.cutDiaryAll/.test(src('src/shared/query/invalidate.ts')))

  console.log(`${n} passed, 0 failed`)
})().catch(e => { console.error(e.stack || e); process.exit(1) })
