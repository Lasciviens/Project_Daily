#!/usr/bin/env node
/* Verification — Goals' rules (src/features/goals/goalRules.ts): "on track" as plain arithmetic, how each figure is
 * written, the kinds left, copying a year, what Home shows and when. Where the figures come from is
 * scripts/verify-db-goals.mjs. Run: node scripts/verify-goals.cjs */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')
const R = require('../src/features/goals/goalRules')
const { GOAL_NOISE } = require('../src/features/health/goal/bodyGoal')
const { GOAL_LIMITS } = require('../src/features/health/goal/goalSettings')
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`) }
}
const NB = '\u00a0'
const goal = (kind, target, value, more = {}) => ({ year: 2026, kind, title: null, target, value, start_value: null, start_day: null, ...more })
const at = (g, today) => { const s = R.standing(g, today); return [s.state, s.words] }

console.log('Where an even pace stands')
eq('1 January is one day of 365', R.timeGone('2026-01-01', '2026-01-01'), 1 / 365)
eq('2 July is half the year, to the day', Math.round(R.timeGone('2026-01-01', '2026-07-02') * 1000), 501)
eq('31 December is all of it, and after it too', [R.timeGone('2026-01-01', '2026-12-31'), R.timeGone('2026-01-01', '2027-03-01')], [1, 1])
eq('before it begins nothing', R.timeGone('2027-01-01', '2026-12-26'), 0)
eq('a leap year has 366 days', R.timeGone('2028-01-01', '2028-12-30'), 365 / 366)

console.log('\nA count: ahead, behind, on track within one, done')
eq('12 books at half the year: 6 is on track', at(goal('books', 12, 6), '2026-07-02'), ['on', 'on track'])
eq('…and so are 5.1 away from 6.02: 7 is not a whole book ahead', at(goal('books', 12, 7), '2026-07-02'), ['on', 'on track'])
eq('8 is 1 ahead (1.98: a whole book is said, never rounded up)', at(goal('books', 12, 8), '2026-07-02'), ['ahead', '1 ahead'])
eq('10 is 3 ahead', at(goal('books', 12, 10), '2026-07-02'), ['ahead', '3 ahead'])
eq('4 is 2 behind', at(goal('books', 12, 4), '2026-07-02'), ['behind', '2 behind'])
eq('150 workouts: 60 at half the year are 15 behind', at(goal('workouts', 150, 60), '2026-07-02'), ['behind', '15 behind'])
eq('the target reached is done, also early and beyond it', [at(goal('books', 12, 12), '2026-03-01'), at(goal('books', 12, 14), '2026-12-31')], [['done', 'done'], ['done', 'done']])
eq('on 1 January nothing is on track, not behind', at(goal('books', 12, 0), '2026-01-01'), ['on', 'on track'])
eq('where a day holds more than one, one day\'s share is the step: 2 000 km, 5 km short of tonight is on track', at(goal('distance', 2000, 2000 * 183 / 365 - 5), '2026-07-02'), ['on', 'on track'])
eq('…and 12 km short is 12 km behind', at(goal('distance', 2000, 2000 * 183 / 365 - 12.4), '2026-07-02'), ['behind', `12${NB}km behind`])
eq('hours read in hours', at(goal('reading', 100, 45.2), '2026-07-02'), ['behind', '4h behind'])
eq('the bar and its mark', (({ share, mark }) => [share, Math.round(mark * 1000)])(R.standing(goal('books', 12, 6), '2026-07-02')), [0.5, 501])
eq('beyond the target the bar is full, never more', R.standing(goal('books', 12, 40), '2026-07-02').share, 1)

console.log('\nA year that hasn\'t begun, and one that is over')
eq('next year starts', at(goal('books', 12, 0, { year: 2027 }), '2026-12-26'), ['before', 'starts 01.01.2027'])
eq('…with no mark on the bar, whatever the kind', ['books', 'steps', 'weight'].map(k => R.standing(goal(k, 80, null, { year: 2027 }), '2026-12-26').mark), [null, null, null])
eq('last year: what was left, in whole steps', [at(goal('books', 12, 9), '2027-01-01'), at(goal('reading', 100, 99.5), '2027-01-01')], [['short', '3 short'], ['short', '1h short']])
eq('…or done', at(goal('books', 12, 12), '2027-02-01'), ['done', 'done'])
eq('…and no mark', R.standing(goal('books', 12, 9), '2027-01-01').mark, null)

console.log('\nAn average: above or below so far')
eq('steps', [at(goal('steps', 8000, 8214.3), '2026-07-02'), at(goal('steps', 8000, 7700), '2026-07-02')], [['above', '214 above'], ['below', '300 below']])
eq('sleep in minutes', [at(goal('sleep', 7.5, 7.2), '2026-07-02'), at(goal('sleep', 7.5, 8.75), '2026-07-02')], [['below', '18m below'], ['above', '1h 15m above']])
eq('to what the screen can say it is on target', [at(goal('steps', 8000, 8000.4), '2026-07-02'), at(goal('sleep', 7.5, 7.496), '2026-07-02')], [['on', 'on target'], ['on', 'on target']])
eq('an average has no pace: no mark', R.standing(goal('steps', 8000, 7700), '2026-07-02').mark, null)
eq('no steps yet is said, never a zero', [at(goal('steps', 8000, null), '2026-07-02'), at(goal('steps', 8000, null), '2027-07-02')], [['none', 'no data yet'], ['none', 'no data']])

console.log('\nA weight: the way from the year\'s first weigh-in')
const w = (value, more) => goal('weight', 78, value, { start_value: 82.4, start_day: '2026-01-05', ...more })
eq('82.4 → 78 at half the time: 80.2 is on track', at(w(80.2), '2026-07-04'), ['on', 'on track'])
eq('81.4 is behind, 79 ahead', [at(w(81.4), '2026-07-04'), at(w(79), '2026-07-04')], [['behind', `1.2${NB}kg behind`], ['ahead', `1.2${NB}kg ahead`]])
eq('reached is done, below it too', [at(w(78), '2026-07-04'), at(w(77.2), '2026-07-04')], [['done', 'done'], ['done', 'done']])
eq('heavier than at the start: the bar is empty, never less', [R.standing(w(84), '2026-07-04').share, R.standing(w(84), '2026-07-04').state], [0, 'behind'])
eq('up instead of down', at(goal('weight', 80, 77.5, { start_value: 75, start_day: '2026-01-05' }), '2026-07-04'), ['on', 'on track'])
eq('already there at the start: to hold it', [at(w(78.1, { start_value: 78 }), '2026-07-04'), at(w(79, { start_value: 78 }), '2026-07-04')], [['on', 'on target'], ['above', `1.0${NB}kg above`]])
eq('over: what was left', at(w(80.4), '2027-01-01'), ['short', `2.4${NB}kg short`])
eq('no goal weight in Health', at(goal('weight', null, 80), '2026-07-04'), ['none', 'no goal weight set'])
eq('its day-to-day swing is Health\'s own number, and so are its bounds', [R.WEIGHT_SWING_KG, R.GOAL_KINDS.weight.min, R.GOAL_KINDS.weight.max], [GOAL_NOISE.weight, GOAL_LIMITS.goalWeightKg.min, GOAL_LIMITS.goalWeightKg.max])

console.log('\nHow it is written')
const said = g => Object.values(R.goalFigure(g)).join(' ').trim()
eq('counts, hours, km, averages, a weight', [goal('books', 12, 9), goal('episodes', 1200, 1042), goal('reading', 100, 41 + 20 / 60), goal('distance', 1000, 412.31), goal('steps', 8000, 8214.3), goal('sleep', 7.5, 7.2), goal('weight', 78, 80.4)].map(said),
  ['9 of 12', `1${NB}042 of 1${NB}200`, '41h 20m of 100h', `412.3 of 1${NB}000${NB}km`, `8${NB}214 of 8${NB}000`, '7h 12m of 7h 30m', `80.4 → 78${NB}kg`])
eq('nothing yet is a dash', said(goal('steps', 8000, null)), `— of 8${NB}000`)
eq('in words for a screen reader', R.goalSentence(w(80.2), R.standing(w(80.2), '2026-07-04')), `Weight: 80.2 to 78${NB}kg, on track`)
eq('an own goal goes by its name', [R.goalName({ kind: 'own', title: 'Try 20 new recipes' }), R.goalName({ kind: 'books', title: null })], ['Try 20 new recipes', 'Books finished'])
const every = R.KIND_ORDER.flatMap(k => ['2025-06-01', '2026-01-01', '2026-07-02', '2026-12-31', '2027-01-01'].flatMap(d => [null, 0, 3, 90000].map(v => R.standing(goal(k, k === 'weight' ? 78 : 12, v, k === 'weight' ? { start_value: v, start_day: '2026-01-05' } : {}), d))))
eq('always a bar from 0 to 1, words, and never a dash, NaN or praise', every.every(s => s.share >= 0 && s.share <= 1 && (s.mark === null || (s.mark >= 0 && s.mark <= 1)) && s.words && !/NaN|Infinity|undefined|!|great|bad|fail|-/i.test(s.words)), true)

console.log('\nThe list')
eq('a kind once a year, an own goal again and again', [R.kindsLeft([{ kind: 'books' }, { kind: 'own' }]).includes('books'), R.kindsLeft([{ kind: 'books' }, { kind: 'own' }]).includes('own')], [false, true])
eq('…up to 20', R.kindsLeft(Array.from({ length: 20 }, () => ({ kind: 'own' }))).includes('own'), false)
eq('a new one goes last', [R.nextPlace([]), R.nextPlace([{ sort_order: 4 }, { sort_order: 2 }])], [1, 5])
const row = (kind, target, title = null, sort_order = 1) => ({ kind, target, title, sort_order })
eq('copying a year: the targets, counted from zero, without what is there already', R.copyGoals([row('books', 12), row('weight', 78), row('own', 20, 'Try 20 new recipes'), row('own', 5, 'Hikes')], [row('books', 24, null, 3), row('own', 9, 'hikes ')], 2027),
  [{ year: 2027, kind: 'weight', title: null, target: null, sort_order: 4 }, { year: 2027, kind: 'own', title: 'Try 20 new recipes', target: 20, sort_order: 5 }])
eq('…never more than 20 own goals', R.copyGoals(Array.from({ length: 20 }, (_, i) => row('own', 1, `A${i}`)), [row('own', 1, 'B')], 2027).length, 19)
eq('a target says what is wrong with it', [R.targetProblem('books', 12), R.targetProblem('books', null), R.targetProblem('books', 0), R.targetProblem('weight', null), R.targetProblem('steps', 50), R.targetProblem('sleep', 7.25), R.targetProblem('sleep', 17), R.targetProblem('books', 1.5)],
  [null, 'Give it a target', 'Give it a target', 'Give it a weight', `100–100${NB}000, whole numbers`, null, `1–16${NB}h`, `1–100${NB}000, whole numbers`])

console.log('\nWhen the next year shows')
eq('the page offers it from 01.12.', ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map(R.offersNextYear), [false, true, true, false])
eq('Home in the last seven days of December', ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'].map(R.inLastWeek), [false, true, true, false])
eq('Home shows the running year\'s goals, whatever the next has', R.homeGoals('2026-12-26', ['a'], ['b']), { year: 2026, goals: ['a'] })
eq('…the next year\'s only when this one has none, in that week', [R.homeGoals('2026-12-26', [], ['b']), R.homeGoals('2026-12-20', [], ['b']), R.homeGoals('2026-12-26', [], [])], [{ year: 2027, goals: ['b'] }, null, null])

console.log('\nOne read, one place')
const hooks = src('src/features/goals/hooks/useGoals.ts'), api = src('src/features/goals/api/goalsApi.ts'), sheet = src('src/features/goals/components/GoalSheet.tsx'), card = src('src/features/home/components/GoalsHomeCard.tsx')
eq('every figure comes from goals_progress: Goals reads no other feature\'s rows', [(api.match(/\.rpc\('goals_progress'/g) ?? []).length, /\.from\('(?!goals')/.test(api), /from '\.\.\/\.\.\/(books|media|games|training|health)\//.test(hooks + api)], [1, false, false])
eq('the Goals page asks again each time it opens; Home, opened many times a day, once the answer is five minutes old', [(hooks.match(/shownFresh\(/g) ?? []).length, /const running = useQuery\(goalsQuery\(year\)\)/.test(hooks), /staleTime: STALE\.default/.test(hooks)], [1, true, true])
eq('the goal weight is written through Health\'s own hook, never into a goal', [/useDayTargets\(\{ report: !!goal \}\)/.test(sheet), /target: kind === 'weight' \? null : target/.test(sheet)], [true, true])
eq('what changes a figure refreshes it: a watch, a workout, a book, a game, the goal weight', [/episodeWatched: \[[^\]]*qk\.goals\.all/.test(src('src/shared/query/invalidate.ts')), /\n {2}media: \[[^\]]*qk\.goals\.all/.test(src('src/shared/query/invalidate.ts')), /\n {2}training: \[[^\]]*qk\.goals\.all/.test(src('src/shared/query/invalidate.ts')),
  ...['books/hooks/useLibrary.ts', 'games/hooks/useGames.ts', 'daily/hooks/useDayTargets.ts'].map(f => /qk\.goals\.all/.test(src(`src/features/${f}`)))], [true, true, true, true, true, true])
eq('Home\'s card goes by the same rules, and its code is no part of Home\'s first download', [/standing\(goal, today\)/.test(card), /import .*GoalsHomeCard/.test(src('src/features/home/pages/HomePage.tsx')), /lazyPart\('home-goals'/.test(src('src/features/home/components/goalsPart.ts'))], [true, false, true])

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
