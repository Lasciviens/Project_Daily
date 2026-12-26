#!/usr/bin/env node
/**
 * verify-tg-scrape-queue.cjs — the "Fix all" queue's rules
 * (src/features/games/test-game/components/scrape/tgScrapeQueueModel.ts) against
 * the real module, through sucrase: what is sure and saves by itself, what
 * waits for the owner, what is skipped, when the run stops, what the counters
 * say, and what comes back from the device after a reload.
 *
 *   node scripts/verify-tg-scrape-queue.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Q = require('../src/features/games/test-game/components/scrape/tgScrapeQueueModel.ts')
const P = require('../src/features/games/scraper/ssPlan.ts')

let passed = 0
const failures = []
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) passed++
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`)
}
const ok = (c, l) => eq(!!c, true, l)
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const RUN = uid(999)
const platform = (o = {}) => ({ id: 'p', is_primary_variant: true, esde_system: 'snes', esde_path: './Game.sfc', cover_url: null, box_url: null, esde_assets: {}, ...o })
const game = (n, o = {}) => ({
  id: uid(n), title: `Game ${String(n).padStart(3, '0')}`, library: 'retro', description: null, primary_cover_url: null, media: null,
  external_source: 'esde', external_ref: null, ss_jeu_id: null, ss_scraped_at: null, steamAppId: null, platforms: [platform()], ...o,
})
const cand = (jeu, by, o = {}) => ({
  jeu_id: String(jeu), system: { id: 4, name: 'Super Nintendo' }, matched_by: by, values: { title: `Entry ${jeu}`, release_year: 1994 }, flags: [],
  media: [{ type: 'box-2D', region: 'eu', support: null, format: 'png', size: 1, crc: null, md5: null, sha1: null, token: 'box-2D(eu)', ep: 'img' }],
  media_sig: 'abcdefghijklmnopqrstuvwxyz012345', media_exp: 2000000000, ...o,
})
const found = (n, by, o = {}) => ({ game_id: uid(n), outcome: 'match', basis: by[0], rom_filename: 'Game.sfc', system: { id: 4, name: 'Super Nintendo' }, candidate: cand(100 + n, by, o.candidate), ...o.result })
const applied = (n, media = []) => ({ game_id: uid(n), outcome: 'applied', written: ['description'], media })

// ── The limits the queue counts on are the function's own ──
const fn = read('supabase/functions/screenscraper-sync/index.ts')
ok(new RegExp(`const FIND_MAX = ${Q.FIND_CHUNK}\\b`).test(fn), 'a round looks up as many games as the function takes (FIND_MAX)')
ok(new RegExp(`const APPLY_BATCH_MAX = ${Q.APPLY_CHUNK}\\b`).test(fn), 'a save call sends as many games as the function takes (APPLY_BATCH_MAX)')
ok(fn.includes(`'${Q.BUDGET_REASON}'`), 'the storage stop reads the words the function really says for a refused copy')
ok(Q.SURE_BASES.every(b => P.EXACT_BASES.includes(b)) && !Q.SURE_BASES.includes('id') && !Q.SURE_BASES.includes('serial') && !Q.SURE_BASES.includes('previous'),
  'sure bases are file identity only: hash and verified file name')
ok(/game_ids\.map\(String\)\.filter\(\(x: string\) => UUID\.test\(x\)\)\.slice\(0, 500\)/.test(fn) && Q.UNDO_CHUNK <= 500, 'an undo part fits the function\'s game_ids limit')

// ── What is sure ──
eq(Q.classifyFind(found(1, ['filename'])), 'sure', 'a verified file name is sure')
eq(Q.classifyFind(found(1, ['hash'])), 'sure', 'a hash of the game\'s own file is sure, on its own system')
eq(Q.classifyFind(found(1, ['hash'], { candidate: { system: { id: 1, name: 'Megadrive' } } })), 'pick', 'a hash filed under another system waits for a tap')
eq([Q.classifyFind(found(1, ['hash'], { result: { system: null } })), Q.classifyFind(found(1, ['hash'], { candidate: { system: { id: null, name: null } } }))], ['pick', 'pick'], '…and when either system is not known')
eq(Q.classifyFind(found(1, ['hash'], { candidate: { flags: ['system not confirmed'] } })), 'pick', 'the function\'s own marker for it is a warning like the others (what an older app goes by)')
eq(Q.classifyFind(found(1, ['hash'], { candidate: { rom: { flags: ['retroachievement'] } } })), 'sure', 'a RetroAchievements dump is no warning')
eq(Q.classifyFind(found(1, ['filename'], { candidate: { flags: ['best dump'] } })), 'sure', '"best dump" is not a warning')
eq(Q.classifyFind(found(1, ['name'])), 'pick', 'a name match waits for the owner')
eq(Q.classifyFind(found(1, ['filename_guess'])), 'pick', 'a file name ScreenScraper only guessed waits')
eq(Q.classifyFind(found(1, ['previous'])), 'pick', 'a previous match alone is not sure (not confirmed by file)')
eq(Q.classifyFind(found(1, ['previous', 'filename'])), 'sure', '…but is when the same entry is also confirmed by file')
eq(Q.classifyFind(found(1, ['id'])), 'pick', 'an id is an entry, not this file')
eq(Q.classifyFind(found(1, ['serial'])), 'pick', 'a serial is an entry, not this file')
eq(Q.classifyFind(found(1, ['filename'], { candidate: { flags: ['hack'] } })), 'pick', 'a file match flagged as a hack waits')
eq(Q.classifyFind(found(1, ['filename']), '555'), 'pick', 'a file match for a game matched to ANOTHER entry waits: the run never replaces a match by itself')
eq(Q.classifyFind(found(1, ['filename']), '101'), 'sure', '…the same entry again is no replacement')
eq([Q.slimPick(found(1, ['filename']), ['eu'], '555').replaces, Q.slimPick(found(1, ['name']), ['eu'], null).replaces], [true, false], '…and the pick says it would replace the present match')
eq([...Q.currentMatches([game(1, { ss_jeu_id: '7' }), game(2), game(3, { external_source: 'screenscraper', external_ref: '9' })])], [[uid(1), '7'], [uid(3), '9']], 'a game\'s present match: this version\'s marker, or the old scraper\'s')
eq(Q.classifyFind({ game_id: uid(1), outcome: 'no_match' }), 'no_match', 'no match')
eq(Q.classifyFind({ game_id: uid(1), outcome: 'unmatchable', reason: 'x' }), 'unmatchable', 'cannot be looked up')
eq(Q.classifyFind({ game_id: uid(1), outcome: 'error', reason: 'busy' }), 'error', 'a failed lookup')
eq(Q.classifyFind({ game_id: uid(1), outcome: 'match' }), 'error', 'a match without an entry is a failure, never a save')
eq(Q.classifyFind(found(1, ['filename'], { candidate: { jeu_id: 'DROP TABLE' } })), 'error', 'an entry id that is not a number is never saved')

// ── Which games a run takes ──
const lib = [
  game(3, { title: 'Charlie' }), game(1, { title: 'Alpha' }), game(2, { title: 'Bravo', ss_jeu_id: '5', ss_scraped_at: '2026-12-01T10:00:00Z', description: 'x', primary_cover_url: 'https://example.com/c.png' }),
  game(4, { title: 'Delta', platforms: [platform({ esde_system: 'gba' })] }), game(5, { title: 'Echo', external_source: 'screenscraper', external_ref: '9' }),
  game(6, { title: 'Foxtrot' }), game(7, { title: 'Golf' }),
]
const none = new Set()
eq(Q.queueScope(lib, { filter: 'todo', system: '', known: none, rejected: none }).ids, [uid(1), uid(3), uid(4), uid(6), uid(7)], 'Not scraped, in title order')
eq(Q.queueScope(lib, { filter: 'todo', system: 'gba', known: none, rejected: none }).ids, [uid(4)], '…narrowed to the chosen system')
eq(Q.queueScope(lib, { filter: 'old', system: '', known: none, rejected: none }).ids, [uid(5)], 'Old matches: matched, never saved by this version')
eq(Q.queueScope(lib, { filter: 'no_cover', system: '', known: none, rejected: none }).ids.includes(uid(2)), false, 'No cover leaves out a game that has one')
eq(Q.queueScope(lib, { filter: 'no_desc', system: '', known: none, rejected: none }).ids.includes(uid(2)), false, 'No description leaves out a game that has one')
eq(Q.queueScope(lib, { filter: 'all', system: '', known: none, rejected: none }).ids.length, 7, 'All takes every game')
let scope = Q.queueScope(lib, { filter: 'todo', system: '', known: new Set([uid(3)]), rejected: new Set([uid(6)]), handled: new Set([uid(7)]) })
eq(scope, { ids: [uid(1), uid(4)], skipped: [uid(3), uid(6)] }, 'a new run skips a known miss and a "None of these", and a game saved by hand is not in it at all')
ok(Q.batchMatches(lib[0], 'todo') && !Q.batchMatches(lib[2], 'todo') && Q.batchMatches(lib[4], 'old'), 'the list and the queue ask the same filter question')

// ── A whole run: find 10 → save the sure ones 5 at a time → next ──
const ids = Array.from({ length: 23 }, (_, i) => uid(i + 1))
let q = Q.startQueue(ids, { runId: RUN, filter: 'todo', system: '', now: 1000 })
eq([q.status, q.total, q.pending.length], ['running', 23, 23], 'a new run is running with every game pending')
eq(Q.queueAccounted(q), 23, 'every game is in exactly one place at the start')
let step = Q.nextStep(q, 1)
eq([step.kind, step.ids.length, step.ids[0]], ['find', 10, uid(1)], 'the first step looks up the first 10')
q = Q.beginStep(q, step)
eq(Q.nextStep(q, 1), null, 'one call at a time: nothing new starts while a call is in flight')
eq(Q.stepNow(q, id => `game ${id}`), { verb: 'Looking up', first: `game ${q.step.ids[0]}`, more: 9 }, 'the card says what is in flight: the first game and how many go with it')
eq(q.pending.length, 23, 'a lookup in flight keeps its games pending (a reload looks them up again, no harm)')
// 1-6 sure, 7 name, 8 no match, 9 unmatchable, 10 error
const round1 = [
  ...[1, 2, 3, 4, 5, 6].map(n => found(n, ['filename'])), found(7, ['name']),
  { game_id: uid(8), outcome: 'no_match' }, { game_id: uid(9), outcome: 'unmatchable', reason: 'needs 4 letters' }, { game_id: uid(10), outcome: 'error', reason: 'ScreenScraper is busy' },
]
q = Q.findAnswered(q, step.ids, { status: 'ok', results: round1, remaining_today: 4200 }, ['eu'])
eq([q.sure.length, q.picks.length, q.misses.length, q.failed.length, q.pending.length, q.remainingToday], [6, 1, 2, 1, 13, 4200], 'the round is filed: 6 sure, 1 pick, 2 without a match, 1 failed')
eq(q.status, 'running', 'one failed game does not stop the run')
eq(q.misses, [{ id: uid(8), why: 'no_match' }, { id: uid(9), why: 'unmatchable', reason: 'needs 4 letters' }], 'a miss keeps its reason')
eq(q.picks[0].cover, { type: 'box-2D', token: 'box-2D(eu)', ep: 'img' }, 'a pick keeps one cover reference, not the media list')
ok(!('media' in q.picks[0]) && !('candidate' in q.picks[0]) && JSON.stringify(q.picks[0]).length < 500, 'a pick is small enough to keep on the device')
eq(Q.pickCoverRef(q.picks[0]).candidate, { jeu_id: '107', system: { id: 4, name: 'Super Nintendo' }, media_sig: 'abcdefghijklmnopqrstuvwxyz012345', media_exp: 2000000000 }, 'the pick\'s cover is shown through the signed proxy')
step = Q.nextStep(q, 2000)
eq([step.kind, step.items.length, step.items.every(s => s.pick === null)], ['save', 5, true], 'then the sure ones are saved, at most 5 a call')
eq(Q.batchItems(step.items)[0], { game_id: uid(1), jeu_id: '101', system: 4, rom_filename: 'Game.sfc', matched_by: ['filename'] }, 'a save sends what "Save N ticked" sends')
q = Q.beginStep(q, step)
eq([q.sure.length, q.sending.length, q.step.kind], [1, 5, 'save'], 'the games of a save are written down as "sending" before the call leaves')
eq(Q.queueAccounted(q), 23, '…and still counted once')
// The function reached 3 before its deadline; 4 and 5 were not started.
q = Q.saveAnswered(q, { results: [applied(1), applied(2), { game_id: uid(3), outcome: 'error', reason: 'journal refused' }], not_started: [uid(4), uid(5)], remaining_today: 4100 })
eq([q.savedIds, q.sure.map(i => i.game_id), q.failed.map(f => [f.id, f.step])], [[uid(1), uid(2)], [uid(4), uid(5), uid(6)], [[uid(10), 'find'], [uid(3), 'save']]],
  'saved games are counted, a game not started goes back in line, a refused one fails with its reason')
eq(q.sending, [], 'nothing stays "sending" after the answer')
step = Q.nextStep(q, 3000)
eq([step.kind, step.items.map(s => s.item.game_id)], ['save', [uid(4), uid(5), uid(6)]], 'the games not started are sent next — once')
q = Q.saveAnswered(Q.beginStep(q, step), { results: [applied(4), applied(5), applied(6)] })
eq(Q.nextStep(q, 1).kind, 'find', 'with nothing left to save, the next 10 are looked up')
let c = Q.queueCounters(q)
eq([c.done, c.total, c.saved, c.waiting, c.noMatch, c.failed, c.left], [10, 23, 5, 1, 2, 2, 13], 'the counters: done / total, saved, waiting, no match, failed')
eq(c.saved + c.waiting + c.noMatch + c.failed + c.skipped + c.left, c.total, 'the counters add up to the total')

// ── Pause, resume, leaving ──
let paused = Q.pauseQueue(q, 'owner')
eq([paused.status, Q.stopLine(paused), Q.nextStep(paused, 1)], ['paused', 'Paused.', null], 'paused: nothing starts by itself')
// Where the run lives (owner, 23.12.2026: "It pauses when you leave and continues when you come back.")
const away = Q.pauseQueue(q, 'away', Q.AWAY.hidden)
eq([away.status, away.reason, Q.stopLine(away), Q.nextStep(away, 1)], ['paused', 'away', Q.AWAY.hidden, null], 'leaving pauses the run by itself, and the card says why')
ok(Q.canContinue(away) && Q.nextStep(Q.resumeQueue(away), 1).ids[0] === uid(11), '…and it may go on by itself when the owner is back, from the same place')
eq([Q.canContinue(paused), Q.canContinue(Q.pauseQueue(paused, 'away', Q.AWAY.games)), Q.pauseQueue(paused, 'away').reason], [false, false, 'owner'], 'a press on Pause is not undone by coming back: only the run\'s own pause ends by itself')
eq([Q.pauseQueue(away, 'owner').reason, Q.canContinue(Q.pauseQueue(away, 'owner'))], ['owner', false], '…and Pause pressed during the run\'s own pause holds')
ok([Q.AWAY.games, Q.AWAY.hidden, Q.AWAY.oneGame].every(t => /^Paused while .+ — it goes on when /.test(t)), 'each of its own pauses says it goes on by itself: Games left, the app in the background, One game open')
eq(Q.queueBadge(q), { text: '10/23', short: '43%', label: 'Fix all is running: 10 of 23', paused: false }, 'the navigation\'s badge while it runs: done/total')
eq(Q.queueBadge(away), { text: '‖ 10/23', short: '‖ 43%', label: 'Fix all is paused at 10 of 23', paused: true }, '…and with a paused mark otherwise')
eq(Q.queueBadge(null), null, '…and none without a run')
eq(Q.nextStep(Q.resumeQueue(paused), 1).ids[0], uid(11), 'resume goes on from the same place')
let acc = Q.acceptPick(paused, uid(7))
step = Q.nextStep(acc, 5)
eq([step.kind, step.items.length, step.items[0].pick.game_id], ['save', 1, uid(7)], 'a pick the owner accepts is saved even while paused')
acc = Q.saveAnswered(Q.beginStep(acc, step), { results: [applied(7)] })
eq([acc.picks.length, acc.savedIds.includes(uid(7)), acc.status, Q.nextStep(acc, 1)], [0, true, 'paused', null], '…and counts as saved; the run stays paused')
const rej = Q.rejectPick(paused, uid(7))
eq([rej.picks.length, rej.misses.at(-1)], [0, { id: uid(7), why: 'rejected' }], '"None of these" leaves the list and is counted without a match')
eq(Q.withRejected([uid(1), uid(2)], uid(1)), [uid(2), uid(1)], '…and is remembered once')
eq(Q.withRejected(Array.from({ length: Q.REJECTED_MAX }, (_, i) => uid(i)), uid(99999)).length, Q.REJECTED_MAX, '…in a list that never grows without end')

// ── The allowance floor ──
step = Q.nextStep(q, 1)
let floor = Q.findAnswered(Q.beginStep(q, step), step.ids, { status: 'quota_exhausted', remaining_today: 280, message: 'Only 280 ScreenScraper requests left today — keeping the last 300 for the handheld.' }, ['eu'])
eq([floor.status, floor.reason, floor.pending.length, floor.remainingToday], ['stopped', 'allowance', 13, 280], 'at the floor nothing was looked up and the run stops for the day')
eq(Q.stopLine(floor), 'Today’s ScreenScraper allowance is used — continue tomorrow.', '…with the reason in the owner\'s words')
eq(Q.nextStep(Q.resumeQueue(floor), 1).ids[0], uid(11), '…and tomorrow it resumes from the same place')
const held = Q.acceptPick(floor, uid(7))
eq([held.picks[0].accepted, Q.nextStep(held, 1)], [true, null], 'a pick accepted while ScreenScraper refuses is remembered, not sent into the same refusal')
let floorSave = Q.resumeQueue(held)
floorSave = Q.saveRefused(Q.beginStep(floorSave, Q.nextStep(floorSave, 1)), 'Only 280 left')
eq([floorSave.picks.length, floorSave.picks[0].accepted, floorSave.sending.length, Q.nextStep(floorSave, 1)], [1, true, 0, null], 'a save refused at the floor started nothing: the pick keeps its Accept, and is not sent in a loop')
eq(Q.nextStep(Q.resumeQueue(floorSave), 1).items.map(i => i.item.game_id), [uid(7)], '…Resume saves it without a second tap')

// ── The first refusal ──
{
  const REASON = 'ScreenScraper is closed right now (their servers are overloaded) — try again later.'
  const stopped = { kind: 'closed', message: REASON }
  const waits = n => ({ game_id: uid(n), outcome: 'error', reason: REASON, waiting: true })
  const start = () => Q.startQueue(Array.from({ length: 15 }, (_, i) => uid(i + 1)), { runId: RUN, filter: 'todo', system: '', now: 1 })
  const round = Q.nextStep(start(), 1)
  let r = Q.findAnswered(Q.beginStep(start(), round), round.ids, { status: 'ok', stopped, results: [found(1, ['hash']), found(2, ['name']), { game_id: uid(3), outcome: 'no_match' }, ...[4, 5, 6, 7, 8, 9, 10].map(waits)] }, ['eu'])
  eq([r.status, r.reason, Q.stopLine(r)], ['stopped', 'refused', `Stopped: ${REASON}`], 'a refusal in the middle of a round stops the run, with ScreenScraper\'s reason in plain words')
  eq([r.pending.length, r.sure.length, r.picks.length, r.misses.length, r.failed.length, r.skipped], [12, 1, 1, 1, 0, 0], 'the three that were answered are filed; the seven refused wait with the rest — none failed, none skipped')
  eq([Q.queueAccounted(r), Q.nextStep(r, 1)], [15, null], 'every game is in one place, and nothing is sent')
  const kept = Q.restoreQueue(JSON.parse(JSON.stringify(Q.queueToKeep(r))))
  eq([kept.status, kept.reason, kept.message], ['stopped', 'refused', REASON], 'a reload keeps the stop and its reason')
  const on = Q.resumeQueue(r)
  eq([on.status, Q.nextStep(on, 1).kind], ['running', 'save'], 'Resume goes on where it was')
  eq(Q.nextStep(Q.saveAnswered(Q.beginStep(on, Q.nextStep(on, 1)), { results: [applied(1)] }), 1).ids[0], uid(4), '…with the first game that waited')

  for (const [kind, reason] of [['quota', 'allowance'], ['ko_quota', 'allowance'], ['login', 'refused'], ['blocked', 'refused']]) {
    const x = Q.findAnswered(Q.beginStep(start(), round), round.ids, { status: 'ok', stopped: { kind, message: 'Words.' }, results: round.ids.map((_, i) => waits(i + 1)) }, ['eu'])
    eq([x.status, x.reason, x.message, x.pending.length], ['stopped', reason, 'Words.', 15], `${kind}: stopped (${reason}), all fifteen still wait`)
  }
  const away = Q.findAnswered(Q.pauseQueue(Q.beginStep(start(), round), 'away', 'x'), round.ids, { status: 'ok', stopped, results: round.ids.map((_, i) => waits(i + 1)) }, ['eu'])
  eq([away.status, Q.canContinue(away)], ['stopped', false], 'refused while the run had paused itself: it does not go on by itself into the same refusal')

  let s = { ...start(), pending: [], sure: [1, 2, 3].map(n => ({ game_id: uid(n), jeu_id: String(100 + n), system: 4, rom_filename: 'a', matched_by: ['hash'] })), picks: [4, 5, 6].map(n => ({ ...Q.slimPick(found(n, ['name']), ['eu']), accepted: true })), total: 6 }
  const step5 = Q.nextStep(s, 1)
  s = Q.saveAnswered(Q.beginStep(s, step5), { results: [applied(1), waits(2), waits(3), waits(4), waits(5)], stopped: { kind: 'quota', message: 'Used up.' } })
  eq([s.status, s.reason, s.savedIds.length, s.sure.map(i => i.game_id), s.picks.map(p => p.game_id), s.failed.length], ['stopped', 'allowance', 1, [uid(2), uid(3)], [uid(4), uid(5), uid(6)], 0],
    'a refusal in the middle of a save round: what was saved counts, the others go back where they were')
  eq([s.picks.every(p => p.accepted), Q.nextStep(s, 1)], [true, null], 'the owner\'s Accept is kept, and the stopped run sends nothing by itself')
  eq(Q.queueAccounted(s), 6, 'nothing is lost')
  eq(Q.nextStep(Q.resumeQueue(s), 1).items.map(i => i.item.game_id), [uid(2), uid(3), uid(4), uid(5), uid(6)], 'Resume saves the accepted picks with the rest, no second tap')
  const later = Q.restoreQueue(JSON.parse(JSON.stringify(Q.queueToKeep(s))))
  eq([later.picks.map(p => p.accepted), Q.nextStep(later, 1), Q.nextStep(Q.resumeQueue(later), 1).items.length], [[true, true, true], null, 5], '…also after a reload ("continue tomorrow"): opening the page still sends nothing')
  const broke = Q.restoreQueue({ ...JSON.parse(JSON.stringify(Q.queueToKeep(s))), reason: 'error' })
  eq([broke.picks.map(p => p.accepted), Q.nextStep(broke, 1)], [[false, false, false], null], 'a run stopped by anything else comes back with its picks waiting for a tap, as before')

  const slow = Q.findAnswered(Q.beginStep(start(), round), round.ids, { status: 'ok', results: [found(1, ['hash']), ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => ({ ...waits(n), reason: 'too slow' }))] }, ['eu'])
  eq([slow.status, slow.pending.length, slow.failed.length], ['running', 14, 0], 'a round cut short by its deadline: the rest is asked again, the run goes on')
  const none = Q.findAnswered(Q.beginStep(start(), round), round.ids, { status: 'ok', results: round.ids.map((_, i) => ({ ...waits(i + 1), reason: 'too slow' })) }, ['eu'])
  eq([none.status, none.message, none.pending.length], ['stopped', 'too slow', 15], '…but a round without a single answer stops it (never an endless loop)')
  eq([undefined, null, 'closed', {}, { kind: 'busy', message: 'x' }, { kind: '<b>' }].map(Q.readStopped), Array(6).fill(null), 'only a known refusal counts as one')
  eq(Q.readStopped({ kind: 'login', message: 'y'.repeat(999), extra: 1 }), { kind: 'login', message: 'y'.repeat(240) }, '…its words cut to the card\'s length')
  const old = Q.findAnswered(Q.beginStep(start(), round), round.ids, { status: 'ok', results: [found(1, ['filename']), { game_id: uid(2), outcome: 'error', reason: 'busy' }] }, ['eu'])
  eq([old.status, old.failed.length, old.skipped], ['running', 1, 8], 'an answer of the function before this reads as it did')
}

// ── The storage budget ──
let s1 = Q.findAnswered(Q.beginStep(q, step), step.ids, { status: 'ok', results: [11, 12].map(n => found(n, ['filename'])) }, ['eu'])
eq(s1.skipped, 8, 'a game the function no longer finds leaves the run as skipped')
let sStep = Q.nextStep(s1, 1)
let full = Q.saveAnswered(Q.beginStep(s1, sStep), { results: [applied(11, [{ type: 'box-2D', mode: 'on_demand', ok: true, reason: 'kept online instead of copied: over your storage budget' }]), applied(12)] })
eq([full.status, full.reason, full.savedIds.length], ['stopped', 'storage', 7], 'a copy refused by the budget stops the run — after counting what was saved')
ok(/storage budget is full/.test(Q.stopLine(full)), '…and says why')
const onward = Q.resumeQueue(full)
eq([onward.status, onward.storageOk], ['running', true], 'the owner may resume past the warning')
ok(!Q.hitBudget(applied(1, [{ type: 'box-2D', mode: 'store', ok: true }])) && Q.hitBudget(applied(1, [{ type: 'ss', ok: true, reason: 'kept your existing copy: over your storage budget' }])), 'only the budget\'s own words count')
let again = Q.findAnswered(Q.beginStep(onward, Q.nextStep(onward, 1)), Q.nextStep(onward, 1).ids, { status: 'ok', results: [found(21, ['filename'])] }, ['eu'])
again = Q.saveAnswered(Q.beginStep(again, Q.nextStep(again, 1)), { results: [applied(21, [{ type: 'box-2D', ok: true, reason: 'kept online instead of copied: over your storage budget' }])] })
eq(again.status, 'running', '…and is then not stopped for it again')

// ── Errors: nothing lost, nothing sent twice ──
let e1 = Q.findFailed(Q.beginStep(q, step), 'Failed to send a request to the Edge Function')
eq([e1.status, e1.reason, e1.pending.length, e1.savedIds.length, e1.step], ['stopped', 'error', 13, 5, null], 'a lookup call that fails moves nothing: what was saved stays, the games wait')
ok(/^Stopped: Failed to send/.test(Q.stopLine(e1)), '…and the card gives the reason')
const cut = Q.findFailed(Q.pauseQueue(Q.beginStep(q, step), 'away', Q.AWAY.hidden), 'Failed to send a request to the Edge Function')
eq([cut.status, cut.reason, cut.step, cut.failed.length, cut.pending.length], ['paused', 'away', null, q.failed.length, 13], 'a lookup the system cut off while the owner was away is a pause, not an error: nothing failed, nothing moved')
let allBad = Q.findAnswered(Q.beginStep(q, step), step.ids, { status: 'ok', results: step.ids.map(id => ({ game_id: id, outcome: 'error', reason: 'ScreenScraper is closed' })) }, ['eu'])
eq([allBad.status, allBad.reason, allBad.message, allBad.failed.length], ['stopped', 'error', 'ScreenScraper is closed', 12], 'a round in which every game failed stops the run instead of failing through the list')
let e2q = Q.findAnswered(Q.beginStep(q, step), step.ids, { status: 'ok', results: [11, 12, 13].map(n => found(n, ['filename'])) }, ['eu'])
const T = Date.parse('2026-12-24T12:00:00Z')
let e2step = Q.nextStep(e2q, T)
let e2 = Q.saveFailed(Q.beginStep(e2q, e2step), 'network gone')
eq([e2.status, e2.reason, e2.sending.length, e2.sure.length], ['stopped', 'error', 0, 0], 'a save call that breaks off stops the run')
eq(e2.failed.filter(f => f.unknown).map(f => [f.id, f.unknown]), [11, 12, 13].map(n => [uid(n), { jeu_id: String(100 + n), at: T }]), '…its games stand as failed with what was sent')
const cutSave = Q.saveFailed(Q.pauseQueue(Q.beginStep(e2q, e2step), 'away', Q.AWAY.hidden), 'Load failed')
eq([cutSave.status, cutSave.reason, cutSave.failed.length, cutSave.limbo.map(s => s.item.game_id), cutSave.sending.length], ['paused', 'away', e2q.failed.length, [uid(11), uid(12), uid(13)], 0],
  'a save the system cut off while the owner was away is a pause too: no failures — its games wait, not confirmed')
eq(Q.queueAccounted(cutSave), 23, '…still counted once')
const backFirst = Q.saveFailed(Q.resumeQueue(Q.pauseQueue(Q.beginStep(e2q, e2step), 'away', Q.AWAY.hidden)), 'Load failed')
eq([backFirst.status, backFirst.failed.length, backFirst.limbo.length], ['running', e2q.failed.length, 3], '…the same when the owner is back before the cut-off call fails: the run goes on, nothing failed')
const backFirstFind = Q.findFailed(Q.resumeQueue(Q.pauseQueue(Q.beginStep(q, step), 'away', Q.AWAY.hidden)), 'Load failed')
eq([backFirstFind.status, backFirstFind.pending.length, Q.nextStep(backFirstFind, 1).kind], ['running', 13, 'find'], '…and a cut-off lookup is simply looked up again')
ok(!Q.beginStep(q, step).step.away && !Q.pauseQueue(Q.beginStep(q, step), 'owner').step.away, 'a call that fails while the owner is watching (or after a press on Pause) is still an error to report')
let back2 = Q.resumeQueue(cutSave)
const resent = []
for (let i = 0; i < 20; i++) {
  const st = Q.nextStep(back2, 1)
  if (!st || st.kind === 'done') break
  back2 = Q.beginStep(back2, st)
  if (st.kind === 'find') back2 = Q.findAnswered(back2, st.ids, { status: 'ok', results: st.ids.map(id => ({ game_id: id, outcome: 'no_match' })) }, ['eu'])
  else { resent.push(...st.items.map(x => x.item.game_id)); back2 = Q.saveAnswered(back2, { results: st.items.map(x => ({ game_id: x.item.game_id, outcome: 'applied' })) }) }
}
eq([resent.filter(id => [uid(11), uid(12), uid(13)].includes(id)), back2.limbo.length, Q.queueCounters(back2).unconfirmed], [[], 3, 3], '…and when the run goes on they are never sent again by it')
const limboSettled = Q.reconcileSaves(cutSave, [game(11, { ss_jeu_id: '111', ss_scraped_at: new Date(T + 500).toISOString() }), game(12), game(13)])
eq([limboSettled.savedIds.includes(uid(11)), limboSettled.limbo.map(s => s.item.game_id)], [true, [uid(12), uid(13)]], 'the library settles them: the one it shows on that entry, saved since the call, is saved')
const rechecked = Q.recheckLimbo(limboSettled)
eq([rechecked.limbo.length, rechecked.pending.slice(0, 2), rechecked.status], [0, [uid(12), uid(13)], 'running'], 'the owner\'s "Check again" looks the rest up afresh')
const afterBreak = Q.resumeQueue(e2)
const sentAgain = []
let walk = afterBreak
for (let i = 0; i < 20; i++) {
  const st = Q.nextStep(walk, 1)
  if (!st || st.kind === 'done') break
  walk = Q.beginStep(walk, st)
  if (st.kind === 'find') walk = Q.findAnswered(walk, st.ids, { status: 'ok', results: st.ids.map(id => ({ game_id: id, outcome: 'no_match' })) }, ['eu'])
  else { sentAgain.push(...st.items.map(s => s.item.game_id)); walk = Q.saveAnswered(walk, { results: st.items.map(s => ({ game_id: s.item.game_id, outcome: 'applied' })) }) }
}
eq(sentAgain.filter(id => [uid(11), uid(12), uid(13)].includes(id)), [], '…and are never sent again by the run itself')
// The library settles them: 11 landed (same entry, saved since), 12 did not, 13 shows another entry.
const settled = Q.reconcileSaves(e2, [
  game(11, { ss_jeu_id: '111', ss_scraped_at: new Date(T + 500).toISOString() }), game(12),
  game(13, { ss_jeu_id: '999', ss_scraped_at: new Date(T + 500).toISOString() }),
])
eq([settled.savedIds.includes(uid(11)), settled.failed.filter(f => f.unknown).map(f => f.id)], [true, [uid(12), uid(13)]], 'the library settles a save nobody heard back from: saved only when it shows that entry, saved since the call')
eq(Q.reconcileSaves(e2, [game(11, { ss_jeu_id: '111', ss_scraped_at: '2020-01-01T00:00:00Z' })]).savedIds.includes(uid(11)), false, 'an old save of the same entry is not this call\'s')
ok(Q.reconcileSaves(q, lib) === q, 'nothing to settle → the same object (no re-render loop)')
const mute = Q.saveAnswered(Q.beginStep(e2q, e2step), { results: [applied(11)] })
eq(mute.failed.filter(f => f.step === 'save').map(f => [f.id, f.reason]).slice(-2), [[uid(12), 'the save did not answer for this game'], [uid(13), 'the save did not answer for this game']],
  'a game a save answer does not mention is a failure, never a silent retry')
const retried = Q.retryFailed(e2)
eq([retried.failed.length, retried.pending.slice(0, 5), retried.status], [0, [uid(10), uid(3), uid(11), uid(12), uid(13)], 'running'], 'the owner\'s Retry looks the failed games up afresh, first')
eq(Q.queueAccounted(retried), 23, '…each still counted once')

// ── Before a lookup, and when the library changes ──
const dropped = Q.dropUnwanted(q, [uid(11), uid(12), uid(13), uid(14)], [game(11), game(12, { ss_jeu_id: '8', ss_scraped_at: '2026-12-24T10:00:00Z' }), game(14)], new Set([uid(14)]))
eq([dropped.ids, dropped.queue.skipped, dropped.queue.pending.length], [[uid(11)], 3, 10], 'before a lookup: a game that is gone, scraped by hand meanwhile, or saved by hand this session is skipped, not looked up')
ok(Q.dropUnwanted(q, [uid(11)], [game(11)], new Set()).queue === q, 'nothing to drop → the same queue')
const everyone = ids.map((_, i) => game(i + 1))
ok(Q.pruneQueue(q, everyone) === q, 'a library that still holds every game changes nothing')
const pruned = Q.pruneQueue(q, everyone.filter(g => g.id !== uid(15)).map(g => (g.id === uid(7) ? { ...g, ss_scraped_at: new Date(5000).toISOString() } : g)))
eq([pruned.pending.includes(uid(15)), pruned.picks.length, pruned.skipped, pruned.savedByHand, Q.queueCounters(pruned).saved], [false, 0, 1, 1, 6],
  'a deleted game leaves the run; a pick answered from One game meanwhile is no longer a question — and counts as saved, by the owner')
// The run must never put its entry over one the owner saved by hand: paused with sure matches unsaved, the owner saves
// another entry for one of them in One game, then resumes.
const waitingSure = Q.pauseQueue(Q.findAnswered(Q.beginStep(q, step), step.ids, { status: 'ok', results: [11, 12, 13].map(n => found(n, ['filename'])) }, ['eu']), 'owner')
eq(waitingSure.sure.map(i => i.game_id), [uid(11), uid(12), uid(13)], '(three sure matches wait, unsaved, in a paused run)')
const ownerSaved = Q.pruneQueue(waitingSure, everyone.map(g => (g.id === uid(12) ? { ...g, ss_jeu_id: '4242', ss_scraped_at: new Date(5000).toISOString() } : g)))
eq([ownerSaved.sure.map(i => i.game_id), ownerSaved.savedByHand], [[uid(11), uid(13)], 1], 'a sure match whose game the owner saved by hand meanwhile is dropped, not sent over the owner\'s entry')
eq(Q.nextStep(Q.resumeQueue(ownerSaved), 1).items.map(x => x.item.game_id), [uid(11), uid(13)], '…so Resume saves only the others')
const beforeLibrary = Q.pruneQueue(waitingSure, everyone, new Set([uid(13)]))
eq([beforeLibrary.sure.map(i => i.game_id), beforeLibrary.savedByHand], [[uid(11), uid(12)], 1], '…also when the library does not show the save yet (the save made by hand is known first)')
eq([Q.queueAccounted(ownerSaved), Q.queueCounters(ownerSaved).undoable], [23, 5], '…counted once, and not part of the run\'s Undo')
const backPick = Q.restorePick(rej, q.picks[0])
eq([backPick.picks.map(p => p.game_id), backPick.misses.some(m => m.why === 'rejected')], [[uid(7)], false], 'Undo of "None of these" makes the pick a question again')
ok(Q.restorePick(q, q.picks[0]) === q, '…and does nothing for a pick that was not answered')
ok(Q.pruneQueue(Q.beginStep(q, step), []) .pending.length === 13, 'nothing is pruned while a call is in flight')
const swap = Q.absorbFinds(q, [found(11, ['filename']), found(12, ['filename'])], ['eu'], new Map([[uid(11), '4242'], [uid(12), '112']]))
eq([swap.sure.map(i => i.game_id), swap.picks.filter(p => p.replaces).map(p => p.game_id)], [[uid(12)], [uid(11)]], 'in a round, the file match that would replace another match goes to the pick list')
const hand = Q.absorbFinds(q, [found(11, ['filename']), found(12, ['name']), found(1, ['filename']), found(11, ['name'])], ['eu'])
eq([hand.sure.map(i => i.game_id), hand.picks.map(p => p.game_id), hand.pending.length], [[uid(11)], [uid(7), uid(12)], 11], 'a lookup made by hand joins the run once — and only for a game still waiting')

// ── The end, and Undo ──
let end = q
for (let i = 0; i < 30 && end.status === 'running'; i++) {
  const st = Q.nextStep(end, 1)
  if (st.kind === 'done') { end = Q.finishQueue(end); break }
  end = Q.beginStep(end, st)
  end = st.kind === 'find'
    ? Q.findAnswered(end, st.ids, { status: 'ok', results: st.ids.map((id, k) => (k % 2 ? { game_id: id, outcome: 'no_match' } : { ...found(1, ['filename']), game_id: id })) }, ['eu'])
    : Q.saveAnswered(end, { results: st.items.map(s => ({ game_id: s.item.game_id, outcome: 'applied' })) })
}
c = Q.queueCounters(end)
eq([end.status, c.done, c.left, c.waiting, Q.stopLine(end)], ['done', 23, 0, 1, 'Finished — 1 waits for your pick, 2 failed.'], 'the run finishes when every game is settled, and says what is left for the owner')
eq(Q.stopLine({ ...end, picks: [], failed: [] }), 'Finished.', '…or just that it finished')
eq(Q.queueBadge(end), { text: '1', short: '1', label: 'Fix all finished — 1 wait for your pick', paused: false }, 'a finished run\'s badge is the picks that wait')
eq(Q.nextStep(end, 1), null, 'a finished run starts nothing')
eq(Q.stopLine({ ...end, status: 'paused', reason: 'owner' }), 'Finished — 1 waits for your pick, 2 failed.', 'a run paused on its very last call has nothing left to resume, and says so')
eq(Q.nextStep(Q.acceptPick(end, uid(7)), 1).kind, 'save', '…but an accepted pick is still saved')
const undone = Q.afterUndo(end, [end.savedIds[0], end.savedIds[1], uid(500)])
eq([undone.savedIds.length, undone.undone, Q.queueAccounted(undone)], [end.savedIds.length - 2, 2, 23], 'Undo takes exactly the reverted games out of the saved count, and they stay counted')

// ── What is kept on the device, and what comes back ──
const midSave = Q.beginStep(e2q, e2step)
const kept = JSON.parse(JSON.stringify(Q.queueToKeep(Q.acceptPick(midSave, uid(7)))))
eq(kept.step, null, 'the call in flight is not kept')
const back = Q.restoreQueue(kept)
eq([back.status, back.reason, Q.stopLine(back), Q.canContinue(back)], ['paused', 'left', 'Paused: the app was closed or reloaded.', false], 'after a reload a running run is paused and waits for Resume — it does not go on by itself')
eq(Q.canContinue(Q.restoreQueue(JSON.parse(JSON.stringify(Q.queueToKeep(away))))), false, '…nor does a run that had paused itself before the app was closed')
eq([back.pending, back.savedIds, back.total], [midSave.pending, midSave.savedIds, 23], '…from the same place')
eq([back.sending.length, back.failed.length, back.limbo.map(s => [s.item.game_id, s.item.jeu_id, s.at])], [0, midSave.failed.length, [11, 12, 13].map(n => [uid(n), String(100 + n), T])],
  'a save that was in flight at the reload is neither failed nor sent again: it waits, not confirmed, with what it sent')
eq(Q.nextStep(Q.resumeQueue(back), 1).kind === 'save' ? Q.nextStep(Q.resumeQueue(back), 1).items.map(x => x.item.game_id) : [], [], '…Resume does not send it')
eq(back.picks.map(p => p.accepted), [false], 'an accepted pick waits for a new tap after a reload (opening the page writes nothing)')
eq(Q.nextStep(back, 1), null, '…so a restored run starts no call by itself')
eq(Q.queueAccounted(back), 23, 'a restored run still counts every game once')
eq(Q.restoreQueue(JSON.parse(JSON.stringify(Q.queueToKeep(floor)))).reason, 'allowance', 'a run stopped at the allowance comes back saying so')
eq(Q.restoreQueue(JSON.parse(JSON.stringify(Q.queueToKeep(end)))).status, 'done', 'a finished run comes back finished')
// Hostile or broken device data is dropped, never resumed.
const bad = (patch, label) => eq(Q.restoreQueue({ ...kept, ...patch }), null, label)
eq(Q.restoreQueue(null), null, 'nothing kept → no run')
eq(Q.restoreQueue('{"v":1}'), null, 'text is not a run')
bad({ v: 2 }, 'another version is dropped')
bad({ runId: 'not-a-uuid' }, 'a run id that is not a UUID is dropped')
bad({ filter: 'everything' }, 'an unknown filter is dropped')
bad({ pending: [...kept.pending, '../../etc/passwd'] }, 'a game id that is not a UUID is dropped')
bad({ pending: [...kept.pending, kept.savedIds[0]] }, 'a game in two places is dropped')
bad({ total: 9999 }, 'a total that does not add up is dropped')
bad({ sure: [{ game_id: uid(40), jeu_id: '1; DROP', system: 4, rom_filename: null, matched_by: ['filename'] }] }, 'an entry id that is not a number is dropped')
bad({ picks: [{ ...kept.picks[0], matched_by: ['trust me'] }] }, 'an unknown match basis is dropped')
bad({ failed: 'none' }, 'a list that is not a list is dropped')
const odd = Q.restoreQueue({ ...kept, picks: [{ ...kept.picks[0], cover: { type: 'box-2D', token: 'https://example.com/x.png', ep: 'img' }, sig: '<script>', title: 'T'.repeat(900) }] })
eq([odd.picks[0].cover, odd.picks[0].sig, odd.picks[0].title.length], [null, null, 200], 'a pick\'s cover reference, signature and title are checked on the way back in')
eq(Q.restoreRejected([uid(1), 'x', 5, uid(1), uid(2)]), [uid(1), uid(2)], 'the kept "None of these" ids are checked too')
eq(Q.restoreRejected('nope'), [], '…and anything else is no list')
ok(JSON.stringify(Q.queueToKeep(Q.startQueue(Array.from({ length: 1000 }, (_, i) => uid(i)), { runId: RUN, filter: 'todo', system: '', now: 1 }))).length < 45_000, 'a 1\u00a0000-game run is kept in under 45 kB')

// ── The kept copy belongs to one account ──
const OWNER = uid(7001), OTHER = uid(7002)
const disk = JSON.parse(JSON.stringify(Q.toKeep(OWNER, midSave, [uid(15)])))
eq([disk.owner, disk.queue.step, disk.rejected], [OWNER, null, [uid(15)]], 'the device copy carries the account\'s id (and never the call in flight)')
eq([Q.fromKept(disk, OWNER).queue.runId, Q.fromKept(disk, OWNER).rejected], [RUN, [uid(15)]], 'the same account gets its run and its answers back')
eq(Q.fromKept(disk, OTHER), { queue: null, rejected: [] }, 'another account on this device gets nothing of it')
eq(Q.fromKept(disk, null), { queue: null, rejected: [] }, 'signed out, nothing is read')
eq(Q.toKeep(null, midSave, [uid(15)]), null, 'signed out, nothing is written: a closing page or a late answer cannot put the last account\'s games back')
eq(Q.fromKept({ queue: kept, rejected: [] }, OWNER), { queue: null, rejected: [] }, 'a copy without an owner is nobody\'s')

// ── Sign-out removes it; the store keeps only what restoreQueue checks ──
const store = read('src/features/games/test-game/components/scrape/tgScrapeQueueStore.ts')
const signOut = read('src/security/accountState.ts')
ok(store.includes("SCRAPE_QUEUE_KEY = 'lasci.games.scrapeQueue'") && signOut.includes("const GAMES_PREFIX = 'lasci.games.'") && signOut.includes('k?.startsWith(GAMES_PREFIX)) localStorage.removeItem(k)'),
  'the kept run is the account\'s: sign-out removes every key under the Games prefix, its own included (run on a fake device in verify-calendar-recurrence)')
ok(/fromKept\(JSON\.parse\(localStorage\.getItem\(SCRAPE_QUEUE_KEY\) \?\? 'null'\), storedSessionUserId\(\)\)/.test(store)
  && /const keep = toKeep\(storedSessionUserId\(\), s\.queue, s\.rejected\)\s+if \(keep\) localStorage\.setItem\(SCRAPE_QUEUE_KEY, JSON\.stringify\(keep\)\)/.test(store)
  && (store.match(/localStorage\./g) ?? []).length === 3 && /localStorage\.getItem\(supabaseSessionKey\)/.test(store),
  'the store touches the device three times only: who is signed in, toKeep out and fromKept in — both with that account\'s id')
// The store's reader of the signed-in account is storedSession's own rule: the project's exact key, a user id and a refresh token.
const sessionRule = read('src/security/storedSession.ts')
ok(/typeof id !== 'string' \|\| !id \|\| typeof session\?\.refresh_token !== 'string'/.test(sessionRule) && /typeof id === 'string' && id && typeof session\?\.refresh_token === 'string' \? id : null/.test(store),
  '…reading who is signed in by the same rule as security/storedSession.ts')
// One line of calls: the runner has one pump, and the hand buttons wait for it.
const runner = read('src/features/games/test-game/components/scrape/useScrapeQueue.ts')
ok(/let pumping = false/.test(runner) && /if \(pumping \|\| !deps\) return/.test(runner) && !/Promise\.all/.test(runner), 'the runner sends one call at a time (one pump, no rounds side by side), and only while Games is open')
ok(/byHand\(d\.qc, 0\)\.busy; i\+\+\) await wait/.test(runner) && /pruneQueue\(q, d\.games, hand\.saved\)/.test(runner), 'before every call it waits for a One game search or save in flight, and drops what the owner saved by hand')
ok(/const blocked = !visible \? AWAY\.hidden : oneGame \? AWAY\.oneGame : null/.test(runner) && /canContinue\(q\) \? resumeQueue\(q\) : q/.test(runner) && /pauseQueue\(q, 'away', AWAY\.games\)/.test(runner),
  'it pauses itself when Games is left, the app is hidden or One game is open — and goes on only from that pause')
ok(/!\('wakeLock' in navigator\)\) return/.test(runner) && /navigator\.wakeLock\.request\('screen'\)\.then\(.*, \(\) => undefined\)/.test(runner) && /void lock\?\.release\(\)/.test(runner), 'the screen is kept awake while it runs, where the browser can — and a refusal is silent')
const page = read('src/features/games/test-game/TestGamePage.tsx')
ok(/\{runner && <Suspense fallback=\{null\}><TgScrapeQueueRunner /.test(page) && /lasci\.games\.scrapeQueue/.test(page) && !/TgScrapeQueueRunner/.test(read('src/features/games/test-game/components/scrape/TgScrapeView.tsx')),
  'the run is carried by the Games page itself (every section), not by Scrape — and its code loads only when there is a run or Scrape is opened')
const batch = read('src/features/games/test-game/components/scrape/ScrapeByHand.tsx')
ok((batch.match(/\|\| queueBusy\}/g) ?? []).length === 3, 'Find, Save and Retry misses wait while Fix all has a call out')
const CARDS = ['FixAllRun', 'FixAllStart', 'FixAllPicks', 'FixAllLists', 'useFixAll'].map(f => read(`src/features/games/test-game/components/scrape/${f}.ts${f === 'useFixAll' ? '' : 'x'}`)).join('\n')
ok(!/supabase/.test(CARDS) && !/supabase|\.from\(/.test(runner), 'the queue writes nothing itself: every save goes through the function\'s apply_batch')

// ── The card's words, shared by the Fix tab's first screen and Not scraped ──
eq([Q.scopeLine(41, 'no_cover', 'Super Nintendo'), Q.scopeLine(1, 'todo', null), Q.scopeLine(1150, 'all', null)],
  ['Looks up 41 games without a cover · Super Nintendo', 'Looks up 1 game · All systems', 'Looks up all 1\u00a0150 games · All systems'], 'one line says what a tap on Fix all does: how many, which, on which system')
{
  const run = { ...Q.startQueue([uid(1), uid(2), uid(3), uid(4), uid(5), uid(6)], { runId: RUN, filter: 'todo', system: '', now: 1 }), pending: [uid(6)], savedIds: [uid(1)], picks: [{ game_id: uid(2) }], misses: [{ id: uid(3), why: 'no_match' }], failed: [{ id: uid(4), step: 'find', reason: 'x' }], skipped: 1 }
  const c = Q.queueCounters(run), parts = Q.runParts(c)
  eq([parts.map(p => p.label), parts.reduce((n, p) => n + p.n, 0)], [['Saved', 'Waiting for your pick', 'Not found', 'Failed', 'Skipped'], c.done], 'the bar\'s parts are the figures under it, and together the part that is done')
  eq(parts.filter(p => p.always).map(p => p.key), ['saved', 'waiting', 'noMatch'], 'the three figures of the picture are always there')
  eq([Q.queueBadge(run).text, Q.queueBadge(run).short, Q.queueBadge({ ...run, status: 'paused' }).short], ['5/6', '83%', '‖ 83%'], 'the Fix tab\'s badge, and its short form for a phone')
  const states = [run, { ...run, status: 'paused', step: { kind: 'find', ids: [uid(6)] } }, { ...run, status: 'paused' }, { ...run, status: 'stopped', reason: 'error' }, { ...run, status: 'stopped', reason: 'allowance' }, { ...run, status: 'done' }]
  eq(states.map(x => Object.values(Q.runState(x)).join('/')), ['Running/info', 'Pausing/neutral', 'Paused/neutral', 'Stopped/danger', 'Stopped/warn', 'Finished/success'], 'the state in one word')
  // The run marks its own games beside the ones looked up by hand: only the latter hold a pick or Resume back.
  const own = { step: { kind: 'find', ids: [uid(1), uid(2)] } }
  eq([Q.handBusy({}, null), Q.handBusy({ [uid(1)]: 'find', [uid(2)]: 'find' }, own), Q.handBusy({ [uid(1)]: 'find' }, null), Q.handBusy({ [uid(1)]: 'find', [uid(9)]: 'save' }, own)], [false, false, true, true],
    'a pick can be accepted while the run looks others up; a lookup or save by hand still holds it back')
}
ok(/EVERY_UNSCRAPED: FixAllChoice = \{ filter: 'todo', system: '' \}/.test(CARDS), 'the Fix tab\'s button runs every unscraped game on every system')
{
  const undoers = ['FixAllRun', 'TgScrapeRecent', 'ScrapeByHand'].map(f => read(`src/features/games/test-game/components/scrape/${f}.tsx`))
  ok(undoers.every(t => /useUndoScrapeRun\(\)/.test(t) && /chunk: UNDO_CHUNK/.test(t) && !/useUndoScrape\(\)/.test(t)) && /game_ids: gameIds \}\)/.test(read('src/features/games/scraper/ssApi.ts')), 'a whole run is undone in parts wherever it is undone, and no call undoes a run it does not name the games of')
}
ok(/<FixAllRun\b/.test(read('src/features/games/test-game/page/FixHome.tsx')) && /<FixAllRun\b/.test(read('src/features/games/test-game/components/scrape/TgScrapeView.tsx')), 'the run has one card, on the Fix tab\'s first screen and on Not scraped')
ok(/ready: !loading && !!known && !handBusy\(inFlight, queue\)/.test(CARDS) && /unread: noMatches\.failureCount > 0 && !known/.test(CARDS) && /could not be read, so Fix all waits\./.test(fs.readFileSync(path.join(__dirname, '../src/features/games/test-game/components/scrape/MissesUnread.tsx'), 'utf8')) && ['components/scrape/FixAllStart.tsx', 'page/FixHome.tsx'].every(f => /<MissesUnread fix=\{fix\} \/>/.test(fs.readFileSync(path.join(__dirname, '../src/features/games/test-game', f), 'utf8'))) && (CARDS.match(/disabled=\{!ready/g) ?? []).length === 2, 'Fix all waits until it has read which games it must not ask about again')

if (failures.length) {
  console.log(`\n${failures.length} FAILED:\n`)
  for (const f of failures) console.log(`  ✗ ${f}\n`)
  console.log(`${passed} passed, ${failures.length} failed`)
  process.exit(1)
}
console.log(`${passed} passed, 0 failed`)
