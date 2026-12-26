/**
 * A short version of a session (owner, 26.12.2026: "Do rest as well", after "Go for 1 and 3"), and one change to a routine
 * in Hevy. The app's rules with the real progress engine; the server's part as it stands: its pure rules between their
 * markers, and the real hevy-api against a made-up Hevy (edge-function-harness.cjs). The database's part (which
 * routine such a workout is) runs in verify-db-short-sessions.mjs.
 *   Run:  node scripts/verify-short-session.cjs
 */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const { loadFunction, NEVER, DOWN } = require('./edge-function-harness.cjs')
const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0, finished = false
process.on('exit', () => { if (!finished) { console.log('  ✗ the script ended before every check ran'); process.exitCode = 1 } })
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)?.slice(0, 900)}`}`) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const throws = f => { try { f(); return false } catch { return true } }
const T = '../src/features/training/'
const S = require(`${T}plan/shortSession`), R = require(`${T}plan/sessionRows`), A = require(`${T}plan/afterWorkout`), P = require(`${T}progressAggregate`), { computeProgressModel } = require(`${T}progressModel`), { buildSessionPlan } = require(`${T}plan/sessionPlan`), { buildCanonicalSessions } = require(`${T}progress-engine`), { computeLiftChanges } = require(`${T}plan/improvement`), { weeklyMuscleSets } = require(`${T}plan/results`), { workoutVsUsual } = require('../src/features/diary/dayCompare')

// ── The app ─────────────────────────────────────────────────────────────────
// The routine of the plan's picture: Leg Press, Romanian Deadlift, Hip Thrust, Calf Raise, 3 sets each.
const TPL = {
  PRESS: ['Leg Press (Machine)', 'quadriceps', ['glutes']], RDL: ['Romanian Deadlift (Barbell)', 'hamstrings', ['glutes', 'lower_back']],
  THRUST: ['Hip Thrust (Barbell)', 'glutes', ['hamstrings']], CALF: ['Standing Calf Raise (Machine)', 'calves', []],
  BENCH: ['Bench Press (Barbell)', 'chest', ['triceps', 'shoulders']], ROW: ['Bent Over Row (Barbell)', 'upper_back', ['lats', 'biceps']], OHP: ['Overhead Press (Barbell)', 'shoulders', ['triceps']], PULL: ['Lat Pulldown (Cable)', 'lats', ['biceps']],
  CURL: ['Bicep Curl (Dumbbell)', 'biceps', ['forearms']], PUSH: ['Triceps Pushdown (Cable)', 'triceps', []], FLY: ['Chest Fly (Machine)', 'chest', ['shoulders']], PLANK: ['Plank', 'abdominals', ['shoulders', 'glutes']],
}
const templates = Object.entries(TPL).map(([id, [title, primary_muscle_group, secondary_muscle_groups]]) => ({ id, title, type: id === 'PLANK' ? 'duration' : 'weight_reps', primary_muscle_group, secondary_muscle_groups }))
const sets = (n, kg = 50, lo = 8, hi = 10) => Array.from({ length: n }, (_, index) => ({ index, type: 'normal', weight_kg: kg, reps: null, rep_range_start: lo, rep_range_end: hi, duration_seconds: null, distance_meters: null }))
const routine = (id, title, list) => ({ id, title, exercises: list.map(([exercise_template_id, s], index) => ({ exercise_template_id, title: TPL[exercise_template_id][0], index, rest_seconds: '90', sets: s })) })
const workout = (rid, date, done, over = {}) => Object.entries(done).flatMap(([id, [kg, ...reps]]) => reps.map((r, i) => ({ workout_id: `w-${date}${over.is_short ? '-s' : ''}`, date, exercise_template_id: id, set_type: 'normal', weight_kg: kg, reps: r, duration_seconds: null, distance_meters: null, routine_id: rid, rpe: null, set_index: i, workout_title: rid, ...over })))
const model = (routines, history, today) => computeProgressModel({ history: { sets: history, templates }, currentProgram: routines.map(r => ({ routine_id: r.id })), routines, targetOverrides: [], sleepPoints: [], bodyweight: [], targetDays: null, today })
const rowsOf = (r, history, m) => buildSessionPlan(r.exercises, { decisionById: new Map(m.decisions.map(d => [d.exerciseTemplateId, d])), sessionsById: new Map(r.exercises.map(e => [e.exercise_template_id, buildCanonicalSessions(history, e.exercise_template_id)])), metricKindById: new Map() })
const shorten = (r, history, { today = '2026-12-26', usual = 62, setsOfMuscle } = {}) => S.shortSession({ exercises: r.exercises, rows: rowsOf(r, history, model([r], history, today)), templates, setsOfMuscle: setsOfMuscle ?? S.hardSets(history, templates, today), usual })

const LB = routine('LB', 'Lower B', [['PRESS', sets(3, 178.75, 10, 12)], ['RDL', sets(3, 92.5, 8, 10)], ['THRUST', sets(3, 98.75, 8, 10)], ['CALF', sets(3, 60, 12, 15)]])
const day = (date, over = {}) => workout('LB', date, { PRESS: [178.75, 12, 12, 12], RDL: [92.5, 10, 9, 8], THRUST: [98.75, 10, 9, 9], CALF: [60, 15, 14, 13] }, over)
const H = [...workout('LB', '2026-12-05', { PRESS: [178.75, 12, 11, 10], RDL: [92.5, 10, 9, 8], THRUST: [98.75, 10, 9, 9], CALF: [60, 15, 14, 13] }), ...day('2026-12-12'), ...day('2026-12-19')]

console.log('What the short version keeps')
{
  const s = shorten(LB, H), at = id => s.rows.find(r => r.templateId === id), full = rowsOf(LB, H, model([LB], H, '2026-12-26'))
  check('the first exercise and the compound ones keep two sets, the single-joint ones one', same(s.rows.map(r => `${r.title.split(' (')[0]} ${r.keep} of ${r.planned}`), ['Leg Press 2 of 3', 'Romanian Deadlift 2 of 3', 'Hip Thrust 1 of 3', 'Standing Calf Raise 1 of 3']), s.rows)
  check('the weights are the engine’s own, the new one too, and the first sets stay', at('PRESS').line === full[0].target.replace(/^(.* kg × 10\/10)\/10$/, '$1') && Number(at('PRESS').line.split(' ')[0]) > 178.75 && at('RDL').line === '92.5 kg × 10/9' && at('THRUST').line === '98.75 kg × 10', s.rows.map(r => r.line))
  check('what is sent: how many sets, and a weight for each', same(s.exercises.map(e => [e.exercise_template_id, e.sets, e.weights.length]), [['PRESS', 2, 2], ['RDL', 2, 2], ['THRUST', 1, 1], ['CALF', 1, 1]]) && s.exercises.every(e => e.weights.every((kg, i) => kg === full.find(r => r.templateId === e.exercise_template_id).decision.nextTargets.nextSession.setTargets[i].weightKg)))
  check('6 of 12 sets: 8 minutes to get going, half of the rest', s.minutes === 35 && S.shortWords(s) === 'About 35m instead of 1h 2m')
  check('how long the routine takes is not known: no minutes are made up', shorten(LB, H, { usual: null }).minutes === null && S.shortWords(shorten(LB, H, { usual: null })) === '6 of 12 sets')
  const enough = shorten(LB, H, { setsOfMuscle: new Map([['calves', 10], ['gluteal', 9.5]]) })
  check('a single-joint exercise whose muscle has its 10 sets this week is left out; at 9.5 it stays', same(enough.rows.map(r => r.keep), [2, 2, 1, 0]) && enough.rows[3].line === null && !enough.exercises.some(e => e.exercise_template_id === 'CALF'), enough.rows)
  check('the first exercise stays whatever its muscle got', shorten(LB, H, { setsOfMuscle: new Map([['quadriceps', 30], ['calves', 30], ['gluteal', 30], ['hamstring', 30]]) }).rows[0].keep === 2)
}
{
  const UA = routine('UA', 'Upper A', [['CURL', sets(3, 14, 10, 12)], ['FLY', sets(3)], ['BENCH', sets(4)], ['ROW', sets(3)], ['OHP', sets(3)], ['PUSH', sets(3)]])
  const h = workout('UA', '2026-12-19', { CURL: [14, 12, 11, 10], FLY: [50, 10, 9, 8], BENCH: [80, 8, 8, 8, 8], ROW: [70, 10, 9, 8], OHP: [45, 8, 8, 8], PUSH: [30, 10, 9, 8] })
  const s = shorten(UA, h)
  check('compound exercises go first: with four exercises kept, no single-joint one comes along', same(s.rows.map(r => r.keep), [2, 0, 2, 2, 1, 0]), s.rows.map(r => [r.templateId, r.keep]))
  const two = routine('X', 'Mix', [['BENCH', sets(3)], ['ROW', sets(1)], ['CURL', sets(2, 14)]]), hx = workout('X', '2026-12-19', { BENCH: [80, 8, 8, 8], ROW: [70, 10], CURL: [14, 9, 8] })
  check('never more sets than planned', same(shorten(two, hx).rows.map(r => `${r.keep}/${r.planned}`), ['2/3', '1/1', '1/2']))
  const small = routine('Y', 'Small', [['BENCH', sets(2)], ['CURL', sets(1, 14)]])
  check('nothing to make shorter: no button', shorten(small, workout('Y', '2026-12-19', { BENCH: [80, 8, 8], CURL: [14, 9] })) === null)
  check('no target yet (never done, or outside the program): no button', shorten(LB, []) === null)
  const twice = routine('Z', 'Top and back-off', [['BENCH', sets(1, 100)], ['BENCH', sets(3, 80)], ['ROW', sets(3)], ['CURL', sets(3, 14)]]), z = shorten(twice, workout('Z', '2026-12-19', { BENCH: [100, 8], ROW: [70, 10, 9, 8], CURL: [14, 9, 8, 8] }))
  check('an exercise twice in the routine is left out and said, and the next one is the first', same(z.rows.map(r => [r.keep, r.twice]), [[0, true], [0, true], [2, false], [1, false]]) && !z.exercises.some(e => e.exercise_template_id === 'BENCH'), z.rows)
  const bare = routine('N', 'New in it', [['BENCH', sets(3)], ['ROW', sets(3, 65)], ['PULL', sets(3, null)]]), n = shorten(bare, workout('N', '2026-12-19', { BENCH: [80, 8, 8, 8] }))
  check('no target for one of them: the routine’s own weight stays, none is made up', n.rows[1].line === '65 kg × 10/10' && same(n.exercises[1].weights, [null, null]) && n.rows[2].line === 'As planned in the routine', n.rows)
}
{
  const is = id => S.isCompound(templates.find(t => t.id === id)), names = ids => ids.filter(is)
  check('compound = muscles at two joints or more', same(names(Object.keys(TPL)), ['PRESS', 'RDL', 'BENCH', 'ROW', 'OHP', 'PULL']), names(Object.keys(TPL)))
  const t = (primary_muscle_group, ...secondary_muscle_groups) => S.isCompound({ primary_muscle_group, secondary_muscle_groups })
  check('grip and calves say nothing; a full-body move is compound; no muscles known is not', !t('biceps', 'forearms') && !t('hamstrings', 'calves') && !t('calves', 'quadriceps') && t('triceps', 'chest', 'shoulders') && t('full_body') && !t(null) && !t('cardio', 'quadriceps') && !S.isCompound(undefined))
}

console.log('A short session done: it counts, and is never judged')
{
  const short = workout('LB', '2026-12-26', { PRESS: [188.75, 10, 10], RDL: [92.5, 6, 5], THRUST: [98.75, 7] }, { is_short: true, workout_title: 'Lower B · short' }), h = [...H, ...short]
  const before = model([LB], H, '2026-12-26'), after = model([LB], h, '2026-12-26')
  check('the engine says exactly what it said before it', same(after.decisions, before.decisions) && same([...after.sessionsByTemplateId], [...before.sessionsByTemplateId]) && same(after.program, before.program))
  check('without the mark the same sets would have been judged (so the check above means something)', !same(model([LB], h.map(s => ({ ...s, is_short: false })), '2026-12-26').decisions, before.decisions))
  check('it is a done session: this week’s count, the last day of the routine', after.summary.adherence.completedThisWeek === before.summary.adherence.completedThisWeek + 1 && P.sessionsFromSets(h).length === 4)
  const of = (x, slug) => weeklyMuscleSets(x, templates, '2026-12-26').find(m => m.slug === slug).lastWeek
  check('its sets are in the volume', of(h, 'quadriceps') === of(H, 'quadriceps') + 2 && S.hardSets(h, templates, '2026-12-26').get('quadriceps') === of(h, 'quadriceps'))
  check('the lifts’ trend outside the engine leaves it out too', same(computeLiftChanges(P.judgedSets(h), templates, '2026-12-26', 8), computeLiftChanges(H, templates, '2026-12-26', 8)))
  const only = model([routine('LB', 'Lower B', [['PRESS', sets(3)], ['CURL', sets(3)]])], [...H, ...workout('LB', '2026-12-26', { CURL: [14, 10] }, { is_short: true })], '2026-12-26')
  check('an exercise only ever done short: no result yet, not an empty one', !only.decisions.some(d => d.exerciseTemplateId === 'CURL'))
  const w = (n, minutes, over = {}) => ({ id: `w${n}`, title: 'Lower B', routine_id: 'LB', start_time: `2026-12-${String(n).padStart(2, '0')}T09:00:00Z`, end_time: new Date(Date.parse(`2026-12-${String(n).padStart(2, '0')}T09:00:00Z`) + minutes * 60_000).toISOString(), minutes, ...over })
  const list = [w(1, 60), w(5, 62), w(9, 64), w(12, 30, { is_short: true }), w(16, 33, { is_short: true })]
  check('how long the routine usually takes is the full one’s', R.usualMinutes(list, 'LB') === 62)
  check('the newest full workout keeps its "next time"; the short one has none', A.isNewestOf(list, { id: 'w9', routine_id: 'LB' }) && !A.isNewestOf(list, { id: 'w16', routine_id: 'LB' }))
  check('the Diary doesn’t call it shorter than usual, nor the full one longer', workoutVsUsual(list, list[4], '2026-12-17') === null && workoutVsUsual(list, w(17, 62), '2026-12-17') === null && workoutVsUsual(list.map(x => ({ ...x, is_short: false })), { ...list[4], is_short: false }, '2026-12-17') !== null)
}
{
  const c = f => code(`src/features/training/${f}`), button = c('components/session/ShortVersion.tsx'), hook = c('hooks/useShortSession.ts')
  check('every way in: Today and a planned session, beside Send to Hevy', ['components/next/NextTab.tsx', 'components/session/PlannedSessionBody.tsx'].every(f => /<SendToHevy [^\n]*\n\s*(\{!targetsLoading && )?<ShortVersion /.test(c(f))))
  check('opening it sends nothing: only the sheet’s button does', (button.match(/send\.mutate\(/g) || []).length === 1 && !/useEffect/.test(button) && !/useEffect/.test(hook))
  check('a short workout says so in its popup and speaks of no next time', /if \(workout\.is_short\) return <><p [^>]*>Short version: [^<]*<\/p>\{body\(null\)\}<\/>/.test(c('components/session/WorkoutSessionBody.tsx')) && /newest\.is_short \? 0/.test(c('components/next/useNextPlan.ts')))
  check('the short routine is in no list of routines', /return all\.filter\(r => !r\.is_short\)/.test(c('api/hevyApi.ts')) && !/from\('hevy_routines'\)/.test(['hooks/useHevyRoutines.ts', 'coach/coachData.ts'].map(c).join()))
  check('the words after sending', same(S.sentShortWords({ title: 'Lower B · short', skipped: [{ exercise_template_id: 'X', why: 'gone' }] }, () => 'Leg Press'), { done: 'In Hevy, start “Lower B · short”', left: 'Not in it: Leg Press is no longer in this routine in Hevy.' }) && S.sentShortWords({ title: 'a', skipped: [] }, String).left === null)
}

// ── The server's rules ──────────────────────────────────────────────────────
const api = code('supabase/functions/hevy-api/index.ts')
const block = (a, b) => { const i = api.indexOf(`// --- ${a}: start`), j = api.indexOf(`// --- ${b}: end ---`); if (i < 0 || j < i) throw new Error(`no block ${a}`); return api.slice(i, j) }
const { readKept, shortVersion, readChange, routineWithChange } = new Function(require('sucrase').transform(`const HEVY_TEMPLATE_ID = ${/const HEVY_TEMPLATE_ID = (\/.*\/)/.exec(api)[1]}\nconst isRecord = v => !!v && typeof v === 'object'\n${block('targets into a routine', 'targets into a routine')}\n${block('a short version, and one change to a routine', 'a short version, and one change to a routine')}\nreturn { readKept, shortVersion, readChange, routineWithChange }`, { transforms: ['typescript'] }).code)()
const set = (index, type, weight_kg, over = {}) => ({ index, type, weight_kg, reps: null, rep_range: { start: 8, end: 12 }, distance_meters: null, duration_seconds: null, custom_metric: null, ...over })
const ex = (index, id, s, over = {}) => ({ index, title: id, exercise_template_id: id, superset_id: null, rest_seconds: 90, notes: 'Seat 4', pinned_notes: [{ id: 'n', content: 'Seat 4' }], sets: s, ...over })
const inHevy = () => ({ id: 'r1', title: 'Lower B', folder_id: 7, updated_at: '2026-12-20T10:00:00Z', created_at: '2026-01-01T10:00:00Z', exercises: [
  ex(1, 'RDL', [set(0, 'normal', 90, { reps: 10, rep_range: null }), set(1, 'normal', 90, { reps: 8, rep_range: null }), set(2, 'normal', 90, { reps: 8, rep_range: null })], { superset_id: 3 }),
  ex(0, 'PRESS', [set(0, 'warmup', 60), set(1, 'normal', 180), set(2, 'normal', 180), set(3, 'warmup', 100), set(4, 'failure', 170), set(5, 'dropset', 120)], { rest_seconds: 180 }),
  ex(2, 'CALF', [set(0, 'normal', 60), set(1, 'dropset', 40), set(2, 'normal', 60)], { superset_id: 3 }),
  ex(3, 'PLANK', [set(0, 'normal', null, { rep_range: null, duration_seconds: 60 })], { rest_seconds: null, pinned_notes: undefined }),
] })
const types = e => e.sets.map(s => `${s.type} ${s.weight_kg}`)

console.log('The server: the short version of a routine')
{
  const { body, skipped } = shortVersion(inHevy(), [{ exercise_template_id: 'RDL', sets: 2, weights: [92.5, null] }, { exercise_template_id: 'PRESS', sets: 2, weights: [187.5, 187.5] }, { exercise_template_id: 'GONE', sets: 1, weights: [20] }])
  check('the kept exercises, in the routine’s own order, under its own name', body.title === 'Lower B · short' && same(body.exercises.map(e => e.exercise_template_id), ['PRESS', 'RDL']) && same(Object.keys(body), ['title', 'exercises']))
  check('the first working sets with their weights, and the warm-up before them; a null weight leaves the routine’s own', same(types(body.exercises[0]), ['warmup 60', 'normal 187.5', 'normal 187.5']) && same(types(body.exercises[1]), ['normal 92.5', 'normal 90']), body.exercises.map(types))
  check('rest, reps, ranges and notes are the routine’s', body.exercises[0].rest_seconds === 180 && same(body.exercises[0].pinned_notes, [{ content: 'Seat 4' }]) && same(body.exercises[0].sets[1].rep_range, { start: 8, end: 12 }) && same(body.exercises[1].sets.map(s => s.reps), [10, 8]) && body.exercises[1].sets.every(s => !('rep_range' in s)))
  check('a superset partner left alone is no superset; two of them stay one', body.exercises[1].superset_id === null && same(shortVersion(inHevy(), ['RDL', 'CALF'].map(id => ({ exercise_template_id: id, sets: 1, weights: [null] }))).body.exercises.map(e => e.superset_id), [3, 3]))
  check('a rep range with an open end: no null in it (Hevy’s POST refuses it)', same(shortVersion({ title: 'x', exercises: [ex(0, 'A', [set(0, 'normal', 50, { rep_range: { start: 8, end: null } })])] }, [{ exercise_template_id: 'A', sets: 1, weights: [50] }]).body.exercises[0].sets[0].rep_range, { start: 8 }))
  check('one that is gone is named', same(skipped, [{ exercise_template_id: 'GONE', why: 'gone' }]))
  const keep = (id, sets) => types(shortVersion(inHevy(), [{ exercise_template_id: id, sets, weights: Array(sets).fill(null) }]).body.exercises[0])
  check('a drop set stays or goes with the working set it follows', same(keep('CALF', 1), ['normal 60', 'dropset 40']) && same(keep('PRESS', 2), ['warmup 60', 'normal 180', 'normal 180']) && same(keep('PRESS', 3).slice(-2), ['failure 170', 'dropset 120']))
  check('fewer sets in Hevy by now than asked for: the ones that are there', keep('CALF', 5).length === 3)
  const twice = { ...inHevy(), exercises: [ex(0, 'PRESS', [set(0, 'normal', 100)]), ex(1, 'PRESS', [set(0, 'normal', 80)]), ex(2, 'RDL', [set(0, 'normal', 90)])] }
  check('an exercise twice in it is left out, and named', (r => same(r.body.exercises.map(e => e.exercise_template_id), ['RDL']) && same(r.skipped, [{ exercise_template_id: 'PRESS', why: 'twice' }]))(shortVersion(twice, ['PRESS', 'RDL'].map(id => ({ exercise_template_id: id, sets: 1, weights: [null] })))))
  for (const [what, bad] of [['no list', 'x'], ['an empty list', []], ['an id that is a path', [{ exercise_template_id: '../me', sets: 1, weights: [1] }]], ['another number of weights than sets', [{ exercise_template_id: 'A', sets: 2, weights: [1] }]], ['no number of sets', [{ exercise_template_id: 'A', weights: [1] }]], ['a weight no one lifts', [{ exercise_template_id: 'A', sets: 1, weights: [1001] }]], ['an exercise twice', [1, 2].map(() => ({ exercise_template_id: 'A', sets: 1, weights: [1] }))], ['a null in the list', [null]]]) check(`${what}: refused`, throws(() => readKept(bad)))
}

console.log('The server: one change to a routine')
{
  const go = (change, r = inHevy()) => routineWithChange(r, readChange(change)), at = (out, id) => out.body.exercises.find(e => e.exercise_template_id === id), order = out => out.body.exercises.map(e => e.exercise_template_id).join()
  const answer = ({ body: _b, ...a }) => a
  const untouched = (out, id) => { const before = routineWithChange(inHevy(), readChange({ kind: 'rest', exercise_template_id: 'PLANK', seconds: 45 })).body.exercises, e = l => l.filter(x => x.exercise_template_id !== id && x.exercise_template_id !== 'PLANK'); return same(e(out.body.exercises), e(before)) }
  let r = go({ kind: 'rest', exercise_template_id: 'PRESS', seconds: 120 })
  check('rest: changed, with the old one', same(answer(r), { changed: true, before: 180 }) && at(r, 'PRESS').rest_seconds === 120 && untouched(r, 'PRESS') && r.body.title === 'Lower B' && !('folder_id' in r.body), answer(r))
  check('rest: Undo only while it has the new one', same(answer(go({ kind: 'rest', exercise_template_id: 'PRESS', seconds: 90, expect: 120 })), { changed: false, before: 180, why: 'changed' }) && go({ kind: 'rest', exercise_template_id: 'PRESS', seconds: 90, expect: 180 }).changed)
  check('rest: none before is a "before" too, and can be expected', same(answer(go({ kind: 'rest', exercise_template_id: 'PLANK', seconds: 60, expect: null })), { changed: true, before: null }) && go({ kind: 'rest', exercise_template_id: 'PRESS', seconds: 60, expect: null }).why === 'changed')
  check('rest: already so', same(answer(go({ kind: 'rest', exercise_template_id: 'PRESS', seconds: 180 })), { changed: false, before: 180, why: 'same' }))
  r = go({ kind: 'move', exercise_template_id: 'PLANK', to: 0 })
  check('move: to the front, the others keep their order', same(answer(r), { changed: true, before: 3 }) && order(r) === 'PLANK,PRESS,RDL,CALF')
  check('move: later in the list', order(go({ kind: 'move', exercise_template_id: 'PRESS', to: 3 })) === 'RDL,CALF,PLANK,PRESS')
  check('move: an exercise in a superset stays, and nothing goes between two partners', go({ kind: 'move', exercise_template_id: 'RDL', to: 0 }).why === 'superset' && go({ kind: 'move', exercise_template_id: 'PLANK', to: 2 }).why === 'superset' && go({ kind: 'move', exercise_template_id: 'PLANK', to: 1 }).changed)
  check('move: already there, no longer where it was, a place that is no longer there', go({ kind: 'move', exercise_template_id: 'PRESS', to: 0 }).why === 'same' && same(answer(go({ kind: 'move', exercise_template_id: 'PRESS', to: 3, expect: 1 })), { changed: false, before: 0, why: 'changed' }) && go({ kind: 'move', exercise_template_id: 'PRESS', to: 4 }).why === 'changed')
  r = go({ kind: 'add_set', exercise_template_id: 'PRESS' })
  check('one set more: a copy of the last working set, before its drop set', same(answer(r), { changed: true, before: 3 }) && same(types(at(r, 'PRESS')).slice(-3), ['failure 170', 'failure 170', 'dropset 120']) && untouched(r, 'PRESS'))
  check('one set more only while it has the number the caller saw: a second tap after a lost answer adds none', go({ kind: 'add_set', exercise_template_id: 'PRESS', expect: 3 }).changed && same(answer(go({ kind: 'add_set', exercise_template_id: 'PRESS', expect: 2 })), { changed: false, before: 3, why: 'changed' }))
  const more = { ...inHevy(), exercises: r.body.exercises.map((e, index) => ({ ...e, index, sets: e.sets.map((s, i) => ({ ...s, index: i })) })) }
  check('…and its Undo takes that set away again', same(types(at(go({ kind: 'drop_last_set', exercise_template_id: 'PRESS', expect_sets: 4 }, more), 'PRESS')), types(ex(0, 'x', inHevy().exercises[1].sets))))
  check('…only while the number is the one it left', same(answer(go({ kind: 'drop_last_set', exercise_template_id: 'PRESS', expect_sets: 4 })), { changed: false, before: 3, why: 'changed' }))
  check('gone, or in the routine twice: not touched', same(answer(go({ kind: 'add_set', exercise_template_id: 'X' })), { changed: false, before: null, why: 'gone' }) && go({ kind: 'add_set', exercise_template_id: 'A' }, { title: 'x', exercises: [ex(0, 'A', []), ex(1, 'A', [])] }).why === 'twice')
  for (const [what, bad] of [['nothing', null], ['an unknown kind', { kind: 'delete', exercise_template_id: 'A' }], ['an id that is a path', { kind: 'add_set', exercise_template_id: 'a/b' }], ['a rest under 30 s', { kind: 'rest', exercise_template_id: 'A', seconds: 29 }], ['a rest over 10 min', { kind: 'rest', exercise_template_id: 'A', seconds: 601 }], ['half a second', { kind: 'rest', exercise_template_id: 'A', seconds: 60.5 }], ['text', { kind: 'rest', exercise_template_id: 'A', seconds: '60' }], ['a place below zero', { kind: 'move', exercise_template_id: 'A', to: -1 }], ['no place', { kind: 'move', exercise_template_id: 'A' }], ['an Undo that would leave no set', { kind: 'drop_last_set', exercise_template_id: 'A', expect_sets: 1 }]]) check(`${what}: refused`, throws(() => readChange(bad)))
}

// ── The real function against a made-up Hevy ────────────────────────────────
;(async () => {
  console.log('hevy-api: the whole way')
  /** A small Hevy: routines by id. `over` answers first when it wants to. */
  const hevy = (tables = {}, over = () => null, fail) => {
    const routines = new Map([['r1', inHevy()]]); let made = 0
    const f = loadFunction('hevy-api', { env: { HEVY_API_KEY: 'hevy-key' }, tables: { training_short_sends: [], hevy_routines: [], hevy_routine_exercises: [], hevy_routine_sets: [], ...tables }, fail, answer: r => {
      const said = over(r, routines); if (said) return said
      const id = r.path.split('/')[3]
      if (r.method === 'GET') return routines.has(id) ? { body: { routine: routines.get(id) } } : { status: 404, body: { error: 'x' } }
      const sent = JSON.parse(r.body).routine
      if (r.method === 'PUT' && !routines.has(id)) return { status: 404, body: { error: 'Routine not found' } }
      const key = r.method === 'POST' ? `s${++made}` : id
      routines.set(key, { ...routines.get(key), ...sent, id: key, updated_at: '2026-12-26T10:00:00Z', created_at: '2026-12-26T10:00:00Z', exercises: sent.exercises.map((e, index) => ({ ...e, index, title: e.exercise_template_id, sets: e.sets.map((s, i) => ({ ...s, index: i })) })) })
      return { status: r.method === 'POST' ? 201 : 200, body: { routine: [routines.get(key)] } }
    } })
    return { ...f, routines, said: () => f.calls.map(c => `${c.method} ${c.path.replace('/v1/routines', '') || '/'}`).join(' ') }
  }
  const keep = [{ exercise_template_id: 'PRESS', sets: 2, weights: [187.5, 187.5] }, { exercise_template_id: 'RDL', sets: 1, weights: [92.5] }]
  const send = (f, id = 'r1', exercises = keep) => f.call({ action: 'send_short', payload: { id, exercises } })

  let f = hevy(), r = await send(f)
  check('the first time: the routine is read, and a new one is made; the real one is not written', r.status === 200 && f.said() === 'GET /r1 POST /' && same(f.routines.get('r1'), inHevy()) && same(r.json, { title: 'Lower B · short', skipped: [] }), [r.json, f.said()])
  check('it goes to the default folder (Hevy takes a folder only when it makes a routine)', JSON.parse(f.calls[1].body).routine.folder_id === null)
  check('what it was made from, and when, is kept for the database', (s => s.length === 1 && s[0].user_id === 'owner' && s[0].short_routine_id === 's1' && s[0].source_routine_id === 'r1' && Date.parse(s[0].sent_at) > 0)(f.tables.training_short_sends))
  f.routines.set('r2', { ...inHevy(), id: 'r2', title: 'Upper A' })
  f.calls.length = 0; r = await send(f, 'r2')
  check('after that the same one is written over, without a folder', f.said() === 'GET /r2 GET /s1 PUT /s1' && f.routines.get('s1').title === 'Upper A · short' && !('folder_id' in JSON.parse(f.calls[2].body).routine) && f.tables.training_short_sends.map(s => s.source_routine_id).join() === 'r1,r2', f.said())
  f.routines.delete('s1'); f.calls.length = 0; r = await send(f)
  check('deleted in Hevy: made again, and from then on the new one', r.status === 200 && f.said() === 'GET /r1 GET /s1 POST /' && f.tables.training_short_sends.at(-1).short_routine_id === 's2' && (f.calls.length = 0, await send(f), f.said() === 'GET /r1 GET /s2 PUT /s2'), f.said())
  f.calls.length = 0; r = await send(f, 's2')
  check('the short version of a short version: refused before Hevy is asked', r.status >= 400 && f.calls.length === 0 && r.json.error === 'This is the short version already', r.json)

  // An id kept from an earlier send is looked at before it is written over (guardian, 26.12.2026).
  f = hevy(); await send(f); f.routines.set('s1', { ...f.routines.get('s1'), title: 'Full Body C', exercises: inHevy().exercises }); f.calls.length = 0
  { const own = structuredClone(f.routines.get('s1')); r = await send(f)
    check('the short one renamed in Hevy is the owner’s own by now: named, and nothing is written', r.status >= 400 && /called “Full Body C” now, so nothing was written over\. Name it “Lower B · short” again/.test(r.json.error) && f.said() === 'GET /r1 GET /s1' && same(f.routines.get('s1'), own) && f.tables.training_short_sends.length === 1, [r.json, f.said()]) }
  f = hevy(); await send(f); f.calls.length = 0
  { const real = f.routines, f3 = hevy({ training_short_sends: f.tables.training_short_sends }, q => (q.method === 'GET' && q.path.endsWith('/s1') ? { body: { routine: { id: 's1' } } } : null)); f3.routines.set('s1', real.get('s1')); r = await send(f3)
    check('…and one Hevy sends only in part is not written over either', r.status >= 400 && /only in part: nothing was changed/.test(r.json.error) && f3.said() === 'GET /r1 GET /s1', [r.json, f3.said()]) }

  const nothing = async (name, f2, want, body) => { const x = body ? await f2.call(body) : await send(f2); check(name, x.status >= 400 && want(x.json.error) && f2.tables.training_short_sends.length === 0 && !/hevy-key|https?:/.test(x.json.error), [x.json, f2.said()]) }
  for (const [what, a] of [['a set list missing', { body: { routine: { ...inHevy(), exercises: [{ exercise_template_id: 'PRESS' }] } } }], ['no exercises', { body: { routine: { id: 'r1', title: 'x' } } }], ['another routine', { body: { routine: { ...inHevy(), id: 'r9' } } }]]) await nothing(`Hevy sends the routine only in part (${what}): nothing is written`, hevy({}, q => (q.method === 'GET' ? a : null)), e => /only in part: nothing was changed/.test(e))
  await nothing('none of the exercises is there any more: nothing is written', hevy({}, q => (q.method === 'GET' ? { body: { routine: { ...inHevy(), exercises: [] } } } : null)), e => /None of these exercises/.test(e))
  for (const [what, a] of [['too slow', NEVER], ['a 500', { status: 500 }]]) await nothing(`the new routine's answer is lost (${what}): it says that it may be there, once, and doesn't ask again`, hevy({}, q => (q.method === 'POST' ? a : null)), e => /“Lower B · short” may be in Hevy already: if you see it there, delete it, then send again\.$/.test(e) && !/press Sync/.test(e))
  await nothing('Hevy refuses it (400): its reason, and no "may be there"', hevy({}, q => (q.method === 'POST' ? { status: 400, body: { error: 'x is not allowed' } } : null)), e => /x is not allowed/.test(e) && !/may be/.test(e))
  await nothing('Hevy makes it and sends no id: said', hevy({}, q => (q.method === 'POST' ? { status: 201, body: {} } : null)), e => /sent no id back/.test(e))
  for (const [what, routine] of [['another routine', { id: 'r2', title: 'Upper A' }], ['the real one', { id: 'r1', title: 'Lower B · short' }]]) await nothing(`Hevy answers a new one with ${what}: that id is never kept, so it is never written over`, hevy({}, q => (q.method === 'POST' ? { status: 201, body: { routine: [routine] } } : null)), e => /sent no id back/.test(e))
  const known = { training_short_sends: [{ id: 'a', user_id: 'owner', short_routine_id: 's0', source_routine_id: 'r1', sent_at: '2026-12-01T00:00:00Z' }] }, stands = x => { x.routines.set('s0', { ...inHevy(), id: 's0', title: 'Lower B · short' }); return x }
  f = stands(hevy(structuredClone(known), q => (q.method === 'PUT' ? DOWN : null))); r = await send(f)
  check('writing over it, the answer lost: nothing is noted, and it says to send it again first', r.status === 502 && f.tables.training_short_sends.length === 1 && /send it again before you start it/.test(r.json.error), r.json)
  f = stands(hevy(structuredClone(known), q => (q.method === 'PUT' ? { status: 200, body: '' } : null))); r = await send(f)
  check('an empty answer to that write is a success (Hevy does that)', r.status === 200 && f.tables.training_short_sends.length === 2 && f.tables.training_short_sends[1].short_routine_id === 's0', r.json)
  let tries = 0; f = hevy({}, undefined, q => (q.table === 'training_short_sends' && q.op === 'insert' && ++tries < 3 ? { message: 'down' } : null)); r = await send(f)
  check('the note that must land is tried again', r.status === 200 && tries === 3 && f.tables.training_short_sends.length === 1)
  f = hevy({}, undefined, q => (q.table === 'training_short_sends' && q.op === 'insert' ? { message: 'secret detail' } : null)); r = await send(f)
  check('…and when it never lands, the owner hears it before starting', r.status === 500 && /is in Hevy, but could not be noted here: delete it there, then send again/.test(r.json.error) && !/secret/.test(r.json.error), r.json)
  for (const [what, payload] of [['no id', { exercises: keep }], ['an id that is a path', { id: '../me', exercises: keep }], ['no exercises', { id: 'r1' }]]) { f = hevy(); r = await f.call({ action: 'send_short', payload }); check(`${what}: refused before anything is asked`, r.status >= 400 && f.calls.length === 0 && f.log.length === 0) }
  f = hevy(); r = await f.call({ action: 'send_short', payload: { id: 'r1', exercises: keep } }, { headers: { authorization: 'Bearer someone-else' } })
  check('another caller: refused', r.status === 401 && f.calls.length === 0)

  const change = (g, c, id = 'r1') => g.call({ action: 'change_routine', payload: { id, change: c } })
  f = hevy(); r = await change(f, { kind: 'rest', exercise_template_id: 'PRESS', seconds: 120 })
  check('a change: read, written back whole, stored here', same(r.json, { changed: true, before: 180 }) && f.said() === 'GET /r1 PUT /r1' && f.routines.get('r1').exercises[0].rest_seconds === 120 && f.tables.hevy_routine_exercises.find(e => e.exercise_template_id === 'PRESS').rest_seconds === 120, [r.json, f.said()])
  r = await change(f, { kind: 'rest', exercise_template_id: 'PRESS', seconds: 180, expect: 120 })
  check('…and undone the same way', same(r.json, { changed: true, before: 120 }) && f.routines.get('r1').exercises[0].rest_seconds === 180)
  f = hevy(); r = await change(f, { kind: 'move', exercise_template_id: 'RDL', to: 0 })
  check('nothing to change: Hevy is not written, and what was read is stored here', same(r.json, { changed: false, before: 1, why: 'superset' }) && f.said() === 'GET /r1' && f.tables.hevy_routines.length === 1, r.json)
  f = hevy({}, q => (q.method === 'PUT' ? NEVER : null)); r = await change(f, { kind: 'add_set', exercise_template_id: 'PRESS' })
  check('its answer lost: the change may be there, press Sync', r.status === 502 && /The change may be in Hevy already: press Sync/.test(r.json.error), r.json)
  f = hevy(); r = await change(f, { kind: 'rest', exercise_template_id: 'PRESS', seconds: 5 })
  check('a change it does not take: refused before Hevy is asked', r.status >= 400 && f.calls.length === 0)

  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
