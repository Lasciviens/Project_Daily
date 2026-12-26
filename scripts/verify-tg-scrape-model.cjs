#!/usr/bin/env node
/**
 * verify-tg-scrape-model.cjs — the Scrape page's pure decisions
 * (src/features/games/test-game/components/scrape/tgScrapeModel.ts) against
 * the real modules, through sucrase (no test framework in this repo).
 *
 *   node scripts/verify-tg-scrape-model.cjs
 */
require('sucrase/register')
const M = require('../src/features/games/test-game/components/scrape/tgScrapeModel.ts')
const P = require('../src/features/games/scraper/ssPlan.ts')
const A = require('../src/features/games/scraper/ssAnswers.ts')

let passed = 0
const failures = []
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) passed++
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`)
}
const ok = (c, l) => eq(!!c, true, l)

const platform = (o = {}) => ({ id: 'p1', is_primary_variant: true, esde_system: 'genesis', esde_path: './Sonic The Hedgehog (USA, Europe).md', release_date: null, region: null, rating: null, ...o })
const game = (o = {}) => ({
  id: 'g1', title: 'Sonic The Hedgehog (USA, Europe)', description: null, release_year: 1991, publisher: 'SEGA', developer: null,
  genres: [], modes: null, players: '1', age_rating: null, series_name: null, primary_cover_url: 'https://x/cover.webp',
  screenshot_url: null, fanart_url: null, external_source: 'esde', external_ref: null, platforms: [platform()], ...o,
})

// ── Search form ──
eq(M.cleanSearchName('Sonic The Hedgehog (USA, Europe) [!]'), 'Sonic The Hedgehog', 'region and dump tags stripped')
eq(M.cleanSearchName('Contra III [Hack by X] (MSU1)'), 'Contra III', 'every bracket group stripped')
let f = M.formForGame(game())
eq([f.name, f.system, f.filename, f.jeuId], ['Sonic The Hedgehog', 'genesis', 'Sonic The Hedgehog (USA, Europe).md', ''], 'form from a game')
eq(M.formForGame(game({ external_source: 'screenscraper', external_ref: '5' })).jeuId, '5', 'an old-scraper match prefills its id')
eq(M.formForGame(game({ ss_jeu_id: '77' })).jeuId, '77', 'the ss_jeu_id marker prefills its id')
ok(M.isScraped({ external_source: 'esde', ss_jeu_id: '77' }) && !M.isScraped({ external_source: 'esde' }), 'scraped = ss_jeu_id (never external_source, which ES-DE owns)')
{
  const hashes = { size: 524288, crc32: 'f9394e97', md5: 'a'.repeat(32), sha1: 'b'.repeat(40), content_size: 9, content_crc32: '00000001' }
  const h = M.formForGame(game(), hashes)
  eq([h.size, h.crc, h.md5, h.sha1, h.filename, h.useRom], ['524288', 'f9394e97', 'a'.repeat(32), 'b'.repeat(40), 'Sonic The Hedgehog (USA, Europe).md', true], 'the Odin\'s size and hashes of the file fill the form')
  eq([M.formProblem(h), M.fieldErrors(h)], [null, {}], '…and it can search at once')
  eq(M.formToRequest(h).rom, { filename: 'Sonic The Hedgehog (USA, Europe).md', size: 524288, crc: 'f9394e97', md5: 'a'.repeat(32), sha1: 'b'.repeat(40), serial: null }, '…with all of them')
  eq(M.formForGame(game(), null), M.formForGame(game()), 'none known: the form as it was')
}

// ── RetroAchievements ──
{
  const ra = (by, flags = ['retroachievement']) => ({ matched_by: by, rom: { flags } })
  eq([M.playsRetroAchievements(ra(['hash', 'name'])), M.playsRetroAchievements(ra(['filename', 'name'])), M.playsRetroAchievements(ra(['filename_guess'])), M.playsRetroAchievements(ra(['name'])),
    M.playsRetroAchievements(ra(['hash'], ['best'])), M.playsRetroAchievements({ matched_by: ['hash'], rom: null })], [true, false, false, false, false, false], 'the mark: only for a dump matched by the file\'s hash — a verified name may be another file')
  eq([M.playsRetroAchievements(ra(['name']), true), M.playsRetroAchievements(ra(['hash']), false)], [true, false], 'a saved game goes by what its save proved')
  const g = rom_status => ({ platforms: [{ id: 'p', is_primary_variant: true, rom_status }] })
  eq([M.savedByHash({ verified_rom: true, matched_by: ['hash'] }, g(null)), M.savedByHash({ verified_rom: true, matched_by: ['name'] }, g('verified')), M.savedByHash({ verified_rom: true, matched_by: ['filename'] }, g(null)),
    M.savedByHash({ verified_rom: false, matched_by: ['hash'] }, g('verified')), M.savedByHash({}, g('verified'))], [true, true, false, false, false], 'saved by hash: found so, or "ROM verified" — and never when the save did not prove the file')
}

// ── The line about ScreenScraper's servers ──
eq([M.serversLine(null), M.serversLine({ state: 'ok', cpu: 40 })], [null, null], 'nothing when all is well or nothing is known')
ok(/very busy/.test(M.serversLine({ state: 'busy', cpu: 87 }).text) && /87%/.test(M.serversLine({ state: 'busy', cpu: 87 }).title), 'busy, with the figure in the tooltip')
ok(/closed/.test(M.serversLine({ state: 'closed', cpu: null }).text) && !/null/.test(M.serversLine({ state: 'closed', cpu: null }).title), 'closed, without a figure')

eq(M.formForGame(null), { ...M.EMPTY_FORM, useRom: false }, 'no game → empty form, name search only')
eq(M.romFilled(f), 1, 'filename counts as ROM info')
eq(M.formToRom({ ...f, crc: 'F9394E97', size: '524288' }), { filename: 'Sonic The Hedgehog (USA, Europe).md', size: 524288, crc: 'F9394E97', md5: null, sha1: null, serial: null }, 'form → ROM query')
eq(M.formToRom(M.EMPTY_FORM), null, 'no ROM info → null')
eq(M.formProblem(M.EMPTY_FORM), 'Type a name to search for.', 'empty form cannot search')
eq(M.formProblem({ ...M.EMPTY_FORM, name: 'x', useName: false }), 'Add ROM info (a file name, a hash or an id) — or search by name.', 'a switched-off name does not count')
eq(M.formProblem({ ...M.EMPTY_FORM, crc: 'zz' }), 'Fix the highlighted ROM info first.', 'an invalid hash blocks the search')
eq(M.formProblem({ ...M.EMPTY_FORM, jeuId: '5' }), null, 'an id alone can search')

// ── Candidate helpers ──
const cand = {
  jeu_id: '5', matched_by: ['filename', 'name'], system: { id: 1, name: 'Megadrive' },
  values: { title: 'Sonic The Hedgehog', description: 'Fast', release_year: 1991, publisher: 'SEGA', genres: ['Platform'], players: '1', rating: 80, release_date: '1991-06-23' },
  media: [
    { type: 'box-2D', region: 'us', token: 'box-2D(us)', ep: 'img', size: 900000 },
    { type: 'box-2D', region: 'eu', token: 'box-2D(eu)', ep: 'img', size: 800000 },
    { type: 'ss', region: null, token: 'ss', ep: 'img', size: 3000 },
    { type: 'manuel', region: 'eu', token: 'manuel(eu)', ep: 'manual', size: 2500000 },
    { type: 'flyer', region: null, token: 'flyer', ep: 'img', size: null },
    { type: 'mystery-type', region: null, token: 'mystery-type', ep: 'img', size: null },
    { type: 'mixrbv1', region: null, token: 'mixrbv1', ep: 'img', size: 100 },
  ],
  names: [], synopses: [], flags: [],
}
ok(M.isExact(cand) && !M.isExact({ matched_by: ['name'] }), 'exact = found by more than a name')
eq(M.candidateLine(cand), 'Megadrive · 1991', 'result line: system · year')
eq(M.mediaCount(cand), '7 images & files', 'file count')

// ── Field review ──
const rows = M.fieldRows(game(), cand)
const row = f => rows.find(r => r.field === f)
eq([row('description').currentEmpty, row('description').theirsEmpty], [true, false], 'empty field vs a value')
ok(row('publisher').same, 'identical value detected')
eq(row('cover').theirs, 'box-2D', 'cover: theirs is the media type when a file exists')
eq(row('fanart').theirsEmpty, true, 'no fanart file → nothing to offer')
eq(row('rating').current, null, 'platform field read from the primary variant')
const prefs = P.defaultPrefs()
eq(M.initialChoice(row('description'), 'fill'), 'fill', 'fill an empty field')
eq(M.initialChoice(row('title'), 'fill'), 'keep', 'fill never touches a filled field')
eq(M.initialChoice(row('title'), 'replace'), 'replace', 'replace policy → Replace')
eq(M.initialChoice(row('publisher'), 'replace'), 'keep', 'same value → Keep')
eq(M.initialChoice(row('fanart'), 'fill'), 'keep', 'nothing offered → Keep')
ok(M.writes(row('description'), 'fill'), 'fill writes an empty field')
ok(!M.writes(row('title'), 'fill') && M.writes(row('title'), 'replace'), 'replace writes, fill does not, on a filled field')
ok(!M.writes(row('cover'), 'replace', 'on_demand') && M.writes(row('cover'), 'replace', 'store'), 'an image field writes only when its media is saved')
eq(M.choiceToPolicy('keep'), 'skip', 'Keep = skip')

// ── Media review ──
const mrows = M.mediaRows(cand, prefs)
eq(mrows.map(r => r.type), ['box-2D', 'ss', 'mixrbv1', 'flyer', 'manuel', 'mystery-type'], 'catalogue order, unknown types last')
eq(mrows[0].chosen.region, 'eu', 'region order picks the EU box')
eq(mrows.find(r => r.type === 'manuel').mode, 'on_demand', 'a manual defaults to Link')
eq(mrows.find(r => r.type === 'mixrbv1').mode, 'skip', 'composites default to Skip')
eq(mrows.find(r => r.type === 'mystery-type').mode, 'on_demand', 'an unknown image type is shown online')
ok(!mrows.find(r => r.type === 'manuel').canStore, 'a manual can never be saved')
eq(M.groupMediaRows(mrows).map(g => g.key), ['box', 'screens', 'art', 'extras', 'documents'], 'groups keep catalogue order')
eq(M.mediaRows(cand, { ...prefs, media: { manuel: 'store' } }).find(r => r.type === 'manuel').mode, 'on_demand', 'store is never offered for a manual')

// ── Summary ──
const plan = mrows.map(r => ({ row: r, mode: r.mode, entry: r.chosen }))
const choices = Object.fromEntries(rows.map(r => [r.field, M.initialChoice(r, prefs.fields[r.field])]))
const s = M.applySummary(rows, choices, plan, 1)
eq([s.store, s.onDemand, s.skip], [2, 3, 1], 'modes counted')
ok(s.bytes > 0 && s.bytes < 200_000, 'stored bytes estimated from capped sizes')
eq(M.estimateStored({ type: 'ss', size: 3000 }, 1), 3000, 'a small original is not inflated')
eq(M.estimateStored({ type: 'box-2D', size: 900000 }, 1), 70000, 'a big original is capped at the resized typical size')
ok(/2 images copied \(≈ .+\) · 3 shown online/.test(M.summaryText(s)), 'summary text')
eq(M.summaryText({ fields: 0, store: 0, onDemand: 0, skip: 3, bytes: 0 }), 'Nothing selected to save', 'empty summary')
eq([M.formatBytes(512), M.formatBytes(2048), M.formatBytes(5 * 1024 * 1024), M.formatBytes(null)], ['512 B', '2 KB', '5.0 MB', '—'], 'formatBytes')
eq([M.display(null), M.display(['a', 'b']), M.display(80), M.display(7.25)], ['—', 'a, b', '80', '7.3'], 'display')

// ── Journal: only the newest apply of a game can be undone ──
const J = require('../src/features/games/scraper/ssJournal.ts')
const jr = (id, run, game, decision, at, undid) => ({ id, run_id: run, game_id: game, decision, matched_title: 'T', created_at: at, written_values: undid ? { undid } : {} })
const rows1 = [
  jr('a1', 'r1', 'g1', 'applied', '2026-09-01T10:00:00Z'),
  jr('a2', 'r2', 'g1', 'applied', '2026-09-02T10:00:00Z'),
  jr('u2', 'r2', 'g1', 'undone', '2026-09-03T10:00:00Z', 'a2'),
  jr('b1', 'r2', 'g2', 'applied', '2026-09-02T10:00:00Z'),
]
eq(J.undoableApplies(rows1).has('g1'), false, 'after undoing the newest apply, the older one does NOT become undoable (its copies are gone)')
eq(J.undoableApplies(rows1).get('g2').id, 'b1', 'another game of the same run is still undoable')
const rows2 = [
  jr('c1', 'r3', 'g3', 'applied', '2026-09-01T10:00:00Z'),
  jr('c2', 'r3', 'g3', 'applied', '2026-09-01T11:00:00Z'),
  jr('uc1', 'r3', 'g3', 'undone', '2026-09-01T12:00:00Z', 'c1'),
]
eq(J.undoableApplies(rows2).get('g3').id, 'c2', 'undone is per row: undoing an older apply of the same run leaves the newer one undoable')
const legacy = [jr('d1', 'r4', 'g4', 'applied', '2026-09-01T10:00:00Z'), jr('ud', 'r4', 'g4', 'undone', '2026-09-01T11:00:00Z')]
eq(J.undoableApplies(legacy).has('g4'), false, 'an old undone row (no id) still undoes its run')
const runs = J.recentRuns(rows1)
eq(runs.map(r => [r.run_id, r.undoable, r.games.length]), [['r2', 1, 2], ['r1', 0, 1]], 'recent runs: newest first, with what can still be undone')

// ── A Fix all of the whole library is one run, longer than one answer of the database ──
const journalChecks = (async () => {
  const at = i => new Date(Date.UTC(2026, 11, 24, 12) - i * 1000).toISOString()
  const long = [
    ...Array.from({ length: 2300 }, (_, i) => jr(`l${i}`, 'long', `gl${i}`, 'applied', at(i))),
    ...Array.from({ length: 40 }, (_, i) => jr(`o${i}`, `old${i}`, `go${i}`, 'applied', at(5000 + i))),
    ...Array.from({ length: 1500 }, (_, i) => jr(`p${i}`, 'oldest', `gp${i}`, 'applied', at(9000 + i))),
  ]
  const asked = []
  const page = (from, to) => { asked.push(from); return Promise.resolve({ data: long.slice(from, Math.min(to + 1, from + J.JOURNAL_PAGE)), error: null }) }
  const read = await J.readJournalFor(12, page)
  const shown = J.recentRuns(read.rows, 12)
  eq([shown.length, shown[0].run_id, shown[0].games.length, shown[0].undoable], [12, 'long', 2300, 2300], 'Recent saves: a run of 2\u00a0300 games is listed, and undone, whole')
  eq(asked, [0, 1000, 2000], 'and no more is read than the runs shown need')
  eq((await J.readJournalFor(12, () => Promise.resolve({ data: null, error: { code: '42P01' } }))).error.code, '42P01', 'a failed read is said, never shown as "nothing saved"')

  // What a new Fix all skips: the games not found last time, from the whole journal (the oldest rows are the ones a cut read forgets).
  const rows = [{ game_id: 'again', decision: 'applied' }, ...Array.from({ length: 9_000 }, (_, i) => ({ game_id: `s${i}`, decision: 'applied' })), ...Array.from({ length: 998 }, (_, i) => ({ game_id: `n${i}`, decision: 'no_match' })), { game_id: 'again', decision: 'no_match' }]
  const table = { select: () => table, in: () => table, order: () => table, limit: n => Promise.resolve({ data: rows.slice(0, Math.min(n, 3000)), error: null }), range: (from, to) => Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }) }
  const Module = require('node:module'), load = Module._load
  Module._load = function (request, ...rest) { return /integrations\/supabase\/client$/.test(request) ? { supabase: { from: () => table } } : load.call(this, request, ...rest) }
  // It reads import.meta.env, which Node gives only to a module of the other kind.
  const file = require.resolve('../src/features/games/scraper/ssApi.ts'), compile = Module._extensions['.ts']
  Module._extensions['.ts'] = (m, f) => (f === file ? m._compile(require('sucrase').transform(require('node:fs').readFileSync(f, 'utf8').replaceAll('import.meta.env', '({})'), { transforms: ['typescript', 'imports'] }).code, f) : compile(m, f))
  const { fetchKnownNoMatches } = require(file)
  Module._extensions['.ts'] = compile
  Module._load = load
  const none = await fetchKnownNoMatches()
  eq([none.size, none.has('n997'), none.has('again')], [998, true, false], 'the games not found last time come from all 10\u00a0000 rows of the journal; one found since is not among them')
})()

// ── Field rows follow what the server writes ──
const pr = (o = {}) => platform({ esde_assets: { a: { category: 'fanart', url: 'https://x/esde-fan.jpg', sha256: 'x', size: 1, mime: 'image/jpeg' } }, ...o })
const cm = { ...cand, media: [...cand.media, { type: 'fanart', region: null, token: 'fanart', ep: 'img', size: 5000 }], matched_by: ['name'], values: { ...cand.values, region: 'eu', version_title: 'Rev A' } }
const rowsH = M.fieldRows(game({ platforms: [pr()] }), cm)
const fan = rowsH.find(r => r.field === 'fanart')
eq([fan.fromHandheld, fan.currentEmpty, fan.current], [true, false, 'https://x/esde-fan.jpg'], 'fan art the handheld shows is yours (Replace, never a silent Fill)')
eq(M.initialChoice(fan, 'fill'), 'keep', 'fill leaves a handheld picture alone')
eq(rowsH.find(r => r.field === 'region').theirsEmpty, true, 'a name match offers no dump region (the server would drop it)')
eq(rowsH.find(r => r.field === 'rom_status').theirsEmpty, true, 'ROM verified only from a hash')
const rowsX = M.fieldRows(game({ platforms: [pr()] }), { ...cm, matched_by: ['hash'] })
eq([rowsX.find(r => r.field === 'region').theirs, rowsX.find(r => r.field === 'rom_status').theirs], ['eu', 'verified'], 'a hash match offers the region and ROM verified')
eq(M.handheldCategories(game({ platforms: [pr()] })), ['fanart'], 'the handheld categories of the primary copy')
ok(M.summaryText({ fields: 1, store: 2, onDemand: 0, skip: 0, bytes: 1000 }, 'budget').includes('online where the budget is full'), 'the save bar says when the budget blocks copies')

// ── Storage change of one save ──
const now = { screenscraperBytes: 589 * 1024, screenscraperFiles: 3, recordBytes: 60 * 1024, handheldBytes: 540 * 1024, totalBytes: 1200 * 1024 }
const ch = M.storageChange(now, 68 * 1024, 76 * 1024, true)
eq([ch.before, ch.recordAfter, ch.after, ch.delta], [1200 * 1024, 60 * 1024, (1200 - 589 - 60 + 68 + 60) * 1024, (68 - 589) * 1024], 're-scrape: old copies out, new copy in, record assumed the same size')
eq([ch.ssBefore, ch.ssAfter], [649 * 1024, 128 * 1024], 'the ScreenScraper part before and after')
const first = M.storageChange({ ...now, screenscraperBytes: 0, screenscraperFiles: 0, recordBytes: 0, totalBytes: 540 * 1024 }, 68 * 1024, 90 * 1024, false)
eq([first.recordAfter, first.delta], [30 * 1024, 98 * 1024], 'first scrape: a new record is its JSON ÷ 3')
eq(M.storageChange(null, 0, 3000, false).after, 1000, 'no storage figures yet: counts only what the save adds')
eq([M.formatDelta(-520 * 1024), M.formatDelta(68 * 1024), M.formatDelta(200)], ['−520 KB', '+68 KB', 'no change'], 'the change reads as + / − / no change')

// Copy size estimates follow the real copies once there are enough of them.
eq(M.measuredCopyAverage([{ category: 'screenscraper', files: 4, bytes: 400000 }]), null, 'under 5 copies: no measured average')
eq(M.measuredCopyAverage([{ category: 'screenscraper', files: 10, bytes: 300000 }]), 30000, 'measured average of stored copies')
eq(M.estimateStored({ type: 'box-2D', size: null }, 1, 30000), 30000, 'box art estimated at the measured average')
eq(M.estimateStored({ type: 'fanart', size: null }, 1, 30000), 60000, 'fan art stays twice the typical box (140k/70k)')
eq(M.estimateStored({ type: 'box-2D', size: 12000 }, 1, 30000), 12000, 'never more than their original')
eq(M.estimateStored({ type: 'box-2D', size: null }, 1), 70000, 'no copies yet: the typical size')

// ── The function's answers, checked where they enter (ssAnswers.ts) ──
const says = f => { try { return f() } catch (e) { return `error: ${e.message}` } }
const found = { jeu_id: '12', values: { title: 'Kite Harbour' }, system: { id: 4, name: 'Super Nintendo' }, matched_by: ['name'], flags: [], media: [], names: [], synopses: [] }
const NO_LIST = 'error: ScreenScraper’s function answered without a list of results. Nothing was saved — try again.'
eq([{}, null, 'ok', { status: 'ok', candidates: null }].map(x => says(() => A.readSearchAnswer(x))), Array(4).fill(NO_LIST), 'a search answer without its list is said in plain words, never read as "nothing found"')
eq(A.readSearchAnswer({ status: 'ok', candidates: [found, { jeu_id: '13' }, null] }), { status: 'ok', candidates: [found], outcomes: [], system: null, remaining_today: null }, '…a result the page could not draw is left out, and what is missing beside the list is filled in')
eq(says(() => A.readSearchAnswer({ status: 'ok', candidates: [{ jeu_id: '13' }] })), 'error: ScreenScraper’s function answered in a form the app does not know. Nothing was saved — try again.', '…none it could draw is an error too')
eq(A.readSearchAnswer({ status: 'ok', candidates: [], outcomes: [], stopped: { kind: 'closed', message: 'x' } }).candidates, [], 'nothing found, and a refusal, stay what they are')
eq(says(() => A.readFindAnswer({})), NO_LIST, 'a lookup round without its list: an error, not ten games gone from the library')
eq(A.readFindAnswer({ status: 'ok', results: [{ game_id: 'a', outcome: 'match', candidate: found }, { game_id: 'b', outcome: 'match', candidate: {} }, { game_id: 'c', outcome: 'no_match' }] }).results.map(r => r.outcome), ['match', 'error', 'no_match'], '…a match without a readable entry is that game\'s failure only')
eq([A.readFindAnswer({ status: 'quota_exhausted', message: 'x' }).results, A.readApplyBatchAnswer({ status: 'quota_exhausted' }).results], [[], []], 'the allowance floor has no list and is no error')
eq([says(() => A.readApplyBatchAnswer({})), says(() => A.readApplyAnswer({ status: 'ok' }))], Array(2).fill('error: ScreenScraper’s function did not say what was saved. Look at the game before you save it again.'), 'a save that does not say what it did is not called a failure to write')
{
  const api = require('fs').readFileSync(require('path').join(__dirname, '../src/features/games/scraper/ssApi.ts'), 'utf8')
  eq([/return readSearchAnswer\(raw\)/, /readFindAnswer\(await invoke\(\{ action: 'find_batch'/, /readApplyBatchAnswer\(await invoke\(\{ action: 'apply_batch'/, /readApplyAnswer\(await invoke\(\{ action: 'apply'/].map(re => re.test(api)), [true, true, true, true], 'every lookup and save goes through these readers')
}

journalChecks.catch(e => failures.push(`the journal: ${e.message}`)).then(() => {
  if (failures.length) {
    console.error(`✗ ${failures.length} failed, ${passed} passed\n`)
    for (const x of failures) console.error('  ✗ ' + x)
    process.exit(1)
  }
  console.log(`✓ verify-tg-scrape-model: ${passed} assertions passed`)
})
