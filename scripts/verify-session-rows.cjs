/**
 * Today and the workout just done (owner, 25.12.2026: "Go for 1 and 3"): what changes in the next session and why, how
 * long it usually takes, and a finished workout against its plan — with the real progress engine on made-up workouts.
 *   Run:  node scripts/verify-session-rows.cjs
 */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const T = '../src/features/training/'
const R = require(`${T}plan/sessionRows`), A = require(`${T}plan/afterWorkout`), { computeProgressModel } = require(`${T}progressModel`), { buildSessionPlan } = require(`${T}plan/sessionPlan`), { buildCanonicalSessions } = require(`${T}progress-engine`), { sleepNote, restingHrNote } = require(`${T}plan/recovery`)

// One routine, five exercises, weekly. sessions: [date, { exercise: [kg, reps…] }]
const EX = { PRESS: 'Leg Press (Machine)', THRUST: 'Hip Thrust (Barbell)', CURL: 'Bicep Curl (Dumbbell)', PULL: 'Pull Up', PLANK: 'Plank' }
const TYPE = { PULL: 'reps_only', PLANK: 'duration' }, RANGE = { PRESS: [10, 12], THRUST: [8, 10], CURL: [10, 12], PULL: [6, 10] }
const routine = { id: 'LB', title: 'Lower B', exercises: Object.keys(EX).map((id, index) => ({ exercise_template_id: id, title: EX[id], index, rest_seconds: '90', sets: [0, 1, 2].map(i => ({ index: i, type: 'normal', weight_kg: id === 'PULL' || id === 'PLANK' ? null : 50, reps: null, rep_range_start: RANGE[id]?.[0] ?? null, rep_range_end: RANGE[id]?.[1] ?? null, duration_seconds: id === 'PLANK' ? 60 : null, distance_meters: null })) })) }
const templates = Object.keys(EX).map(id => ({ id, title: EX[id], type: TYPE[id] ?? 'weight_reps', primary_muscle_group: id === 'PRESS' || id === 'THRUST' ? 'quadriceps' : 'biceps', secondary_muscle_groups: [] }))
const history = sessions => ({ templates, sets: sessions.flatMap(([date, done, title = 'Lower B', rid = 'LB']) => Object.entries(done).flatMap(([id, [kg, ...reps]]) => reps.map((r, i) => ({ workout_id: `w-${date}`, date, exercise_template_id: id, set_type: 'normal', weight_kg: kg, reps: id === 'PLANK' ? null : r, duration_seconds: id === 'PLANK' ? r : null, distance_meters: null, routine_id: rid, rpe: 8, set_index: i, workout_title: title })))) })
const model = (h, today) => computeProgressModel({ history: h, currentProgram: [{ id: 'p', user_id: 'u', routine_id: 'LB', created_at: '' }], routines: [routine], targetOverrides: [], sleepPoints: [], bodyweight: [], targetDays: null, today })
const rowsOf = (h, m) => buildSessionPlan(routine.exercises, { decisionById: new Map(m.decisions.map(d => [d.exerciseTemplateId, d])), sessionsById: new Map(Object.keys(EX).map(id => [id, buildCanonicalSessions(h.sets, id)])), metricKindById: new Map(templates.map(t => [t.id, m.metricKindByTemplateId.get(t.id) ?? (t.type === 'duration' ? 'duration' : t.type === 'reps_only' ? 'reps' : 'est1rm')])) })

const S = [
  ['2026-12-05', { PRESS: [178.75, 12, 11, 10], THRUST: [98.75, 10, 9, 9], CURL: [14, 12, 11, 10], PULL: [null, 9, 8, 8], PLANK: [null, 60, 55, 50] }],
  ['2026-12-12', { PRESS: [178.75, 12, 12, 12], THRUST: [98.75, 10, 9, 9], CURL: [14, 12, 11, 10], PULL: [null, 9, 8, 8], PLANK: [null, 60, 55, 50] }],
  ['2026-12-19', { PRESS: [178.75, 12, 12, 12], THRUST: [98.75, 10, 10, 10], CURL: [14, 12, 11, 10], PULL: [null, 9, 8, 8], PLANK: [null, 60, 55, 50] }],
]
console.log('The next session')
const h3 = history(S), rows = rowsOf(h3, model(h3, '2026-12-25')), g = R.groupRows(rows)
check('what changes is what the engine moves: twice at the top goes up, once does not', same(g.changes.map(r => r.templateId), ['PRESS']) && g.same.some(r => r.templateId === 'THRUST'), g.changes.map(r => [r.templateId, r.decision?.currentAction]))
check('every exercise is in one group, none lost', g.changes.length + g.same.length + g.planned.length === 5)
check('the new weight, and why, from the last session’s own numbers', /^\d+(\.\d+)? kg × 10\/10\/10$/.test(R.changeTarget(g.changes[0])) && !R.changeTarget(g.changes[0]).startsWith('178.75') && R.changeReason(g.changes[0]) === 'Last time 178.75 kg × 12/12/12: the top of your range, twice in a row.', [R.changeTarget(g.changes[0]), R.changeReason(g.changes[0])])
check('the first time at the top says what is missing', R.stayNote(rows[1]) === 'Top of your range: once more, then up.', R.stayNote(rows[1]))
check('ordinary training needs no words', R.stayNote(rows[2]) === null)
check('no RPE anywhere on it (owner, 27.11.2026: "dont show RPE here")', !/RPE/.test(JSON.stringify([...g.changes.map(R.changeReason), ...rows.map(r => [r.lastSets, R.stayNote(r)])])))
{ const none = rowsOf(history([]), model(history([]), '2026-12-25')); check('no history: as the routine plans it, never "same as last time"', R.groupRows(none).planned.length === 5) }
{ const others = [{ title: 'Lower A', exercises: [{ ...routine.exercises[0], sets: routine.exercises[0].sets.map(s => ({ ...s, rep_range_start: 15, rep_range_end: 20 })) }, routine.exercises[1]] }], m = model(h3, '2026-12-25'), ctx = { decisionById: new Map(m.decisions.map(d => [d.exerciseTemplateId, d])), sessionsById: new Map(), metricKindById: new Map(), others }, p = buildSessionPlan(routine.exercises, ctx)
  check('planned with other reps in another routine: said on the row; with the same plan there: not', p[0].otherPlan === 'Lower A' && R.otherPlanNote(p[0]) === 'Planned differently in Lower A: check the target.' && p[1].otherPlan === null && rows.every(r => r.otherPlan === null)) }
check('a body-weight move at the top: a harder variation, no invented weight', R.changeTarget({ target: null }) === 'Add weight, or a harder variation' && R.changeReason({ decision: { currentAction: 'READY_TO_INCREASE' }, lastSets: null }) === 'The top of your range, twice in a row.')
check('a step back is no setback', /Not a setback\.$/.test(R.changeReason({ decision: { currentAction: 'STEP_BACK' } })))
check('"1 change", "2 changes"', R.changesLabel(1) === '1 change' && R.changesLabel(2) === '2 changes')

console.log('How long it takes')
const w = (n, minutes, routine_id = 'LB') => ({ id: `w${n}`, routine_id, start_time: `2026-11-${String(n).padStart(2, '0')}T09:00:00Z`, end_time: new Date(Date.parse(`2026-11-${String(n).padStart(2, '0')}T09:00:00Z`) + minutes * 60_000).toISOString() })
check('the middle of the last six', R.usualMinutes([w(1, 200), w(2, 60), w(3, 62), w(4, 58), w(5, 61), w(6, 63), w(7, 90)], 'LB') === 62, R.usualMinutes([w(1, 200), w(2, 60), w(3, 62), w(4, 58), w(5, 61), w(6, 63), w(7, 90)], 'LB'))
check('fewer than three: nothing is said', R.usualMinutes([w(1, 60), w(2, 60)], 'LB') === null && R.usualMinutes([], 'LB') === null)
check('one never ended, one started by mistake, another routine: not counted', R.usualMinutes([w(1, 60), w(2, 62), w(3, 64), w(4, 900), w(5, 2), w(6, 20, 'UA'), { ...w(7, 60), end_time: null }], 'LB') === 62)

console.log('The workout just done')
const last = ['2026-12-26', { PRESS: [188.75, 10, 10, 9], THRUST: [98.75, 10, 10, 10], CURL: [14, 12, 12, 11], PULL: [null, 9, 8] }]
const h4 = history([...S, last]), now = model(h4, '2026-12-26'), before = history(S)
const after = A.afterWorkout('w-2026-12-26', rowsOf(before, model(before, '2026-12-26')), rowsOf(h4, now), id => buildCanonicalSessions(h4.sets, id)), got = id => after.byExercise.get(id)
check('the plan is the engine’s on the days before: the new weight was asked for, and done', got('PRESS').pill?.text === 'New weight' && got('PRESS').did === '188.75 kg × 10/10/9' && /× 10\/10\/10$/.test(got('PRESS').planned), got('PRESS'))
check('twice at the top: it goes up next time, with the reason', same(after.changes.map(r => r.templateId), ['THRUST']) && got('THRUST').pill.text === 'Top, 2nd time' && got('THRUST').planned === null)
check('more reps than planned', same(got('CURL').pill, { text: '+2 reps', tone: 'success' }), got('CURL'))
check('a set left out is said, never as a warning', same(got('PULL').pill, { text: '2 of 3 sets', tone: 'neutral' }))
check('an exercise left out is named', same(after.leftOut, ['Plank']))
check('only what the engine has a target for "stays": the pull-up with a set missing has none', after.staying === 2 && after.done === 4 && after.changes.length === 1, [after.staying, after.done])
check('the words never claim more than that', A.stayingWords(1, 3, 4) === 'The other 3 stay.' && A.stayingWords(1, 1, 2) === 'The other one stays.' && A.stayingWords(1, 0, 1) === '' && /^Same weights next time/.test(A.stayingWords(0, 4, 4)) && A.stayingWords(0, 2, 4) === '2 exercises stay the same next time.' && A.stayingWords(0, 0, 3) === '')
{ const two = [rowsOf(before, model(before, '2026-12-26'))[0]], x = A.afterWorkout('w-2026-12-26', [two[0], two[0]], [two[0], two[0]], id => buildCanonicalSessions(h4.sets, id)); check('an exercise twice in the routine is shown as logged, against no plan', x.byExercise.size === 0 && x.leftOut.length === 0) }
{ const less = history([...S, ['2026-12-26', { PRESS: [178.75, 12, 12, 12], THRUST: [98.75, 9, 9, 9], CURL: [14, 12, 11, 10], PULL: [null, 9, 8, 8], PLANK: [null, 60, 55, 50] }]]); const x = A.afterWorkout('w-2026-12-26', rowsOf(before, model(before, '2026-12-26')), rowsOf(less, model(less, '2026-12-26')), id => buildCanonicalSessions(less.sets, id))
  check('fewer reps: said calmly (no warning tone anywhere)', same(x.byExercise.get('THRUST').pill, { text: '−3 reps', tone: 'neutral' }) && [...x.byExercise.values(), ...after.byExercise.values()].every(r => !r.pill || ['success', 'info', 'neutral'].includes(r.pill.tone)), x.byExercise.get('THRUST'))
  check('as planned: "On track", and the plan is not repeated', same(x.byExercise.get('CURL'), { did: '14 kg × 12/11/10', planned: null, pill: { text: 'On track', tone: 'neutral' } }), x.byExercise.get('CURL'))
  check('a timed hold has no reps to count', x.byExercise.get('PLANK').pill === null, x.byExercise.get('PLANK')) }
{ const again = history([...S, last, ['2026-12-28', { THRUST: [98.75, 8, 8, 8] }]]); const x = A.afterWorkout('w-2026-12-26', rowsOf(before, model(before, '2026-12-26')), rowsOf(again, model(again, '2026-12-28')), id => buildCanonicalSessions(again.sets, id))
  check('an exercise done again since: its next time is no longer this workout’s', !x.changes.some(r => r.templateId === 'THRUST')) }
check('only the newest workout of its routine speaks of a next time', A.isNewestOf([w(1, 60), w(8, 60), w(9, 60, 'UA')], { id: 'w8', routine_id: 'LB' }) && !A.isNewestOf([w(1, 60), w(8, 60)], { id: 'w1', routine_id: 'LB' }) && !A.isNewestOf([w(1, 60)], { id: 'w1', routine_id: null }))

console.log('The screens')
const next = code('src/features/training/components/next/NextTab.tsx'), popup = code('src/features/training/components/session/PlannedSessionBody.tsx'), page = code('src/features/training/pages/TrainingPage.tsx'), done = code('src/features/training/components/session/WorkoutSessionBody.tsx'), hook = code('src/features/training/hooks/useAfterWorkout.ts')
check('Today and the session popup show the same list', [next, popup].every(s => /<PlannedExerciseRows /.test(s)) && !fs.existsSync(path.join(__dirname, '../src/features/training/components/next/NextExerciseCard.tsx')))
check('the bar is one row on every tab of a phone: what only some tabs have is in their own content', /\{!phone && <SteadySlot/.test(page) && /\{!phone && <div className="ml-auto shrink-0"><HevySyncButton/.test(page) && /\{phone && viewsShown && \(/.test(page) && /<PageTabs label="Training sections" follow tight /.test(page))
check('recovery is one line while nothing needs a sentence', sleepNote({ date: '2026-12-25', hours: 7.1 }, '2026-12-25', '2026-12-24').short === 'Slept 7h 06m' && restingHrNote(54, 54).short === 'Resting heart rate 54, as usual' && sleepNote({ date: '2026-12-25', hours: 5 }, '2026-12-25', '2026-12-24').short === undefined && restingHrNote(62, 54).short === undefined && /if \(short\.length === notes\.length\)/.test(next))
{ const plan = code('src/features/training/components/next/useNextPlan.ts'); check('the line on the day itself: the newest workout of a current-program routine, and only what was done in it', /programIds\.has\(s\.routine_id\)/.test(plan) && /\.sort\(\(a, b\) => \(b\.start_time \?\? ''\)\.localeCompare\(a\.start_time \?\? ''\)\)\[0\]/.test(plan) && /changes\.filter\(r => doneIds\.has\(r\.templateId\)\)/.test(plan)) }
check('a workout made from no routine never runs the engine', /if \(!workout\.routine_id\) return body\(null\)/.test(done))
check('a history older than the workout is read again, once', /asked\.current === workout\.id\) return\n    asked\.current = workout\.id\n    void refetch\(\)/.test(hook))
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
