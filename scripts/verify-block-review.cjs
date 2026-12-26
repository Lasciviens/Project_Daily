/**
 * The training review every 8 weeks (plan/blockReview.ts, plan/reviewChange.ts; owner, 26.12.2026): when it is due, the
 * weeks it reads, one word for each exercise, the one change it suggests, and the look back four weeks later. With the
 * real progress engine and made-up workouts.
 *   Run:  node scripts/verify-block-review.cjs
 */
require('sucrase/register')
process.env.TZ = 'Europe/Oslo'
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const T = '../src/features/training/'
const B = require(`${T}plan/blockReview`), C = require(`${T}plan/reviewChange`), R = require(`${T}plan/results`), I = require(`${T}plan/improvement`), { computeProgressModel } = require(`${T}progressModel`), { restrictionsBySlug } = require(`${T}muscleMap`)

// ── Made-up lifter: Monday 28.12.2026 is the review day; Upper on Mondays, Lower on Thursdays, for 8 weeks and more. ──
const TODAY = '2026-12-28', day = (n, from = TODAY) => I.shiftDays(from, n)
const NAMES = { BENCH: ['Bench Press (Barbell)', 'chest', ['triceps']], ROW: ['Bent Over Row (Barbell)', 'upper_back', ['lats', 'biceps']], CURL: ['Bicep Curl (Dumbbell)', 'biceps', []], SQUAT: ['Squat (Barbell)', 'quadriceps', ['glutes']], RDL: ['Romanian Deadlift (Barbell)', 'hamstrings', ['glutes']], CALF: ['Calf Raise (Machine)', 'calves', []], PLANK: ['Plank', 'abdominals', [], 'duration'], PULL: ['Pull Up', 'lats', [], 'bodyweight_reps'] }
const templates = Object.entries(NAMES).map(([id, [title, g, s, type]]) => ({ id, title, type: type ?? 'weight_reps', primary_muscle_group: g, secondary_muscle_groups: s }))
const RANGE = { BENCH: [5, 8], ROW: [8, 12], CURL: [10, 12], SQUAT: [5, 8], RDL: [8, 10], CALF: [12, 20], PLANK: [null, null], PULL: [6, 12] }
const ex = (id, { rest = '180', sets = 3, superset = null } = {}) => ({ exercise_template_id: id, title: NAMES[id][0], rest_seconds: rest, supersets_id: superset, sets: Array.from({ length: sets }, (_, index) => ({ index, type: 'normal', weight_kg: null, reps: null, rep_range_start: RANGE[id][0], rep_range_end: RANGE[id][1], duration_seconds: id === 'PLANK' ? 60 : null, distance_meters: null })) })
const routine = (id, title, list) => ({ id, title, exercises: list.map((e, index) => ({ ...e, index })) })
const UPPER = (over = {}) => routine('U', 'Upper A', [ex('BENCH'), ex('ROW', over), ex('CURL')]), LOWER = routine('L', 'Lower A', [ex('SQUAT'), ex('RDL'), ex('CALF'), ex('PLANK')])
// A workout: { BENCH: [80, 6, 6, 6] } kg then reps (a plank: seconds; a pull-up: null kg).
const workout = (rid, date, done) => Object.entries(done).flatMap(([id, [kg, ...reps]]) => reps.map((r, i) => ({ workout_id: `${rid}-${date}`, date, exercise_template_id: id, set_type: 'normal', weight_kg: id === 'PLANK' ? null : kg, reps: id === 'PLANK' ? null : r, duration_seconds: id === 'PLANK' ? r : null, distance_meters: null, routine_id: rid, rpe: null, set_index: i, workout_title: rid })))
const WEEKS = 8
/** `n`: 0 = the oldest of the 8 weeks. */
const log = (upper, lower, weeks = WEEKS) => Array.from({ length: weeks }, (_, n) => [...workout('U', day(-7 * (weeks - n)), upper(n)), ...workout('L', day(-7 * (weeks - n) + 3), lower(n))]).flat()
const upper = n => ({ BENCH: [80 + (n >= 5 ? 5 : 0), 6, 6, 6], ROW: [70, 10, 9, 8], CURL: [n < 5 ? 12 : 14, 11, 10, 10] })
const lower = n => ({ SQUAT: [105 + 2.5 * Math.floor(n / 2), 6, 6, 6], RDL: [90, n < 4 ? 8 : 10, n < 4 ? 8 : 10, n < 4 ? 8 : 9], CALF: [60 + (n >= 5 ? 10 : 0), 15, 14, 13], ...(n % 3 === 0 && { PLANK: [null, 60, 50, 45] }) })
const input = (sets, { routines = [UPPER(), LOWER], today = TODAY, losing = false, limitations = [], last = null } = {}) => {
  const p = computeProgressModel({ history: { sets, templates }, currentProgram: routines.map(r => ({ routine_id: r.id })), routines, targetOverrides: [], sleepPoints: [], bodyweight: [], targetDays: null, today })
  return { today, window: B.reviewWindow(today, last), routines, progress: { ...p, workloadReview: p.program?.workload === 'review_workload' }, history: { sets, templates }, losing, restrictions: restrictionsBySlug(limitations) }
}
const review = (sets, o) => B.buildReview(input(sets, o)), row = (r, title) => r.rows.find(x => x.title === title)
const say = (r, title) => { const x = row(r, title); return x && `${x.word}: ${x.why}` }
const action = (sets, id, o) => input(sets, o).progress.decisions.find(d => d.exerciseTemplateId === id)?.currentAction

console.log('When, and which weeks')
check('the last 8 full weeks, Monday to Sunday (picture 4: 02.11.2026 – 27.12.2026)', same(B.reviewWindow(TODAY, null), { from: '2026-11-02', to: '2026-12-27', weeks: 8 }))
check('…also in the middle of a week: this week is never in it', same(B.reviewWindow('2027-01-03', null), { from: '2026-11-02', to: '2026-12-27', weeks: 8 }))
check('since the last review when that is later, and never under 4 weeks', same(B.reviewWindow('2027-02-10', '2026-12-27'), { from: '2026-12-28', to: '2027-02-07', weeks: 6 }) && B.reviewWindow('2027-01-06', '2026-12-27').weeks === 4 && B.reviewWindow('2027-06-01', '2026-12-27').weeks === 8)
check('its Mondays are the Consistency card’s own (previousMondays)', R.previousMondays(TODAY, 8)[0] === '2026-11-02' && R.previousMondays(TODAY, 8).length === 8)
const stored = o => ({ id: 'r1', day: TODAY, to_date: '2026-12-27', decision: 'declined', change: null, check_on: null, outcome: null, ...o })
const stage = (today, last, o = {}) => B.reviewStage({ today, last, weeksTrained: 8, look: null, ...o })
check('the first one waits for 6 full weeks with sessions', same(stage(TODAY, null, { weeksTrained: 5 }), { kind: 'soon', weeks: 5 }) && stage(TODAY, null, { weeksTrained: 6 }).kind === 'due')
check('then every 8 weeks from the day it was closed (22.02.2027)', same(stage('2027-02-21', stored({})), { kind: 'wait', next: '2027-02-22' }) && stage('2027-02-22', stored({})).kind === 'due')
check('nothing to change yet: the next look is on its own day, 4 weeks on', same(stage('2027-01-24', stored({ decision: 'none', check_on: '2027-01-25' })), { kind: 'wait', next: '2027-01-25' }) && stage('2027-01-25', stored({ decision: 'none', check_on: '2027-01-25' })).kind === 'due')
const REST = { kind: 'rest', exercise_template_id: 'ROW', routine_id: 'U', exercise: 'Bent Over Row', routine: 'Upper A', from: 90, to: 120 }
const tried = stored({ decision: 'accepted', change: REST, check_on: '2027-01-25' })
check('while a change is tried, that is all it says', stage('2027-01-24', tried).kind === 'trying' && stage('2027-01-24', tried).sessions === null)
check('…on its day the answer, or "too early" with the sessions since', stage('2027-01-25', tried, { look: { sessions: 4, check: { outcome: 'helped', words: null } } }).kind === 'check' && same(stage('2027-01-30', tried, { look: { sessions: 1, check: null } }).sessions, 1))
check('…and it never holds the next review back', stage('2027-02-22', tried, { look: { sessions: 1, check: null } }).kind === 'due' && stage('2027-02-22', tried, { look: { sessions: 4, check: { outcome: 'worse', words: null } } }).kind === 'check')
check('…once closed, or an exercise dropped (nothing to check), the wait goes on', stage('2027-02-01', { ...tried, outcome: 'helped' }).kind === 'wait' && stage('2027-02-01', stored({ decision: 'accepted', change: { ...REST, kind: 'drop' } })).kind === 'wait')
check('a fair test: at least 60 % of all its sessions done', B.fairTest({ done: 31, planned: 32, skipped: 0 }) && B.fairTest({ done: 6, planned: 10, skipped: 0 }) && !B.fairTest({ done: 5, planned: 10, skipped: 0 }) && !B.fairTest({ done: 0, planned: 0, skipped: 0 }))
check('…the skipped ones count there: the week’s end skips what was not done, and "done of planned" then reads 10 of 10', !B.fairTest({ done: 10, planned: 10, skipped: 22 }))
check('losing weight on purpose: a cut, and the scale really going down', B.losingOnPurpose('cut', [{ date: day(-54), kg: 90 }, { date: day(-3), kg: 86 }], TODAY, 8) && !B.losingOnPurpose('maintain', [{ date: day(-54), kg: 90 }, { date: day(-3), kg: 86 }], TODAY, 8) && !B.losingOnPurpose('cut', [{ date: day(-54), kg: 90 }, { date: day(-3), kg: 89.8 }], TODAY, 8) && !B.losingOnPurpose('cut', [], TODAY, 8))

console.log('One word for each exercise')
const base = log(upper, lower), r = review(base)
check('each routine’s first exercise comes first, then the rest in the program’s order', same(r.rows.map(x => x.title), ['Bench Press (Barbell)', 'Squat (Barbell)', 'Bent Over Row (Barbell)', 'Bicep Curl (Dumbbell)', 'Romanian Deadlift (Barbell)', 'Calf Raise (Machine)', 'Plank']), r.rows.map(x => x.title))
check('up: Keep, with where it was and where it is (picture 4: "80 → 85 kg × 6")', say(r, 'Bench Press (Barbell)') === 'keep: 80 → 85 kg × 6', say(r, 'Bench Press (Barbell)'))
check('…more reps at one weight', say(r, 'Romanian Deadlift (Barbell)') === 'keep: 90 kg × 8 → 10', say(r, 'Romanian Deadlift (Barbell)'))
check('…heavier above 10 reps, where there is no estimated 1RM', say(r, 'Calf Raise (Machine)') === 'keep: 60 → 70 kg × 15', say(r, 'Calf Raise (Machine)'))
check('the engine’s own plateau: Change, with how long', action(base, 'ROW') === 'WATCH_FOR_PLATEAU' && say(r, 'Bent Over Row (Barbell)') === 'change: 70 kg × 10, the same for 7 weeks', [action(base, 'ROW'), say(r, 'Bent Over Row (Barbell)')])
check('left out in half or more of the last 6: Drop?', say(r, 'Plank') === 'drop: Left out in 4 of the last 6 sessions', say(r, 'Plank'))
{ const losing = review(base, { losing: true }); check('holding while losing weight on purpose is Keep', say(losing, 'Bent Over Row (Barbell)') === 'keep: Holding while you lose weight' && !losing.suggestion?.title.startsWith('Bent'), say(losing, 'Bent Over Row (Barbell)')) }
{ const falling = log(n => ({ ...upper(n), ROW: [70, ...[[12, 12, 11], [12, 11, 11], [11, 11, 10], [11, 10, 10], [10, 10, 9], [10, 9, 9], [9, 9, 8], [9, 8, 8]][n]] }), lower), f = review(falling)
  check('falling reps: Change, with the reps', action(falling, 'ROW') === 'WATCH_FOR_REGRESSION' && say(f, 'Bent Over Row (Barbell)') === 'change: 70 kg × 12/12/11 → 9/8/8', [action(falling, 'ROW'), say(f, 'Bent Over Row (Barbell)')])
  check('…also while losing weight: that is not holding', row(review(falling, { losing: true }), 'Bent Over Row (Barbell)').word === 'change') }
{ const ready = log(n => ({ ...upper(n), ROW: [70, 12, 12, n < 6 ? 11 : 12] }), lower), x = review(ready)
  check('at the top of its range twice: Keep, whatever the arrow says', action(ready, 'ROW') === 'READY_TO_INCREASE' && say(x, 'Bent Over Row (Barbell)') === 'keep: 70 kg × 12, top of your range', [action(ready, 'ROW'), say(x, 'Bent Over Row (Barbell)')]) }
{ const few = review(log(upper, lower, 3), {}); check('fewer than 4 sessions, or under 3 weeks: Too early, never "flat"', few.rows.every(x => x.word === 'early') && say(few, 'Squat (Barbell)') === 'early: No clear change yet: 3 sessions' && few.carryOn && !few.suggestion, few.rows) }
{ const gone = review(log(n => { const { CURL, ...u } = upper(n); return n < 1 ? { ...u, CURL } : u }, lower)); check('left out ever since the first time', say(gone, 'Bicep Curl (Dumbbell)') === 'drop: Left out in 6 of the last 6 sessions', say(gone, 'Bicep Curl (Dumbbell)')) }
{ const added = review(log(n => { const { CURL, ...u } = upper(n); return n >= 5 ? { ...u, CURL } : u }, lower)); check('added to the routine three weeks ago is not "left out"', row(added, 'Bicep Curl (Dumbbell)').word === 'early', say(added, 'Bicep Curl (Dumbbell)')) }
{ // The plank is done every week, but the last five of that day were short versions without it.
  const late = x => x.routine_id === 'L' && x.date > '2026-11-20', shorter = log(upper, n => ({ ...lower(n), PLANK: [null, 60, 50, 45] })).filter(x => !(late(x) && (x.exercise_template_id === 'PLANK' || x.set_index > 0))).map(x => (late(x) ? { ...x, is_short: true } : x)), x = review(shorter)
  check('a short session leaves it out on purpose: not "left out", and its fewer sets are no worse session', row(x, 'Plank').word === 'early' && row(x, 'Romanian Deadlift (Barbell)').word === 'early', x.rows) }
{ const never = review(base, { routines: [routine('U', 'Upper A', [ex('BENCH'), ex('ROW'), ex('CURL'), ex('PULL')]), LOWER] }); check('in the plan and never logged: it is named, as Too early', say(never, 'Pull Up') === 'early: Not logged in these weeks', say(never, 'Pull Up')) }
{ const two = [routine('U', 'Upper A', [ex('BENCH'), ex('ROW')]), routine('L', 'Lower A', [ex('SQUAT'), { ...ex('ROW'), sets: ex('ROW', { sets: 2 }).sets.map(s => ({ ...s, rep_range_start: 15, rep_range_end: 20 })) }])]
  const twice = review(log(n => ({ BENCH: upper(n).BENCH, ROW: [70, 10, 9, 8] }), n => ({ SQUAT: lower(n).SQUAT, ROW: [40 + 2.5 * n, 18, 17] })), { routines: two })
  check('planned differently in two routines: a word for each, from its own sessions', row(twice, 'Bent Over Row (Barbell) · Upper A')?.word === 'change' && row(twice, 'Bent Over Row (Barbell) · Lower A')?.word === 'keep' && twice.rows.length === 4, twice.rows) }
{ // Never a second reading: for a weighted lift with an arrow, the review's word follows the Main lifts card's arrow.
  const i = input(base), arrows = ['BENCH', 'SQUAT', 'RDL'].map(id => R.mainLiftTrend(base, templates.find(t => t.id === id), TODAY, 9)?.arrow)
  check('up here is up on Main lifts, though the engine may say Check for its last weeks', arrows.every(a => a === 'up') && ['Bench Press (Barbell)', 'Squat (Barbell)', 'Romanian Deadlift (Barbell)'].every(t => row(B.buildReview(i), t).word === 'keep'), arrows) }
check('no line says "flat", "no progress", "failed" or "behind"', [r, review(base, { losing: true })].every(x => !/flat|no progress|fail|behind/i.test(JSON.stringify(x))))
check('the program’s order comes from the weeks as planned, not from when a routine was edited', same(B.inProgramOrder([{ id: 'L' }, { id: 'X' }, { id: 'U' }], [{ monday: '2026-12-21', sessions: [{ routineId: 'L', date: '2026-12-17' }, { routineId: 'U', date: '2026-12-21' }, { routineId: 'L', date: '2026-12-24' }] }]).map(x => x.id), ['U', 'L', 'X']))

{ // The engine's call comes first: up over the eight weeks, and stuck at the new weight for the last five.
  const stuck = log(n => ({ ...upper(n), BENCH: [n < 2 ? 75 : 85, 6, 6, 6] }), lower), x = review(stuck)
  check('up over the block and stuck by now: Change, as the page’s Check group says', action(stuck, 'BENCH') === 'WATCH_FOR_PLATEAU' && row(x, 'Bench Press (Barbell)').word === 'change' && /^85 kg × 6, the same for 5 weeks$/.test(row(x, 'Bench Press (Barbell)').why), [action(stuck, 'BENCH'), say(x, 'Bench Press (Barbell)')])
  const words = [stuck, base].flatMap(l => { const i = input(l), v = B.buildReview(i); return i.progress.decisions.filter(d => /WATCH_FOR/.test(d.currentAction)).map(d => row(v, NAMES[d.exerciseTemplateId][0]).word) })
  check('no lift the engine calls stuck is ever "Keep" here (left out often is Drop?)', words.length >= 3 && words.every(w => w === 'change' || w === 'drop'), words) }
{ // Up and down around one level: no arrow, and no plateau by the engine's rule.
  const wave = log(n => ({ ...upper(n), ROW: [n % 2 ? 70 : 72.5, n % 2 ? 11 : 9, 9, 8] }), lower), x = review(wave)
  check('no clear change is no reason to change: Keep, and it is never the one thing to change', !/WATCH_FOR/.test(action(wave, 'ROW')) && /^keep: .*no clear change yet$/.test(say(x, 'Bent Over Row (Barbell)')) && x.suggestion?.change.exercise !== 'Bent Over Row', [action(wave, 'ROW'), say(x, 'Bent Over Row (Barbell)'), x.suggestion]) }

console.log('One thing to change')
const falls = n => ({ ...upper(n), ROW: [70, 12, 10, 8] }), s = (sets, o) => review(sets, o).suggestion
{ const a = s(log(falls, lower), { routines: [UPPER({ rest: '90' }), LOWER] })
  check('1. planned rest under 2 min and the reps fall at one weight: rest 2 min', a?.title === 'Bent Over Row: rest 2 min' && /^You rest 90 s, and your last set has 4 reps fewer than the first\. Rest 2 minutes or more: you keep more reps in later sets\./.test(a.reason) && same(a.change, REST), a)
  check('…it is offered, not blamed on the rest', !/too short|because|proves/i.test(a.reason)) }
check('…never when 2 min or more is planned, or the rest is not known', [{ rest: '120' }, { rest: null }, { rest: '0' }, {}].every(o => s(log(falls, lower), { routines: [UPPER(o), LOWER] })?.change.kind !== 'rest'))
check('…or the reps hold, or the last two sessions were at two weights', s(base, { routines: [UPPER({ rest: '90' }), LOWER] })?.change.kind !== 'rest' && s(log(n => ({ ...upper(n), ROW: [n === 7 ? 72.5 : 70, 12, 10, 8] }), lower), { routines: [UPPER({ rest: '90' }), LOWER] })?.change.kind !== 'rest')
const LATE = o => routine('U', 'Upper A', [ex('BENCH'), ex('CURL'), ex('ROW', o)])
{ const b = s(base, { routines: [LATE(), LOWER] }); check('2. third or later: do it first', b?.title === 'Bent Over Row: do it first' && b.change.from === 2 && b.change.to === 0 && /^It is number 3 in Upper A\. Do it first: you gain most strength on what comes first\./.test(b.reason), b) }
{ const still = s(log(n => ({ ...upper(n), CURL: [14, 11, 10, 10], ROW: [70 + 2.5 * Math.floor(n / 2), 10, 9, 8] }), lower)); check('…only a compound lift: a curl is never put before the bench press', still?.change.kind === 'set' && still.change.exercise === 'Bicep Curl', still) }
{ const sup = s(base, { routines: [LATE({ superset: 0 }), LOWER] }); check('…not in a superset (Hevy counts them from 0)', sup?.change.kind === 'set', sup) }
{ const c = s(base); check('3. its muscle under 10 sets a week and under 11 in that session: one more set', c?.title === 'Bent Over Row: one more set' && c.change.from === 3 && c.change.to === 4 && /^Add one set: this muscle gets \d sets a week, and 10 is the target\./.test(c.reason), c) }
const NO_ROWS = [{ id: 'x', active: true, severity: 'avoid', movement_pattern: 'horizontal_pull' }]
{ const lim = review(base, { limitations: NO_ROWS }); check('…never for a muscle a limitation reaches; one stalled lift is no sign for an easy week, so the one often left out is next', lim.suggestion?.change.kind === 'drop', lim.suggestion)
  const kept = review(log(upper, n => ({ ...lower(n), PLANK: [null, 40 + 3 * n, 40 + 2 * n, 40] })), { limitations: NO_ROWS }); check('…and with nothing left out either: nothing to change yet', kept.suggestion === null && kept.carryOn, kept.suggestion) }
{ const twoStall = log(n => ({ ...upper(n), CURL: [14, 11, 10, 10] }), lower), easy = review(twoStall, { limitations: NO_ROWS })
  check('4. two lifts stalled: an easy week, about half the sets', action(twoStall, 'CURL') === 'WATCH_FOR_PLATEAU' && easy.suggestion?.title === 'One easy week' && !easy.carryOn && C.hevyChangeOf(easy.suggestion.change) === null, [action(twoStall, 'CURL'), easy.suggestion]) }
{ // The first stuck lift has no step that fits (no limit reaches the second): the next one gets its own.
  const two = review(log(n => ({ ...upper(n), CURL: [14, 11, 10, 10] }), lower), { limitations: [{ id: 'x', active: true, severity: 'avoid', movement_pattern: 'horizontal_pull' }], routines: [routine('U', 'Upper A', [ex('BENCH'), ex('ROW'), ex('CURL', { rest: '90' })]), LOWER] })
  check('the first stuck lift that a step fits is the one', two.rows.filter(x => x.word === 'change').length === 2 && (two.suggestion?.change.exercise === 'Bicep Curl' || two.suggestion?.change.kind === 'easy'), two.suggestion) }
{ const both = routine('U', 'Upper A', [ex('BENCH'), ex('ROW', { rest: '90' }), ex('CURL'), ex('ROW', { rest: '90' })]); const x = review(log(falls, lower), { routines: [both, LOWER] }); check('in its routine twice: Hevy can’t be told which one, so none of the first three', !['rest', 'move', 'set'].includes(x.suggestion?.change.kind) && x.rows.filter(y => /Row/.test(y.title)).length === 1, x.suggestion) }
{ const calm = log(n => ({ ...upper(n), ROW: [70 + 2.5 * Math.floor(n / 2), 10, 9, 8] }), lower), d = s(calm)
  check('nothing to change but one often left out: drop it?', d?.title === 'Plank: drop it?' && d.change.kind === 'drop' && d.change.routine_id === 'L' && /Left out in 4 of the last 6 sessions/.test(d.reason), d)
  const none = review(log(n => ({ ...upper(n), ROW: [70 + 2.5 * Math.floor(n / 2), 10, 9, 8] }), n => ({ ...lower(n), PLANK: [null, 40 + 3 * n, 40 + 2 * n, 40] })))
  check('nothing at all: no changes', none.suggestion === null && !none.carryOn && none.rows.every(x => x.word === 'keep'), none.rows) }
{ const more = review(log(n => ({ ...upper(n), BENCH: [80, 6, 6, 6, 6, 6] }), n => ({ ...lower(n), SQUAT: [105, 6, 6, 6, 6, 6] })))
  check('the weekly sets in one sentence, by S18’s minimum (picture 4)', more.muscles === '3 muscles get enough sets. Biceps, calves and 6 more: under the useful 4 a week.' && r.muscles === null, more.muscles) }

console.log('What is stored, and what Hevy is asked')
const tally = { done: 31, planned: 32 }, closed = (decision, change, more = {}) => B.closedReview({ today: TODAY, window: B.reviewWindow(TODAY, null), tally, decision, change, ...more })
check('Do it: checked 28 days later (picture 4’s 25.01.2027)', same(closed('accepted', REST), { from_date: '2026-11-02', to_date: '2026-12-27', sessions_done: 31, sessions_planned: 32, decision: 'accepted', change: REST, check_on: '2027-01-25' }))
check('Not now and a dropped exercise have no day to check; nothing to change yet has the next look', closed('declined', REST).check_on === null && closed('accepted', { ...REST, kind: 'drop' }).check_on === null && closed('none', null).check_on === null && closed('none', null, { lookAgain: true }).check_on === '2027-01-25')
check('the rest, only while Hevy still has the old one', same(C.hevyChangeOf(REST), { kind: 'rest', exercise_template_id: 'ROW', seconds: 120, expect: 90 }))
check('first place, and one set more', same(C.hevyChangeOf({ ...REST, kind: 'move', from: 2, to: 0 }), { kind: 'move', exercise_template_id: 'ROW', to: 0, expect: 2 }) && same(C.hevyChangeOf({ ...REST, kind: 'set', from: 3, to: 4 }), { kind: 'add_set', exercise_template_id: 'ROW', expect: 3 }))
check('Undo puts back what Hevy said it had, only over our own value', same(C.hevyUndoOf(C.hevyChangeOf(REST), { changed: true, before: 90 }), { kind: 'rest', exercise_template_id: 'ROW', seconds: 90, expect: 120 })
  && same(C.hevyUndoOf({ kind: 'move', exercise_template_id: 'ROW', to: 0 }, { changed: true, before: 2 }), { kind: 'move', exercise_template_id: 'ROW', to: 2, expect: 0 })
  && same(C.hevyUndoOf({ kind: 'add_set', exercise_template_id: 'ROW' }, { changed: true, before: 3 }), { kind: 'drop_last_set', exercise_template_id: 'ROW', expect_sets: 4 }))
check('…never a rest that can’t be written: none, under 30 s or over 10 min', [null, 15, 900].every(before => C.hevyUndoOf(C.hevyChangeOf(REST), { changed: true, before }) === null))
check('…and nothing when Hevy changed nothing', C.hevyUndoOf(C.hevyChangeOf(REST), { changed: false, before: 120, why: 'same' }) === null)
check('a stored change is checked when it is read', same(C.readReviewChange({ ...REST, extra: '<b>' }), REST) && [null, 'rest', [], {}, { ...REST, kind: 'delete' }, { ...REST, exercise: ' ' }, { ...REST, exercise: 'x'.repeat(300) }, { ...REST, routine_id: 7 }, { ...REST, to: '120' }, { ...REST, to: -1 }].every(x => C.readReviewChange(x) === null))
check('its words', same(['rest', 'move', 'set', 'easy', 'drop'].map(kind => C.changeWords({ ...REST, kind })), ['Bent Over Row, rest 2 min', 'Bent Over Row first', 'Bent Over Row, one more set', 'an easy week', 'Bent Over Row dropped']))

console.log('Four weeks later')
{ const since = after => [...base, ...Array.from({ length: 4 }, (_, n) => workout('U', day(7 * n + 7), { ROW: after(n) })).flat()], at = '2027-01-26'
  const look = (sets, today = at) => B.lookBack(tried, input(sets, { today }).progress.sessionsByTemplateId.get('ROW') ?? [], { sets, templates }, today)
  check('more weight than the noise: It helped', same(look(since(n => [n < 2 ? 72.5 : 75, 10, 10, 9])), { sessions: 4, check: { outcome: 'helped', words: '70 → 75 kg × 10' } }), look(since(n => [n < 2 ? 72.5 : 75, 10, 10, 9])))
  check('about the same: No clear difference', look(since(() => [70, 10, 9, 9])).check?.outcome === 'no_difference' && B.OUTCOME_WORDS.no_difference === 'No clear difference', look(since(() => [70, 10, 9, 9])))
  check('clearly less: It got worse', look(since(() => [62.5, 10, 9, 8])).check?.outcome === 'worse', look(since(() => [62.5, 10, 9, 8])))
  const easy = { ...tried, change: { ...tried.change, kind: 'easy', from: null, to: null } }, week = sets => B.lookBack(easy, input(sets, { today: at }).progress.sessionsByTemplateId.get('ROW') ?? [], { sets, templates }, at, 18)
  const full = n => ({ BENCH: [85, 6, 6, 6], ROW: [70, 10, 9, 9], CURL: [14, 11, 10, 10] }), weeks = (up, low = () => lower(1)) => [...base, ...Array.from({ length: 4 }, (_, n) => [...workout('U', day(7 * n), up(n)), ...workout('L', day(7 * n + 3), low(n))]).flat()]
  check('an easy week that never came is "Not done", never "It helped"', same(week(weeks(full)).check, { outcome: 'not_done', words: null }) && B.OUTCOME_WORDS.not_done === 'Not done', week(weeks(full)))
  const halved = weeks(n => (n === 1 ? { BENCH: [85, 6], ROW: [70, 10], CURL: [14, 11] } : full(n)), n => (n === 1 ? { SQUAT: [110, 6], RDL: [90, 10], CALF: [70, 15] } : lower(1)))
  check('…one with half its sets is, and then the lift is looked at', week(halved).check?.outcome === 'no_difference', week(halved))
  check('fewer than 3 sessions since: too early, it waits', same(look(since(() => [80, 10, 10, 10]), '2027-01-12'), { sessions: 2, check: null }), look(since(() => [80, 10, 10, 10]), '2027-01-12'))
  check('the workout on the day it was decided is before it', look([...base, ...workout('U', TODAY, { ROW: [70, 10, 9, 8] })]).sessions === 0)
  check('only the routine it was changed in', look([...since(() => [75, 10, 10, 9]).filter(x => x.date <= TODAY), ...[7, 14, 21].flatMap(n => workout('L', day(n), { ROW: [90, 10, 10, 10] }))]).sessions === 0) }
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
