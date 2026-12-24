#!/usr/bin/env node
/*
 * Verification — what the edge functions do when an outside service does not behave (24.12.2026): it never answers,
 * answers half a body, is busy (429, short and long Retry-After), breaks once or twice (500), sends an HTML page with
 * status 200, does the write but the answer is lost, or the renewed sign-in can't be saved. The REAL function code
 * runs (edge-function-harness.cjs) with made-up services, a small in-memory database and a fast clock — no network.
 *   1. every reading function: the same eight troubles, each in plain words, inside its limit, no address or key said;
 *   2. "sign in again" only when the service refused the sign-in (Google, Trakt, PlayStation);
 *   3. a write whose answer was lost is looked for before it is sent again (Google Tasks, Trakt);
 *   4. a cut or empty answer removes nothing here (Google Tasks lists, Trakt's mirror, Hevy's routines and notes);
 *   5. the browser: its copy of the Google Tasks outbox after a lost answer, an outage that is not "sign in again",
 *      and answers without what they should hold (the forecast, the rates, a food).
 * Strava is left out on the owner's word, 24.12.2026.
 *
 *   Run:  node scripts/verify-service-answers.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const Module = require('node:module')
const { transform } = require('sucrase')
const { loadFunction, memoryDb, NEVER, DOWN, LOST, HALF, HTML } = require('./edge-function-harness.cjs')

// A call that never ends leaves Node with nothing to wait for, and it would exit with 0: a run that stops before its
// last line fails.
let finished = false
process.on('exit', () => { if (!finished) { console.log('  ✗ the script ended before every check ran (a call never ended)'); process.exitCode = 1 } })

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) : ''}`) }
}
const iso = (ms) => new Date(Date.now() + ms).toISOString()
const HOUR = 3600_000
const TOKEN_ANSWER = { body: { access_token: 'fresh-access', refresh_token: 'fresh-refresh', expires_in: 3600 } }

const TMDB_TOKEN = 'aaa.bbb.ccc'
const TRAKT_ENV = { TRAKT_CLIENT_ID: 'tci', TRAKT_CLIENT_SECRET: 'trakt-secret', TMDB_READ_TOKEN: TMDB_TOKEN, MDBLIST_API_KEY: 'mdb-key' }
const GOOGLE_ENV = { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'google-secret' }
const traktTokens = (left = 48 * HOUR) => [{ user_id: 'owner', access_token: 'trakt-access', refresh_token: 'trakt-refresh', expires_at: iso(left), username: 'lasci' }]
const SECRETS = ['trakt-secret', 'google-secret', 'mdb-key', TMDB_TOKEN, 'trakt-access', 'trakt-refresh', 'google-refresh', 'fresh-access', 'fresh-refresh', 'hevy-key', 'steam-key', 'igdb-secret', 'psn-refresh', 'service-role-key']
const says = (text) => SECRETS.filter(s => text.includes(s)).concat(/https?:\/\//.test(text) ? ['an address'] : [])

// psn-api 2.18.1's own way of asking, as its source has it: the global fetch, no signal, no look at the status, the
// token fields copied from whatever came back.
const PSN_PACKAGE = {
  exchangeNpssoForAccessCode: () => async () => 'code',
  exchangeAccessCodeForAuthTokens: world => async () => tokens(await (await world.fetch('https://ca.account.sony.com/api/authz/v3/oauth/token', { method: 'POST', body: 'grant_type=authorization_code' })).json()),
  exchangeRefreshTokenForAuthTokens: world => async token => tokens(await (await world.fetch('https://ca.account.sony.com/api/authz/v3/oauth/token', { method: 'POST', body: new URLSearchParams({ refresh_token: token, grant_type: 'refresh_token' }).toString() })).json()),
  getUserPlayedGames: world => async () => (await world.fetch('https://m.np.playstation.com/api/gamelist/v2/users/me/titles?limit=200', { headers: { Authorization: 'Bearer x' } })).json(),
  getProfileFromAccountId: world => async () => (await world.fetch('https://m.np.playstation.com/api/userProfile/v1/internal/users/me/profiles')).json(),
  getUserTrophyProfileSummary: world => async () => (await world.fetch('https://m.np.playstation.com/api/trophy/v1/users/me/trophySummary')).json(),
}
for (const name of ['getUserRegion', 'getUserTitles', 'getPurchasedGames', 'getUserTrophiesForSpecificTitle', 'getTitleTrophies', 'getUserTrophiesEarnedForTitle', 'getTitleTrophyGroups', 'getUserTrophyGroupEarningsForTitle']) PSN_PACKAGE[name] = () => async () => ({})
const tokens = raw => ({ accessToken: raw.access_token, refreshToken: raw.refresh_token, expiresIn: raw.expires_in })
const psnRow = (left = HOUR) => [{ user_id: 'owner', npsso: 'n', access_token: 'psn-access', refresh_token: 'psn-refresh', access_token_expires_at: iso(left) }]
const notices = f => f.log.filter(l => l.rpc === 'notify_service_problem').map(l => l.args.p_service)

// ─── 1. The same troubles for every function that reads ─────────────────────
const wrap = (what, host, first) => ({ what, host, first })
const READS = [
  { name: 'calendar-token (Google\'s renewal)', fn: 'calendar-token', service: 'Google', ...wrap(null, 'oauth2.googleapis.com'), good: TOKEN_ANSWER, limit: 25,
    make: () => ({ env: GOOGLE_ENV, tables: { user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }] } }), ok: r => r.json?.access_token === 'fresh-access' },
  { name: 'google-tasks-sync (the lists)', fn: 'google-tasks-sync', service: 'Google Tasks', host: 'www.googleapis.com', limit: 60,
    make: () => ({ env: GOOGLE_ENV, tables: { user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }] } }),
    first: r => (r.url.includes('oauth2.googleapis.com') ? TOKEN_ANSWER : r.path.endsWith('/@default') ? { body: { id: 'L1' } } : r.path.endsWith('/tasks') ? { body: { kind: 'tasks#tasks' } } : null),
    good: { body: { kind: 'tasks#taskLists', items: [{ id: 'L1', title: 'My Tasks' }] } }, ok: r => r.json?.ok === true, said: r => r.json?.partial_errors?.pull ?? '' },
  { name: 'trakt-api playback', fn: 'trakt-api', body: { action: 'playback' }, service: 'Trakt', host: 'api.trakt.tv', good: { body: [] }, limit: 40,
    make: () => ({ env: TRAKT_ENV, tables: { trakt_tokens: traktTokens() } }), ok: r => Array.isArray(r.json?.items), down: /Trakt's server failed/ },
  { name: 'trakt-api ratings (MDBList)', fn: 'trakt-api', body: { action: 'ratings', mediaType: 'movie', tmdbId: 603 }, service: 'MDBList', host: 'api.mdblist.com', good: { body: [{ ids: { tmdb: 603 }, ratings: [] }] }, limit: 25,
    make: () => ({ env: TRAKT_ENV, tables: { movies: [{ id: 'm1', tmdb_id: 603 }] } }), ok: r => !!r.json?.scores, busy: /daily limit/ },
  { name: 'trakt-api follows_check (TMDB)', fn: 'trakt-api', body: { action: 'follows_check' }, service: 'TMDB', host: 'api.themoviedb.org', good: { body: { id: 10, parts: [] } }, limit: 15,
    make: () => ({ env: TRAKT_ENV, tables: { media_follows: [{ id: 'f1', user_id: 'owner', kind: 'collection', tmdb_id: 10, known_ids: [], trailer_keys: [], last_checked_at: null }] } }), ok: r => r.json?.result?.checked === 1 },
  { name: 'hevy-api exercise_history', fn: 'hevy-api', body: { action: 'exercise_history', payload: { exercise_template_id: '79D0BB3A' } }, service: 'Hevy', host: 'api.hevyapp.com', good: { body: { exercise_history: [] } }, limit: 25,
    make: () => ({ env: { HEVY_API_KEY: 'hevy-key' } }), ok: r => Array.isArray(r.json?.exercise_history) },
  { name: 'hevy-incremental-sync (the events)', fn: 'hevy-incremental-sync', service: 'Hevy', host: '/v1/workouts/events', limit: 40,
    make: () => ({ env: { HEVY_API_KEY: 'hevy-key' }, tables: { hevy_workout_events_cursor: [{ user_id: 'owner', last_events_since: '2026-12-01T00:00:00Z' }] } }),
    first: r => (r.path === '/v1/workouts/events' ? null : hevyRest(r)), good: { body: { page: 1, page_count: 1, events: [] } }, ok: r => r.json?.updated === 0 },
  { name: 'steam-api owned_games', fn: 'steam-api', body: { action: 'owned_games' }, service: 'Steam', host: 'api.steampowered.com', good: { body: { response: { game_count: 0, games: [] } } }, limit: 20, status: 200,
    make: () => ({ env: { STEAM_API_KEY: 'steam-key', STEAM_ID64: '1' } }), ok: r => r.json?.count === 0 },
  { name: 'igdb-api search', fn: 'igdb-api', body: { action: 'search', query: 'Zelda' }, service: 'IGDB', host: 'api.igdb.com', good: { body: [] }, limit: 20,
    make: () => ({ env: { IGDB_CLIENT_ID: 'i', IGDB_CLIENT_SECRET: 'igdb-secret' } }), first: r => (r.url.includes('id.twitch.tv') ? TOKEN_ANSWER : null), ok: r => Array.isArray(r.json?.candidates) },
  { name: 'psn-api played_games', fn: 'psn-api', body: { action: 'played_games' }, service: 'PlayStation', host: 'playstation.com', good: { body: { titles: [] } }, limit: 20, status: 200, packages: PSN_PACKAGE,
    make: () => ({ tables: { psn_tokens: psnRow() } }), ok: r => Array.isArray(r.json?.titles) },
  { name: 'news-proxy (a feed)', fn: 'news-proxy', body: { url: 'https://www.vg.no/rss/feed/' }, service: 'The source', host: 'www.vg.no', good: { headers: { 'content-type': 'text/xml' }, body: '<rss><channel/></rss>' }, limit: 20,
    make: () => ({}), ok: r => r.status === 200 && r.text.includes('<rss>'), html: /not a feed/ },
]
function hevyRest(r) {
  const key = r.path.split('/').pop()
  if (r.path === '/v1/user/info') return { body: { data: { username: 'lasci' } } }
  if (r.path === '/v1/workouts/count') return { body: { workout_count: 0 } }
  return { body: { page: 1, page_count: 1, [key]: [] } }
}

async function troubles(s) {
  const run = async (sequence) => {
    let n = 0
    const f = loadFunction(s.fn, { ...s.make(), packages: s.packages, answer: r => s.first?.(r) ?? sequence[Math.min(n++, sequence.length - 1)] })
    const r = await f.call(s.body ?? {})
    const about = f.calls.filter(c => c.url.includes(s.host) && !(s.first?.(c)))
    return { ...r, asked: about.length, said: String(s.said ? s.said(r) : r.json?.error ?? r.text), logs: f.logs.join('\n'), notices: notices(f), timed: f.calls.every(c => c.timed) }
  }
  const quiet = r => says(r.said + r.logs).length === 0 && r.notices.length === 0
  const name = t => `${s.name}: ${t}`
  const good = await run([s.good])
  check(name('a good answer works as before, and every call carries a limit'), s.ok(good) && good.asked === 1 && good.timed, good.text)
  for (const [label, a] of [['never answers', NEVER], ['sends half a body and stops', HALF()]]) {
    const r = await run([a])
    check(name(`${label} → "${s.service} took too long", after at most ${s.limit} s, asked once`), !s.ok(r) && r.said.includes(`${s.service} took too long to answer`) && r.seconds <= s.limit && r.asked === 1 && quiet(r), r)
  }
  const down = await run([DOWN])
  check(name('no connection → tried twice, "could not be reached", no address said'), !s.ok(down) && down.said.includes(`${s.service} could not be reached`) && down.asked === 2 && quiet(down), down)
  const short = await run([{ status: 429, headers: { 'retry-after': '3' } }, s.good])
  check(name('429 with Retry-After 3 s → waited for, then fine'), s.ok(short) && short.asked === 2, short.text)
  const long = await run([{ status: 429, headers: { 'retry-after': '600' } }])
  check(name('429 with Retry-After 10 min → not waited for, asked once, says how long'), !s.ok(long) && (s.busy ?? /is busy.*in 10 minutes|rate limit/).test(long.said) && long.asked === 1 && long.seconds < 5 && quiet(long), long)
  const once = await run([{ status: 500 }, s.good])
  check(name('500, then fine → the second try is the answer'), s.ok(once) && once.asked === 2, once.text)
  const twice = await run([{ status: 503 }])
  check(name('503 twice → two tries, "a problem on its side", no sign-in notice'), !s.ok(twice) && (s.down ?? /has a problem on its side \(HTTP 503\)|error 503/).test(twice.said) && twice.asked === 2 && quiet(twice), twice)
  const page = await run([HTML])
  check(name('an HTML page with status 200 → a failure in plain words'), !s.ok(page) && (s.html ?? /could not read/).test(page.said) && quiet(page), page)
}

// ─── 2. The sign-ins ────────────────────────────────────────────────────────
async function signIns() {
  console.log('\n== "Sign in again" only when the sign-in was refused ==')
  const SIGN_INS = [
    { name: 'Trakt', fn: 'trakt-api', body: { action: 'playback' }, table: 'trakt_tokens', service: 'trakt', env: TRAKT_ENV, tables: () => ({ trakt_tokens: traktTokens(60_000) }), renew: r => r.url === 'https://auth.trakt.tv/oauth/token', rest: () => ({ body: [] }),
      refused: { status: 400, body: { error: 'invalid_grant' } }, reauth: r => r.json?.error === 'reauth_required', saved: t => t.access_token === 'fresh-access' && t.refresh_token === 'fresh-refresh', ok: r => Array.isArray(r.json?.items), other: { access_token: 'other-access', refresh_token: 'other-refresh', expires_at: iso(48 * HOUR) } },
    { name: 'PlayStation', fn: 'psn-api', body: { action: 'played_games' }, table: 'psn_tokens', service: 'psn', packages: PSN_PACKAGE, tables: () => ({ psn_tokens: psnRow(60_000) }), renew: r => r.path.endsWith('/oauth/token'), rest: () => ({ body: { titles: [] } }),
      refused: { status: 400, body: { error: 'invalid_grant', error_code: 4159 } }, reauth: r => r.json?.error === 'reauth_required', saved: t => t.access_token === 'fresh-access' && t.refresh_token === 'fresh-refresh', ok: r => Array.isArray(r.json?.titles), other: { access_token: 'other-access', refresh_token: 'other-refresh', access_token_expires_at: iso(HOUR) } },
  ]
  for (const s of SIGN_INS) {
    const run = async (answer, extra = {}) => {
      const f = loadFunction(s.fn, { env: s.env, tables: s.tables(), packages: s.packages, answer: (r, c) => (s.renew(r) ? (typeof answer === 'function' ? answer(r, c, f) : answer) : s.rest(r)), ...extra })
      const before = JSON.stringify(f.tables[s.table])
      const r = await f.call(s.body)
      return { ...r, renewals: f.calls.filter(s.renew).length, notices: notices(f), row: f.tables[s.table][0], same: JSON.stringify(f.tables[s.table]) === before, saves: f.log.filter(l => l.table === s.table && l.op === 'update').length, logs: f.logs.join('\n') }
    }
    let r = await run(TOKEN_ANSWER)
    check(`${s.name}: a renewal that works is saved with its new refresh token and used`, s.ok(r) && s.saved(r.row) && r.renewals === 1 && r.notices.length === 0, r)
    for (const [label, a] of [['never answers', NEVER], ['says 429', { status: 429, body: { error: 'too many' } }], ['says 503 with a JSON body', { status: 503, body: { error: 'unavailable' } }], ['sends an HTML page', HTML], ['has no connection', DOWN], ['sends half a body', HALF('{"access_token":"fr')]]) {
      r = await run(a)
      check(`${s.name}: the renewal ${label} → asked once, the stored sign-in kept as it was, no notice, not "sign in again"`, !s.ok(r) && !s.reauth(r) && r.renewals === 1 && r.same && r.notices.length === 0 && typeof r.json?.error === 'string' && says(r.json.error + r.logs).length === 0, r)
    }
    r = await run(s.refused)
    check(`${s.name}: the renewal refused → "sign in again", one notice, nothing written over the stored sign-in`, s.reauth(r) && r.notices.join() === s.service && r.renewals === 1 && r.row.refresh_token !== undefined, r)
    r = await run((req, c, f) => { Object.assign(f.tables[s.table][0], s.other); return s.refused })
    check(`${s.name}: refused because another request renewed it a moment ago → that sign-in is used, no notice`, s.ok(r) && r.notices.length === 0 && r.row.access_token === 'other-access', r)
    let fails = 2
    r = await run(TOKEN_ANSWER, { fail: q => (q.table === s.table && q.op === 'update' && fails-- > 0 ? { code: '57014', message: 'timeout' } : null) })
    check(`${s.name}: the save fails twice, then lands → the save was repeated, the renewal never`, s.ok(r) && s.saved(r.row) && r.renewals === 1 && r.saves === 3, r)
    r = await run(TOKEN_ANSWER, { fail: q => (q.table === s.table && q.op === 'update' ? { code: '57014', message: 'timeout fresh-refresh' } : null) })
    check(`${s.name}: the save never lands → a clear error, and a log line without a token`, !s.ok(r) && /could not be saved/.test(r.json?.error ?? '') && r.renewals === 1 && /could not be saved \(57014\)/.test(r.logs) && says(r.json.error + r.logs).length === 0, r)
    r = await run(TOKEN_ANSWER, { fail: q => (q.table === s.table && q.op === 'select' ? { code: 'XX000', message: 'down' } : null) })
    check(`${s.name}: our own database not answering is not "not connected"`, !s.ok(r) && !/not_connected/.test(r.text) && r.renewals === 0, r)
  }

  // Trakt: a wrong client secret is the app's trouble, and a refused code while connecting is no lost sign-in.
  let f = loadFunction('trakt-api', { env: TRAKT_ENV, tables: { trakt_tokens: traktTokens(60_000) }, answer: () => ({ status: 401, body: { error: 'invalid_client' } }) })
  let r = await f.call({ action: 'playback' })
  check('Trakt: a refused client id or secret names the setting, keeps the sign-in, no notice', /TRAKT_CLIENT_SECRET/.test(r.json?.error ?? '') && notices(f).length === 0 && f.tables.trakt_tokens.length === 1, r)
  f = loadFunction('trakt-api', { env: TRAKT_ENV, tables: {}, answer: () => ({ status: 401, body: { error: 'invalid_grant' } }) })
  r = await f.call({ action: 'connect', code: 'c', redirectUri: 'https://lasciviens.github.io/Project_Daily/' })
  check('Trakt: a refused code at Connect says to connect again, with no "sign in again" notice', /press Connect again/.test(r.json?.error ?? '') && notices(f).length === 0, r)

  // Google: only invalid_grant.
  for (const fn of ['calendar-token', 'google-tasks-sync']) {
    const run = async (a) => {
      const g = loadFunction(fn, { env: GOOGLE_ENV, tables: { user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }] }, answer: () => a })
      return { ...(await g.call({})), notices: notices(g), kept: g.tables.user_calendar_tokens.length === 1 }
    }
    r = await run({ status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } })
    check(`${fn}: invalid_grant → reconnect, one notice`, r.json?.reconnect_required === true && /reconnect Google/.test(r.json.error) && r.notices.join() === 'google' && r.status === 401, r)
    r = await run({ status: 401, body: { error: 'invalid_client' } })
    check(`${fn}: a wrong client secret is not "reconnect", and writes no notice`, r.json?.reconnect_required === false && /invalid_client/.test(r.json.error) && r.notices.length === 0 && r.kept, r)
    r = await run({ body: { nothing: true } })
    check(`${fn}: an answer without a token is a failure, never a call with "undefined"`, /could not read/.test(r.json?.error ?? '') && r.notices.length === 0, r)
  }
  f = loadFunction('calendar-token', { env: GOOGLE_ENV, tables: {}, answer: () => NEVER, fail: q => (q.table === 'user_calendar_tokens' ? { code: 'XX000', message: 'down' } : null) })
  r = await f.call()
  check('calendar-token: our own database not answering is not "not connected" (404)', r.status === 500 && !/not_connected/.test(r.text), r)
  let fails = 2
  f = loadFunction('calendar-oauth', { env: GOOGLE_ENV, tables: {}, answer: () => TOKEN_ANSWER, fail: q => (q.op === 'upsert' && fails-- > 0 ? { message: 'x' } : null) })
  r = await f.call({ code: 'c' })
  check('calendar-oauth: the code is asked once and the save repeated until it lands', r.json?.access_token === 'fresh-access' && f.calls.length === 1 && f.tables.user_calendar_tokens?.[0]?.refresh_token === 'fresh-refresh' && !r.text.includes('fresh-refresh'), r)
  f = loadFunction('calendar-disconnect', { env: GOOGLE_ENV, tables: { user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }] }, answer: () => NEVER })
  r = await f.call()
  check('calendar-disconnect: Google never answering keeps the row, so Disconnect can be tried again', r.status === 502 && f.tables.user_calendar_tokens.length === 1 && r.seconds < 25, r)
  f = loadFunction('calendar-disconnect', { env: GOOGLE_ENV, tables: { user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }] }, answer: (q, c) => (c.length === 1 ? DOWN : { status: 400, body: { error: 'invalid_token' } }) })
  r = await f.call()
  check('calendar-disconnect: the first revoke landed and its answer was lost → the second says invalid_token: disconnected', r.json?.ok === true && f.tables.user_calendar_tokens.length === 0, r)
}

// ─── 3a. Google Tasks: a create, a move and a pull after a lost answer ───────
/** A small Google Tasks: lists → tasks, in memory. `lose(request)` true: it does the write and the answer never comes. */
function googleTasks({ lists = { L1: [] }, lose = () => false } = {}) {
  let seq = 0
  const g = { lists, posts: 0, moves: 0 }
  g.answer = (r, calls) => {
    if (r.url.includes('oauth2.googleapis.com')) return TOKEN_ANSWER
    const path = r.path.replace('/tasks/v1', '')
    const done = (body, status = 200) => (lose(r, calls) ? LOST : { status, body })
    if (path === '/users/@me/lists') return g.listOfLists ?? { body: { kind: 'tasks#taskLists', items: Object.keys(g.lists).map(id => ({ id, title: id })) } }
    if (path === '/users/@me/lists/@default') return { body: { id: 'L1' } }
    const one = /^\/users\/@me\/lists\/(\w+)$/.exec(path)
    if (one) return g.lists[one[1]] ? { body: { id: one[1] } } : { status: 404, body: { error: { message: 'Not found' } } }
    const m = /^\/lists\/([@\w]+)\/tasks(?:\/(\w+))?(\/move)?$/.exec(path)
    const listId = m[1] === '@default' ? 'L1' : m[1]
    const list = g.lists[listId]
    if (!list) return { status: 404, body: { error: { message: 'Not found' } } }
    if (r.method === 'GET' && !m[2]) return { body: { kind: 'tasks#tasks', ...(list.length ? { items: list.filter(t => !r.query.get('updatedMin') || t.updated >= r.query.get('updatedMin')) } : {}) } }
    if (r.method === 'POST' && !m[2]) {
      g.posts++
      const t = { id: `g${++seq}`, status: 'needsAction', updated: g.now(), ...JSON.parse(r.body), ...(r.query.get('parent') ? { parent: r.query.get('parent') } : {}) }
      list.push(t)
      return done(t)
    }
    const t = list.find(x => x.id === m[2])
    if (!t) return { status: 404, body: { error: { message: 'Not found' } } }
    if (m[3]) {
      g.moves++
      const to = r.query.get('destinationTasklist')
      if (to) { g.lists[listId] = list.filter(x => x !== t); g.lists[to].push(t) }
      if (r.query.get('parent')) t.parent = r.query.get('parent'); else delete t.parent
      return done(t)
    }
    if (r.method === 'PATCH') { Object.assign(t, JSON.parse(r.body), { updated: g.now() }); return done(t) }
    if (r.method === 'DELETE') { g.lists[listId] = list.filter(x => x !== t); return lose(r, calls) ? LOST : { status: 204 } }
    return { body: t }
  }
  return g
}
const TASK = (over = {}) => ({ id: 't1', user_id: 'owner', title: 'Buy milk', description: 'Oat', due_date: '2026-12-28', status: 'open', google_sync_enabled: true, google_task_id: null, google_tasklist_id: null, parent_task_id: null, ...over })
const googleDb = (over = {}) => ({
  user_calendar_tokens: [{ user_id: 'owner', refresh_token: 'google-refresh' }],
  google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'L1' }],
  tasks: [TASK()],
  google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', payload: {}, attempts: 0 }],
  ...over,
})
/** The database functions the sync calls, as the migrations have them (shortened to what these checks look at). */
const googleRpc = {
  claim_google_tasks_outbox: (a, t) => (t.google_tasks_outbox ?? []).filter(r => !a.p_user_id || r.user_id === a.p_user_id).map(r => { r.claimed_at = 'now'; return structuredClone(r) }),
  apply_google_task_snapshot: (a, t) => {
    const other = t.tasks.find(x => x.google_task_id === a.p_google_task_id && x.id !== a.p_task_id)
    if (other) throw new Error('duplicate key value violates unique constraint "tasks_user_google_task_id"')
    Object.assign(t.tasks.find(x => x.id === a.p_task_id), { google_task_id: a.p_google_task_id }); return null
  },
  upsert_task_from_google: (a, t) => {
    const had = t.tasks.find(x => x.google_task_id === a.p_google_task_id)
    if (had) { Object.assign(had, { title: a.p_title, status: a.p_status === 'completed' ? 'done' : had.status === 'done' ? 'open' : had.status }); return had.id }
    if (a.p_google_deleted || a.p_google_hidden) return null
    const row = { id: `imported-${a.p_google_task_id}`, user_id: 'owner', title: a.p_title, google_task_id: a.p_google_task_id, status: 'open' }
    t.tasks.push(row)
    return row.id
  },
  set_task_parent_from_google: () => null,
  clear_google_task_id_if_matches: () => true,
  detach_tasks_from_deleted_google_list: (a, t) => { t.detached = [...(t.detached ?? []), a.p_google_tasklist_id]; return null },
}
async function googleWrites() {
  console.log('\n== Google Tasks: a lost answer ==')
  const start = (tables, g, extra = {}) => {
    const f = loadFunction('google-tasks-sync', { env: GOOGLE_ENV, tables, rpc: googleRpc, answer: g.answer, ...extra })
    g.now = () => new Date(f.clock.now()).toISOString()
    return f
  }
  {
    let lost = 1
    const g = googleTasks({ lose: r => r.method === 'POST' && lost-- > 0 })
    const f = start(googleDb(), g)
    let r = await f.call({ force: true })
    const row = f.tables.google_tasks_outbox[0]
    check('a create whose answer is lost: the row stays, remembers what it sent, and says why', g.posts === 1 && row?.payload.create_sent?.title === 'Buy milk' && row.payload.create_sent.list === '@default' && /took too long/.test(row.last_error) && row.attempts === 1, { row, r })
    check('…and the same run\'s pull does not bring that task in as a new one', f.tables.tasks.length === 1, f.tables.tasks)
    r = await f.call({ force: true })
    check('the next run finds the task on Google and links it: one task there, one here, no second create', g.posts === 1 && g.lists.L1.length === 1 && f.tables.tasks.length === 1 && f.tables.tasks[0].google_task_id === 'g1' && f.tables.google_tasks_outbox.length === 0 && r.json.ok === true, { posts: g.posts, tasks: f.tables.tasks, r: r.json })
  }
  {
    let lost = 1
    const g = googleTasks({ lose: r => r.method === 'POST' && lost-- > 0 })
    const f = start(googleDb(), g)
    await f.call({ force: true })
    f.tables.tasks[0].title = 'Buy oat milk'
    await f.call({ force: true })
    check('a task edited here in between is still found by the words that were sent, then brought up to date', g.posts === 1 && g.lists.L1[0].title === 'Buy oat milk' && f.tables.tasks[0].google_task_id === 'g1', g.lists)
  }
  {
    const g = googleTasks()
    let n = 0
    const f = start(googleDb(), { ...g, answer: (r, c) => (r.method === 'POST' && n++ === 0 ? { status: 503, body: {} } : g.answer(r, c)) })
    g.now = () => new Date(f.clock.now()).toISOString()
    await f.call({ force: true })
    const after = f.calls.length
    await f.call({ force: true })
    check('a create Google really didn\'t take is looked for, not found, and then sent', g.lists.L1.length === 1 && f.tables.tasks[0].google_task_id === 'g1' && f.calls.slice(after).some(c => c.query.get('updatedMin')), g.lists)
  }
  {
    const g = googleTasks({ lists: { L1: [{ id: 'old', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] } })
    const f = start(googleDb({ google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', attempts: 1, payload: { create_sent: { at: new Date().toISOString(), list: '../../users', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', parent: null } } }] }), g)
    await f.call({ force: true })
    check('a forged list id in the row never becomes part of an address', !f.calls.some(c => c.url.includes('..') || c.path.includes('users/tasks')), f.calls.map(c => c.url))
  }
  {
    const g = googleTasks({ lists: { L1: [{ id: 'old', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] } })
    const f = start(googleDb({ google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', attempts: 1, payload: { create_sent: { at: new Date().toISOString(), list: 'L1', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', parent: null } } }] }), g)
    await f.call({ force: true })
    check('a task that was on Google long before with the same words is not taken for it', g.posts === 1 && f.tables.tasks.find(t => t.id === 't1').google_task_id === 'g1', f.tables.tasks)
  }
  {
    let lost = 1
    const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'Buy milk', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }], L2: [] }, lose: r => r.path.endsWith('/move') && lost-- > 0 })
    const f = start(googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2' }], tasks: [TASK({ google_task_id: 'gx', google_tasklist_id: 'local-L2' })],
      google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'update', attempts: 0, payload: { prev_google_tasklist_id: 'local-L1', prev_parent_task_id: null } }] }), g)
    await f.call({ force: true })
    check('a move to another list whose answer is lost: the row waits', g.moves === 1 && f.tables.google_tasks_outbox.length === 1 && g.lists.L2.length === 1)
    await f.call({ force: true })
    check('…and the next run finds the task in its new list: moved once, the row settled (it used to fail for good)', g.moves === 1 && f.tables.google_tasks_outbox.length === 0 && g.lists.L2.length === 1, f.tables.google_tasks_outbox)
  }
  {
    let lost = 1
    const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'x', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] }, lose: r => r.method === 'DELETE' && lost-- > 0 })
    const f = start(googleDb({ tasks: [], google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'delete', attempts: 0, payload: { google_task_id: 'gx', google_tasklist_id: 'local-L1' } }] }), g)
    await f.call({ force: true })
    await f.call({ force: true })
    check('a delete whose answer is lost: the second one\'s 404 settles it', f.tables.google_tasks_outbox.length === 0 && g.lists.L1.length === 0)
  }

  console.log('\n== Google Tasks: a broken list of lists removes nothing ==')
  for (const [label, listOfLists] of [['an HTML page', HTML], ['{}', { body: {} }], ['no lists at all', { body: { kind: 'tasks#taskLists' } }], ['an empty body', { body: '' }], ['one list left out that is still there', { body: { kind: 'tasks#taskLists', items: [{ id: 'L1', title: 'L1' }] } }]]) {
    const g = googleTasks({ lists: { L1: [], L2: [] } })
    g.listOfLists = listOfLists
    const f = start(googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2', title: 'L2' }], google_tasks_outbox: [], tasks: [TASK({ google_task_id: 'gx', google_tasklist_id: 'local-L2' })] }), g)
    await f.call({ full: true })
    check(`${label}: both lists stay here and no task is detached from Google`, f.tables.google_task_lists.length === 2 && !f.tables.detached, { lists: f.tables.google_task_lists, detached: f.tables.detached })
  }
  {
    const g = googleTasks({ lists: { L1: [] } })
    const f = start(googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2', title: 'L2' }], google_tasks_outbox: [], tasks: [] }), g)
    await f.call({ full: true })
    check('a list really deleted on Google (404 on its own address) still goes here, its tasks detached first', f.tables.google_task_lists.map(l => l.google_id).join() === 'L1' && f.tables.detached?.join() === 'local-L2')
  }
  {
    const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'x', updated: '2026-12-24T00:00:00.000Z' }] } })
    const f = start(googleDb({ google_tasks_outbox: [], tasks: [TASK({ google_task_id: 'gx', status: 'done' })] }), g)
    const r = await f.call({ full: true })
    check('a task sent without its status changes nothing here (it used to reopen a done one), and is reported', f.tables.tasks[0].status === 'done' && JSON.stringify(r.json.partial_errors?.tasks ?? '').includes('could not read'), r.json)
  }
  {
    const g = googleTasks()
    const f = start(googleDb({ tasks: Array.from({ length: 12 }, (_, i) => TASK({ id: `t${i}`, title: `T${i}` })), google_tasks_outbox: Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, user_id: 'owner', task_id: `t${i}`, operation: 'create', payload: {}, attempts: 0 })) }), { ...g, answer: (r, c) => (r.method === 'POST' && !r.url.includes('oauth2') ? NEVER : g.answer(r, c)) })
    g.now = () => new Date(f.clock.now()).toISOString()
    const r = await f.call({ force: true })
    const rows = f.tables.google_tasks_outbox
    check('a Google that takes every create and never answers: the run still ends inside 150 s, the rows not started are given back unclaimed', r.seconds < 150 && r.json.drain_failed >= 3 && rows.length === 12 && rows.every(x => x.claimed_at === null) && rows.filter(x => x.attempts === 0).length === 12 - r.json.drain_failed, { s: r.seconds, r: r.json })
  }
}

// ─── 3b. Trakt: a watch whose add got no answer ─────────────────────────────
function traktAccount({ plays = [], movies = [], shows = [], watchlist = [], ratings = [], lose = () => false, over = () => undefined } = {}) {
  const t = { plays, adds: 0, removed: [] }
  t.answer = (r, calls) => {
    const o = over(r, calls)
    if (o !== undefined) return o
    const p = r.path
    if (p === '/sync/last_activities') return { body: { all: iso(0) } }
    if (p === '/sync/history' && r.method === 'POST') {
      t.adds++
      for (const m of JSON.parse(r.body).movies ?? []) t.plays.push({ id: 9000 + t.plays.length, watched_at: `${m.watched_at.slice(0, 16)}:00.000Z`, type: 'movie', movie: { ids: { trakt: 1, tmdb: m.ids.tmdb } } })
      return lose(r) ? LOST : { status: 201, body: { added: { movies: 1 }, not_found: {} } }
    }
    if (p === '/sync/history/remove') { const { ids } = JSON.parse(r.body); t.removed.push(...ids); t.plays = t.plays.filter(x => !ids.includes(x.id)); return { body: { deleted: {}, not_found: {} } } }
    if (p.startsWith('/sync/history/')) return { body: t.plays }
    if (p === '/sync/watched/movies') return { body: movies }
    if (p === '/sync/watched/shows') return { body: shows }
    if (p.startsWith('/sync/watchlist/movies')) return { body: watchlist }
    if (p === '/sync/ratings/movies') return { body: ratings }
    if (p.startsWith('/search/tmdb/')) return { body: [{ type: 'movie', movie: { ids: { trakt: 1 } } }] }
    if (r.method === 'GET') return { body: [] }
    return { body: {} }
  }
  return t
}
const film = (n) => ({ title: `Film ${n}`, year: 2020, ids: { trakt: 100 + n, tmdb: n } })
const library = (n, over = {}) => ({
  trakt_tokens: traktTokens(), trakt_sync_state: [{ user_id: 'owner', imported_at: iso(-HOUR), history_synced_at: iso(-HOUR), last_activities: { all: 'before' }, notes_synced_at: iso(0) }],
  movies: Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, tmdb_id: i + 1, title: `Film ${i + 1}`, trakt_id: 101 + i, ratings_fetched_at: iso(0) })),
  user_movie_entries: Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, user_id: 'owner', movie_id: `m${i + 1}`, status: 'completed', repeat_count: 0, rating: 8, watched_at: null, watchlist_rank: null, personal_note: null, rewatch_round: null, is_favorite: false, trakt_note_id: null, trakt_note_text: null, updated_at: null })),
  tv_series: [], user_tv_entries: [], user_tv_episodes: [], media_watches: [], trakt_outbox: [], trakt_queue_lists: [], media_follows: [], ...over,
})
async function traktWrites() {
  console.log('\n== Trakt: a watch whose add got no answer ==')
  const AT = '2026-12-20T20:15:00.000Z'
  const add = (over = {}) => ({ id: 'x1', user_id: 'owner', seq: 1, op: 'history_add', item_key: 'movie:1', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', watched_at: AT }, attempts: 0, last_error: null, created_at: iso(-HOUR), ...over })
  const tables = (outbox, watches = [{ id: 'w1', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: null, source: 'app' }]) => library(1, { trakt_outbox: outbox, media_watches: watches })
  const start = (t, tb) => loadFunction('trakt-api', { env: { ...TRAKT_ENV, MDBLIST_API_KEY: '' }, tables: tb, answer: t.answer })
  {
    let lost = 1
    const t = traktAccount({ lose: () => lost-- > 0, movies: [{ plays: 1, last_watched_at: AT, movie: film(1) }] })
    const f = start(t, tables([add()]))
    let r = await f.call({ action: 'sync', full: true })
    check('the add is lost: the row stays, counted as sent, the error is said', t.adds === 1 && f.tables.trakt_outbox.length === 1 && f.tables.trakt_outbox[0].attempts === 1 && /took too long/.test(JSON.stringify(r.json)), r.json ?? r.text)
    r = await f.call({ action: 'sync', full: true })
    check('the next sync finds the play on Trakt: not sent again, one play there', t.adds === 1 && t.plays.length === 1 && f.tables.trakt_outbox.length === 0 && r.json?.drained?.alreadyOnTrakt === 1, { adds: t.adds, r: r.json })
    check('…and the watch here is linked to it, not doubled', f.tables.media_watches.length === 1 && f.tables.media_watches[0].trakt_history_id === 9000, f.tables.media_watches)
  }
  {
    const t = traktAccount()
    const f = start(t, tables([add({ attempts: 2, last_error: 'Trakt could not be reached — try again in a few minutes' })]))
    await f.call({ action: 'sync' })
    check('an add Trakt never got is looked for, not found, and sent', t.adds === 1 && f.tables.trakt_outbox.length === 0 && f.calls.some(c => c.path === '/sync/history/movies/101'))
  }
  {
    const t = traktAccount({ over: r => (r.path.startsWith('/sync/history/movies/') ? { status: 502 } : undefined) })
    const f = start(t, tables([add({ attempts: 1, last_error: 'x' })]))
    const r = await f.call({ action: 'sync' })
    check('the look itself fails: nothing is sent on a guess, the outbox waits', t.adds === 0 && f.tables.trakt_outbox.length === 1 && f.tables.trakt_outbox[0].attempts === 2 && !!r.json?.drained?.error, r.json)
  }
  {
    // Two watches in the same minute, one of them linked already: that play is the other watch's.
    const t = traktAccount({ plays: [{ id: 5, watched_at: AT, type: 'movie', movie: { ids: { trakt: 1, tmdb: 1 } } }] })
    const f = start(t, tables([add({ attempts: 1, last_error: 'x' })], [{ id: 'w1', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: null, source: 'app' }, { id: 'w2', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: 5, source: 'app' }]))
    await f.call({ action: 'sync' })
    check('a play that belongs to another watch is not taken for the lost one: it is sent', t.adds === 1)
  }
  {
    // Added, the answer lost, then the watch deleted here.
    const t = traktAccount({ plays: [{ id: 9000, watched_at: AT, type: 'movie', movie: { ids: { trakt: 1, tmdb: 1 } } }] })
    const f = start(t, tables([add({ attempts: 1, last_error: 'x' }), { ...add(), id: 'x2', seq: 2, op: 'history_remove_play', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', history_id: null, watched_at: AT } }], []))
    await f.call({ action: 'sync' })
    check('a watch deleted here after its add got no answer: the play Trakt may hold is removed there, not forgotten', t.adds === 0 && t.removed.join() === '9000' && f.tables.trakt_outbox.length === 0, { adds: t.adds, removed: t.removed, left: f.tables.trakt_outbox })
  }
  {
    const t = traktAccount()
    const f = start(t, tables([add(), { ...add(), id: 'x2', seq: 2, op: 'history_remove_play', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', history_id: null, watched_at: AT } }], []))
    await f.call({ action: 'sync' })
    check('an add never sent, then its remove: both go without a word to Trakt, as before', t.adds === 0 && t.removed.length === 0 && f.tables.trakt_outbox.length === 0)
  }
  {
    const t = traktAccount({ over: r => (r.path === '/notes' ? DOWN : undefined) })
    const f = start(t, { ...tables([{ id: 'n1', user_id: 'owner', seq: 1, op: 'note_set', item_key: 'note:movie:1', payload: { type: 'movie', tmdb: 1 }, attempts: 1, last_error: 'Trakt took too long to answer — try again in a few minutes', created_at: iso(-HOUR) }]) })
    f.tables.user_movie_entries[0].personal_note = 'Seen with Ola'
    await f.call({ action: 'sync' })
    const posts = f.calls.filter(c => c.path === '/notes' && c.method === 'POST').length, reads = f.calls.findIndex(c => c.path === '/users/me/notes/movies'), first = f.calls.findIndex(c => c.path === '/notes')
    check('a new note whose add got no answer: Trakt\'s notes are read before it is added again', reads >= 0 && (posts === 0 || reads < first), f.calls.map(c => `${c.method} ${c.path}`))
  }

  console.log('\n== Trakt: a cut or empty answer removes nothing ==')
  const watched = n => Array.from({ length: n }, (_, i) => ({ plays: 1, last_watched_at: null, movie: film(i + 1) }))
  const rated = n => Array.from({ length: n }, (_, i) => ({ rating: 8, movie: film(i + 1) }))
  const mirror = async (over, body = { action: 'sync', full: true }, n = 6) => {
    const t = traktAccount({ movies: watched(n), ratings: rated(n), over })
    const f = start(t, library(n))
    const r = await f.call(body)
    return { r, f, films: f.tables.user_movie_entries.length, ratings: f.tables.user_movie_entries.filter(e => e.rating === 8).length }
  }
  let m = await mirror(() => undefined)
  check('(the same library, a good answer: nothing changes)', m.films === 6 && m.ratings === 6 && m.r.json?.kind === 'sync', m.r.json ?? m.r.text)
  for (const [label, path] of [['the watched films', '/sync/watched/movies'], ['the ratings', '/sync/ratings/movies'], ['the watch list', '/sync/watchlist/movies/rank/asc']]) {
    for (const [what, a] of [['an HTML page', HTML], ['null', { body: 'null' }], ['{}', { body: {} }], ['half a body', HALF('[{"plays":1,')], ['an empty body', { body: '' }]]) {
      m = await mirror(r => (r.path === path ? a : undefined))
      check(`${label} come as ${what}: the sync fails in plain words and changes nothing`, m.films === 6 && m.ratings === 6 && typeof m.r.json?.error === 'string' && m.r.status >= 500, m.r.json)
    }
  }
  m = await mirror(r => (r.path === '/sync/watched/movies' ? { body: [] } : undefined))
  check('[] for the watched films while 6 are here: the removals wait for the owner\'s confirm', m.films === 6 && m.r.json?.heldBack === 6, m.r.json)
  m = await mirror(r => (r.path === '/sync/watched/movies' ? { body: [] } : undefined), { action: 'sync', full: true, force: true })
  check('…and the owner\'s "Review and apply" still applies them', m.films === 0, m.r.json)
  m = await mirror(r => (r.path === '/sync/ratings/movies' ? { body: [] } : undefined))
  check('[] for the ratings while 6 are here: the ratings stay', m.ratings === 6)
  m = await mirror(r => (r.path === '/sync/watched/movies' ? { headers: { 'X-Pagination-Page-Count': '3' }, body: r.query.get('page') === '2' ? [] : watched(3) } : undefined))
  check('a page in the middle that comes back empty: an error, never a shorter library', m.films === 6 && /left out page 2 of 3/.test(m.r.json?.error ?? ''), m.r.json)
  m = await mirror(r => (r.path === '/sync/watched/movies' ? { body: watched(5) } : undefined))
  check('one film removed on Trakt still goes here', m.films === 5, m.r.json)
}

// ─── 4. Hevy ────────────────────────────────────────────────────────────────
async function hevy() {
  console.log('\n== Hevy ==')
  const KEY = { HEVY_API_KEY: 'hevy-key' }
  const routines = n => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, user_id: 'owner', title: `R${i}` }))
  const sync = async (over, here = 4) => {
    const f = loadFunction('hevy-incremental-sync', { env: KEY, tables: { hevy_workout_events_cursor: [{ user_id: 'owner', last_events_since: 'before' }], hevy_routines: routines(here), hevy_pinned_notes: Array.from({ length: here }, (_, i) => ({ id: `n${i}`, user_id: 'owner' })) }, answer: r => over(r) ?? (r.path === '/v1/workouts/events' ? { body: { page: 1, page_count: 1, events: [] } } : hevyRest(r)) })
    const r = await f.call({})
    return { r, f, routines: f.tables.hevy_routines.length, notes: f.tables.hevy_pinned_notes.length, cursor: f.tables.hevy_workout_events_cursor[0].last_events_since }
  }
  let h = await sync(() => undefined)
  check('no routine and no note at all from Hevy while 4 are here: read as an outage, none is deleted', h.r.status === 200 && h.routines === 4 && h.notes === 4, h.r.json)
  h = await sync(() => undefined, 2)
  check('the last two really deleted in Hevy still go here', h.routines === 0 && h.notes === 0, h.r.json)
  for (const [label, a] of [['an HTML page', HTML], ['{}', { body: {} }], ['an empty body', { body: '' }]]) {
    h = await sync(r => (r.path === '/v1/workouts/events' ? a : undefined))
    check(`the events come as ${label}: the sync fails and the cursor does not move past what nobody read`, h.r.status === 502 && h.cursor === 'before' && /Hevy sent an answer this app could not read/.test(h.r.json?.error), h.r.json)
    h = await sync(r => (r.path === '/v1/routines' ? a : undefined))
    check(`the routines come as ${label}: the sync fails, no routine is deleted`, h.r.status === 502 && h.routines === 4 && h.cursor === 'before', h.r.json)
  }
  h = await sync(r => (r.path === '/v1/routines' ? { body: { routines: [] } } : undefined), 2)
  check('an empty first page that doesn\'t say how many pages there are is no complete list: nothing is deleted', h.routines === 2)
  h = await sync(r => (r.path === '/v1/pinned_notes' ? { body: { page: 1, page_count: 1, pinned_notes: [{ id: 'n0', text: 'another shape' }, { id: 'n1', text: 'another shape' }, { id: 'n2', text: '' }, { id: 'n3' }] } } : undefined))
  check('notes listed in a shape this app can\'t read are still listed: their copies here stay', h.notes === 4)
  const refused = await sync(() => ({ status: 401, body: { error: 'x' } }))
  check('a refused key says so, and is no sign-in to renew', /Hevy refused the API key \(HTTP 401\)/.test(refused.r.json?.error ?? ''), refused.r.json)

  const save = async (action, payload, a) => {
    const f = loadFunction('hevy-api', { env: KEY, tables: {}, answer: () => a })
    return { r: await f.call({ action, payload }), n: f.calls.length }
  }
  const workout = { title: 'Push', start_time: '2026-12-24T08:00:00Z', end_time: '2026-12-24T09:00:00Z', exercises: [] }
  let s = await save('create_workout', workout, LOST)
  check('a new workout whose answer is lost: sent once, and the error says to press Sync before saving again', s.n === 1 && s.r.status === 502 && /took too long.*It may be saved in Hevy already: press Sync before saving it again/.test(s.r.json?.error), s.r.json)
  s = await save('create_workout', workout, { status: 500 })
  check('…the same for a 500, which may have saved it', s.n === 1 && /press Sync before saving it again/.test(s.r.json?.error), s.r.json)
  s = await save('update_routine', { id: 'r1', title: 'x', exercises: [] }, LOST)
  check('an update whose answer is lost says it plainly; saving it again changes nothing twice', s.n === 1 && /took too long/.test(s.r.json?.error) && !/press Sync/.test(s.r.json.error), s.r.json)
  s = await save('create_routine', { title: 'x', exercises: [] }, { status: 400, body: { error: '"rep_range" is not allowed' } })
  check('what Hevy didn\'t accept keeps Hevy\'s own reason, and no address', s.r.json?.error === 'Hevy did not accept the request (HTTP 400): "rep_range" is not allowed', s.r.json)
  s = await save('create_workout', workout, { status: 201, body: '' })
  check('a workout taken without an id back: says to sync, not to save again', /press Sync to bring it in, don't save it again/.test(s.r.json?.error), s.r.json)

  const slow = loadFunction('hevy-initial-sync', { env: KEY, tables: {}, speed: 400, answer: r => new Promise(res => setTimeout(() => res({ body: { page: Number(r.query.get('page')), page_count: 1000, [r.path.split('/').pop()]: [] , ...(r.path.endsWith('exercise_templates') ? { exercise_templates: [{ id: `T${r.query.get('page')}`, title: 'x', type: 'weight_reps' }] } : {}) } }), 15)) })
  const long = await slow.call({})
  check('Import with a slow Hevy and endless pages: the run ends inside 150 s with a plain error', long.seconds < 150 && long.status === 502 && /no time left to ask Hevy|took too long/.test(long.json?.error), { s: long.seconds, j: long.json })
}

// ─── Games: what a cut answer must not store or say ─────────────────────────
async function games() {
  console.log('\n== Steam, IGDB, PlayStation: a cut answer stores and says nothing false ==')
  const steam = async (body, answer, tables = {}) => { const f = loadFunction('steam-api', { env: { STEAM_API_KEY: 'steam-key', STEAM_ID64: '1' }, tables, answer }); return { r: await f.call(body), f } }
  let s = await steam({ action: 'app_details', appids: [440] }, () => ({ body: {} }))
  check('Steam: a store answer without the game\'s entry is "missing", never cached as delisted', s.r.json?.missing?.join() === '440' && (s.f.tables.steam_apps ?? []).length === 0, s.r.json)
  s = await steam({ action: 'app_details', appids: [440] }, () => ({ body: { 440: { success: false } } }))
  check('Steam: a game Steam says it doesn\'t sell is still cached as such', s.f.tables.steam_apps?.length === 1)
  s = await steam({ action: 'achievements', appid: 440 }, () => ({ status: 503 }))
  check('Steam: down is not "private profile"', /problem on its side/.test(s.r.json?.error ?? '') && !/private/.test(s.r.text), s.r.json)
  s = await steam({ action: 'achievements', appid: 440 }, () => ({ status: 403 }))
  check('Steam: a private profile still says so', /private profile/.test(s.r.json?.note ?? ''), s.r.json)

  const game = { id: 'g1', user_id: 'owner', igdb_id: 7, ttb_main_seconds: 3600 }
  const igdb = async (a) => { const f = loadFunction('igdb-api', { env: { IGDB_CLIENT_ID: 'i', IGDB_CLIENT_SECRET: 'igdb-secret' }, tables: { games: [{ ...game }] }, answer: r => (r.url.includes('twitch') ? TOKEN_ANSWER : a) }); return { r: await f.call({ action: 'refresh', offset: 0 }), f } }
  let g = await igdb({ body: [{ name: 'games', result: [{ id: 7, name: 'x' }] }] })
  check('IGDB: the times to beat missing from the answer never empty the stored ones; the rest is updated', g.f.tables.games[0].ttb_main_seconds === 3600 && g.r.json?.updated === 1, g.r.json)
  g = await igdb({ body: [{ name: 'ttb', result: [] }] })
  check('IGDB: an answer without the games stores nothing and is no "no such game"', g.f.tables.games[0].ttb_main_seconds === 3600 && /could not read/.test(g.r.json?.error ?? ''), g.r.json)
  g = await igdb({ body: [{ name: 'games', result: [{ id: 7, name: 'x' }] }, { name: 'ttb', result: [{ game_id: 7, hastily: 7200 }] }] })
  check('IGDB: a whole answer still updates', g.f.tables.games[0].ttb_main_seconds === 7200, g.r.json)

  const psn = async (action, answer) => { const f = loadFunction('psn-api', { packages: PSN_PACKAGE, tables: { psn_tokens: psnRow() }, answer }); return { r: await f.call({ action }), n: notices(f) } }
  let p = await psn('profile', () => ({ status: 503, body: {} }))
  check('PlayStation: the profile while Sony is down says so, with no notice', /PlayStation has a problem on its side/.test(p.r.json?.error ?? '') && p.n.length === 0, p.r.json)
  p = await psn('played_games', () => ({ body: { error: { code: 2241164, message: 'Expired token' } } }))
  check('PlayStation: Sony\'s own "Expired token" is still "sign in again"', p.r.json?.error === 'reauth_required', p.r.json)
}

// ─── 5. The browser ─────────────────────────────────────────────────────────
async function browser() {
  console.log('\n== The browser: its own Google Tasks outbox, after a lost answer ==')
  // The app's modules as they are; only the Supabase client and the error log are stand-ins, and a file that reads
  // import.meta.env gets one with every value set.
  let db = null
  const load = Module._load
  Module._load = function (request, ...rest) {
    if (/integrations\/supabase\/client$/.test(request)) return { supabase: { from: (...a) => db.from(...a), rpc: (...a) => db.rpc(...a) } }
    if (/utils\/logError$/.test(request)) return { logError() {} }
    return load.call(this, request, ...rest)
  }
  const currency = require.resolve('../src/features/home/api/currencyApi.ts')
  const compile = Module._extensions['.ts']
  Module._extensions['.ts'] = (m, file) => (file === currency ? m._compile(transform(fs.readFileSync(file, 'utf8').replaceAll('import.meta.env', '({ VITE_OXR_APP_ID: "x" })'), { transforms: ['typescript', 'imports'] }).code, file) : compile(m, file))
  const realFetch = global.fetch
  const answers = (answer) => {
    const asked = []
    global.fetch = async (input, init = {}) => {
      const url = new URL(String(input))
      const request = { url: String(input), path: url.pathname, query: url.searchParams, method: (init.method ?? 'GET').toUpperCase(), body: init.body ?? '', timed: !!init.signal }
      asked.push(request)
      const a = await answer(request, asked)
      if (a.kind) throw new TypeError('Load failed') // a phone that lost its connection: done or not, it can't tell
      return new Response(a.status === 204 ? null : typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {}), { status: a.status ?? 200 })
    }
    return asked
  }
  try {
    const { drainGoogleTasksOutbox } = require('../src/features/todo/api/googleTasksOutbox')
    {
      let lost = 1
      const g = googleTasks({ lose: r => r.method === 'POST' && lost-- > 0 })
      g.now = () => new Date().toISOString()
      const tables = googleDb()
      db = memoryDb({ tables, rpc: googleRpc })
      const asked = answers(g.answer)
      const first = await drainGoogleTasksOutbox('tok', { force: true })
      check('a create whose answer is lost: the row remembers what it sent', first.failed === 1 && g.posts === 1 && tables.google_tasks_outbox[0].payload.create_sent?.title === 'Buy milk')
      const second = await drainGoogleTasksOutbox('tok', { force: true })
      check('the next save finds the task on Google and links it: one task there', second.drained === 1 && g.posts === 1 && tables.tasks[0].google_task_id === 'g1' && tables.google_tasks_outbox.length === 0, tables)
      check('every call of the browser has a limit too', asked.length >= 3 && asked.every(a => a.timed))
      // The row the browser left is one the function understands, and the other way round.
      const h = googleTasks({ lists: { L1: [...g.lists.L1] } })
      h.now = g.now
      const f = loadFunction('google-tasks-sync', { env: GOOGLE_ENV, tables: googleDb({ google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', attempts: 1, payload: JSON.parse(JSON.stringify({ create_sent: { at: new Date(Date.now() - 1000).toISOString(), list: '@default', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', parent: null } })) }] }), rpc: googleRpc, answer: h.answer })
      await f.call({ force: true })
      check('…and a create the browser lost is settled by the function', h.posts === 0 && f.tables.tasks.length === 1 && f.tables.tasks[0].google_task_id === 'g1', f.tables.tasks)
    }
    {
      let lost = 1
      const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'Buy milk', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }], L2: [] }, lose: r => r.path.endsWith('/move') && lost-- > 0 })
      g.now = () => new Date().toISOString()
      const tables = googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2' }], tasks: [TASK({ google_task_id: 'gx', google_tasklist_id: 'local-L2' })],
        google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'update', attempts: 0, payload: { prev_google_tasklist_id: 'local-L1', prev_parent_task_id: null } }] })
      db = memoryDb({ tables, rpc: googleRpc })
      answers(g.answer)
      await drainGoogleTasksOutbox('tok', { force: true })
      const r = await drainGoogleTasksOutbox('tok', { force: true })
      check('a move whose answer is lost is found in its new list, moved once', r.drained === 1 && g.moves === 1 && tables.google_tasks_outbox.length === 0)
    }
    {
      const lists = require('../src/features/todo/api/googleTaskListsApi')
      db = Object.assign(memoryDb({ tables: { google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'Old' }] }, rpc: googleRpc }))
      answers(() => ({ status: 404, body: { error: { message: 'Not found' } } }))
      check('a list already gone on Google (an earlier Delete whose answer was lost) goes here too', await lists.deleteGoogleTaskListMirrored('tok', 'local-L1', 'L1').then(() => true, e => e.message) === true)
    }

    console.log('\n== The browser: an outage is not "sign in again", and a wrong answer is not shown ==')
    const { refreshCalendarToken, GoogleSignInNeeded } = require('../src/features/calendar/api/calendarApi')
    const invoke = (status, body) => ({ functions: { invoke: async () => (status < 300 ? { data: body, error: null } : { data: null, error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: new Response(JSON.stringify(body), { status }) }) }) } })
    const asks = async (status, body) => refreshCalendarToken(invoke(status, body)).then(() => 'token', e => `${e instanceof GoogleSignInNeeded ? 'sign in' : 'trouble'}: ${e.message}`)
    check('no stored sign-in, or one Google refused: sign in', /^sign in/.test(await asks(404, { error: 'not_connected' })) && /^sign in/.test(await asks(401, { error: 'Google refused the stored sign-in', reconnect_required: true })))
    check('Google down: its own words, not "sign in"', await asks(502, { error: 'Google took too long to answer — try again in a few minutes', reconnect_required: false }) === 'trouble: Google took too long to answer — try again in a few minutes')
    const fails = async (read, a) => { answers(() => a); return read().then(() => 'an answer', e => e.message) }
    const { fetchWeather } = require('../src/features/home/api/weatherApi')
    check('the forecast: an HTML page and an answer without a forecast are failures in plain words', await fails(() => fetchWeather(59.9, 10.7), HTML) === 'The weather service sent an answer this app could not read' && await fails(() => fetchWeather(59.9, 10.7), { body: { properties: {} } }) === 'The weather service sent no forecast')
    const { fetchCurrencyData } = require(currency)
    const rates = { timestamp: 1766570400, base: 'USD', rates: { NOK: 10, TRY: 40, EUR: 0.9, USD: 1, XAU: 0.0004 } }
    answers(() => ({ body: rates }))
    check('the rates: a whole answer still gives them', Math.round((await fetchCurrencyData()).primary.rate) === 4)
    check('…an answer without one of them is a failure, never a rate of 1.00', await fails(fetchCurrencyData, { body: { ...rates, rates: {} } }) === 'Open Exchange Rates sent no rates')
    const { lookupBarcode } = require('../src/features/recipes/api/openFoodFactsApi')
    check('a scanned code: 404 is "not found"; 503 is "busy", never "not found"', await fails(() => lookupBarcode('7000000000035'), { status: 404 }) === 'an answer' && /busy right now/.test(await fails(() => lookupBarcode('7000000000035'), { status: 503 })))
  } finally {
    global.fetch = realFetch
    Module._load = load
    Module._extensions['.ts'] = compile
  }
}

;(async () => {
  console.log('\n== The same troubles for every function that reads ==')
  for (const s of READS) await troubles(s)
  await signIns()
  await googleWrites()
  await traktWrites()
  await hevy()
  await games()
  await browser()
  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { finished = true; console.log(`  ✗ crashed: ${e.stack}`); process.exit(1) })
