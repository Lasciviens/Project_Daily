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
  new Function('out', `${transform(block[1], { transforms: ['typescript'] }).code}\nObject.assign(out, { normalizeTitle, isOffshootTitle, titleMatchSystem, planTitleMatches })`)(copy)
}
const check = spawnSync(process.execPath, [path.join(ROOT, 'scripts/sync-esde-title-shared.mjs'), '--check'], { encoding: 'utf8' })
eq(check.status, 0, `the function's copy is the generator's output (${(check.stderr || '').trim()})`)
eq(/GENERATED from src\/features\/games\/api\/esdeTitleMatch\.ts/.test(block?.[1] ?? ''), true, 'the copy says where it comes from')

// The Duplicates list uses the same function, not a second rule.
const dup = require('../src/features/games/test-game/tgDuplicates.ts')
eq(dup.normalizeTitle === source.normalizeTitle, true, 'tgDuplicates.normalizeTitle IS esdeTitleMatch.normalizeTitle')
eq(/function normalizeTitle/.test(fs.readFileSync(path.join(ROOT, 'src/features/games/test-game/tgDuplicates.ts'), 'utf8')), false, 'tgDuplicates has no title rule of its own')
const sure = fs.readFileSync(path.join(ROOT, 'src/features/games/test-game/tgSureDuplicates.ts'), 'utf8')
eq(/import \{ isOffshootTitle, normalizeTitle \} from '\.\.\/api\/esdeTitleMatch'/.test(sure), true, 'the sure-duplicates list groups by the same rule')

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
  t('ドラゴンクエスト III', '', 'a title with letters outside a–z is empty — never "iii"')
  t('ファイナルファンタジー III', '', 'so two different games in another script never read the same')
  t('Ωmega Quest 2', '', 'one such letter is enough')
  t('Brødrene Løvehjerte', '', 'a letter the accent fold does not reach (ø) too')
  t('Zelda (日本) [T+Eng]', 'zelda', 'a tag in another script is only a tag')
  t('1942', '1942', 'digits alone are a title')
  t(`${'Chrono Quest '.repeat(23)}x`, 'chrono quest '.repeat(23) + 'x', 'a title of 300 characters is still compared')
  t(`${'Chrono Quest '.repeat(23)}xy`, '', 'a title over 300 characters is never compared')
  {
    const started = Date.now()
    M.normalizeTitle('('.repeat(200000)); M.isOffshootTitle('['.repeat(200000))
    for (let i = 0; i < 500; i++) { M.normalizeTitle('('.repeat(300)); M.isOffshootTitle('{'.repeat(300)) }
    eq(Date.now() - started < 2000, true, `${who}: unclosed brackets cost no time (a long title is skipped, a short one is bounded)`)
  }
  for (const name of ['Mario World (Hack)', 'Mario World (USA) [Hack by Someone]', 'Mario World (Hacked)', 'Tiny Kart (Homebrew)', 'Tiny Kart (Aftermarket) (Unl)',
    'Tiny Kart (Pirate)', 'Tiny Kart (Unl)', 'Tiny Kart (Unlicensed)', 'Tiny Kart (Proto)', 'Tiny Kart (Prototype 2)', 'Tiny Kart (Beta)', 'Tiny Kart (Beta 3)',
    'Tiny Kart (Beta2)', 'Tiny Kart {Demo}', 'Tiny Kart (Kiosk Demo)', 'Tiny Kart (Sample)']) {
    eq(M.isOffshootTitle(name), true, `${who}: "${name}" is a hack, prototype, beta or the like`)
  }
  for (const name of ['Tiny Kart (USA)', 'Tiny Kart (Europe) (Rev A)', 'Tiny Kart (Disc 2)', 'Tiny Kart [T+Eng1.0]', 'Tiny Kart (En,Fr,De) [!]', 'Tiny Kart (v1.1)',
    'Demo Derby (USA)', 'Alpha Beta Gamma', 'Hack and Slash', 'Sample Game', 'Tiny Kart (Betamax Edition)', 'Tiny Kart']) {
    eq(M.isOffshootTitle(name), false, `${who}: "${name}" is the game itself (region, revision, disc and translation tags; a word of the title is not a tag)`)
  }
  eq(M.normalizeTitle('Tiny Kart (Beta)'), 'tiny kart', `${who}: a beta still reads as the same title (the ordinary Duplicates group shows it)`)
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
  for (const n of ['The Chrono Quest™', 'CHRONO QUEST [!]', 'Chrono  Quést (Rev 1)', 'chrono-quest']) p(`"${n}" reads as the one game`, [file(n)], one, v1, [{ do: 'attach', gameId: 'g1' }])
  // Owner, 25.12.2026: "If Odin has sent duplicate it should stay as duplicate and do not merge it."
  const sent = (gameId, esde) => ({ ...variant(gameId, esde), esde_path: './x.sfc', esde_favorite: false })
  p('a game that has a file of the Odin takes no second one', [file('Chrono Quest (USA)')], one, [sent('g1', 'snes')], [{ do: 'create' }])
  p('…also when it was a hand-made game first', [file('Chrono Quest (USA)')], one, [...v1, sent('g1', 'snes')], [{ do: 'create' }])
  p('a file the earlier handheld left (no favorite flag) does not count', [file('Chrono Quest (USA)')], one, [{ ...sent('g1', 'snes'), esde_favorite: null }], [{ do: 'attach', gameId: 'g1' }])
  p('a file of the Odin on another system does not count', [file('Chrono Quest (USA)', 'gba')], one, [sent('g1', 'snes'), variant('g1', 'gba')], [{ do: 'attach', gameId: 'g1' }])
  p('two files in one batch: the first goes to the hand-made game, the second is its own', [file('Chrono Quest (USA)'), file('Chrono Quest (Europe)')], one, v1, [{ do: 'attach', gameId: 'g1' }, { do: 'create' }])
  p('two new files of one title in a batch are two games', [file('Brand New (USA)'), file('Other'), file('Brand New (Europe)'), file('Brand New', 'gba')], [], [],
    [{ do: 'create' }, { do: 'create' }, { do: 'create' }, { do: 'create' }])
  p('with several candidates, files of one batch do not join each other either', [file('Twice'), file('Twice (Rev A)')],
    [game('g1', 'Twice'), game('g2', 'Twice')], [variant('g1', 'snes'), variant('g2', 'snes')], [{ do: 'create' }, { do: 'create' }])
  p('rows that are not games are ignored (no id, no title, a number for a title)', [file('Chrono Quest')],
    [{ id: 'g0', title: 42, library: U, play_status: 'backlog' }, { title: 'Chrono Quest', library: U, play_status: 'backlog' }, ...one],
    [{ game_id: null, system: 'snes', esde_system: 'snes' }, ...v1], [{ do: 'attach', gameId: 'g1' }])
  p('a hack is never attached to the original', [file('Chrono Quest (USA) (Hack)'), file('Chrono Quest (Beta)'), file('Chrono Quest (Proto)'), file('Chrono Quest (Unl)')], one, v1,
    Array(4).fill({ do: 'create' }))
  p('nor a new file to a hack in the library', [file('Chrono Quest (USA)')], [game('g1', 'Chrono Quest (Hack)')], v1, [{ do: 'create' }])
  p('a hack beside the original: the original is the only candidate', [file('Chrono Quest (USA)')],
    [game('g1', 'Chrono Quest [Hack]'), game('g2', 'Chrono Quest (Europe)')], [variant('g1', 'snes'), variant('g2', 'snes')], [{ do: 'attach', gameId: 'g2' }])
  p('two hacks of one title in a batch do not join each other', [file('Chrono Quest (Hack A)'), file('Chrono Quest (Hack B)')], [], [], [{ do: 'create' }, { do: 'create' }])
  p('titles in another script never match, even two that would both fold to "iii"', [file('ドラゴンクエスト III')], [game('g1', 'ファイナルファンタジー III')], v1, [{ do: 'create' }])
  p('nor join each other in a batch', [file('ドラゴンクエスト III'), file('ファイナルファンタジー III')], [], [], [{ do: 'create' }, { do: 'create' }])
  p('a name over 300 characters never matches', [file('Chrono Quest ' + '('.repeat(300))], one, v1, [{ do: 'create' }])
  // The device's words only choose: the answer never carries a title, and an id only ever comes from `games`.
  const loud = plan([file('Chrono Quest (USA) [<i>x</i>]')], one, v1)
  eq(JSON.stringify(loud), '[{"do":"attach","gameId":"g1"}]', `${who}: the plan carries the game's own id and nothing of the device's text`)
}

if (failures.length) {
  console.error(`\n${failures.length} FAILED of ${passed + failures.length}:\n`)
  for (const f of failures) console.error(`  ✗ ${f}\n`)
  process.exit(1)
}
console.log(`✓ ${passed} passed (the title rule and the sync's match plan, in the source and in the function's copy)`)
