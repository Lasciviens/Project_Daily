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
  const q = { table, op: 'select', cols: null, count: null, filters: [], orders: [], range: null, limit: null, rows: null, patch: null }
  const b = {
    select(cols, opts) { if (q.op === 'select') { q.cols = cols; q.count = opts?.count ?? null } return b },
    insert(rows) { q.op = 'insert'; q.rows = rows; return b },
    update(patch) { q.op = 'update'; q.patch = patch; return b },
    delete() { q.op = 'delete'; return b },
    eq(c, v) { q.filters.push(['eq', c, v]); return b },
    neq(c, v) { q.filters.push(['neq', c, v]); return b },
    not(c, o, v) { q.filters.push(['not', c, o, v]); return b },
    in(c, v) { q.filters.push(['in', c, v]); return b },
    lt(c, v) { q.filters.push(['lt', c, v]); return b },
    gte(c, v) { q.filters.push(['gte', c, v]); return b },
    order(c, o) { q.orders.push([c, o?.ascending !== false]); return b },
    range(a, z) { q.range = [a, z]; return b },
    limit(n) { q.limit = n; return b },
    then(res, rej) { log.push(q); return Promise.resolve(respond(q)).then(res, rej) },
  }
  return b
}
const has = (q, ...f) => q.filters.some(x => JSON.stringify(x) === JSON.stringify(f))

let handler
const logged = []
const realError = console.error
console.error = (...a) => { logged.push(a.join(' ')) }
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
    check('it says that an entry may bring its file\'s hashes (the device sends none to a board that does not)', s.json.rom_hashes === true)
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

  console.log('6. report_run: the daily cap and the count prune')
  {
    let inserted = 0
    let counted = 99
    respond = q => {
      if (q.op === 'insert') { inserted++; return { data: null, error: null } }
      if (q.op === 'select' && q.count === 'exact') return { data: null, count: counted, error: null }
      return { data: [], error: null }
    }
    const ok = await call({ action: 'report_run', run: validRun() })
    const cq = ok.queries.find(q => q.count === 'exact')
    check('the 100th run of a day is stored', ok.status === 200 && inserted === 1)
    check('the day is counted by the server\'s clock, for this account', !!cq && has(cq, 'eq', 'user_id', USER)
      && Math.abs(Date.parse(cq.filters.find(f => f[0] === 'gte')?.[1] === 'created_at' ? cq.filters.find(f => f[0] === 'gte')[2] : '') - (Date.now() - 86400000)) < 60000)
    counted = 100; inserted = 0
    const full = await call({ action: 'report_run', run: validRun() })
    check('the 101st is refused with 409 too_many_runs and nothing is written', full.status === 409 && full.json?.status === 'error'
      && full.json?.error === 'too_many_runs' && inserted === 0 && !full.queries.some(q => q.op === 'insert' || q.op === 'delete'))
    respond = q => (q.op === 'select' && q.count !== 'exact' && q.filters.some(f => f[1] === 'started_at') ? { data: [{ id: 'r1' }], error: null }
      : q.op === 'select' && q.count === 'exact' ? { data: null, count: 500, error: null } : { data: [], error: null })
    const dup = await call({ action: 'report_run', run: validRun() })
    check('a re-sent run is still answered ok at the cap (it is already stored)', dup.status === 200 && dup.json?.duplicate === true)
    const extra = Array.from({ length: 250 }, (_, i) => ({ id: `old-${i}` }))
    const deletes = []
    respond = q => {
      if (q.op === 'delete') { deletes.push(q); return { data: null, error: null } }
      if (q.op === 'select' && q.count === 'exact') return { data: null, count: 3, error: null }
      if (q.op === 'select' && q.range) return { data: extra, error: null }
      return { data: [], error: null }
    }
    const pr = await call({ action: 'report_run', run: validRun() })
    const listQ = pr.queries.find(q => q.op === 'select' && q.range)
    check('runs past the newest 2,000 are listed newest first', !!listQ && JSON.stringify(listQ.range) === '[2000,2999]'
      && JSON.stringify(listQ.orders) === '[["finished_at",false],["id",false]]' && has(listQ, 'eq', 'user_id', USER))
    const byId = deletes.filter(d => d.filters.some(f => f[0] === 'in'))
    check('and deleted for this account, 100 ids a request', pr.status === 200 && byId.length === 3
      && byId.every(d => has(d, 'eq', 'user_id', USER)) && byId.map(d => d.filters.find(f => f[0] === 'in')[2].length).join() === '100,100,50')
  }

  console.log('7. import_esde_games: limits, figures, the create path')
  {
    const writes = []
    let existing = []
    let failPlatformInsert = false
    respond = q => {
      if (q.op === 'insert' && q.table === 'game_platforms' && failPlatformInsert) { writes.push(q); return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "game_platforms_esde_key" (secret detail)' } } }
      if (q.op !== 'select') { writes.push(q); return { data: null, error: null } }
      if (q.table === 'game_platforms' && q.cols?.includes('esde_system')) return { data: existing, error: null }
      if (q.table === 'game_platforms') return { data: [{ game_id: 'g-old', esde_playcount: 2, esde_playtime_seconds: 600, esde_last_played: null, esde_favorite: null }], error: null }
      if (q.table === 'games') return { data: [{ id: 'g-old', play_status: 'backlog' }], error: null }
      return { data: [], error: null }
    }
    const entry = (over = {}) => ({ system: 'snes', path: './Zelda.sfc', name: 'Zelda', ...over })
    for (const [label, over] of [
      ['a title over 500 characters', { name: 'x'.repeat(501) }],
      ['a description over 20,000 characters', { desc: 'x'.repeat(20001) }],
      ['a developer over 500 characters', { developer: 'x'.repeat(501) }],
      ['a publisher over 500 characters', { publisher: 'x'.repeat(501) }],
      ['a genre over 500 characters', { genre: 'x'.repeat(501) }],
      ['players over 500 characters', { players: 'x'.repeat(501) }],
      ['a play count over 100,000', { playcount: 100001 }],
      ['a play time past 2^31-1', { playtime: 2147483648 }],
    ]) {
      const r = await call({ games: [entry(), entry({ path: './Other.sfc', ...over })] })
      check(`refused: ${label} (400 naming entry 1, nothing read or written)`, r.status === 400 && typeof r.json?.errors?.[1] === 'string' && r.queries.length === 0)
    }

    writes.length = 0; existing = []
    const c = await call({ games: [entry({ playtime: 1800, playcount: 2 }), entry({ path: './Short.sfc', name: 'Short', playtime: 1799 }),
      entry({ path: './Future.sfc', name: 'Future', lastplayed: '20991231T120000' })] })
    const gIns = writes.find(w => w.table === 'games' && w.op === 'insert'), pIns = writes.find(w => w.table === 'game_platforms' && w.op === 'insert')
    check('a new game with 30+ minutes played starts as Playing', c.status === 200 && gIns?.rows[0].play_status === 'playing')
    check('one with less stays in the default backlog', gIns && !('play_status' in gIns.rows[1]))
    check('a last-played time far in the future is stored as absent and counted', pIns?.rows[2].esde_last_played === null
      && gIns?.rows[2].esde_last_played === null && c.json?.ignored_last_played === 1)

    writes.length = 0
    existing = [{ id: 'p-old', game_id: 'g-old', esde_system: 'snes', esde_path: './Zelda.sfc' }]
    await call({ games: [entry({ playcount: 3 })] })
    const upd = writes.find(w => w.table === 'game_platforms' && w.op === 'update')
    check('an update writes only the figures that were sent (play time and last played left as they are)', upd
      && upd.patch.esde_playcount === 3 && !('esde_playtime_seconds' in upd.patch) && !('esde_last_played' in upd.patch))
    writes.length = 0
    await call({ games: [entry({ lastplayed: '20991231T120000', playtime: 700 })] })
    const upd2 = writes.find(w => w.table === 'game_platforms' && w.op === 'update')
    check('an update with a future last-played time keeps the stored one', upd2 && upd2.patch.esde_playtime_seconds === 700 && !('esde_last_played' in upd2.patch))

    writes.length = 0; existing = []; failPlatformInsert = true; logged.length = 0
    const f = await call({ games: [entry(), entry({ path: './Two.sfc', name: 'Two' })] })
    const gIns2 = writes.find(w => w.table === 'games' && w.op === 'insert')
    const undo = writes.find(w => w.table === 'games' && w.op === 'delete')
    check('when the variants\' insert fails, the games just made are deleted again (by id, this account)', f.status === 500 && !!undo
      && has(undo, 'eq', 'user_id', USER) && JSON.stringify(undo.filters.find(x => x[0] === 'in')?.[2]) === JSON.stringify(gIns2?.rows.map(r => r.id)))
    check('and the answer is a stage code, with the database\'s words only in the server log', f.json?.status === 'server_error'
      && f.json?.error === 'game_platforms_insert' && !JSON.stringify(f.json).includes('secret detail') && logged.some(l => l.includes('23505')))
    failPlatformInsert = false

    respond = () => ({ data: null, error: { code: 'XX000', message: 'relation "public.game_platforms" row (Zelda) failed' } })
    for (const [label, body] of [['inventory', { action: 'inventory' }], ['play_queue', { action: 'play_queue' }],
      ['report_run', { action: 'report_run', run: validRun() }], ['import_esde_games', { games: [entry()] }]]) {
      const r = await call(body)
      check(`${label}: a database failure answers a short stage code, never the database's text`, r.status === 500
        && /^[a-z_]+$/.test(r.json?.error ?? '') && !JSON.stringify(r.json).includes('Zelda'), JSON.stringify(r.json))
    }
  }

  console.log('8. the retired functions are gone')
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

  console.log('9. import_esde_games: a new file of a game the library already has (owner, 23.12.2026)')
  {
    // A small library the fake database really filters, so a read that forgot the account, the library or the hidden
    // status answers the wrong rows and the checks below fail. Inserts are stored, so the roll-up reads them.
    const OTHER = '00000000-0000-0000-0000-000000000002'
    const library = () => ({
      games: [
        { id: 'g-one', user_id: USER, title: 'Chrono Quest (Europe)', library: 'retro', play_status: 'backlog' },
        { id: 'g-hidden', user_id: USER, title: 'Hidden Game', library: 'retro', play_status: 'hidden' },
        { id: 'g-steam', user_id: USER, title: 'Steam Game', library: 'steam', play_status: 'backlog' },
        { id: 'g-dup-a', user_id: USER, title: 'Twice', library: 'retro', play_status: 'backlog' },
        { id: 'g-dup-b', user_id: USER, title: 'Twice (Rev A)', library: 'retro', play_status: 'completed' },
        { id: 'g-gba', user_id: USER, title: 'Pocket Racer', library: 'retro', play_status: 'backlog' },
        { id: 'g-bare', user_id: USER, title: 'No Variant', library: 'retro', play_status: 'backlog' },
        { id: 'g-kana', user_id: USER, title: 'ゼルダ', library: 'retro', play_status: 'backlog' },
        { id: 'g-theirs', user_id: OTHER, title: 'Chrono Quest', library: 'retro', play_status: 'backlog' },
        { id: 'g-theirs-2', user_id: OTHER, title: 'Only Theirs', library: 'retro', play_status: 'backlog' },
      ],
      game_platforms: [
        { id: 'v-one', user_id: USER, game_id: 'g-one', system: 'Super Nintendo', esde_system: 'snes', esde_path: './old/Chrono Quest (E).sfc', esde_playcount: 5, esde_playtime_seconds: 1700, esde_last_played: null, esde_favorite: null },
        { id: 'v-hidden', user_id: USER, game_id: 'g-hidden', system: 'snes', esde_system: 'snes', esde_path: './Hidden.sfc' },
        { id: 'v-steam', user_id: USER, game_id: 'g-steam', system: 'snes', esde_system: null, esde_path: null },
        { id: 'v-dup-a', user_id: USER, game_id: 'g-dup-a', system: 'snes', esde_system: 'snes', esde_path: './Twice.sfc' },
        { id: 'v-dup-b', user_id: USER, game_id: 'g-dup-b', system: 'SNES', esde_system: null, esde_path: null },
        { id: 'v-gba', user_id: USER, game_id: 'g-gba', system: 'gba', esde_system: 'gba', esde_path: './Pocket Racer.gba' },
        { id: 'v-kana', user_id: USER, game_id: 'g-kana', system: 'snes', esde_system: 'snes', esde_path: './zelda-jp.sfc' },
        { id: 'v-theirs', user_id: OTHER, game_id: 'g-theirs', system: 'snes', esde_system: 'snes', esde_path: './theirs.sfc' },
        { id: 'v-theirs-2', user_id: OTHER, game_id: 'g-theirs-2', system: 'snes', esde_system: 'snes', esde_path: './theirs2.sfc' },
      ],
    })
    let db = library()
    let writes = []
    let failOn = null
    const matches = (row, q) => q.filters.every(([op, col, a]) => (op === 'eq' ? row[col] === a : op === 'neq' ? row[col] !== a : op === 'in' ? a.includes(row[col]) : true))
    respond = q => {
      if (failOn && failOn(q)) return { data: null, error: { code: 'XX000', message: 'made-up failure (Chrono Quest)' } }
      const rows = db[q.table] ?? []
      if (q.op === 'select') {
        const hit = rows.filter(r => matches(r, q))
        return { data: q.range ? hit.slice(q.range[0], q.range[1] + 1) : hit, error: null }
      }
      writes.push(q)
      // The column default a real insert would fill in.
      if (q.op === 'insert') rows.push(...q.rows.map(r => (q.table === 'games' ? { play_status: 'backlog', library: 'retro', ...r } : { ...r })))
      if (q.op === 'update') for (const r of rows) if (matches(r, q)) Object.assign(r, q.patch)
      if (q.op === 'delete') db[q.table] = rows.filter(r => !matches(r, q))
      return { data: null, error: null }
    }
    const entry = (name, over = {}) => ({ system: 'snes', path: `./${name}.sfc`, name, ...over })
    const send = async games => { db = library(); writes = []; return call({ games }) }
    const inserted = table => writes.filter(w => w.table === table && w.op === 'insert').flatMap(w => w.rows)
    const scoped = r => r.queries.every(q => has(q, 'eq', 'user_id', USER) || (q.op === 'insert' && q.rows.every(row => row.user_id === USER)))

    const one = await send([entry('Chrono Quest (USA)', { playtime: 200, playcount: 1, favorite: true, desc: 'The device\'s own text', developer: 'Device Dev' })])
    const variant = inserted('game_platforms')[0]
    check('exactly one game with that title on that system: the file becomes its variant, and no game is made', one.status === 200
      && inserted('games').length === 0 && inserted('game_platforms').length === 1 && variant.game_id === 'g-one')
    check('the new variant carries the file\'s key and figures and is never the primary one', variant.esde_system === 'snes'
      && variant.esde_path === './Chrono Quest (USA).sfc' && variant.is_primary_variant === false && variant.esde_playtime_seconds === 200
      && variant.esde_favorite === true && variant.user_id === USER)
    check('nothing of the device\'s text reaches the variant (no title, description or developer on it)',
      !('title' in variant) && !('description' in variant) && !('developer' in variant) && !JSON.stringify(variant).includes('Device'))
    const gameWrites = writes.filter(w => w.table === 'games')
    check('the game itself gets only the roll-up an updated game gets (play figures, favorite, sync time, Backlog → Playing after 30 minutes)',
      gameWrites.length === 1 && gameWrites[0].op === 'update' && has(gameWrites[0], 'eq', 'id', 'g-one') && has(gameWrites[0], 'eq', 'user_id', USER)
      && JSON.stringify(Object.keys(gameWrites[0].patch).sort()) === '["esde_favorite","esde_last_played","esde_playcount","esde_playtime_seconds","play_status","synced_at"]'
      && gameWrites[0].patch.esde_playtime_seconds === 1900 && gameWrites[0].patch.esde_playcount === 6 && gameWrites[0].patch.esde_favorite === true
      && gameWrites[0].patch.play_status === 'playing')
    check('the answer still adds up for the device (created + updated + skipped = received) and says what was attached',
      one.json?.created === 1 && one.json?.updated === 0 && one.json?.skipped === 0 && one.json?.received === 1 && one.json?.new_games === 0 && one.json?.attached === 1)
    check('every read and write is the configured account\'s', scoped(one))
    const candidates = one.queries.find(q => q.table === 'games' && q.op === 'select' && q.cols?.includes('title'))
    check('the candidates are read as retro games that are not hidden', !!candidates && has(candidates, 'eq', 'library', 'retro') && has(candidates, 'neq', 'play_status', 'hidden'))

    for (const name of ['The Chrono Quest™', 'CHRONO QUEST [!] (Rev 1)', 'Chrono  Quést', 'chrono-quest']) {
      const r = await send([entry(name)])
      check(`the title "${name}" reads as the same game`, r.status === 200 && inserted('games').length === 0 && inserted('game_platforms')[0]?.game_id === 'g-one')
    }
    db = library(); writes = []
    db.game_platforms.find(v => v.id === 'v-one').esde_system = null
    const byName = await call({ games: [entry('Chrono Quest (USA)')] })
    check('a game whose only copy is named "Super Nintendo" with no ES-DE folder is not the same system as "snes": a new game (it shows in Duplicates)',
      byName.status === 200 && inserted('games').length === 1)
    db = library(); writes = []
    Object.assign(db.game_platforms.find(v => v.id === 'v-one'), { esde_system: null, system: 'SNES' })
    await call({ games: [entry('Chrono Quest (USA)')] })
    check('a hand-added copy named "SNES" is the same system as the folder "snes"', inserted('games').length === 0 && inserted('game_platforms')[0]?.game_id === 'g-one')
    const named = await send([entry('Twice', { system: 'gba' })])
    check('the same title on another system is a new game', named.status === 200 && inserted('games').length === 1 && inserted('game_platforms')[0].is_primary_variant === true)

    for (const [label, name] of [['a hidden game', 'Hidden Game'], ['a Steam row', 'Steam Game'], ['a game on another system', 'Pocket Racer'],
      ['a game with no variant', 'No Variant'], ['another account\'s game', 'Only Theirs'], ['a title the rule folds to nothing', 'ゼルダ'], ['a title of only a tag', '(USA)']]) {
      const r = await send([entry(name)])
      const g = inserted('games')[0], v = inserted('game_platforms')[0]
      check(`${label} never receives the file: a new game is made, as before`, r.status === 200 && inserted('games').length === 1 && v?.game_id === g?.id
        && v.is_primary_variant === true && g.title === name && r.json?.new_games === 1 && r.json?.attached === 0)
    }
    const several = await send([entry('Twice', { path: './Twice (USA).sfc' })])
    check('several games with that title on that system: a new game, as before (the owner decides in Duplicates)', several.status === 200
      && inserted('games').length === 1 && !['g-dup-a', 'g-dup-b'].includes(inserted('game_platforms')[0].game_id))
    const theirs = await send([entry('Chrono Quest')])
    check('another account\'s game of the same title is never the match (one own game → attached to that one)', inserted('game_platforms')[0]?.game_id === 'g-one' && scoped(theirs))

    const pair = await send([entry('Brand New (USA)', { playtime: 1000, playcount: 1 }), entry('Brand New (Europe)', { playtime: 900, playcount: 2, favorite: true }), entry('Other New')])
    const made = inserted('games'), vars = inserted('game_platforms')
    check('two new files of one title and system in one batch: two games, each file the primary variant of its own (owner, 25.12.2026)',
      pair.status === 200 && made.length === 3 && vars.length === 3 && vars.every((v, i) => v.game_id === made[i].id && v.is_primary_variant === true)
      && new Set(made.map(g => g.id)).size === 3 && !writes.some(w => w.table === 'games' && w.op === 'update'))
    check('the answer: three files, three games, none attached', pair.json?.created === 3 && pair.json?.new_games === 3 && pair.json?.attached === 0)
    const both = await send([entry('Chrono Quest (USA)'), entry('Chrono Quest (Europe)')])
    check('two files of a game the library has by hand: the first becomes its variant, the second a game of its own', both.status === 200
      && inserted('games').length === 1 && inserted('game_platforms')[0].game_id === 'g-one' && inserted('game_platforms')[1].game_id === inserted('games')[0].id
      && both.json?.new_games === 1 && both.json?.attached === 1)
    db = library(); writes = []
    Object.assign(db.game_platforms.find(v => v.id === 'v-one'), { esde_path: './Chrono Quest (Japan).sfc', esde_favorite: false })
    const second = await call({ games: [entry('Chrono Quest (USA)')] })
    check('a second file of a game the Odin sent already: a new game, and the first one is not touched', second.status === 200
      && inserted('games').length === 1 && inserted('game_platforms')[0].game_id === inserted('games')[0].id && !writes.some(w => w.table === 'games' && w.op === 'update'))

    db = library(); writes = []
    Object.assign(db.game_platforms.find(v => v.id === 'v-one'), { esde_path: './Chrono Quest (USA).sfc', esde_favorite: null })
    const first = await call({ games: [entry('Chrono Quest (Europe)'), entry('Chrono Quest (USA)', { favorite: false })] })
    check('a file the RP6 left, reported by the Odin for the first time in the same request as a second one: two games', first.status === 200
      && inserted('games').length === 1 && inserted('game_platforms').length === 1 && inserted('game_platforms')[0].game_id === inserted('games')[0].id
      && first.json?.updated === 1 && first.json?.attached === 0)

    logged.length = 0
    failOn = q => q.table === 'games' && q.op === 'select' && q.cols?.includes('title')
    const lookup = await send([entry('Chrono Quest (USA)')])
    check('a failed title lookup stops the batch before any write, with a stage code only', lookup.status === 500 && lookup.json?.error === 'title_lookup'
      && writes.length === 0 && !JSON.stringify(lookup.json).includes('Chrono'))
    failOn = q => q.table === 'game_platforms' && q.op === 'insert'
    const insertFail = await send([entry('Chrono Quest (USA)')])
    check('when the variant\'s insert fails nothing was written to the game it would have joined (and no game is deleted)', insertFail.status === 500
      && insertFail.json?.error === 'game_platforms_insert' && !writes.some(w => w.table === 'games'))
    failOn = null
  }

  console.log('10. import_esde_games: a file\'s size and hashes (migration 247)')
  {
    const writes = []
    let existing = []
    respond = q => {
      if (q.op !== 'select') { writes.push(q); return { data: null, error: null } }
      if (q.table === 'game_platforms' && q.cols?.includes('esde_path')) return { data: existing, error: null }
      if (q.table === 'game_platforms') return { data: [{ game_id: 'g-old', esde_playcount: 2, esde_playtime_seconds: 600, esde_last_played: null, esde_favorite: null }], error: null }
      if (q.table === 'games') return { data: [{ id: 'g-old', play_status: 'backlog' }], error: null }
      return { data: [], error: null }
    }
    const HASHES = { size: 749652, crc32: '50abc90a', md5: 'a'.repeat(32), sha1: 'b'.repeat(40), content_size: 1048576, content_crc32: '7b905383' }
    const entry = (over = {}) => ({ system: 'snes', path: './Zelda.zip', name: 'Zelda', ...over })
    const known = { id: 'p-old', game_id: 'g-old', esde_system: 'snes', esde_path: './Zelda.zip' }

    for (const [label, rom_hashes] of [['text', 'x'], ['an unknown key', { ...HASHES, url: 'https://example.com' }], ['a CRC in capitals', { ...HASHES, crc32: '50ABC90A' }],
      ['a negative size', { ...HASHES, size: -1 }], ['half of the ZIP\'s facts', { ...HASHES, content_crc32: undefined }]]) {
      const r = await call({ games: [entry({ path: './Fine.sfc' }), entry({ rom_hashes })] })
      check(`refused: hashes with ${label} (400 naming the entry, nothing read or written)`, r.status === 400 && /^rom_hashes /.test(r.json?.errors?.[1] ?? '') && r.queries.length === 0)
    }

    writes.length = 0; existing = [known]
    const only = await call({ games: [entry({ rom_hashes: HASHES })] })
    check('a known file that only brings its hashes: they are the ONE thing written (no sync time, no figure, no roll-up, no status)',
      only.status === 200 && writes.length === 1 && writes[0].table === 'game_platforms' && writes[0].op === 'update'
      && JSON.stringify(writes[0].patch) === JSON.stringify({ esde_rom_hashes: HASHES }))
    check('…on that variant of the configured account', has(writes[0], 'eq', 'id', 'p-old') && has(writes[0], 'eq', 'user_id', USER))
    check('…and the answer still adds up for the device', only.json?.received === 1 && only.json.updated === 1 && only.json.created === 0 && only.json.skipped === 0)

    writes.length = 0
    const gone = await call({ games: [entry({ rom_hashes: 'clear' })] })
    check('"clear": the stored hashes go, and nothing else is written', gone.status === 200 && writes.length === 1 && JSON.stringify(writes[0].patch) === '{"esde_rom_hashes":null}'
      && has(writes[0], 'eq', 'id', 'p-old') && has(writes[0], 'eq', 'user_id', USER) && gone.json?.updated === 1)
    for (const v of ['CLEAR', '', false, 0, ['clear'], { clear: true }]) {
      const r = await call({ games: [entry({ rom_hashes: v })] })
      check(`refused: ${JSON.stringify(v)} is not "clear"`, r.status === 400 && r.queries.length === 0)
    }
    writes.length = 0; existing = []
    const none = await call({ games: [entry({ rom_hashes: 'clear' })] })
    check('"clear" for a file the board does not have: skipped', writes.length === 0 && none.json?.skipped === 1)
    const stray = await call({ games: [entry({ rom_hashes: HASHES })] })
    check('hashes of a file the board does not have make no game: skipped', stray.status === 200 && writes.length === 0 && stray.json?.skipped === 1 && stray.json.created === 0)

    writes.length = 0
    const fresh = await call({ games: [entry({ rom_hashes: HASHES, favorite: false, playcount: 1 }), entry({ path: './Plain.sfc', name: 'Plain', favorite: false })] })
    const rows = writes.find(w => w.table === 'game_platforms' && w.op === 'insert')?.rows ?? []
    check('a new game may bring them at once: on its variant, nowhere on the game', fresh.status === 200 && JSON.stringify(rows[0]?.esde_rom_hashes) === JSON.stringify(HASHES)
      && !('esde_rom_hashes' in (rows[1] ?? {})) && !JSON.stringify(writes.find(w => w.table === 'games').rows).includes('50abc90a'))

    writes.length = 0; existing = [known]
    await call({ games: [entry({ rom_hashes: HASHES, playcount: 3 })] })
    const both = writes.find(w => w.table === 'game_platforms')
    check('with a play figure beside them both are written, and the game rolls up as for any update', both?.patch.esde_playcount === 3 && !!both.patch.synced_at
      && both.patch.esde_rom_hashes?.crc32 === '50abc90a' && writes.some(w => w.table === 'games' && w.op === 'update'))
    writes.length = 0
    await call({ games: [entry({ playcount: 4 })] })
    check('an entry without them (the older program) leaves the stored ones alone', writes[0] && !('esde_rom_hashes' in writes[0].patch))
  }

  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { realError(e); process.exit(1) })
