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
 *   5. what the second review found: a page missing in the middle, a note or a watch changed while its first try waits,
 *      a lost create followed by a delete or a move, a question that must stay until it is answered;
 *   6. a change Trakt keeps failing on (500) among others, an import that stopped early, and a picture or manual that stops
 *      arriving, in the function and in the browser's queue (25.12.2026);
 *   7. the browser: its copy of the Google Tasks outbox after a lost answer, an outage that is not "sign in again",
 *      and answers without what they should hold (the forecast, the rates, a food).
 * Strava is left out on the owner's word, 24.12.2026.
 *
 *   Run:  node scripts/verify-service-answers.cjs [part …]   (reads, hevyPages, traktSequences … — PARTS at the end)
 */
require('sucrase/register')
const fs = require('node:fs')
const Module = require('node:module')
const { transform } = require('sucrase')
const { loadFunction, memoryDb, NEVER, DOWN, LOST, HALF, PIECES, HTML } = require('./edge-function-harness.cjs')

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
let claims = 0
/** The database functions the sync calls, as the migrations have them (shortened to what these checks look at). */
const googleRpc = {
  claim_google_tasks_outbox: (a, t) => (t.google_tasks_outbox ?? []).filter(r => !a.p_user_id || r.user_id === a.p_user_id).map(r => { r.claimed_at = `claim-${++claims}`; const mine = structuredClone(r); if (t.steal) r.claimed_at = 'another worker'; return mine }),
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
    const f = start(googleDb({ google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', attempts: 1, payload: { create_sent: { at: iso(-10 * 60_000), list: 'L1', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', parent: null } } }] }), g)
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
  const add = (over = {}) => ({ id: 'x1', user_id: 'owner', seq: 1, op: 'history_add', item_key: 'movie:1', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', watched_at: AT }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR), ...over })
  const tables = (outbox, watches = [{ id: 'w1', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: null, source: 'app' }]) => library(1, { trakt_outbox: outbox, media_watches: watches })
  const start = (t, tb) => loadFunction('trakt-api', { env: { ...TRAKT_ENV, MDBLIST_API_KEY: '' }, tables: tb, answer: t.answer })
  {
    let lost = 1
    const t = traktAccount({ lose: () => lost-- > 0, movies: [{ plays: 1, last_watched_at: AT, movie: film(1) }] })
    const f = start(t, tables([add()]))
    let r = await f.call({ action: 'sync', full: true })
    check('the add is lost: the row stays, counted as sent, the error is said', t.adds === 1 && f.tables.trakt_outbox.length === 1 && f.tables.trakt_outbox[0].attempts === 1 && /took too long/.test(JSON.stringify(r.json)), r.json ?? r.text)
    f.clock.skip(HOUR)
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
    const f = start(t, { ...tables([{ id: 'n1', user_id: 'owner', seq: 1, op: 'note_set', item_key: 'note:movie:1', payload: { type: 'movie', tmdb: 1 }, attempts: 1, last_error: 'Trakt took too long to answer — try again in a few minutes', created_at: iso(-HOUR), next_retry_at: iso(-HOUR) }]) })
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
  await m.f.call(say(m.f))
  check('…and the owner\'s Review still applies them', m.f.tables.user_movie_entries.length === 0)
  m = await mirror(r => (r.path === '/sync/watched/movies' ? { body: [] } : undefined), { action: 'sync', full: true, force: true, yes: 'made up' })
  check('…but a yes to nothing asked covers nothing: it asks first', m.films === 6 && m.r.json?.heldBack === 6, m.r.json)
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

// ─── 5. The second review's sequences (24.12.2026) ──────────────────────────
/** A Trakt list answer with its paging headers, `limit` rows a page. */
const paged = (rows, r, over = {}) => {
  const limit = Number(r.query.get('limit')), page = Number(r.query.get('page'))
  return { headers: { 'X-Pagination-Page-Count': String(Math.max(1, Math.ceil(rows.length / limit))), 'X-Pagination-Item-Count': String(rows.length), ...over.headers }, body: over.body ?? rows.slice((page - 1) * limit, page * limit) }
}

async function hevyPages() {
  console.log('\n== Hevy: a page left out in the middle ==')
  const KEY = { HEVY_API_KEY: 'hevy-key' }
  const ids = n => Array.from({ length: n }, (_, i) => `x${String(i).padStart(2, '0')}`)
  /** 35 rows here and in Hevy, 10 a page; `odd(page)` replaces a page's answer. */
  const run = async (list, odd, fn = 'hevy-incremental-sync') => {
    const mine = ids(35)
    const events = [{ type: 'updated', workout: null }, { type: 'updated', workout: null }, { type: 'deleted', id: 'gone', deleted_at: 'x' }]
    const f = loadFunction(fn, { env: KEY, tables: { hevy_workout_events_cursor: [{ user_id: 'owner', last_events_since: 'before' }], hevy_workouts: [{ id: 'gone', user_id: 'owner' }], hevy_routines: mine.map(id => ({ id, user_id: 'owner' })), hevy_pinned_notes: mine.map(id => ({ id, user_id: 'owner' })) }, answer: r => {
      const key = r.path.split('/').pop(), page = Number(r.query.get('page')), size = Number(r.query.get('pageSize'))
      if (key === list) { const o = odd(page); if (o) return o }
      if (key === 'events') return { body: { page, page_count: 3, events: [events[page - 1]] } }
      if (key === 'routines' || key === 'pinned_notes') { const rows = mine.map(id => ({ id, title: id, exercises: [], exercise_template_id: 'T1', content: 'x' })); return { body: { page, page_count: Math.ceil(35 / size), [key]: rows.slice((page - 1) * size, page * size) } } }
      if (key === 'workouts' && fn === 'hevy-initial-sync') return { body: { page, page_count: 3, workouts: [] .concat(page <= 3 ? [{ id: `w${page}`, title: 'x', exercises: [] }] : []) } }
      return hevyRest(r)
    } })
    const r = await f.call({})
    return { r, f, routines: f.tables.hevy_routines.length, notes: f.tables.hevy_pinned_notes.length, cursor: f.tables.hevy_workout_events_cursor[0].last_events_since, workouts: f.tables.hevy_workouts.map(w => w.id) }
  }
  const body = (key, page_count, rows = []) => ({ body: { page: 0, page_count, [key]: rows } })
  let h = await run('none', () => null)
  check('(35 routines and 35 notes, every page there: all stay, the deletion on page 3 of the events is made, the cursor moves)', h.routines === 35 && h.notes === 35 && !h.workouts.includes('gone') && h.cursor !== 'before', h.r.json)
  for (const [what, odd] of [['a 404', { status: 404, body: {} }], ['an empty page', body('routines', 4)], ['an empty page that now says 2 pages', body('routines', 2)]]) {
    h = await run('routines', p => (p === 2 ? odd : null))
    check(`routines, page 2 of 4 is ${what}: none of the 35 is deleted, and the sync says so`, h.routines === 35 && h.r.status === 502 && h.cursor === 'before', { left: h.routines, r: h.r.json })
  }
  h = await run('routines', p => (p === 2 ? body('routines', 2, ids(20).slice(10).map(id => ({ id, title: id, exercises: [] }))) : null))
  check('routines, page 2 suddenly says there are only 2 pages: pages 3 and 4 are still read', h.routines === 35, { left: h.routines, r: h.r.json })
  for (const [what, odd] of [['a 404', { status: 404, body: {} }], ['an empty page', body('events', 3)]]) {
    h = await run('events', p => (p === 2 ? odd : null))
    check(`events, page 2 of 3 is ${what}: the cursor stays, so the deletion on page 3 is read next time`, h.cursor === 'before' && h.r.status === 502, { cursor: h.cursor, r: h.r.json })
  }
  h = await run('workouts', p => (p === 2 ? { status: 404, body: {} } : null), 'hevy-initial-sync')
  check('Import, page 2 of 3 of the workouts is a 404: an error, and the cursor is not set past what nobody read', h.r.status === 502 && h.cursor === 'before', { cursor: h.cursor, r: h.r.json })
  const notes = loadFunction('hevy-incremental-sync', { env: KEY, tables: { hevy_pinned_notes: ids(250).map(id => ({ id, user_id: 'owner' })) }, answer: r => {
    const page = Number(r.query.get('page'))
    if (r.path.endsWith('pinned_notes')) return page === 2 ? { status: 404, body: {} } : body('pinned_notes', 3, ids(250).slice((page - 1) * 100, page * 100).map(id => ({ id, exercise_template_id: 'T1', content: 'x' })))
    return r.path.endsWith('events') ? body('events', 1) : hevyRest(r)
  } })
  const nr = await notes.call({})
  check('pinned notes, page 2 of 3 is a 404: none of the 250 is deleted, and the Sync says they were not read', notes.tables.hevy_pinned_notes.length === 250 && nr.json?.pinned_notes === null, { left: notes.tables.hevy_pinned_notes.length, r: nr.json })
}

/** Trakt with notes: one film (tmdb 1) and the notes written on it. `lose` the first answer to a new note. */
function traktNotes({ lose = 0, notes = [] } = {}) {
  let changed = 0
  const t = { notes, posts: 0 }
  const touch = () => { changed++ }
  const listed = () => t.notes.map(n => ({ attached_to: { type: 'movie' }, type: 'movie', movie: film(1), note: { id: n.id, notes: n.text, updated_at: iso(0) } }))
  t.over = r => {
    if (r.path === '/sync/last_activities') return { body: { all: `all-${changed}`, notes: { updated_at: `notes-${changed}` } } }
    if (r.path === '/users/me/notes/movies') return paged(listed(), r)
    if (r.path === '/notes' && r.method === 'POST') {
      t.posts++; touch()
      const n = { id: 500 + t.posts, text: JSON.parse(r.body).notes }
      t.notes.push(n)
      return lose-- > 0 ? LOST : { status: 201, body: { id: n.id, notes: n.text } }
    }
    const one = /^\/notes\/(\d+)$/.exec(r.path)
    if (!one) return undefined
    const n = t.notes.find(x => x.id === Number(one[1]))
    if (!n) return { status: 404, body: {} }
    if (r.method === 'PUT') { n.text = JSON.parse(r.body).notes; touch() }
    if (r.method === 'DELETE') { t.notes = t.notes.filter(x => x !== n); touch(); return { status: 204 } }
    return { body: { id: n.id, notes: n.text } }
  }
  return t
}
const TRAKT_ONLY = { ...TRAKT_ENV, MDBLIST_API_KEY: '' }

async function traktSequences() {
  console.log('\n== Trakt: a note whose first answer was lost, then changed here ==')
  const row = (id, seq, op = 'note_set') => ({ id, user_id: 'owner', seq, op, item_key: 'note:movie:1', payload: { type: 'movie', tmdb: 1, ...(op === 'note_remove' ? { note_id: null } : {}) }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR) })
  const noted = async (change, { via = 'outbox' } = {}) => {
    const t = traktNotes({ lose: 1 })
    const account = traktAccount({ over: t.over, movies: [{ plays: 1, last_watched_at: null, movie: film(1) }], ratings: [{ rating: 8, movie: film(1) }] })
    const tables = library(1, { trakt_outbox: via === 'outbox' ? [row('n1', 1)] : [] })
    tables.user_movie_entries[0].personal_note = 'A'
    if (via === 'comparison') tables.trakt_sync_state[0].notes_synced_at = null
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    await f.call({ action: 'sync' })
    change(f.tables)
    f.clock.skip(HOUR)
    for (let i = 0; i < 3; i++) { await f.call({ action: 'sync' }); f.clock.skip(HOUR) }
    return { here: f.tables.user_movie_entries[0].personal_note, there: t.notes.map(n => n.text), posts: t.posts, left: f.tables.trakt_outbox.length }
  }
  for (const via of ['outbox', 'comparison']) {
    let n = await noted(tb => { tb.user_movie_entries[0].personal_note = 'B'; tb.trakt_outbox.push(row('n2', 2)) }, { via })
    check(`${via}: "A" was sent and its answer lost, "B" is written here: "B" stays here and is on Trakt, one note`, n.here === 'B' && n.there.join() === 'B' && n.left === 0, n)
    n = await noted(() => {}, { via })
    check(`${via}: nothing changed since: linked, still one note`, n.here === 'A' && n.there.join() === 'A' && n.posts === 1 && n.left === 0, n)
    n = await noted(tb => { tb.user_movie_entries[0].personal_note = null; tb.trakt_outbox.push(row('n2', 2, 'note_remove')) }, { via })
    check(`${via}: the note is deleted here before the answer is known: it goes on Trakt too, and does not come back`, n.here == null && n.there.length === 0 && n.left === 0, n)
  }

  {
    // A note Trakt refuses (the account's limit) was not made: nothing is remembered as sent. And the list of notes also
    // holds the ones on single plays of a film: two rows of one film are two rows, not a cut list.
    const t = traktNotes()
    const listed = [1, 2].map(id => ({ attached_to: { type: id === 1 ? 'movie' : 'history' }, type: 'movie', movie: film(2), note: { id, notes: 'x', updated_at: iso(0) } }))
    const account = traktAccount({ movies: [1, 2].map(n => ({ plays: 1, last_watched_at: null, movie: film(n) })), ratings: [1, 2].map(n => ({ rating: 8, movie: film(n) })), over: r => (r.path === '/users/me/notes/movies' ? paged(listed, r) : r.path === '/notes' ? { status: 420, body: {} } : t.over(r)) })
    const tables = library(2, { trakt_outbox: [row('n1', 1)] })
    Object.assign(tables.user_movie_entries[0], { personal_note: 'A' })
    tables.trakt_sync_state[0].notes_synced_at = null
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    const r = await f.call({ action: 'sync' })
    check('a note over Trakt\'s limit: it stays here, and nothing is remembered as sent', f.tables.user_movie_entries[0].personal_note === 'A' && f.tables.user_movie_entries[0].trakt_note_text === null && /limit/.test(r.json?.notes?.warning ?? ''), f.tables.user_movie_entries[0])
    check('two notes of one film in the list: a whole list', !/stopped early/.test(r.json?.notes?.warning ?? '') && f.tables.user_movie_entries[1].personal_note === 'x', r.json?.notes)
  }

  console.log('\n== Trakt: a watch deleted here while its add waits out a failed try ==')
  const AT = '2026-12-20T20:15:00.000Z'
  const add = { id: 'x1', user_id: 'owner', seq: 1, op: 'history_add', item_key: 'movie:1', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', watched_at: AT }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR) }
  // As the database queues them: one watch removed (held 7 days for an older function), or the whole film unmarked.
  const single = { ...add, id: 'x2', seq: 2, op: 'history_remove_play', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', history_id: null, watched_at: AT }, next_retry_at: iso(7 * 24 * HOUR) }
  const whole = { ...add, id: 'x2', seq: 2, op: 'history_remove', payload: { type: 'movie', tmdb: 1 } }
  for (const [how, removal] of [['the watch deleted', single], ['the whole film unmarked', whole]]) for (const [first, lost] of [['landed, its answer lost', LOST], ['never arrived', DOWN]]) {
    let tries = 0
    const account = traktAccount({ over: r => {
      if (r.path === '/sync/history' && r.method === 'POST' && tries++ === 0) { if (lost === LOST) account.plays.push({ id: 9000, watched_at: AT, type: 'movie', movie: film(1) }); return lost }
      if (r.path === '/sync/history/remove' && JSON.parse(r.body).movies) { account.plays = []; return { body: { deleted: { movies: 1 }, not_found: {} } } }
      if (r.path === '/sync/watched/movies') return { body: account.plays.length ? [{ plays: account.plays.length, last_watched_at: AT, movie: film(1) }] : [] }
      if (r.path.startsWith('/sync/history/') && r.method === 'GET') return { body: account.plays }
      return undefined
    } })
    const tables = library(1, { trakt_outbox: [structuredClone(add)], media_watches: [{ id: 'w1', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: null, source: 'app' }] })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    await f.call({ action: 'sync' })
    f.tables.media_watches = []
    Object.assign(f.tables.user_movie_entries[0], { status: 'wishlist' })
    f.tables.trakt_outbox.push(structuredClone(removal))
    for (let i = 0; i < 3; i++) { await f.call({ action: 'sync' }); f.clock.skip(HOUR) }
    check(`the add ${first}, then ${how}: no play on Trakt, no watch here, nothing left to send`, account.plays.length === 0 && f.tables.media_watches.length === 0 && f.tables.trakt_outbox.length === 0, { plays: account.plays, here: f.tables.media_watches, left: f.tables.trakt_outbox.map(o => o.op) })
  }

  console.log('\n== Trakt: an answer that is short ==')
  const watched = n => Array.from({ length: n }, (_, i) => ({ plays: 1, last_watched_at: null, movie: film(i + 1) }))
  const rated = n => Array.from({ length: n }, (_, i) => ({ rating: 8, movie: film(i + 1) }))
  const mirror = async (n, answers, body = { action: 'sync', full: true }) => {
    const account = traktAccount({ over: r => (answers[r.path] ? answers[r.path](r) : r.path === '/sync/watched/movies' ? paged(watched(n), r) : r.path === '/sync/ratings/movies' ? paged(rated(n), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(n), answer: account.answer })
    const r = await f.call(body)
    return { r, f, films: f.tables.user_movie_entries.length, ratings: f.tables.user_movie_entries.filter(e => e.rating === 8).length, held: r.json?.heldBack }
  }
  let m = await mirror(300, {})
  check('(300 films over two pages, all there: nothing changes, nothing is asked)', m.films === 300 && m.ratings === 300 && !m.held, m.r.json ?? m.r.text)
  m = await mirror(260, { '/sync/watched/movies': () => ({ body: watched(260).slice(0, 250) }) })
  check('exactly a full page and no paging header: it may not be all, so the 10 films it lacks wait', m.films === 260 && m.held === 10, m.r.json)
  m = await mirror(260, { '/sync/watched/movies': r => paged(watched(260), r, { body: Number(r.query.get('page')) === 1 ? watched(240) : watched(260).slice(250) }) })
  check('a page 10 rows short of what Trakt itself counts: the 10 films wait', m.films === 260 && m.held === 10, m.r.json)
  m = await mirror(260, { '/sync/ratings/movies': r => paged(rated(260), r, { body: Number(r.query.get('page')) === 1 ? rated(240) : rated(260).slice(250) }) })
  check('…the same for ratings: none is cleared', m.ratings === 260 && m.held === 10, { ratings: m.ratings, held: m.held })
  m = await mirror(700, { '/sync/watched/movies': r => paged(watched(700), r, { headers: { 'X-Pagination-Page-Count': Number(r.query.get('page')) === 1 ? '2' : '3' } }) })
  check('a list that grows by a page while it is read: the new page is read too', m.films === 700 && !m.held && m.f.calls.some(c => c.path === '/sync/watched/movies' && c.query.get('page') === '3'), { films: m.films, held: m.held })
  m = await mirror(40, { '/sync/ratings/movies': r => paged(rated(25), r) })
  check('15 of 40 ratings gone in a whole answer: more than a sync clears by itself, so they wait like removals', m.ratings === 40 && m.held === 15, { ratings: m.ratings, held: m.held })
  m = await mirror(40, { '/sync/ratings/movies': r => paged(rated(38), r) })
  check('2 ratings really taken away on Trakt go here', m.ratings === 38 && !m.held, { ratings: m.ratings, held: m.held })
  for (const [what, headers] of [['by its own count', { 'X-Pagination-Item-Count': '4' }], ['by the watched list, which says 4 plays', {}]]) {
    const plays = [1, 2, 3, 4].map(i => ({ id: i, watched_at: `202${i}-01-01T20:00:00.000Z`, type: 'movie', movie: film(1) }))
    let whole = false
    const account = traktAccount({ over: r => (r.path === '/sync/watched/movies' ? { body: [{ plays: whole ? 1 : 4, last_watched_at: plays[3].watched_at, movie: film(1) }] } : r.path.startsWith('/sync/history/movies') ? { headers: whole ? { 'X-Pagination-Item-Count': '1' } : headers, body: [plays[3]] } : undefined) })
    const tables = library(1, { media_watches: plays.map(p => ({ id: `w${p.id}`, user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: p.watched_at, trakt_history_id: p.id, source: 'trakt' })) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    const r = await f.call({ action: 'sync', full: true })
    check(`one film's history comes with 1 of its 4 plays (seen ${what}): no watch here is removed, the 3 wait`, f.tables.media_watches.length === 4 && r.json?.heldBack === 3, { left: f.tables.media_watches.length, r: r.json?.heldBack })
    await f.call(say(f))
    check('…a yes never covers a cut history', f.tables.media_watches.length === 4, f.tables.media_watches.length)
    whole = true
    await f.call({ action: 'sync', full: true })
    check('…a whole one that lacks them takes the three', f.tables.media_watches.length === 1 && f.tables.trakt_sync_state[0].last_result?.heldBack === 0, { left: f.tables.media_watches.length, held: f.tables.trakt_sync_state[0].last_result?.held })
  }

  console.log('\n== Trakt: watched films come back as nothing, and the question stays ==')
  const listed = n => Array.from({ length: n }, (_, i) => ({ rank: i + 1, listed_at: null, type: 'movie', movie: film(i + 1) }))
  const seen = tables => { for (const e of tables.user_movie_entries) Object.assign(e, { repeat_count: 2, watched_at: '2025-05-05T20:00:00.000Z' }); return tables }
  for (const [what, extra] of [['on the watch list too', { '/sync/watchlist/movies/rank/asc': r => paged(listed(6), r) }], ['half-watched too', { '/sync/playback/movies': r => paged(Array.from({ length: 6 }, (_, i) => ({ id: i + 1, progress: 40, type: 'movie', movie: film(i + 1) })), r) }]]) {
    const account = traktAccount({ ratings: rated(6), over: r => (extra[r.path] ? extra[r.path](r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: seen(library(6)), answer: account.answer })
    const r = await f.call({ action: 'sync', full: true })
    check(`[] for the watched films, all 6 ${what}: every film stays Completed with its date and its plays, and the owner is asked`, f.tables.user_movie_entries.every(e => e.status === 'completed' && e.repeat_count === 2 && e.watched_at) && r.json?.heldBack === 6, { e: f.tables.user_movie_entries.slice(0, 2), held: r.json?.heldBack })
  }
  {
    let gone = true, all = 0
    const account = traktAccount({ over: r => (r.path === '/sync/last_activities' ? { body: { all: `v${all}` } } : r.path === '/sync/watched/movies' ? paged(gone ? watched(20) : watched(40), r) : r.path === '/sync/ratings/movies' ? paged(rated(40), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(40), answer: account.answer })
    const stored = () => f.tables.trakt_sync_state[0].last_result?.heldBack
    await f.call({ action: 'sync' })
    const first = stored()
    await f.call({ action: 'sync' }); await f.call({ action: 'sync' })
    check('20 removals wait; two syncs with nothing new on Trakt later the question is still there', first === 20 && stored() === 20, { first, later: stored() })
    gone = false; all = 1
    await f.call({ action: 'sync' })
    check('…and it goes when Trakt lists the films again', stored() === 0 && f.tables.user_movie_entries.length === 40, stored())
    gone = true; all = 2
    await f.call({ action: 'sync' })
    await f.call(say(f))
    check('…or when the owner answers it', stored() === 0 && f.tables.user_movie_entries.length === 20, { stored: stored(), films: f.tables.user_movie_entries.length })
  }
  {
    let empty = true
    const account = traktAccount({ over: r => (r.path === '/sync/last_activities' ? { body: { all: 'same' } } : r.path === '/sync/watched/movies' ? paged(watched(6), r) : r.path === '/sync/ratings/movies' ? paged(empty ? [] : rated(6), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(6), answer: account.answer })
    let r = await f.call({ action: 'sync' })
    const says = JSON.stringify(f.tables.trakt_sync_state[0].last_result?.held ?? null)
    check('no rating at all from Trakt while 6 are here: they stay, and the result says which kind and why', f.tables.user_movie_entries.every(e => e.rating === 8) && r.json?.heldBack === 6 && says.includes('"filmRatings"') && says.includes('"empty"'), r.json?.held)
    empty = false
    await f.call({ action: 'sync' })
    check('an outage over: the next sync looks again by itself, and the question goes', f.tables.trakt_sync_state[0].last_result?.heldBack === 0, f.tables.trakt_sync_state[0].last_result)
    empty = true
    await f.call({ action: 'sync', full: true })
    const during = f.tables.trakt_sync_state[0].last_result?.heldBack
    empty = false
    await f.call({ action: 'sync' })
    check('…also when the owner\'s own Sync now met it and nothing changed on Trakt since', during === 6 && f.tables.trakt_sync_state[0].last_result?.heldBack === 0, { during, after: f.tables.trakt_sync_state[0].last_result?.heldBack })
    empty = true
    await f.call({ action: 'sync', full: true })
    r = await f.call(say(f))
    check('the owner accepts that Trakt has no ratings: they are cleared here', f.tables.user_movie_entries.every(e => e.rating === null) && r.json?.heldBack === 0, r.json?.heldBack)
  }
  {
    let ratings = 40
    const account = traktAccount({ over: r => (r.path === '/sync/watched/movies' ? paged(watched(28), r) : r.path === '/sync/ratings/movies' ? paged(rated(ratings), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(40), answer: account.answer })
    const first = await f.call({ action: 'sync', full: true })
    ratings = 0
    const forced = await f.call(say(f))
    check('the owner says yes to 12 films, and Trakt\'s ratings come back empty in that very run: the 12 films go, no rating does, and it asks about those', first.json?.heldBack === 12 && f.tables.user_movie_entries.length === 28 && f.tables.user_movie_entries.every(e => e.rating === 8) && forced.json?.heldBack === 28 && forced.json.held.length === 1, { first: first.json?.held, forced: forced.json?.held, films: f.tables.user_movie_entries.length })
    ratings = 40
    await f.call({ action: 'sync' })
    check('…and with the ratings back, nothing is left to ask', f.tables.user_movie_entries.length === 28 && f.tables.trakt_sync_state[0].last_result.heldBack === 0, { films: f.tables.user_movie_entries.length, held: f.tables.trakt_sync_state[0].last_result.held })
  }
  {
    // The other things a cut list could take: hearts, notes, a remove that thinks its play is gone.
    const cutAt = (path, rows) => r => (r.path === path ? { headers: { 'X-Pagination-Page-Count': '1', 'X-Pagination-Item-Count': '9' }, body: rows } : undefined)
    const heart = traktAccount({ movies: watched(3), ratings: rated(3), over: cutAt('/sync/favorites/movies', [{ movie: film(1) }]) })
    const tables = library(3)
    for (const e of tables.user_movie_entries) e.is_favorite = true
    let f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: heart.answer })
    await f.call({ action: 'sync', full: true })
    check('the favorites come cut: no heart is taken away here', f.tables.user_movie_entries.every(e => e.is_favorite))
    const t = traktNotes({ notes: [{ id: 501, text: 'one' }] })
    const noted = traktAccount({ movies: watched(3), ratings: rated(3), over: r => cutAt('/users/me/notes/movies', [{ attached_to: { type: 'movie' }, type: 'movie', movie: film(1), note: { id: 501, notes: 'one', updated_at: iso(0) } }])(r) ?? t.over(r) })
    const withNotes = library(3)
    withNotes.user_movie_entries.forEach((e, i) => Object.assign(e, { personal_note: ['one', 'two', 'three'][i], trakt_note_id: 501 + i, trakt_note_text: ['one', 'two', 'three'][i] }))
    withNotes.trakt_sync_state[0].notes_synced_at = null
    f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: withNotes, answer: noted.answer })
    const nr = await f.call({ action: 'sync' })
    check('the notes come cut: the ones left out stay here, it says so, and they are read again next time', f.tables.user_movie_entries.map(e => e.personal_note).join() === 'one,two,three' && /stopped early/.test(nr.json?.notes?.warning ?? '') && !f.tables.trakt_sync_state[0].notes_synced_at, nr.json?.notes)
    const plays = traktAccount({ movies: watched(1), ratings: rated(1), over: cutAt('/sync/history/movies/101', []) })
    f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(1, { trakt_outbox: [{ id: 'x1', user_id: 'owner', seq: 1, op: 'history_remove_play', item_key: 'movie:1', payload: { type: 'movie', tmdb: 1, watch_id: 'w1', history_id: null, watched_at: AT }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR) }] }), answer: plays.answer })
    await f.call({ action: 'sync' })
    check('a removed watch whose play a cut history does not show: the remove waits, it is not "gone already"', f.tables.trakt_outbox.length === 1, f.tables.trakt_outbox)
  }
  {
    // 6 ratings gone as "nothing at all", and one film really removed: the film goes, the ratings wait.
    const m2 = await mirror(6, { '/sync/watched/movies': r => paged(watched(5), r), '/sync/ratings/movies': r => paged([], r) })
    check('one empty kind does not hold back a single real removal of another', m2.films === 5 && m2.ratings === 5 && m2.held === 5, { films: m2.films, ratings: m2.ratings, held: m2.held })
  }
}

async function googleSequences() {
  console.log('\n== Google Tasks: a lost create, then something else happens here ==')
  const start = (tables, g, extra = {}) => {
    const f = loadFunction('google-tasks-sync', { env: GOOGLE_ENV, tables, rpc: googleRpc, answer: g.answer, ...extra })
    g.now = () => new Date(f.clock.now()).toISOString()
    return f
  }
  const lost = () => { let n = 1; return r => r.method === 'POST' && !r.path.endsWith('/move') && n-- > 0 }
  for (const [what, change] of [['the task is deleted here', t => { t.tasks = [] }], ['Google sync is turned off for it', t => { t.tasks[0].google_sync_enabled = false }], ['the task is cancelled', t => { t.tasks[0].status = 'cancelled' }]]) {
    const g = googleTasks({ lose: lost() })
    const f = start(googleDb(), g)
    await f.call({ force: true })
    change(f.tables)
    const mine = f.tables.tasks.length
    await f.call({ force: true }); await f.call({ force: true, full: true })
    check(`${what}: the task on Google goes too, and none comes back`, g.lists.L1.length === 0 && f.tables.tasks.length === mine && f.tables.google_tasks_outbox.length === 0, { google: g.lists.L1, here: f.tables.tasks.map(t => t.id), left: f.tables.google_tasks_outbox })
  }
  {
    const g = googleTasks({ lists: { L1: [], L2: [] }, lose: lost() })
    const f = start(googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', is_default: true }, { id: 'local-L2', user_id: 'owner', google_id: 'L2', is_default: false }] }), g)
    await f.call({ force: true })
    f.tables.tasks[0].google_tasklist_id = 'local-L2'
    await f.call({ force: true })
    check('the task is moved to another list: linked, and moved on Google too', g.posts === 1 && g.lists.L2.length === 1 && g.lists.L1.length === 0 && f.tables.tasks[0].google_task_id === 'g1' && f.tables.google_tasks_outbox.length === 0, { lists: g.lists, left: f.tables.google_tasks_outbox })
  }
  {
    const g = googleTasks({ lose: lost() })
    let hidden = true // Google took it, and its list does not show it yet
    const f = start(googleDb(), { ...g, answer: (r, c) => (hidden && r.method === 'GET' && r.query.get('updatedMin') ? { body: { kind: 'tasks#tasks' } } : g.answer(r, c)) })
    g.now = () => new Date(f.clock.now()).toISOString()
    await f.call({ force: true })
    const waiting = f.tables.google_tasks_outbox[0]?.payload.create_sent
    if (waiting) waiting.at = new Date(f.clock.now() - 10_000).toISOString()
    await f.call({ force: true })
    check('not found ten seconds after it was sent: waited for, not sent again', g.posts === 1 && f.tables.google_tasks_outbox.length === 1, g.posts)
    hidden = false
    await f.call({ force: true })
    check('…and found the next time', g.posts === 1 && f.tables.tasks[0].google_task_id === 'g1')
  }
  for (const status of [400, 403, 410]) {
    const g = googleTasks({ lists: { L1: [{ id: 'new', title: 'From the phone', status: 'needsAction', updated: iso(0) }] } })
    const f = start(googleDb({ google_tasks_outbox: [], tasks: [], google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2', title: 'L2' }] }), { ...g, answer: (r, c) => (r.path.endsWith('/users/@me/lists/L2') ? { status, body: { error: { message: 'odd' } } } : g.answer(r, c)) })
    g.now = () => new Date(f.clock.now()).toISOString()
    const r = await f.call({ full: true })
    check(`one deleted list answers ${status} about itself: the other lists' tasks still come in`, f.tables.tasks.some(t => t.title === 'From the phone'), r.json)
  }
  {
    const g = googleTasks()
    const f = start(googleDb({ steal: true }), g)
    await f.call({ force: true })
    check('a row another worker took over meanwhile is left to it: nothing is sent', g.posts === 0 && f.tables.google_tasks_outbox[0]?.claimed_at === 'another worker', { posts: g.posts, row: f.tables.google_tasks_outbox[0] })
  }
}

async function smaller() {
  console.log('\n== Sign-ins, redirects, ids ==')
  for (const s of [
    { name: 'Trakt', fn: 'trakt-api', body: { action: 'playback' }, table: 'trakt_tokens', env: TRAKT_ENV, tables: () => ({ trakt_tokens: traktTokens(60_000) }), renew: r => r.url === 'https://auth.trakt.tv/oauth/token', rest: { body: [] }, ok: r => Array.isArray(r.json?.items), other: { access_token: 'other', refresh_token: 'other', expires_at: iso(48 * HOUR) } },
    { name: 'PlayStation', fn: 'psn-api', body: { action: 'played_games' }, table: 'psn_tokens', packages: PSN_PACKAGE, tables: () => ({ psn_tokens: psnRow(60_000) }), renew: r => r.path.endsWith('/oauth/token'), rest: { body: { titles: [] } }, ok: r => Array.isArray(r.json?.titles), other: { access_token: 'other', refresh_token: 'other', access_token_expires_at: iso(HOUR) } },
  ]) {
    const f = loadFunction(s.fn, { env: s.env, tables: s.tables(), packages: s.packages, answer: r => {
      if (!s.renew(r)) return s.rest
      setTimeout(() => Object.assign(f.tables[s.table][0], s.other), 20_000 / 100) // the other renewal's slow answer, 20 s later
      return { status: 400, body: { error: 'invalid_grant' } }
    } })
    const r = await f.call(s.body)
    check(`${s.name}: refused while another request's slow renewal is still on its way (20 s): that sign-in is used, no notice`, s.ok(r) && notices(f).length === 0, r)
  }
  const redirects = []
  for (const s of READS) { const f = loadFunction(s.fn, { ...s.make(), packages: s.packages, answer: r => s.first?.(r) ?? s.good }); await f.call(s.body ?? {}); redirects.push(...f.calls) }
  for (const [fn, body, make] of [['calendar-oauth', { code: 'c' }, { env: GOOGLE_ENV }], ['trakt-api', { action: 'playback' }, { env: TRAKT_ENV, tables: { trakt_tokens: traktTokens(60_000) } }], ['psn-api', { action: 'played_games' }, { packages: PSN_PACKAGE, tables: { psn_tokens: psnRow(60_000) } }]]) {
    const f = loadFunction(fn, { ...make, answer: r => (/token$/.test(r.path) ? TOKEN_ANSWER : { body: r.url.includes('playstation') ? { titles: [] } : [] }) }); await f.call(body); redirects.push(...f.calls)
  }
  const carrying = redirects.filter(r => /oauth2?\/token$|\/token$/.test(r.path) || r.headers['x-webapi-key'] || r.headers['api-key'])
  check('every sign-in request and every call with a key in its own header refuses a redirect', new Set(carrying.map(r => new URL(r.url).host)).size >= 6 && carrying.every(r => r.redirect === 'error'), carrying.filter(r => r.redirect !== 'error').map(r => r.url))
  for (const [action, payload] of [['update_workout', { id: '../routines/1', title: 'x' }], ['update_routine', { id: 'a?b', title: 'x' }], ['upsert_body_measurement', { date: '2026-12-24/../x', weight_kg: 80 }], ['upsert_body_measurement', { date: '24.12.2026', weight_kg: 80 }]]) {
    const f = loadFunction('hevy-api', { env: { HEVY_API_KEY: 'hevy-key' }, answer: () => ({ body: {} }) })
    const r = await f.call({ action, payload })
    check(`hevy-api ${action} with ${JSON.stringify(payload.id ?? payload.date)}: refused before Hevy is asked`, f.calls.length === 0 && r.status >= 400, { calls: f.calls.map(c => c.url), r: r.json })
  }
  const rates = loadFunction('shop-price', { answer: r => (r.url.includes('norges-bank') ? HALF('{"data":') : { status: 404 }) })
  const rr = await rates.call({ action: 'day_rates', pairs: [{ currency: 'EUR', day: '2026-12-01' }] })
  check('shop-price: Norges Bank stopping halfway through its answer ends inside its 10 s, not at the platform\'s 150', rates.calls.length === 1 && rr.seconds < 20 && rr.json?.error === 'Norges Bank took too long to answer', rr)

  console.log('\n== Hevy: a list that is really empty can be accepted ==')
  const KEY = { HEVY_API_KEY: 'hevy-key' }
  const make = () => ({ hevy_workout_events_cursor: [{ user_id: 'owner', last_events_since: 'before' }], hevy_routines: ['a', 'b', 'c', 'd'].map(id => ({ id, user_id: 'owner' })), hevy_pinned_notes: ['n1', 'n2', 'n3'].map(id => ({ id, user_id: 'owner' })) })
  const answer = r => (r.path.endsWith('/events') ? { body: { page: 1, page_count: 1, events: [] } } : hevyRest(r))
  let f = loadFunction('hevy-incremental-sync', { env: KEY, tables: make(), answer })
  let r = await f.call({})
  check('Sync names what it kept: 4 routines and 3 notes', r.json?.routines_kept?.map(k => k.id).join() === 'a,b,c,d' && r.json?.pinned_notes_kept === 3 && f.tables.hevy_routines.length === 4 && f.tables.hevy_pinned_notes.length === 3, r.json)
  r = await f.call({ accept_no_notes: true })
  check('the owner accepts it for the notes: they go here too, the routines wait for their own answer', f.tables.hevy_pinned_notes.length === 0 && f.tables.hevy_routines.length === 4 && r.json?.pinned_notes_kept === 0, r.json)
  for (const [what, bad] of [['a failed answer', { status: 503 }], ['a list that stops early', { body: { page: 1, page_count: 2, pinned_notes: [] } }]]) {
    f = loadFunction('hevy-incremental-sync', { env: KEY, tables: make(), answer: r2 => (r2.path.endsWith('/pinned_notes') ? bad : answer(r2)) })
    r = await f.call({ accept_no_notes: true })
    check(`…accepting never deletes on ${what}`, f.tables.hevy_pinned_notes.length === 3 && r.json?.pinned_notes === null, r.json)
  }
  f = loadFunction('hevy-initial-sync', { env: KEY, tables: make(), answer })
  r = await f.call({})
  check('Import says it kept the 3 notes, and deletes no routine', r.json?.pinned_notes_kept === 3 && f.tables.hevy_routines.length === 4, r.json)
}

// ─── 5b. The security review's second pass (24.12.2026) ─────────────────────
/** The owner's yes to the question the card shows now, or to `question`. (An older version only knew "force".) */
const say = (f, question = f.tables.trakt_sync_state[0].last_result?.question) => ({ action: 'sync', yes: question, ...(process.env.EDGE_FUNCTIONS ? { full: true, force: true } : {}) })
const waiting = f => f.tables.trakt_sync_state[0].last_result

/** Ids that are none, in the rows the browser can write: a Calendar event, a Drive file. */
const EVENT = '../../../../calendar/v3/calendars/primary/events/e1', FILE = '../../drive/v3/files/f1?x='
const strays = calls => calls.filter(c => !c.url.includes('oauth2') && !/^\/tasks\/v1\/(lists\/[A-Za-z0-9_@=-]+\/tasks(\/[A-Za-z0-9_@=-]+(\/move)?)?|users\/@me\/lists(\/[A-Za-z0-9_@=-]+)?)$/.test(c.path)).map(c => `${c.method} ${c.path}`)
const other = { id: 'o9', user_id: 'owner', task_id: 't9', operation: 'create', payload: {}, attempts: 0 }
const lists = [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', is_default: true }, { id: 'forged', user_id: 'owner', google_id: FILE }]
const op = (operation, payload) => ({ id: 'o1', user_id: 'owner', task_id: 't1', operation, payload, attempts: 0 })
const forged = [
  ['a delete of a forged task id', [], op('delete', { google_task_id: EVENT, google_tasklist_id: 'local-L1' })],
  ['a delete in a forged list', [], op('delete', { google_task_id: 'g5', google_tasklist_id: 'forged' })],
  ['an update of a forged task id', [TASK({ google_task_id: EVENT })], op('update', { prev_google_tasklist_id: null, prev_parent_task_id: null })],
  ['a move to a forged list', [TASK({ google_task_id: 'gx', google_tasklist_id: 'forged' })], op('update', { prev_google_tasklist_id: null, prev_parent_task_id: null })],
  ['a create in a forged list', [TASK({ google_tasklist_id: 'forged' })], op('create', {})],
  ['a create under a forged parent', [TASK({ parent_task_id: 'p' }), TASK({ id: 'p', google_task_id: EVENT })], op('create', {})],
  ['a forged checkpoint', [], op('create', { created_remote_task: { id: EVENT }, created_remote_tasklist: FILE, abandon: true })],
]

const watched = (n, from = 1) => Array.from({ length: Math.max(0, n - from + 1) }, (_, i) => ({ plays: 1, last_watched_at: null, movie: film(i + from) }))
const rated = n => Array.from({ length: n }, (_, i) => ({ rating: 8, movie: film(i + 1) }))
/** `n` films here; Trakt lists films `from`…`to`, minus `lacks`, in a whole answer (or one that says it holds `counts`). */
const films = (n, extra = {}) => {
  const t = { from: 1, to: n, lacks: [], counts: null, all: 0, ratings: n }
  const listed = () => watched(t.to, t.from).filter(w => !t.lacks.includes(w.movie.ids.tmdb))
  const account = traktAccount({ over: r => extra.over?.(r, t) ?? (r.path === '/sync/last_activities' ? { body: { all: `v${t.all}` } } : r.path === '/sync/watched/movies' ? paged(listed(), r, t.counts ? { headers: { 'X-Pagination-Item-Count': String(t.counts) } } : {}) : r.path === '/sync/ratings/movies' ? paged(rated(t.ratings), r) : undefined) })
  const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: { ...library(n), ...extra.tables }, answer: account.answer, speed: extra.speed })
  const left = () => f.tables.user_movie_entries.map(e => Number(e.id.slice(1)))
  return { t, f, left, account }
}
/** 60 films watched three times each, every watch linked; Trakt holds `t.plays(film)` of them. */
const threeEach = () => {
  const plays = Array.from({ length: 60 }, (_, i) => [1, 2, 3].map(k => ({ id: (i + 1) * 10 + k, watched_at: `202${k}-01-01T20:00:00.000Z`, type: 'movie', movie: film(i + 1) })))
  const media_watches = plays.flat().map(p => ({ id: `w${p.id}`, user_id: 'owner', kind: 'movie', movie_entry_id: `e${p.movie.ids.tmdb}`, watched_at: p.watched_at, trakt_history_id: p.id, source: 'trakt' }))
  const s = { keep: () => 3, down: false }
  const theirs = t => plays.flatMap((ps, i) => (i + 1 <= t.to ? ps.slice(3 - s.keep(i + 1)) : []))
  const { t, f, left, account } = films(60, { tables: { media_watches }, over: (r, x) => {
    if (r.path === '/sync/watched/movies') return paged(Array.from({ length: x.to }, (_, i) => ({ plays: s.keep(i + 1), last_watched_at: plays[i][2].watched_at, movie: film(i + 1) })), r)
    if (r.path === '/sync/history/movies') return s.down ? DOWN : paged(theirs(x), r)
    const one = /^\/sync\/history\/movies\/(\d+)$/.exec(r.path)
    return one ? (s.down ? DOWN : paged(theirs(x).filter(p => p.movie.ids.trakt === Number(one[1])), r)) : undefined
  } })
  for (const e of f.tables.user_movie_entries) Object.assign(e, { repeat_count: 2, watched_at: plays[0][2].watched_at })
  return { t, f, left, s, account, watches: () => f.tables.media_watches.length }
}

async function secondPass() {
  const HALF_HOUR = HOUR / 2
  const row = (id, seq, op, tmdb = 1, over = {}) => ({ id, user_id: 'owner', seq, op, item_key: `movie:${tmdb}`, payload: { type: 'movie', tmdb, ...over }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR) })
  const AT = '2026-12-20T20:15:00.000Z'

  console.log('\n== Trakt: a change it refuses for good ==')
  for (const status of [420, 422]) {
    const account = traktAccount({ over: r => (r.path === '/sync/watchlist' && r.method === 'POST' ? { status, body: {} } : r.path === '/sync/watched/movies' ? { body: account.plays.length ? [{ plays: 1, last_watched_at: AT, movie: film(1) }] : [] } : undefined) })
    const tables = library(1, { trakt_outbox: [row('x1', 1, 'watchlist_add')] })
    Object.assign(tables.user_movie_entries[0], { status: 'wishlist', rating: null })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    await f.call({ action: 'sync' }); f.clock.skip(HALF_HOUR)
    const card = await f.call({ action: 'status' })
    check(`HTTP ${status}: the card names the change that waits and why`, /^Film 1 \(watchlist\) — /.test(card.json?.stuck ?? '') && (status === 420 ? /account limit/ : /HTTP 422/).test(card.json.stuck), card.json?.stuck)
    // The owner watches the film: as the database queues it.
    Object.assign(f.tables.user_movie_entries[0], { status: 'completed', watched_at: AT })
    f.tables.media_watches.push({ id: 'w1', user_id: 'owner', kind: 'movie', movie_entry_id: 'e1', watched_at: AT, trakt_history_id: null, source: 'app' })
    f.tables.trakt_outbox.push(row('x2', 2, 'watchlist_remove'), row('x3', 3, 'history_add', 1, { watch_id: 'w1', watched_at: AT }))
    let runs = 0
    while (runs < 12 && !account.adds) { runs++; await f.call({ action: 'sync' }); f.clock.skip(HALF_HOUR) }
    check(`…then the film is watched here: the watch reaches Trakt with the next sync, and nothing is left waiting`, runs === 1 && account.adds === 1 && f.tables.trakt_outbox.length === 0 && f.tables.media_watches.length === 1, { runs, adds: account.adds, left: f.tables.trakt_outbox.map(o => o.op) })
  }
  {
    const took = []
    const account = traktAccount({ over: r => {
      if (r.path !== '/sync/ratings' && r.path !== '/sync/watchlist') return undefined
      const ids = JSON.parse(r.body).movies.map(m => m.ids.tmdb)
      if (r.path === '/sync/watchlist') return { status: 420, body: {} }
      if (ids.includes(3)) return { status: 422, body: {} }
      took.push(...ids)
      return { status: 201, body: { added: { movies: ids.length }, not_found: {} } }
    } })
    const tables = library(9, { trakt_outbox: [row('l', 1, 'watchlist_add', 9), ...[1, 2, 3, 4, 5].map(n => row(`r${n}`, n + 1, 'rating_add', n, { rating: 9 })), row('w', 7, 'history_add', 7, { watch_id: 'w7', watched_at: AT })] })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    await f.call({ action: 'sync' })
    check('one refused change stops nobody else in the same run: the other ratings and the watch arrive', took.sort().join() === '1,2,4,5' && account.adds === 1 && f.tables.trakt_outbox.map(o => o.id).sort().join() === 'l,r3', { took, adds: account.adds, left: f.tables.trakt_outbox.map(o => [o.id, o.last_error]) })
  }
  {
    // Two watches of one film: Trakt won't take the first (a date it refuses). The second is its own play.
    const account = traktAccount({ over: r => (r.path === '/sync/history' && r.method === 'POST' && r.body.includes('1890') ? { status: 422, body: {} } : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(1, { trakt_outbox: [row('a', 1, 'history_add', 1, { watch_id: 'w1', watched_at: '1890-01-01T00:00:00.000Z' })] }), answer: account.answer })
    await f.call({ action: 'sync' }); f.clock.skip(60_000)
    f.tables.trakt_outbox.push(row('b', 2, 'history_add', 1, { watch_id: 'w2', watched_at: AT }))
    await f.call({ action: 'sync' })
    check('a watch Trakt refuses does not hold back another watch of the same film', account.adds === 1 && f.tables.trakt_outbox.map(o => o.id).join() === 'a', { adds: account.adds, left: f.tables.trakt_outbox.map(o => o.id) })
  }
  {
    // The first film's add got no answer, and its history comes cut every time: it can't be told. The second film's is new.
    const account = traktAccount({ over: r => (/^\/sync\/history\/movies\/101$/.test(r.path) ? { headers: { 'X-Pagination-Item-Count': '9' }, body: [] } : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(2, { trakt_outbox: [{ ...row('a', 1, 'history_add', 1, { watch_id: 'w1', watched_at: AT }), attempts: 1, last_error: 'Trakt took too long to answer' }, row('b', 2, 'history_add', 2, { watch_id: 'w2', watched_at: AT })] }), answer: account.answer })
    await f.call({ action: 'sync' })
    const card = await f.call({ action: 'status' })
    check('an add that can\'t be told from a cut history waits alone: it is not sent again, the other film\'s watch arrives, the card names the one', account.adds === 1 && f.tables.trakt_outbox.map(o => o.id).join() === 'a' && /^Film 1 \(watched\) — /.test(card.json?.stuck ?? ''), { adds: account.adds, left: f.tables.trakt_outbox.map(o => [o.id, o.attempts, o.last_error]), stuck: card.json?.stuck })
  }
  {
    const theirs = new Set([1])
    let down = true
    const account = traktAccount({ over: r => {
      if (!/^\/sync\/ratings(\/remove)?$/.test(r.path)) return undefined
      if (down) return DOWN
      if (r.path.endsWith('remove')) theirs.delete(1); else theirs.add(1)
      return { status: 201, body: { not_found: {} } }
    } })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: library(1, { trakt_outbox: [row('r1', 1, 'rating_add', 1, { rating: 9 })] }), answer: account.answer })
    await f.call({ action: 'sync' }); f.clock.skip(60_000)
    down = false
    f.tables.trakt_outbox.push(row('r2', 2, 'rating_remove'))
    for (let i = 0; i < 3; i++) { await f.call({ action: 'sync' }); f.clock.skip(HOUR) }
    check('a rating taken away while its rating still waits: none on Trakt in the end, nothing left', theirs.size === 0 && f.tables.trakt_outbox.length === 0, { theirs: [...theirs], left: f.tables.trakt_outbox.map(o => o.op) })
  }

  console.log('\n== Trakt: a yes covers exactly what was asked ==')
  {
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    const old = waiting(f)?.question
    t.to = 20
    await f.call({ action: 'sync', full: true })
    const r = await f.call(say(f, old))
    check('the card said 12, and 40 wait by the time the owner says yes: none goes, and the 40 are asked about', left().length === 60 && r.json?.heldBack === 40, { left: left().length, held: r.json?.heldBack })
    await f.call(say(f))
    check('…the yes to those 40 does them', left().length === 20 && waiting(f).heldBack === 0, left().length)
  }
  {
    const { t, f, left } = films(40)
    t.to = 28
    await f.call({ action: 'sync', full: true })
    Object.assign(t, { from: 13, to: 40, counts: 40 })
    const r = await f.call(say(f))
    check('asked about films 29–40; in the yes-run Trakt\'s list is cut and lacks 1–12 instead: nothing goes', left().length === 40 && r.json?.heldBack === 12, { left: left().length, held: r.json?.held })
  }
  {
    const { t, f, left } = films(40)
    t.to = 28
    await f.call({ action: 'sync', full: true })
    t.from = 13
    const r = await f.call(say(f))
    check('…and lacking 1–12 in a whole list: only the 12 asked about go, the other 12 are a new question', left().join() === Array.from({ length: 28 }, (_, i) => i + 1).join() && r.json?.heldBack === 12, { left: left(), held: r.json?.held })
  }
  {
    const { t, f, left } = films(40)
    t.to = 28
    await f.call({ action: 'sync', full: true })
    t.to = 34
    await f.call(say(f))
    check('six of the twelve are back on Trakt when the owner says yes: only the other six go', left().length === 34 && waiting(f).heldBack === 0, left().length)
  }
  {
    const { t, f, s, watches } = threeEach()
    t.to = 48
    await f.call({ action: 'sync', full: true })
    const asked = waiting(f).held?.map(h => h.what).join()
    s.keep = n => (n <= 40 ? 1 : 3); s.down = true; t.all++
    await f.call(say(f))
    s.down = false
    const before = watches()
    await f.call({ action: 'sync' })
    check('asked about films only, and Trakt\'s history fails in the yes-run: the next sync takes no watch unasked, it asks about the 80', asked === 'films' && watches() === before && waiting(f).held.some(h => h.what === 'watches' && h.count === 80), { asked, before, after: watches(), held: waiting(f).held?.map(h => [h.what, h.why, h.count]) })
    await f.call(say(f))
    check('…and the yes to those 80 takes exactly them', before - watches() === 80 && waiting(f).heldBack === 0, { gone: before - watches(), held: waiting(f).held?.map(h => [h.what, h.count]) })
  }
  {
    const { f, s, watches } = threeEach()
    s.keep = n => (n <= 40 ? 1 : 3)
    await f.call({ action: 'sync', full: true })
    s.keep = () => 1
    await f.call(say(f))
    check('asked about 80 watches, 40 more are gone at the yes: the 80 go, the 40 are asked about', watches() === 100 && waiting(f).heldBack === 40, { left: watches(), held: waiting(f).heldBack })
  }
  {
    const { t, f, s, watches } = threeEach()
    await f.call({ action: 'sync', full: true })
    s.keep = n => (n <= 24 ? 2 : 3); t.all++
    await f.call({ action: 'sync' })
    check('24 films lost one watch each, read ten films at a time: ten go by themselves, not ten each time', watches() === 170 && waiting(f).heldBack === 14, { left: watches(), held: waiting(f).heldBack })
  }
  for (const stopped of [false, true]) {
    // 30 shows, 6 episodes each, every episode watched twice here and once on Trakt: a whole read too long for one run.
    // `stopped`: the first run is ended before it stores its result.
    let lose = stopped ? 1 : 0
    const show = n => ({ title: `Show ${n}`, year: 2020, ids: { trakt: 500 + n, tmdb: n } })
    const each = [1, 2, 3, 4, 5, 6], shows = Array.from({ length: 30 }, (_, i) => i + 1)
    const at = k => `202${k}-02-01T20:00:00.000Z`
    const play = (n, e, k) => ({ id: n * 1000 + e * 10 + k, watched_at: at(k), type: 'episode', show: show(n), episode: { season: 1, number: e } })
    const summary = shows.map(n => ({ plays: 6, last_watched_at: at(2), show: show(n), seasons: [{ number: 1, episodes: each.map(e => ({ number: e, plays: 1, last_watched_at: at(2) })) }] }))
    const account = traktAccount({ over: r => {
      if (r.path === '/sync/last_activities') return { body: { all: 'same' } }
      if (r.path === '/sync/watched/shows') return paged(summary, r)
      const one = /^\/sync\/history\/shows\/(\d+)$/.exec(r.path)
      if (!one) return undefined
      f.clock.skip(8_000)
      return paged(each.map(e => play(Number(one[1]) - 500, e, 2)), r)
    } })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, answer: account.answer, fail: q => (q.table === 'trakt_sync_state' && q.rows?.[0]?.last_result && lose-- > 0 ? { code: 'x', message: 'stopped' } : null), tables: { ...library(0),
      tv_series: shows.map(n => ({ id: `s${n}`, tmdb_id: n, title: `Show ${n}`, trakt_id: 500 + n })),
      user_tv_entries: shows.map(n => ({ id: `t${n}`, user_id: 'owner', tv_series_id: `s${n}`, status: 'watching', rating: null, watchlist_rank: null, personal_note: null, rewatch_round: null, is_favorite: false })),
      user_tv_episodes: shows.flatMap(n => each.map(e => ({ id: `ep${n}-${e}`, user_id: 'owner', tv_entry_id: `t${n}`, tv_series_id: `s${n}`, season_number: 1, episode_number: e, watched_at: at(2), repeat_count: 1 }))),
      media_watches: shows.flatMap(n => each.flatMap(e => [1, 2].map(k => ({ id: `w${n}-${e}-${k}`, user_id: 'owner', kind: 'episode', tv_series_id: `s${n}`, season_number: 1, episode_number: e, watched_at: at(k), trakt_history_id: n * 1000 + e * 10 + k, source: 'trakt' })))),
    } })
    const state = () => f.tables.trakt_sync_state[0], count = () => f.tables.media_watches.length
    // The database keeps an episode's own count at what its watches say, whatever the sync writes there (149).
    const cached = () => { for (const e of f.tables.user_tv_episodes) e.repeat_count = f.tables.media_watches.filter(w => w.id.startsWith(`w${e.id.slice(2)}-`)).length - 1 }
    await f.call({ action: 'sync', full: true }); cached()
    const first = waiting(f)?.heldBack ?? 0
    let runs = 1
    while ((state().history_cursor != null || waiting(f).readAgain) && runs < 20) { runs++; await f.call({ action: 'sync' }); cached() }
    check(`a whole read over several runs${stopped ? ', the first ended before it stored what it held back' : ''}: the question gathers what each of them held back, nothing goes meanwhile`, runs > 1 && first < 180 && waiting(f).heldBack === 180 && count() === 360, { runs, first, all: waiting(f).heldBack, left: count() })
    for (let i = 0; i < 6 && waiting(f).question; i++) { await f.call(say(f)); cached() }
    check('…and the yes takes exactly those, as many titles at a time as a run has room for', count() === 180 && f.tables.media_watches.every(w => w.id.endsWith('-2')) && waiting(f).heldBack === 0, { left: count(), held: waiting(f).heldBack })
  }
  {
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    const r = await f.call({ action: 'status' })
    check('the ids stay on the server; the card gets the numbers and the question\'s own mark', waiting(f).held?.[0]?.ids?.length === 12 && r.json?.lastResult?.question && !JSON.stringify(r.json).includes('"ids"'), r.json?.lastResult)
    const stale = await f.call({ action: 'held_keep', question: 'another question' })
    check('…and Keep on a question that is not the one there answers nothing', stale.json?.kept === false && waiting(f).heldBack === 12, stale.json)
    const k = await keepIt(f)
    await f.call({ action: 'sync', full: true }); await f.call({ action: 'sync' })
    check('Keep: the films stay, and nothing is asked about them through every later sync', left().length === 60 && waiting(f).heldBack === 0 && !waiting(f).question && keptHere(f) === 12 && k.json?.kept === true, { waits: waiting(f).heldBack, k: k.json })
  }

  console.log('\n== Trakt: does its row count mean what we take it to mean ==')
  {
    const { t, f, left } = films(300, { over: (r, x) => (r.path === '/sync/watched/movies' ? { headers: { 'X-Pagination-Page-Count': '2' }, body: watched(x.to).slice(...(r.query.get('page') === '1' ? [0, 250] : [250, 300])) } : undefined) })
    t.to = 295
    await f.call({ action: 'sync', full: true })
    check('two pages and no row count: it may not be all, so the 5 films it lacks wait', left().length === 300 && waiting(f).heldBack === 5, { left: left().length, held: waiting(f).heldBack })
    check('…and the result says which lists were not taken as whole', waiting(f).short?.join() === 'films', waiting(f).short)
  }
  {
    // A first import: 6 films watched here. Trakt's list says 9 and brings 2 of the 4 it has.
    const plays = [1, 2, 3, 4].map(n => ({ id: n, watched_at: AT, type: 'movie', movie: film(n) }))
    const account = traktAccount({ over: r => (r.path === '/sync/watched/movies' ? { headers: { 'X-Pagination-Item-Count': '9' }, body: watched(2) } : r.path === '/sync/history/movies' ? paged(plays, r) : /^\/sync\/history\/movies\/\d+$/.test(r.path) ? paged(plays.filter(p => p.movie.ids.trakt === Number(r.path.split('/').pop())), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: { ...library(6), trakt_sync_state: [{ user_id: 'owner' }] }, answer: account.answer })
    const r = await f.call({ action: 'import' })
    const sent = f.calls.filter(c => c.path === '/sync/history' && c.method === 'POST').flatMap(c => JSON.parse(c.body).movies.map(m => m.ids.tmdb)).sort()
    check('a first import with a watched list that may not be whole goes on: films 3 and 4 are found on Trakt and not sent twice, 5 and 6 are sent', r.json?.kind === 'import' && sent.join() === '5,6' && f.tables.user_movie_entries.length === 6 && !!f.tables.trakt_sync_state[0].imported_at, { sent, r: r.json ?? r.text })
    check('…and says that it looked', waiting(f)?.lookedUp === 4 && waiting(f)?.short?.join() === 'films', waiting(f))
  }
  {
    const tables = library(2)
    Object.assign(tables.user_movie_entries[0], { personal_note: 'A', trakt_note_id: null, trakt_note_text: 'A' })
    Object.assign(tables.user_movie_entries[1], { personal_note: 'B', trakt_note_id: 5, trakt_note_text: 'B' })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: traktAccount().answer })
    await f.call({ action: 'disconnect' })
    check('Disconnect forgets a note that was sent and never answered, too', f.tables.user_movie_entries.every(e => e.trakt_note_id === null && e.trakt_note_text === null && e.personal_note), f.tables.user_movie_entries.map(e => [e.trakt_note_id, e.trakt_note_text]))
  }

  console.log('\n== Google Tasks: whose task is it ==')
  const google = (tables, g, extra = {}) => {
    const f = loadFunction('google-tasks-sync', { env: GOOGLE_ENV, tables, rpc: googleRpc, answer: g.answer, ...extra })
    g.now = () => new Date(f.clock.now()).toISOString()
    return f
  }
  {
    const g = googleTasks()
    let refuse = 1
    const f = google(googleDb(), g, { answer: (r, c) => (r.method === 'POST' && r.path.endsWith('/tasks') && refuse-- > 0 ? DOWN : g.answer(r, c)) })
    await f.call({ force: true })
    f.clock.skip(10 * 60_000)
    g.lists.L1.push({ id: 'typed', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', status: 'needsAction', updated: g.now() })
    f.tables.tasks = []
    await f.call({ force: true })
    await f.call({ force: true, full: true })
    check('the create never arrived; the owner types the same words in Google Tasks and deletes the one here: Google\'s stays, and comes in', g.lists.L1.map(t => t.id).join() === 'typed' && f.tables.tasks.map(t => t.google_task_id).join() === 'typed' && f.tables.google_tasks_outbox.length === 0, { google: g.lists.L1.map(t => t.id), here: f.tables.tasks.map(t => t.google_task_id), left: f.tables.google_tasks_outbox.length })
  }
  {
    const g = googleTasks()
    const f = google(googleDb(), g, { answer: (r, c) => (r.method === 'POST' && r.path.endsWith('/tasks') ? { status: 400, body: { error: { code: 400, message: 'Invalid title' } } } : g.answer(r, c)) })
    await f.call({ force: true })
    await f.call({ force: true })
    const left = f.tables.google_tasks_outbox[0]
    check('Google refuses the create: nothing is remembered as sent, and the retry a moment later says Google\'s reason', !left?.payload.create_sent && /Invalid title/.test(left?.last_error ?? ''), left)
  }
  {
    const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'Buy milk', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] } })
    const f = google(googleDb({ google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', is_default: true }], tasks: [TASK({ google_task_id: 'gx', google_tasklist_id: 'local-L1' })],
      google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'update', attempts: 0, payload: { prev_google_tasklist_id: null, prev_parent_task_id: null } }] }), g)
    await f.call({ force: true })
    check('from "no list" to the default list by its own id: the same list, no move', g.moves === 0 && f.tables.google_tasks_outbox.length === 0 && g.lists.L1.length === 1, { moves: g.moves, left: f.tables.google_tasks_outbox })
  }

  console.log('\n== Google Tasks: an id that is not one ==')
  for (const [what, tasks, bad] of forged) {
    const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'x', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] } })
    const f = google(googleDb({ google_task_lists: structuredClone(lists), tasks: [...structuredClone(tasks), TASK({ id: 't9', title: 'Other' })], google_tasks_outbox: structuredClone([bad, other]) }), g)
    const r = await f.call({ force: true })
    const kept = f.tables.google_tasks_outbox.find(o => o.id === 'o1')
    check(`${what}: no call leaves Google Tasks, that row says why, the next row still goes`, strays(f.calls).length === 0 && /not an id Google/.test(kept?.last_error ?? '') && f.tables.tasks.find(t => t.id === 't9').google_task_id && r.status === 200, { strays: strays(f.calls), row: kept, r: r.json })
  }
}

// ─── 5c. The security review's third pass (24.12.2026): what waits, and what was kept, is not forgotten ─
const keepIt = f => f.call({ action: 'held_keep', question: waiting(f).question })
const keptHere = f => (waiting(f)?.keptHere ?? []).reduce((n, k) => n + k.ids.length, 0)

async function thirdPass() {
  console.log('\n== Trakt: what waits, or was kept, is not forgotten ==')
  /** 8 ratings, or 8 wishes, here; Trakt lists `t.n` of them. */
  const eight = (what) => {
    const t = { n: 0, all: 0 }
    const tables = library(8)
    if (what === 'watchlist') for (const e of tables.user_movie_entries) Object.assign(e, { status: 'wishlist', rating: null })
    const account = traktAccount({ over: r => (r.path === '/sync/last_activities' ? { body: { all: `v${t.all}` } } : r.path === '/sync/watched/movies' ? paged(what === 'ratings' ? watched(8) : [], r)
      : r.path === '/sync/ratings/movies' ? paged(what === 'ratings' ? rated(t.n) : [], r) : r.path === '/sync/watchlist/movies/rank/asc' ? paged(what === 'watchlist' ? rated(t.n).map((x, i) => ({ rank: i + 1, listed_at: null, type: 'movie', movie: x.movie })) : [], r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    return { t, f, here: () => f.tables.user_movie_entries.filter(e => (what === 'ratings' ? e.rating === 8 : e.status === 'wishlist')).length }
  }
  for (const what of ['ratings', 'watchlist']) for (const kept of [true, false]) {
    const { t, f, here } = eight(what)
    await f.call({ action: 'sync', full: true })
    if (kept) await keepIt(f)
    t.n = 1; t.all++
    await f.call({ action: 'sync' }); await f.call({ action: 'sync', full: true })
    check(`${what}: Trakt listed none of 8, ${kept ? 'the owner pressed Keep' : 'the question is still open'}, then one is on its list again: the 7 others ${kept ? 'stay without a word' : 'still wait'}`, here() === 8 && waiting(f).heldBack === (kept ? 0 : 7) && (!kept || keptHere(f) === 7), { here: here(), held: waiting(f).heldBack, kept: keptHere(f) })
  }
  {
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    await keepIt(f)
    check('twelve films kept: nothing is asked any more, the card counts them', waiting(f).heldBack === 0 && !waiting(f).question && keptHere(f) === 12 && (await f.call({ action: 'status' })).json?.lastResult?.keptHere === 12, waiting(f))
    t.to = 47; t.all++
    await f.call({ action: 'sync' })
    check('…one more taken off Trakt goes here as on any day; the twelve stay', left().length === 59 && !left().includes(48) && left().includes(60) && waiting(f).heldBack === 0 && keptHere(f) === 12, { left: left().length, held: waiting(f).heldBack, kept: keptHere(f) })
    f.tables.user_movie_entries = f.tables.user_movie_entries.filter(e => e.id !== 'e60')
    await f.call({ action: 'sync', full: true })
    check('…one of the twelve taken off here by the owner: eleven are kept', left().length === 58 && keptHere(f) === 11 && waiting(f).heldBack === 0, { left: left().length, kept: keptHere(f) })
    t.to = 30; t.all++
    await f.call({ action: 'sync' })
    check('…seventeen more gone on Trakt: a new question, about those only', waiting(f).heldBack === 17 && left().length === 58 && keptHere(f) === 11, { held: waiting(f).heldBack, kept: keptHere(f) })
    await f.call(say(f))
    check('…and its yes takes those only', left().length === 41 && left().filter(n => n > 47).length === 11 && waiting(f).heldBack === 0 && keptHere(f) === 11, { left: left(), kept: keptHere(f) })
  }
  {
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    await keepIt(f)
    t.to = 60; t.lacks = [59, 60]; t.all++
    await f.call({ action: 'sync' })
    const after = keptHere(f)
    t.lacks = [50, 59, 60]; t.all++
    await f.call({ action: 'sync' })
    check('a kept film Trakt lists again is an ordinary film again: really removed there later, it goes here', after === 2 && left().length === 59 && !left().includes(50) && keptHere(f) === 2, { after, left: left().length, kept: keptHere(f) })
  }
  for (const kept of [true, false]) {
    // A change of the owner's own is on its way for film 60: the mirror leaves the title alone for that run.
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    if (kept) await keepIt(f)
    t.to = 59; t.all++
    f.tables.trakt_outbox.push({ id: 'n', user_id: 'owner', seq: 1, op: 'rating_add', item_key: 'movie:60', payload: { type: 'movie', tmdb: 60, rating: 8 }, attempts: 1, last_error: 'Trakt took too long to answer', created_at: iso(0), next_retry_at: new Date(f.clock.now() + HOUR).toISOString() })
    await f.call({ action: 'sync' })
    f.tables.trakt_outbox = []
    await f.call({ action: 'sync', full: true })
    check(`a film ${kept ? 'kept' : 'asked about'}, with a change of its own waiting to be sent meanwhile: still ${kept ? 'kept' : 'asked about'}, never taken by itself`, left().length === 60 && (kept ? keptHere(f) === 1 : waiting(f).heldBack === 1), { left: left().length, held: waiting(f).heldBack, kept: keptHere(f) })
  }
  {
    const { t, f, left } = films(60)
    t.to = 48
    await f.call({ action: 'sync', full: true })
    t.counts = 60; t.to = 50; t.all++
    await f.call({ action: 'sync' })
    const cut = waiting(f).heldBack
    t.counts = null
    await f.call({ action: 'sync', full: true })
    check('an open question about 12, two back on a list that is cut, then a whole one: the ten others still wait', cut === 10 && waiting(f).heldBack === 10 && left().length === 60, { cut, held: waiting(f).held?.map(h => [h.what, h.why, h.count]), left: left().length })
  }
  {
    // More than one question can name (2,000 of a list). The stand-in database is slow with so many rows, so a slower clock.
    const { t, f, left } = films(2500, { speed: 5 })
    t.to = 1
    await f.call({ action: 'sync', full: true })
    const named = waiting(f).heldBack
    t.to = 2494; t.all++
    await f.call({ action: 'sync' })
    check('2,499 films missing, 2,000 named; then all but six are back: the six, never named, wait too', named === 2000 && left().length === 2500 && waiting(f).heldBack === 6, { named, left: left().length, held: waiting(f).heldBack })
  }
  {
    const { t, f, left } = films(2500, { speed: 5 })
    t.to = 1
    await f.call({ action: 'sync', full: true })
    await keepIt(f)
    t.to = 200; t.all++
    await f.call({ action: 'sync' })
    const next = waiting(f).heldBack
    t.to = 2490; t.all++
    await f.call({ action: 'sync' })
    check('Keep on a question that could not name them all: the others are asked about, and none goes when most are back', next > 0 && left().length === 2500 && keptHere(f) + waiting(f).heldBack === 10, { next, left: left().length, kept: keptHere(f), held: waiting(f).heldBack })
  }
  {
    // A show: 14 episodes here, Trakt holds the last ones.
    const show = { title: 'Show', year: 2020, ids: { trakt: 501, tmdb: 1 } }, at = '2026-02-01T20:00:00.000Z'
    const t = { from: 13, all: 0 }
    const list = () => Array.from({ length: 14 }, (_, i) => i + 1).filter(e => e >= t.from)
    const account = traktAccount({ over: r => (r.path === '/sync/last_activities' ? { body: { all: `v${t.all}` } } : r.path === '/sync/watched/shows' ? paged([{ plays: list().length, last_watched_at: at, show, seasons: [{ number: 1, episodes: list().map(e => ({ number: e, plays: 1, last_watched_at: at })) }] }], r)
      : r.path === '/sync/history/shows/501' ? paged(list().map(e => ({ id: e, watched_at: at, type: 'episode', show, episode: { season: 1, number: e } })), r) : undefined) })
    const f = loadFunction('trakt-api', { env: TRAKT_ONLY, answer: account.answer, tables: { ...library(0), tv_series: [{ id: 's1', tmdb_id: 1, title: 'Show', trakt_id: 501 }],
      user_tv_entries: [{ id: 't1', user_id: 'owner', tv_series_id: 's1', status: 'watching', rating: null, watchlist_rank: null, personal_note: null, rewatch_round: null, is_favorite: false }],
      user_tv_episodes: Array.from({ length: 14 }, (_, i) => ({ id: `ep${i + 1}`, user_id: 'owner', tv_entry_id: 't1', tv_series_id: 's1', season_number: 1, episode_number: i + 1, watched_at: at, repeat_count: 0 })) } })
    const here = () => f.tables.user_tv_episodes.map(e => e.episode_number).sort((a, b) => a - b)
    await f.call({ action: 'sync', full: true })
    await keepIt(f)
    t.from = 14; t.all++
    await f.call({ action: 'sync' })
    check('twelve episodes of a show kept, a thirteenth taken off Trakt: that one goes, the twelve stay', here().join() === '1,2,3,4,5,6,7,8,9,10,11,12,14' && waiting(f).heldBack === 0 && keptHere(f) === 12, { here: here(), held: waiting(f).heldBack, kept: keptHere(f) })
  }
  for (const kept of [true, false]) {
    const { t, f, s, watches } = threeEach()
    await f.call({ action: 'sync', full: true })
    s.keep = n => (n <= 24 ? 2 : 3); t.all++
    await f.call({ action: 'sync', full: true })
    if (kept) await keepIt(f)
    s.keep = n => (n <= 23 ? 2 : 3); t.all++
    await f.call({ action: 'sync' }); await f.call({ action: 'sync', full: true })
    check(`twenty-four single watches ${kept ? 'kept' : 'asked about'}, one back on Trakt: the 23 others ${kept ? 'stay' : 'still wait'}`, watches() === 180 && (kept ? keptHere(f) === 23 && waiting(f).heldBack === 0 : waiting(f).heldBack === 23), { left: watches(), held: waiting(f).heldBack, kept: keptHere(f) })
    if (!kept) continue
    const reads = () => f.calls.filter(c => c.path.startsWith('/sync/history/')).length, before = reads()
    t.all++
    await f.call({ action: 'sync' })
    check('…and their films are not read again for it at every sync', reads() === before && keptHere(f) === 23, reads() - before)
    s.keep = n => (n <= 23 || n === 40 ? 2 : 3); t.all++
    await f.call({ action: 'sync' })
    check('…one more watch taken off Trakt goes as on any day', watches() === 179 && !f.tables.media_watches.some(w => w.id === 'w401') && keptHere(f) === 23, { left: watches(), kept: keptHere(f) })
    f.tables.media_watches = f.tables.media_watches.filter(w => w.id !== 'w11')
    await f.call({ action: 'sync', full: true })
    check('…one of the 23 taken off here by the owner: 22 are kept', watches() === 178 && keptHere(f) === 22 && waiting(f).heldBack === 0, { left: watches(), kept: keptHere(f) })
  }

  console.log('\n== Trakt: the first import, title by title ==')
  const plays = n => ({ id: n, watched_at: '2026-12-20T20:15:00.000Z', type: 'movie', movie: film(n) })
  const imported = (n, over) => loadFunction('trakt-api', { env: TRAKT_ONLY, tables: { ...library(n), trakt_sync_state: [{ user_id: 'owner' }] }, answer: traktAccount({ over }).answer, speed: n > 500 ? 20 : undefined })
  const sent = f => f.calls.filter(c => c.path === '/sync/history' && c.method === 'POST').flatMap(c => JSON.parse(c.body).movies.map(m => m.ids.tmdb)).sort((a, b) => a - b)
  {
    let done = false
    const f = imported(6, r => (r.path === '/sync/last_activities' ? { body: { all: String(done) } } : r.path === '/sync/watched/movies' ? { headers: { 'X-Pagination-Item-Count': done ? '5' : '9' }, body: watched(done ? 5 : 2) } : r.path === '/sync/ratings/movies' ? paged(rated(6), r)
      : r.path === '/sync/history/movies' ? paged([], r) : r.path === '/sync/history/movies/106' ? { headers: { 'X-Pagination-Item-Count': '3' }, body: [] } : /^\/sync\/history\/movies\//.test(r.path) ? paged([], r) : undefined))
    const r = await f.call({ action: 'import' })
    check('a film whose own history comes cut: its plays are not sent (a second copy would stay there), and it is named', r.json?.kind === 'import' && sent(f).join() === '3,4,5' && /Film 6/.test(f.tables.trakt_sync_state[0].last_error ?? ''), { sent: sent(f), said: f.tables.trakt_sync_state[0].last_error, r: r.json ?? r.text })
    done = true
    await f.call({ action: 'sync', full: true })
    check('…and the next sync, with a whole list that lacks it, does not take it away here', f.tables.user_movie_entries.length === 6 && keptHere(f) === 1, { left: f.tables.user_movie_entries.length, kept: keptHere(f) })
  }
  for (const [what, n, stop] of [['more films than one run may look up', 700, () => false], ['Trakt says "too many requests" halfway', 60, k => k > 40]]) {
    let looked = 0, more = true
    const theirs = new Set()
    const f = imported(n, r => {
      if (r.path === '/sync/watched/movies') return { headers: { 'X-Pagination-Item-Count': '9999' }, body: Array.from(theirs, m => ({ plays: 1, last_watched_at: null, movie: film(m) })) }
      if (r.path === '/sync/ratings/movies') return paged(rated(n), r)
      if (r.path === '/sync/history' && r.method === 'POST') { for (const m of JSON.parse(r.body).movies) theirs.add(m.ids.tmdb); return { status: 201, body: { added: {}, not_found: {} } } }
      if (r.path === '/sync/history/movies') return paged([], r)
      const one = /^\/sync\/history\/movies\/(\d+)$/.exec(r.path)
      if (!one) return undefined
      looked++
      return more && stop(looked) ? { status: 429, headers: { 'retry-after': '200' } } : paged(theirs.has(Number(one[1]) - 100) ? [plays(Number(one[1]) - 100)] : [], r)
    })
    const r = await f.call({ action: 'import' })
    const first = sent(f).length, reads = looked
    check(`${what}: the import ends well, sends the ones it looked up, keeps the others and says so`, r.json?.kind === 'import' && !!f.tables.trakt_sync_state[0].imported_at && first > 0 && first < n && reads <= 400 && keptHere(f) === n - first && /again/.test(f.tables.trakt_sync_state[0].last_error ?? ''), { first, reads, kept: keptHere(f), said: f.tables.trakt_sync_state[0].last_error, r: r.json?.error ?? r.text.slice(0, 200) })
    more = false
    let runs = 1
    while (theirs.size < n && runs < 6) { runs++; f.clock.skip(10 * 60_000); await f.call({ action: 'import' }) }
    const all = sent(f)
    check('…and importing again goes on with those: every film sent, none twice', theirs.size === n && all.length === new Set(all).size && runs <= 4, { runs, there: theirs.size, sent: all.length })
  }

  console.log('\n== Google Tasks: one list Google is unclear about ==')
  for (const status of [400, 403, 410, 500]) {
    const g = googleTasks({ lists: { L1: [] } })
    const f = loadFunction('google-tasks-sync', { env: GOOGLE_ENV, rpc: googleRpc, tables: googleDb({ google_tasks_outbox: [], tasks: [], google_task_lists: [{ id: 'local-L1', user_id: 'owner', google_id: 'L1', title: 'L1' }, { id: 'local-L2', user_id: 'owner', google_id: 'L2', title: 'L2' }] }),
      answer: (r, c) => (r.path.endsWith('/users/@me/lists/L2') ? { status, body: { error: { message: 'odd' } } } : g.answer(r, c)) })
    g.now = () => new Date(f.clock.now()).toISOString()
    await f.call({ full: true })
    const st = f.tables.google_tasks_sync_state?.[0]
    check(`a list left out, and HTTP ${status} about itself: the run still counts as a good one, the list stays, and it is reported`, !!st?.last_success_at && !!st.last_full_sync_at && f.tables.google_task_lists.length === 2 && /did not say whether it is gone/.test(st.last_error ?? ''), st)
  }
}

// ─── 6. The cleanup of 25.12.2026 ───────────────────────────────────────────
async function traktBroken() {
  console.log('\n== Trakt: a change it fails on every time ==')
  const row = (id, seq, op, tmdb, over = {}) => ({ id, user_id: 'owner', seq, op, item_key: `movie:${tmdb}`, payload: { type: 'movie', tmdb, ...over }, attempts: 0, last_error: null, created_at: iso(-HOUR), next_retry_at: iso(-HOUR) })
  const ratings = n => Array.from({ length: n }, (_, i) => row(`r${i + 1}`, i + 1, 'rating_add', i + 1, { rating: 9 }))
  /** Trakt answers 500 to every bundle with one of `bad` in it, or to all of them (`down`). */
  const start = (tables, { bad = [], partly = false } = {}) => {
    const took = [], writes = [], world = { down: false }
    const account = traktAccount({ over: r => {
      if (r.method !== 'POST' || !/^\/sync\/(ratings|watchlist|history)$/.test(r.path)) return undefined
      writes.push(world.f.clock.now())
      const films = JSON.parse(r.body).movies.map(m => m.ids.tmdb)
      if (!world.down && !films.some(n => bad.includes(n))) { took.push(...films); return r.path === '/sync/history' ? undefined : { status: 201, body: { not_found: {} } } }
      // `partly`: it did those before the bad one, and then broke: 500 all the same.
      if (partly) for (const m of JSON.parse(r.body).movies) { if (bad.includes(m.ids.tmdb)) break; account.plays.push({ id: 9000 + account.plays.length, watched_at: m.watched_at, type: 'movie', movie: film(m.ids.tmdb) }) }
      return { status: 500, body: {} }
    } })
    const f = world.f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables, answer: account.answer })
    const left = () => f.tables.trakt_outbox.map(o => o.id).join()
    const sync = async (n = 1) => { for (let i = 0; i < n; i++) { await f.call({ action: 'sync' }); f.clock.skip(HOUR) } }
    return { f, world, took, writes, account, left, sync }
  }
  {
    const t = start(library(9, { trakt_outbox: [...ratings(5), row('l', 6, 'watchlist_add', 9)] }), { bad: [3] })
    await t.sync(2)
    check('a bundle Trakt fails on is tried whole twice, as before', t.writes.length === 2 && t.took.length === 0 && t.f.tables.trakt_outbox.length === 6, { writes: t.writes.length, took: t.took })
    await t.sync()
    const card = await t.f.call({ action: 'status' })
    check('…then one by one: the other four ratings and the change behind them arrive, each once; only the bad one waits', t.took.sort().join() === '1,2,4,5,9' && t.left() === 'r3', { took: t.took, left: t.left() })
    check('…and the card names it with its reason', /^Film 3 \(rating\) — .*HTTP 500/.test(card.json?.stuck ?? '') && card.json.pending === 1, card.json?.stuck)
    const gaps = t.writes.slice(1).map((at, i) => at - t.writes[i])
    check('…one write a second at most, after a failed one too', gaps.every(g => g >= 1000), gaps)
    await t.sync(3)
    check('…later syncs send nothing again but the bad one', t.took.length === 5 && t.left() === 'r3', t.took)
  }
  {
    const AT = '2026-12-20T20:15:00.000Z'
    const media_watches = [1, 2, 3, 4].map(n => ({ id: `w${n}`, user_id: 'owner', kind: 'movie', movie_entry_id: `e${n}`, watched_at: AT, trakt_history_id: null, source: 'app' }))
    const t = start(library(4, { media_watches, trakt_outbox: [1, 2, 3, 4].map(n => row(`a${n}`, n, 'history_add', n, { watch_id: `w${n}`, watched_at: AT })) }), { bad: [3], partly: true })
    const history = t.account.answer
    t.account.answer = r => { const one = /^\/sync\/history\/movies\/(\d+)$/.exec(r.path); return one ? paged(t.account.plays.filter(p => p.movie.ids.tmdb === Number(one[1]) - 100), r) : history(r) }
    t.f = loadFunction('trakt-api', { env: TRAKT_ONLY, tables: t.f.tables, answer: r => t.account.answer(r) }); t.world.f = t.f
    for (let i = 0; i < 4; i++) { await t.f.call({ action: 'sync' }); t.f.clock.skip(HOUR) }
    const there = t.account.plays.map(p => p.movie.ids.tmdb).sort()
    check('watches, and a Trakt that did some of the bundle before it answered 500: no watch is there twice, none is lost, only the bad one waits', new Set(there).size === there.length && [1, 2, 4].every(n => there.includes(n)) && t.f.tables.trakt_outbox.map(o => o.id).join() === 'a3', { there, left: t.f.tables.trakt_outbox.map(o => [o.id, o.last_error]) })
  }
  {
    const t = start(library(60, { trakt_outbox: ratings(60) }), { bad: [47] })
    await t.sync(2)
    const before = t.writes.length
    await t.sync()
    const parts = t.writes.length - before, waits = t.f.tables.trakt_outbox.length
    await t.sync()
    check('60 changes: at most 12 parts, then the failing part one by one; two more syncs and only the bad one waits', parts <= 12 && waits === 5 && t.left() === 'r47' && t.took.length === 59 && new Set(t.took).size === 59, { parts, waits, left: t.left(), took: t.took.length })
  }
  {
    const t = start(library(9, { trakt_outbox: ratings(9) }))
    t.world.down = true
    await t.sync(2)
    const before = t.writes.length
    await t.sync(1)
    const asked = t.writes.length - before
    check('Trakt itself is down: three tries and the run stops asking; nothing is lost', asked === 3 && t.f.tables.trakt_outbox.length === 9 && t.took.length === 0, { asked, left: t.left() })
    t.world.down = false
    await t.sync(1)
    check('…and when it is back, the next sync sends everything, each once', t.left() === '' && t.took.sort().join() === '1,2,3,4,5,6,7,8,9', { left: t.left(), took: t.took })
  }
  // The timed sync alone, every 30 minutes: failing changes never keep a good one behind them waiting for ever.
  for (const [n, what] of [[10, 'ten'], [20, 'twenty']]) {
    const t = start(library(30, { trakt_outbox: [...ratings(n), row('good', n + 1, 'watchlist_add', 30)] }), { bad: Array.from({ length: n }, (_, i) => i + 1) })
    let run = 0
    while (run < 20 && !t.took.includes(30)) { run++; await t.f.call({ action: 'sync' }); t.f.clock.skip(HOUR / 2) }
    check(`${what} changes Trakt fails on, and a good one of another kind behind them: it arrives within a few syncs, once`, run <= 4 && t.took.join() === '30' && t.f.tables.trakt_outbox.length === n, { run, took: t.took, left: t.left() })
  }
  {
    const t = start(library(30, { trakt_outbox: [...ratings(12), row('good', 13, 'rating_add', 30, { rating: 7 })] }), { bad: Array.from({ length: 12 }, (_, i) => i + 1) })
    let run = 0
    while (run < 30 && !t.took.includes(30)) { run++; await t.f.call({ action: 'sync' }); t.f.clock.skip(HOUR / 2) }
    check('…and one of the same kind too, though later (it shared their first tries)', run <= 12 && t.took.join() === '30', { run, took: t.took })
  }
}

async function traktStopped() {
  console.log('\n== Trakt: an import that stopped early is no failure ==')
  const imported = over => loadFunction('trakt-api', { env: TRAKT_ONLY, tables: { ...library(6), trakt_sync_state: [{ user_id: 'owner' }] }, answer: traktAccount({ over }).answer })
  const short = r => (r.path === '/sync/watched/movies' ? { headers: { 'X-Pagination-Item-Count': '9' }, body: watched(2) } : r.path === '/sync/ratings/movies' ? paged(rated(6), r)
    : r.path === '/sync/history/movies' ? paged([], r) : /^\/sync\/history\/movies\//.test(r.path) ? { status: 429, headers: { 'retry-after': '200' } } : undefined)
  {
    let down = false
    const f = imported(r => (down ? DOWN : short(r)))
    await f.call({ action: 'import' })
    let s = (await f.call({ action: 'status' })).json
    check('what it left for the next import is marked as that, with its words', s.importStopped === true && /import again/.test(s.lastError), s)
    down = true
    await f.call({ action: 'sync' })
    s = (await f.call({ action: 'status' })).json
    check('…a sync that fails after it is a failure again', s.importStopped === false && /could not be reached/.test(s.lastError), s)
  }
  {
    const f = imported(r => (r.path === '/users/me/notes/movies' ? { status: 500 } : short(r)))
    await f.call({ action: 'import' })
    const s = (await f.call({ action: 'status' })).json
    check('…and so is an import of which something else went wrong too', s.importStopped === false && /import again/.test(s.lastError) && /Notes/.test(s.lastError), s)
  }
  {
    let well = false
    const f = imported(r => (well ? undefined : short(r))), status = async () => (await f.call({ action: 'status' })).json
    await f.call({ action: 'import' })
    well = true
    // As an import from before 26.12.2026 left it: the words under their old name alone.
    delete f.tables.trakt_sync_state[0].last_result.importLeft
    check('…also one stored under the old name', /import again/.test((await status()).importLeft ?? ''))
    await f.call({ action: 'sync' }); await f.call({ action: 'sync' })
    let s = await status()
    check('…two syncs that go well later it still says what to import again, and nothing is called a failure', s.lastError === null && s.importStopped === false && /import again/.test(s.importLeft ?? ''), s)
    await f.call({ action: 'import' })
    s = await status()
    check('…until an import has finished', s.importLeft === null && s.lastError === null, s)
  }
  const card = fs.readFileSync(require.resolve('../src/features/media/trakt/TraktCard.tsx'), 'utf8')
  check('the card asks the marks, never the text: what the import left, and a failure only where it is one', /s\.importLeft && \([\s\S]*?The import is not finished yet[\s\S]*?\{s\.importLeft\}/.test(card) && /s\.lastError && !s\.importStopped && \(\s*<ErrorNotice/.test(card))
}

async function pictures() {
  console.log('\n== ScreenScraper: a picture or a manual that stops arriving ==')
  const KEY = 'media-signing-key'
  const { signMedia } = require('../src/features/games/scraper/ssProxy')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const sig = await signMedia(KEY, '5', 1, exp)
  const load = answer => loadFunction('screenscraper-media', { env: { SCREENSCRAPER_DEVID: 'dev-name', SCREENSCRAPER_DEVPASSWORD: 'dev-pass', SCREENSCRAPER_SSID: 'member', SCREENSCRAPER_SSPASSWORD: 'member-pass', SCREENSCRAPER_MEDIA_KEY: KEY }, tables: {}, answer })
  const ask = async (answer, ep = 'manual') => {
    const f = load(answer)
    const token = ep === 'manual' ? 'manuel(eu)' : 'box-2D(us)'
    const r = await f.call(undefined, { method: 'GET', headers: {}, query: `?j=5&s=1&e=${ep}&m=${encodeURIComponent(token)}&x=${exp}&k=${sig}` })
    return { ...r, asked: f.calls.length, closed: f.calls.at(-1)?.closed, said: r.text + String(r.broke?.message ?? '') + f.logs.join() }
  }
  const PDF = { headers: { 'content-type': 'application/pdf' } }, PNG = { headers: { 'content-type': 'image/png' } }
  let r = await ask(() => PIECES(['a', 'b', 'c', 'd', 'e', 'f'], { every: 20_000, ...PDF }))
  check('a manual that takes 100 s, a piece every 20 s, arrives whole: no limit on length', r.status === 200 && r.text === 'abcdef' && !r.broke && r.seconds > 90, { ...r, headers: undefined })
  for (const [ep, type] of [['manual', PDF], ['img', PNG]]) {
    r = await ask(() => PIECES(['a', 'b'], { silent: true, ...type }), ep)
    check(`${ep}: silent halfway → broken off after 30 s, as an error and not as a whole file; the connection to them is closed`, r.text === 'ab' && !!r.broke && r.seconds >= 29 && r.seconds < 60 && r.closed === true, { text: r.text, broke: String(r.broke), seconds: r.seconds, closed: r.closed })
    check('…nothing of theirs is said', !/screenscraper\.fr|dev-|member/.test(r.said), r.said)
  }
  r = await ask(() => NEVER)
  check('an answer that never begins: 502 after 30 s, as before', r.status === 502 && r.seconds < 40, r.seconds)
  r = await ask(() => PIECES(['Erreur'], { silent: true, headers: { 'content-type': 'text/plain' } }))
  check('their plain-text answer that never ends no longer holds the function', r.status >= 500 && r.seconds < 80, { status: r.status, seconds: r.seconds })
  {
    const { endWhenSilent } = require('../src/features/games/scraper/ssProxy')
    const reader = endWhenSilent(new Response('all of it').body, 50).getReader()
    await new Promise(done => { setTimeout(done, 200) })
    const got = await reader.read().then(x => new TextDecoder().decode(x.value), e => e.message)
    check('a reader that is slow itself (a paused video) is no silence', got === 'all of it', got)
  }

  console.log('\n== The browser: its queue of pictures ==')
  // The queue as it is, on a fast clock; the file's bytes are made up.
  const real = { setTimeout: global.setTimeout, fetch: global.fetch, create: URL.createObjectURL }
  const asked = []
  const silent = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('half')) } }), { headers: { 'content-type': 'image/png' } })
  const whole = () => new Response('whole', { headers: { 'content-type': 'image/png' } })
  try {
    global.setTimeout = (fn, ms, ...a) => real.setTimeout(fn, (ms ?? 0) / 200, ...a)
    const blobs = []
    URL.createObjectURL = b => { blobs.push(b); return `blob:${blobs.length}` }
    const { loadProxied } = require('../src/features/games/scraper/ssImageQueue')
    const answer = {}
    global.fetch = async (src, init) => { asked.push(src); const a = answer[src]?.(asked.filter(x => x === src).length); return a === 'never' ? new Promise((_, no) => { init.signal?.addEventListener('abort', () => no(init.signal.reason)) }) : a ?? whole() }
    for (const n of [1, 2]) answer[`p${n}`] = silent
    answer.p3 = () => 'never'
    answer.p4 = n => (n === 1 ? silent() : whole())
    const names = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']
    const got = await Promise.race([Promise.all(names.map(loadProxied)), new Promise(done => { real.setTimeout(() => done(null), 8000) })])
    check('three pictures that hang do not hold the ones behind them', !!got && 'url' in got[4] && 'url' in got[5], got ?? `asked: ${asked.join()}`)
    check('…one that stops halfway is tried three times, then "failed" (its own Try again stays); one that hung once arrives; one that never begins is asked for once, because the server may still be waiting for it', !!got && got.slice(0, 3).every(x => x.error === 'failed') && 'url' in got[3] && ['p1', 'p2'].every(p => asked.filter(x => x === p).length === 3) && asked.filter(x => x === 'p3').length === 1 && asked.filter(x => x === 'p4').length === 2, asked)
    check('…and half a picture is never kept as one', !!got && blobs.length === 3 && blobs.every(b => b.size === 5 && b.type === 'image/png'), blobs.map(b => [b.size, b.type]))
  } finally {
    global.setTimeout = real.setTimeout
    global.fetch = real.fetch
    URL.createObjectURL = real.create
  }
}

// ─── 7. The browser ─────────────────────────────────────────────────────────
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
  const client = require.resolve('../src/integrations/supabase/client.ts')
  Module._extensions['.ts'] = (m, file) => ([currency, client].includes(file) ? m._compile(transform(fs.readFileSync(file, 'utf8').replaceAll('import.meta.env', '({ VITE_OXR_APP_ID: "x", VITE_SUPABASE_URL: "https://project.example", VITE_SUPABASE_PUBLISHABLE_KEY: "key" })'), { transforms: ['typescript', 'imports'] }).code, file) : compile(m, file))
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
    for (const [what, change] of [['deleted', t => { t.tasks = [] }], ['no longer synced', t => { t.tasks[0].google_sync_enabled = false }]]) {
      let lost = 1
      const g = googleTasks({ lose: r => r.method === 'POST' && lost-- > 0 })
      g.now = () => new Date().toISOString()
      const tables = googleDb()
      db = memoryDb({ tables, rpc: googleRpc })
      answers(g.answer)
      await drainGoogleTasksOutbox('tok', { force: true })
      change(tables)
      const r = await drainGoogleTasksOutbox('tok', { force: true })
      check(`a lost create, then the task is ${what} here: the one on Google goes too`, g.lists.L1.length === 0 && r.drained === 1 && tables.google_tasks_outbox.length === 0, { google: g.lists.L1, r })
    }
    {
      let lost = 1
      const g = googleTasks({ lists: { L1: [], L2: [] }, lose: r => r.method === 'POST' && !r.path.endsWith('/move') && lost-- > 0 })
      g.now = () => new Date().toISOString()
      const tables = googleDb({ google_task_lists: [{ id: 'local-L2', user_id: 'owner', google_id: 'L2' }] })
      db = memoryDb({ tables, rpc: googleRpc })
      answers(g.answer)
      await drainGoogleTasksOutbox('tok', { force: true })
      tables.tasks[0].google_tasklist_id = 'local-L2'
      await drainGoogleTasksOutbox('tok', { force: true })
      check('…then moved to another list: linked, and moved on Google too', g.posts === 1 && g.lists.L2.length === 1 && g.lists.L1.length === 0 && tables.tasks[0].google_task_id === 'g1', g.lists)
    }
    for (const [what, tasks, bad] of forged) {
      const g = googleTasks({ lists: { L1: [{ id: 'gx', title: 'x', status: 'needsAction', updated: '2026-12-01T00:00:00.000Z' }] } })
      g.now = () => new Date().toISOString()
      const tables = googleDb({ google_task_lists: structuredClone(lists), tasks: [...structuredClone(tasks), TASK({ id: 't9', title: 'Other' })], google_tasks_outbox: structuredClone([bad, other]) })
      db = memoryDb({ tables, rpc: googleRpc })
      const asked = answers(g.answer)
      await drainGoogleTasksOutbox('tok', { force: true })
      const kept = tables.google_tasks_outbox.find(o => o.id === 'o1')
      check(`${what}: no call leaves Google Tasks, that row says why, the next one still goes`, strays(asked).length === 0 && /not an id Google/.test(kept?.last_error ?? '') && !!tables.tasks.find(t => t.id === 't9').google_task_id, { strays: strays(asked), row: kept })
    }
    {
      const { deleteGoogleTaskList, renameGoogleTaskList } = require('../src/features/todo/api/googleTasksApi')
      const asked = answers(() => ({ body: { id: 'x' } }))
      const said = await Promise.all([deleteGoogleTaskList('tok', lists[1].google_id), renameGoogleTaskList('tok', lists[1].google_id, 'x')].map(p => p.then(() => 'done', e => e.message)))
      check('…nor does deleting or renaming a forged list', asked.length === 0 && said.every(m => /not an id Google/.test(m)), said)
    }
    {
      // The create never arrived; ten minutes later the owner types the same words in Google Tasks and deletes the one here.
      const g = googleTasks()
      g.now = () => new Date().toISOString()
      const tables = googleDb({ tasks: [], google_tasks_outbox: [{ id: 'o1', user_id: 'owner', task_id: 't1', operation: 'create', attempts: 1, payload: { create_sent: { at: iso(-10 * 60_000), list: 'L1', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', parent: null } } }] })
      g.lists.L1.push({ id: 'typed', title: 'Buy milk', notes: 'Oat', due: '2026-12-28T00:00:00.000Z', status: 'needsAction', updated: g.now() })
      db = memoryDb({ tables, rpc: googleRpc })
      answers(g.answer)
      const r = await drainGoogleTasksOutbox('tok', { force: true })
      check('the same words typed in Google Tasks later are the owner\'s own task: not deleted', g.lists.L1.length === 1 && r.drained === 1 && tables.google_tasks_outbox.length === 0, g.lists)
    }
    {
      const g = googleTasks()
      g.now = () => new Date().toISOString()
      const tables = googleDb()
      db = memoryDb({ tables, rpc: googleRpc })
      answers((r, c) => (r.method === 'POST' ? { status: 400, body: { error: { code: 400, message: 'Invalid title' } } } : g.answer(r, c)))
      await drainGoogleTasksOutbox('tok', { force: true }); await drainGoogleTasksOutbox('tok', { force: true })
      const left = tables.google_tasks_outbox[0]
      check('a create Google refuses: nothing remembered as sent, the retry says Google\'s reason', !left?.payload.create_sent && /Invalid title/.test(left?.last_error ?? ''), left)
    }
    {
      const g = googleTasks()
      const tables = googleDb({ steal: true })
      db = memoryDb({ tables, rpc: googleRpc })
      answers(g.answer)
      const r = await drainGoogleTasksOutbox('tok', { force: true })
      check('a row another drain took over meanwhile: nothing is sent, nothing is reported as failed, the row is left to it', g.posts === 0 && r.failed === 0 && tables.google_tasks_outbox[0].claimed_at === 'another worker' && tables.google_tasks_outbox[0].attempts === 0, { posts: g.posts, r })
    }
    {
      const g = googleTasks()
      const tables = googleDb({ tasks: Array.from({ length: 12 }, (_, i) => TASK({ id: `t${i}`, title: `T${i}` })), google_tasks_outbox: Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, user_id: 'owner', task_id: `t${i}`, operation: 'create', payload: {}, attempts: 0 })) })
      db = memoryDb({ tables, rpc: googleRpc })
      const now = Date.now
      let later = 0
      g.now = () => new Date(now()).toISOString()
      answers((r, c) => { if (r.method === 'POST') later += 25_000; return g.answer(r, c) })
      Date.now = () => now() + later
      let r
      try { r = await drainGoogleTasksOutbox('tok', { force: true }) } finally { Date.now = now }
      const rows = tables.google_tasks_outbox
      check('a slow Google (25 s a create): the drain stops after its 60 s, the rows not started are given back untouched', r.drained === 3 && r.failed === 0 && rows.length === 9 && rows.every(x => x.claimed_at === null && x.attempts === 0), { r, left: rows.length })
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
    const offline = { functions: { invoke: async () => ({ data: null, error: Object.assign(new Error('Failed to send a request to the Edge Function'), { context: new TypeError('Load failed') }) }) } }
    check('no connection to our server: plain words, never supabase-js\' own', await refreshCalendarToken(offline).then(() => '', e => e.message) === 'Google could not be reached — try again in a moment')
    {
      // The app's real client: only the 160 s are shortened.
      const timeout = AbortSignal.timeout
      AbortSignal.timeout = () => timeout.call(AbortSignal, 20)
      const awake = setInterval(() => {}, 10) // Node does not wait for a signal's own timer
      try {
        global.fetch = (_u, init) => new Promise((_, no) => { init.signal.addEventListener('abort', () => no(init.signal.reason)) })
        const app = require(client).supabase
        check('a function that never answers: the app\'s client says "the server took too long", where the owner reads it', await refreshCalendarToken(app).then(() => '', e => e.message) === 'The server took too long to answer — try again in a moment')
        global.fetch = async () => { throw new TypeError('Load failed') }
        check('…and one that can\'t be reached is plain words too', await refreshCalendarToken(app).then(() => '', e => e.message) === 'Google could not be reached — try again in a moment')
      } finally { AbortSignal.timeout = timeout; clearInterval(awake) }
    }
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
    const { barcodeTrouble } = require('../src/features/recipes/api/openFoodFactsApi')
    check('…no connection is said in plain words, and an error of the browser\'s own is never shown', await fails(() => lookupBarcode('7000000000035').catch(e => { throw new Error(barcodeTrouble(e)) }), DOWN) === 'Open Food Facts could not be reached — try again in a moment' && barcodeTrouble(new TypeError('Load failed')) === 'Barcode lookup failed — try again')
  } finally {
    global.fetch = realFetch
    Module._load = load
    Module._extensions['.ts'] = compile
  }
}

async function reads() {
  console.log('\n== The same troubles for every function that reads ==')
  for (const s of READS) await troubles(s)
}

const PARTS = { reads, signIns, googleWrites, traktWrites, hevy, games, hevyPages, traktSequences, googleSequences, smaller, secondPass, thirdPass, traktBroken, traktStopped, pictures, browser }
const wanted = process.argv.slice(2)
;(async () => {
  for (const [name, run] of Object.entries(PARTS)) if (!wanted.length || wanted.includes(name)) await run()
  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { finished = true; console.log(`  ✗ crashed: ${e.stack}`); process.exit(1) })
