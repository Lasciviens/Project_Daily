#!/usr/bin/env node
/*
 * Verification — the Hevy edge functions' side of Hevy's public API
 * (migration 154, docs/integrations/hevy.md), against the REAL function text
 * (no unit-test runner by this repo's convention):
 *   1. the shared Hevy block (import → end marker) is identical in all four
 *      functions (hevy-sync, hevy-initial-sync, hevy-incremental-sync,
 *      hevy-api) — the hand-mirrored copy rule;
 *   2. hevy-api's enum lists equal src/features/training/hevyEnums.ts;
 *   3. the shared block's guards and helpers, run through sucrase with a stub
 *      fetch and a stub database: templates (thumbnail_url checked like 154's
 *      CHECK), user info, the count, every page of a list (routine folders
 *      read past page 1), missing templates fetched by id, the pre-154
 *      fallback without thumbnail_url, the account refresh never throwing;
 *   4. the key only ever travels in the `api-key` header, never in a URL or a log;
 *   5. hevy-api dispatches the new actions; the events feed keeps a workout's
 *      newest edit and the cursor is the moment reading began.
 *
 *   Run:  node scripts/verify-hevy-api.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const { transform } = require('sucrase')

const root = path.join(__dirname, '..')
const FUNCTIONS = ['hevy-sync', 'hevy-initial-sync', 'hevy-incremental-sync', 'hevy-api']
const src = Object.fromEntries(FUNCTIONS.map(f => [f, fs.readFileSync(path.join(root, 'supabase/functions', f, 'index.ts'), 'utf8')]))
const END = '// ── End of the shared Hevy block'

let passed = 0
let failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`) }
}

// ─── 1. One shared block ────────────────────────────────────────────────────
console.log('\n== The shared Hevy block ==')
const blocks = {}
for (const f of FUNCTIONS) {
  const at = src[f].indexOf(END)
  check(`${f}: has the end marker`, at > 0)
  blocks[f] = at > 0 ? src[f].slice(0, src[f].indexOf('\n', at)) : ''
}
const variants = new Set(Object.values(blocks))
check('the four copies are identical', variants.size === 1, `${variants.size} variants`)
const shared = blocks['hevy-api']
for (const fn of ['upsertWorkoutToDb', 'upsertRoutineToDb', 'cleanExerciseTemplate', 'upsertExerciseTemplatesToDb',
  'fetchExerciseTemplateById', 'ensureExerciseTemplates', 'cleanUserInfo', 'cleanWorkoutCount', 'refreshHevyAccount',
  'hevyListAll', 'syncAllRoutineFolders', 'syncAllExerciseTemplates',
  'cleanHevyPictureUrl', 'cleanWorkoutMedia', 'replaceWorkoutPictures', 'cleanPinnedNote', 'syncAllPinnedNotes']) {
  check(`shared block defines ${fn}`, new RegExp(`export (async )?function ${fn}\\(`).test(shared))
}

// ─── 2. Enums mirror the client's ───────────────────────────────────────────
console.log('\n== Enums (hevy-api ↔ hevyEnums.ts) ==')
const enums = require('../src/features/training/hevyEnums')
const listIn = (text, name) => {
  const m = text.match(new RegExp(`const ${name} = (\\[[^\\]]*\\])`))
  return m ? JSON.parse(m[1].replace(/'/g, '"')) : null
}
for (const [name, list] of [['HEVY_EXERCISE_TYPES', enums.HEVY_EXERCISE_TYPES], ['HEVY_EQUIPMENT', enums.HEVY_EQUIPMENT], ['HEVY_MUSCLE_GROUPS', enums.HEVY_MUSCLE_GROUPS]]) {
  const edge = listIn(src['hevy-api'], name)
  check(`${name}: hevy-api has the same list as the app`, JSON.stringify(edge) === JSON.stringify([...list]), edge)
}
check('hevy-api caps titles at the app\'s HEVY_TITLE_MAX', new RegExp(`const HEVY_TITLE_MAX = ${enums.HEVY_TITLE_MAX}\\b`).test(src['hevy-api']))

// ─── 3. The shared helpers, run ─────────────────────────────────────────────
console.log('\n== Shared helpers (real text, stub fetch and database) ==')
const js = transform(shared, { transforms: ['typescript', 'imports'] }).code

const hevy = key => ({ key, until: Infinity })
/** A fake Hevy: path → { status, body } or a function of the path. */
function load(routes, db) {
  const calls = []
  const fetch = async (url, init) => {
    const p = url.replace('https://api.hevyapp.com', '')
    calls.push({ path: p, headers: init?.headers ?? {}, redirect: init?.redirect })
    const hit = typeof routes === 'function' ? routes(p) : routes[p]
    const r = hit ?? { status: 404, body: { error: 'not found' } }
    return new Response(r.body == null ? null : JSON.stringify(r.body), { status: r.status })
  }
  const mod = { exports: {} }
  const warnings = []
  const fakeConsole = { warn: m => warnings.push(m), log: () => {}, error: () => {} }
  new Function('exports', 'module', 'require', 'fetch', 'console', js)(
    mod.exports, mod, () => ({ createClient: () => ({}) }), fetch, fakeConsole)
  return { m: mod.exports, calls, warnings, db }
}

/** A database stub with just the calls the shared block makes. */
function fakeDb({ missingThumbnailColumn = false, failTable = null } = {}) {
  const tables = { hevy_exercise_templates: [], hevy_exercise_template_muscles: [], hevy_routine_folders: [], hevy_account: [] }
  const log = []
  const from = (table) => {
    const q = { filters: [], ins: null }
    const rows = () => tables[table].filter(r => q.filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v)))
    const api = {
      select: () => api,
      eq: (c, v) => { q.filters.push([c, v]); return api },
      in: (c, v) => { q.filters.push([c, v]); return api },
      upsert: async (input, opts) => {
        log.push({ op: 'upsert', table, input })
        if (failTable === table) return { error: { code: '42P01', message: `relation "${table}" does not exist` } }
        const list = Array.isArray(input) ? input : [input]
        if (missingThumbnailColumn && table === 'hevy_exercise_templates' && list.some(r => 'thumbnail_url' in r)) {
          return { error: { code: 'PGRST204', message: "Could not find the 'thumbnail_url' column of 'hevy_exercise_templates' in the schema cache" } }
        }
        const key = (opts?.onConflict ?? 'id').split(',')
        for (const r of list) {
          const i = tables[table].findIndex(x => key.every(k => x[k] === r[k]))
          if (i >= 0) tables[table][i] = { ...tables[table][i], ...r }
          else tables[table].push({ ...r })
        }
        return { error: null }
      },
      insert: async (input) => { log.push({ op: 'insert', table, input }); tables[table].push(...input); return { error: null } },
      delete: () => {
        const d = { filters: [] }
        const run = async () => {
          log.push({ op: 'delete', table, filters: d.filters })
          tables[table] = tables[table].filter(r => !d.filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v)))
          return { error: null }
        }
        const chain = {
          eq: (c, v) => { d.filters.push([c, v]); return chain },
          in: (c, v) => { d.filters.push([c, v]); return chain },
          then: (res, rej) => run().then(res, rej),
        }
        return chain
      },
      then: (res, rej) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
    }
    return api
  }
  return { client: { from }, tables, log }
}

const bench = {
  id: '79D0BB3A', title: 'Bench Press (Barbell)', type: 'weight_reps', primary_muscle_group: 'chest',
  secondary_muscle_groups: ['triceps', 'shoulders', 'triceps'], equipment: 'barbell', is_custom: false,
  thumbnail_url: 'https://d2l9nsnmtah87f.cloudfront.net/exercise-thumbnails/79D0BB3A.jpg',
}

;(async () => {
  {
    const { m } = load({})
    const t = m.cleanExerciseTemplate(bench)
    check('a template as the spec shows it is kept, with its picture', t && t.id === '79D0BB3A' && t.thumbnail_url === bench.thumbnail_url && t.primary_muscle_group === 'chest')
    check('secondary muscles are de-duplicated', t && t.secondary_muscle_groups.join() === 'triceps,shoulders', t && t.secondary_muscle_groups)
    check('thumbnail_url null stays null', m.cleanExerciseTemplate({ ...bench, thumbnail_url: null }).thumbnail_url === null)
    check('a missing thumbnail_url (a template from before Hevy had it) is null', m.cleanExerciseTemplate({ ...bench, thumbnail_url: undefined }).thumbnail_url === null)
    check('a non-http picture is dropped (154\'s CHECK would refuse it)', m.cleanExerciseTemplate({ ...bench, thumbnail_url: 'javascript:alert(1)' }).thumbnail_url === null)
    check('a URL with a space is dropped', m.cleanExerciseTemplate({ ...bench, thumbnail_url: 'https://x.example/a b.png' }).thumbnail_url === null)
    check('a URL over 2,048 characters is dropped', m.cleanExerciseTemplate({ ...bench, thumbnail_url: `https://x.example/${'a'.repeat(2100)}` }).thumbnail_url === null)
    check('a template without an id, title or type is skipped', m.cleanExerciseTemplate({ ...bench, id: '' }) === null
      && m.cleanExerciseTemplate({ ...bench, title: '  ' }) === null && m.cleanExerciseTemplate({ ...bench, type: null }) === null)
    check('is_custom is true only when Hevy says true', m.cleanExerciseTemplate({ ...bench, is_custom: 'yes' }).is_custom === false)
    check('a numeric id (POST /v1/exercise_templates answers one) becomes text', m.hevyTemplateId(123) === '123' && m.hevyTemplateId('a/b') === null)

    const u = m.cleanUserInfo({ data: { id: 'x', username: 'lasci', name: 'L', url: 'https://hevy.com/user/lasci', weight_unit: 'kg', distance_unit: 'kilometers', is_pro: true } })
    check('user info is read from { data: UserInfo }', u && u.username === 'lasci' && u.weight_unit === 'kg' && u.distance_unit === 'kilometers' && u.is_pro === true, u)
    check('a bare UserInfo is tolerated', m.cleanUserInfo({ username: 'lasci', weight_unit: 'lbs', distance_unit: 'miles', is_pro: false }).weight_unit === 'lbs')
    const odd = m.cleanUserInfo({ data: { username: 'lasci', weight_unit: 'stone', distance_unit: 'km', is_pro: 'yes' } })
    check('values outside Hevy\'s enums are unknown (NULL), never guessed', odd.username === 'lasci' && odd.weight_unit === null && odd.distance_unit === null && odd.is_pro === null, odd)
    check('an answer with not one recognised field is no account (unexpected shape)', m.cleanUserInfo({ data: { username: '', weight_unit: 'stone' } }) === null && m.cleanUserInfo({ error: 'x' }) === null)
    check('the count is read from { workout_count }', m.cleanWorkoutCount({ workout_count: 312 }) === 312)
    check('a missing or negative count is unknown', m.cleanWorkoutCount({}) === null && m.cleanWorkoutCount({ workout_count: -1 }) === null && m.cleanWorkoutCount({ workout_count: '312' }) === null)
  }

  {
    // Routine folders: three pages of at most 10 — the old code read only the first.
    const page = n => Array.from({ length: n === 3 ? 5 : 10 }, (_, i) => ({ id: (n - 1) * 10 + i + 1, index: i, title: `Folder ${(n - 1) * 10 + i + 1}`, updated_at: '2026-10-01T00:00:00Z', created_at: '2026-10-01T00:00:00Z' }))
    const db = fakeDb()
    const { m, calls } = load(p => {
      const mm = p.match(/^\/v1\/routine_folders\?page=(\d+)&pageSize=10$/)
      return mm ? { status: 200, body: { page: Number(mm[1]), page_count: 3, routine_folders: page(Number(mm[1])) } } : null
    }, db)
    const n = await m.syncAllRoutineFolders(db.client, 'u1', hevy('KEY'))
    check('routine folders: every page is read (3 pages, pageSize 10)', calls.length === 3 && n === 25, calls.map(c => c.path))
    check('routine folders: all 25 are stored', db.tables.hevy_routine_folders.length === 25)
    check('the key goes in the api-key header', calls.every(c => c.headers['api-key'] === 'KEY') && calls.every(c => !c.path.includes('KEY')))
    check('…and no request with the key follows a redirect (redirect: "error")', calls.length > 0 && calls.every(c => c.redirect === 'error'), calls.map(c => c.redirect))
  }

  {
    // hevyListAll edge cases.
    const { m } = load(p => {
      if (p.startsWith('/v1/a?')) return p.includes('page=1&') ? { status: 200, body: { a: [{ id: 1 }] } } : { status: 404, body: { error: 'Page not found' } }
      if (p.startsWith('/v1/g?')) return p.includes('page=1&') ? { status: 200, body: { page_count: 5, g: [{ id: 1 }] } } : { status: 404, body: { error: 'Page not found' } }
      if (p.startsWith('/v1/b?')) return { status: 200, body: { b: 'nope' } }
      if (p.startsWith('/v1/c?')) return p.includes('page=1&') ? { status: 200, body: { c: [{ id: 1 }] } } : { status: 200, body: { c: [] } }
      if (p.startsWith('/v1/d?')) return { status: 500, body: {} }
      if (p.startsWith('/v1/e?')) return { status: 200, body: { e: [] } }
      if (p.startsWith('/v1/f?')) return { status: 200, body: { page_count: 0, f: [] } }
      return null
    })
    const seen = []
    const a = await m.hevyListAll('/v1/a', 'a', 10, hevy('K'), async items => { seen.push(...items) })
    check('a 404 after page 1 ends a list that never said how many pages it has ("Page not found")', a.complete === true && a.total === 1)
    const g = await m.hevyListAll('/v1/g', 'g', 10, hevy('K'), async () => {}).then(() => null, e => e)
    check('…but not one that said 5 pages: that list stopped early (24.12.2026)', g instanceof m.HevyListStopped, g?.message)
    const b = await m.hevyListAll('/v1/b', 'b', 10, hevy('K'), async () => {}).then(() => null, e => e.message)
    check('a page without its list is a failure in plain words, never "no rows"', b === 'Hevy sent an answer this app could not read — try again in a few minutes', b)
    const c = await m.hevyListAll('/v1/c', 'c', 10, hevy('K'), async () => {})
    check('without page_count it reads on until an empty page', c.complete === true && c.total === 1)
    check('nothing at all without a page_count is no complete listing (a caller must not prune); with one it is',
      (await m.hevyListAll('/v1/e', 'e', 10, hevy('K'), async () => {})).complete === false && (await m.hevyListAll('/v1/f', 'f', 10, hevy('K'), async () => {})).complete === true)
    let threw = null
    try { await m.hevyListAll('/v1/d', 'd', 10, hevy('K'), async () => {}) } catch (e) { threw = e.message }
    check('a 5xx throws in plain words (mapped to 502), never partial success', threw && threw.startsWith('Hevy has a problem on its side (HTTP 500)'), threw)
  }

  {
    // Missing templates are fetched by id; known ones are not.
    const db = fakeDb()
    db.tables.hevy_exercise_templates.push({ id: '79D0BB3A', user_id: 'u1', title: 'Bench Press (Barbell)' })
    const custom = { id: 'c1a2b3c4-0000-4000-8000-000000000001', title: 'Cable Y Raise', type: 'weight_reps', primary_muscle_group: 'shoulders', secondary_muscle_groups: ['upper_back'], is_custom: true, thumbnail_url: null }
    const { m, calls } = load(p => (p === `/v1/exercise_templates/${custom.id}` ? { status: 200, body: custom }
      : p === '/v1/exercise_templates/GONE0001' ? { status: 404, body: { error: 'Exercise template not found' } } : null), db)
    const workouts = [{ exercises: [{ exercise_template_id: '79D0BB3A' }, { exercise_template_id: custom.id }] }, { exercises: [{ exercise_template_id: 'GONE0001' }, { exercise_template_id: custom.id }] }]
    const n = await m.ensureExerciseTemplates(db.client, 'u1', workouts, hevy('KEY'))
    check('only templates not stored are fetched, each once',
      calls.map(c => c.path).sort().join() === [`/v1/exercise_templates/${custom.id}`, '/v1/exercise_templates/GONE0001'].sort().join(), calls.map(c => c.path))
    check('the one Hevy has is stored with its muscles; a 404 is skipped', n === 1 && db.tables.hevy_exercise_templates.some(t => t.id === custom.id && t.is_custom)
      && db.tables.hevy_exercise_template_muscles.some(r => r.exercise_template_id === custom.id && r.muscle_group === 'upper_back'))
    check('a wrapped { exercise_template } answer is tolerated', await (async () => {
      const w = load({ '/v1/exercise_templates/W1': { status: 200, body: { exercise_template: { ...custom, id: 'W1' } } } })
      return (await w.m.fetchExerciseTemplateById('W1', hevy('K')))?.id === 'W1'
    })())
  }

  {
    // Before migration 154: no thumbnail_url column — the rest is stored.
    const db = fakeDb({ missingThumbnailColumn: true })
    const { m } = load({}, db)
    await m.upsertExerciseTemplatesToDb(db.client, 'u1', [m.cleanExerciseTemplate(bench)])
    const stored = db.tables.hevy_exercise_templates.find(t => t.id === '79D0BB3A')
    check('without the 154 column the template is still stored (no thumbnail_url)', stored && !('thumbnail_url' in stored) && stored.title === bench.title)
    check('muscles: one delete for the batch, one insert', db.log.filter(l => l.table === 'hevy_exercise_template_muscles').map(l => l.op).join() === 'delete,insert')
  }

  {
    // The library: 100 per page.
    const db = fakeDb()
    const { m, calls } = load(p => {
      const mm = p.match(/^\/v1\/exercise_templates\?page=(\d+)&pageSize=100$/)
      if (!mm) return null
      const n = Number(mm[1])
      return { status: 200, body: { page: n, page_count: 2, exercise_templates: [{ ...bench, id: `T${n}A` }, { ...bench, id: `T${n}B`, thumbnail_url: null }, { id: 'bad' }] } }
    }, db)
    const n = await m.syncAllExerciseTemplates(db.client, 'u1', hevy('K'))
    check('the exercise library pages at 100 and stores every valid template', calls.length === 2 && n === 4 && db.tables.hevy_exercise_templates.length === 4, { calls: calls.map(c => c.path), n })
  }

  {
    // The account refresh.
    const ok = fakeDb()
    let r = await load({ '/v1/user/info': { status: 200, body: { data: { username: 'lasci', weight_unit: 'kg', distance_unit: 'kilometers', is_pro: true } } },
      '/v1/workouts/count': { status: 200, body: { workout_count: 312 } } }, ok).m.refreshHevyAccount(ok.client, 'u1', hevy('K'))
    const row = ok.tables.hevy_account[0]
    check('the account row holds user info and the count', r.ok && r.hevy_workout_count === 312 && row.username === 'lasci' && row.hevy_workout_count === 312 && !!row.count_checked_at && !!row.synced_at, row)
    check('a good read clears the stored reason', r.error === null && row.last_error === null && row.last_error_at === null)
    const half = fakeDb()
    half.tables.hevy_account.push({ user_id: 'u1', username: 'lasci', hevy_workout_count: 3 })
    r = await load({ '/v1/workouts/count': { status: 200, body: { workout_count: 5 } } }, half).m.refreshHevyAccount(half.client, 'u1', hevy('K'))
    const kept = half.tables.hevy_account[0]
    check('user info failing still stores the count and keeps the stored username', !r.ok && kept.hevy_workout_count === 5 && kept.username === 'lasci', kept)
    check('…and stores why: "user info: Hevy answered 404"', r.error === 'user info: Hevy answered 404' && kept.last_error === r.error && !!kept.last_error_at, r.error)
    const shape = fakeDb()
    r = await load({ '/v1/user/info': { status: 200, body: { data: { username: 'lasci' } } }, '/v1/workouts/count': { status: 200, body: { total: 5 } } }, shape).m.refreshHevyAccount(shape.client, 'u1', hevy('K'))
    check('a count in another shape says "count: unexpected shape"', r.error === 'count: unexpected shape' && shape.tables.hevy_account[0].username === 'lasci')
    const both = fakeDb()
    r = await load({}, both).m.refreshHevyAccount(both.client, 'u1', hevy('K'))
    check('both reads failing still stores the reasons', r.ok === false && both.tables.hevy_account[0].last_error === 'user info: Hevy answered 404; count: Hevy answered 404')
    const missing = fakeDb({ failTable: 'hevy_account' })
    const t = load({ '/v1/user/info': { status: 200, body: { data: { username: 'x' } } }, '/v1/workouts/count': { status: 200, body: { workout_count: 1 } } }, missing)
    r = await t.m.refreshHevyAccount(missing.client, 'u1', hevy('K'))
    check('before migration 154 (no table) it never throws, and says so', r.ok === false && /^not stored/.test(r.error) && t.warnings.length === 1)
    check('its warning names no key', t.warnings.every(w => !w.includes('K"') && !/api-key/i.test(w)))
  }

  // ─── 4. The key ──────────────────────────────────────────────────────────
  console.log('\n== The key ==')
  for (const f of FUNCTIONS) {
    check(`${f}: no key in a URL`, !/[?&](api[-_]?key|apikey)=/i.test(src[f]))
    check(`${f}: never logs the key`, !/console\.\w+\([^)]*(hevyApiKey|hevy\.key)/.test(src[f]))
    check(`${f}: sends it as the api-key header`, /'api-key': hevy\.key/.test(src[f]) && /\{ key: hevyApiKey, until: started \+ (RUN_MS|WORK_BUDGET_MS) \}/.test(src[f]))
    {
      // One door to Hevy (askHevy in the shared block): the key's header never follows a redirect to another host, and
      // every call has a limit and the run's end.
      const own = src[f].replace(/\/\/ <service-call>[\s\S]*\/\/ <\/service-call>/, '')
      check(`${f}: every call to Hevy goes through askHevy, which refuses redirects and carries the limit`, (own.match(/api\.hevyapp\.com\$\{path\}/g) || []).length === 1 && !/\bfetch\(/.test(own) && (own.match(/\bcallService\(/g) || []).length === 1
        && /return callService\(`https:\/\/api\.hevyapp\.com\$\{path\}`, \{\s*\.\.\.init,\s*headers: \{ 'api-key': hevy\.key,[^\n]*\},\s*redirect: 'error',\s*\}, \{ service: 'Hevy', limitMs, until: hevy\.until, again \}\)/.test(own))
    }
  }

  // ─── 5. Dispatch ─────────────────────────────────────────────────────────
  console.log('\n== hevy-api actions ==')
  for (const a of ['exercise_history', 'create_exercise_template', 'create_routine_folder', 'sync_missing_workouts',
    'create_workout', 'update_workout', 'create_routine', 'update_routine', 'send_targets', 'change_routine', 'send_short', 'upsert_body_measurement']) {
    check(`hevy-api dispatches ${a}`, src['hevy-api'].includes(`case '${a}':`))
  }
  check('hevy-api still checks the caller against HEVY_USER_ID', /user\.id !== ownerId/.test(src['hevy-api']))
  check('the incremental sync refreshes the exercise library and the account', /syncAllExerciseTemplates\(/.test(src['hevy-incremental-sync']) && /refreshHevyAccount\(/.test(src['hevy-incremental-sync']))
  check('the initial sync pages routine folders and refreshes the account', /syncAllRoutineFolders\(/.test(src['hevy-initial-sync']) && /refreshHevyAccount\(/.test(src['hevy-initial-sync']))
  check('the webhook fetches templates a new workout names', /ensureExerciseTemplates\(supabase, userId, \[workout\]/.test(src['hevy-sync']))
  // Events come newest first (the spec): keep the newest edit of a workout.
  check('events: a workout edited twice keeps its NEWEST version', /if \(!seen \|\| time\(event\.workout\) > time\(seen\)\) toUpdate\.set/.test(src['hevy-incremental-sync']))
  // The cursor is the moment reading began, never "now" after the work.
  check('events cursor = when the sync started reading', /const syncStartedAt = new Date\(\)\.toISOString\(\)[\s\S]*Paginate all events[\s\S]*last_events_since: syncStartedAt/.test(src['hevy-incremental-sync']))
  check('Import all sets the cursor to when it started', /const importStartedAt = new Date\(\)\.toISOString\(\)[\s\S]*last_events_since: importStartedAt/.test(src['hevy-initial-sync']))

  // Body measurements: Hevy's OpenAPI names seven without "_cm".
  console.log('\n== Body measurement names ==')
  for (const f of ['abdomen', 'waist', 'hips', 'left_thigh', 'right_thigh', 'left_calf', 'right_calf']) {
    const read = new RegExp(`${f}_cm: m\\.${f} \\?\\? m\\.${f}_cm \\?\\? null`)
    check(`${f}: both syncs read the spec's name, then ours`, read.test(src['hevy-incremental-sync']) && read.test(src['hevy-initial-sync']))
    check(`${f}: hevy-api sends it to Hevy as "${f}"`, new RegExp(`${f}_cm: '${f}'`).test(src['hevy-api']))
  }
  check('hevy-api maps every key it sends through HEVY_NAME', /hevyBody\[HEVY_NAME\[k\] \?\? k\] = v/.test(src['hevy-api']))

  // The exercise library never fails a Sync; the account says why it failed.
  console.log('\n== What a Sync reports ==')
  const incr = src['hevy-incremental-sync']
  check('Sync reads the library after routines and body measurements, in its own try',
    /await refreshBodyMeasurements\(supabase, user\.id, hevy\)\s*\n\s*\} catch[\s\S]*?let templatesSynced: number \| null = null\s*\n\s*try \{\s*\n\s*templatesSynced = await syncAllExerciseTemplates/.test(incr))
  check('Sync answers exercise_templates (null when not read), templates_added and account_error',
    /exercise_templates: templatesSynced, templates_added: templatesAdded/.test(incr) && /account_error: account\.error/.test(incr))
  check('Import all answers account_error', /account_error: account\.error/.test(src['hevy-initial-sync']))
  check('the missing pass returns the stored workouts Hevy no longer lists (complete listing only)',
    /not_in_hevy_workouts: notInHevy/.test(src['hevy-api']) && /const complete = whole && allNamed/.test(src['hevy-api']) && /if \(complete\) \{\s*\n\s*notInHevy = \[\]/.test(src['hevy-api']))

  // ─── The webhook answers first ────────────────────────────────────────────
  // Hevy removes a webhook that does not answer 200 within 5 seconds (retries after 1, 5 and 15 minutes first;
  // developers.hevy.com/api-key, read 22.12.2026). The whole function runs here: its real handler, a stub Hevy, a stub
  // database, a stand-in for the runtime's EdgeRuntime.waitUntil, and a clock the pauses move (no real waiting).
  console.log('\n== The webhook: 200 first, the work after (hevy-sync, run) ==')
  {
    const SECRET = 'hook-secret-0123456789', API_KEY = 'hevy-key-abcdef'
    const ID = 'b459cba5-cd6d-463c-abd6-54f8eafcadcb' // the shape of a workout id in Hevy's own examples
    const WORKOUT = { id: ID, title: 'Push', routine_id: null, description: null, start_time: '2026-12-22T08:00:00Z', end_time: '2026-12-22T09:00:00Z', updated_at: '2026-12-22T09:00:00Z', created_at: '2026-12-22T09:00:00Z', exercises: [{ index: 0, title: 'Bench', notes: null, exercise_template_id: '79D0BB3A', sets: [{ index: 0, type: 'normal', weight_kg: 60, reps: 8, distance_meters: null, duration_seconds: null, rpe: null, custom_metric: null }] }] }
    const hookJs = transform(src['hevy-sync'].replace(/^import .*$/m, ''), { transforms: ['typescript'] }).code.replace(/^export /gm, '')
    function hook({ env = {}, fetchImpl, dbFails = () => null, runtime = true } = {}) {
      const state = { waited: [], fetched: [], writes: [], logs: [], pauses: [], now: Date.parse('2026-12-22T09:00:05Z'), handler: null }
      const from = (table) => {
        let op = 'select'
        const q = {
          upsert: () => { op = 'upsert'; state.writes.push(`${table}.upsert`); return q }, insert: () => { op = 'insert'; state.writes.push(`${table}.insert`); return q },
          delete: () => { op = 'delete'; state.writes.push(`${table}.delete`); return q }, select: () => q, single: () => q, eq: () => q, in: () => q, order: () => q, range: () => q,
          then: (res, rej) => { const message = dbFails(table, op, state); return Promise.resolve({ data: op === 'select' ? (table === 'hevy_pinned_notes' ? [] : [{ id: '79D0BB3A' }]) : { id: 'row-1' }, error: message ? { message } : null }).then(res, rej) },
        }
        return q
      }
      const fetch = async (url, init) => { state.fetched.push({ url: String(url), headers: init?.headers ?? {}, redirect: init?.redirect, timed: !!init?.signal }); return /\/v1\/pinned_notes\?/.test(String(url)) ? new Response(JSON.stringify({ page: 1, page_count: 0, pinned_notes: [] })) : fetchImpl(String(url), state) }
      const fakeConsole = { error: (...a) => state.logs.push(`error ${a.join(' ')}`), warn: (...a) => state.logs.push(`warn ${a.join(' ')}`), log: () => {} }
      // The function's clock and its pauses: a pause is recorded and moves the clock, and ends at once. A call's own limit
      // (10 s and more, cleared when it ends) is a real timer: nothing here waits for one.
      class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(state.now) } static now() { return state.now } }
      const PAUSES = [20_000, 60_000]
      const instantTimeout = (fn, ms) => { if (!PAUSES.includes(ms)) { const t = setTimeout(fn, ms); return ms >= 10_000 ? t.unref() : t } state.pauses.push(ms); state.now += ms; return setTimeout(fn, 0) }
      const all = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only', HEVY_API_KEY: API_KEY, HEVY_WEBHOOK_SECRET: SECRET, HEVY_USER_ID: '00000000-0000-0000-0000-000000000001', ...env }
      new Function('Deno', 'createClient', 'fetch', 'console', 'EdgeRuntime', 'setTimeout', 'Date', hookJs)(
        { env: { get: n => all[n] }, serve: fn => { state.handler = fn } }, () => ({ from }), fetch, fakeConsole, runtime ? { waitUntil: p => { state.waited.push(p) } } : undefined, instantTimeout, Clock)
      state.call = async (body, { auth = `Bearer ${SECRET}`, method = 'POST' } = {}) => {
        const res = await state.handler(new Request('https://test.invalid/functions/v1/hevy-sync', { method, headers: auth === null ? {} : { authorization: auth }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }))
        return { status: res.status, text: await res.clone().text(), json: await res.json().catch(() => null) }
      }
      state.done = () => Promise.all(state.waited)
      return state
    }
    const ok = (body) => new Response(JSON.stringify(body), { status: 200 })
    const status = (n) => new Response(null, { status: n })
    const never = () => new Promise(() => {})
    const tryLines = (h) => h.logs.filter(l => /^error hevy-sync: try \d of 3 failed: /.test(l))
    const gaveUp = (h) => h.logs.filter(l => /^error hevy-sync: gave up after /.test(l))

    // The door: nothing is answered 200, fetched or queued before the secret matches.
    for (const [label, opts, env] of [['a wrong secret', { auth: 'Bearer wrong' }, {}], ['no Authorization header', { auth: null }, {}], ['the secret without "Bearer "', { auth: SECRET }, {}], ['no secret configured (fail closed)', {}, { HEVY_WEBHOOK_SECRET: undefined }], ['an empty secret configured, an empty Bearer sent', { auth: 'Bearer ' }, { HEVY_WEBHOOK_SECRET: '' }]]) {
      const h = hook({ env, fetchImpl: never })
      const r = await h.call({ workoutId: ID }, opts)
      check(`${label}: 401, nothing fetched, nothing queued`, r.status === 401 && h.fetched.length === 0 && h.waited.length === 0 && h.writes.length === 0)
    }
    for (const [label, body] of [['a body that is not JSON', '{nope'], ['a body with no workoutId', { id: ID }], ['an empty workoutId', { workoutId: '' }]]) {
      const h = hook({ fetchImpl: never })
      const r = await h.call(body)
      check(`${label}: 400 after the secret check, nothing fetched, nothing queued`, r.status === 400 && h.fetched.length === 0 && h.waited.length === 0)
    }
    // The id becomes part of an address asked with the owner's key: only Hevy's own id shape goes on.
    for (const [label, id] of [
      ['a traversal id (../exercise_templates/79D0BB3A)', '../exercise_templates/79D0BB3A'], ['an object', { $ne: null }], ['a 65-character id', 'a'.repeat(65)],
      ['a number', 12345], ['a list', [ID]], ['true', true], ['an id with a slash', `${ID}/images`], ['an id with a question mark', `${ID}?x=1`], ['an id with a percent sign', 'w%2F..%2Froutines'],
      ['an id with a space', 'w 1'], ['an id with a dot', 'w.1'], ['an id with a line break', `${ID}\n`], ['a full address', 'https://evil.example/x'],
    ]) {
      const h = hook({ fetchImpl: never })
      const r = await h.call({ workoutId: id })
      check(`a workoutId that is ${label}: 400, nothing fetched, nothing queued, and the answer does not repeat it`, r.status === 400 && h.fetched.length === 0 && h.waited.length === 0 && h.writes.length === 0 && r.json?.error === 'Bad request: workoutId is not an id' && (typeof id !== 'string' || !r.text.includes(id)), r)
    }
    for (const [label, id] of [['a UUID', ID], ['8 hex characters', 'D04AC939'], ['a 64-character id', 'a'.repeat(64)], ['letters, digits, - and _', 'Ab_9-z']]) {
      const h = hook({ fetchImpl: never })
      const r = await h.call({ workoutId: id })
      check(`a workoutId that is ${label} goes on: 200, one read of exactly that workout`, r.status === 200 && h.fetched.length === 1 && h.fetched[0].url === `https://api.hevyapp.com/v1/workouts/${id}`)
    }
    check('the id is tested with the file\'s own id pattern before the answer, and encoded where it joins the path', /if \(typeof id !== 'string' \|\| !HEVY_TEMPLATE_ID\.test\(id\)\) throw new Error\('workoutId is not an id'\)/.test(src['hevy-sync']) && /const HEVY_TEMPLATE_ID = \/\^\[A-Za-z0-9_-\]\{1,64\}\$\//.test(src['hevy-sync']) && /hevyGet\(`\/v1\/workouts\/\$\{encodeURIComponent\(workoutId\)\}`, hevy\)/.test(src['hevy-sync']) && !/\/v1\/workouts\/\$\{workoutId\}/.test(src['hevy-sync']))

    // 200 before the work: Hevy that never answers does not hold the answer back.
    let h = hook({ fetchImpl: never })
    let r = await Promise.race([h.call({ workoutId: ID }), new Promise(res => setTimeout(() => res({ status: 'no answer' }), 500))])
    check('a delivery is answered 200 while Hevy\'s own API has not answered yet: the work is handed to EdgeRuntime.waitUntil, not awaited', r.status === 200 && r.json?.ok === true && r.json.workoutId === ID && h.waited.length === 1 && h.fetched.length === 1 && h.writes.length === 0, r)
    check('…the workout is asked for by its id, the key only in the api-key header, no redirect followed, with a time limit', h.fetched[0].url === `https://api.hevyapp.com/v1/workouts/${ID}` && h.fetched[0].headers['api-key'] === API_KEY && !h.fetched[0].url.includes(API_KEY) && h.fetched[0].redirect === 'error' && h.fetched[0].timed === true)

    // A failure is tried twice more, after 20 s and 60 s (Hevy no longer retries: it got its 200). Still 200 to Hevy.
    h = hook({ fetchImpl: async (_u, st) => (st.fetched.length === 1 ? status(500) : ok(WORKOUT)) })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('Hevy fails once, then answers: 200 at once, one pause of 20 s, the second try stores the workout (then the pinned notes are asked for, 243); the failure is logged with a fixed path', r.status === 200 && h.fetched.length === 3 && h.fetched.at(-1).url === 'https://api.hevyapp.com/v1/pinned_notes?page=1&pageSize=100' && h.pauses.join() === '20000' && h.writes.join() === 'hevy_workouts.upsert,hevy_workout_exercises.delete,hevy_workout_exercises.insert,hevy_sets.insert' && h.logs.join('|') === 'error hevy-sync: try 1 of 3 failed: GET /v1/workouts/{id}: Hevy has a problem on its side (HTTP 500) — try again in a few minutes', [h.pauses, h.logs, h.writes])
    h = hook({ fetchImpl: async () => status(500) })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('Hevy fails three times: still 200, pauses of 20 s and 60 s, three tries and no fourth, nothing written', r.status === 200 && h.fetched.length === 3 && h.pauses.join() === '20000,60000' && h.writes.length === 0, [h.fetched.length, h.pauses])
    check('…each failure is logged, and the last line says plainly that the workout is not stored and where to get it', tryLines(h).length === 3 && h.logs.length === 4 && h.logs[3] === 'error hevy-sync: gave up after 3 tries: the workout is NOT stored. Training → Sync reads it.' && tryLines(h).every((l, i) => l === `error hevy-sync: try ${i + 1} of 3 failed: GET /v1/workouts/{id}: Hevy has a problem on its side (HTTP 500) — try again in a few minutes`), h.logs)
    h = hook({ fetchImpl: async (u) => { throw new Error(`error sending request for url (${u}): connection reset`) } })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('the network failing: still 200, three tries; a network error\'s own text (it holds the address) never reaches the log', r.status === 200 && h.fetched.length === 3 && tryLines(h)[0] === 'error hevy-sync: try 1 of 3 failed: GET /v1/workouts/{id}: Hevy could not be reached — try again in a few minutes' && gaveUp(h).length === 1, h.logs)
    h = hook({ fetchImpl: async () => ok({ nothing: true }) })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('an answer with no workout in it: still 200, tried three times, logged, nothing written', r.status === 200 && h.fetched.length === 3 && /^error hevy-sync: try 1 of 3 failed: GET \/v1\/workouts\/\{id\}: no workout in Hevy response$/.test(h.logs[0] ?? '') && h.writes.length === 0 && gaveUp(h).length === 1, h.logs)
    h = hook({ fetchImpl: async () => ok(WORKOUT), dbFails: (table) => (table === 'hevy_workouts' ? `database is down (id ${ID})` : null) })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('the database failing three times: still 200, the workout read again each try, each failure logged (without the id), then given up', r.status === 200 && h.fetched.length === 3 && tryLines(h).length === 3 && tryLines(h)[2] === 'error hevy-sync: try 3 of 3 failed: storing the workout: database is down (id {id})' && gaveUp(h).length === 1, h.logs)
    let dbCalls = 0
    h = hook({ fetchImpl: async () => ok(WORKOUT), dbFails: (table) => (table === 'hevy_workouts' && ++dbCalls === 1 ? 'deadlock detected' : null) })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('the database failing once, then working: the second try stores the workout (storing twice is safe: an upsert, then its exercises replaced)', r.status === 200 && h.pauses.join() === '20000' && h.writes.slice(-3).join() === 'hevy_workout_exercises.delete,hevy_workout_exercises.insert,hevy_sets.insert' && h.logs.length === 1 && gaveUp(h).length === 0, [h.writes, h.logs])
    for (const hh of [h]) check('no log line ever holds the webhook secret, the API key or the workout\'s id', !hh.logs.join(' ').includes(SECRET) && !hh.logs.join(' ').includes(API_KEY) && !hh.logs.join(' ').includes(ID))
    {
      const all = []
      for (const impl of [async () => status(500), async (u) => { throw new Error(`fetch failed ${u}`) }, async () => ok({ nothing: true })]) { const x = hook({ fetchImpl: impl }); await x.call({ workoutId: ID }); await x.done(); all.push(...x.logs) }
      check('…in none of the failures above', all.length === 12 && !all.some(l => l.includes(ID) || l.includes(API_KEY) || l.includes(SECRET)), all)
    }
    // A slow failure: the tries must end inside the worker's life, so a try that could not is not started.
    h = hook({ fetchImpl: async (_u, st) => { st.now += 45_000; return status(503) } })
    r = await h.call({ workoutId: ID })
    await h.done()
    check('tries that each take 45 s: the second pause (60 s) would end past the 120 s budget, so it gives up after two tries and says so', h.fetched.length === 2 && h.pauses.join() === '20000' && h.logs[2] === 'error hevy-sync: gave up after 2 tries: the workout is NOT stored. Training → Sync reads it.', [h.fetched.length, h.pauses, h.logs])
    check('the pauses and the budget are what the comment says: 20 s, 60 s, 10 s a read, 120 s in all — inside the 150 s a worker lives', /const RETRY_PAUSES_MS = \[20_000, 60_000\]/.test(src['hevy-sync']) && /const WORK_BUDGET_MS = 120_000/.test(src['hevy-sync']) && /const HEVY_FETCH_MS = 10_000/.test(src['hevy-sync']) && /askHevy\(path, hevy, \{\}, 'never', HEVY_FETCH_MS\)/.test(src['hevy-sync']))

    // The work itself is what it was: the workout stored, then its exercise templates checked.
    h = hook({ fetchImpl: async () => ok(WORKOUT) })
    r = await h.call({ workoutId: ID })
    check('a good delivery: 200 at once…', r.status === 200 && h.waited.length === 1)
    await h.done()
    check('…and after it the workout is stored as before (row, old exercises out, exercises and sets in), in one try, with nothing logged and no pause; one more read follows, of the pinned notes (243: verify-hevy-notes-pictures)', h.writes.join() === 'hevy_workouts.upsert,hevy_workout_exercises.delete,hevy_workout_exercises.insert,hevy_sets.insert' && h.logs.length === 0 && h.pauses.length === 0 && h.fetched.length === 2 && h.fetched[0].url === `https://api.hevyapp.com/v1/workouts/${ID}` && h.fetched.at(-1).url === 'https://api.hevyapp.com/v1/pinned_notes?page=1&pageSize=100', h.writes)
    h = hook({ fetchImpl: async () => ok({ workout: WORKOUT }) })
    await h.call({ workoutId: ID })
    await h.done()
    check('…the wrapped shape { workout } is still read', h.writes[0] === 'hevy_workouts.upsert')
    h = hook({ fetchImpl: async () => ok(WORKOUT), runtime: false })
    r = await h.call({ workoutId: ID })
    check('without the runtime\'s waitUntil (a local run) the work is awaited, never dropped: 200 after it is stored', r.status === 200 && h.writes.includes('hevy_sets.insert'))
    h = hook({ fetchImpl: never })
    check('GET is 405 and OPTIONS 204, as before', (await h.call(null, { method: 'GET' })).status === 405 && (await h.handler(new Request('https://test.invalid/x', { method: 'OPTIONS' }))).status === 204)

    const serve = src['hevy-sync'].slice(src['hevy-sync'].indexOf('Deno.serve('))
    check('in the handler the secret is compared with sameSecret (constant time) before the body is read, and 200 comes only after both', serve.indexOf('sameSecret(authHeader') > 0 && serve.indexOf('sameSecret(authHeader') < serve.indexOf('req.json()') && serve.indexOf('req.json()') < serve.indexOf('HEVY_TEMPLATE_ID.test(id)') && serve.indexOf('HEVY_TEMPLATE_ID.test(id)') < serve.indexOf('EdgeRuntime.waitUntil(work)') && serve.indexOf('EdgeRuntime.waitUntil(work)') < serve.indexOf('status: 200') && !/authHeader\s*(===|!==)/.test(serve))
    check('the handler answers only 204, 405, 401, 500 (no user id configured), 400 and 200: a failed fetch or store is never a 5xx to Hevy', (serve.match(/status: \d{3}/g) || []).join() === 'status: 204,status: 405,status: 401,status: 500,status: 400,status: 200')
    // Nothing reads this function's answer: Hevy wants the status only, and the app never calls it.
    const srcFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f))
    const callers = srcFiles.filter(f => /invoke\(\s*['"]hevy-sync['"]|functions\/v1\/hevy-sync/.test(fs.readFileSync(path.join(root, 'src', f), 'utf8')))
    check('the app never calls hevy-sync, so no screen reads its answer (templates_added is hevy-incremental-sync\'s field)', callers.length === 0 && /templates_added: templatesAdded/.test(src['hevy-incremental-sync']) && !/templates_added/.test(serve), callers)
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
