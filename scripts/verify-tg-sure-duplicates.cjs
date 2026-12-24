#!/usr/bin/env node
/*
 * Verification — the sure duplicates and which copy a merge keeps (src/features/games/test-game/tgSureDuplicates.ts)
 * and what an undo says (tgMergeUndo.ts). The owner's rule, 24.12.2026: "If Odin has sent a file about that game and
 * it exists then it wins the duplicate merge process. If there are no Odin file than the one that have more data
 * wins. If they are identical just merge them."
 *
 *   node scripts/verify-tg-sure-duplicates.cjs
 */
require('sucrase/register')
const S = require('../src/features/games/test-game/tgSureDuplicates.ts')
const U = require('../src/features/games/test-game/tgMergeUndo.ts')
const T = require('../src/features/games/test-game/tgMergeModel.ts')

let passed = 0
const failures = []
const eq = (actual, expected, label) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`)
}

function game(id, over = {}) {
  return {
    id, title: 'Chrono Quest', release_year: null, publisher: null, developer: null, description: null, storyline: null, genres: null,
    series_name: null, play_status: 'backlog', tier: null, rating: null, play_order: null, is_coop: false, coop_notes: null, is_iconic: false,
    play_notes: null, game_log: null, primary_cover_url: null, age_rating: null, players: null, modes: null, screenshot_url: null,
    fanart_url: null, external_ref: null, external_source: null, synced_at: null, needs_review: false, library: 'retro', play_seconds: null,
    play_count: null, last_played_at: null, started_at: null, finished_at: null, media: {}, esde_playcount: null, esde_last_played: null,
    esde_playtime_seconds: null, created_at: '2026-06-01T00:00:00Z', ss_jeu_id: null, igdb_id: null, platforms: [],
    ...over,
  }
}
const odinFile = (id = 'p-odin') => ({ id, system: 'snes', is_primary_variant: true, esde_path: './Chrono Quest (USA).sfc', esde_favorite: false })
const oldFile = (id = 'p-old') => ({ id, system: 'snes', is_primary_variant: true, esde_path: './old/Chrono Quest.sfc', esde_favorite: null })
const handAdded = (id = 'p-hand') => ({ id, system: 'Super Nintendo', is_primary_variant: true, esde_path: null, esde_favorite: null })

// ── 1. Which groups are sure ─────────────────────────────────────────────────
const row = (id, title, platformKey, over = {}) => ({ id, title, library: 'retro', platformKey, hidden: false, ...over })
{
  const groups = S.findSureDuplicates([
    row('a1', 'Chrono Quest (USA)', 'snes'), row('a2', 'The Chrono Quest™', 'snes'), row('a3', 'Chrono Quest', 'gba'),
    row('h1', 'Chrono Quest', 'snes', { hidden: true }), row('s1', 'Chrono Quest', 'steam', { library: 'steam' }),
    row('p1', 'Chrono Quest', 'playstation', { library: 'playstation' }),
    row('n1', 'No Platform', 'unknown'), row('n2', 'No Platform', 'unknown'),
    row('k1', 'ゼルダ', 'snes'), row('k2', 'ゼルダ', 'snes'),
    row('b1', 'Tiny Kart', 'gba'), row('b2', 'Tiny Kart [!]', 'gba'), row('b3', 'tiny kart', 'gba'),
    row('c1', 'Alone', 'nes'),
  ])
  eq(groups.map(g => g.games.map(x => x.id)), [['a1', 'a2'], ['b1', 'b2', 'b3']], 'the same title on the same platform, retro only; A–Z')
  eq(groups.every(g => !g.games.some(x => ['a3', 'h1', 's1', 'p1', 'n1', 'n2', 'k1', 'k2', 'c1'].includes(x.id))), true,
    'another platform, a hidden game, Steam, PlayStation, no platform and a title that folds to nothing are never sure')
  eq(new Set(groups.map(g => g.key)).size, 2, 'each group has its own key')
  eq(S.findSureDuplicates([]).length, 0, 'an empty library has none')
}

// ── 2. "Odin has sent a file about that game and it exists" ──────────────────
eq(S.hasOdinFile(game('g', { platforms: [odinFile()] })), true, 'a variant with an ES-DE file whose favorite flag was reported is an Odin file')
eq(S.hasOdinFile(game('g', { platforms: [{ ...odinFile(), esde_favorite: true }] })), true, 'reported as a favorite too')
eq(S.hasOdinFile(game('g', { platforms: [oldFile()] })), false, 'a file the earlier handheld left (never reported a favorite flag) is not')
eq(S.hasOdinFile(game('g', { platforms: [handAdded()] })), false, 'a hand-added copy is not')
eq(S.hasOdinFile(game('g', { platforms: [{ ...handAdded(), esde_favorite: false }] })), false, 'a flag without a file is not')
eq(S.hasOdinFile(game('g', { platforms: [{ ...odinFile(), esde_path: '' }] })), false, 'an empty path is no file')
eq(S.hasOdinFile(game('g', { platforms: [] })), false, 'no variant, no file')
eq(S.hasOdinFile(game('g', { platforms: [handAdded(), odinFile()] })), true, 'any of the copy\'s variants counts')

// ── 3. More data ─────────────────────────────────────────────────────────────
eq(S.dataFacts(game('g')), { own: [], other: [] }, 'an empty Backlog copy has no facts')
eq(S.dataFacts(game('g', { play_status: 'completed', rating: 0, play_notes: 'x', game_log: 'y', play_order: 3 })).own,
  ['status', 'rating', 'notes', 'log', 'queue place'], 'the owner\'s own: a status other than Backlog, rating (0 counts), notes, log, queue place')
eq(S.dataFacts(game('g', { ss_jeu_id: '7', igdb_id: 7, description: 'd', primary_cover_url: 'u', genres: ['A'], release_year: 1995, esde_playtime_seconds: 60 })).other,
  ['ScreenScraper match', 'IGDB match', 'description', 'cover', 'genres', 'year', 'play figures'], 'then the matches, description, cover, genres, year, play figures')
eq(S.dataFacts(game('g', { play_notes: '   ', description: '', genres: [], ss_jeu_id: ' ', esde_playtime_seconds: 0, play_count: 0 })), { own: [], other: [] },
  'blank text, an empty list and zero play are not filled')

// ── 4. Which copy is kept ────────────────────────────────────────────────────
const rich = over => game('rich', { play_status: 'completed', rating: 9, play_notes: 'n', description: 'd', primary_cover_url: 'c', platforms: [oldFile()], created_at: '2026-01-01T00:00:00Z', ...over })
{
  const odin = game('odin', { platforms: [odinFile()], created_at: '2026-12-21T00:00:00Z' })
  eq(S.pickKeeper([rich(), odin]), { keepId: 'odin', why: 'odin', reason: 'Odin file' }, '(a) the copy with the Odin\'s file wins, even against a copy with far more data')
  eq(S.pickKeeper([odin, rich()]).keepId, 'odin', 'whatever the order')
  eq(S.pickKeeper([rich(), game('empty', { platforms: [handAdded()] })]), { keepId: 'rich', why: 'own', reason: 'more of your own data (3 vs 0)' },
    '(b) no Odin file on either: more of the owner\'s own data wins')
  eq(S.pickKeeper([game('scraped', { ss_jeu_id: '1', igdb_id: 1, description: 'd', primary_cover_url: 'c', genres: ['A'], release_year: 1990 }), game('mine', { rating: 8 })]).keepId, 'mine',
    'the owner\'s own facts come first: one rating outweighs six scraped facts')
  eq(S.pickKeeper([game('a', { description: 'd' }), game('b', { description: 'd', release_year: 1990 })]), { keepId: 'b', why: 'data', reason: 'more data (2 vs 1)' },
    'the same own data: more data in all wins')
  const both = S.pickKeeper([game('o1', { platforms: [odinFile('p1')] }), game('o2', { rating: 7, platforms: [odinFile('p2')] }), rich()])
  eq([both.keepId, both.why, both.reason], ['o2', 'own', 'Odin file on each · more of your own data (1 vs 0)'], 'an Odin file on several: only those are compared; a richer copy without one never wins')
  eq(S.pickKeeper([game('new', { created_at: '2026-12-01T00:00:00Z' }), game('old', { created_at: '2026-01-01T00:00:00Z' })]), { keepId: 'old', why: 'same', reason: 'same data' },
    '(c) identical copies: either may stay — the older one, so every screen says the same')
  eq(S.pickKeeper([game('b'), game('a')]).keepId, 'a', 'the same date too: the lower id')
  eq(S.pickKeeper([game('x', { created_at: 'not a date' }), game('y')]).keepId, 'y', 'an unreadable date sorts last')
}

// ── 5. What a merge drops ────────────────────────────────────────────────────
{
  const keep = game('k', { title: 'Chrono Quest', play_status: 'playing', rating: 7, tier: 'B', coop_notes: 'one pad', ss_jeu_id: '100', igdb_id: 1 })
  const drop = game('d', { title: 'Chrono Quest (Europe)', play_status: 'completed', rating: 9, tier: 'A', coop_notes: 'two pads', ss_jeu_id: '200', igdb_id: 2, play_notes: 'n', game_log: 'l', play_order: 1 })
  const losses = S.mergeLosses(keep, drop)
  eq(losses.filter(l => l.own).map(l => l.text), ['Rating 9/10 is dropped (kept: 7/10)', 'Status Completed is dropped (kept: Playing)', 'Tier A is dropped (kept: B)', 'Its co-op notes are dropped'],
    'the owner\'s own work a merge would drop is named')
  eq(losses.filter(l => !l.own).map(l => l.text), ['ScreenScraper match #200 is dropped (kept: #100)', 'Its IGDB match is dropped', 'The title "Chrono Quest (Europe)" is not kept'],
    'and the matches and the title')
  eq(S.mergeLosses(game('k'), game('d', { play_status: 'completed', rating: 9, tier: 'A', coop_notes: 'x', ss_jeu_id: '2', igdb_id: 2, play_notes: 'n' })), [],
    'into an empty kept copy nothing is dropped (status, rating, tier, notes and matches are taken over)')
  eq(S.mergeLosses(game('k', { rating: 8, play_status: 'completed' }), game('d', { rating: 8, play_status: 'completed' })), [], 'the same rating and status are no loss')
  eq(S.mergeLosses(game('k', { play_status: 'completed' }), game('d', { play_status: 'backlog' })), [], 'a Backlog status of the removed copy is nothing chosen')
  // Each loss agrees with what the merge model does: the dropped value is not in the merged row.
  const merged = T.mergeFields(keep, drop)
  eq([merged.rating, merged.play_status, merged.tier, merged.coop_notes, merged.ss_jeu_id, merged.igdb_id, merged.title], [7, 'playing', 'B', 'one pad', '100', 1, 'Chrono Quest'],
    'the model keeps exactly the kept values the losses name')
  eq([merged.play_notes, merged.game_log, merged.play_order], ['n', 'l', 1], 'notes, log and queue place are carried over, so they are never a loss')
}

// ── 6. A group's plan ────────────────────────────────────────────────────────
{
  const odin = game('odin', { platforms: [odinFile()], created_at: '2026-12-21T00:00:00Z' })
  const old = rich({ id: 'old', title: 'Chrono Quest (Europe)' })
  const plan = S.planGroup([old, odin])
  eq([plan.keepId, plan.why, plan.reason], ['odin', 'odin', 'Odin file'], 'the plan keeps the rule\'s copy and says why')
  eq(plan.steps.map(s => [s.keepId, s.dropId, s.dropTitle, s.losses.map(l => l.text)]), [['odin', 'old', 'Chrono Quest (Europe)', ['The title "Chrono Quest (Europe)" is not kept']]],
    'one merge, and what it drops')
  const flipped = S.planGroup([old, odin], 'old')
  eq([flipped.keepId, flipped.why, flipped.reason, flipped.steps[0].dropId], ['old', 'picked', 'your pick', 'odin'], 'the owner flips the row: the other copy is kept')
  eq(S.planGroup([old, odin], 'odin').why, 'odin', 'picking the rule\'s own copy is not a flip')
  eq(S.planGroup([old, odin], 'someone-else').keepId, 'odin', 'an id outside the group is ignored')
  eq(S.planGroup([old]), null, 'one copy is no group')

  // Three copies: the second merge meets what the first one left.
  const k = game('k', { created_at: '2026-01-01T00:00:00Z', rating: 5, platforms: [odinFile()] })
  const d1 = game('d1', { created_at: '2026-02-01T00:00:00Z', play_status: 'completed' })
  const d2 = game('d2', { created_at: '2026-03-01T00:00:00Z', play_status: 'dropped', rating: 5 })
  const three = S.planGroup([d2, k, d1])
  eq(three.steps.map(s => s.dropId), ['d1', 'd2'], 'the other copies are merged oldest first')
  eq(three.steps.map(s => s.losses.map(l => l.text)), [[], ['Status Dropped is dropped (kept: Completed)']],
    'the first copy\'s status is taken over; the second copy\'s then meets it and is dropped')
}

// ── 7. What an undo says ─────────────────────────────────────────────────────
eq(U.changedWords(['rating', 'esde_playcount', 'esde_playtime_seconds', 'igdb_id', 'ttb_count', 'ss_jeu_id', 'play_status', 'some_new_column']),
  ['rating', 'play figures', 'IGDB match', 'ScreenScraper match', 'status', 'some new column'], 'changed columns as plain words, each once')
eq(U.refusalText({ status: 'refused', reason: 'kept_changed', fields: ['rating'] }), 'the kept game changed since the merge (rating) — undo would overwrite that', 'changed since')
for (const reason of ['gone', 'already_undone', 'kept_gone', 'removed_exists', 'variants_changed', 'record_changed']) {
  eq(U.refusalText({ status: 'refused', reason }).length > 10, true, `a plain sentence for "${reason}"`)
}
const restored = { status: 'restored', kept: 'k', removed: 'd', moved_platforms: 1, relinked_tasks: 0 }
eq(U.undoSummary([{ title: 'A', answer: restored }]), { ok: true, text: 'Merge undone' }, 'one undone')
eq(U.undoSummary([{ title: 'A', answer: restored }, { title: 'B', answer: restored }]), { ok: true, text: '2 merges undone' }, 'a run undone')
eq(U.undoSummary([{ title: 'A', answer: { status: 'refused', reason: 'kept_gone' } }]), { ok: false, text: 'Not undone — A: the kept game was deleted since' }, 'one refused, with its reason')
eq(U.undoSummary([{ title: 'A', answer: restored }, { title: 'B', answer: { status: 'refused', reason: 'kept_changed', fields: ['play_notes'] } }, { title: 'C', answer: { status: 'failed', error: 'no network' } },
  { title: 'D', answer: { status: 'refused', reason: 'gone' } }]).text,
  '1 undone · 3 not — B: the kept game changed since the merge (notes) — undo would overwrite that; C: no network; +1 more', 'a run partly undone names what was not')
eq(U.runSummary([{ title: 'A', journalId: 'j1' }]), { ok: true, text: '1 duplicate merged' }, 'one merged')
eq(U.runSummary([{ title: 'A', journalId: 'j1' }, { title: 'B', journalId: 'j2' }]), { ok: true, text: '2 duplicates merged' }, 'a run merged')
eq(U.runSummary([{ title: 'A', journalId: 'j1' }, { title: 'B', error: 'the other game was not found' }]), { ok: false, text: '1 merged · 1 failed — B: the other game was not found' },
  'a failed merge is named with its reason')

if (failures.length) {
  console.error(`\n${failures.length} FAILED of ${passed + failures.length}:\n`)
  for (const f of failures) console.error(`  ✗ ${f}\n`)
  process.exit(1)
}
console.log(`✓ ${passed} passed (sure duplicates, the kept copy, what a merge drops, what an undo says)`)
