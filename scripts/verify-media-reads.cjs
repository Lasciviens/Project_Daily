#!/usr/bin/env node
/*
 * Verification — Media's reads carry only what the app uses (src/features/media/api/libraryColumns.ts, moviesApi.ts,
 * tvApi.ts): a library request never asks for TMDB's whole stored answer (`metadata_json`, tens of KB a title) or for
 * `movies(*)`, and everything the app builds from the narrow rows equals what the full rows gave. A title is still
 * STORED with the whole answer (the rewatch rules in the database read it). Discover's two TMDB pages go out together.
 *
 * Runs the shipped api modules against the harness's PostgREST copy over made-up rows. Titles are invented.
 *
 *   Run:  node scripts/verify-media-reads.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { RELATIONS, OWNER, DEFAULTS, buildTables } = require('./harness/seed.cjs')

let n = 0
const check = (name, ok, detail = '') => { assert.ok(ok, detail ? `${name} — ${detail}` : name); n++ }
const same = (got, want, name) => { assert.deepStrictEqual(got, want, name); n++ }
const root = path.join(__dirname, '..')
const code = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// ── The made-up library, each title with a TMDB answer the app must not download ─────────────────────────────────
const tables = buildTables(new Date())
const LANGS = ['en', 'no', 'ja', 'tr']
const answer = lang => ({ ...(lang ? { original_language: lang } : {}), status: 'Ended', credits: { cast: [{ name: 'Ola Nordmann' }] }, seasons: [{ season_number: 1 }] })
tables.movies.forEach((m, i) => { m.metadata_json = answer(LANGS[i % 4]) })
tables.tv_series.forEach((s, i) => { s.metadata_json = answer(LANGS[(i + 1) % 4]) })
tables.movies[0].metadata_json = null
tables.movies[1].metadata_json = answer(null)
const store = new Store({ tables, relations: RELATIONS, ownerId: OWNER.id, defaults: DEFAULTS })

let asked = []
let before149 = false
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const body = init.body ? JSON.parse(init.body) : null
  asked.push({ method: init.method || 'GET', table: url.pathname.replace('/rest/v1/', ''), select: url.searchParams.get('select') ?? '', body })
  if (before149 && /media_watches/.test(url.searchParams.get('select') ?? '')) {
    return new Response(JSON.stringify({ code: 'PGRST200', message: 'no relationship' }), { status: 400, headers: { 'content-type': 'application/json' } })
  }
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const res = handleRest(store, { method: init.method || 'GET', url, headers, body }, {})
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })

// Discover: the hook's own options, and TMDB's pages answered by hand.
let tmdbPages = []
const load = Module._load
Module._load = function (request, parent, isMain) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase }
  if (/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: OWNER.id }) }
  if (/useDiscover\.ts$/.test(parent?.filename ?? '')) {
    if (request === '@tanstack/react-query') return { useInfiniteQuery: o => o, useQuery: o => o }
    // The live today needs a component around it; here the day itself will do.
    if (/hooks\/useToday$/.test(request)) return { useTodayStr: require('../src/shared/utils/dateUtils.ts').todayStr }
    if (/api\/tmdbApi$/.test(request)) return { getGenres: async () => ({ genres: [] }), fetchDiscoverPage: (_path, params) => new Promise((resolve, reject) => tmdbPages.push({ page: Number(params.page), resolve, reject })) }
  }
  return load.call(this, request, parent, isMain)
}
const films = require('../src/features/media/api/moviesApi.ts')
const shows = require('../src/features/media/api/tvApi.ts')
const { libraryItems } = require('../src/features/media/libraryModel.ts')
const { keptData } = require('../src/shared/query/persistRules.ts')
const { useDiscoverList } = require('../src/features/media/hooks/useDiscover.ts')
const { NO_FILTERS } = require('../src/features/media/discoverModel.ts')
Module._load = load

const TITLES = { user_movie_entries: 'movie', user_tv_entries: 'tv_series' }
/** The columns a request names inside its embedded title. */
const titleColumns = (r) => new RegExp(`(?:^|,)${TITLES[r.table]}:\\w+\\(([^()]*)\\)`).exec(r.select.replace(/\s/g, ''))?.[1].split(',') ?? []
function narrow(r, what) {
  const cols = titleColumns(r)
  check(`${what}: the title's columns are named`, cols.length > 5 && !cols.includes('*'), r.select)
  check(`${what}: of TMDB's stored answer only the original language is asked for`,
    r.select.split('metadata_json').length === 2 && cols.includes('original_language:metadata_json->>original_language'), r.select)
}

async function main() {
  // ── The two library reads ────────────────────────────────────────────────────────────────────────────────────
  const movies = await films.fetchUserMovieEntries()
  const tv = await shows.fetchUserTVEntries()
  check('one request each', asked.length === 2 && movies.length === tables.user_movie_entries.length && tv.length === tables.user_tv_entries.length)
  narrow(asked[0], 'the film library'); narrow(asked[1], 'the series library')
  check('the films still bring their watches', /watches:media_watches\(/.test(asked[0].select) && movies.some(m => m.watches.length === 2))
  check('no part of the big answer arrives', !/credits|seasons|cast/.test(JSON.stringify([movies, tv])))

  // A library past one answer's 1,000 rows comes whole, films and shows alike, each row once.
  for (const [table, read] of [['user_movie_entries', films.fetchUserMovieEntries], ['user_tv_entries', shows.fetchUserTVEntries]]) {
    const own = store.tables[table], row = own[0], before = own.length
    for (let i = 0; i < 1500; i++) own.push({ ...row, id: `ffffffff-0000-4000-8000-${String(i).padStart(12, '0')}`, created_at: row.created_at })
    asked = []
    const all = await read()
    check(`${table}: all ${before + 1500} rows, in two requests`, all.length === before + 1500 && new Set(all.map(e => e.id)).size === all.length && asked.length === 2)
    own.length = before
  }
  asked = []
  await films.fetchUserMovieEntries(); await shows.fetchUserTVEntries()

  // Every column named is one the database has (a wrong name would refuse the whole library).
  const sql = ['002_media', '116_trakt', '118_trakt_favorites_scores'].map(f => fs.readFileSync(path.join(root, `supabase/migrations/${f}.sql`), 'utf8')).join('\n')
  for (const [r, table] of [[asked[0], 'movies'], [asked[1], 'tv_series']]) {
    const defs = [...sql.matchAll(new RegExp(`(?:create table if not exists ${table} \\(|alter table (?:public\\.)?${table}\\s+add column)[\\s\\S]*?;`, 'gi'))].map(m => m[0]).join('\n')
    for (const c of titleColumns(r)) check(`${table}.${c} exists`, new RegExp(`^\\s*(?:add column if not exists )?${c.split(/[:-]/).at(c.includes(':') ? 1 : 0)}\\s+\\w`, 'mi').test(defs))
  }

  // ── The narrow rows give what the full rows gave ─────────────────────────────────────────────────────────────
  const full = (entries, key, table, id) => entries.map(e => ({ ...e, [key]: tables[table].find(t => t.id === e[id]) }))
  const fullMovies = full(movies, 'movie', 'movies', 'movie_id'), fullTv = full(tv, 'tv_series', 'tv_series', 'tv_series_id')
  const today = new Date().toISOString().slice(0, 10)
  same(libraryItems('movies', movies, [], today), libraryItems('movies', fullMovies, [], today), 'the film library is the same from both')
  same(libraryItems('tv', [], tv, today), libraryItems('tv', [], fullTv, today), 'the series library is the same from both')
  check('…languages included (and none where TMDB\'s answer has none)', new Set(libraryItems('movies', movies, [], today).map(i => i.language)).size === 5)
  for (const [got, want, key] of [[movies, fullMovies, 'movie'], [tv, fullTv, 'tv_series']]) {
    for (const [i, e] of got.entries()) for (const c of Object.keys(e[key])) if (c !== 'metadata_json') assert.deepStrictEqual(e[key][c], want[i][key][c], `${key}.${c}`)
  }
  n++
  // The device copy keeps the same shape, so a start draws from it as before.
  same(libraryItems('movies', keptData(['movies', 'user'], movies), [], today), libraryItems('movies', movies, [], today), 'the device copy gives the same library')

  // ── Before migration 149 (no watches): the same narrow title ─────────────────────────────────────────────────
  asked = []; before149 = true
  const old = await films.fetchUserMovieEntries()
  before149 = false
  check('before 149 the films come without their watches', asked.length === 2 && !/media_watches/.test(asked[1].select) && old.length === movies.length && !('watches' in old[0]))
  narrow(asked[1], 'the read before 149')

  // ── Writes store everything and answer with the same shape ───────────────────────────────────────────────────
  asked = []
  const shape = o => Object.keys(o).sort()
  const film = { id: 777001, title: 'New Tide', original_title: 'New Tide', overview: '…', release_date: '2026-01-01', runtime: 100, status: 'Released', poster_path: null, backdrop_path: null, genres: [], vote_average: 7, vote_count: 9, ...answer('no') }
  const show = { ...film, id: 777002, name: 'New Shore', original_name: 'New Shore', first_air_date: '2026-01-01', last_air_date: '', episode_run_time: [40], number_of_seasons: 1, number_of_episodes: 8 }
  const m = await films.upsertMovie(film), s = await shows.upsertTVSeries(show)
  same([asked[0].body.metadata_json, asked[1].body.metadata_json], [film, show], 'a title is stored with TMDB\'s whole answer')
  check('…and only its id comes back', asked.every(r => r.select === 'id') && !!m.id && !!s.id)
  asked = []
  const added = await films.addMovieEntry(m.id, 'wishlist'), changed = await films.updateMovieEntry(added.id, { rating: 8 })
  const addedTv = await shows.addTVEntry(s.id, 'wishlist'), changedTv = await shows.updateTVEntry(addedTv.id, { rating: 8 })
  asked.forEach(r => narrow(r, `${r.method} ${r.table}`))
  for (const e of [added, changed]) { same(shape(e.movie), shape(movies[0].movie), 'a written film has a read film\'s shape'); check('…with its language', e.movie.metadata_json.original_language === 'no') }
  for (const e of [addedTv, changedTv]) { same(shape(e.tv_series), shape(tv[0].tv_series), 'a written series has a read series\' shape'); check('…with its language', e.tv_series.metadata_json.original_language === 'no') }
  check('the change is there', changed.rating === 8 && changedTv.rating === 8)

  // ── Nothing in the app asks for a whole title again ──────────────────────────────────────────────────────────
  const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : [])
  const whole = walk('src').filter(f => /(?:movies|tv_series)(?:!\w+)?\(\s*\*|from\(['"](?:movies|tv_series)['"]\)[\s\S]{0,900}?\.select\(\s*(?:\)|['"`]\s*\*)/.test(code(f)))
  same(whole, [], 'no read of the app embeds or selects a whole title')

  // ── Discover: a step's two TMDB pages go out together ────────────────────────────────────────────────────────
  const step = p => useDiscoverList('popular', 'movie', NO_FILTERS, []).queryFn({ pageParam: p })
  const page = (k, total) => ({ page: k, total_pages: total, results: [{ id: k }] })
  const ask = async (p) => { tmdbPages = []; const out = step(p); await new Promise(r => setTimeout(r, 0)); return { out, pages: tmdbPages } }
  {
    const { out, pages } = await ask(1)
    same(pages.map(p => p.page).sort(), [1, 2], 'pages 1 and 2 are asked before either has answered')
    pages.find(p => p.page === 2).resolve(page(2, 9)); pages.find(p => p.page === 1).resolve(page(1, 9))
    const got = await out
    same([got.results.map(r => r.id), got.lastTmdbPage, got.page], [[1, 2], 2, 1], 'the list keeps its order, whichever answers first')
  }
  {
    const { out, pages } = await ask(1)
    pages.find(p => p.page === 2).reject(new Error('past the end')); pages.find(p => p.page === 1).resolve(page(1, 1))
    const got = await out
    same([got.results.map(r => r.id), got.lastTmdbPage], [[1], 1], 'a list of one page: the second answer is dropped, its error too')
  }
  {
    const { out, pages } = await ask(1)
    pages.find(p => p.page === 1).resolve(page(1, 9)); pages.find(p => p.page === 2).reject(new Error('TMDB 500'))
    await assert.rejects(out, /TMDB 500/); n++
  }
  {
    const { out, pages } = await ask(13)
    same(pages.map(p => p.page).sort(), [25, 26], 'the last step ends at the page cap')
    pages.forEach(p => p.resolve(page(p.page, 500)))
    check('…and asks for no page past it', (await out).lastTmdbPage === 26)
  }
  console.log(`verify-media-reads: ${n} checks passed`)
}
main().catch(err => { console.error(err); process.exit(1) })
