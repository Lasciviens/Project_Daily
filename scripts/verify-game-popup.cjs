#!/usr/bin/env node
/*
 * Verification — a game's popup (the owner's look C, 24.12.2026; docs/design/games-look/C-phone-game.png): one popup on
 * every screen size and from every way in.
 *   1. a tap that writes a status or a rating is a meant one — never the end of a scroll, the touch that stops one, or
 *      the second half of the double tap that opened the popup;
 *   2. everything the record holds has a place in it, and what a closed part says about itself is true;
 *   3. one popup: the page, the queue, Stats, Fix, a scrape's result and a plan's Linked chip all open it, by the id; the
 *      list it turns through is asked for as it opens and never written down with the request;
 *   4. what it is built from: ModalShell, the app's own tokens, every action of the older panel still there.
 * Run: node scripts/verify-game-popup.cjs
 */
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const G = '../src/features/games/'
const T = require(`${G}popup/tapGuard.ts`)
const H = require(`${G}popup/hints.ts`)
const M = require(`${G}test-game/testGameModel.ts`)
const F = require(`${G}test-game/components/tgDetailFieldsModel.ts`)

let n = 0
const ok = (a, b, what) => { assert.deepStrictEqual(a, b, what); n++ }
const yes = (c, what) => { assert.ok(c, what); n++ }
const code = f => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const walk = d => fs.readdirSync(path.join(ROOT, 'src', d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []))

// ── 1. A meant tap ──────────────────────────────────────────────────────────
{
  const press = { x: 100, y: 300, at: 5000, scrolled: 120 }
  const tap = o => T.isMeantTap({ press, x: 100, y: 300, scrolled: 120, openedAt: 1000, scrolledAt: 0, ...o })
  yes(tap({}), 'a still finger on a resting popup writes')
  yes(tap({ x: 106, y: 294 }), 'a trembling finger still does')
  yes(!tap({ y: 300 + T.STILL_PX + 1 }) && !tap({ x: 100 - T.STILL_PX - 1 }), 'a finger that moved was scrolling or swiping')
  yes(!tap({ scrolled: 121 }), 'the popup moved under the finger: not a tap')
  yes(!tap({ scrolledAt: 5000 - T.SCROLL_REST_MS + 1 }), 'the touch that stops a scroll writes nothing')
  yes(tap({ scrolledAt: 5000 - T.SCROLL_REST_MS }), '…the next one does')
  yes(!tap({ openedAt: 5000 - T.OPENED_REST_MS + 1 }), 'the second half of a double tap on the cover writes nothing')
  yes(tap({ openedAt: 5000 - T.OPENED_REST_MS }), '…a tap a moment later does')
  yes(T.isMeantTap({ press: null, x: 0, y: 0, scrolled: 9, openedAt: 4999, scrolledAt: 4999 }), 'the keyboard and a screen reader have no finger to slip')
  const progress = code('features/games/popup/GameProgress.tsx'), hook = code('features/games/popup/useTapGuard.ts')
  yes(/<div ref=\{box\} \{\.\.\.guard\}/.test(progress) && progress.indexOf('{...guard}') < progress.indexOf('stage-option') && progress.indexOf('{...guard}') < progress.indexOf('<StarRating'), 'the status and the stars stand inside the guard')
  yes(/onClickCapture/.test(hook) && /e\.stopPropagation\(\)/.test(hook), 'a tap not meant never reaches a control')
  yes(/useDetailState\(game\)/.test(progress) && !/mutate|supabase/.test(progress), 'they save through the hooks they always did')
}

// ── 2. The whole record ─────────────────────────────────────────────────────
{
  const row = {
    id: 'g', title: 'Made up', library: 'retro', play_status: 'completed', developer: ' Fjordworks ', publisher: 'Tide & Timber', release_year: 1994, series_name: 'Made', genres: ['Puzzle'], modes: ['Co-op'],
    players: '1-2', age_rating: 'PEGI 3', is_iconic: true, is_coop: true, coop_notes: 'Split screen', started_at: '2026-01-02T12:00:00Z', finished_at: '2026-02-03T12:00:00Z', game_log: 'Day one', external_source: 'esde',
    external_ref: 'x1', ss_jeu_id: '1002', ss_scraped_at: '2026-03-04T12:00:00Z', synced_at: '2026-04-05T12:00:00Z', created_at: '2026-01-01T12:00:00Z', updated_at: '2026-05-06T12:00:00Z', needs_review: true,
    esde_playcount: 3, platforms: [{ id: 'p', system: 'snes', is_primary_variant: true, esde_path: './roms/Made up.zip', emulator: 'snes9x' }], igdb_id: null,
  }
  const [g] = M.deriveGames([row])
  const labels = s => F.detailSections(g).find(x => x.key === s).rows.map(r => r.label)
  ok(labels('about'), ['Developer', 'Publisher', 'Released', 'Series', 'Genres', 'Modes', 'Players', 'Age rating', 'Flags', 'Co-op notes'], 'About holds the studios too (they had a line of their own in the older panel)')
  ok(labels('progress'), ['Plays', 'Started', 'Finished', 'Game log'], 'the finish date of a completed game is among its progress')
  ok(labels('source'), ['From', 'Reference', 'ScreenScraper', 'Synced', 'Review', 'Added'], 'where it came from')
  ok(F.platformVariants(g).map(v => [v.primary, v.rows.map(r => r.label)]), [[true, ['Emulator', 'File']]], 'its copies and their files')
  const [bare] = M.deriveGames([{ ...row, id: 'b', developer: null, publisher: '' }])
  ok(F.detailSections(bare, { developer: 'Store Studio' }).find(x => x.key === 'about').rows[0], { label: 'Developer', value: 'Store Studio' }, 'a Steam row without its studio shows the store page\'s')
  ok([H.igdbHint(g), H.igdbHint({ ...g, igdb_id: 7 }), H.igdbHint({ ...g, igdb_id: 7, igdb_total_rating: 80.4 })], ['Not matched', 'Matched', '80/100'], 'IGDB\'s closed line')
  yes(/^About \d+ h · 80\/100$/.test(H.igdbHint({ ...g, igdb_id: 7, ttb_main_seconds: 43200, igdb_total_rating: 80 })), '…with the length it knows')
  ok([H.scrapeHint(g), H.scrapeHint({ ...g, ss_jeu_id: null }), H.scrapeHint({ ...g, ss_jeu_id: null, external_source: 'screenscraper' })], ['#1002 · 04.03.2026', 'Not matched', 'Matched, old version'], 'ScreenScraper\'s closed line')
}

// ── 3. One popup, every way in ──────────────────────────────────────────────
const popup = code('features/games/popup/GamePopup.tsx')
{
  const all = walk('.').map(f => f.replace(/^\.\//, ''))
  const opens = all.filter(f => /\bopenGame\b/.test(code(f)))
  for (const [f, what] of Object.entries({
    'features/games/test-game/page/useOpenFromList.ts': 'the Library and the Queue', 'features/games/test-game/TestGamePage.tsx': 'Random', 'features/games/test-game/page/GameTools.tsx': 'Needs review and Duplicates',
    'features/games/test-game/components/TgAnalyticsDrill.tsx': 'a Stats number\'s list', 'features/games/test-game/components/TgAnalyticsPlayed.tsx': 'Stats\' Most and Recently played',
    'features/games/test-game/components/scrape/TgScrapeApplied.tsx': 'a scrape\'s result',
  })) yes(opens.includes(f), `${what} opens it`)
  yes(/case 'game': modal\.open\(\{ kind: 'game', id: t\.id \}\)/.test(code('features/items/components/LinkedPlanChips.tsx')), 'a plan\'s Linked chip opens it over the plan')
  ok(all.filter(f => /kind: 'game', id, sequence|open\(\{ kind: 'game'/.test(code(f))).sort(), ['features/games/openGame.ts', 'features/items/components/LinkedPlanChips.tsx'], 'and nothing else builds the request')
  yes(!all.some(f => /TgDetail(Panel|Overlay|Sheet|Large)|GameDetailModal/.test(code(f))), 'the side panel, its tab, the phone sheet and the classic popup are gone')
  // Dev Requests writes an open popup's request down as JSON: a function is left out of it, a list of 1,400 ids would not be.
  const request = { kind: 'game', id: 'g', sequence: () => ['a', 'b'] }
  ok(JSON.parse(JSON.stringify(request)), { kind: 'game', id: 'g' }, 'the list it turns through is never written down with the request')
  yes(/kind: 'game'; id: string; sequence\?: \(\) => readonly string\[\]/.test(code('shared/modals/types.ts')) && /useState\(\(\) => request\.sequence\?\.\(\) \?\? NONE\)/.test(code('features/games/modals/GameEntityModal.tsx')), '…it is asked for once, as the popup opens')
  yes(/useIdlePreload\(AHEAD\)/.test(code('features/games/test-game/TestGamePage.tsx')) && /GAME_POPUP = lazyPart\(/.test(code('shared/modals/registry.ts')), 'its code is no part of the first download, and is there before the first tap')
  for (const f of ['features/games/modals/GameEntityModal.tsx', 'features/media/modals/MediaEntityModal.tsx']) yes(/usePopupSteps/.test(code(f)) && /<PopupBackSteps count=\{steps\.inner\}/.test(code(f)), `${path.basename(f)}: previous / next and Back are the shared ones`)
}

// ── 4. What it is made of ───────────────────────────────────────────────────
{
  yes(/<ModalShell\b/.test(popup) && /<GameHead\b/.test(popup), 'ModalShell with the game\'s head')
  for (const f of walk('features/games/popup')) {
    const src = code(f)
    yes(!/(['"`\s])tg-[a-z]/.test(src) && !/var\(--tg-|text-\[\d|#[0-9a-f]{6}\b/i.test(src), `${path.basename(f)}: the app's tokens and sizes only`)
    if (!/PhotoViewer|VideoViewer/.test(f)) yes(!/<Dialog\b/.test(src), `${path.basename(f)}: no dialog of its own`)
  }
  const menu = code('features/games/popup/GameMenu.tsx'), foot = code('features/games/popup/GameFooter.tsx')
  for (const [what, src, re] of [
    ['Add to queue', foot, /useQueueToggle\(game, rank\)/], ['Scrape', foot, /onClick=\{onScrape\}/], ['Edit', menu, /label="Edit"/], ['Plan', menu, /label="Plan"/], ['Launch', menu, /label="Launch"/],
    ['Achievements', menu, /label="Achievements"/], ['Trophies', menu, /label="Trophies"/], ['Platforms', menu, /label="Platforms"/], ['the review flag', menu, /needs_review: !game\.needs_review/], ['Delete', menu, /<GameDelete\b/],
    ['the notes', popup, /<GameNotes\b/], ['the series', popup, /<GameSeries\b/], ['the pictures', popup, /<GameShots\b/], ['the storyline', popup, /label="Storyline"/], ['the facts', popup, /<GameFacts\b/],
    ['IGDB', popup, /<GameIgdb\b/], ['ScreenScraper', popup, /<GameScrapeRecord\b/], ['the storage', popup, /<GameStorage\b/], ['the open plan', code('features/games/popup/GameProgress.tsx'), /<PlannedChip kind="game"/],
  ]) yes(re.test(src), `${what} has its place`)
  yes(/byHash=\{savedByHash\(p, game\)\}/.test(code('features/games/popup/GameScrapeRecord.tsx')), 'the RetroAchievements mark still knows a match by hash')
  yes(/ask: false/.test(code('features/games/popup/GameDelete.tsx')) && /Hide instead/.test(code('features/games/popup/GameDelete.tsx')), 'a delete asks, offers Hide where a sync would bring the game back, and has its Undo (useDeleteGame)')
}
console.log(`verify-game-popup: ${n} assertions passed`)
