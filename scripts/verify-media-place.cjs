#!/usr/bin/env node
/*
 * Verification — a show opens where the owner was, a rewatch says so, and when something was first watched (sucrase, no
 * test framework):
 *   1. "where was I" (showPlace.ts) from the app's one answer to what comes next: the season, the episode, the words;
 *   2. how far down the page goes, so the episode and the one before it are really on screen;
 *   3. "is this a rewatch" and its words (rewatch.ts), never "round";
 *   4. "first watched" (watches.ts), with an unknown date said, never made up;
 *   5. one episode list on the page, one rule behind each screen, no pull on a page the owner has moved.
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const P = require('../src/features/media/showPlace.ts')
const R = require('../src/features/media/rewatch.ts')
const W = require('../src/features/media/watches.ts')
let n = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)); process.exit(1) } n++ }

// ── 1. Where was I ──────────────────────────────────────────────────────────
const next = (season, episode, o = {}) => ({ caughtUp: false, season, episode, episodeTitle: null, airDate: '2020-01-01', released: true, watchedCount: 0, totalEpisodes: null, lastWatched: null, ...o })
const caught = last => next(null, null, { caughtUp: true, airDate: null, released: false, lastWatched: last })
const at = (nx, seasons = [1, 2, 3, 4]) => { const p = P.showPlace(nx, seasons); return p && [p.state, p.season, p.episode, p.line] }
const last = (season, episode) => ({ season, episode })
eq(at(next(3, 5, { lastWatched: last(3, 4) })), ['next', 3, 5, null], 'in the middle of a season')
eq(at(next(2, 1, { lastWatched: last(1, 10) })), ['next', 2, 1, null], 'a finished season: the next one')
eq(at(next(2, 6, { lastWatched: last(2, 5) })), ['next', 2, 6, null], 'a gap before it: it goes on from the last one watched')
eq(at(next(1, 41, { lastWatched: last(1, 40) }), [1]), ['next', 1, 41, null], 'a very long season')
eq(at(next(2, 9, { released: false, airDate: '2027-01-12', lastWatched: last(2, 8) })), ['coming', 2, 9, 'All caught up · S02E09 comes 12.01.2027'], 'the next one has a day')
eq(at(next(5, 1, { released: false, airDate: '2027-01-12', lastWatched: last(4, 8) }), [1, 2, 3, 4, 5]), ['coming', 5, 1, 'All caught up · S05E01 comes 12.01.2027'], '…also in a season to come')
eq(at(next(5, 1, { released: false, airDate: null, lastWatched: last(4, 8) }), [1, 2, 3, 4, 5]), ['done', 4, 8, 'All caught up'], 'announced without a day: caught up, where it ended')
eq(at(caught(last(4, 10))), ['done', 4, 10, 'All caught up'], 'caught up: the last season')
eq(at(caught(null)), ['done', 4, null, null], 'nothing of it is known')
eq(at(next(1, 1)), ['next', 1, 1, null], 'nothing watched, or only specials: the first')
eq(at(next(1, 1, { released: false, airDate: null })), ['next', 1, 1, null], 'not out and no day: still the first')
eq(at(next(7, 1, { lastWatched: last(4, 10) })), ['done', 4, 10, 'All caught up'], 'a season the page doesn\'t have')
eq(at(next(1, 1, { lastWatched: last(3, 10), rewatch: { round: 2, done: 0, total: 30 } })), ['next', 1, 1, null], 'a rewatch at its start')
eq(at(next(2, 4, { lastWatched: last(3, 10), rewatch: { round: 3, done: 13, total: 30 } })), ['next', 2, 4, null], 'and in the middle')
eq(at(next(2, 5, { episodeTitle: null, airDate: null, released: true, lastWatched: last(2, 4) })), ['next', 2, 5, null], 'TMDB silent: the place all the same')
eq([P.showPlace(undefined, [1]), P.showPlace(next(1, 1), [])], [null, null], 'not known yet, or no seasons')
const opens = (status, p = P.showPlace(next(3, 5, { lastWatched: last(3, 4) }), [1, 2, 3])) => { const o = P.openingOf(status, p, [1, 2, 3]); return [o.season, o.bring] }
eq(['watching', 'paused', 'dropped', 'wishlist', 'completed', null].map(s => opens(s)), [[3, true], [3, false], [3, false], [1, false], [1, false], [1, false]], 'Watching goes there; Paused and Dropped open its season; the rest as before')
eq([opens('watching', null), P.openingOf('watching', null, []).season], [[1, false], 1], 'without an answer: the first season')
eq(P.openingOf('completed', null, [2, 3]).season, 2, 'the first season there is')
const place = P.showPlace(next(4, 1, { lastWatched: last(3, 10) }), [1, 2, 3, 4])
eq([P.laterSeason(place, 3, 10, 10), P.laterSeason(place, 3, 9, 10), P.laterSeason(place, 4, 0, 10), P.laterSeason(place, 3, 0, 0), P.laterSeason(P.showPlace(caught(last(3, 10)), [1, 2, 3]), 2, 10, 10)], [4, null, null, null, null], 'a finished season leads to the next one, and only then')

// ── 2. How far down ─────────────────────────────────────────────────────────
for (const view of [90, 130, 374, 640, 900]) for (const listAt of [0, 300, 2400]) for (const nth of [0, 1, 4, 40, 200]) {
  const row = listAt + 90 + nth * 46, to = P.bringTo({ view, list: listAt, row, height: 44, before: nth ? 44 : 0 })
  const seen = row >= to && row + 44 <= to + view, before = nth === 0 || view < 44 + 44 + 16 || row - 46 >= to
  if (!seen || !before || to < 0) { console.error('FAIL', { view, listAt, nth, to, row }); process.exit(1) }
  n++
}
eq(P.bringTo({ view: 640, list: 1500, row: 1700, height: 44, before: 44 }), 1492, 'a row near the top: the seasons are on screen too')

// ── 3. A rewatch, in words ──────────────────────────────────────────────────
eq([2, 3, 4, 11, 12, 13, 21, 22, 23, 102, 111].map(R.nthTime), ['2nd time', '3rd time', '4th time', '11th time', '12th time', '13th time', '21st time', '22nd time', '23rd time', '102nd time', '111th time'], 'which time')
eq([R.rewatchOf({ status: 'watching', rewatch_round: 2, rewatch_started_at: 'x' }), R.rewatchOf({ status: 'paused', rewatch_round: 3 }), R.rewatchOf({ status: 'completed', rewatch_round: 2 }), R.rewatchOf({ status: 'watching', rewatch_round: null }), R.rewatchOf(null)], [{ time: 2, startedAt: 'x' }, { time: 3, startedAt: null }, null, null, null], 'on Watching or Paused with a round')
eq([R.rewatchStartedWords(3, null), R.rewatchStartedWords(2, '2026-10-12T10:00:00Z')], ['Rewatching · 3rd time', 'Rewatching · 2nd time · since 12.10.2026'], 'what starting one says')

// ── 4. First watched ────────────────────────────────────────────────────────
const w = (id, watched_at, o = {}) => ({ id, watched_at, source: 'trakt', trakt_history_id: 1, ...o }), EPOCH = '1970-01-01T00:00:00Z', held = o => ({ source: 'backfill', trakt_history_id: null, ...o })
eq([W.firstWatch([]), W.firstWatch([w('b', '2020-01-01T10:00:00Z'), w('a', '2018-10-12T10:00:00Z')]), W.firstWatch([w('a', EPOCH), w('b', '2020-01-01T10:00:00Z')]), W.firstWatch([w('a', null)]), W.firstWatch([w('a', '2018-01-01', held())], true), W.firstWatch([w('a', '2018-01-01', held())], false)],
  [null, { iso: '2018-10-12T10:00:00Z' }, 'unknown', 'unknown', 'waits', { iso: '2018-01-01' }], 'the oldest; one without a date may be older still; a placeholder waits')
eq([W.firstWatchedWords({ iso: '2018-10-12T10:00:00Z' }), W.firstWatchedWords('unknown'), W.firstWatchedWords('waits')], ['First watched 12.10.2018', 'First watched · date unknown', 'First watched · waits for Trakt\'s dates'], 'its words')
const ep = (s, e, ...dates) => ({ id: `${s}x${e}`, season_number: s, episode_number: e, watched_at: dates[dates.length - 1] ?? null, repeat_count: Math.max(0, dates.length - 1), watches: dates.map((d, i) => w(`${s}x${e}${i}`, d)) })
const shown = [ep(0, 1, '2001-01-01T10:00:00Z'), ep(1, 1, '2018-10-12T10:00:00Z', '2020-05-01T10:00:00Z', '2026-12-20T10:00:00Z'), ep(1, 2, '2019-02-03T10:00:00Z', '2026-12-21T10:00:00Z')]
eq([W.showFirstWatched(shown, 'through'), W.showFirstWatched(shown, 'watching'), W.showFirstWatched(shown, 'aside')], ['First watched 12.10.2018 – 03.02.2019', 'Watching since 12.10.2018', 'Started 12.10.2018'], 'a show: its first watches, no specials, no rewatches; still on its first way through: since when; put aside before its end: started')
eq([W.showFirstWatched([ep(1, 1, '2018-10-12T10:00:00Z'), ep(1, 2, '2018-10-12T20:00:00Z')], 'through'), W.showFirstWatched([], 'through'), W.showFirstWatched([ep(0, 1, '2018-10-12T10:00:00Z')], 'through')], ['First watched 12.10.2018', null, null], 'one day; nothing; only a special')
eq([W.showFirstWatched([...shown, ep(1, 3, EPOCH), ep(1, 4, EPOCH, '2026-12-22T10:00:00Z')], 'through'), W.showFirstWatched([ep(1, 1, EPOCH)], 'through')], ['First watched 12.10.2018 – 03.02.2019 · 2 without a date', 'First watched · dates unknown'], 'unknown dates are counted, never 1970')
const wait1 = { id: 'x', season_number: 1, episode_number: 5, watched_at: '2018-01-01T10:00:00Z', watches: [w('p', '2018-01-01T10:00:00Z', held())] }
eq([W.showFirstWatched([...shown, wait1], 'through', true), W.showFirstWatched([wait1], 'through', true), W.showFirstWatched([wait1], 'through', false)], ['First watched 12.10.2018 – 03.02.2019 · 1 waits for Trakt\'s dates', 'First watched · waits for Trakt\'s dates', 'First watched 01.01.2018'], 'a placeholder waits, and is an ordinary watch after')
eq([W.filmWatchedWords([w('a', '2012-04-14T10:00:00Z'), w('b', '2019-12-26T10:00:00Z')]), W.filmWatchedWords([w('a', '2012-04-14T10:00:00Z'), w('b', '2019-12-26T10:00:00Z'), w('c', '2024-01-01T10:00:00Z'), w('d', '2026-01-08T10:00:00Z')]), W.filmWatchedWords([w('a', null), w('b', '2019-12-26T10:00:00Z')])],
  ['First watched 14.04.2012 · again 26.12.2019', 'First watched 14.04.2012 · again … · 01.01.2024 · 08.01.2026', 'First watched · date unknown · again 26.12.2019'], 'a film')

// ── 5. The screens ──────────────────────────────────────────────────────────
const root = path.join(__dirname, '..', 'src')
const code = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, '$1')
const panel = code('features/media/components/EpisodesPanel.tsx'), body = code('features/media/components/MediaDetailBody.tsx')
eq((body.match(/<EpisodesPanel/g) ?? []).length, 1, 'one episode list on the page: the scroll acts on the one that is seen')
eq([/showPlace\(next\.data, seasons\)/.test(panel), /realSeasons\[0\]/.test(panel), /nextInSeason/.test(panel)], [true, false, false], 'it opens by the one rule, not on season 1')
eq(/asked && \(moved\.current \|\| now\.current\.brought\)/.test(code('features/media/hooks/useTitleScroll.ts')), true, 'once per opening, and never after the owner has moved')
for (const p of ['features/media/components/TitleHero.tsx', 'features/media/components/EpisodesPanel.tsx', 'features/media/components/MediaLibraryControls.tsx', 'features/media/statusRules.ts', 'features/media/libraryModel.ts']) eq(/rewatchOf\(/.test(code(p)), true, `${p} asks rewatchOf`)
const walk = d => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(f => (f.isDirectory() ? walk(`${d}/${f.name}`) : /\.tsx?$/.test(f.name) ? [`${d}/${f.name}`] : []))
const says = ['features/media', 'features/home', 'features/daily', 'features/items'].flatMap(walk).filter(p => /(['"`>][^'"`<>\n]*\b[Rr]ound (\$\{|\{|\d|finished|up to)|(Rewatching|Watching again|Next) · round)/.test(code(p)))
eq(says, [], '"round" is on no screen')
eq(/\.filter\(w => w\.season_number > 0\)|findLast\(w => w\.season_number > 0\)/.test(code('features/media/hooks/useNextEpisode.ts')), true, 'a special is no place in a show')
console.log(`verify-media-place: all ${n} checks passed`)
