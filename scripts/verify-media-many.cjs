#!/usr/bin/env node
/*
 * Verification — several titles changed at once (sucrase, no test framework):
 *   1. what a status does to one title (statusRules.ts), the same for its page and for many;
 *   2. the run (manyRules.ts): a few side by side, one that fails stops nobody, groups small enough to undo;
 *   3. what is said, and which watches an Undo takes back;
 *   4. that both ways in use those rules, a press and hold has no tip under it, and a new version waits for a run.
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const S = require('../src/features/media/statusRules.ts')
const M = require('../src/features/media/manyRules.ts')
const { MOST_TITLES } = require('../src/features/media/libraryModel.ts')
let n = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)); process.exit(1) } n++ }
const now = '2026-12-24T10:00:00.000Z'

// ── 1. What a status does ───────────────────────────────────────────────────
const w = { id: 'w1', watched_at: '2010-01-01T11:00:00Z' }
const film = (status, watches = [], o = {}) => ({ status, watches, watched_at: watches[0]?.watched_at ?? null, repeat_count: 0, ...o })
const step = (e, s) => { const r = S.movieStep(e, s); return r.do === 'patch' ? `patch${r.same ? ' same' : ''} ${JSON.stringify(r.patch)}` : r.do }
eq([step(film('wishlist'), 'completed'), step(film('watching'), 'completed'), step(film('dropped', [w]), 'completed')], ['complete', 'complete', 'complete'], 'a film to Completed asks when')
eq([step(film('completed', [w]), 'watching'), step(film('dropped', [w]), 'watching')], ['start-rewatch', 'patch {"status":"watching"}'], 'Watching on a finished film watches it again')
eq([step(film('watching', [w], { rewatch_round: 2 }), 'completed'), step(film('watching', [w], { rewatch_round: 2 }), 'dropped')], ['finish-rewatch', 'patch {"status":"dropped"}'], 'a rewatch ends with one more watch')
eq([step(film('completed', [w]), 'wishlist'), step(film('dropped', [w]), 'wishlist'), step(film('dropped'), 'wishlist')], ['not-watched', 'not-watched', 'patch {"status":"wishlist"}'], 'Wishlist on a watched film takes its watches: asked')
eq(['wishlist', 'watching', 'completed', 'dropped'].map(s => step(film(s, s === 'completed' ? [w] : []), s)), ['patch same {"status":"wishlist"}', 'patch same {"status":"watching"}', 'patch same {"status":"completed"}', 'patch same {"status":"dropped"}'], 'the status it has already')
eq(step({ status: 'completed', watched_at: w.watched_at, repeat_count: 0 }, 'wishlist'), 'not-watched', 'a film read without its watch list (before 149)')
const show = (status, o = {}) => ({ status, started_at: null, finished_at: null, ...o })
let asked = 0
const tv = (e, s, all = false) => { const r = S.showStep(e, s, () => { asked++; return all }, now); return 'patch' in r ? `${r.do}${r.same ? ' same' : ''} ${JSON.stringify(r.patch)}` : r.do }
eq([tv(show('wishlist'), 'watching'), tv(show('paused', { started_at: 'x' }), 'watching')], [`patch {"status":"watching","started_at":"${now}"}`, 'patch {"status":"watching"}'], 'the first Watching stamps the start')
eq(asked, 0, 'what has aired is asked only where it decides')
eq([tv(show('completed'), 'watching', true), tv(show('completed', { started_at: 'x' }), 'watching', false)], ['start-rewatch', 'patch {"status":"watching"}'], 'a finished show again — or a new season')
eq([tv(show('wishlist'), 'completed'), tv(show('paused', { rewatch_round: 2 }), 'completed'), tv(show('completed'), 'completed'), tv(show('watching'), 'paused')], ['complete', 'end-rewatch {"status":"completed"}', 'patch same {"status":"completed"}', 'patch {"status":"paused"}'], 'a show\'s others')
const all = S.regularEpisodes({ seasons: [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 2 }, { season_number: 2, episode_count: 3 }] })
eq(all.length, 5, 'every regular episode, no specials')
const dates = new Map([['1x1', '2020-01-01'], ['1x2', '2020-01-08'], ['2x1', '2026-12-24'], ['2x2', '2027-01-01'], ['2x3', null]])
const todo = S.airedUnwatched(all, dates, [{ season_number: 1, episode_number: 1 }], '2026-12-24')
eq(todo.map(e => `${e.season}x${e.episode}`), ['1x2', '2x1'], 'completing marks what has aired and has no watch; the rest stays')
eq(S.atTheirTime(todo, { kind: 'release' }, now).map(e => e.at), ['2020-01-08T11:00:00.000Z', now], 'Release date: each its own day, never ahead of now')
eq(S.atTheirTime(todo, { kind: 'unknown' }, now)[0].at, '1970-01-01T00:00:00.000Z', 'an episode\'s unknown date')
eq([S.completedMovie({ kind: 'unknown' }, '2001-02-03', now), S.completedMovie({ kind: 'release' }, '2001-02-03', now)], [{ status: 'completed', watched_at: null }, { status: 'completed', watched_at: '2001-02-03T11:00:00.000Z' }], 'a film\'s')
eq([S.completedShow({ started_at: null }, { kind: 'release' }, '2020-01-01', '2021-01-01', now), S.completedShow({ started_at: 'x' }, { kind: 'now' }, null, null, now)], [{ status: 'completed', finished_at: '2021-01-01T11:00:00.000Z', started_at: '2020-01-01T11:00:00.000Z' }, { status: 'completed', finished_at: now }], 'a show\'s start and finish; a start it has stays')

// ── 3. What is said, and what an Undo takes back ────────────────────────────
eq([M.names(['Dune']), M.names(['Dune', 'Heat']), M.names(['Dune', 'Heat', 'Arrival']), M.names(['Dune', 'Heat', 'Arrival', 'Up', 'It'])], ['Dune', 'Dune and Heat', 'Dune, Heat and Arrival', 'Dune, Heat, Arrival and 2 more'], 'three names, then how many')
eq(M.resultLine({ done: '10 titles → Dropped', same: 2, waits: 1, failed: [{ title: 'Dune', why: 'TMDB didn\'t answer' }] }), '10 titles → Dropped · 2 already · 1 waits for Trakt\'s dates · not Dune: TMDB didn\'t answer', 'one line')
eq(M.resultLine({ done: null, failed: [{ title: 'Dune', why: 'x' }, { title: 'Heat', why: 'y' }] }), 'not Dune and Heat: x', 'nothing was done')
eq([M.nTitles(1), M.nTitles(1200)], ['1 title', '1\u00a0200 titles'], 'titles')
eq([M.resultLine({ done: '2 titles → Completed', noUndo: 'no Undo', failed: [] }), M.resultLine({ done: '5 titles → Completed', noUndo: 'no Undo for 2 of them', same: 1, failed: [] })], ['2 titles → Completed · no Undo', '5 titles → Completed · no Undo for 2 of them · 1 already'], 'no Undo: said')
const W = require('../src/features/media/watches.ts'), at = m => `2026-12-24T10:${m}:00+00:00`
eq([W.missingDates([at('01'), at('02'), null], []), W.missingDates([at('01'), at('02'), null], [null, '2026-12-24T10:01:30.000Z']), W.missingDates([at('01'), at('01')], [at('01')]), W.missingDates([at('01')], [at('01'), at('05')])], [[at('01'), at('02'), null], [at('02')], [at('01')], []], 'watches put back a second time: only the ones that are not there, each once, by the minute')
const before = [{ id: 'a', watched_at: '2010' }, { id: 'b', watched_at: null }]
eq(M.watchChanges(before, [{ id: 'a', watched_at: '2020', source: 'app' }, { id: 'b', watched_at: null, source: 'app' }, { id: 'c', watched_at: '2021', source: 'app' }, { id: 'd', watched_at: '2022', source: 'trakt' }]), { added: ['c'], moved: [{ id: 'a', at: '2010' }] }, 'its own new watch and the date it moved — not one the sync brought in meanwhile')

// ── 2. The run ──────────────────────────────────────────────────────────────
;(async () => {
  let at = 0, most = 0; const seen = []
  const out = await M.eachOf(Array.from({ length: 23 }, (_, i) => i), async i => { at++; most = Math.max(most, at); await new Promise(r => setTimeout(r, (i * 7) % 5)); at--; if (i === 6) throw new Error('no'); return i * 2 }, d => seen.push(d))
  eq([most, out.length, out.filter(r => 'ok' in r).length, out[6], out[22]], [M.AT_ONCE, 23, 22, { item: 6, why: 'no' }, { item: 22, ok: 44 }], 'four side by side; one that fails stops nobody; answers in their own order')
  eq(seen, Array.from({ length: 23 }, (_, i) => i + 1), 'and it counts')
  eq(await M.eachOf([], async () => 1), [], 'nothing to do')
  eq(M.removeGroups(Array.from({ length: 60 }, () => 5), x => x).map(g => g.length), [25, 25, 10], 'a few titles a call')
  eq(M.removeGroups([4000, 3000, 9000, 10], x => x), [[4000], [3000], [9000], [10]], 'by the rows that go with them, so an Undo can hold them; a huge one alone')
  eq([MOST_TITLES, M.MOST_WATCHES], [200, 2000], 'the limits the page says')

  // Messages step aside for a question and come back, their Undo working once.
  const { useToastStore } = require('../src/app/store.ts'), { toastsAside } = require('../src/features/media/toastsAside.ts')
  const texts = () => useToastStore.getState().toasts.map(t => t.message); let undone = 0
  const first = useToastStore.getState().show('5 titles → Favorite', 'success', 10000, { label: 'Undo', onClick: () => { undone++; useToastStore.getState().dismiss(first) } })
  useToastStore.getState().show('Dropped · 3 of 9', 'loading')
  let during; const answer = await toastsAside(async () => { during = texts(); return 'yes' })
  eq([answer, during, texts()], ['yes', ['Dropped · 3 of 9'], ['Dropped · 3 of 9', '5 titles → Favorite']], 'aside while it is open, but for a count; back after it')
  useToastStore.getState().toasts.find(t => t.action).action.onClick()
  eq([undone, texts()], [1, ['Dropped · 3 of 9']], 'its Undo works, and closes it')
  await toastsAside(async () => { throw new Error('x') }).catch(() => {}); eq(texts().length, 1, 'whatever becomes of the question')
  const asks = code => (code.match(/modal\.confirm\(|\bask\(\{/g) ?? []).length, asides = code => (code.match(/toastsAside\(\(\) => /g) ?? []).length

  // ── 4. Both ways in, and the page around it ───────────────────────────────
  const code = p => fs.readFileSync(path.join(__dirname, '..', 'src', p), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, '$1')
  const page = code('features/media/components/MediaLibraryControls.tsx'), many = code('features/media/hooks/useManyTitles.ts'), bar = code('features/media/components/SelectionBar.tsx')
  for (const [name, s] of [['a title\'s page', page], ['several at once', many]]) for (const f of ['movieStep(', 'showStep(', 'allAiredWatched(', 'airedUnwatched(', 'atTheirTime(', 'completedMovie(', 'completedShow(']) eq(s.includes(f), true, `${name} goes by ${f}…)`)
  eq(/status === '(completed|watching|wishlist)' &&/.test(page.slice(page.indexOf('handleStatusChange'), page.indexOf('const spreadDialog'))), false, 'the page keeps no rule of its own')
  for (const [name, s] of [['several at once', many], ['the Queue', code('features/media/queue/useQueueAddCheck.ts')]]) eq([asks(s) > 0, asks(s)], [true, asides(s)], `${name}: no question under a message`)
  eq([/supabase/.test(bar), /supabase/.test(many)], [false, false], 'the database is the api\'s')
  const back = code('features/media/api/notWatchedApi.ts')
  eq([/before\.status === 'watching' && before\.rewatch_round == null && now\.rewatch_round != null\) await save\(\{ rewatch_round: null \}\)/.test(back), /putStatusBack\('movie', entryId, was\.before\)/.test(back), /putStatusBack\(t\.type, t\.entry\.id, before\)/.test(many), /patch\(t, before\)\)\n\}/.test(many)], [true, true, true, true], 'one way back to a status, and it leaves no rewatch nobody asked for')
  eq(/fetchEntryStates\('movie'[\s\S]{0,120}fetchEntryStates\('tv'/.test(many), true, 'a Retry plans from the database, not the screen')
  eq(/takeMovieWatches[\s\S]*putMovieWatchesBack/.test(code('features/media/hooks/useWatches.ts')), true, 'Not watched is one write for both')
  eq([/useQueueAddCheck/.test(code('features/media/components/AddToListMenu.tsx')), /<AddToListMenu/.test(bar) && /<AddToListMenu/.test(page)], [true, true], 'one menu of lists, with the Queue\'s question')
  eq([/\[data-hold\]/.test(code('app/longPressTips.ts')), /data-hold=\{hold/.test(code('features/media/components/PosterTile.tsx')), /closest<HTMLElement>\('\[data-hold\]'\)/.test(code('features/media/hooks/useHoldPress.ts'))], [true, true, true], 'a cover that is held shows no tip')
  eq([/\[aria-modal="true"\]/.test(code('app/serviceWorkerUpdate.ts')), /setAttribute\('aria-modal', 'true'\)/.test(many)], [true, true], 'a new version waits for a run, as for a popup')
  console.log(`verify-media-many: all ${n} checks passed`)
  process.exit(0)
})()
