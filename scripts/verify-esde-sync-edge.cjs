#!/usr/bin/env node
/*
 * Verification — the esde-sync edge function's own handler (ES-DE sync v2, 21.12.2026), run for real with Node's
 * type stripping and a fake database that records every query: the secret check before anything is read, the action
 * allow-list, inventory's paging and scope, play_queue's variant choice and order, report_run's field-by-field
 * validation, the favorite flag on create and update, and the two retired functions (esde-media-sync,
 * esde-content-sync) gone for good: no folder, no config.toml entry, the deploy step that deletes them, no caller.
 *
 *   Run:  node scripts/verify-esde-sync-edge.cjs      (Node 22.13+ for node:module's stripTypeScriptTypes)
 */
const fs = require('node:fs')
const path = require('node:path')
const { stripTypeScriptTypes } = require('node:module')

const REPO = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(REPO, f), 'utf8')
let ok = 0, bad = 0
const check = (n, c, d) => { if (c) { ok++; console.log('  ✓', n) } else { bad++; console.log('  ✗', n, d ?? '') } }

const USER = '00000000-0000-0000-0000-000000000001'
const env = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-only', ESDE_SYNC_SECRET: 'test-secret', HEVY_USER_ID: USER }

// A fake supabase client: every awaited query is logged and answered by `respond(q)`.
let respond = () => ({ data: [], error: null })
let log = []
function from(table) {
  const q = { table, op: 'select', cols: null, filters: [], orders: [], range: null, limit: null, rows: null, patch: null }
  const b = {
    select(cols) { if (q.op === 'select') q.cols = cols; return b },
    insert(rows) { q.op = 'insert'; q.rows = rows; return b },
    update(patch) { q.op = 'update'; q.patch = patch; return b },
    delete() { q.op = 'delete'; return b },
    eq(c, v) { q.filters.push(['eq', c, v]); return b },
    neq(c, v) { q.filters.push(['neq', c, v]); return b },
    not(c, o, v) { q.filters.push(['not', c, o, v]); return b },
    in(c, v) { q.filters.push(['in', c, v]); return b },
    lt(c, v) { q.filters.push(['lt', c, v]); return b },
    order(c, o) { q.orders.push([c, o?.ascending !== false]); return b },
    range(a, z) { q.range = [a, z]; return b },
    limit(n) { q.limit = n; return b },
    then(res, rej) { log.push(q); return Promise.resolve(respond(q)).then(res, rej) },
  }
  return b
}
const has = (q, ...f) => q.filters.some(x => JSON.stringify(x) === JSON.stringify(f))

let handler
const source = read('supabase/functions/esde-sync/index.ts').replace(/^import .*createClient.*$/m, '')
new Function('Deno', 'createClient', stripTypeScriptTypes(source))(
  { env: { get: name => env[name] }, serve: fn => { handler = fn } }, () => ({ from }))

async function call(body, { secret = 'test-secret', method = 'POST', raw } = {}) {
  log = []
  const res = await handler(new Request('https://test.invalid/functions/v1/esde-sync', {
    method, headers: secret === null ? {} : { 'x-esde-secret': secret },
    body: method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined,
  }))
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, queries: log }
}

const validRun = () => ({
  started_at: '2026-12-21T22:00:00Z', finished_at: '2026-12-21T22:00:40.123Z', trigger: 'sleep', status: 'ok',
  games_on_card: 1200, created: 1, updated: 3, queue_games: 12, failures_since_last_ok: 0, error: null,
  health: { no_cover: 4, systems: { snes: 120 } }, script_version: '2.0.0',
})

;(async () => {
  console.log('1. the door')
  {
    const r = await call({ action: 'inventory' }, { secret: 'wrong' })
    check('a wrong secret is 401 and reads nothing', r.status === 401 && r.queries.length === 0)
    const n = await call({ action: 'inventory' }, { secret: null })
    check('no secret is 401', n.status === 401 && n.queries.length === 0)
    const g = await call(null, { method: 'GET' })
    check('GET is 405', g.status === 405)
    const o = await handler(new Request('https://test.invalid', { method: 'OPTIONS' }))
    check('OPTIONS answers the preflight and lists x-esde-secret', o.status === 204 && /x-esde-secret/.test(o.headers.get('access-control-allow-headers') ?? ''))
    for (const [label, raw] of [['not JSON', '{'], ['an array', '[]'], ['null', 'null'], ['a string', '"x"']]) {
      const x = await call(null, { raw })
      check(`a body that is ${label} is 400 and reads nothing`, x.status === 400 && x.queries.length === 0)
    }
    for (const action of ['upload_cover', 'delete_variants', 'asset', 'snapshot', 42, '']) {
      const x = await call({ action })
      check(`action ${JSON.stringify(action)} is refused (400) and reads nothing`, x.status === 400 && x.queries.length === 0)
    }
  }

  console.log('2. inventory')
  {
    for (const page of [-1, 1.5, '0', 10000, true]) {
      const r = await call({ action: 'inventory', page })
      check(`page ${JSON.stringify(page)} is 400 and reads nothing`, r.status === 400 && r.queries.length === 0)
    }
    respond = () => ({ data: Array.from({ length: 500 }, (_, i) => ({ esde_system: 'snes', esde_path: `./g${i}.sfc`, id: 'x', title: 'leak' })), error: null })
    const r = await call({ action: 'inventory', page: 2, user_id: 'someone-else' })
    const q = r.queries[0]
    check('one read of game_platforms', r.queries.length === 1 && q.table === 'game_platforms' && q.op === 'select')
    check('scoped to the configured account, never one the body names', has(q, 'eq', 'user_id', USER) && !q.filters.some(f => f[2] === 'someone-else'))
    check('only variants with an ES-DE path', has(q, 'not', 'esde_path', 'is', null))
    check('ordered by id, 500 per page (page 2 = rows 1000-1499)', JSON.stringify(q.orders) === '[["id",true]]' && JSON.stringify(q.range) === '[1000,1499]')
    check('answers keys only, and more = true on a full page', r.status === 200 && r.json.more === true && r.json.variants.length === 500
      && JSON.stringify(Object.keys(r.json.variants[0]).sort()) === '["esde_path","esde_system"]')
    respond = () => ({ data: [{ esde_system: 'nes', esde_path: './a.nes' }], error: null })
    const s = await call({ action: 'inventory' })
    check('no page means page 0; a short page means more = false', JSON.stringify(s.queries[0].range) === '[0,499]' && s.json.more === false)
  }

  console.log('3. play_queue')
  {
    const games = [
      { id: 'g-a', title: 'Alpha', play_order: 1 },
      { id: 'g-b', title: 'Beta', play_order: 2 },
      { id: 'g-c', title: 'Gamma (no ES-DE copy)', play_order: 3 },
      { id: 'g-d', title: 'Delta', play_order: 4 },
    ]
    const variants = [
      { id: 'v-2', game_id: 'g-a', esde_system: 'snes', esde_path: './Alpha (E).sfc', is_primary_variant: false },
      { id: 'v-9', game_id: 'g-a', esde_system: 'snes', esde_path: './Alpha (U).sfc', is_primary_variant: true },
      { id: 'v-7', game_id: 'g-b', esde_system: 'gb', esde_path: './Beta B.gb', is_primary_variant: false },
      { id: 'v-3', game_id: 'g-b', esde_system: 'gb', esde_path: './Beta A.gb', is_primary_variant: false },
      { id: 'v-5', game_id: 'g-d', esde_system: 'nes', esde_path: './Delta.nes', is_primary_variant: false },
    ]
    respond = q => ({ data: q.table === 'games' ? games : variants, error: null })
    const r = await call({ action: 'play_queue' })
    const gq = r.queries.find(q => q.table === 'games'), vq = r.queries.find(q => q.table === 'game_platforms')
    check('the queue is read as the board reads it: queued, not hidden, play order then title then id', !!gq
      && has(gq, 'eq', 'user_id', USER) && has(gq, 'not', 'play_order', 'is', null) && has(gq, 'neq', 'play_status', 'hidden')
      && JSON.stringify(gq.orders) === '[["play_order",true],["title",true],["id",true]]')
    check('variants are read for those games only, the account\'s, with an ES-DE path', !!vq && has(vq, 'eq', 'user_id', USER)
      && has(vq, 'not', 'esde_path', 'is', null) && JSON.stringify(vq.filters.find(f => f[0] === 'in')) === '["in","game_id",["g-a","g-b","g-c","g-d"]]')
    const out = r.json?.games ?? []
    check('the primary variant wins', out[0]?.path === './Alpha (U).sfc' && out[0]?.system === 'snes' && out[0]?.title === 'Alpha')
    check('without a primary, the lowest id wins', out[1]?.path === './Beta A.gb')
    check('a game with no ES-DE variant is left out and counted', out.length === 3 && r.json.skipped === 1)
    check('order is the place in the board\'s queue (gaps where a game was skipped)', JSON.stringify(out.map(g => g.order)) === '[1,2,4]')
    check('each entry is system, path, title and order only', JSON.stringify(Object.keys(out[0] ?? {}).sort()) === '["order","path","system","title"]')
  }

  console.log('4. report_run')
  {
    let inserted = null
    respond = q => {
      if (q.op === 'insert') { inserted = q.rows; return { data: null, error: null } }
      return { data: [], error: null }
    }
    const before = Date.now()
    const r = await call({ action: 'report_run', run: validRun() })
    const ins = r.queries.find(q => q.op === 'insert'), del = r.queries.find(q => q.op === 'delete')
    check('a valid run is stored once, for the configured account', r.status === 200 && r.json.status === 'ok' && ins?.table === 'esde_sync_runs'
      && inserted?.user_id === USER && inserted.trigger === 'sleep' && inserted.games_on_card === 1200 && inserted.script_version === '2.0.0')
    check('its times are stored as UTC instants', inserted?.started_at === '2026-12-21T22:00:00.000Z' && inserted?.finished_at === '2026-12-21T22:00:40.123Z')
    const cut = Date.parse(del?.filters.find(f => f[0] === 'lt')?.[2] ?? '')
    check('then this account\'s runs older than 180 days are deleted', del?.table === 'esde_sync_runs' && has(del, 'eq', 'user_id', USER)
      && Math.abs(before - 180 * 86400000 - cut) < 60000)
    {
      const run = validRun(); delete run.error; delete run.health; delete run.queue_games
      inserted = null
      const x = await call({ action: 'report_run', run })
      check('error, health and a count may be left out (null, {}, 0)', x.status === 200 && inserted?.error === null
        && JSON.stringify(inserted?.health) === '{}' && inserted?.queue_games === 0)
    }
    {
      const run = validRun(); run.started_at = '2026-12-21T23:00:00+01:00'; run.finished_at = '2026-12-21T23:00:30+01:00'
      inserted = null
      const x = await call({ action: 'report_run', run })
      check('an offset other than Z is read as the instant it names', x.status === 200 && inserted?.started_at === '2026-12-21T22:00:00.000Z')
    }
    respond = q => (q.op === 'select' ? { data: [{ id: 'r1' }], error: null } : { data: null, error: null })
    const d = await call({ action: 'report_run', run: validRun() })
    check('a re-sent identical run is not stored twice', d.status === 200 && d.json.duplicate === true && !d.queries.some(q => q.op === 'insert'))
    respond = q => (q.op === 'insert' ? { data: null, error: { code: '23514', message: 'check' } } : { data: [], error: null })
    const c = await call({ action: 'report_run', run: validRun() })
    check('a run the table\'s checks refuse is 400, not a server error', c.status === 400)

    respond = () => ({ data: [], error: null })
    const future = new Date(Date.now() + 3 * 86400000).toISOString()
    const bads = [
      ['no run', undefined],
      ['run is an array', []],
      ['an unknown field', { extra: 1 }],
      ['user_id in the run', { user_id: 'someone-else' }],
      ['trigger cron', { trigger: 'cron' }],
      ['status partial', { status: 'partial' }],
      ['a negative count', { created: -1 }],
      ['a fractional count', { updated: 1.5 }],
      ['a count as text', { games_on_card: '1200' }],
      ['a count over 1,000,000', { queue_games: 1000001 }],
      ['a time with no offset', { started_at: '2026-12-21T22:00:00' }],
      ['a date-only time', { started_at: '2026-12-21' }],
      ['30 February', { started_at: '2026-02-30T22:00:00Z', finished_at: '2026-02-30T22:01:00Z' }],
      ['month 13', { started_at: '2026-13-01T22:00:00Z' }],
      ['hour 24', { started_at: '2026-12-21T24:00:00Z' }],
      ['an offset over 14 hours', { started_at: '2026-12-21T22:00:00+15:00' }],
      ['ES-DE\'s own time format', { started_at: '20261221T220000' }],
      ['finished before started', { finished_at: '2026-12-21T21:59:59Z' }],
      ['a run over a day long', { finished_at: '2026-12-23T22:00:00Z' }],
      ['a finish days ahead of the server', { started_at: future, finished_at: future }],
      ['a start before 2020', { started_at: '2019-12-31T23:59:59Z', finished_at: '2020-01-01T00:00:10Z' }],
      ['an empty error', { error: '' }],
      ['an error of spaces', { error: '   ' }],
      ['an error over 500 characters', { error: 'x'.repeat(501) }],
      ['an error with a NUL', { error: 'bad\u0000byte' }],
      ['an error that is not text', { error: 404 }],
      ['health as an array', { health: [] }],
      ['health as text', { health: 'fine' }],
      ['health over 16 KB', { health: { notes: 'a'.repeat(16400) } }],
      ['health nested 5 deep', { health: { a: { b: { c: { d: { e: 1 } } } } } }],
      ['health with a control character', { health: { note: 'x\u0001y' } }],
      ['an empty script version', { script_version: '' }],
      ['a script version over 32 characters', { script_version: '1'.repeat(33) }],
      ['a script version with a space', { script_version: '2.0 beta' }],
      ['a script version that is a number', { script_version: 2 }],
    ]
    for (const [label, patch] of bads) {
      const run = patch === undefined ? undefined : Array.isArray(patch) ? patch : { ...validRun(), ...patch }
      const x = await call({ action: 'report_run', run })
      check(`refused: ${label} (400, nothing written)`, x.status === 400 && x.json?.status === 'validation_error'
        && !x.queries.some(q => q.op !== 'select'), `${x.status} ${JSON.stringify(x.json)}`)
    }
    {
      const x = await call({ action: 'report_run', run: { ...validRun(), error: 'x'.repeat(500), script_version: '9'.repeat(32), games_on_card: 1000000 } })
      check('the bounds themselves pass (500-character error, 32-character version, 1,000,000)', x.status === 200)
    }
  }

  console.log('5. import_esde_games: the favorite flag')
  {
    const writes = []
    let existing = []
    let variantsForRollUp = []
    respond = q => {
      if (q.op !== 'select') { writes.push(q); return { data: null, error: null } }
      if (q.table === 'game_platforms' && q.cols?.includes('esde_system')) return { data: existing, error: null }
      if (q.table === 'game_platforms') return { data: variantsForRollUp, error: null }
      if (q.table === 'games') return { data: [{ id: 'g-old', play_status: 'backlog' }], error: null }
      return { data: [], error: null }
    }
    const entry = (over = {}) => ({ system: 'snes', path: './Zelda.sfc', name: 'Zelda', playcount: '2', playtime: '600', ...over })

    const bad = await call({ action: 'import_esde_games', games: [entry({ favorite: 'true' })] })
    check('favorite as the text "true" refuses the batch before any read or write', bad.status === 400 && bad.queries.length === 0)
    const bad2 = await call({ games: [entry(), entry({ path: './Other.sfc', favorite: 1 })] })
    check('a bad favorite on one entry refuses the whole batch, naming that entry', bad2.status === 400 && typeof bad2.json?.errors?.[1] === 'string' && bad2.queries.length === 0)

    writes.length = 0; existing = []
    const c1 = await call({ games: [entry({ favorite: true }), entry({ path: './Plain.sfc', name: 'Plain' })] })
    const gIns = writes.find(w => w.table === 'games' && w.op === 'insert'), pIns = writes.find(w => w.table === 'game_platforms' && w.op === 'insert')
    check('a new game: the variant and the game take the favorite', c1.status === 200 && pIns?.rows[0].esde_favorite === true && gIns?.rows[0].esde_favorite === true)
    check('a new game sent without favorite: null on both (never reported)', pIns?.rows[1].esde_favorite === null && gIns?.rows[1].esde_favorite === null)
    check('the default action is still import_esde_games', c1.json?.created === 2)

    writes.length = 0
    existing = [{ id: 'p-old', game_id: 'g-old', esde_system: 'snes', esde_path: './Zelda.sfc' }]
    variantsForRollUp = [
      { game_id: 'g-old', esde_playcount: 2, esde_playtime_seconds: 600, esde_last_played: null, esde_favorite: false },
      { game_id: 'g-old', esde_playcount: 1, esde_playtime_seconds: 60, esde_last_played: null, esde_favorite: true },
    ]
    const u1 = await call({ games: [entry({ favorite: false })] })
    const pUpd = writes.find(w => w.table === 'game_platforms' && w.op === 'update')
    const gUpd = writes.find(w => w.table === 'games' && w.op === 'update')
    check('a known game: the variant\'s favorite is updated with the play figures', u1.status === 200 && pUpd?.patch.esde_favorite === false
      && pUpd?.patch.esde_playtime_seconds === 600 && has(pUpd, 'eq', 'user_id', USER))
    check('and the game takes the roll-up of all its variants (any favorite → true)', gUpd?.patch.esde_favorite === true && has(gUpd, 'eq', 'user_id', USER))

    writes.length = 0
    variantsForRollUp = [{ game_id: 'g-old', esde_playcount: 2, esde_playtime_seconds: 600, esde_last_played: null, esde_favorite: null }]
    await call({ games: [entry()] })
    const pUpd2 = writes.find(w => w.table === 'game_platforms' && w.op === 'update')
    const gUpd2 = writes.find(w => w.table === 'games' && w.op === 'update')
    check('a known game sent without favorite keeps its stored flag (not in the update)', pUpd2 && !('esde_favorite' in pUpd2.patch))
    check('a game whose variants never reported rolls up to null', gUpd2 && gUpd2.patch.esde_favorite === null)
    check('the import still writes no title or description to a known game', pUpd2 && !('title' in pUpd2.patch) && gUpd2 && !('title' in gUpd2.patch) && !('description' in gUpd2.patch))
  }

  console.log('6. the retired functions are gone')
  {
    for (const fn of ['esde-media-sync', 'esde-content-sync']) {
      check(`supabase/functions/${fn} does not exist (a folder would be deployed again by the next merge)`, !fs.existsSync(path.join(REPO, 'supabase/functions', fn)))
      check(`supabase/config.toml does not list ${fn}`, !new RegExp(`functions\\.${fn}\\b`).test(read('supabase/config.toml')))
    }
    const deploy = read('.github/workflows/deploy.yml')
    const name = '- name: Delete the retired ES-DE media and content functions'
    const at = deploy.indexOf(name)
    const step = at > 0 ? deploy.slice(at, deploy.indexOf('\n\n', at) > 0 ? deploy.indexOf('\n\n', at) : undefined) : ''
    const fnDeploy = deploy.indexOf('- name: Edge functions')
    check('deploy.yml deletes them after the functions deploy', fnDeploy > 0 && at > fnDeploy)
    check('the step names both, with the project ref and the access token', /for fn in esde-media-sync esde-content-sync; do/.test(step)
      && /supabase functions delete "\$fn" --project-ref "\$SUPABASE_PROJECT_REF" --yes/.test(step) && /SUPABASE_ACCESS_TOKEN/.test(step))
    check('the step fails loudly and lists first, so "already gone" is success', /set -euo pipefail/.test(step)
      && /supabase functions list --project-ref/.test(step) && !/\|\|\s*true/.test(step))
    check('the step is skipped on a dry run like the deploy above it', /env\.DRY_RUN != 'true'/.test(step))
    const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out) } else out.push(p) } return out }
    const code = ['src', 'supabase/functions', '.github', 'scripts/deploy'].flatMap(r => walk(path.join(REPO, r))).filter(f => /\.(ts|tsx|yml|toml|mjs|cjs)$/.test(f))
    const callers = code.filter(f => /functions\/v1\/esde-(media|content)-sync|invoke\(\s*['"`]esde-(media|content)-sync|edgeFunctions:[^\n]*esde-(media|content)-sync/.test(fs.readFileSync(f, 'utf8')))
    check('nothing calls or lists them (app, functions, registry, workflows)', callers.length === 0, callers.join(', '))
  }

  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
