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
    row('o1', 'Mario World (USA)', 'snes'), row('o2', 'Mario World (Hack)', 'snes'), row('o3', 'Mario World (Beta)', 'snes'),
    row('j1', 'ドラゴンクエスト III', 'snes'), row('j2', 'ファイナルファンタジー III', 'snes'),
  ])
  eq(groups.map(g => g.games.map(x => x.id)), [['a1', 'a2'], ['b1', 'b2', 'b3']], 'the same title on the same platform, retro only; A–Z')
  eq(groups.every(g => !g.games.some(x => ['a3', 'h1', 's1', 'p1', 'n1', 'n2', 'k1', 'k2', 'c1'].includes(x.id))), true,
    'another platform, a hidden game, Steam, PlayStation, no platform and a title that folds to nothing are never sure')
  eq(groups.some(g => g.games.some(x => ['o1', 'o2', 'o3', 'j1', 'j2'].includes(x.id))), false,
    'a hack or a beta is never a sure duplicate of the original (the lead\'s decision, 24.12.2026), and two titles in another script are never the same')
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
  eq([both.keepId, both.why, both.reason], ['o2', 'own', 'Odin file · more of your own data (1 vs 0)'], 'an Odin file on several: only those are compared; a richer copy without one never wins')
  eq(S.pickKeeper([game('new', { created_at: '2026-12-01T00:00:00Z' }), game('old', { created_at: '2026-01-01T00:00:00Z' })]), { keepId: 'old', why: 'same', reason: 'same data' },
    '(c) identical copies: either may stay — the older one, so every screen says the same')
  eq(S.pickKeeper([game('b'), game('a')]).keepId, 'a', 'the same date too: the lower id')
  eq(S.pickKeeper([game('x', { created_at: 'not a date' }), game('y')]).keepId, 'y', 'an unreadable date sorts last')
}

// ── 4b. What the Odin sent stays (owner, 25.12.2026: "If Odin has sent duplicate it should stay as duplicate and do not merge it.") ──
{
  const sent = (id, title = 'Chrono Quest', over = {}) => row(id, title, 'snes', { platforms: [odinFile(`p-${id}`)], ...over })
  const mine = (id, title = 'Chrono Quest') => row(id, title, 'snes', { platforms: [handAdded(`p-${id}`)] })
  const old = (id, title = 'Chrono Quest') => row(id, title, 'snes', { platforms: [oldFile(`p-${id}`)] })
  const ids = gs => gs.map(g => [g.games.map(x => x.id), g.extra])
  eq(ids(S.findSureDuplicates([sent('o1'), sent('o2', 'Chrono Quest (Europe)')])), [], 'two copies the Odin sent are not offered for a merge')
  eq(ids(S.findSureDuplicates([sent('o1'), sent('o2'), sent('o3')])), [], 'nor three')
  eq(ids(S.findSureDuplicates([sent('o1'), mine('h1')])), [[['o1', 'h1'], 1]], 'one from the Odin and one by hand: still a sure duplicate')
  eq(ids(S.findSureDuplicates([sent('o1'), old('r1')])), [[['o1', 'r1'], 1]], '…and one the earlier handheld left')
  eq(ids(S.findSureDuplicates([sent('o1'), sent('o2'), mine('h1')])), [[['o1', 'o2', 'h1'], 1]], 'two from the Odin and one by hand: only the hand-made one is extra')
  eq(ids(S.findSureDuplicates([mine('h1'), mine('h2'), old('r1')])), [[['h1', 'h2', 'r1'], 2]], 'none from the Odin: all but one are extra')
  eq(ids(S.findSureDuplicates([row('l1', 'Chrono Quest', 'snes'), row('l2', 'Chrono Quest', 'snes')])), [[['l1', 'l2'], 1]], 'a row kept on the device from before (no variants read) counts as before; the plan reads the copies whole')
  eq(S.countOdinTwins([sent('o1'), sent('o2'), mine('h1'), sent('a1', 'Alone'), mine('a2', 'Alone'), sent('t1', 'Tiny Kart'), sent('t2', 'Tiny Kart (Rev A)')]), 2, 'the games the Odin sent more than once are counted, so nothing leaves the list without a word')

  const o1 = game('o1', { platforms: [odinFile('p1')], rating: 9 }), o2 = game('o2', { platforms: [odinFile('p2')] }), h1 = game('h1', { platforms: [handAdded('p3')] }), h2 = game('h2', { platforms: [handAdded('p4')] })
  const plan = (copies, picked) => { const x = S.planGroup(copies, picked); return [x.keepId, x.steps.map(s => [s.keepId, s.dropId]), x.stays] }
  eq(plan([o1, o2]), ['o1', [], ['o2']], 'a plan of two copies from the Odin merges nothing')
  eq(plan([o1, o2, h1]), ['o1', [['o1', 'h1']], ['o2']], 'the hand-made copy goes into the Odin\'s; the other one from the Odin stays')
  eq(plan([o1, h1, h2]), ['o1', [['o1', 'h1'], ['o1', 'h2']], []], 'one from the Odin: the others go into it, as before')
  eq(plan([o1, h1], 'h1'), ['h1', [['h1', 'o1']], []], 'the owner keeps the hand-made one instead: the one file of the Odin goes into it')
  eq(plan([o1, o2, h1], 'h1'), ['h1', [['h1', 'o1']], ['o2']], '…and never a second one')
  eq(plan([game('m1', { platforms: [handAdded('p5'), odinFile('p6')] }), o2]), ['m1', [], ['o2']], 'a game that already holds a file of the Odin takes no other')
  const b = S.mergeBatch(S.planGroup([game('o1', { platforms: [odinFile('p1')] }), game('h1', { title: 'Mine', rating: 8, platforms: [handAdded('p3')], coop_notes: 'Two pads' }), h2]).steps)
  eq(b.pairs.map(p => [p.keepId, p.dropId]).sort(), [['o1', 'h1'], ['o1', 'h2']], 'a press merges exactly the steps it is given: one row\'s, or every row\'s')
  eq(S.mergeBatch([]), { pairs: [], dropping: [] }, 'nothing given, nothing merged')
  eq([T.planMerge(o1, o2).blocked, T.planMerge(o1, h1).blocked, T.planMerge(h1, o1).blocked, T.planMerge(h1, h2).blocked], ['Both copies came from your Odin, so both stay.', null, null, null],
    'Compare & merge refuses two copies from the Odin, and only those')
}

// ── 5. What a merge drops ────────────────────────────────────────────────────
{
  const keep = game('k', { title: 'Chrono Quest', play_status: 'playing', rating: 7, tier: 'B', coop_notes: 'one pad', ss_jeu_id: '100', igdb_id: 1 })
  const drop = game('d', { title: 'Chrono Quest (Europe)', play_status: 'completed', rating: 9, tier: 'A', coop_notes: 'two pads', ss_jeu_id: '200', igdb_id: 2, play_notes: 'n', game_log: 'l', play_order: 1 })
  const losses = S.mergeLosses(keep, drop)
  eq(losses.filter(l => l.own).map(l => l.text), ['Rating 9/10 is dropped (kept: 7/10)', 'Status Completed is dropped (kept: Playing)', 'Tier A is dropped (kept: B)', 'Its co-op notes are dropped'],
    'the owner\'s own work a merge would drop is named')
  eq(losses.filter(l => !l.own).map(l => l.text), ['ScreenScraper match #200 is dropped (kept: #100)', 'Its IGDB match is dropped'],
    'and the matches; "Chrono Quest (Europe)" beside "Chrono Quest" is one title in two spellings, not a loss')
  eq(S.mergeLosses(game('k', { title: 'Chrono Quest' }), game('d', { title: 'Chrono Quest II' })).map(l => l.text), ['The title "Chrono Quest II" is not kept'],
    'a different title (a same-cover pair in the popup) is named')
  eq(S.mergeLosses(game('k', { title: 'ゼルダ' }), game('d', { title: 'ゼルダ 2' })).map(l => l.text), ['The title "ゼルダ 2" is not kept'], 'two titles the rule cannot read are different titles')
  const text = { description: 'kept words', developer: 'A', publisher: 'P', players: '1', release_year: 1994, primary_cover_url: 'k.png', screenshot_url: 'ks.png', fanart_url: 'kf.png',
    storyline: 's', series_name: 'S', age_rating: '7' }
  eq(S.mergeLosses(game('k', text), game('d', { ...text, description: 'other words', primary_cover_url: 'd.png' })).map(l => [l.own, l.text]), [[false, 'Its description and cover are not kept']],
    'both copies have their own description and cover: the removed copy\'s are named as not kept')
  eq(S.mergeLosses(game('k', text), game('d', { description: 'x', storyline: 'x', developer: 'x', publisher: 'x', series_name: 'x', players: '2', age_rating: '12', release_year: 1995,
    primary_cover_url: 'x', screenshot_url: 'x', fanart_url: 'x' })).map(l => l.text),
    ['Its description, story, developer, publisher, series, players, age rating, year, cover, screenshot and fan art are not kept'], 'every text and picture a merge fills only when empty')
  eq(S.mergeLosses(game('k', text), game('d', { primary_cover_url: 'd.png' })).map(l => l.text), ['Its cover is not kept'], 'one of them reads "is"')
  eq(S.mergeLosses(game('k', text), game('d', { ...text, description: ' kept words ' })), [], 'the same text and pictures on both are no loss')
  eq(S.mergeLosses(game('k', { description: '  ' }), game('d', { description: 'd', primary_cover_url: 'c' })), [], 'what the kept copy lacks is filled, not lost')
  eq(S.OWN_LOSS_KINDS, 'a rating, status, tier or co-op notes', 'the question names every kind of the owner\'s own work a row can drop')
  eq(losses.filter(l => l.own).length, S.OWN_LOSS_KINDS.split(/, | or /).length, 'one kind per own loss line')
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
  eq(plan.steps.map(s => [s.keepId, s.dropId, s.dropTitle, s.losses.map(l => l.text)]), [['odin', 'old', 'Chrono Quest (Europe)', []]],
    'one merge; into the Odin\'s empty copy nothing is dropped')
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

// ── 8. Keep and Take out are remembered, until the group is gone ─────────────
{
  const C = require('../src/features/games/test-game/tgDupChoices.ts')
  const fs = require('node:fs'), path = require('node:path')
  let c = C.patchChoice({}, 'g1', { out: true })
  eq(c, { g1: { out: true } }, 'Take out is remembered for its group')
  c = C.patchChoice(c, 'g1', { keep: 'a2' })
  eq(c, { g1: { keep: 'a2', out: true } }, 'Keep beside it')
  c = C.patchChoice(c, 'g2', { keep: 'b1' })
  eq(C.patchChoice(c, 'g1', { out: false }), { g2: { keep: 'b1' }, g1: { keep: 'a2' } }, 'Put back drops only that')
  eq(C.patchChoice({ g1: { out: true } }, 'g1', { out: false }), {}, 'a group with nothing chosen is not stored')
  eq(C.liveChoices(c, ['g2', 'g9']), { g2: { keep: 'b1' } }, 'a group that was merged or is no longer a duplicate is forgotten')
  eq(C.liveChoices(c, ['g1', 'g2']) === c, true, 'nothing gone: the same object (no write)')
  eq(C.DUP_CHOICES_KEY, 'lasci.games.dupChoices', 'the store\'s own key')
  const account = fs.readFileSync(path.join(__dirname, '../src/security/accountState.ts'), 'utf8')
  eq(C.DUP_CHOICES_KEY.startsWith('lasci.games.') && account.includes("const GAMES_PREFIX = 'lasci.games.'") && account.includes('k?.startsWith(GAMES_PREFIX)'), true,
    'signing out removes the remembered choices (they name the account\'s games)')

  // The 30 days are the same number in the list's read and in the database's undo.
  const apiText = fs.readFileSync(path.join(__dirname, '../src/features/games/api/gameMerge.ts'), 'utf8')
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/246_game_merge_undo.sql'), 'utf8')
  eq(/export const MERGE_UNDO_DAYS = 30\n/.test(apiText), true, 'a merge can be undone for 30 days')
  eq(/\.gte\('created_at', since\)/.test(apiText) && /MERGE_UNDO_DAYS \* 86_400_000/.test(apiText), true, 'the Merged list reads only merges of the last 30 days')
  eq((sql.match(/interval '30 days'/g) || []).length, 2, 'the undo refuses an older merge, and the next merge deletes it (30 days in both)')
  eq(/where id = p_journal and user_id = uid and created_at >= now\(\) - interval '30 days' for update;/.test(sql), true, 'the undo\'s own lookup is bounded')
}

if (failures.length) {
  console.error(`\n${failures.length} FAILED of ${passed + failures.length}:\n`)
  for (const f of failures) console.error(`  ✗ ${f}\n`)
  process.exit(1)
}
console.log(`✓ ${passed} passed (sure duplicates, the kept copy, what a merge drops, what an undo says, remembered choices, the 30 days)`)
