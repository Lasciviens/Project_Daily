#!/usr/bin/env node
/*
 * Verification — the Games library's reads carry only what a list uses (src/features/games/api/gameColumns.ts,
 * gameRows.ts, gameReadsApi.ts, gamesApi.ts): no list request asks for a game's long texts whole (description,
 * storyline — most of the library's download; the owner's notes and game log stay whole) or for a column nothing reads; and everything the
 * page builds from the narrow rows — the shelves, filters, sorts, counts, search, Needs review, Duplicates, IGDB
 * and every Analytics tab — equals what the full rows gave. The words arrive when a game is opened (one small
 * read), and the detail's record and the merge preview built from the row plus that read equal the full rows'.
 * So that opening a game is not slower for it, the texts of the games on screen are read ahead in one request
 * and a pressed card starts its own read (hooks/gameTexts.ts): checked here too.
 * Also: the pages of a long list go out together once the list's size is known, Steam's type chunks go out
 * together, and the before-migration answers still work.
 *
 * Runs the shipped api modules against the harness's PostgREST copy over a made-up library. Titles are invented.
 *
 *   Run:  node scripts/verify-games-reads.cjs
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

// ── A made-up library, big enough for a second page (1,000 rows a page) ────────────────────────────────────────
const LONG = ['description', 'storyline'] // scraped text: a list reads the first character
const OWN = ['play_notes', 'game_log'] // the owner's own words: every list reads them whole
const NOW = new Date(2026, 11, 24, 12)
const tables = buildTables(NOW)
const base = tables.games[0], basePlatform = tables.game_platforms[0]
let seed = 20261224
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const pick = a => a[Math.floor(rnd() * a.length)], chance = p => rnd() < p, int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const WORDS = 'the harbour lantern keeps a quiet orchard under northern tide while pixel knights race across frozen meadow and signal'.split(' ')
const prose = (words) => Array.from({ length: words }, () => pick(WORDS)).join(' ')
const iso = (daysAgo) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString()
const uuid = (kind, i) => `${kind}0000-0000-4000-8000-${String(i).padStart(12, '0')}`
const SYSTEMS = ['ps2', 'psx', 'snes', 'gba', 'n64', 'GameCube', 'genesis', 'psp', 'nds']
const STORE = 'https://example.supabase.co/storage/v1/object/public/game-media'
const null0 = Object.fromEntries(Object.keys(base).map(k => [k, null]))
tables.games = []; tables.game_platforms = []; tables.steam_apps = []
function game(i, over) {
  const id = uuid('9a3e', i)
  const row = {
    ...null0, id, user_id: OWNER.id, title: `${pick(['Star', 'Pixel', 'Lantern', 'Iron', 'Tidal', 'Echo'])} ${pick(['Courier', 'Fjord', 'Keep', 'Meadow', 'Racer', 'Harbour'])} ${i}`,
    genres: [], is_coop: false, is_iconic: false, needs_review: false, play_status: 'backlog', library: 'retro', external_source: 'esde', media: {},
    created_at: iso(int(60, 400)), updated_at: iso(int(0, 50)), ...over,
  }
  tables.games.push(row)
  return row
}
const RETRO = 1130
for (let i = 0; i < RETRO; i++) {
  const played = chance(0.3), scraped = chance(0.7)
  const g = game(i, {
    release_year: chance(0.9) ? int(1986, 2012) : null, developer: chance(0.8) ? pick(['Nordlys Interactive', 'Fjordworks', 'Pixel Harbour']) : null,
    publisher: chance(0.8) ? pick(['Tide & Timber', 'Granite Arcade']) : null, genres: chance(0.9) ? [pick(['Action', 'Platform', 'Racing', 'Puzzle'])] : [],
    series_name: chance(0.2) ? pick(['Star Courier', 'Pixel Fjord']) : null, players: pick(['1', '1-2', null]), modes: chance(0.4) ? ['Single player'] : null,
    play_status: played ? pick(['playing', 'completed', 'dropped']) : pick(['backlog', 'backlog', 'wishlist', 'hidden']),
    rating: chance(0.25) ? int(3, 10) : null, tier: chance(0.1) ? pick(['S', 'A', 'B']) : null, is_coop: chance(0.08), coop_notes: chance(0.03) ? 'Split screen' : null, is_iconic: chance(0.06),
    needs_review: chance(0.03), age_rating: chance(0.4) ? pick(['E', 'T', '12']) : null,
    // The long texts: most games have a description, some the others; a few edge shapes below.
    description: chance(0.9) ? prose(int(60, 200)) : null, storyline: chance(0.15) ? prose(int(30, 120)) : null,
    play_notes: chance(0.06) ? prose(int(5, 40)) : null, game_log: chance(0.03) ? prose(int(20, 150)) : null,
    primary_cover_url: scraped ? `${STORE}/${uuid('9a3e', i)}/box-2D-x.jpg` : null, screenshot_url: scraped && chance(0.6) ? `${STORE}/${uuid('9a3e', i)}/ss-x.png` : null,
    media: scraped ? { 'box-2D': `${STORE}/${uuid('9a3e', i)}/box-2D-x.jpg`, ...(chance(0.5) ? { fanart: `${STORE}/${uuid('9a3e', i)}/fanart-x.jpg` } : {}), ...(chance(0.5) ? { ss: `${STORE}/${uuid('9a3e', i)}/ss-x.png` } : {}) } : {},
    ss_jeu_id: scraped ? String(int(1, 99999)) : null, ss_scraped_at: scraped ? iso(int(1, 80)) : null,
    esde_playcount: played ? int(1, 40) : null, esde_playtime_seconds: played ? int(600, 200000) : null, esde_last_played: played ? iso(int(1, 600)) : null,
    started_at: played ? iso(int(100, 700)) : null, finished_at: null, synced_at: iso(int(1, 20)),
    ...(chance(0.5) ? { igdb_id: 1000 + i, igdb_slug: `game-${i}`, igdb_url: `https://www.igdb.com/games/game-${i}`, igdb_match: 'exact', igdb_fetched_at: iso(9), igdb_total_rating: 50 + rnd() * 45, igdb_total_count: int(5, 500), ttb_main_seconds: int(2, 40) * 3600, ttb_extra_seconds: chance(0.5) ? int(4, 60) * 3600 : null } : {}),
  })
  if (g.play_status === 'completed') g.finished_at = g.esde_last_played
  for (let v = 0, copies = chance(0.06) ? 2 : chance(0.02) ? 0 : 1; v < copies; v++) {
    tables.game_platforms.push({
      ...basePlatform, id: uuid('9b7f', tables.game_platforms.length), user_id: OWNER.id, game_id: g.id, system: v ? pick(SYSTEMS) : SYSTEMS[i % SYSTEMS.length], is_primary_variant: v === 0,
      external_ref: null, external_source: 'esde', cover_url: chance(0.3) ? `${STORE}/covers/${i}-${v}.webp` : null, rating: scraped ? int(40, 98) : null,
      esde_system: 'ps2', esde_path: `./Game ${i}.chd`, esde_playcount: v ? null : g.esde_playcount, esde_playtime_seconds: v ? null : g.esde_playtime_seconds, esde_last_played: v ? null : g.esde_last_played,
      esde_source_hash: 'f'.repeat(64), esde_source: { game: '<game/>', context: {} },
      esde_rom_hashes: { size: 524288, crc32: 'a'.repeat(8), md5: 'b'.repeat(32), sha1: 'c'.repeat(40) },
      esde_assets: chance(0.3) ? { [`covers/Game ${i}.png`]: { category: 'covers', sha256: 'a'.repeat(64), size: int(20000, 900000), mime: 'image/png', url: `${STORE}/esde/${i}.png` } } : {},
      created_at: g.created_at, updated_at: g.updated_at,
    })
  }
}
// Edge shapes of a long text: the list must say "none" for each, as the full row does.
Object.assign(tables.games[0], { description: '', storyline: '   ', play_notes: null, game_log: null })
Object.assign(tables.games[1], { description: 'Ærlig talt: a text that starts with a letter of two bytes.', play_notes: 'One line.', storyline: null, game_log: 'Day 1: started.' })
Object.assign(tables.games[2], { description: null, storyline: 'Only a storyline.', play_notes: null, game_log: null })
// A pair for the merge preview: both with notes and a log, one without a description.
Object.assign(tables.games[3], { title: 'Echo Valley', description: prose(80), storyline: null, play_notes: 'Kept notes.', game_log: 'Kept log.', play_status: 'backlog' })
Object.assign(tables.games[4], { title: 'Echo Valley', description: null, storyline: prose(40), play_notes: 'Other notes.', game_log: 'Other log.', play_status: 'playing' })
tables.games.filter(g => g.play_status !== 'hidden').slice(10, 22).forEach((g, i) => { g.play_order = i + 1 })
const STEAM = 450
for (let i = 0; i < STEAM; i++) {
  const appid = 900000 + i
  game(5000 + i, { library: 'steam', external_source: 'steam', external_ref: String(appid), play_seconds: chance(0.5) ? int(600, 500000) : 0, last_played_at: chance(0.5) ? iso(int(1, 900)) : null, play_notes: chance(0.05) ? 'A note.' : null })
  if (chance(0.7)) tables.steam_apps.push({ appid, type: chance(0.9) ? 'game' : 'dlc', name: `App ${appid}` })
}
for (let i = 0; i < 40; i++) game(7000 + i, { library: 'playstation', external_source: 'psn', external_ref: `CUSA${10000 + i}_00`, play_seconds: int(600, 300000), last_played_at: iso(int(1, 700)), provider_kind: chance(0.9) ? 'ps5_native_game' : 'ps4_videoservice_web_app' })
const store = new Store({ tables, relations: RELATIONS, ownerId: OWNER.id, defaults: DEFAULTS })
const byId = new Map(tables.games.map(g => [g.id, g]))

// ── The backend: every request recorded, with how many were in flight when it was asked ────────────────────────
let asked = [], inFlight = 0, refuse = null, hold = 0
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const req = { method: init.method || 'GET', table: url.pathname.replace('/rest/v1/', ''), select: url.searchParams.get('select') ?? '', url, others: inFlight }
  asked.push(req)
  inFlight++
  try {
    if (hold) await new Promise(r => setTimeout(r, hold))
    const no = refuse?.(req)
    if (no) return new Response(JSON.stringify(no), { status: 400, headers: { 'content-type': 'application/json' } })
    const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
    const res = handleRest(store, { method: req.method, url, headers, body: init.body ? JSON.parse(init.body) : null }, {})
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers })
  } finally { inFlight-- }
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })

const load = Module._load
Module._load = function (request, parent, isMain) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase }
  if (/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: OWNER.id }) }
  // The Analytics tabs' own derivations (hooks around pure functions): run as plain functions.
  if (request === 'react' && /tgAnalyticsData\.ts$/.test(parent?.filename ?? '')) return { useMemo: f => f() }
  return load.call(this, request, parent, isMain)
}
const api = require('../src/features/games/api/gamesApi.ts')
const reads = require('../src/features/games/api/gameReadsApi.ts')
const steam = require('../src/features/games/api/steamApi.ts')
const C = require('../src/features/games/api/gameColumns.ts')
const { hasText, LONG_TEXTS } = require('../src/features/games/types.ts')
const M = require('../src/features/games/test-game/testGameModel.ts')
const D = require('../src/features/games/test-game/components/tgAnalyticsData.ts')
const AM = require('../src/features/games/test-game/components/tgAnalyticsModel.ts')
const H = require('../src/features/games/test-game/components/tgAnalyticsHealth.ts')
const { findDuplicates } = require('../src/features/games/test-game/tgDuplicates.ts')
const I = require('../src/features/games/test-game/components/igdb/tgIgdbModel.ts')
const { planMerge } = require('../src/features/games/test-game/tgMergeModel.ts')
const F = require('../src/features/games/test-game/components/tgMergeFormat.ts')
const { detailSections, platformVariants } = require('../src/features/games/test-game/components/tgDetailFieldsModel.ts')
const { patchGameData } = require('../src/features/games/api/gameCachePatch.ts')
const { QueryClient, QueryObserver } = require('@tanstack/react-query')
const T = require('../src/features/games/hooks/gameTexts.ts')
const { keepsQuery, mayKeep } = require('../src/shared/query/persistRules.ts')
const { countedGames } = require('../src/features/games/prefs/gamesPrefs.ts')
Module._load = load

const columns = r => r.select.replace(/\s/g, '').split(',')
/** A list request: columns by name, the long texts cut, nothing a list never reads. */
function narrow(r, what) {
  const cols = columns(r)
  check(`${what}: columns are named`, cols.length > 20 && !cols.includes('*'), r.select)
  for (const t of LONG) check(`${what}: ${t} is asked for as its first character only`, cols.includes(`${t}::char`) && !cols.includes(t), r.select)
  for (const t of OWN) check(`${what}: ${t} is asked for whole (the owner's own words)`, cols.includes(t) && !cols.some(c => c.startsWith(`${t}::`)), r.select)
  for (const c of ['user_id', 'provider_data', 'igdb_data']) check(`${what}: never ${c}`, !cols.includes(c))
}
/** The long texts out of anything (rows inside lists, maps, results), so two results can be compared. */
const plain = v => JSON.parse(JSON.stringify(v, (k, x) => (LONG.includes(k) ? undefined : x instanceof Map ? [...x.entries()] : x instanceof Set ? [...x] : x)))

async function main() {
  // ── The library's reads ──────────────────────────────────────────────────────────────────────────────────────
  const retro = await reads.fetchAllGames()
  const gameReads = asked.filter(r => r.table === 'games'), platformReads = asked.filter(r => r.table === 'game_platforms')
  check('the retro library arrives whole, over two pages', retro.length === RETRO && gameReads.length === 2 && platformReads.length === 2)
  gameReads.forEach((r, i) => narrow(r, `retro, page ${i + 1}`))
  for (const r of platformReads) {
    check('the platform rows: columns are named', !columns(r).includes('*') && columns(r).length > 20)
    for (const c of ['user_id', 'esde_source', 'esde_source_hash', 'esde_rom_hashes']) check(`the platform rows: never ${c}`, !columns(r).includes(c))
  }
  asked = []
  const steamRows = await reads.fetchLibraryGames('steam'), psnRows = await reads.fetchLibraryGames('playstation')
  check('Steam and PlayStation arrive whole', steamRows.length === STEAM && psnRows.length === 40 && asked.length === 2)
  asked.forEach(r => narrow(r, `the ${r.url.searchParams.get('library')} library`))
  asked = []
  const queue = await reads.fetchPlayQueue()
  check('the queue arrives in its order', queue.length === 12 && queue.every((g, i) => g.play_order === i + 1))
  narrow(asked[0], 'the play queue')
  check('notes and logs arrive whole', [...retro, ...steamRows].filter(g => byId.get(g.id).play_notes || byId.get(g.id).game_log).length > 20 && [...retro, ...steamRows, ...queue].every(g => OWN.every(t => g[t] === byId.get(g.id)[t])))
  check('nothing of a text but its first character arrives', [...retro, ...steamRows, ...psnRows, ...queue].every(g => LONG.every(t => g[t] == null || g[t].length === 1)))
  check('nothing a list never reads arrives', [...retro, ...queue].every(g => !('user_id' in g) && !('provider_data' in g) && g.platforms.every(p => !('esde_source' in p) && !('esde_source_hash' in p) && !('esde_rom_hashes' in p) && !('user_id' in p))))

  // Every column named is one the database has (a wrong name would refuse the whole library).
  const sql = fs.readdirSync(path.join(root, 'supabase/migrations')).sort().map(f => fs.readFileSync(path.join(root, 'supabase/migrations', f), 'utf8')).join('\n').replace(/--.*$/gm, '')
  for (const [table, list] of [['games', C.GAME_LIST_COLUMNS], ['game_platforms', C.PLATFORM_LIST_COLUMNS]]) {
    const created = new RegExp(`create table (?:if not exists )?(?:public\\.)?${table}\\s*\\(([\\s\\S]*?)\\n\\);`, 'i').exec(sql)?.[1] ?? ''
    const added = [...sql.matchAll(new RegExp(`alter table (?:if exists )?(?:only )?(?:public\\.)?${table}\\b([\\s\\S]*?);`, 'gi'))].map(m => m[1]).join('\n')
    for (const c of list.split(', ').map(C.columnName)) {
      check(`${table}.${c} exists`, new RegExp(`^\\s*${c}\\s+\\w`, 'mi').test(created) || new RegExp(`add column (?:if not exists )?${c}\\s`, 'i').test(added))
    }
  }

  // ── A narrow row is the full row minus the words ─────────────────────────────────────────────────────────────
  const fullOf = g => ({ ...g, ...Object.fromEntries(LONG.map(t => [t, byId.get(g.id)[t]])) })
  for (const g of [...retro, ...steamRows, ...psnRows]) {
    const stored = byId.get(g.id)
    for (const c of Object.keys(g)) if (c !== 'platforms' && !LONG.includes(c)) assert.deepStrictEqual(g[c], stored[c], `${c} of ${g.title}`)
    for (const t of LONG) assert.equal(hasText(g[t]), !!stored[t]?.trim(), `whether ${g.title} has a ${t}`)
  }
  n += 2
  const edge = id => retro.find(g => g.id === id)
  same([hasText(edge(tables.games[0].id).description), hasText(edge(tables.games[0].id).storyline)], [false, false], 'an empty and a blank text read as none')
  same(edge(tables.games[1].id).description, 'Æ', 'a first letter of two bytes arrives whole')
  check('the "No description" filter picks the same games', retro.filter(g => !g.description?.trim()).length === tables.games.filter(g => g.library === 'retro' && !g.description?.trim()).length)

  // ── Everything a list builds is the same from both ───────────────────────────────────────────────────────────
  const types = await steam.fetchSteamAppTypes(steamRows.map(g => Number(g.external_ref)))
  const narrowLib = M.deriveGames([...retro, ...steamRows, ...psnRows], types)
  const fullLib = M.deriveGames([...retro, ...steamRows, ...psnRows].map(fullOf), types)
  const both = (name, f) => same(plain(f(narrowLib)), plain(f(fullLib)), name)
  both('the derived rows (platform, hidden, not a game)', gs => gs)
  for (const sort of Object.keys(M.SORT_LABEL)) both(`sorted by ${sort}`, gs => M.sortGames(gs, sort).map(g => g.id))
  const word = tables.games.find(g => g.library === 'retro' && g.description && g.description.includes('orchard'))
  check('the library has a word that only descriptions hold', !!word && !tables.games.some(g => g.title.toLowerCase().includes('orchard')))
  for (const search of ['', 'star', 'pixel fjord 1', 'ps2', 'racing', 'orchard', 'zzz']) {
    for (const [section, platform] of [['library', 'all'], ['library', 'ps2'], ['library', 'steam'], ['wishlist', 'all'], ['completed', 'all'], ['queue', 'all']]) {
      both(`${section}/${platform}, search "${search}"`, gs => {
        const scope = M.scopeGames(M.sortGames(gs, 'recent'), { section, platform, scopePlatform: 'all', search, genres: [], studios: [], ids: null })
        return { ids: scope.map(g => g.id), counts: M.statusCounts(scope), genres: M.foldGenres(scope), studios: M.studioOptions(scope), playing: M.applyStatus(scope, ['playing', 'hidden']).map(g => g.id) }
      })
    }
  }
  check('search never matched a description', M.scopeGames(narrowLib, { section: 'library', platform: 'all', scopePlatform: 'all', search: 'orchard', genres: [], studios: [], ids: null }).length === 0)
  both('platform counts and groups', gs => ({ counts: M.platformCounts(gs), groups: M.platformGroups(M.platformCounts(gs)) }))
  both('the queue and its ranks', gs => ({ order: M.queueOrder(gs).map(g => g.id), ranks: M.queueRanks(gs), forecast: M.queueForecast?.(gs) ?? null }))
  both('Needs review', gs => M.needsReviewList(countedGames(gs, [])).map(x => ({ id: x.game.id, reasons: x.reasons, cover: x.cover })))
  both('covers, heroes and screenshot strips', gs => gs.map(g => [M.coverCandidates(g), M.heroCandidates(g), M.sceneImages(g), M.cardMeta(g, 'recent', m => `${m}m`), M.subtitleParts(g)]))
  both('series', gs => gs.filter(g => g.series_name).slice(0, 40).map(g => M.seriesSiblings(gs, g)))
  both('Duplicates', gs => findDuplicates(gs))
  both('IGDB: scopes, coverage, candidates', gs => ({ scopes: I.igdbScopes(gs), coverage: I.igdbCoverage(gs), candidates: I.igdbCandidates(gs).length, counts: I.igdbFilterCounts(gs, {}) }))

  // Analytics: every tab, in three windows and each library.
  const today = new Date(2026, 11, 24).getTime()
  for (const period of ['all', '12m', '30d']) {
    for (const library of ['all', 'retro', 'steam', 'playstation']) {
      both(`Analytics, ${period} / ${library}`, gs => {
        const b = D.useTgAnalyticsBase(gs, period, library, today)
        return { counts: D.useLibraryCounts(gs), overview: D.useOverviewData(b), play: D.usePlayData(b), collection: D.useCollectionData(b), health: D.useHealthData(b) }
      })
    }
  }
  const health = H.coverage(AM.libraryGames(narrowLib, 'all')).fields.find(f => f.key === 'description')
  same([health.filled, health.total], [tables.games.filter(g => g.library === 'retro' && g.play_status !== 'hidden' && g.description?.trim()).length, tables.games.filter(g => g.library === 'retro' && g.play_status !== 'hidden').length],
    'Data health counts the described games from the first characters')

  // ── An opened game: one small read brings the words ──────────────────────────────────────────────────────────
  asked = []
  const g1 = tables.games[1]
  const texts = await api.fetchGameTexts(g1.id)
  same(texts, Object.fromEntries(LONG.map(t => [t, g1[t]])), 'the opened game\'s texts, whole')
  check('…one request, for that game and these columns only', asked.length === 1 && asked[0].table === 'games' && asked[0].select.replace(/\s/g, '') === ['id', ...LONG].join(',') && asked[0].url.searchParams.get('id') === `eq.${g1.id}`, asked[0].select)
  same(await api.fetchGameTexts(tables.games[0].id), { description: '', storyline: '   ' }, 'a game without words: its stored values as they are')
  same(await api.fetchGameTexts(uuid('9a3e', 999999)), { description: null, storyline: null }, 'a game deleted meanwhile: none, no error')
  same([...LONG_TEXTS], LONG, 'the two long texts')
  const opened = async g => ({ ...g, ...(await api.fetchGameTexts(g.id)) })
  const tg = id => narrowLib.find(g => g.id === id), tgFull = id => fullLib.find(g => g.id === id)
  // The detail's record.
  for (const row of [tables.games[1], tables.games[2], tables.games[3]]) {
    const o = await opened(tg(row.id))
    same(detailSections(tg(row.id)), detailSections(tgFull(row.id)), `the detail's sections of ${row.title} (its game log is the row's own)`)
    same(platformVariants(tg(row.id)), platformVariants(tgFull(row.id)), '…and its platform cards')
    same([o.description, o.storyline, o.play_notes], [row.description, row.storyline, row.play_notes], '…with its description, storyline and notes')
  }
  // The merge preview: both copies' texts read first.
  const [keep, drop] = [await opened(tg(tables.games[3].id)), await opened(tg(tables.games[4].id))]
  const plan = planMerge(keep, drop), planFull = planMerge(tgFull(tables.games[3].id), tgFull(tables.games[4].id))
  same(plan, planFull, 'the merge plan is the same from the rows plus their texts')
  check('…and joins both notes and both logs', plan.merged.play_notes === 'Kept notes.\n\n— From the merged copy —\nOther notes.' && plan.merged.game_log.endsWith('Other log.') && plan.merged.storyline === drop.storyline)
  same(F.compareRows(keep, drop, F.mergedGame(keep, drop, plan.merged)), F.compareRows(tgFull(keep.id), tgFull(drop.id), F.mergedGame(tgFull(keep.id), tgFull(drop.id), planFull.merged)), 'the comparison table is the same')
  check('…and shows the description and the notes', F.compareRows(keep, drop, F.mergedGame(keep, drop, plan.merged)).some(r => r.label === 'Notes' && r.keep === 'Kept notes.'))

  // ── The texts are read ahead: the games on screen in one request, a pressed card by itself ───────────────────
  {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    same(await T.readGameTextsAhead(qc, retro.slice(0, 40)), 0, 'no page watches the store: nothing is read ahead')
    const unwatch = new QueryObserver(qc, T.aheadStoreQuery(qc)).subscribe(() => {}) // as the page does: the store is dropped unwatched
    // Every write the query cache hears of makes the device's kept copy save itself (persist.ts): reading ahead must make none.
    let heard = 0
    const deaf = qc.getQueryCache().subscribe(e => { if (e.type === 'removed' || (e.type === 'updated' && e.action.type === 'success')) heard++ })
    const some = retro.filter(g => g.play_status !== 'hidden')
    const withText = some.filter(T.hasAnyText).slice(0, 12), without = some.filter(g => !T.hasAnyText(g)).slice(0, 5)
    check('the library has games with and without long texts', withText.length === 12 && without.length === 5)
    asked = []
    same(await T.readGameTextsAhead(qc, without), 0, 'games without long texts: nothing to read ahead')
    check('…and nothing is asked', asked.length === 0)
    T.startGameTexts(qc, without[0])
    check('…nor when one of them is pressed', asked.length === 0 && qc.getQueryCache().find({ queryKey: [...T.TEXTS_QK, without[0].id] }) === undefined)
    same(await T.readGameTextsAhead(qc, [...without, ...withText]), 12, 'the games on screen: the twelve with a text are asked for')
    check('…in one request, by id, for the text columns only', asked.length === 1 && asked[0].table === 'games' && asked[0].select.replace(/\s/g, '') === ['id', ...LONG].join(',')
      && asked[0].url.searchParams.get('id') === `in.(${withText.map(g => g.id).join(',')})`, asked[0]?.url.search)
    for (const g of withText) same(T.aheadTexts(qc, g)?.texts, await api.fetchGameTexts(g.id), `read ahead: the same texts as the game's own read (${g.title})`)
    same([...(await api.fetchGameTextsFor(withText.map(g => g.id))).entries()].sort(), (await Promise.all(withText.map(async g => [g.id, await api.fetchGameTexts(g.id)]))).sort(), 'the batched read answers each game as its single read does')
    same((await api.fetchGameTextsFor([])).size, 0, 'no ids: no request, no texts')
    same([...(await api.fetchGameTextsFor([uuid('9a3e', 999999), withText[0].id])).keys()], [withText[0].id], 'a game that is gone is not in the answer')
    same(heard, 0, 'reading ahead is no write the query cache hears of (the kept copy is not saved again for it)')
    deaf()
    asked = []
    same(await T.readGameTextsAhead(qc, withText), 0, 'read ahead once: the same screen asks nothing again')
    T.startGameTexts(qc, withText[0])
    check('…and a press on one of them asks nothing', asked.length === 0)
    // A row that changed since (its updated_at moved, or a text was added) no longer owns what was read for it.
    check('a changed row does not get the old texts', T.aheadTexts(qc, withText[1]) !== null && T.aheadTexts(qc, { ...withText[1], updated_at: iso(0) }) === null
      && T.aheadTexts(qc, { ...withText[2], description: hasText(withText[2].description) ? null : 'D' }) === null)
    T.forgetAhead(qc, withText[3].id)
    check('an edited game\'s read-ahead is dropped, the others stay', T.aheadTexts(qc, withText[3]) === null && T.aheadTexts(qc, withText[4]) !== null)
    check('more than a screen: at most thirty in one request', T.AHEAD_MAX === 30 && await T.readGameTextsAhead(qc, some.filter(T.hasAnyText).slice(12, 80)) === 30 && asked.at(-1).url.searchParams.get('id').split(',').length === 30)
    // Never on the device: the store's entry is one the kept copy leaves out.
    same(qc.getQueryCache().find({ queryKey: T.AHEAD_QK })?.gcTime, 0, 'the read-ahead store is dropped the moment nothing watches it')
    check('…and neither it nor an opened game\'s texts are ever written to the device\'s kept copy', keepsQuery({ queryKey: T.AHEAD_QK, status: 'success', dataUpdatedAt: Date.now(), gcTime: 86_400_000 }, Date.now()) === false
      && keepsQuery({ queryKey: T.gameTextsQuery('x').queryKey, status: 'success', dataUpdatedAt: Date.now(), gcTime: 86_400_000 }, Date.now()) === false
      && keepsQuery({ queryKey: ['games', 'all'], status: 'success', dataUpdatedAt: Date.now(), gcTime: 86_400_000 }, Date.now()) === true)
    check('…so opening a game does not make the copy save itself', mayKeep({ queryKey: T.gameTextsQuery('x').queryKey, gcTime: 86_400_000 }) === false && mayKeep({ queryKey: T.AHEAD_QK, gcTime: 0 }) === false)
    // A press on a card not read ahead: its own read starts, and answers the opened game.
    const cold = some.filter(T.hasAnyText)[100]
    asked = []
    T.startGameTexts(qc, cold)
    await new Promise(r => setTimeout(r, 20))
    check('a pressed card starts its own read', asked.length === 1 && asked[0].url.searchParams.get('id') === `eq.${cold.id}`)
    same(qc.getQueryData([...T.TEXTS_QK, cold.id]), await api.fetchGameTexts(cold.id), '…whose answer is the opened game\'s texts')
    // A read ahead that fails: nothing kept, no error raised — and the game's own read still answers.
    const later = some.filter(T.hasAnyText).slice(110, 115)
    refuse = r => (/^in\./.test(r.url.searchParams.get('id') ?? '') ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)
    same(await T.readGameTextsAhead(qc, later), 5, 'a failed read ahead is asked for…')
    check('…keeps nothing and raises nothing', later.every(g => T.aheadTexts(qc, g) === null))
    same(await qc.fetchQuery(T.gameTextsQuery(later[0].id)), Object.fromEntries(LONG.map(t => [t, byId.get(later[0].id)[t]])), '…and the game\'s own read answers all the same')
    refuse = null
    same(await T.readGameTextsAhead(qc, later), 4, 'the next quiet moment asks again for those not opened meanwhile')
    unwatch()
    await new Promise(r => setTimeout(r, 20))
    check('unwatched (the page left), the store is gone', qc.getQueryData(T.AHEAD_QK) === undefined)
    qc.clear()
  }

  // ── An edit keeps a list row's shape ─────────────────────────────────────────────────────────────────────────
  const edited = patchGameData(retro, g1.id, { play_notes: 'New notes.', rating: 7 })
  same(Object.keys(edited.find(g => g.id === g1.id)).sort(), Object.keys(retro[0]).sort(), 'an edited row has a read row\'s columns')
  check('…and still says it has notes', hasText(edited.find(g => g.id === g1.id).play_notes))
  same(edited.find(g => g.id === g1.id).play_notes, 'New notes.', '…and holds the notes as typed')
  same(C.textsPatch({ description: 'New.', rating: 7 }), { description: 'New.' }, 'the part of an edit that is a long text')
  same([C.textsPatch({ description: null }), C.textsPatch({ rating: 7 }), C.textsPatch({ play_notes: 'x', game_log: 'y' })], [{ description: null }, null, null], '…a cleared text is one; a rating, notes or a log are none (they are the row\'s own columns)')
  same(C.textsOf({ description: 'A', storyline: undefined, play_notes: 'n' }), { description: 'A', storyline: null }, 'texts are read as text or none')
  // What a screen is told: the row decides first, so a text that is gone never comes back from the cache.
  const old = { description: 'An old description.', storyline: null }
  same(T.openedTexts({ has: false, data: old, isError: false, failureCount: 0 }), { texts: { description: null, storyline: null }, ready: true, failed: false }, 'a row without long texts: none, at once — also when an earlier read left some in the cache (a scrape undone)')
  same(T.openedTexts({ has: true, data: old, isError: false, failureCount: 0 }), { texts: old, ready: true, failed: false }, 'a row with a text and its read: the words')
  same(T.openedTexts({ has: true, data: undefined, isError: false, failureCount: 0 }), { texts: { description: null, storyline: null }, ready: false, failed: false }, '…still being read: waiting')
  same([T.openedTexts({ has: true, data: undefined, isError: false, failureCount: 1 }).failed, T.openedTexts({ has: true, data: undefined, isError: true, failureCount: 2 }).failed], [true, true], '…a failed try is said at once, and after the last')

  // ── The pages of a long list go out together once its size is known ──────────────────────────────────────────
  hold = 15
  const pages = async (last) => { asked = []; const rows = await reads.fetchAllGames(last); return { rows, games: asked.filter(r => r.table === 'games'), platforms: asked.filter(r => r.table === 'game_platforms') } }
  const first = await pages(undefined)
  const offsets = rs => rs.map(r => Number(r.url.searchParams.get('offset')))
  same([offsets(first.games), offsets(first.platforms)], [[0, 1000], [0, 1000]], 'a first read asks page by page')
  check('…the second page after the first has answered', first.games[1].others <= 1 && first.platforms[1].others <= 1)
  const again = await pages(retro)
  same([offsets(again.games).sort((a, b) => a - b), offsets(again.platforms).sort((a, b) => a - b)], [[0, 1000], [0, 1000]], 'a later read asks the same pages')
  check('…all four before any has answered', again.games.concat(again.platforms).every((r, i) => r.others === i) && asked.length === 4)
  same(again.rows, retro, '…and brings the same rows in the same order')
  // The list grew past what the last read knew, or shrank below it.
  same((await pages(retro.slice(0, 400))).rows, retro, 'a list that grew is still read whole (page by page from where the known size ends)')
  const grew = await pages(Array.from({ length: 2500 }, () => retro[0]))
  same([grew.rows.length, new Set(grew.rows.map(g => g.id)).size, offsets(grew.games).sort((a, b) => a - b)], [RETRO, RETRO, [0, 1000, 2000]], 'a list that shrank: the short page ends the read, nothing twice')
  asked = []
  same((await reads.fetchLibraryGames('steam', steamRows)).map(g => g.id), steamRows.map(g => g.id), 'a library under one page is one request either way')
  check('…one', asked.length === 1)
  // Steam's store types: the chunks of 200 ids together.
  asked = []
  const ids = steamRows.map(g => Number(g.external_ref))
  const typesAgain = await steam.fetchSteamAppTypes(ids)
  check('Steam\'s type chunks go out together', asked.length === 3 && asked.every((r, i) => r.others === i))
  same([typesAgain.size, [...typesAgain.entries()].sort()], [tables.steam_apps.length, tables.steam_apps.map(a => [a.appid, a.type]).sort()], '…and every type arrives')
  hold = 0

  // ── Before a migration, and a database that refuses the cut ──────────────────────────────────────────────────
  const missing = col => ({ code: '42703', message: `column games.${col} does not exist` })
  refuse = r => (r.table === 'games' && columns(r).includes('igdb_id') ? missing('igdb_id') : null)
  asked = []
  const before121 = await reads.fetchLibraryGames('playstation')
  check('before 121: the read is asked again without the IGDB columns, still narrow', before121.length === 40 && asked.length === 2 && !columns(asked[1]).some(c => /^(igdb_|ttb_)/.test(c)) && columns(asked[1]).includes('description::char') && !columns(asked[1]).includes('*'))
  refuse = r => (r.table === 'games' && r.url.searchParams.has('library') ? missing('library') : null)
  asked = []
  const before096 = await reads.fetchAllGames()
  check('before 096: every row, unscoped', before096.length === tables.games.length && asked.some(r => r.table === 'games' && r.select === '*' && !r.url.searchParams.has('library')))
  refuse = r => (r.select.includes('::char') ? { code: 'PGRST100', message: 'failed to parse select parameter' } : null)
  asked = []
  const whole = await reads.fetchLibraryGames('playstation')
  const retry = asked[1]
  check('a database that refuses the cut: the same columns with the texts whole', whole.length === 40 && asked.length === 2 && !retry.select.includes('::') && !columns(retry).includes('*') && LONG.every(t => columns(retry).includes(t)))
  same(columns(retry), C.GAME_LIST_COLUMNS.split(', ').map(C.columnName), '…exactly the list\'s columns')
  refuse = r => (r.table === 'games' ? { code: '42501', message: 'permission denied' } : null)
  await assert.rejects(reads.fetchLibraryGames('playstation').then(rows => { if (!rows.length) throw new Error('empty') }), 'another refusal is an error, not an empty library'); n++
  refuse = null

  // ── Nothing in the app asks for the long texts of a list again ───────────────────────────────────────────────
  const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : [])
  const files = walk('src')
  const lists = files.filter(f => /GAME_LIST_COLUMNS\s*=/.test(code(f)))
  same(lists, ['src/features/games/api/gameColumns.ts'], 'the list\'s columns are written once')
  const columnsFile = code('src/features/games/api/gameColumns.ts')
  check('…with a type that names every column of a row', /const GAME: Columns<Omit<Game, 'platforms'>> = \{/.test(columnsFile) && /const PLATFORM: Columns<GamePlatform> = \{/.test(columnsFile) && /type Columns<T> = \{ \[K in keyof T\]-\?: true \}/.test(columnsFile))
  check('…and the long texts cut', /LONG\.has\(c\) \? `\$\{c\}\$\{TEXT_START_CAST\}` : c/.test(columnsFile))
  const types_ = code('src/features/games/types.ts')
  for (const t of LONG) check(`a list row's ${t} is typed as a start, not text`, new RegExp(`\\n  ${t}:\\s+TextStart \\| null`).test(types_))
  for (const t of OWN) check(`a list row's ${t} is text (the owner's own words)`, new RegExp(`\\n  ${t}:\\s+string \\| null`).test(types_))
  const wholeRows = files.filter(f => /from\(['"]games['"]\)\s*\.select\(\s*(?:\)|['"`]\s*\*)/.test(code(f)))
  // gameMerge.ts: a merge shows and compares the copies' whole rows, so it reads those few by id — never a list.
  same(wholeRows, ['src/features/games/api/gameMerge.ts', 'src/features/games/api/gamesApi.ts'], 'only the record popup\'s one-row read (and a create\'s own answer) and a merge\'s copies take whole rows')
  check('…and a merge reads the copies it was given, by id', /from\('games'\)\.select\('\*'\)\.in\('id', chunk\)/.test(code('src/features/games/api/gameMerge.ts')))
  check('…and that read is of one game', /from\('games'\)\.select\('\*'\)\.eq\('id', id\)\.maybeSingle\(\)/.test(code('src/features/games/api/gamesApi.ts')))
  // The game's popup opens from any page by an id: it reads that one game there, and never asks for the library's lists.
  const openedSrc = code('src/features/games/popup/useOpenedGame.ts')
  check('the popup reads one game by its id away from the Games page, and nothing on it (the library has the row)', /useGameDetail\(onPage && row \? null : id\)/.test(openedSrc))
  check('…and takes the lists only as they are at hand: no list request', /useTestGameLibrary\(false\)/.test(openedSrc) && !/\bfetch\w*\(|useAllGames|useLibraryGames/.test(openedSrc)
    && ['useAllGames(live)', "useLibraryGames('steam', live)", "useLibraryGames('playstation', live)", 'enabled: live && steamIds.length > 0'].every(x => code('src/features/games/test-game/useTestGameLibrary.ts').includes(x)))
  // Home, Daily, the Diary and the plan popup read the library through the reads module: their first download
  // holds no write of the Games page (and the page's own api stays inside the page's code).
  for (const f of ['src/features/home/components/GamesHomeWidget.tsx', 'src/features/daily/components/summary/GamesCard.tsx', 'src/features/diary/hooks/useDiaryDay.ts', 'src/features/diary/diaryDayReads.ts', 'src/shared/components/plan-modal/DetailsSection.tsx']) {
    check(`${f.split('/').pop()} reads through useGameLibrary`, /games\/hooks\/useGameLibrary'/.test(code(f)) && !/games\/hooks\/useGames'/.test(code(f)))
  }
  const outside = files.filter(f => !f.startsWith('src/features/games/') && /features\/games\/(?:hooks\/useGames|api\/gamesApi)'|\.\.\/games\/(?:hooks\/useGames|api\/gamesApi)'/.test(code(f)))
  same(outside, [], 'nothing outside the Games feature imports the page\'s hooks or api')
  for (const f of ['src/features/games/hooks/useGameLibrary.ts', 'src/features/games/api/gameReadsApi.ts', 'src/features/games/api/gameRows.ts', 'src/features/games/api/gameColumns.ts']) {
    check(`${f.split('/').pop()} does not bring the Games page's api`, !/from '\.\.?\/(?:api\/)?gamesApi'|from '\.\/useGames'/.test(code(f)))
  }
  console.log(`verify-games-reads: ${n} checks passed`)
}
main().catch(err => { console.error(err); process.exit(1) })
