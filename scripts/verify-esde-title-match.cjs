#!/usr/bin/env node
/*
 * Verification — "the same game" for the handheld sync and the Duplicates list (owner, 23.12.2026: "If there is a
 * duplicate it should match and merge with the one comes from Odin syncs").
 *
 * src/features/games/api/esdeTitleMatch.ts holds the title rule and the plan (which of the account's own games
 * receives a new file). The esde-sync function carries a GENERATED copy (scripts/sync-esde-title-shared.mjs). Every
 * case below runs against BOTH: the source module, and the function's own copy cut out of
 * supabase/functions/esde-sync/index.ts — and the copy must be the generator's output. The handler itself (its
 * queries, what it writes) is run by scripts/verify-esde-sync-edge.cjs section 9.
 *
 *   node scripts/verify-esde-title-match.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { transform } = require('sucrase')

const ROOT = path.join(__dirname, '..')
let passed = 0
const failures = []
const eq = (actual, expected, label) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`)
}

const source = require('../src/features/games/api/esdeTitleMatch.ts')
const fnText = fs.readFileSync(path.join(ROOT, 'supabase/functions/esde-sync/index.ts'), 'utf8')
const block = /^\/\/ <esde-title-match>$([\s\S]*?)^\/\/ <\/esde-title-match>$/m.exec(fnText)
eq(!!block && block[1].length > 1500, true, 'esde-sync carries the <esde-title-match> block')
const copy = {}
if (block) {
  new Function('out', `${transform(block[1], { transforms: ['typescript'] }).code}\nObject.assign(out, { normalizeTitle, titleMatchSystem, planTitleMatches })`)(copy)
}
const check = spawnSync(process.execPath, [path.join(ROOT, 'scripts/sync-esde-title-shared.mjs'), '--check'], { encoding: 'utf8' })
eq(check.status, 0, `the function's copy is the generator's output (${(check.stderr || '').trim()})`)
eq(/GENERATED from src\/features\/games\/api\/esdeTitleMatch\.ts/.test(block?.[1] ?? ''), true, 'the copy says where it comes from')

// The Duplicates list uses the same function, not a second rule.
const dup = require('../src/features/games/test-game/tgDuplicates.ts')
eq(dup.normalizeTitle === source.normalizeTitle, true, 'tgDuplicates.normalizeTitle IS esdeTitleMatch.normalizeTitle')
eq(/function normalizeTitle/.test(fs.readFileSync(path.join(ROOT, 'src/features/games/test-game/tgDuplicates.ts'), 'utf8')), false, 'tgDuplicates has no title rule of its own')
const sure = fs.readFileSync(path.join(ROOT, 'src/features/games/test-game/tgSureDuplicates.ts'), 'utf8')
eq(/import \{ normalizeTitle \} from '\.\.\/api\/esdeTitleMatch'/.test(sure), true, 'the sure-duplicates list groups by the same rule')

const U = 'retro'
const game = (id, title, over = {}) => ({ id, title, library: U, play_status: 'backlog', ...over })
const variant = (game_id, esde_system, system = esde_system) => ({ game_id, system, esde_system })
const file = (name, system = 'snes') => ({ system, name })

for (const [who, M] of [['source', source], ['function copy', copy]]) {
  if (!M.normalizeTitle) { failures.push(`${who}: not loaded`); continue }
  const t = (a, b, label) => eq(M.normalizeTitle(a), b, `${who}: ${label}`)
  t('The Legend of Zelda: Ocarina of Time (USA) [!]', 'legend of zelda ocarina of time', 'article, tags and punctuation dropped')
  t('Pokémon Red & Blue', 'pokemon red and blue', 'accents and & folded')
  t('Chrono Quest™', 'chrono quest', 'a trademark sign is dropped, not spelled out as "tm"')
  t('Chrono Quest® ©', 'chrono quest', 'registered and copyright signs too')
  t('CHRONO   QUEST {v1.1} (Rev A) [T+Eng]', 'chrono quest', 'case, spaces and every bracket kind')
  t('A Boy and His Blob', 'boy and his blob', 'a leading "A"')
  t('An Adventure', 'adventure', 'a leading "An"')
  t('Theme Park', 'theme park', '"The" only as a whole first word')
  t('Final Fantasy VII (Disc 1)', 'final fantasy vii', 'a disc tag')
  t('Street Fighter II Turbo', 'street fighter ii turbo', 'a different game stays different')
  t('ゼルダの伝説', '', 'a title in a script the rule does not fold is empty')
  t('(USA)', '', 'only a tag is empty')
  t('', '', 'empty stays empty')

  eq(M.titleMatchSystem('Wii U'), 'wiiu', `${who}: a system is letters and digits, lower case`)
  eq(M.titleMatchSystem('SNES'), 'snes', `${who}: case folded`)
  eq([M.titleMatchSystem(null), M.titleMatchSystem(undefined), M.titleMatchSystem(7), M.titleMatchSystem('---')], ['', '', '', ''], `${who}: no system is no system`)

  const plan = (entries, games, variants) => M.planTitleMatches(entries, games, variants)
  const p = (label, entries, games, variants, expected) => eq(plan(entries, games, variants), expected, `${who}: ${label}`)
  const one = [game('g1', 'Chrono Quest (Europe)')], v1 = [variant('g1', 'snes', 'Super Nintendo')]
  p('one candidate → attach', [file('Chrono Quest (USA)')], one, v1, [{ do: 'attach', gameId: 'g1' }])
  p('none → create', [file('Chrono Quest (USA)')], [], [], [{ do: 'create' }])
  p('several → create (the owner decides in Duplicates)', [file('Chrono Quest')],
    [game('g1', 'Chrono Quest'), game('g2', 'Chrono Quest (Rev A)')], [variant('g1', 'snes'), variant('g2', 'snes')], [{ do: 'create' }])
  p('a hidden game never matches', [file('Chrono Quest')], [game('g1', 'Chrono Quest', { play_status: 'hidden' })], v1, [{ do: 'create' }])
  p('a hidden copy beside a visible one: the visible one is the only candidate', [file('Chrono Quest')],
    [game('g1', 'Chrono Quest', { play_status: 'hidden' }), game('g2', 'Chrono Quest')], [variant('g1', 'snes'), variant('g2', 'snes')], [{ do: 'attach', gameId: 'g2' }])
  p('a Steam row never matches', [file('Chrono Quest')], [game('g1', 'Chrono Quest', { library: 'steam' })], v1, [{ do: 'create' }])
  p('a PlayStation row never matches', [file('Chrono Quest')], [game('g1', 'Chrono Quest', { library: 'playstation' })], v1, [{ do: 'create' }])
  p('another system never matches', [file('Chrono Quest', 'gba')], one, v1, [{ do: 'create' }])
  p('a game with no variant has no system', [file('Chrono Quest')], one, [], [{ do: 'create' }])
  p('the variant\'s own system name counts when it has no ES-DE folder', [file('Chrono Quest')], one, [variant('g1', null, 'SNES')], [{ do: 'attach', gameId: 'g1' }])
  p('"Super Nintendo" alone is not "snes"', [file('Chrono Quest')], one, [variant('g1', null, 'Super Nintendo')], [{ do: 'create' }])
  p('a secondary variant on that system counts', [file('Chrono Quest', 'gba')], one, [variant('g1', 'snes'), variant('g1', 'gba')], [{ do: 'attach', gameId: 'g1' }])
  p('a different title never matches', [file('Chrono Quest II')], one, v1, [{ do: 'create' }])
  p('a title that folds to nothing never matches, even an equal one', [file('ゼルダの伝説')], [game('g1', 'ゼルダの伝説')], v1, [{ do: 'create' }])
  p('an entry without a system never matches', [{ system: '', name: 'Chrono Quest' }], one, v1, [{ do: 'create' }])
  p('title variants all read as the one game', ['The Chrono Quest™', 'CHRONO QUEST [!]', 'Chrono  Quést (Rev 1)', 'chrono-quest'].map(n => file(n)), one, v1,
    Array(4).fill({ do: 'attach', gameId: 'g1' }))
  p('two new files of one title in a batch: the second joins the first', [file('Brand New (USA)'), file('Other'), file('Brand New (Europe)'), file('Brand New', 'gba')], [], [],
    [{ do: 'create' }, { do: 'create' }, { do: 'join', entry: 0 }, { do: 'create' }])
  p('with several candidates, files of one batch do not join each other either', [file('Twice'), file('Twice (Rev A)')],
    [game('g1', 'Twice'), game('g2', 'Twice')], [variant('g1', 'snes'), variant('g2', 'snes')], [{ do: 'create' }, { do: 'create' }])
  p('rows that are not games are ignored (no id, no title, a number for a title)', [file('Chrono Quest')],
    [{ id: 'g0', title: 42, library: U, play_status: 'backlog' }, { title: 'Chrono Quest', library: U, play_status: 'backlog' }, ...one],
    [{ game_id: null, system: 'snes', esde_system: 'snes' }, ...v1], [{ do: 'attach', gameId: 'g1' }])
  // The device's words only choose: the answer never carries a title, and an id only ever comes from `games`.
  const loud = plan([file('Chrono Quest (USA) [<i>hack</i>]')], one, v1)
  eq(JSON.stringify(loud), '[{"do":"attach","gameId":"g1"}]', `${who}: the plan carries the game's own id and nothing of the device's text`)
}

if (failures.length) {
  console.error(`\n${failures.length} FAILED of ${passed + failures.length}:\n`)
  for (const f of failures) console.error(`  ✗ ${f}\n`)
  process.exit(1)
}
console.log(`✓ ${passed} passed (the title rule and the sync's match plan, in the source and in the function's copy)`)
