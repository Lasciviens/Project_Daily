#!/usr/bin/env node
/*
 * Verification — the order of "Recently watched" (src/features/media/api/recentApi.ts → fetchRecentlyWatched: Home's
 * Watched tile and grid). A watch's time is a whole minute since migration 241, so two titles marked within one
 * minute have equal times and the list's order between them was whatever the database happened to answer. It is
 * fixed now: the latest watch first, then the row made later, then the higher id — in both reads and in the final
 * sort — and for titles in different minutes the answer is what it was.
 *
 * Runs the shipped read against the harness's PostgREST copy over made-up rows, and for the "as it was" comparison
 * the old sort (kept here, for the comparison only). Titles are invented.
 *
 *   Run:  node scripts/verify-media-recent.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const Module = require('module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { RELATIONS } = require('./harness/seed.cjs')

let passed = 0
const failures = []
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failures.push(name); console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}

// ── The made-up library and the mock database ───────────────────────────────────────────────────────────────────
const OWNER = '00000000-0000-4000-8000-00000000a001'
const uuid = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let store = null
let asked = []
function setWorld({ films = [], episodes = [] }) {
  const movies = [], entries = [], series = [], tvEntries = [], eps = []
  for (const f of films) {
    movies.push({ id: uuid('a', f.n), title: f.title, poster_path: null, tmdb_id: 1000 + f.n })
    entries.push({ id: f.id ?? uuid('b', f.n), user_id: OWNER, movie_id: uuid('a', f.n), status: 'completed', watched_at: f.at, created_at: f.made === undefined ? f.at : f.made })
  }
  for (const e of episodes) {
    if (!series.some(s => s.id === uuid('c', e.show))) {
      series.push({ id: uuid('c', e.show), title: `Series ${e.show}`, poster_path: null, tmdb_id: 2000 + e.show })
      tvEntries.push({ id: uuid('d', e.show), user_id: OWNER, tv_series_id: uuid('c', e.show), status: 'watching' })
    }
    eps.push({ id: e.id ?? uuid('e', e.n), user_id: OWNER, tv_entry_id: uuid('d', e.show), tv_series_id: uuid('c', e.show),
      season_number: e.s, episode_number: e.e, watched_at: e.at, created_at: e.made === undefined ? e.at : e.made })
  }
  store = new Store({ tables: { movies, user_movie_entries: entries, tv_series: series, user_tv_entries: tvEntries, user_tv_episodes: eps }, relations: RELATIONS, ownerId: OWNER, log: () => {}, defaults: {} })
  asked = []
}
/** The same rows in another physical order: what a database is free to answer equal rows in. */
function shuffle(seed) {
  let x = seed
  const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff }
  for (const name of ['user_movie_entries', 'user_tv_episodes']) {
    const rows = store.tables[name]
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]] }
  }
}
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  asked.push({ table: url.pathname.replace('/rest/v1/', ''), order: url.searchParams.get('order') ?? '', select: url.searchParams.get('select') ?? '' })
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const res = handleRest(store, { method: init.method || 'GET', url, headers, body: init.body ? JSON.parse(init.body) : null }, {})
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })
function loadApi() {
  const load = Module._load
  Module._load = function (request, parent, isMain) {
    if (/integrations\/supabase\/client$/.test(request)) return { supabase }
    return load.call(this, request, parent, isMain)
  }
  try { return require('../src/features/media/api/recentApi.ts') } finally { Module._load = load }
}
const api = loadApi()
const titles = async (limit) => (await api.fetchRecentlyWatched(limit)).map(i => (i.type === 'movie' ? i.title : `${i.title} S${i.season}E${i.episode}`))

// ── The list as it was before this change (watched_at alone), for the comparison only ───────────────────────────
async function asItWas(limit = 6) {
  const [movies, eps] = await Promise.all([
    supabase.from('user_movie_entries').select('id, watched_at, movie:movies(title)').not('watched_at', 'is', null).order('watched_at', { ascending: false }).limit(limit),
    supabase.from('user_tv_episodes').select('id, watched_at, tv_entry_id, season_number, episode_number, tv_entry:user_tv_entries(tv_series(title))')
      .not('watched_at', 'is', null).order('watched_at', { ascending: false }).order('season_number', { ascending: false }).order('episode_number', { ascending: false }).limit(200),
  ])
  const seen = new Set()
  const latest = eps.data.filter(e => !seen.has(e.tv_entry_id) && seen.add(e.tv_entry_id)).slice(0, limit)
  return [
    ...movies.data.map(m => ({ at: m.watched_at, text: m.movie.title })),
    ...latest.map(e => ({ at: e.watched_at, text: `${e.tv_entry.tv_series.title} S${e.season_number}E${e.episode_number}` })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, limit).map(x => x.text)
}

const M = '2026-12-22T20:15:00+00:00'            // one minute, as 241 stores a watch
const at = (min, sec = 0) => `2026-12-22T20:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}+00:00`
const made = (sec, ms = 0) => `2026-12-22T20:15:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}+00:00`

async function main() {
  console.log('\nTitles in different minutes: the answer is what it was')
  {
    setWorld({
      films: [{ n: 1, title: 'The Long Fjord', at: at(10) }, { n: 2, title: 'Paper Lanterns', at: at(40) }, { n: 3, title: 'North of Nowhere', at: at(5) }],
      episodes: [{ n: 1, show: 1, s: 1, e: 3, at: at(30) }, { n: 2, show: 1, s: 1, e: 2, at: at(20) }, { n: 3, show: 2, s: 2, e: 1, at: at(50) }],
    })
    const was = await asItWas()
    eq(await titles(), ['Series 2 S2E1', 'Paper Lanterns', 'Series 1 S1E3', 'The Long Fjord', 'North of Nowhere'], 'the latest watch first, films and series together, one episode a series')
    eq(await titles(), was, '…exactly the list as it was')
    // Generated libraries where no two titles share a time: old and new agree on every one.
    let same = 0
    const RUNS = 200
    for (let run = 0; run < RUNS; run++) {
      let x = run * 7919 + 13
      const rnd = (n) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n }
      const minutes = [...Array(600).keys()].sort(() => rnd(3) - 1)
      const when = () => { const m = minutes.pop(); return `2026-12-${String(1 + Math.floor(m / 60)).padStart(2, '0')}T${String(8 + (m % 12)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00+00:00` }
      const films = [...Array(rnd(12)).keys()].map(i => ({ n: i + 1, title: `Film ${i + 1}`, at: when(), made: at(rnd(60)) }))
      const episodes = [...Array(rnd(30)).keys()].map(i => ({ n: i + 1, show: 1 + rnd(8), s: 1 + rnd(3), e: 1 + i, at: when(), made: at(rnd(60)) }))
      setWorld({ films, episodes })
      shuffle(run + 1)
      if (JSON.stringify(await titles()) === JSON.stringify(await asItWas())) same++
    }
    eq(same, RUNS, `…and in ${RUNS} generated libraries with every watch in its own minute`)
    // Rows from before 241 still carry seconds: inside one minute those decide, as they always did.
    setWorld({ films: [{ n: 1, title: 'First at :05', at: at(15, 5), made: made(50) }, { n: 2, title: 'Then at :40', at: at(15, 40), made: made(1) }] })
    eq(await titles(), ['Then at :40', 'First at :05'], 'two watches from before 241, seconds apart in one minute: the later second first, whatever their rows\' age')
  }

  console.log('\nTwo titles marked in the same minute: the one whose row was made later first — the same on every read')
  {
    const world = {
      films: [{ n: 1, title: 'Marked first', at: M, made: made(10) }, { n: 2, title: 'Marked second', at: M, made: made(40) }],
      episodes: [],
    }
    const answers = new Set()
    for (let seed = 1; seed <= 12; seed++) { setWorld(world); shuffle(seed); answers.add(JSON.stringify(await titles())) }
    eq([...answers], [JSON.stringify(['Marked second', 'Marked first'])], 'two films: the later one first, however the database holds the rows (12 orders)')
    setWorld({ films: [{ n: 1, title: 'Marked first', at: M, made: made(40) }, { n: 2, title: 'Marked second', at: M, made: made(10) }], episodes: [] })
    eq(await titles(), ['Marked first', 'Marked second'], '…it follows the rows\' making, not their ids or names')

    const mixed = (filmMade, epMade) => ({ films: [{ n: 1, title: 'A film', at: M, made: filmMade }], episodes: [{ n: 1, show: 1, s: 1, e: 4, at: M, made: epMade }] })
    setWorld(mixed(made(10), made(30)))
    eq(await titles(), ['Series 1 S1E4', 'A film'], 'a film and an episode in one minute: the episode marked after the film comes first')
    setWorld(mixed(made(30), made(10)))
    eq(await titles(), ['A film', 'Series 1 S1E4'], '…and the film first when it was the later one (before: always the film, the reads\' order)')

    const twoShows = { films: [], episodes: [{ n: 1, show: 1, s: 5, e: 9, at: M, made: made(5) }, { n: 2, show: 2, s: 1, e: 1, at: M, made: made(45) }] }
    const showAnswers = new Set()
    for (let seed = 1; seed <= 12; seed++) { setWorld(twoShows); shuffle(seed); showAnswers.add(JSON.stringify(await titles())) }
    eq([...showAnswers], [JSON.stringify(['Series 2 S1E1', 'Series 1 S5E9'])], 'two series in one minute: the one marked later first — not the one with the higher season')

    // A whole season marked at once is still one title: its highest episode, also when that row is the oldest.
    setWorld({ films: [{ n: 1, title: 'A film', at: M, made: made(20) }],
      episodes: [...Array(10).keys()].map(i => ({ n: i + 1, show: 1, s: 2, e: i + 1, at: M, made: i === 9 ? made(1) : made(30 + i) })) })
    eq(await titles(), ['A film', 'Series 1 S2E10'], 'a season marked at once: its highest episode stands for the series, also when that row is the oldest of them (E9\'s newer row never takes its place) — and the series is placed by that row')

    // Rows made in one statement share their creation time: the id decides, so it is still one fixed order.
    const batch = { films: [{ n: 1, id: uuid('b', 7), title: 'Lower id', at: M, made: made(10) }, { n: 2, id: uuid('b', 9), title: 'Higher id', at: M, made: made(10) }], episodes: [] }
    const batchAnswers = new Set()
    for (let seed = 1; seed <= 12; seed++) { setWorld(batch); shuffle(seed); batchAnswers.add(JSON.stringify(await titles())) }
    eq([...batchAnswers], [JSON.stringify(['Higher id', 'Lower id'])], 'the same minute and the same creation time (one sync write): the higher id first, on every read')
    setWorld({ films: [{ n: 1, title: 'No creation time', at: M, made: null }, { n: 2, title: 'Has one', at: M, made: made(1) }], episodes: [] })
    eq(await titles(), ['Has one', 'No creation time'], 'a row with no creation time counts as the oldest of its minute')
  }

  console.log('\nA full list keeps the titles its own order puts first')
  {
    const films = [...Array(5).keys()].map(i => ({ n: i + 1, title: `Film ${i + 1}`, at: at(30 + i) }))
    // The sixth place: three titles of one minute; the two made later are the ones a list of six and of seven keep.
    films.push({ n: 6, title: 'Tied, made first', at: M, made: made(5) }, { n: 7, title: 'Tied, made last', at: M, made: made(50) })
    const episodes = [{ n: 1, show: 1, s: 9, e: 9, at: M, made: made(25) }]
    const six = new Set(), seven = new Set()
    for (let seed = 1; seed <= 12; seed++) {
      setWorld({ films, episodes }); shuffle(seed); six.add(JSON.stringify((await titles(6)).slice(5)))
      setWorld({ films, episodes }); shuffle(seed); seven.add(JSON.stringify((await titles(7)).slice(5)))
    }
    eq([...six], [JSON.stringify(['Tied, made last'])], 'six places, three titles tied for the last one: the one made last gets it, on every read')
    eq([...seven], [JSON.stringify(['Tied, made last', 'Series 1 S9E9'])], '…and with seven places the next one made follows')
  }

  console.log('\nThe reads')
  {
    setWorld({ films: [{ n: 1, title: 'A film', at: at(10) }], episodes: [{ n: 1, show: 1, s: 1, e: 1, at: at(20) }] })
    await titles()
    eq(asked.map(a => a.table).sort(), ['user_movie_entries', 'user_tv_episodes'], 'two requests, as before: the films and the episodes side by side')
    const order = t => asked.find(a => a.table === t)?.order
    eq(order('user_movie_entries'), 'watched_at.desc,created_at.desc.nullslast,id.desc', 'the films are asked for in the list\'s own order: the watch, then the row made later, then the id')
    eq(order('user_tv_episodes'), 'watched_at.desc,season_number.desc,episode_number.desc,created_at.desc.nullslast,id.desc',
      'the episodes keep a series\' highest episode first, then the same fixed order — so a full read always ends at the same row')
    eq(asked.every(a => /\bcreated_at\b/.test(a.select)), true, 'both reads bring the creation time the final sort goes by')
    const R = (id, watched_at, created) => ({ item: { id, watched_at }, created })
    eq([api.byLatestWatch(R('a', at(1), null), R('b', at(2), null)) > 0, api.byLatestWatch(R('a', M, made(2)), R('b', M, made(1))) < 0,
      api.byLatestWatch(R('a', M, made(1)), R('b', M, made(1))) > 0, api.byLatestWatch(R('a', M, made(1)), R('a', M, made(1)))],
    [true, true, true, 0], 'the one order: the later watch, then the later row, then the higher id; a title against itself is equal')
  }

  console.log(`\n${passed} passed, ${failures.length} failed`)
  if (failures.length) { for (const f of failures) console.log(`  failed: ${f}`); process.exit(1) }
}
main().catch(e => { console.error(e); process.exit(1) })
