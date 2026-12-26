/**
 * The next weights into the routine in Hevy (owner, 25.12.2026: "Go for 1 and 3"). Hevy's PUT replaces the whole routine,
 * so the server's part (hevy-api, between its markers) runs here as it stands: only working sets' weights change.
 *   Run:  node scripts/verify-hevy-targets.cjs
 */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const throws = f => { try { f(); return false } catch { return true } }

const api = code('supabase/functions/hevy-api/index.ts')
const from = api.indexOf('// --- targets into a routine: start'), to = api.indexOf('// --- targets into a routine: end ---')
const { readTargets, routineWithTargets } = new Function(require('sucrase').transform(`const HEVY_TEMPLATE_ID = ${/const HEVY_TEMPLATE_ID = (\/.*\/)/.exec(api)[1]}\n${api.slice(from, to)}\nreturn { readTargets, routineWithTargets }`, { transforms: ['typescript'] }).code)()

const { hevyTargets, sentWords, undoOf, weightsFor } = require('../src/features/training/plan/hevyTargets')
const set = (index, type, weight_kg, over = {}) => ({ index, type, weight_kg, reps: null, rep_range: { start: 8, end: 12 }, distance_meters: null, duration_seconds: null, custom_metric: null, ...over })
const routine = () => ({
  id: 'r1', title: 'Lower B', folder_id: 7, updated_at: 'x', created_at: 'y',
  exercises: [
    { index: 1, title: 'Hip Thrust', exercise_template_id: 'HIP', superset_id: 2, rest_seconds: 90, notes: 'Pause at the top', pinned_notes: [], sets: [set(0, 'normal', 100, { reps: 10, rep_range: null }), set(1, 'normal', 100, { reps: 8, rep_range: null })] },
    { index: 0, title: 'Leg Press', exercise_template_id: 'LEG', superset_id: null, rest_seconds: 180, notes: 'Seat 4 Slow', pinned_notes: [{ id: 'a', content: 'Seat 4', created_at: 'z' }, { id: 'b', content: 'Slow', created_at: 'z' }],
      sets: [set(0, 'warmup', 60), set(1, 'normal', 180), set(2, 'normal', 180), set(3, 'failure', 170), set(4, 'dropset', 120)] },
    { index: 2, title: 'Plank', exercise_template_id: 'PLANK', superset_id: null, rest_seconds: 60, sets: [set(0, 'normal', null, { rep_range: null, duration_seconds: 60 })], notes: 'Old note' },
  ],
})
const leg = [{ exercise_template_id: 'LEG', weights: [187.5, 187.5, 177.5] }]

console.log('The server: only the weights change')
{
  const { body, changed, skipped, same: untouched } = routineWithTargets(routine(), leg), [press, hip, plank] = body.exercises
  check('the working sets get their weights', same(press.sets.map(s => s.weight_kg), [60, 187.5, 187.5, 177.5, 120]), press.sets)
  check('the warm-up and the drop set stay', press.sets[0].type === 'warmup' && press.sets[0].weight_kg === 60 && press.sets[4].weight_kg === 120)
  check('the rep range stays, sent as Hevy takes it (reps null beside it)', press.sets.every(s => same(s.rep_range, { start: 8, end: 12 }) && s.reps === null))
  check('fixed reps stay, and no rep_range key is sent for them (Hevy refuses null)', same(hip.sets.map(s => s.reps), [10, 8]) && hip.sets.every(s => !('rep_range' in s)))
  check('the order, the rest, the superset', same(body.exercises.map(e => e.exercise_template_id), ['LEG', 'HIP', 'PLANK']) && press.rest_seconds === 180 && hip.superset_id === 2)
  check('two notes stay two notes, never the joined text', same(press.pinned_notes, [{ content: 'Seat 4' }, { content: 'Slow' }]) && !('notes' in press))
  check('no notes: an empty list; an answer without the list: its old text', same(hip.pinned_notes, []) && plank.notes === 'Old note' && !('pinned_notes' in plank))
  check('a timed exercise goes back as it was', plank.sets[0].duration_seconds === 60 && plank.sets[0].weight_kg === null)
  check('nothing else is sent: Hevy refuses what it does not know', same(Object.keys(body).sort(), ['exercises', 'title']) && press.sets.every(s => Object.keys(s).every(k => ['type', 'weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'custom_metric', 'rep_range'].includes(k))) && body.exercises.every(e => !('index' in e) && !('title' in e)))
  check('the routine’s own note is not in Hevy’s answer: it is never sent as "none"', !('notes' in body) && routineWithTargets({ ...routine(), notes: 'Mine' }, leg).body.notes === 'Mine')
  check('it says what changed, with the weights before (Undo)', same(changed, [{ exercise_template_id: 'LEG', before: [180, 180, 170], after: [187.5, 187.5, 177.5] }]) && skipped.length === 0 && untouched === 0)
  const now = () => ({ ...routine(), exercises: structuredClone(body.exercises).map((e, index) => ({ ...e, index })) }), undo = undoOf({ changed })
  check('Undo puts every weight back', same(routineWithTargets(now(), readTargets(undo)).body.exercises[0].sets.map(s => s.weight_kg), [60, 180, 180, 170, 120]))
  const later = now(); later.exercises[0].sets[1].weight_kg = 190
  { const u = routineWithTargets(later, readTargets(undo)); check('Undo after it was changed in Hevy again: left alone, and named', u.changed.length === 0 && same(u.skipped, [{ exercise_template_id: 'LEG', why: 'changed' }]) && u.body.exercises[0].sets[1].weight_kg === 190) }
  const bare = { ...routine(), exercises: [{ index: 0, exercise_template_id: 'LEG', sets: [set(0, 'normal', null), set(1, 'normal', 100)] }] }, first = routineWithTargets(bare, [{ exercise_template_id: 'LEG', weights: [110, 110] }])
  check('Undo of a set that had no weight: no weight again', same(routineWithTargets({ ...bare, exercises: [{ ...first.body.exercises[0], index: 0 }] }, readTargets(undoOf(first))).body.exercises[0].sets.map(s => s.weight_kg), [null, 100]))
}
{
  const r = routineWithTargets(routine(), [{ exercise_template_id: 'LEG', weights: [180, 180, 170] }, { exercise_template_id: 'HIP', weights: [102.5] }, { exercise_template_id: 'GONE', weights: [20] }, { exercise_template_id: 'PLANK', weights: [null] }])
  check('the same weights already: nothing changed', r.changed.length === 0 && r.same === 2)
  check('another number of sets by now, or gone: left as it is, and named', same(r.skipped, [{ exercise_template_id: 'GONE', why: 'gone' }, { exercise_template_id: 'HIP', why: 'sets' }]) && r.body.exercises[1].sets[0].weight_kg === 100)
  const twice = { ...routine(), exercises: [0, 1].map(index => ({ index, exercise_template_id: 'LEG', sets: [set(0, 'normal', 100)] })) }
  { const x = routineWithTargets(twice, [{ exercise_template_id: 'LEG', weights: [110] }]); check('an exercise twice in the routine (heavy, then a back-off): neither is touched, and it is named', x.changed.length === 0 && same(x.skipped, [{ exercise_template_id: 'LEG', why: 'twice' }]) && same(x.body.exercises.map(e => e.sets[0].weight_kg), [100, 100])) }
  const mixed = { ...routine(), exercises: [{ index: 0, exercise_template_id: 'LEG', sets: [set(1, 'normal', 80), set(0, 'normal', 100)] }] }
  check('sets that come out of order go to their own place', same(routineWithTargets(mixed, [{ exercise_template_id: 'LEG', weights: [110, 90] }]).body.exercises[0].sets.map(s => s.weight_kg), [110, 90]))
}
console.log('The server: what it is sent is checked')
for (const [what, bad] of [['no list', 'x'], ['an empty list', []], ['an id that is a path', [{ exercise_template_id: '../me', weights: [1] }]], ['no weights', [{ exercise_template_id: 'LEG', weights: [] }]], ['a weight below zero', [{ exercise_template_id: 'LEG', weights: [-1] }]], ['a weight no one lifts', [{ exercise_template_id: 'LEG', weights: [1001] }]], ['text', [{ exercise_template_id: 'LEG', weights: ['100'] }]], ['not a number', [{ exercise_template_id: 'LEG', weights: [NaN] }]], ['an expectation of another length', [{ exercise_template_id: 'LEG', weights: [1, 2], expect: [1] }]]]) check(`${what}: refused`, throws(() => readTargets(bad)))
check('reps sent along are not read', same(readTargets([{ exercise_template_id: 'LEG', weights: [100, null], reps: [3] }]), [{ exercise_template_id: 'LEG', weights: [100, null] }]))
{
  const h = api.slice(api.indexOf('async function handleSendTargets('), api.indexOf('async function handleChangeRoutine('))
  const read = api.slice(api.indexOf('async function freshRoutine('), api.indexOf('async function putRoutine(')), put = api.slice(api.indexOf('async function putRoutine('), api.indexOf('async function handleSendTargets('))
  check('it reads the routine in Hevy first, and writes only when something changes', h.indexOf('await freshRoutine(hevy, routineId)') > 0 && h.indexOf('await freshRoutine(hevy, routineId)') < h.indexOf('if (changed.length === 0) await upsertRoutineToDb(supabase, userId, stored)\n  else await putRoutine(') && !/hevyRequest\(/.test(h) && (read.match(/hevyRequest\('GET'/g) || []).length === 1 && (put.match(/hevyRequest\('PUT'/g) || []).length === 1)
  check('the id is checked before it joins the address, and the answer must be that routine', /const routineId = pathId\(payload\.id, 'send_targets'\)/.test(h) && /fresh\?\.id !== routineId/.test(read) && /saved\?\.id !== routineId/.test(put))
  check('an answer that lacks a part is never written back', /fresh\.exercises\.every\(\(ex\) => typeof ex\?\.exercise_template_id === 'string' && Array\.isArray\(ex\.sets\)\)\) throw/.test(read))
  check('a lost answer says the weights may be there; a refusal does not', /err\.status >= 400 && err\.status < 500\) throw err/.test(put) && /The \$\{what\} may be in Hevy already: press Sync/.test(put) && /The \$\{what\} \$\{is\} in Hevy, but could not be stored here/.test(put) && /\['new weights', 'are'\]/.test(h))
  check('the action is dispatched', api.includes("case 'send_targets':"))
}

console.log('The app: what it sends')
{
  const target = (...kg) => ({ nextTargets: { nextSession: { setTargets: kg.map(weightKg => ({ weightKg, quantity: 9 })) } } })
  const r = { id: 'r1', exercises: routine().exercises }
  const rows = (press, hip) => [{ templateId: 'LEG', decision: press }, { templateId: 'HIP', decision: hip }, { templateId: 'PLANK', decision: target(null) }]
  const t = hevyTargets(r, rows(target(187.5, 187.5, 177.5), target(100, 100)))
  check('weights only, a set each, warm-ups and drop sets not counted', same(t.exercises, [{ exercise_template_id: 'LEG', weights: [187.5, 187.5, 177.5] }, { exercise_template_id: 'HIP', weights: [100, 100] }]), t)
  check('it knows how many are new to Hevy', t.differs === 1 && hevyTargets(r, rows(target(180, 180, 170), target(100, 100))).differs === 0)
  check('another number of sets than planned, at two weights: which is for which would be a guess, so not sent, and named', same(hevyTargets(r, rows(target(187.5, 185), null)), { exercises: [], differs: 0, notSent: [{ exercise_template_id: 'LEG', why: 'sets' }] }))
  { const more = hevyTargets(r, rows(target(187.5, 187.5), null)); check('a set more in the routine than the engine has targets for, all at one weight (the review’s “one more set”): the new one gets it too', more.notSent.length === 0 && more.exercises[0].exercise_template_id === 'LEG' && more.exercises[0].weights.length === 3 && more.exercises[0].weights.every(w => w === 187.5), more) }
  check('a set fewer in the routine than targets: still not sent', same(weightsFor([{ weightKg: 50 }, { weightKg: 50 }], 1), null) && same(weightsFor([], 2), null) && same(weightsFor([{ weightKg: null }], 2), null))
  { const two = { id: 'r', exercises: [0, 1].map(index => ({ index, exercise_template_id: 'LEG', sets: [set(0, 'normal', index ? 60 : 100)] })) }, t2 = hevyTargets(two, [0, 1].map(() => ({ templateId: 'LEG', decision: target(110) }))); check('in the routine twice: never sent, named once', same(t2, { exercises: [], differs: 0, notSent: [{ exercise_template_id: 'LEG', why: 'twice' }] })) }
  check('no weight to send (body weight, a timed hold, no target yet): nothing, so no button', hevyTargets(r, rows(null, target(null, null))).exercises.length === 0)
  const name = id => ({ LEG: 'Leg Press', HIP: 'Hip Thrust' }[id])
  const one = { exercise_template_id: 'LEG', before: [180] }
  check('the words', same([sentWords({ changed: [one], skipped: [], same: 1 }, name), sentWords({ changed: [one, one], skipped: [], same: 0 }, name).done, sentWords({ changed: [], skipped: [], same: 2 }, name).done],
    [{ done: 'Leg Press: new weight in Hevy', left: null }, '2 exercises: new weights in Hevy', 'Hevy has these weights already']))
  check('what was not touched is said, with the reason', sentWords({ changed: [one], skipped: [{ exercise_template_id: 'HIP', why: 'twice' }], same: 0 }, name).left === 'Not sent: Hip Thrust is in this routine twice.' && same(sentWords({ changed: [], skipped: [{ exercise_template_id: 'LEG', why: 'changed' }], same: 0 }, name, true), { done: 'Nothing was put back', left: 'Not put back: Leg Press was changed in Hevy since.' }))
}
{
  const used = f => /<SendToHevy /.test(code(`src/features/training/components/${f}`))
  check('every way in: Today, a planned session, the workout just done', used('next/NextTab.tsx') && used('session/PlannedSessionBody.tsx') && used('session/WorkoutSessionBody.tsx'))
  const hook = code('src/features/training/hooks/useSendTargets.ts')
  check('a tap says what it did, with Undo, and nothing sends by itself', /toast\.undo\(words\.done/.test(hook) && /exercises: undoOf\(sent\)/.test(hook) && !/useEffect/.test(hook) && !/useEffect/.test(code('src/features/training/components/session/SendToHevy.tsx')))
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
