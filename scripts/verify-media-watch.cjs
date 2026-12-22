#!/usr/bin/env node
/*
 * Verification — media-watch (media alerts, migration 218; owner 03.12.2026 — and 242's digital date, 22.12.2026).
 *
 * Loads the REAL supabase/functions/media-watch/index.ts (TypeScript stripped by sucrase) with a pretend Deno,
 * database and network, and checks:
 *   1. The pure parsing (<media-watch-parse>) on the shapes of TMDB's own reference examples (checked 03.12.2026,
 *      docs/integrations/tmdb.md): TV details (Game of Thrones, id 1399), movie videos / release_dates /
 *      watch/providers (Fight Club, id 550), /tv/changes — plus the hostile values each check exists for.
 *   2. The handler: the cron secret (constant time) and nothing else; the owner's account only; no TMDB token = nothing
 *      sent; TMDB only on its fixed host with the token in the header; batches of 25; the baseline, change-list and
 *      full passes; 429 Retry-After, one retry on a 5xx, a 401 stops the run; the call budget keeps what was done;
 *      no key or URL in an answer.
 *
 *   Run:  node scripts/verify-media-watch.cjs
 */
const fs = require('fs')
const path = require('path')
const { transform } = require('sucrase')

let passed = 0
let failed = 0
const check = (name, actual, expected) => {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}
let finished = false
process.on('exit', () => {
  if (!finished) { console.log('  ✗ the script ended before every check ran'); process.exitCode = 1 }
})

const SRC = fs.readFileSync(path.join(__dirname, '..', 'supabase/functions/media-watch/index.ts'), 'utf8')
const JS = transform(SRC.replace(/^import .*createClient.*$/m, ''), { transforms: ['typescript'] }).code
const PURE = ['TV_STATUSES', 'MAX_SEASON', 'MAX_EPISODE', 'MAX_TRAILERS', 'MAX_PROVIDERS', 'BATCH', 'tmdbIdOf', 'dayOf', 'trailerKeysOf', 'providerNameOf', 'norwayProvidersOf', 'norwayCinemaDayOf', 'norwayDigitalDayOf', 'tvItemOf', 'movieItemOf', 'changedIdsOf', 'changesWindowOf', 'retryAfterMsOf']

function load({ env, db, fetchImpl }) {
  let handler
  const Deno = { env: { get: k => env[k] }, serve: fn => { handler = fn } }
  const pure = new Function('Deno', 'createClient', 'fetch', `${JS}\n;return { ${PURE.join(', ')} }`)(Deno, () => db, fetchImpl)
  return { handler, ...pure }
}

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.TMDB-READ-SECRET-123456.c2lnbmF0dXJl'
const CRON = 'cron-secret-123456'
const OWNER = '00000000-0000-4000-8000-000000000001'
const ENV = { PUSH_CRON_SECRET: CRON, HEVY_USER_ID: OWNER, TMDB_READ_TOKEN: TOKEN, SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'SERVICE-SECRET-123456' }
const noFetch = async () => { throw new Error('no network in this check') }
const P = load({ env: ENV, db: {}, fetchImpl: noFetch })

// ── TMDB's reference examples (shapes as documented; long lists shortened) ──────────────────────────────────────────
// GET /3/tv/1399 — "Game of Thrones": ended, next_episode_to_air null, seasons 0 (Specials) … 8.
const GOT = {
  id: 1399, name: 'Game of Thrones', status: 'Ended', in_production: false, number_of_seasons: 8, number_of_episodes: 73,
  poster_path: '/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg',
  last_episode_to_air: { id: 1551830, name: 'The Iron Throne', vote_average: 4.809, vote_count: 241, air_date: '2019-05-19', episode_number: 6, production_code: '806', runtime: 80, season_number: 8, show_id: 1399, still_path: '/zBi2O5EJfgTS6Ae0HdAYLm9o2nf.jpg' },
  next_episode_to_air: null,
  seasons: [0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ air_date: n === 1 ? '2011-04-17' : '2012-04-01', episode_count: 10, id: 3624 + n, name: n ? `Season ${n}` : 'Specials', overview: '', poster_path: null, season_number: n, vote_average: 8 })),
}
// A running show: next_episode_to_air has the same episode shape as last_episode_to_air (TMDB's schema lists it as an
// object; its example show has ended, so the episode fields are those of the documented last_episode_to_air).
const RUNNING = {
  ...GOT, id: 95396, name: 'Severance', status: 'Returning Series', in_production: true, number_of_seasons: 3,
  seasons: [{ season_number: 1 }, { season_number: 2 }, { season_number: 3, air_date: null }],
  next_episode_to_air: { id: 5000001, name: 'Episode 1', air_date: '2027-03-14', episode_number: 1, production_code: '', runtime: null, season_number: 3, show_id: 95396, still_path: null },
}
// GET /3/movie/550/videos — TMDB's example video (official: false), plus our own variations.
const FIGHT_CLUB_VIDEO = { iso_639_1: 'en', iso_3166_1: 'US', name: 'Fight Club (1999) Trailer - Starring Brad Pitt, Edward Norton, Helena Bonham Carter', key: 'O-b2VfmmbyA', site: 'YouTube', size: 720, type: 'Trailer', official: false, published_at: '2016-03-05T02:03:14.000Z', id: '639d5326be6d88007f170f44' }
const video = (over) => ({ ...FIGHT_CLUB_VIDEO, official: true, ...over })
// GET /3/movie/550/release_dates — per country, each with release_dates [{certification, descriptors, iso_639_1, note, release_date, type}].
const rd = (type, release_date, note = '') => ({ certification: '', descriptors: [], iso_639_1: '', note, release_date, type })
// GET /3/movie/550/watch/providers — results keyed by country: link, flatrate / rent / buy / ads, each {logo_path, provider_id, provider_name, display_priority}.
const prov = (provider_name, display_priority, provider_id = 8) => ({ logo_path: '/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg', provider_id, provider_name, display_priority })

console.log('1 · the pure parsing, on TMDB\'s example shapes')
check('ids: positive whole numbers up to 2^31 − 1 only',
  [P.tmdbIdOf(1399), P.tmdbIdOf('550'), P.tmdbIdOf(0), P.tmdbIdOf(-5), P.tmdbIdOf(1.5), P.tmdbIdOf('1; drop table'), P.tmdbIdOf(2147483648), P.tmdbIdOf(null)],
  [1399, 550, null, null, null, null, null, null])
check('days: real calendar days 1900–2100, TMDB\'s date and the day part of its date-time',
  [P.dayOf('2019-05-19'), P.dayOf('2012-08-28T00:00:00.000Z'), P.dayOf('2026-02-29'), P.dayOf('2028-02-29'), P.dayOf('2026-13-01'), P.dayOf('1899-12-31'), P.dayOf(''), P.dayOf(20190519), P.dayOf('2019-05-19<script>')],
  ['2019-05-19', '2012-08-28', null, '2028-02-29', null, null, null, null, null])

check('TV, Game of Thrones (ended): status, 8 seasons (Specials not counted), no next episode, videos not asked = null',
  P.tvItemOf(1399, GOT),
  { media_type: 'tv', tmdb_id: 1399, tv_status: 'Ended', season_count: 8, next_season: null, next_episode: null, next_air_date: null, no_cinema_date: null, no_digital_date: null, trailer_keys: null, providers: null })
check('TV, a running show: the next episode gives the next season, episode and day; an announced season counts',
  P.tvItemOf(95396, { ...RUNNING, videos: { results: [video({ key: 'abcDEF12345', type: 'Teaser' })] } }),
  { media_type: 'tv', tmdb_id: 95396, tv_status: 'Returning Series', season_count: 3, next_season: 3, next_episode: 1, next_air_date: '2027-03-14', no_cinema_date: null, no_digital_date: null, trailer_keys: ['abcDEF12345'], providers: null })
check('TV: an unknown status, a next episode without a day or with bad numbers, no seasons list (number_of_seasons is used)',
  P.tvItemOf(7, { status: 'Rumoured<b>', number_of_seasons: 4, next_episode_to_air: { season_number: 5, episode_number: 1, air_date: '' } }),
  { media_type: 'tv', tmdb_id: 7, tv_status: null, season_count: 4, next_season: 5, next_episode: 1, next_air_date: null, no_cinema_date: null, no_digital_date: null, trailer_keys: null, providers: null })
check('TV: a next episode with a non-numeric season gives neither number',
  [P.tvItemOf(7, { next_episode_to_air: { season_number: '3', episode_number: 1, air_date: '2027-01-01' } }).next_season, P.tvItemOf(7, {}).season_count, P.tvItemOf(7, null).tv_status],
  [null, null, null])

check('videos: TMDB\'s own example (official: false) is left out',
  P.trailerKeysOf({ id: 550, results: [FIGHT_CLUB_VIDEO] }), [])
check('videos: official YouTube trailers and teasers only, newest first, each key once',
  P.trailerKeysOf({ results: [
    video({ key: 'OLDtrailer1', published_at: '2016-03-05T02:03:14.000Z' }),
    video({ key: 'NEWteaser_1', type: 'Teaser', published_at: '2026-11-30T10:00:00.000Z' }),
    video({ key: 'NEWteaser_1', type: 'Teaser', published_at: '2026-11-30T10:00:00.000Z' }),
    video({ key: 'clipclip123', type: 'Clip' }), video({ key: 'featurette1', type: 'Featurette' }),
    video({ key: 'vimeo123456', site: 'Vimeo' }), video({ key: 'unofficial1', official: undefined }),
    video({ key: 'short' }), video({ key: 'a'.repeat(21) }), video({ key: '"><img src=x>' }), video({ key: 'javascript:alert(1)' }),
  ] }),
  ['NEWteaser_1', 'OLDtrailer1'])
check('videos: at most 30 keys; a missing list is null (not answered), an empty one []',
  [P.trailerKeysOf({ results: Array.from({ length: 40 }, (_, i) => video({ key: `trailer${String(i).padStart(4, '0')}` })) }).length, P.trailerKeysOf(undefined), P.trailerKeysOf({ results: 'x' }), P.trailerKeysOf({ results: [] })],
  [30, null, null, []])

const FIGHT_CLUB_RELEASES = { id: 550, results: [
  { iso_3166_1: 'BG', release_dates: [rd(3, '2012-08-28T00:00:00.000Z')] },
  { iso_3166_1: 'NO', release_dates: [rd(1, '1999-09-10T00:00:00.000Z', 'Venice'), rd(4, '2000-06-01T00:00:00.000Z'), rd(3, '1999-11-26T00:00:00.000Z'), rd(3, '2019-11-26T00:00:00.000Z', 're-release')] },
] }
check('release dates: Norway\'s earliest type 3 (Theatrical) only — not Premiere (1), Digital (4) or another country',
  P.norwayCinemaDayOf(FIGHT_CLUB_RELEASES), '1999-11-26')
check('release dates: no Norwegian theatrical date, a bad date, no answer = null',
  [P.norwayCinemaDayOf({ results: [{ iso_3166_1: 'NO', release_dates: [rd(2, '2026-12-18T00:00:00.000Z'), rd(3, '2026-02-30T00:00:00.000Z'), rd('3', '2026-12-18T00:00:00.000Z')] }] }),
    P.norwayCinemaDayOf({ results: [{ iso_3166_1: 'SE', release_dates: [rd(3, '2026-12-18T00:00:00.000Z')] }] }), P.norwayCinemaDayOf(undefined)],
  [null, null, null])

// 242: the Norwegian digital day. TMDB's own example (…/reference/movie-release-dates, Fight Club 550, read 22.12.2026)
// has no type 4 in Norway's entry; France's has four (notes "VOD", "Prime Video", "Netflix", "Disney+"), in no date
// order, and 10 of the example's 68 entries carry no `note` at all.
const TMDB_EXAMPLE_NO = { iso_3166_1: 'NO', release_dates: [{ certification: '18', descriptors: [], iso_639_1: '', note: '', release_date: '1999-11-12T00:00:00.000Z', type: 3 }] }
const TMDB_EXAMPLE_FR = { iso_3166_1: 'FR', release_dates: [rd(3, '1999-11-10T00:00:00.000Z'), rd(3, '2019-05-15T00:00:00.000Z', 'Re-release'),
  rd(4, '2011-09-08T00:00:00.000Z', 'VOD'), rd(4, '2019-07-18T00:00:00.000Z', 'Prime Video'), rd(4, '2021-10-01T00:00:00.000Z', 'Netflix'), rd(4, '2021-12-31T00:00:00.000Z', 'Disney+'),
  rd(5, '2000-11-15T00:00:00.000Z', 'DVD'), rd(5, '2009-11-25T00:00:00.000Z', 'Blu-Ray')] }
const noOnly = (...dates) => ({ results: [{ iso_3166_1: 'NO', release_dates: dates }] })
const noNote = (type, release_date) => ({ certification: '', descriptors: [], iso_639_1: '', release_date, type })
check('digital date: Norway\'s earliest type 4 (Digital) only — not Theatrical (3), Premiere (1), Physical (5) or TV (6), never another country\'s',
  [P.norwayDigitalDayOf(FIGHT_CLUB_RELEASES), P.norwayDigitalDayOf({ id: 550, results: [TMDB_EXAMPLE_NO, TMDB_EXAMPLE_FR] }),
    P.norwayDigitalDayOf(noOnly(rd(3, '2026-12-18T00:00:00.000Z'), rd(1, '2026-11-01T00:00:00.000Z'), rd(5, '2027-03-01T00:00:00.000Z'), rd(6, '2027-04-01T00:00:00.000Z')))],
  ['2000-06-01', null, null])
check('digital date: several type 4 entries in one country (TMDB\'s France: VOD, then three services) give the earliest; an entry without a note counts; the day part only',
  [P.norwayDigitalDayOf(noOnly(...TMDB_EXAMPLE_FR.release_dates)), P.norwayDigitalDayOf(noOnly(rd(4, '2027-03-01T00:00:00.000Z', 'Viaplay'), noNote(4, '2027-02-14T00:00:00.000Z'))),
    P.norwayDigitalDayOf(noOnly(rd(4, '2027-02-14')))],
  ['2011-09-08', '2027-02-14', '2027-02-14'])
check('digital date: a bad day, a type that is not the number 4, a hostile value, no Norway entry, no answer = null',
  [P.norwayDigitalDayOf(noOnly(rd(4, '2027-02-30T00:00:00.000Z'))), P.norwayDigitalDayOf(noOnly(rd('4', '2027-02-14T00:00:00.000Z'))), P.norwayDigitalDayOf(noOnly(rd(4.5, '2027-02-14T00:00:00.000Z'))),
    P.norwayDigitalDayOf(noOnly(rd(4, '2027-02-14<script>'))), P.norwayDigitalDayOf(noOnly(rd(4, 20270214))), P.norwayDigitalDayOf(noOnly(rd(4, '2101-01-01T00:00:00.000Z'))),
    P.norwayDigitalDayOf({ results: [TMDB_EXAMPLE_FR] }), P.norwayDigitalDayOf({ results: 'x' }), P.norwayDigitalDayOf(undefined), P.norwayDigitalDayOf(noOnly('x', null, 4))],
  [null, null, null, null, null, null, null, null, null, null])
check('the cinema day is read as before (one reader for both types)',
  [P.norwayCinemaDayOf(FIGHT_CLUB_RELEASES), P.norwayCinemaDayOf(noOnly(rd(4, '2027-02-14T00:00:00.000Z'))), P.tvItemOf(1399, { ...GOT, release_dates: FIGHT_CLUB_RELEASES }).no_digital_date],
  ['1999-11-26', null, null])

const FIGHT_CLUB_PROVIDERS = { id: 550, results: {
  AE: { link: 'https://www.themoviedb.org/movie/550-fight-club/watch?locale=AE', flatrate: [prov('Amazon Prime Video', 12, 119)] },
  NO: { link: 'https://www.themoviedb.org/movie/550-fight-club/watch?locale=NO',
    flatrate: [prov('Viaplay', 9, 76), prov('Netflix', 2, 8), prov('Apple TV+', 20, 350), prov('Netflix', 30, 8)],
    rent: [prov('Blockbuster', 5, 423)], buy: [prov('SF Anytime', 6, 426)], ads: [prov('Pluto TV', 7, 300)] },
} }
check('providers: Norway\'s subscription services (flatrate) only, in TMDB\'s display order, each once — not rent, buy, ads or another country',
  P.norwayProvidersOf(FIGHT_CLUB_PROVIDERS), ['Netflix', 'Viaplay', 'Apple TV+'])
check('providers: no Norway entry or no flatrate = [] (TMDB answered); no answer = null',
  [P.norwayProvidersOf({ results: { AE: FIGHT_CLUB_PROVIDERS.results.AE } }), P.norwayProvidersOf({ results: { NO: { link: 'x', rent: [] } } }), P.norwayProvidersOf(undefined), P.norwayProvidersOf({ id: 1 })],
  [[], [], null, null])
check('provider names: plain text, at most 40 characters, nothing that could be markup or a control character',
  [P.providerNameOf('Netflix basic with Ads'), P.providerNameOf('Paramount+ Amazon Channel'), P.providerNameOf('Disney Plus'), P.providerNameOf('<img src=x onerror=alert(1)>Max'),
    P.providerNameOf('Net\u0000flix\n\t TV'), P.providerNameOf('A\u2019B'), P.providerNameOf('x'.repeat(60)).length, P.providerNameOf('   '), P.providerNameOf(5), P.providerNameOf('Strim \u2014 2026')],
  ['Netflix basic with Ads', 'Paramount+ Amazon Channel', 'Disney Plus', 'img src x onerror alert(1) Max', 'Net flix TV', "A'B", 40, null, null, 'Strim 2026'])
check('provider names: æ, ø and å stay; the ends are a letter, a digit, + ! or ) (218\'s pattern); other scripts drop out',
  [P.providerNameOf('NRK TV Barn \u00e6\u00f8\u00e5'), P.providerNameOf('TV 2 Play.'), P.providerNameOf('(Kanopy)'), P.providerNameOf('Disney+'), P.providerNameOf('- Viaplay -'), P.providerNameOf('\u65e5\u672c TV'), P.providerNameOf('\u65e5\u672c')],
  ['NRK TV Barn \u00e6\u00f8\u00e5', 'TV 2 Play', 'Kanopy)', 'Disney+', 'Viaplay', 'TV', null])
{
  // 218's own checks, read from the migration itself so the two can't drift: a refused value refuses the whole batch.
  // media_watch_apply is read from the newest migration that defines it (242 since the digital date: one more key).
  const MIG = path.join(__dirname, '..', 'supabase/migrations')
  const SQL = fs.readFileSync(path.join(MIG, '218_media_alerts.sql'), 'utf8')
  const applyFile = fs.readdirSync(MIG).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .filter(f => fs.readFileSync(path.join(MIG, f), 'utf8').includes('create or replace function public.media_watch_apply(')).pop()
  const APPLY_SQL = fs.readFileSync(path.join(MIG, applyFile), 'utf8')
  const apply = APPLY_SQL.slice(APPLY_SQL.indexOf('create or replace function public.media_watch_apply('))
  const listOk = SQL.slice(SQL.indexOf('create or replace function public.media_watch_list_ok('))
  const sqlText = (m) => (m ? m[1].replace(/''/g, "'") : null)
  const keyPat = sqlText(/when 'key' then x !~ '((?:[^']|'')*)'/.exec(listOk))
  const providerPat = sqlText(/when 'provider' then x !~ '((?:[^']|'')*)'/.exec(listOk))
  const quoted = (m) => (m ? [...m[1].matchAll(/'([^']*)'/g)].map(x => x[1]) : null)
  const itemKeys = quoted(/where k not in \(([^)]*)\)\) then\s+raise exception 'media_watch_apply: an item has a key outside the list'/.exec(apply))
  const statuses = quoted(/v_status not in \(([^)]*)\)/.exec(apply))
  const range = (k) => { const m = new RegExp(`media_watch_int\\(v_item, '${k}', (\\d+), (\\d+)\\)`).exec(apply); return m ? [Number(m[1]), Number(m[2])] : null }
  const maxItems = Number(/jsonb_array_length\(p_items\) > (\d+)/.exec(apply)?.[1])
  const maxList = Number(/cardinality\(p_list\) <= (\d+)/.exec(listOk)?.[1])
  check('218\'s checks were found in the migration (patterns, keys, statuses, ranges, sizes)',
    [!!keyPat, !!providerPat, !!itemKeys, !!statuses, !!range('season_count'), !!range('next_season'), !!range('next_episode'), maxItems > 0, maxList > 0], Array(9).fill(true))
  const SQL_KEY = new RegExp(keyPat ?? '^$')
  const SQL_PROVIDER = new RegExp(providerPat ?? '^$')
  check('our show statuses are 218\'s list', [...P.TV_STATUSES].sort(), [...(statuses ?? [])].sort())
  check('our season and episode ranges sit inside 218\'s', [P.MAX_SEASON <= range('season_count')?.[1], P.MAX_SEASON <= range('next_season')?.[1], P.MAX_EPISODE <= range('next_episode')?.[1]], [true, true, true])
  check('a batch and each list stay inside 218\'s sizes', [P.BATCH <= maxItems, P.MAX_TRAILERS <= maxList, P.MAX_PROVIDERS <= maxList], [true, true, true])
  const movieKeys = Object.keys(P.movieItemOf(550, {}))
  const tvKeys = Object.keys(P.tvItemOf(1399, {}))
  check('every key we send is in media_watch_apply\'s allow-list (gone included), and it has no key we never send',
    [[...movieKeys, ...tvKeys, 'gone'].every(k => (itemKeys ?? []).includes(k)), (itemKeys ?? []).filter(k => k !== 'gone' && !movieKeys.includes(k))], [true, []])
  check('the digital date goes through the same day check as the cinema date (a real day 1900–2100, else the batch is refused), and a show never carries one',
    [/v_digital := public\.media_watch_day\(v_item, 'no_digital_date'\);/.test(apply), /if v_type = 'tv' and v_digital is not null then\s+raise exception/.test(apply), applyFile],
    [true, true, '242_digital_release.sql'])
  const ALPHABET = 'aZ09 æøåÅÿ÷×+&.:!()-\'"<>/\\_’—\u0000\n\t日́😀'
  let seed = 42
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  let bad = 0
  for (let i = 0; i < 5000; i++) {
    const name = Array.from({ length: 1 + rnd(60) }, () => ALPHABET[rnd(ALPHABET.length)]).join('')
    const out = P.providerNameOf(name)
    if (out !== null && !SQL_PROVIDER.test(out)) bad++
    const keys = P.trailerKeysOf({ results: [video({ key: name })] })
    if (!keys.every(k => SQL_KEY.test(k))) bad++
  }
  check('5,000 random names and keys: every provider name and trailer key we send passes 218\'s pattern (read from the file)', bad, 0)
  check('218\'s patterns, as read, accept the names and keys of TMDB\'s examples',
    [SQL_PROVIDER.test('Amazon Prime Video'), SQL_PROVIDER.test('NRK TV Barn æøå'), SQL_KEY.test('O-b2VfmmbyA'), SQL_PROVIDER.test('<b>')], [true, true, true, false])
}

check('TV: Norway\'s subscription services from the show\'s own watch/providers, like a film\'s (TV series and movies)',
  [P.tvItemOf(95396, { ...RUNNING, 'watch/providers': FIGHT_CLUB_PROVIDERS }).providers, P.tvItemOf(95396, { ...RUNNING, 'watch/providers': { id: 1, results: {} } }).providers, P.tvItemOf(95396, RUNNING).providers],
  [['Netflix', 'Viaplay', 'Apple TV+'], [], null])
check('a film\'s item: the cinema day, the digital day, trailers and providers from the three appended answers; the TV fields null',
  P.movieItemOf(550, { id: 550, title: 'Fight Club', release_dates: FIGHT_CLUB_RELEASES, videos: { results: [video({ key: 'O-b2VfmmbyA' })] }, 'watch/providers': FIGHT_CLUB_PROVIDERS }),
  { media_type: 'movie', tmdb_id: 550, tv_status: null, season_count: null, next_season: null, next_episode: null, next_air_date: null, no_cinema_date: '1999-11-26', no_digital_date: '2000-06-01', trailer_keys: ['O-b2VfmmbyA'], providers: ['Netflix', 'Viaplay', 'Apple TV+'] })
check('a film whose answer lacks the appended parts: every field null (never counts as a change)',
  P.movieItemOf(550, { id: 550 }),
  { media_type: 'movie', tmdb_id: 550, tv_status: null, season_count: null, next_season: null, next_episode: null, next_air_date: null, no_cinema_date: null, no_digital_date: null, trailer_keys: null, providers: null })

check('/tv/changes: ids from TMDB\'s example ({id, adult}), adult null or not; junk dropped',
  P.changedIdsOf({ results: [{ id: 225591, adult: false }, { id: 220819, adult: null }, { id: 'x' }, null, { id: -1 }], page: 1, total_pages: 18, total_results: 1763 }), [225591, 220819])
const NOW = Date.parse('2026-12-03T05:00:00Z')
check('the change window: the day before the last show read → today; at most 13 days back; none before any show was read',
  [P.changesWindowOf('2026-12-02T05:00:00Z', NOW), P.changesWindowOf('2026-10-01T05:00:00Z', NOW), P.changesWindowOf(null, NOW), P.changesWindowOf('garbage', NOW)],
  [{ start_date: '2026-12-01', end_date: '2026-12-03' }, { start_date: '2026-11-20', end_date: '2026-12-03' }, null, null])
check('Retry-After: seconds, an HTTP date, or 2 s when absent or unreadable',
  [P.retryAfterMsOf('5', NOW), P.retryAfterMsOf(new Date(NOW + 7000).toUTCString(), NOW), P.retryAfterMsOf(null, NOW), P.retryAfterMsOf('soon', NOW)],
  [5000, 7000, 2000, 2000])

// ── The handler with a pretend database and TMDB ─────────────────────────────────────────────────────────────────────
function makeDb({ targets, state = [], applyError = null }) {
  // applyError: an error for every apply call, or a function of the batch (null = accepted).
  const refuse = (items) => (typeof applyError === 'function' ? applyError(items) : applyError)
  const log = { rpc: [], selects: [] }
  const page = (rows) => ({ range: async (a, b) => ({ data: rows.slice(a, b + 1), error: null }) })
  return {
    log,
    rpc(name, args) {
      log.rpc.push({ name, args: structuredClone(args) })
      if (name === 'media_watch_targets') return page(targets)
      if (name === 'media_watch_apply') { const e = refuse(args.p_items); return Promise.resolve(e ? { data: null, error: e } : { data: { titles: args.p_items.length, events: 1 }, error: null }) }
      return Promise.resolve({ data: null, error: { code: 'XX000' } })
    },
    from(table) {
      const filters = []
      const b = { select: () => b, eq: (c, v) => { filters.push([c, v]); return b }, range: async (a, z) => { log.selects.push({ table, filters }); return { data: table === 'media_title_state' ? state.slice(a, z + 1) : [], error: null } } }
      return b
    },
  }
}
function makeTmdb(answer) {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), init })
    const r = await answer(new URL(String(url)), seen.length)
    if (r instanceof Response) return r
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { seen, fetchImpl }
}
const tmdbAnswers = (changes = []) => (u) => {
  if (u.pathname === '/3/tv/changes') return { results: changes.map(id => ({ id, adult: false })), page: 1, total_pages: 1, total_results: changes.length }
  const m = /^\/3\/(tv|movie)\/(\d+)$/.exec(u.pathname)
  if (m && m[1] === 'tv') return { ...RUNNING, id: Number(m[2]), videos: { results: [video({ key: 'tvTrailer01' })] }, 'watch/providers': { results: { NO: { link: 'x', flatrate: [prov('NRK TV', 1, 1)] } } } }
  if (m) return { id: Number(m[2]), release_dates: FIGHT_CLUB_RELEASES, videos: { results: [video()] }, 'watch/providers': FIGHT_CLUB_PROVIDERS }
  return new Response('{}', { status: 404 })
}
async function call(env, db, fetchImpl, headers = { 'x-cron-secret': CRON }, method = 'POST', body = '{}') {
  const { handler } = load({ env, db, fetchImpl })
  const res = await handler(new Request('https://project.supabase.co/functions/v1/media-watch', { method, headers: { 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : body }))
  const text = await res.text()
  return { status: res.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })() }
}
const DAY = 864e5
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString()
const leaks = (text) => [TOKEN, CRON, ENV.SUPABASE_SERVICE_ROLE_KEY, 'api.themoviedb.org'].filter(v => text.includes(v))

;(async () => {
  // Retry waits shrink to a few ms here (the code still asks for them).
  const realSetTimeout = global.setTimeout
  const waits = []
  global.setTimeout = (fn, ms, ...rest) => { if (ms >= 100) waits.push(ms); return realSetTimeout(fn, ms >= 100 ? 1 : ms, ...rest) }

  console.log('\n2 · who may run it')
  {
    const db = makeDb({ targets: [{ media_type: 'movie', tmdb_id: 550 }] })
    const t = makeTmdb(tmdbAnswers())
    const r = [
      await call(ENV, db, t.fetchImpl, { 'x-cron-secret': 'wrong' }),
      await call(ENV, db, t.fetchImpl, {}),
      await call(ENV, db, t.fetchImpl, { authorization: `Bearer ${ENV.SUPABASE_SERVICE_ROLE_KEY}` }),
      await call({ ...ENV, PUSH_CRON_SECRET: undefined }, db, t.fetchImpl, { 'x-cron-secret': '' }),
      await call(ENV, db, t.fetchImpl, { 'x-cron-secret': CRON }, 'GET'),
    ]
    check('a wrong, missing or other secret (a service key in Authorization, no secret configured), or a GET: refused',
      r.map(x => x.status), [401, 401, 401, 401, 405])
    check('…before any database read or TMDB call', [db.log.rpc.length, db.log.selects.length, t.seen.length], [0, 0, 0])
    check('the function compares the secret with sameSecret, never === (verify-secret-compare)',
      /await sameSecret\(given \?\? '', cronSecret\)/.test(SRC) && !/cronSecret\s*===|===\s*cronSecret/.test(SRC), true)
    for (const [label, value] of [['unset', undefined], ['the 32-character v3 key', '0123456789abcdef0123456789abcdef'], ['with a line break', 'a.b\n.c']]) {
      const t2 = makeTmdb(tmdbAnswers())
      const db2 = makeDb({ targets: [{ media_type: 'movie', tmdb_id: 550 }] })
      const x = await call({ ...ENV, TMDB_READ_TOKEN: value }, db2, t2.fetchImpl)
      check(`TMDB token ${label}: 503 with a plain message, nothing read or sent to TMDB; the owner is told (notify_service_problem, 'tmdb')`,
        [x.status, /TMDB_READ_TOKEN is not set/.test(x.body?.error), t2.seen.length, db2.log.rpc], [503, true, 0, [{ name: 'notify_service_problem', args: { p_user: OWNER, p_service: 'tmdb' } }]])
    }
    const noUser = await call({ ...ENV, HEVY_USER_ID: undefined }, db, t.fetchImpl)
    check('no HEVY_USER_ID: 500, nothing done', [noUser.status, t.seen.length], [500, 0])
  }

  console.log('\n3 · the first run: every title is a baseline')
  {
    const targets = [
      { media_type: 'tv', tmdb_id: 1399, title: 'Game of Thrones', poster_path: null }, { media_type: 'tv', tmdb_id: 95396, title: 'Severance', poster_path: null },
      ...Array.from({ length: 30 }, (_, i) => ({ media_type: 'movie', tmdb_id: 1000 + i, title: `Film ${i}`, poster_path: null })),
      { media_type: 'movie', tmdb_id: 1000 }, { media_type: 'person', tmdb_id: 5 }, { media_type: 'movie', tmdb_id: '7; drop table' }, { media_type: 'movie', tmdb_id: -3 },
    ]
    const db = makeDb({ targets })
    const t = makeTmdb(tmdbAnswers([1399]))
    const r = await call(ENV, db, t.fetchImpl, { 'x-cron-secret': CRON }, 'POST', JSON.stringify({ user_id: 'attacker', p_user: 'attacker' }))
    const applies = db.log.rpc.filter(x => x.name === 'media_watch_apply')
    check('answers ok with the counts: 2 shows and 30 films read, baseline mode (no change list asked)',
      [r.status, r.body.ok, r.body.targets, r.body.checked, r.body.mode, r.body.stopped, t.seen.filter(s => s.url.includes('/tv/changes')).length],
      [200, true, { tv: 2, movie: 30 }, 32, 'baseline', null, 0])
    check('only well-formed targets are read, each once (a person, a bad id and a duplicate are skipped)',
      t.seen.length, 32)
    check('the account is always HEVY_USER_ID, never one from the request (targets, state read, every apply)',
      [db.log.rpc.every(x => x.args.p_user === OWNER), db.log.selects.every(s => s.filters.some(([c, v]) => c === 'user_id' && v === OWNER))], [true, true])
    check('items go to media_watch_apply 25 at a time',
      applies.map(a => a.args.p_items.length).sort((a, b) => b - a), [25, 7])
    check('every TMDB call: the fixed host, /3/tv/{id} or /3/movie/{id}, the token only in the Authorization header, redirects not followed',
      [t.seen.every(s => new URL(s.url).origin === 'https://api.themoviedb.org' && /^\/3\/(tv|movie)\/\d+$/.test(new URL(s.url).pathname)),
        t.seen.every(s => s.init.headers.authorization === `Bearer ${TOKEN}`), t.seen.every(s => !s.url.includes(TOKEN) && !/api_key/.test(s.url)),
        t.seen.every(s => s.init.redirect === 'manual')], [true, true, true, true])
    check('the appended parts asked: videos and watch/providers for a show; release_dates, videos, watch/providers for a film',
      [new URL(t.seen.find(s => s.url.includes('/tv/1399')).url).searchParams.get('append_to_response'), new URL(t.seen.find(s => s.url.includes('/movie/1000')).url).searchParams.get('append_to_response')],
      ['videos,watch/providers', 'release_dates,videos,watch/providers'])
    const items = applies.flatMap(a => a.args.p_items)
    check('a sent item has exactly the contract\'s fields',
      Object.keys(items.find(i => i.media_type === 'movie')).sort(), ['media_type', 'next_air_date', 'next_episode', 'next_season', 'no_cinema_date', 'no_digital_date', 'providers', 'season_count', 'tmdb_id', 'trailer_keys', 'tv_status'])
    check('a film\'s item and a show\'s item as parsed',
      [items.find(i => i.tmdb_id === 1000), items.find(i => i.tmdb_id === 95396)],
      [{ media_type: 'movie', tmdb_id: 1000, tv_status: null, season_count: null, next_season: null, next_episode: null, next_air_date: null, no_cinema_date: '1999-11-26', no_digital_date: '2000-06-01', trailer_keys: ['O-b2VfmmbyA'], providers: ['Netflix', 'Viaplay', 'Apple TV+'] },
        { media_type: 'tv', tmdb_id: 95396, tv_status: 'Returning Series', season_count: 3, next_season: 3, next_episode: 1, next_air_date: '2027-03-14', no_cinema_date: null, no_digital_date: null, trailer_keys: ['tvTrailer01'], providers: ['NRK TV'] }])
    check('no key or URL in the answer', leaks(r.text), [])
  }

  console.log('\n4 · a daily run: the change list picks the shows; every film is read')
  {
    const shows = [1399, 95396, 1402, 1403].map(id => ({ media_type: 'tv', tmdb_id: id }))
    const films = [550, 551].map(id => ({ media_type: 'movie', tmdb_id: id }))
    const state = [
      { media_type: 'tv', tmdb_id: 1399, checked_at: iso(DAY) }, { media_type: 'tv', tmdb_id: 95396, checked_at: iso(DAY) },
      { media_type: 'tv', tmdb_id: 1402, checked_at: iso(20 * DAY) }, // not read for 13 days: read again
      { media_type: 'movie', tmdb_id: 550, checked_at: iso(DAY / 2) }, { media_type: 'movie', tmdb_id: 551, checked_at: iso(2 * DAY) },
    ] // 1403: never read — a baseline
    // Quiet shows (1399, 95396): one change page, which lists 95396 and shows outside the library.
    const db = makeDb({ targets: [...shows, ...films], state })
    const t = makeTmdb(tmdbAnswers([95396, 777, 888]))
    const r = await call(ENV, db, t.fetchImpl)
    const read = t.seen.map(s => new URL(s.url).pathname)
    const ch = t.seen.find(s => s.url.includes('/tv/changes'))
    check('the change list is asked once, from the day before the last show read to today',
      [read.filter(p => p === '/3/tv/changes').length, new URL(ch.url).searchParams.get('start_date'), new URL(ch.url).searchParams.get('end_date')],
      [1, new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10), new Date().toISOString().slice(0, 10)])
    check('read: the changed show, the stale one and the new one — not the unchanged 1399 — then both films, the longest-unread first',
      read.filter(p => p !== '/3/tv/changes'), ['/3/tv/1403', '/3/tv/1402', '/3/tv/95396', '/3/movie/551', '/3/movie/550'])
    check('answer: mode changes, 5 read, 1 apply call', [r.body.mode, r.body.checked, r.body.changesRead, db.log.rpc.filter(x => x.name === 'media_watch_apply').length], ['changes', 5, 1, 1])

    // A new streaming service isn't in TMDB's change list: a show unread for 7 days is read anyway, the longest-unread first.
    const week = [{ media_type: 'tv', tmdb_id: 1399, checked_at: iso(6 * DAY) }, { media_type: 'tv', tmdb_id: 95396, checked_at: iso(8 * DAY) }, { media_type: 'tv', tmdb_id: 1402, checked_at: iso(9 * DAY) }, { media_type: 'tv', tmdb_id: 1403, checked_at: iso(DAY) }]
    const tw = makeTmdb(tmdbAnswers([]))
    await call(ENV, makeDb({ targets: shows, state: week }), tw.fetchImpl)
    check('shows unread for more than 7 days are read without a change (oldest first); those read within the week are not',
      tw.seen.map(s => new URL(s.url).pathname).filter(p => p !== '/3/tv/changes'), ['/3/tv/1402', '/3/tv/95396'])

    // When the change list is longer than the library's quiet shows, every show is read instead.
    const t2 = makeTmdb((u) => u.pathname === '/3/tv/changes' ? { results: [{ id: 1 }], page: 1, total_pages: 50, total_results: 5000 } : tmdbAnswers()(u))
    const r2 = await call(ENV, makeDb({ targets: [...shows, ...films], state }), t2.fetchImpl)
    check('a long change list: one page read, then every show (mode full)',
      [r2.body.mode, t2.seen.filter(s => s.url.includes('/tv/changes')).length, t2.seen.filter(s => /\/3\/tv\/\d+$/.test(new URL(s.url).pathname)).length], ['full', 1, 4])

    // A page count that can't be read (missing, or past TMDB's 500): the list isn't trusted, every show is read.
    for (const [label, tp] of [['missing', undefined], ['above 500', 501]]) {
      const tp2 = makeTmdb((u) => u.pathname === '/3/tv/changes' ? { results: [], page: 1, total_pages: tp } : tmdbAnswers()(u))
      const rp = await call(ENV, makeDb({ targets: [...shows, ...films], state }), tp2.fetchImpl)
      check(`a change list whose page count is ${label}: every show is read (mode full)`,
        [rp.body.mode, tp2.seen.filter(s => s.url.includes('/tv/changes')).length, tp2.seen.filter(s => /\/3\/tv\/\d+$/.test(new URL(s.url).pathname)).length], ['full', 1, 4])
    }
    const t0 = makeTmdb((u) => u.pathname === '/3/tv/changes' ? { results: [], page: 1, total_pages: 0, total_results: 0 } : tmdbAnswers()(u))
    const r0 = await call(ENV, makeDb({ targets: [...shows, ...films], state }), t0.fetchImpl)
    check('an empty change list (0 pages): only the stale and new shows are read',
      [r0.body.mode, t0.seen.filter(s => /\/3\/tv\/\d+$/.test(new URL(s.url).pathname)).length], ['changes', 2])

    // A change page TMDB fails to give: every quiet show is read, so nothing is missed.
    const t3 = makeTmdb((u) => u.pathname === '/3/tv/changes' ? new Response('nope', { status: 503 }) : tmdbAnswers()(u))
    const r3 = await call(ENV, makeDb({ targets: [...shows, ...films], state }), t3.fetchImpl)
    check('a failed change list (503 twice): every show is read, the error named by status and path only',
      [r3.body.mode, r3.body.checked, r3.body.errors, leaks(r3.text)], ['full', 6, ['TMDB 503: /tv/changes'], []])
  }

  console.log('\n5 · limits and TMDB\'s refusals')
  {
    const films = (n) => Array.from({ length: n }, (_, i) => ({ media_type: 'movie', tmdb_id: 2000 + i }))
    // 429 with Retry-After, then fine.
    waits.length = 0
    let n429 = 0
    const t = makeTmdb((u) => (u.pathname === '/3/movie/2000' && n429++ < 1 ? new Response('', { status: 429, headers: { 'retry-after': '3' } }) : tmdbAnswers()(u)))
    const r = await call(ENV, makeDb({ targets: films(1) }), t.fetchImpl)
    check('a 429 waits its Retry-After (3 s) and tries again', [r.body.checked, r.body.calls, waits.includes(3000)], [1, 2, true])
    // 429 three times: the run stops, what was done is kept.
    const t2 = makeTmdb((u) => (u.pathname === '/3/movie/2003' ? new Response('', { status: 429, headers: { 'retry-after': '1' } }) : tmdbAnswers()(u)))
    const db2 = makeDb({ targets: films(3).concat([{ media_type: 'movie', tmdb_id: 2003 }], films(40).slice(10)) })
    const r2 = await call(ENV, db2, t2.fetchImpl)
    const applied2 = db2.log.rpc.filter(x => x.name === 'media_watch_apply').flatMap(a => a.args.p_items.map(i => i.tmdb_id))
    check('429 again and again: the run stops (rate_limited) and every title read before it is still written',
      [r2.body.stopped, r2.body.ok, applied2.includes(2000) && applied2.includes(2001) && applied2.includes(2002), applied2.length === r2.body.checked], ['rate_limited', true, true, true])
    // A 5xx is tried once more.
    let n5 = 0
    const t3 = makeTmdb((u) => (u.pathname === '/3/movie/2000' && n5++ < 1 ? new Response('', { status: 502 }) : tmdbAnswers()(u)))
    const r3 = await call(ENV, makeDb({ targets: films(1) }), t3.fetchImpl)
    check('one 5xx: tried again once, then read', [r3.body.checked, r3.body.failed, r3.body.calls], [1, 0, 2])
    const t4 = makeTmdb((u) => (u.pathname === '/3/movie/2000' ? new Response('', { status: 500 }) : tmdbAnswers()(u)))
    const r4 = await call(ENV, makeDb({ targets: films(3) }), t4.fetchImpl)
    check('two 5xx: that title fails, the others are read', [r4.body.checked, r4.body.failed, r4.body.errors], [2, 1, ['TMDB 500: /movie/2000']])
    // A title TMDB no longer has.
    const t5 = makeTmdb((u) => (u.pathname === '/3/movie/2001' ? new Response('{"success":false}', { status: 404 }) : tmdbAnswers()(u)))
    const db5 = makeDb({ targets: films(3) })
    const r5 = await call(ENV, db5, t5.fetchImpl)
    const sent5 = db5.log.rpc.filter(x => x.name === 'media_watch_apply').flatMap(x => x.args.p_items)
    check('a 404: counted as gone and sent as {media_type, tmdb_id, gone: true} only (218 skips it for 30 days)',
      [r5.body.checked, r5.body.gone, sent5.find(i => i.tmdb_id === 2001), sent5.length], [2, 1, { media_type: 'movie', tmdb_id: 2001, gone: true }, 3])
    // A redirect is never followed.
    const t5b = makeTmdb((u) => (u.pathname === '/3/movie/2000' ? new Response('', { status: 301, headers: { location: 'http://169.254.169.254/' } }) : tmdbAnswers()(u)))
    const r5b = await call(ENV, makeDb({ targets: films(1) }), t5b.fetchImpl)
    check('a redirect is an error, never followed', [r5b.body.failed, t5b.seen.length, t5b.seen.every(s => s.url.startsWith('https://api.themoviedb.org/3/'))], [1, 1, true])
    // 401: the token is refused — the run stops.
    const t6 = makeTmdb(() => new Response('{"status_code":7}', { status: 401 }))
    const db6 = makeDb({ targets: films(10) })
    const r6 = await call(ENV, db6, t6.fetchImpl)
    check('a 401: the run stops at once with a plain message (502), nothing written, no key', [r6.status, r6.body.ok, t6.seen.length <= 4, db6.log.rpc.filter(x => x.name === 'media_watch_apply').length, leaks(r6.text)], [502, false, true, 0, []])
    check('a 401: the owner is told once (notify_service_problem with the service code \'tmdb\' only)',
      db6.log.rpc.filter(x => x.name === 'notify_service_problem'), [{ name: 'notify_service_problem', args: { p_user: OWNER, p_service: 'tmdb' } }])
    // The notice failing (the database refuses, or throws) never changes the answer.
    for (const [label, rpcFail] of [['refuses', async () => ({ data: null, error: { code: '22023', message: 'secret detail' } })], ['throws', async () => { throw new Error('secret detail') }]]) {
      const dbF = makeDb({ targets: films(2) })
      const realRpc = dbF.rpc.bind(dbF)
      dbF.rpc = (name, args) => (name === 'notify_service_problem' ? rpcFail() : realRpc(name, args))
      const logged = []
      const realErr = console.error
      console.error = (...a) => logged.push(a.join(' '))
      const rF = await call(ENV, dbF, makeTmdb(() => new Response('', { status: 401 })).fetchImpl)
      console.error = realErr
      check(`a 401 whose notice the database ${label}: the same 502 answer; the log names the failure without the database's words`,
        [rF.status, rF.body.error, logged.length === 1 && /the TMDB notice was not written/.test(logged[0]), logged.some(l => /secret detail/.test(l))],
        [502, 'TMDB rejected TMDB_READ_TOKEN on the media-watch function (401)', true, false])
    }
    // A network failure quotes the URL in Deno; ours never does.
    const t7 = makeTmdb((u) => { throw new TypeError(`error sending request for url (${u.href}): dns error ${TOKEN}`) })
    const r7 = await call(ENV, makeDb({ targets: films(2) }), t7.fetchImpl)
    check('a network failure: tried once more, then named as "TMDB could not be reached" with the path only — no URL or key',
      [r7.body.failed, r7.body.errors, leaks(r7.text)], [2, ['TMDB could not be reached: /movie/2000', 'TMDB could not be reached: /movie/2001'], []])
    // The call budget: 1,300 films, at most 1,200 calls; every title read is written.
    const db8 = makeDb({ targets: films(1300) })
    const t8 = makeTmdb(tmdbAnswers())
    const r8 = await call(ENV, db8, t8.fetchImpl)
    const applied8 = db8.log.rpc.filter(x => x.name === 'media_watch_apply')
    check('the call budget: 1,200 calls at most, stopped "budget", every title read written (25 a call), the rest left for tomorrow',
      [t8.seen.length, r8.body.stopped, r8.body.checked, applied8.reduce((s, a) => s + a.args.p_items.length, 0), applied8.every(a => a.args.p_items.length <= 25), r8.body.left], [1200, 'budget', 1200, 1200, true, 100])
    // The database refuses a batch for something other than a value: the run stops; the error is its code only.
    const db9 = makeDb({ targets: films(60), applyError: { code: '42501', message: 'secret detail' } })
    const logged9 = []
    const realErr9 = console.error
    console.error = (...a) => logged9.push(a.join(' '))
    const r9 = await call(ENV, db9, makeTmdb(tmdbAnswers()).fetchImpl)
    console.error = realErr9
    check('media_watch_apply fails: the run is logged by the error code only (no notice), never the database\'s words',
      [logged9, db9.log.rpc.some(x => x.name === 'notify_service_problem')], [['media-watch: media_watch_apply stopped the run — media_watch_apply failed (42501)'], false])
    check('media_watch_apply fails (not 22023): the run stops (apply_failed, ok false), the error is its code only',
      [r9.body.stopped, r9.body.ok, r9.body.errors, /secret detail/.test(r9.text), db9.log.rpc.filter(x => x.name === 'media_watch_apply').length], ['apply_failed', false, ['media_watch_apply failed (42501)'], false, 1])
    // It refuses one title's value (22023): that batch goes one by one; only the refused title is left out, the run goes on.
    const db10 = makeDb({ targets: films(30), applyError: (items) => (items.some(i => i.tmdb_id === 2003) ? { code: '22023', message: 'secret detail' } : null) })
    const r10 = await call(ENV, db10, makeTmdb(tmdbAnswers()).fetchImpl)
    const written10 = db10.log.rpc.filter(x => x.name === 'media_watch_apply' && !x.args.p_items.some(i => i.tmdb_id === 2003)).flatMap(x => x.args.p_items.map(i => i.tmdb_id))
    check('a value refused (22023): the others in its batch are written one by one, the run goes on, the refused title is named by type and id',
      [r10.body.ok, r10.body.stopped, r10.body.checked, r10.body.failed, new Set(written10).size, r10.body.errors, /secret detail/.test(r10.text)],
      [true, null, 29, 1, 29, ['media_watch_apply refused movie 2003 (22023)'], false])
  }

  global.setTimeout = realSetTimeout
  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed) process.exitCode = 1
})().catch(e => { console.error(e); finished = true; process.exitCode = 1 })
