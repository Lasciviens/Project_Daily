/**
 * An exercise planned differently in two routines (heavy on Lower A, light on Lower B) has a target for each
 * (exercisePlans.ts, 26.12.2026); planned alike, or in one routine only, it keeps its one result. With the real engine.
 *   Run:  node scripts/verify-own-targets.cjs
 */
require('sucrase/register')
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const T = '../src/features/training/'
const X = require(`${T}exercisePlans`), { computeProgressModel } = require(`${T}progressModel`), N = require(`${T}plan/nextSession`), Tabs = require(`${T}progress/decisionTabs`), F = require(`${T}progress/decisionFilters`), C = require(`${T}coach/coachFacts`), { formatSetTargets } = require(`${T}progress-engine/format`)

const sets = (n, lo, hi, kg = 50) => Array.from({ length: n }, (_, index) => ({ index, type: 'normal', weight_kg: kg, reps: null, rep_range_start: lo, rep_range_end: hi, duration_seconds: null, distance_meters: null }))
const routine = (id, title, exercises) => ({ id, title, exercises: Object.entries(exercises).map(([exercise_template_id, s], index) => ({ exercise_template_id, title: exercise_template_id, index, sets: s })) })
const templates = ['SQUAT', 'CURL', 'PRESS'].map(id => ({ id, title: { SQUAT: 'Squat (Barbell)', CURL: 'Leg Curl (Machine)', PRESS: 'Leg Press (Machine)' }[id], type: 'weight_reps', primary_muscle_group: 'quadriceps', secondary_muscle_groups: [] }))
const workout = (rid, date, done) => Object.entries(done).flatMap(([id, [kg, ...reps]]) => reps.map((r, i) => ({ workout_id: `${rid}-${date}`, date, exercise_template_id: id, set_type: 'normal', weight_kg: kg, reps: r, duration_seconds: null, distance_meters: null, routine_id: rid, rpe: null, set_index: i, workout_title: rid })))
const model = (routines, history, over = {}) => computeProgressModel({ history: { sets: history, templates }, currentProgram: routines.map(r => ({ routine_id: r.id })), routines, targetOverrides: [], sleepPoints: [], bodyweight: [], targetDays: null, today: '2026-12-25', ...over })
const targetOf = d => (d?.nextTargets?.nextSession.setTargets ? formatSetTargets(d.nextTargets.nextSession.setTargets, d.metricKind) : null)

// Heavy 3 × 5–8 and light 3 × 12–15; the leg curl alike in both.
const A = routine('A', 'Lower A', { SQUAT: sets(3, 5, 8), CURL: sets(3, 10, 12) }), B = routine('B', 'Lower B', { CURL: sets(3, 10, 12), SQUAT: sets(3, 12, 15), PRESS: sets(3, 10, 12) })
const H = [
  ...workout('A', '2026-12-08', { SQUAT: [100, 8, 7, 7], CURL: [40, 12, 11, 10] }), ...workout('B', '2026-12-12', { SQUAT: [70, 15, 14, 13], CURL: [40, 12, 11, 10], PRESS: [150, 12, 11, 10] }),
  ...workout('A', '2026-12-15', { SQUAT: [100, 8, 8, 8], CURL: [40, 12, 11, 11] }), ...workout('B', '2026-12-19', { SQUAT: [70, 15, 14, 14], CURL: [40, 12, 11, 11], PRESS: [150, 12, 12, 11] }),
  ...workout('A', '2026-12-21', { SQUAT: [100, 8, 8, 8], CURL: [40, 12, 12, 11] }), ...workout('B', '2026-12-23', { SQUAT: [70, 15, 15, 14], CURL: [40, 12, 12, 11], PRESS: [150, 12, 12, 11] }),
]
const m = model([A, B], H), heavy = X.resultInRoutine(m, 'SQUAT', 'A'), light = X.resultInRoutine(m, 'SQUAT', 'B')

console.log('A target for each day')
check('two results for the squat, one for each other exercise', m.decisions.filter(d => d.exerciseTemplateId === 'SQUAT').length === 2 && m.decisions.length === 4)
check('the heavy day goes up from its own two sessions at the top, though the light day came last', heavy.currentAction === 'READY_TO_INCREASE' && /^10[2-9](\.\d+)? kg × 5\/5\/5$|^110 kg × 5\/5\/5$/.test(targetOf(heavy)), [heavy.currentAction, targetOf(heavy)])
check('the light day keeps its own weight and reps', targetOf(light) === '70 kg × 15/15/14', targetOf(light))
check('each reads its own rep range', same([heavy.expectation.repMin, heavy.expectation.repMax, light.expectation.repMin, light.expectation.repMax], [5, 8, 12, 15]))
check('neither calls the other day a drop or a jump', ![heavy, light].some(d => ['REVIEW_LOAD_REDUCTION', 'NEW_WEIGHT', 'WATCH_FOR_REGRESSION'].includes(d.currentAction)))
{ const all = m.sessionsByTemplateId.get('SQUAT'); check('"Last time" on a day is that day’s own', same(X.sessionsInRoutine(m, 'SQUAT', 'A', all).map(s => s.date), ['2026-12-08', '2026-12-15', '2026-12-21']) && X.sessionsInRoutine(m, 'SQUAT', 'B', all).every(s => s.routineId === 'B') && all.length === 6) }

console.log('Everything else as before')
check('planned alike in both routines: one result, from all its sessions', X.resultInRoutine(m, 'CURL', 'A') === X.resultInRoutine(m, 'CURL', 'B') && !X.resultInRoutine(m, 'CURL', 'A').plan && X.resultInRoutine(m, 'CURL', 'A').comparableSessions === 6)
check('in one routine: one result', !X.resultInRoutine(m, 'PRESS', 'B').plan)
check('only the squat is listed as planned differently', same([...m.plansByTemplateId.keys()], ['SQUAT']) && same(m.plansByTemplateId.get('SQUAT').map(p => p.label), ['Lower A', 'Lower B']))
{ const own = model([A, B], H, { targetOverrides: [{ exercise_template_id: 'SQUAT', rep_range_start: 6, rep_range_end: 10 }] }); check('the owner’s own rep range for an exercise holds in every routine: one plan again', own.decisions.filter(d => d.exerciseTemplateId === 'SQUAT').length === 1 && own.plansByTemplateId.size === 0) }
{ const B4 = routine('B', 'Lower B', { SQUAT: sets(4, 5, 8) }); check('another number of sets is another plan', model([A, B4], H).plansByTemplateId.has('SQUAT')) }
{ const C3 = routine('C', 'Lower C', { SQUAT: sets(3, 5, 8) }), g = X.planGroups([A, B, C3], 'SQUAT', null); check('routines that share a plan share the result', same(g.map(x => x.label), ['Lower A / Lower C', 'Lower B'])) }
{ const bare = routine('D', 'Test', { SQUAT: sets(3, null, null) }); check('a routine that names it without reps goes with the first plan; alone it makes no second one', same(X.planGroups([A, B, bare], 'SQUAT', null).map(x => x.routineIds), [['A', 'D'], ['B']]) && X.planGroups([A, bare], 'SQUAT', null).length === 0) }
{ const early = model([A, B], H.filter(s => s.routine_id === 'A')); check('a plan never done yet: no invented target, and not the other day’s', X.resultInRoutine(early, 'SQUAT', 'B') === undefined && X.sessionsInRoutine(early, 'SQUAT', 'B', early.sessionsByTemplateId.get('SQUAT')).length === 0 && !!X.resultInRoutine(early, 'SQUAT', 'A')) }
check('a routine outside the program gets neither day’s target', X.resultInRoutine(m, 'SQUAT', 'Z') === undefined && !!X.resultInRoutine(m, 'CURL', 'Z'))

console.log('The screens and the coach')
const title = id => m.titleById.get(id)
check('named with its routine, and only then', same(m.decisions.map(d => X.resultTitle(d, title(d.exerciseTemplateId))).sort(), ['Leg Curl (Machine)', 'Leg Press (Machine)', 'Squat (Barbell) · Lower A', 'Squat (Barbell) · Lower B']))
check('no two rows share a key', new Set(m.decisions.map(X.resultKey)).size === m.decisions.length)
check('exercises are counted, not results', m.summary.dataConfidence.total === 3 && m.summary.exerciseProgress.analyzable === 3 && m.program.analyzableCount === 3)
check('two days of one lift down are one lift down (the easy-week and workload rules need two)', same(C.stalledAndDown([{ exerciseTemplateId: 'S', currentAction: 'WATCH_FOR_REGRESSION' }, { exerciseTemplateId: 'S', currentAction: 'WATCH_FOR_REGRESSION' }]), { stalled: C.stalledAndDown([{ exerciseTemplateId: 'S', currentAction: 'WATCH_FOR_REGRESSION' }]).stalled, regression: 1 }))
{ const flat = { ...light, currentAction: 'WATCH_FOR_PLATEAU' }, alerts = N.buildTrainingAlerts([flat, X.resultInRoutine(m, 'CURL', 'A')], title)
  const onB = N.splitTodayAlerts(alerts, ['SQUAT'], 'B'), onA = N.splitTodayAlerts(alerts, ['SQUAT'], 'A')
  check('the light day’s alert is on the light day’s row, never on the heavy day’s', onB.byExercise.has('SQUAT') && !onA.byExercise.has('SQUAT') && /^Squat \(Barbell\) · Lower B flat for/.test(onA.program[0].text), onA.program) }
{ const order = Tabs.sortByNextSession(m.decisions, ['B', 'A'], [A, B], title).map(X.resultKey); check('Results: each stands where its own routine comes', same(order, ['CURL', 'SQUAT@B', 'PRESS', 'SQUAT@A']), order) }
{ const data = { titleById: m.titleById, musclesByTemplateId: m.musclesByTemplateId, routineIdsByTemplateId: m.routineIdsByTemplateId, today: '2026-12-25' }; check('Results: the routine filter shows that routine’s own', same(F.applyDecisionFilters(m.decisions, { ...F.NO_FILTERS, window: 'all', routineId: 'A' }, data).map(X.resultKey).sort(), ['CURL', 'SQUAT@A'])) }
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
