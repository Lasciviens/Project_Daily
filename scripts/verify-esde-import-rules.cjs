#!/usr/bin/env node
/**
 * verify-esde-import-rules.cjs — asserts the ES-DE import's pure logic against
 * the REAL, un-mocked module (sucrase-require, this repo's no-unit-test-
 * framework convention; precedent: scripts/verify-health-source-resolver.cjs).
 *
 * What this covers is what a green deploy cannot tell you: the local-wall-clock
 * timestamp conversion across a DST boundary, the 0-1 to 0-100 rating rescale,
 * and the difference between an absent number and a zero.
 *
 * The edge function keeps a hand-mirrored copy of this module (Deno functions
 * are self-contained here and cannot import from src/) — if you change one,
 * change both. See the module's own header.
 *
 *   node scripts/verify-esde-import-rules.cjs
 */
require('sucrase/register')
const R = require('../src/features/games/api/esdeImportRules.ts')

let passed = 0
const failures = []
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) passed++
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`)
}

// ── parseEsdeTimestamp ──────────────────────────────────────────────────────
eq(R.parseEsdeTimestamp('19991014T000000'), { y: 1999, mo: 10, d: 14, h: 0, mi: 0, se: 0 }, 'a real releasedate from the export parses')
eq(R.parseEsdeTimestamp('20260519T210643'), { y: 2026, mo: 5, d: 19, h: 21, mi: 6, se: 43 }, 'a real lastplayed from the export parses')
eq(R.parseEsdeTimestamp('00000000T000000'), null, "ES-DE's all-zeros sentinel is absent, not year 0")
eq(R.parseEsdeTimestamp('1999-10-14T00:00:00'), null, 'an ISO-shaped string is rejected — this format has no separators')
eq(R.parseEsdeTimestamp('19991014T250000'), null, 'hour 25 is rejected rather than rolling over')
eq(R.parseEsdeTimestamp('19991314T000000'), null, 'month 13 is rejected')
eq(R.parseEsdeTimestamp(''), null, 'empty string is absent')
eq(R.parseEsdeTimestamp(null), null, 'null is absent')
eq(R.parseEsdeTimestamp(20260519), null, 'a number is not a timestamp')

// ── esdeIso: the DST-safe conversion, the whole reason this file exists ─────
// Oslo is UTC+1 in winter and UTC+2 in summer. A hardcoded offset gets exactly
// one of these two right, which is the bug this guards.
eq(R.esdeIso('20260119T120000', 'Europe/Oslo'), '2026-01-19T11:00:00.000Z', 'a winter time resolves at UTC+1')
eq(R.esdeIso('20260719T120000', 'Europe/Oslo'), '2026-07-19T10:00:00.000Z', 'a summer time resolves at UTC+2')
eq(R.esdeIso('20260519T210643', 'Europe/Oslo'), '2026-05-19T19:06:43.000Z', 'the real lastplayed from the export resolves')
eq(R.esdeIso('20260719T120000', 'UTC'), '2026-07-19T12:00:00.000Z', 'UTC is a no-op, so the two-pass correction cannot drift on its own')
eq(R.esdeIso(null, 'Europe/Oslo'), null, 'an absent timestamp stays absent')
// The day AFTER each transition, where a single-pass conversion is most likely
// to land on the wrong side.
eq(R.esdeIso('20260330T120000', 'Europe/Oslo'), '2026-03-30T10:00:00.000Z', 'the day after spring-forward is already UTC+2')
eq(R.esdeIso('20261026T120000', 'Europe/Oslo'), '2026-10-26T11:00:00.000Z', 'the day after fall-back is back to UTC+1')

// ── esdeDate ────────────────────────────────────────────────────────────────
eq(R.esdeDate('19991014T000000'), '1999-10-14', 'releasedate becomes a plain date')
eq(R.esdeDate('20060103T000000'), '2006-01-03', 'single-digit month and day are zero-padded')
eq(R.esdeDate('00000000T000000'), null, 'the zero sentinel yields no date')

// ── esdeInt: absent vs zero ─────────────────────────────────────────────────
eq(R.esdeInt(4), 4, 'a real playcount survives')
eq(R.esdeInt('2814'), 2814, 'a numeric string survives — XML text is a string')
eq(R.esdeInt(0), 0, 'an explicit 0 is a real value and is kept')
eq(R.esdeInt(undefined), null, 'an omitted field is null, never 0')
eq(R.esdeInt(''), null, 'an empty string is absent, never 0')
eq(R.esdeInt(null), null, 'null is absent')
eq(R.esdeInt(-5), null, 'a negative playtime is not a fact')
eq(R.esdeInt('not a number'), null, 'unparseable text is absent')
eq(R.esdeInt(29.6), 30, 'a fractional value rounds rather than truncating')

// ── esdeRating: 0-1 in, 0-100 out ───────────────────────────────────────────
eq(R.esdeRating(0.9), 90, "the export's own 0.9 becomes 90")
eq(R.esdeRating(1), 100, 'the top of the scale becomes 100')
eq(R.esdeRating(0), 0, 'zero is a real rating, not absent')
eq(R.esdeRating(0.755), 75.5, 'one decimal is preserved — the column is numeric(4,1)')
eq(R.esdeRating(1.5), null, 'out of range is DROPPED, not clamped to 100')
eq(R.esdeRating(-0.2), null, 'negative is dropped')
eq(R.esdeRating(undefined), null, 'an omitted rating is absent')
eq(R.esdeRating('0.9'), 90, 'a numeric string is accepted')

// ── esdeGenres ──────────────────────────────────────────────────────────────
eq(R.esdeGenres('Platform'), ['Platform'], 'a single genre becomes a one-element array')
eq(R.esdeGenres('Racing, Driving'), ['Racing', 'Driving'], 'the comma-separated string splits')
eq(R.esdeGenres('Action,  Adventure ,RPG'), ['Action', 'Adventure', 'RPG'], 'irregular spacing is trimmed')
eq(R.esdeGenres(''), null, 'an empty genre is absent, not an empty array')
eq(R.esdeGenres(',,'), null, 'a string of separators yields nothing rather than empty strings')
eq(R.esdeGenres(undefined), null, 'an omitted genre is absent')

// ── esdeKey ─────────────────────────────────────────────────────────────────
eq(R.esdeKey('genesis', './Sonic 3.md') === R.esdeKey('genesis', './Sonic 3.md'), true, 'the same pair yields the same key')
eq(R.esdeKey('genesis', './Sonic 3.md') === R.esdeKey('snes', './Sonic 3.md'), false, 'the same filename on two systems is two keys')
// A hand-picked delimiter would collide here; JSON encoding is why this holds.
eq(R.esdeKey('a', 'b:c') === R.esdeKey('a:b', 'c'), false, 'a separator inside a path cannot forge another key')
eq(R.esdeKey('a', '"quoted"') === R.esdeKey('a', '"quoted"'), true, 'quotes in a path round-trip')

// ── rollUpEsdeStats ─────────────────────────────────────────────────────────
eq(
  R.rollUpEsdeStats([{ esde_playcount: 4, esde_playtime_seconds: 2814, esde_last_played: '2026-05-19T19:06:43.000Z' }]),
  { esde_playcount: 4, esde_playtime_seconds: 2814, esde_last_played: '2026-05-19T19:06:43.000Z' },
  'a single variant rolls up to itself — the case for all 1125 games measured today',
)
eq(
  R.rollUpEsdeStats([
    { esde_playcount: 4, esde_playtime_seconds: 2814, esde_last_played: '2026-05-19T19:06:43.000Z' },
    { esde_playcount: 2, esde_playtime_seconds: 100, esde_last_played: '2026-07-01T10:00:00.000Z' },
  ]),
  { esde_playcount: 6, esde_playtime_seconds: 2914, esde_last_played: '2026-07-01T10:00:00.000Z' },
  'two variants sum their play, and last_played is the later one',
)
eq(
  R.rollUpEsdeStats([
    { esde_playcount: 2, esde_playtime_seconds: 100, esde_last_played: '2026-07-01T10:00:00.000Z' },
    { esde_playcount: 4, esde_playtime_seconds: 2814, esde_last_played: '2026-05-19T19:06:43.000Z' },
  ]),
  { esde_playcount: 6, esde_playtime_seconds: 2914, esde_last_played: '2026-07-01T10:00:00.000Z' },
  'the later last_played wins regardless of row order',
)
eq(
  R.rollUpEsdeStats([{ esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null }]),
  { esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null },
  'a never-played game stays null — it does NOT become 0',
)
eq(
  R.rollUpEsdeStats([
    { esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null },
    { esde_playcount: 3, esde_playtime_seconds: 60, esde_last_played: '2026-01-01T00:00:00.000Z' },
  ]),
  { esde_playcount: 3, esde_playtime_seconds: 60, esde_last_played: '2026-01-01T00:00:00.000Z' },
  'one played variant beside an unplayed one contributes alone, and null does not poison the sum',
)
eq(
  R.rollUpEsdeStats([{ esde_playcount: 0, esde_playtime_seconds: 0, esde_last_played: null }]),
  { esde_playcount: 0, esde_playtime_seconds: 0, esde_last_played: null },
  'a recorded 0 survives as 0 — distinct from the null case above',
)
eq(R.rollUpEsdeStats([]), { esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null }, 'no variants at all yields nulls, not zeros')

// ── isTrue ──────────────────────────────────────────────────────────────────
eq(R.isTrue(true), true, 'a real boolean is true')
eq(R.isTrue('true'), true, 'the XML string "true" is true — ES-DE writes flags as text')
eq(R.isTrue(false), false, 'false is false')
eq(R.isTrue('false'), false, 'the string "false" is false')
eq(R.isTrue(undefined), false, 'an omitted flag is false')
eq(R.isTrue(1), false, 'a 1 is not the flag ES-DE writes')

// ── esdeFavorite: an optional real boolean ──────────────────────────────────
eq(R.esdeFavorite(true), true, 'a favorite is true')
eq(R.esdeFavorite(false), false, 'a reported "not a favorite" is false, not absent')
eq(R.esdeFavorite(undefined), null, 'an omitted favorite is not reported (the stored value stays)')
eq(R.esdeFavorite(null), null, 'null is not reported either')
eq(R.esdeFavorite('true'), 'invalid', 'the string "true" is refused — the device sends a boolean')
eq(R.esdeFavorite(1), 'invalid', 'a 1 is refused')
eq(R.esdeFavorite({}), 'invalid', 'an object is refused')

// ── esdeRomHashes: exactly these values, or the batch is refused (247) ──────
{
  const file = { size: 749652, crc32: '50abc90a', md5: 'a'.repeat(32), sha1: 'b'.repeat(40) }
  const zip = { ...file, content_size: 1048576, content_crc32: '7b905383' }
  eq(R.esdeRomHashes(undefined), null, 'no hashes sent: null (the stored ones stay)')
  eq(R.esdeRomHashes(null), null, 'null is not reported either')
  eq(R.esdeRomHashes(file), file, 'the four facts of a file pass')
  eq(R.esdeRomHashes(zip), zip, 'and the file inside a ZIP beside them')
  eq(R.esdeRomHashes({ ...file, size: 0 }), { ...file, size: 0 }, 'a size of zero is a whole, non-negative size')
  eq(R.esdeRomHashes('clear'), 'clear', 'the word "clear": the stored ones go')
  const without = k => { const o = { ...zip }; delete o[k]; return o }
  for (const [label, v] of [
    ['text', 'crc'], ['"Clear"', 'Clear'], ['"clear "', 'clear '], ['an empty text', ''], ['false', false], ['"clear" in an object', { clear: true }], ['a list with "clear"', ['clear']], ['a list', [file]], ['a number', 5], ['nothing in it', {}], ['true', true],
    ...['size', 'crc32', 'md5', 'sha1', 'content_size', 'content_crc32'].map(k => [`no ${k}`, without(k)]),
    ['an unknown key', { ...file, note: 'x' }], ['a key every object has', JSON.parse(`{"size":1,"crc32":"50abc90a","md5":"${'a'.repeat(32)}","sha1":"${'b'.repeat(40)}","__proto__":{"x":1}}`)],
    ['a user id', { ...file, user_id: 'someone-else' }],
    ['a negative size', { ...file, size: -1 }], ['half a byte', { ...file, size: 1.5 }], ['a size as text', { ...file, size: '749652' }],
    ['a size past what a number holds', { ...file, size: 2 ** 53 }], ['a size that is no number', { ...file, size: NaN }],
    ['a CRC as a number', { ...file, crc32: 12345678 }], ['a CRC one short', { ...file, crc32: '50abc90' }], ['a CRC one long', { ...file, crc32: '50abc90a0' }],
    ['a CRC in capitals', { ...file, crc32: '50ABC90A' }], ['a CRC that is not hex', { ...file, crc32: '50abc90g' }],
    ['a CRC with a line break', { ...file, crc32: '50abc90\n' }], ['an MD5 of the wrong length', { ...file, md5: 'a'.repeat(31) }],
    ['a SHA1 with a parameter in it', { ...file, sha1: `${'b'.repeat(33)}&ssid=x` }], ['a content CRC that is null', { ...zip, content_crc32: null }],
  ]) eq(R.esdeRomHashes(v), 'invalid', `refused: ${label}`)
  // What the door lets in is what screenscraper-sync reads back, and it refuses the rest by itself.
  const P = require('../src/features/games/scraper/ssPlan.ts')
  eq(P.storedHashes(R.esdeRomHashes(zip)), zip, 'what the import stores, the lookup reads')
}

// ── rollUpEsdeFavorite ──────────────────────────────────────────────────────
eq(R.rollUpEsdeFavorite([true]), true, 'a new game\'s single favorite variant is its own roll-up')
eq(R.rollUpEsdeFavorite([false]), false, 'a new game\'s single non-favorite variant rolls up to false')
eq(R.rollUpEsdeFavorite([null]), null, 'a single unreported variant stays null')
eq(R.rollUpEsdeFavorite([false, true]), true, 'any favorite variant makes the game a favorite')
eq(R.rollUpEsdeFavorite([true, false]), true, 'whatever the order')
eq(R.rollUpEsdeFavorite([false, null]), false, 'every reported variant says no: false, and an unreported one does not change that')
eq(R.rollUpEsdeFavorite([null, null]), null, 'no variant reported: null, never false')
eq(R.rollUpEsdeFavorite([]), null, 'no variants at all: null')
eq(R.rollUpEsdeFavorite([undefined, true]), true, 'an absent value beside a favorite is a favorite')

// ── esdeEntryProblem: the bounds an entry is refused above ───────────────────
eq(R.esdeEntryProblem({ name: 'Sonic', desc: 'x'.repeat(20000), genre: 'Platform', playcount: 100000, playtime: 2147483647 }), null,
  'everything at its bound passes')
eq(R.esdeEntryProblem({ name: 'x'.repeat(501) }), 'name must be text of at most 500 characters', 'a title over 500 characters is refused')
eq(R.esdeEntryProblem({ name: 'é'.repeat(500) }), null, 'characters are counted, not bytes')
eq(R.esdeEntryProblem({ name: 'Sonic', desc: 'x'.repeat(20001) }), 'desc must be text of at most 20000 characters', 'a description over 20,000 characters is refused')
for (const f of ['developer', 'publisher', 'genre', 'players']) {
  eq(R.esdeEntryProblem({ name: 'Sonic', [f]: 'x'.repeat(501) }), `${f} must be text of at most 500 characters`, `${f} over 500 characters is refused`)
}
eq(R.esdeEntryProblem({ name: 'Sonic', desc: 42 }), 'desc must be text of at most 20000 characters', 'a text field that is not text is refused')
eq(R.esdeEntryProblem({ name: 'Sonic', playcount: 100001 }), 'playcount is over 100000', 'a play count over 100,000 is refused')
eq(R.esdeEntryProblem({ name: 'Sonic', playtime: '2147483648' }), 'playtime is over 2147483647 seconds', 'a play time past the database integer is refused')
eq(R.esdeEntryProblem({ name: 'Sonic' }), null, 'absent fields are fine')

// ── esdePlayFigures: only what was sent; no future last play ─────────────────
const NOW = Date.parse('2026-12-21T20:00:00.000Z')
eq(R.esdePlayFigures({ playcount: '4', playtime: 2814, lastplayed: '20261221T210000' }, 'Europe/Oslo', NOW),
  { figures: { esde_playcount: 4, esde_playtime_seconds: 2814, esde_last_played: '2026-12-21T20:00:00.000Z' }, futureLastPlayed: false },
  'every sent figure is read')
eq(R.esdePlayFigures({ playcount: 3 }, 'Europe/Oslo', NOW), { figures: { esde_playcount: 3 }, futureLastPlayed: false },
  'a figure ES-DE left out is not in the figures at all (an update never blanks it)')
eq(R.esdePlayFigures({}, 'Europe/Oslo', NOW), { figures: {}, futureLastPlayed: false }, 'nothing sent, nothing to write')
eq(R.esdePlayFigures({ playtime: -5, lastplayed: '00000000T000000' }, 'Europe/Oslo', NOW), { figures: {}, futureLastPlayed: false },
  'a negative play time and the zero timestamp are absent')
eq(R.esdePlayFigures({ lastplayed: '20261222T210000' }, 'Europe/Oslo', NOW), { figures: { esde_last_played: '2026-12-22T20:00:00.000Z' }, futureLastPlayed: false },
  'a last play up to a day ahead (a device clock a little fast) is kept')
eq(R.esdePlayFigures({ lastplayed: '20261222T220000' }, 'Europe/Oslo', NOW), { figures: {}, futureLastPlayed: true },
  'a last play more than a day ahead is dropped and flagged')

// ── the Backlog → Playing rule the function mirrors from gameStats.ts ───────
const G = require('../src/features/games/gameStats.ts')
eq(G.shouldAutoMarkPlaying('backlog', 1800), true, 'half an hour in the backlog moves a game to Playing (create and update alike)')
eq(G.shouldAutoMarkPlaying('backlog', 1799), false, 'less than half an hour does not')
eq(G.shouldAutoMarkPlaying('completed', 99999), false, 'a status the owner set is never argued with')

// ── the function's hand-mirrored copies ─────────────────────────────────────
// Compared word for word (`export` and comments aside), so a change to one
// without the other fails here.
{
  const fs = require('fs')
  const path = require('path')
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const block = (src, tag) => {
    const m = new RegExp(`// <${tag}>[\\s\\S]*?// </${tag}>`).exec(src)
    return m ? m[0] : null
  }
  const code = text => text === null ? null : text
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^export /gm, '').replace(/\s+/g, ' ').trim()
  const fn = read('supabase/functions/esde-sync/index.ts')
  const source = code(block(read('src/features/games/api/esdeImportRules.ts'), 'esde-sync-mirror'))
  const copy = code(block(fn, 'esde-sync-mirror'))
  eq(source !== null && source.length > 500 && source === copy, true, 'esde-sync\'s <esde-sync-mirror> block matches esdeImportRules.ts')
  const stats = read('src/features/games/gameStats.ts')
  const auto = code(block(fn, 'auto-playing'))
  const want = [/export const AUTO_PLAYING_SECONDS = .*/.exec(stats)?.[0], /export function shouldAutoMarkPlaying[\s\S]*?\n\}/.exec(stats)?.[0]]
    .map(x => code(x ?? '')).join(' ')
  eq(auto !== null && auto === want, true, 'esde-sync\'s <auto-playing> block matches gameStats.ts')
}

// ── report ──────────────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error(`\n${failures.length} FAILED of ${passed + failures.length}:\n`)
  for (const f of failures) console.error(`  ✗ ${f}\n`)
  process.exit(1)
}
console.log(`✓ ${passed} assertions passed (esde import rules)`)
