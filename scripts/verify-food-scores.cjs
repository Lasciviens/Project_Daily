#!/usr/bin/env node
/* Verification — Open Food Facts' Nutri-Score, NOVA and Green-Score on a scanned
 * or searched product (src/features/recipes/foodScores.ts, read by
 * openFoodFactsApi): each value is kept only when it is one OFF documents, the
 * marks say the app's own words, "unknown" / "not-applicable" / anything else
 * shows nothing, the lookup is still one request, nothing is saved with the
 * food, and Ask AI's food lookup does not read the scores.
 * Run: node scripts/verify-food-scores.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')

// ingredientLibraryApi imports the live Supabase client and the signed-in user: stand-ins that record what is written.
const inserts = []
const fakeSupabase = {
  from(table) {
    const q = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej)
        if (k === 'single') return async () => ({ data: { id: 'new' }, error: null })
        return (...args) => { if (k === 'insert') inserts.push({ table, row: args[0] }); return q }
      },
    })
    return q
  },
}
const origLoad = Module._load
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: fakeSupabase }
  if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'user-1' }) }
  return origLoad.apply(this, arguments)
}
const { readFoodScores, scoreMarks } = require('../src/features/recipes/foodScores')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const labels = scores => scoreMarks(scores).map(m => m.label)
const TONES = ['success', 'warn', 'danger']

;(async () => {
  console.log('\n1 · Reading a product: the documented values')
  for (const g of ['a', 'b', 'c', 'd', 'e']) check(`Nutri-Score "${g}"`, same(readFoodScores({ nutriscore_grade: g }), { nutri: g }))
  for (const n of [1, 2, 3, 4]) check(`NOVA ${n} (a number)`, same(readFoodScores({ nova_group: n }), { nova: n }))
  for (const g of ['a-plus', 'a', 'b', 'c', 'd', 'e', 'f']) check(`Green-Score "${g}" (v2: ecoscore_grade)`, same(readFoodScores({ ecoscore_grade: g }), { green: g }))
  check('Green-Score by its name from API v3.1 (environmental_score_grade)', same(readFoodScores({ environmental_score_grade: 'b' }), { green: 'b' }))
  check('both names: the current one is read first', same(readFoodScores({ environmental_score_grade: 'b', ecoscore_grade: 'd' }), { green: 'b' }))
  check('…and the v2 name when the current one holds no real grade', same(readFoodScores({ environmental_score_grade: 'unknown', ecoscore_grade: 'd' }), { green: 'd' }))
  // One live read, 22.12.2026: /api/v2/product/3017620422003.json (docs/integrations/open-food-facts.md).
  const live = { code: '3017620422003', ecoscore_grade: 'f', ecoscore_score: 12, nova_group: 4, nova_groups: '4', nova_groups_tags: ['en:4-ultra-processed-food-and-drink-products'], nutriscore_grade: 'e', nutriscore_score: 31, nutriscore_version: '2023', nutrition_grade_fr: 'e', nutrition_grades: 'e', product_name: 'Nutella', schema_version: 998 }
  check('the product read live on 22.12.2026: e, 4, f', same(readFoodScores(live), { nutri: 'e', nova: 4, green: 'f' }), JSON.stringify(readFoodScores(live)))

  console.log('\n2 · No real value shows nothing')
  check('"unknown" and "not-applicable" on every score → null', readFoodScores({ nutriscore_grade: 'unknown', ecoscore_grade: 'not-applicable', environmental_score_grade: 'unknown', nova_groups_tags: ['unknown'] }) === null
    && readFoodScores({ nutriscore_grade: 'not-applicable', ecoscore_grade: 'unknown', nova_groups_tags: ['not-applicable'] }) === null)
  check('a product with no score field → null', readFoodScores({ product_name: 'Skyr', nutriments: {} }) === null)
  check('one real score among unknown ones keeps only that one', same(readFoodScores({ nutriscore_grade: 'unknown', nova_group: 1, ecoscore_grade: 'not-applicable' }), { nova: 1 }))
  check('not a product object → null', [null, undefined, 'a', 4, true, [], [{ nutriscore_grade: 'a' }]].every(v => readFoodScores(v) === null))
  check('no marks without scores', same(scoreMarks(null), []) && same(scoreMarks(undefined), []) && same(scoreMarks({}), []))

  console.log('\n3 · Hostile and undocumented values (anyone can edit OFF)')
  const HTML = '<img src=x onerror=alert(1)>'
  const badGrades = ['A', 'B ', ' a', 'a\n', 'ab', 'f', 'a-plus', 'A+', 'a+', '', 'unknown', 'not-applicable', '__proto__', 'constructor', 'toString', 'has', 'get', 'size', HTML, 'a<script>', 0, 1, true, null, ['a'], { grade: 'a' }, { toString: () => 'a' }]
  check('Nutri-Score: only the exact strings a–e (no F, no A+, no case folding, no numbers, arrays or objects)',
    badGrades.every(v => readFoodScores({ nutriscore_grade: v }) === null), JSON.stringify(badGrades.filter(v => readFoodScores({ nutriscore_grade: v }) !== null)))
  const badGreen = ['A', 'A+', 'a+', 'aplus', 'a_plus', 'a-plus ', 'a-minus', 'g', '', 'unknown', 'not-applicable', '__proto__', 'constructor', HTML, 0, 1, true, null, ['a'], { grade: 'a' }, { toString: () => 'a' }]
  check('Green-Score: only the exact strings a-plus and a–f, under either name',
    badGreen.every(v => readFoodScores({ ecoscore_grade: v }) === null && readFoodScores({ environmental_score_grade: v }) === null))
  const badNova = [0, 5, -1, 1.5, 4.0001, NaN, Infinity, '1', '4', '4 ', 'four', true, null, [4], { valueOf: () => 4 }, '__proto__', HTML]
  check('NOVA: only the numbers 1–4 (no string, no fraction, no 0 or 5)',
    badNova.every(v => readFoodScores({ nova_group: v }) === null), JSON.stringify(badNova.filter(v => readFoodScores({ nova_group: v }) !== null)))
  check('other fields never stand in for a score (nutrition_grades, nova_groups, tags, *_score)',
    readFoodScores({ nutrition_grades: 'a', nutrition_grade_fr: 'a', nova_groups: '4', nova_groups_tags: ['en:4-ultra-processed-food-and-drink-products'], ecoscore_score: 90, ecoscore_tags: ['a'], nutriscore_score: -5 }) === null)
  check('a "__proto__" key in the answer changes nothing', readFoodScores(JSON.parse('{"__proto__":{"nutriscore_grade":"a","nova_group":1},"constructor":{"prototype":{"ecoscore_grade":"a"}}}')) === null && ({}).nutriscore_grade === undefined)
  const forced = scoreMarks({ nutri: HTML, nova: 9, green: 'A++ best' })
  check('marks are built only from listed values, even when a caller skips the reader', same(forced, []) && same(scoreMarks({ nutri: 'constructor', nova: '4', green: 'size' }), []))

  console.log('\n4 · The marks: the app\'s own words, a tone each, the value always written')
  check('labels', same(labels({ nutri: 'b', nova: 4, green: 'c' }), ['Nutri-Score B', 'NOVA 4 — ultra-processed', 'Green-Score C']), JSON.stringify(labels({ nutri: 'b', nova: 4, green: 'c' })))
  check('each NOVA group says what it means', same([1, 2, 3, 4].map(n => labels({ nova: n })[0]),
    ['NOVA 1 — unprocessed or minimally processed', 'NOVA 2 — processed culinary ingredient', 'NOVA 3 — processed', 'NOVA 4 — ultra-processed']))
  check('Green-Score "a-plus" is written A+', same(labels({ green: 'a-plus' }), ['Green-Score A+']) && scoreMarks({ green: 'a-plus' })[0].value === 'A+')
  check('a fixed order — Nutri, NOVA, Green — whatever order the scores come in', same(scoreMarks({ green: 'a', nova: 2, nutri: 'e' }).map(m => m.key), ['nutri', 'nova', 'green']))
  check('one score → one mark', same(scoreMarks({ nova: 3 }).map(m => `${m.short} ${m.value}`), ['NOVA 3']))
  const every = [
    ...['a', 'b', 'c', 'd', 'e'].map(g => scoreMarks({ nutri: g })[0]),
    ...[1, 2, 3, 4].map(n => scoreMarks({ nova: n })[0]),
    ...['a-plus', 'a', 'b', 'c', 'd', 'e', 'f'].map(g => scoreMarks({ green: g })[0]),
  ]
  check('16 values, 16 marks', every.length === 16 && every.every(Boolean))
  check('every mark writes its letter or number (colour is never the only signal)', every.every(m => /^(A\+|[A-F]|[1-4])$/.test(m.value) && /^(Nutri|NOVA|Green)$/.test(m.short)))
  check('every label is one of the app\'s own sentences', every.every(m => /^(Nutri-Score [A-E]|NOVA [1-4] — [a-z -]+|Green-Score (A\+|[A-F]))$/.test(m.label)), JSON.stringify(every.map(m => m.label)))
  check('a tone, never the accent', every.every(m => TONES.includes(m.tone)), JSON.stringify(every.map(m => m.tone)))
  const tones = key => every.filter(m => m.key === key).map(m => m.tone)
  check('Nutri-Score tones: A B good, C D attention, E bad', same(tones('nutri'), ['success', 'success', 'warn', 'warn', 'danger']))
  check('NOVA tones: 1 good, 2 3 attention, 4 bad', same(tones('nova'), ['success', 'warn', 'warn', 'danger']))
  check('Green-Score tones: A+ A B good, C D attention, E F bad', same(tones('green'), ['success', 'success', 'success', 'warn', 'warn', 'danger', 'danger']))

  console.log('\n5 · The lookups: the same one request, now naming the score fields')
  const { lookupBarcode, searchFoodsByName } = require('../src/features/recipes/api/openFoodFactsApi')
  const calls = []
  let answer = null
  global.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(await answer.json()), { status: answer.status }) }
  const ok = body => ({ ok: true, status: 200, json: async () => body })
  const SCORE_FIELDS = ['nutriscore_grade', 'nova_group', 'ecoscore_grade', 'environmental_score_grade']

  answer = ok({ code: '3017620422003', product: { ...live, nutriments: { 'energy-kcal_100g': 539 } }, status: 1, status_verbose: 'product found' })
  const scanned = await lookupBarcode('3017620422003')
  const u = new URL(calls[0].url)
  check('a scan is one request to the v2 product address', calls.length === 1 && u.origin === 'https://world.openfoodfacts.org' && u.pathname === '/api/v2/product/3017620422003.json', calls.map(c => c.url).join(' | '))
  check('…asking for the score fields beside the ones it read before', [...SCORE_FIELDS, 'product_name', 'product_name_en', 'brands', 'nutriments', 'serving_size', 'serving_quantity', 'image_front_url', 'image_url'].every(f => u.searchParams.get('fields').split(',').includes(f)), u.searchParams.get('fields'))
  check('…sending nothing but the barcode (no other parameter, the same client name)', [...u.searchParams.keys()].join() === 'fields' && calls[0].init.headers['User-Agent'] === 'LascisBoard/1.0 (personal food tracker)')
  check('the product carries its scores', same(scanned.scores, { nutri: 'e', nova: 4, green: 'f' }) && scanned.name === 'Nutella' && scanned.calories === 539, JSON.stringify(scanned))

  answer = ok({ code: '1', product: { product_name: 'Table Salt', nutriscore_grade: 'not-applicable', ecoscore_grade: 'unknown', nutriments: {} }, status: 1 })
  check('a product with no real score: scores is null', (await lookupBarcode('7000000000035')).scores === null)
  answer = ok({ code: '1', product: { product_name: 'Mystery Bar', nutriscore_grade: HTML, nova_group: '4', ecoscore_grade: 'A+', nutriments: {} }, status: 1 })
  const hostile = await lookupBarcode('7000000000042')
  check('hostile values never reach the product', hostile.scores === null && !JSON.stringify(hostile).includes('onerror'))
  answer = ok({ code: '7999999999990', status: 0, status_verbose: 'product not found' })
  check('a product OFF does not know (status 0) → null', (await lookupBarcode('7999999999990')) === null)
  answer = { ok: false, status: 404, json: async () => ({ status: 0 }) }
  check('…and as HTTP 404 → null', (await lookupBarcode('7999999999990')) === null)

  calls.length = 0
  answer = ok({ products: [
    { code: '1', product_name: 'Skyr naturell', product_name_en: 'Skyr', brands: 'Example Dairy', nutriments: { 'energy-kcal_100g': 63 }, nutriscore_grade: 'a', nova_group: 1, ecoscore_grade: 'b' },
    { code: '2', product_name: 'Skyr vanilje', product_name_en: 'Skyr vanilla', brands: 'Example Dairy', nutriments: { 'energy-kcal_100g': 80 }, nutriscore_grade: 'unknown', environmental_score_grade: 'a-plus' },
    { code: '3', product_name: 'Skyr drikke', product_name_en: 'Skyr drink', brands: 'Example Dairy', nutriments: { 'energy-kcal_100g': 50 } },
  ] })
  const results = await searchFoodsByName('skyr')
  const su = new URL(calls[0].url)
  check('an online search is still one request to /cgi/search.pl, naming the score fields', calls.length === 1 && su.pathname === '/cgi/search.pl' && SCORE_FIELDS.every(f => su.searchParams.get('fields').split(',').includes(f)), su.searchParams.get('fields'))
  check('each result carries its own scores (or none)', same(results.map(r => r.scores), [{ nutri: 'a', nova: 1, green: 'b' }, { green: 'a-plus' }, null]), JSON.stringify(results.map(r => r.scores)))

  console.log('\n6 · Display only: nothing saved, nothing for the assistant')
  const { createIngredientLibraryItem } = require('../src/features/recipes/api/ingredientLibraryApi')
  await createIngredientLibraryItem({ name: 'Nutella', calories: 539, source: 'openfoodfacts', source_ref: '3017620422003', scores: scanned.scores, nutriscore_grade: 'e', nova_group: 4, ecoscore_grade: 'f' })
  const row = inserts.find(i => i.table === 'recipe_ingredient_library')?.row
  check('a saved food\'s row holds no score, even when one is handed to the save', !!row && row.source_ref === '3017620422003' && !Object.keys(row).some(k => /score|nova|nutri|green|eco/i.test(k)), JSON.stringify(row))
  const root = path.join(__dirname, '..')
  const read = f => fs.readFileSync(path.join(root, f), 'utf8')
  const SCORE_WORD = /nutri-?score|nutriscore|nova_group|ecoscore|environmental_score|green-?score/i
  check('Ask AI\'s food lookup (find_food) does not read the scores', !SCORE_WORD.test(read('supabase/claude-src/food-lookup.ts')) && !SCORE_WORD.test(read('supabase/claude-src/chat-tools.ts')))
  const forms = ['src/features/recipes/components/NewFoodForm.tsx', 'src/features/recipes/components/IngredientManager.tsx']
  check('both review forms draw the one shared row', forms.every(f => /<FoodScoreBadges scores=\{/.test(read(f))))
  const badge = read('src/features/recipes/components/FoodScoreBadges.tsx')
  check('the row draws only the marks\' own text (short, value, label), through tones', /scoreMarks\(scores\)/.test(badge) && /tone=\{m\.tone\}/.test(badge) && /label=\{m\.label\}/.test(badge) && !/dangerouslySetInnerHTML|nutriscore_grade|ecoscore_grade|text-\[#|bg-\[#/.test(badge))

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.log(`  ✗ threw — ${e?.stack ?? e}`); process.exit(1) })
