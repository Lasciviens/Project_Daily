#!/usr/bin/env node
/*
 * Verification — the Games page's frame and Library (the owner's look C, 24.12.2026): where a link, a saved state and
 * Back land; what the tabs count; and that the Library never puts all its games into the page.
 *   1. addresses: the new ones round-trip, the old ones (section=wishlist, =completed, =analytics, =scrape, =igdb,
 *      =advanced) open what replaced them;
 *   2. the saved page state of every earlier version upgrades, nothing the owner had filtered is lost;
 *   3. the Fix tab's number is the sum of its three lists, counted as those lists count;
 *   4. the window of the cover grid: the screen is always inside it, it stays small, the page keeps its height, and a
 *      new layout (a turned phone) keeps the same games on screen;
 *   5. the page itself: in the app's own scroller and tokens, the Fix all runner on every screen, no way in lost.
 * Run: node scripts/verify-games-places.cjs
 */
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const G = '../src/features/games/test-game/'
const P = require(`${G}tgPlaces.ts`)
const S = require(`${G}tgStoreMigrate.ts`)
const F = require(`${G}tgFixCounts.ts`)
const W = require('../src/shared/list/gridWindow.ts')

let n = 0
const ok = (a, b, what) => { assert.deepStrictEqual(a, b, what); n++ }
const yes = (c, what) => { assert.ok(c, what); n++ }
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src/features/games/test-game', f), 'utf8')
/** Source without comments, so a comment can't pass or fail a check. */
const code = f => read(f).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const from = q => { const u = new URLSearchParams(q); return P.placeFromUrl(u.get('section'), u.get('platform'), u.get('status')) }
const to = p => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(P.urlFromPlace(p))) if (v) u.set(k, v); return decodeURIComponent(u.toString()) }
const place = (section, platform = 'all', statuses = []) => ({ section, platform, statuses })

// ── 1. The address ──────────────────────────────────────────────────────────
ok(from(''), null, 'a plain /games names nothing')
ok(from('section=queue'), place('queue'), 'a screen')
ok(from('platform=PS2'), place('library', 'ps2'), 'a platform alone is the Library on it')
ok(from('status=wishlist'), place('library', 'all', ['wishlist']), 'a status alone is the Library narrowed to it')
ok(from('platform=snes&status=playing,backlog'), place('library', 'snes', ['playing', 'backlog']), 'several statuses, with a platform')
ok(from('status=bogus,Dropped, dropped'), place('library', 'all', ['dropped']), 'unknown and doubled statuses are left out')
ok(from('section=bogus&platform=gc'), place('library', 'gc'), 'an unknown section falls back to the Library')
ok(from('section=queue&platform=gc&status=playing'), place('queue'), 'only the Library has a platform and a status')
// The old addresses
ok(from('section=wishlist'), place('library', 'all', ['wishlist']), 'old: Wishlist is the Library with that status')
ok(from('section=completed&platform=steam'), place('library', 'steam', ['completed']), 'old: Completed keeps the platform it named')
ok(from('section=analytics'), place('stats'), 'old: Analytics is Stats')
ok(from('section=scrape'), place('scrape'), 'old: Scrape opens one game, as it did (More → Scrape one)')
ok(from('section=igdb'), place('igdb'), 'old: IGDB (More)')
ok(from('section=advanced'), place('fix'), 'old: Advanced is Fix, where Needs review and Duplicates are')
ok(from('section= Analytics '), place('stats'), 'case and spaces are forgiven')
ok(from('section=backlog'), place('library'), 'the Backlog section removed long ago still opens the Library')
for (const p of [place('library'), place('library', 'gc'), place('library', 'all', ['wishlist']), place('library', 'snes', ['playing', 'dropped']), ...P.TG_SECTIONS.filter(s => s !== 'library').map(s => place(s))]) {
  const q = to(p)
  ok(q === '' ? place('library') : from(q), p, `the address round-trips (${q || 'a plain /games'})`)
}
ok(to(place('library')), '', 'the whole Library leaves the address clean')
ok(P.TG_SECTIONS.map(P.tabOf), ['library', 'queue', 'fix', 'stats', 'fix', 'fix', 'fix', null, null, null, null], 'Fix stays lit over its three lists; More\'s screens light no tab')

// ── 2. The saved page state ─────────────────────────────────────────────────
const V = S.TG_STORE_VERSION
const up = (p, v) => S.cleanPersisted(S.migrateTgPersisted(p, v))
ok(V, 6, 'the store is on version 6')
ok(S.migrateTgPersisted({ platform: 'others', section: 'library' }, 3).platform, 'all', 'v4: a saved Others shelf opens every platform')
ok(S.migrateTgPersisted({ sort: 'title' }, 0).sort, 'recent', 'v1: the old Title default moves to Last played')
ok(S.migrateTgPersisted({ sort: 'rating' }, 0).sort, 'rating', 'v1: a real sort choice stays')
ok(S.migrateTgPersisted({ section: 'backlog' }, 4).section, 'library', 'v5: a saved Backlog section opens the Library')
// A state as version 5 really wrote it
const five = over => ({ section: 'library', platform: 'all', sort: 'recent', view: 'shelf', advancedTab: 'review', detailCollapsed: false, analyticsTab: 'overview', navCollapsed: true, showHidden: true, ...over })
{
  const kept = up(five({ platform: 'snes', sort: 'playtime', analyticsTab: 'health' }), 5)
  ok([kept.section, kept.platform, kept.sort, kept.showHidden, kept.analyticsTab, kept.statuses], ['library', 'snes', 'playtime', true, 'health', []], 'v6: platform, sort, Show hidden and the Stats tab stay')
  ok(kept.view, 'grid', 'v6: the bookshelf gave way to the covers')
  ok(['advancedTab', 'navCollapsed', 'detailCollapsed'].filter(k => k in kept), [], 'v6: what no longer exists is dropped')
}
ok(up(five({ view: 'list' }), 5).view, 'list', 'v6: a saved List stays')
for (const s of ['wishlist', 'completed']) {
  const m = up(five({ section: s, platform: 'snes' }), 5)
  ok([m.section, m.statuses, m.platform], ['library', [s], 'all'], `v6: a saved ${s} view opens the Library with that status, on every platform as it was`)
}
ok(up(five({ section: 'analytics' }), 5).section, 'stats', 'v6: Analytics is Stats')
for (const [tab, section] of [['review', 'review'], ['duplicates', 'duplicates'], ['steam', 'steam'], ['playstation', 'playstation'], ['tiers', 'fix']]) {
  ok(up(five({ section: 'advanced', advancedTab: tab }), 5).section, section, `v6: a saved Advanced → ${tab} opens ${section}`)
}
ok(up(five({ section: 'queue' }), 5).section, 'queue', 'v6: the queue stays')
ok(up({ advancedTab: 'scraper', section: 'advanced' }, 2).section, 'scrape', 'v3, then v6: a saved ScreenScraper tab opens Scrape')
ok(up(undefined, 0), { sort: 'recent', section: 'library', statuses: [], view: 'grid' }, 'nothing saved starts on the Library')
{
  const now = { section: 'library', platform: 'gc', statuses: ['wishlist'], view: 'list', sort: 'added' }
  ok(up(now, V), now, 'a current state is left alone')
  ok(S.cleanPersisted({ section: 'nonsense', statuses: ['x', 'playing'], view: 'shelf' }), { section: 'library', statuses: ['playing'], view: 'grid' }, 'a state no version wrote opens the Library, never a blank page')
}

// ── 3. The Fix tab's number ─────────────────────────────────────────────────
{
  const g = (id, o = {}) => ({ id, library: 'retro', ss_jeu_id: null, ...o })
  const games = [g('raw'), g('new', { ss_jeu_id: '12' }), g('old', { external_source: 'screenscraper' }), g('steam', { library: 'steam' }), g('raw2', { ss_jeu_id: undefined }), g('gone')]
  const pair = (key, ...ids) => ({ key, games: ids.map(id => ({ id })), extra: ids.length - 1 })
  const count = (sure, choices, review) => F.fixCounts(games, sure, choices, new Set(review), new Set(['gone']))
  const c = count([pair('a', 'new', 'old'), pair('b', 'x', 'y', 'z'), pair('c', 'p', 'q')], { c: { out: true }, a: { keep: 'x' } }, ['m', 'n'])
  ok([c.unscraped, c.notFound, c.duplicates, c.review, c.total], [2, 1, 3, 2, 7], 'what Fix all can still look up + the copies Merge all would merge (not the ones taken out) + Needs review; a game not found last time is not in the number')
  ok(count([], {}, ['raw', 'm']).total, 3, 'a game that is not scraped and needs review counts once')
  ok([count([pair('a', 'raw', 'new')], {}, []).total, count([pair('a', 'raw', 'raw2', 'new')], {}, []).total, count([pair('a', 'raw', 'x', 'new')], {}, ['raw']).total], [2, 2, 3], '…and so does a duplicate whose copy waits in another list')
  ok(count([{ ...pair('a', 'o1', 'o2', 'h1'), extra: 1 }], {}, []).duplicates, 1, 'copies the Odin sent stay, so they are not in the number (owner, 25.12.2026)')
  ok(F.fixCounts([], [], {}, new Set(), new Set()).total, 0, 'an empty library has nothing to fix')
  yes(/export \{ isScraped \} from '\.\.\/\.\.\/tgFixCounts'/.test(read('components/scrape/tgScrapeModel.ts')), 'Not scraped\'s own list asks the same "is it scraped?"')
}

// ── 4. The window of the grid ───────────────────────────────────────────────
const phone = { cols: 3, rowH: 196, top: 220 }, laptop = { cols: 9, rowH: 233, top: 200 }, monitor = { cols: 14, rowH: 237, top: 200 }
for (const [name, shape, height, most] of [['phone', phone, 874, 130], ['laptop', laptop, 680, 260], ['monitor', monitor, 1130, 420]]) {
  const count = 1500, all = shape.top + Math.ceil(count / shape.cols) * shape.rowH
  let biggest = 0
  for (let depth = 0; depth <= all; depth += 97) {
    const w = W.windowFor(depth, height, shape, count)
    const topItem = Math.max(0, Math.floor((depth - shape.top) / shape.rowH)) * shape.cols
    const lastItem = Math.min(count, Math.max(0, Math.ceil((depth - shape.top + height) / shape.rowH)) * shape.cols)
    const seen = W.onScreen(depth, height, shape, count)
    assert.ok(w.from <= Math.min(topItem, count - 1) && w.to >= lastItem && w.from <= seen.from && w.to >= seen.to, `${name} at ${depth}: the screen is inside the window`)
    assert.ok(w.from % shape.cols === 0 && w.to > w.from, `${name} at ${depth}: whole rows, never empty`)
    // What is left out keeps its room: the page's height is the same whatever is in it.
    const r = W.roomAround(w, shape, count), rows = Math.ceil((w.to - w.from) / shape.cols)
    assert.ok(Math.abs(r.above + rows * shape.rowH + r.below - (all - shape.top)) < 0.01, `${name} at ${depth}: the page keeps its height`)
    biggest = Math.max(biggest, w.to - w.from)
  }
  yes(biggest <= most, `${name}: at most ${most} of 1,500 games in the page (${biggest})`)
  yes(W.REACH - W.NEAR >= 600, 'after a change the next one is a good way off')
  const first = W.firstPage({ width: name === 'phone' ? 402 : name === 'laptop' ? 1469 : 2450, height }, { width: 116, height: 190 })
  yes(first.from === 0 && first.to >= Math.ceil((height - shape.top) / shape.rowH) * shape.cols && first.to <= 160, `${name}: the first drawing fills the screen and no more than it needs (${first.to})`)
}
ok(W.windowFor(90000, 874, phone, 10), { from: 0, to: 10 }, 'a list that got shorter shows its games, wherever the page was')
ok(W.windowFor(0, 874, phone, 5), { from: 0, to: 5 }, 'a short list is whole')
ok(W.roomAround({ from: 30, to: 60 }, null, 100), { above: 0, below: 0 }, 'no room is guessed before the grid was measured')
{
  // A turned phone, a folding sidebar: the game at the top of the screen stays there.
  const depth = 9000, at = W.placeAt(depth, phone), item = Math.floor(at.row) * phone.cols
  const side = { cols: 5, rowH: 260, top: 200 }
  const there = W.depthOfPlace(at, side), row = Math.floor((there - side.top) / side.rowH)
  yes(row * side.cols <= item && item < (row + 1) * side.cols, 'after a turn the same game is in the top row')
  yes(Math.abs(W.depthOfPlace(at, phone) - depth) < 0.01, 'and turning back returns to the very same place')
  ok(W.placeAt(100, phone), null, 'with the list\'s start on screen there is nothing to hold')
  const mid = W.depthOf(700, 874, phone), w = W.windowFor(mid, 874, phone, 1500)
  yes(w.from <= 700 && w.to > 700, 'a game picked by Random or End is in the window it opens')
}

// ── 5. The page itself ──────────────────────────────────────────────────────
const page = code('TestGamePage.tsx'), nav = fs.readFileSync(path.join(__dirname, '../src/app/navigation.ts'), 'utf8')
yes(/<PageContainer/.test(page) && /<GamesHeader/.test(page), 'the app\'s own page frame')
yes(!/id: 'games'[^}]*fullHeight/.test(nav), 'the page scrolls in the app\'s <main>, not in a box of its own')
yes(/\{runner && <Suspense fallback=\{null\}><TgScrapeQueueRunner /.test(page) && !/section === '\w+' && <TgScrapeQueueRunner|TgScrapeQueueRunner/.test(code('page/GameScreen.tsx')), 'a Fix all run is carried by the page, on every screen')
yes(/run\.label/.test(code('page/GamesHeader.tsx')) && /setSection\(tab\)/.test(code('page/GamesHeader.tsx')) && /<FixAllRun\b/.test(code('page/FixHome.tsx')), 'and shows on the Fix tab, whose first screen has its card')
yes(/known && \(drawn \|\| section === 'fix'\) && <Suspense fallback=\{null\}><FixCounter /.test(page) && /useEffect\(\(\) => whenSettled\(qc, /.test(page), 'the tab\'s number is worked out once the library is drawn')
yes(/const FixHome = lazyPart\(/.test(page) && /AHEAD = \[GAME_POPUP, FixHome\]/.test(page), 'that screen is no part of the first download, and is there before the first tap')
// The Fix tab's three cards: each opens its list, and its button does the whole job.
const fix = code('page/FixHome.tsx')
for (const [what, re] of Object.entries({
  'Not scraped': /setSection\('unscraped'\)/, Duplicates: /setSection\('duplicates'\)/, 'Needs review': /setSection\('review'\)/, 'Fix all, on every unscraped game and never on a filter left over from the list': /useFixAll\(games, false, EVERY_UNSCRAPED\)[\s\S]*onClick=\{start\}>Fix all</, 'the Replace warning': /<ReplaceNote\b/,
  'Merge all, which asks first': /<MergeAllQuestion merge=\{merge\} open=\{asked &&/, 'All done': />All done</,
})) yes(re.test(fix), `the Fix tab has ${what}`)
yes(/<MergeAllQuestion\b/.test(code('components/TgSureDuplicates.tsx')) && (code('components/MergeAll.tsx').match(/<ConfirmDialog\b/g) ?? []).length === 1 && !/merge\.start/.test(fix + code('components/TgSureDuplicates.tsx')), 'both Merge all buttons ask the one question, and only its answer starts the merges')
const { fewNames } = require('../src/features/games/test-game/tgFixCounts.ts')
ok([fewNames(['Tiny Tundra', 'Kite Harbour', 'Dune Postman', 'Orbit Café']), fewNames(['A very long title of a game that goes on and on', 'B']), fewNames([])], [['Tiny Tundra', 'Kite Harbour'], ['A very long title of a game that goes on and on'], []], 'the first names that fit a card\'s line')
const mine = fs.readdirSync(path.join(__dirname, '../src/features/games/test-game/page')).filter(f => /\.tsx?$/.test(f))
for (const f of mine) {
  const src = code(`page/${f}`)
  yes(!/#[0-9a-fA-F]{3,8}\b(?![^'"`]*games)|var\(--tg-/.test(src.replace(/#\$\{|'#\/|`#\//g, '')), `page/${f}: tokens only, no colour of its own`)
  yes(!/\btg-[a-z-]+/.test(src), `page/${f}: no class of the older look`)
}
// Nothing on the page wears the older look any more (Stats and IGDB were the last, 25.12.2026): no class, no token, no stylesheet.
{
  const dir = path.join(__dirname, '../src/features/games')
  const all = fs.readdirSync(dir, { recursive: true }).map(String)
  const text = f => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  const tsx = all.filter(f => /\.tsx?$/.test(f))
  ok(tsx.filter(f => /(['"`\s])tg-[a-z]|var\(--(tg|st)\b|data-status=/.test(text(f))), [], 'no class, colour or status of the older look is left')
  ok(all.filter(f => /\.css$/.test(f)), [], 'and the page has no stylesheet of its own')
  const stats = tsx.filter(f => /components\/(igdb\/|(Tg|tg)Analytics|tgStats)/.test(f))
  yes(stats.length > 40, 'Stats and IGDB are looked at')
  ok(stats.filter(f => /text-\[[\d.]+px\]|rounded-\[\d+px\]|color-mix|rgba\(|#[0-9a-fA-F]{6}\b|<Dialog\b|<Listbox\b/.test(text(f))), [], 'they use the app\'s sizes, corners, colours, field list and drawer')
  ok(stats.filter(f => /<(Bar|CartesianGrid|XAxis)\b/.test(text(f)) && !/useChartColors\(\)/.test(text(f))), [], 'their charts take the app\'s chart colours')
}
const more = code('page/GamesMore.tsx'), bar = code('page/LibraryBar.tsx')
const shared = f => fs.readFileSync(path.join(__dirname, '..', 'src/shared', f), 'utf8')
yes(/aria-label=\{label\} aria-keyshortcuts=\{slash \? '\/' : undefined\}/.test(shared('components/ListBar.tsx')), 'the search says its name and its key')
for (const [what, re] of Object.entries({
  'New game': /label="New game"/, Random: /label="Random"/, List: /label="List"/, 'Show hidden': /label="Show hidden"/, Steam: /setSection\('steam'\)/,
  PlayStation: /setSection\('playstation'\)/, IGDB: /setSection\('igdb'\)/, 'Scrape one game': /setSection\('scrape'\)/, 'What to save': /openFields\(true\)/,
  Duplicates: /setSection\('duplicates'\)/, 'Left-out platforms': /openLeftOut\(true\)/, Refresh: /refresh\.run\(\)/,
})) yes(re.test(more), `More still leads to ${what}`)
for (const [what, re] of Object.entries({ search: /<ListSearch\s[^>]*label="Search games"/, status: /<FieldMultiSelect/, platform: /label="Platform"/, sort: /<SortPick value=\{sort\} options=\{SORTS\}/, 'genre and studio': /<GameFilterSheet/ })) {
  yes(re.test(bar), `the bar still has ${what}`)
}
const tiles = code('page/GameGrid.tsx') + code('page/GameList.tsx')
ok((tiles.match(/\bhere\.map\(g => </g) ?? []).length, 2, 'covers and rows draw only their window')
yes(/const here = useMemo\(\(\) => games\.slice\(from, to\)/.test(code('page/useGameWalk.ts')) && !/games\.map\(/.test(tiles), '…which is the part of the list around the screen')
yes(/data-game-id=\{game\.id\}/.test(code('page/GameTile.tsx')) && /data-game-id=\{game\.id\}/.test(code('page/GameList.tsx')), 'every tile names its game for the texts read ahead')
for (const f of ['page/GamesLibrary.tsx', 'page/GamesQueue.tsx']) yes(/useReadOnScreen\(/.test(code(f)), `${f}: the texts of the games on screen are read ahead`)
yes(/closest\('\[data-app-scroller\]'\)/.test(code('useTextsReadAhead.ts')), 'again after a scroll of the app\'s own scroller')
yes(!/fetch|supabase/.test(tiles + bar + more), 'nothing here reads or writes by itself')

console.log(`verify-games-places: ${n} assertions passed`)
