#!/usr/bin/env node
/*
 * Verification — Personal → Diary (src/features/diary/diaryTimeline.ts,
 * owner 29.10.2026): the day's rows from each feature's own data, in time
 * order, a meal at its usual hour, nothing from another day, reading one row
 * per book, one row per thing (a slot and its task, a session and its
 * workout), Missed read as Daily reads it. Runs the real module through
 * sucrase under Europe/Oslo.
 *
 *   Run:  node scripts/verify-diary-timeline.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const { buildDiary, diaryNight, diarySummary, diaryMark } = require('../src/features/diary/diaryTimeline')
const { computeSleepSummary } = require('../src/features/health/healthAggregate')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}

const DAY = '2026-10-28'
const base = { day: DAY, meals: [], workouts: [], watches: [], reading: [], bookTitles: new Map(), tasksDone: [], planned: [], lastPlayed: null }
const meal = (id, meal_slot, title, calories) => ({ id, source: 'log', meal_slot, title, calories, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0 })
const rows = buildDiary({
  ...base,
  meals: [meal('m1', 'breakfast', 'Oats', 380), meal('m2', 'breakfast', 'Coffee', 5), meal('m3', 'dinner', 'Pizza', 900.4)],
  workouts: [
    { id: 'w1', title: 'Lower B', start_time: '2026-10-28T16:30:00Z', minutes: 52 },
    { id: 'w0', title: 'Yesterday late', start_time: '2026-10-27T22:30:00Z', minutes: 30 },
  ],
  watches: [
    { at: '2026-10-28T20:15:00Z', day: DAY, kind: 'episode', title: 'Game of Thrones', season: 3, episode: 4, tmdbId: 1399 },
    { at: '2026-10-27T20:15:00Z', day: '2026-10-27', kind: 'movie', title: 'Other day', tmdbId: 2 },
  ],
  reading: [
    { book_id: 'b1', started_at: '2026-10-28T21:40:00Z', duration_seconds: 600 },
    { book_id: 'b1', started_at: '2026-10-28T21:05:00Z', duration_seconds: 900 },
    { book_id: 'b2', started_at: '2026-10-28T09:00:00Z', duration_seconds: 20 },
  ],
  bookTitles: new Map([['b1', 'Dune']]),
  tasksDone: [
    { id: 't1', title: 'Pay rent', completed_at: '2026-10-28T09:12:00Z', source_type: 'manual' },
    { id: 't2', title: 'Call the dentist', completed_at: '2026-10-28T14:02:00Z', source_type: 'manual' },
    { id: 't3', title: 'Lower B', completed_at: '2026-10-28T17:25:00Z', source_type: 'training_session', hevy_workout_id: 'w1' },
    { id: 't4', title: 'Game of Thrones S03E04', completed_at: '2026-10-28T21:10:00Z', source_type: 'tv_series' },
  ],
  planned: [
    { id: 'p1', title: 'Lower B', start_time: '17:30:00', task_id: 't3', task_status: 'done', task_workout_id: 'w1' },
    { id: 'p2', title: 'Anytime thing', start_time: null },
    { id: 'p3', title: 'Call the dentist', start_time: '13:00:00', task_id: 't2', task_status: 'done' },
    { id: 'p4', title: 'Stretch', start_time: '08:00:00', task_id: 't5', task_status: 'cancelled', task_closed_reason: 'missed' },
    { id: 'p5', title: 'Haircut', start_time: '11:00:00', task_id: 't6', task_status: 'cancelled' },
    { id: 'p6', title: 'Groceries', start_time: '19:00:00', task_id: 't7', task_status: 'open' },
  ],
  lastPlayed: { title: 'Hades', last_played_at: '2026-10-28T19:00:00Z' },
})
eq(rows.map(r => `${r.when}|${r.kind}|${r.title}|${r.detail ?? ''}`), [
  '|food|Breakfast · Oats, Coffee|385 kcal',
  '08:00|planned|Stretch|missed',
  '10:12|task|Pay rent|',
  '11:00|planned|Haircut|skipped',
  '13:00|task|Call the dentist|',
  '17:30|training|Lower B|52 min',
  '|food|Dinner · Pizza|900 kcal',
  '19:00|planned|Groceries|',
  '20:00|game|Hades|',
  '21:15|watched|Game of Thrones|S3E4',
  '22:05|reading|Dune|25 min',
], 'the day in time order: meals at their usual hour, Oslo clock times, nothing from another day, one row per thing')
eq(rows.filter(r => r.title === 'Lower B').length, 1, 'a planned session that synced shows once, as Trained (not also Planned and Done)')
eq(rows.filter(r => r.title === 'Call the dentist').map(r => r.when), ['13:00'], 'a done task with its slot that day shows once, at the slot')
eq(rows.some(r => r.title === 'Game of Thrones S03E04'), false, 'a done episode task already shown as Watched is not shown again as Done')
eq(rows.find(r => r.title === 'Stretch').detail, 'missed', "a repeat's day that passed unticked reads Missed, never Skipped (dayItems)")
eq(rows.some(r => r.title === 'Anytime thing'), false, 'a plan with no time is not a moment of the day')
eq(rows.some(r => r.kind === 'reading' && r.title === 'A book'), false, 'a book read under a minute is left out')
eq(new Set(rows.map(r => r.key)).size, rows.length, 'every row has its own key')
eq(rows.find(r => r.kind === 'watched').detail, 'S3E4', 'an episode reads as the owner writes it, S3E4 — the Month\'s code (owner, 11.12.2026: "S2E11 like this")')
eq([rows.find(r => r.kind === 'watched').open, rows.find(r => r.kind === 'training').open], [{ kind: 'media', tmdbId: 1399, mediaType: 'tv' }, { kind: 'workout', id: 'w1' }],
  'a watch opens its show or film by TMDB id and a workout its session — as the Month tab\'s picked day (same job, one component)')
eq(Object.fromEntries(rows.filter(r => r.open && r.kind !== 'watched' && r.kind !== 'training').map(r => [r.title, r.open.kind])),
  { 'Stretch': 'plan-block', 'Pay rent': 'task', 'Haircut': 'plan-block', 'Call the dentist': 'plan-block', 'Groceries': 'plan-block', 'Dune': 'book' },
  'a slot opens its item, a done task its task, a book its book; a meal and a game open nothing (no popup of their own)')

// Food's own meal reading (foodGlance.mealsBySlot): exact values added, rounded once; its names; every food listed.
const exact = v => ({ calories: v, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0 })
const snacks = buildDiary({ ...base, meals: [{ ...meal('s1', 'snack', 'Apple', 100), exact: exact(100.4) }, { ...meal('s2', 'snack', 'Nuts', 100), exact: exact(100.4) }, meal('s3', 'snack', 'Bar', 0), meal('s4', 'snack', 'Tea', 0), meal('s5', 'snack', 'Plum', 0)] })
eq(snacks.map(r => [r.title, r.detail]), [['Snacks · Apple, Nuts, Bar, Tea, Plum', '201 kcal']], 'meals: Food\'s names and kcal (exact values, rounded once), every food listed')
eq(buildDiary({ ...base, meals: [meal('l1', 'lunch', 'Kyllingfilet, rå · 180 g', 200), meal('l2', 'lunch', 'Rice · 1×', 100)] })[0].title, 'Lunch · Kyllingfilet, rå, Rice', 'a food is listed by its name, without the amount')
eq(buildDiary({ ...base, watches: [1, 2].map(() => ({ at: '2026-10-28T20:15:00Z', day: DAY, kind: 'movie', title: 'Dune', tmdbId: 9 })) }).reduce((s, r) => s.add(r.key), new Set()).size, 2, 'two plays at the same moment are two rows')
eq(buildDiary({ ...base, watches: [{ at: '2026-10-28T20:15:00Z', day: DAY, kind: 'movie', title: 'Dune', tmdbId: 9 }] })[0].detail, null, 'a film says nothing the icon already says')
eq(buildDiary({ ...base, lastPlayed: { title: 'Hades', last_played_at: '2026-10-27T19:00:00Z' } }).length, 0, 'a game last played on another day is not in this day')
eq(buildDiary(base), [], 'an empty day has no rows')

// Food log times (181; owner, 31.10.2026: "log times for food section so I can see on my diary"): a meal shows at
// the time it was logged — one row per time — and a log from before 181 at its meal's usual hour with no time.
{
  const at = (m, t) => ({ ...m, eaten_time: t })
  const timed = buildDiary({ ...base,
    meals: [at(meal('b1', 'breakfast', 'Oats', 300), '08:12:00'), at(meal('b2', 'breakfast', 'Coffee', 5), '08:12:00'),
      at(meal('s1', 'snack', 'Apple', 80), '10:30:00'), at(meal('s2', 'snack', 'Bar', 200), '16:05:00'), meal('d1', 'dinner', 'Pizza', 900)],
    workouts: [{ id: 'w', title: 'Upper A', start_time: '2026-10-28T09:00:00Z', minutes: 50 }] })
  eq(timed.map(r => `${r.when}|${r.kind}|${r.title}|${r.detail}`), [
    '08:12|food|Breakfast · Oats, Coffee|305 kcal',
    '10:00|training|Upper A|50 min',
    '10:30|food|Snacks · Apple|80 kcal',
    '16:05|food|Snacks · Bar|200 kcal',
    '|food|Dinner · Pizza|900 kcal',
  ], 'a meal at the time it was logged (logged together: one row), two snacks at two times two rows in time order, an older log at its meal\'s usual hour')
  eq(new Set(timed.map(r => r.key)).size, timed.length, 'every timed meal has its own key')
  const sitting = buildDiary({ ...base, meals: [at(meal('o', 'breakfast', 'Oats', 300), '08:12:00'), at(meal('c', 'breakfast', 'Coffee', 5), '08:13:00'),
    at(meal('j', 'breakfast', 'Juice', 60), '08:40:00'), meal('t', 'breakfast', 'Toast', 100)] })
  eq(sitting.map(r => `${r.when}|${r.title}|${r.detail}`), ['|Breakfast · Toast|100 kcal', '08:12|Breakfast · Oats, Coffee, Juice|365 kcal'],
    'a breakfast tapped in over a few minutes is one row at its first time; a log with no time keeps its own row at the usual hour (07:00, before it)')
}

// Night owl: 00:30 Oslo on the 28th is the 27th in UTC.
eq(buildDiary({ ...base, workouts: [{ id: 'n', title: 'Night', start_time: '2026-10-27T23:30:00Z', minutes: 20 }] }).map(r => r.when), ['00:30'],
  'a workout at 00:30 Oslo time is on its local day')

// ── Phase 2, the auto diary (owner, 11.12.2026: "Also add more auto things I have done that day on diary. Like a auto
// diary about what i did how was my day my health... when i woke up when i slept when i was at work(if)"; 12.12.2026:
// "not only things I Said about diary but more things that you can pull from the rest of the app"). ────────────────

// S1 sleep — Health's own night: filed under the day you woke up, never an older night; bed and wake from the Watch.
{
  const night = (n, wakeDay, start, end, total, source = 'Watch') => ({ id: `s${n}`, metric_name: 'sleep_analysis', date: wakeDay, source,
    value: { totalSleep: total, core: total * 0.6, rem: total * 0.2, deep: total * 0.2, awake: 0.3, sleepStart: start, sleepEnd: end } })
  const points = [
    night(1, '2026-10-27', '2026-10-26 23:10:00 +0100', '2026-10-27 06:50:00 +0100', 7.2),
    night(2, DAY, '2026-10-27 23:40:00 +0100', '2026-10-28 07:10:00 +0100', 7.2),
  ]
  const { nights } = { nights: computeSleepSummary(points) }
  const n = diaryNight(points, nights, DAY)
  eq(n, { total: 7.2, bed: '23:40', wake: '07:10', manual: false }, 'the night ending on the day: its total and its bed and wake from the Watch (nightBounds)')
  eq(diaryNight(points, nights, '2026-10-29'), null, 'a day with no night of its own has none — never the night before (nightEndingOn)')
  const r = buildDiary({ ...base, sleep: n })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['07:10|sleep|Slept 23:40 → 07:10|7h 12m'], 'the sleep row sits at the wake time: bed → wake, the hours as Health writes them')
  eq(r[0].open, { kind: 'page', to: `/health?date=${DAY}&period=day&section=sleep` }, "it opens that day's sleep on Health")
  const manualPts = [{ id: 'm', metric_name: 'sleep_analysis', date: DAY, source: 'manual', value: { totalSleep: 6, core: 3.6, rem: 1.2, deep: 1.2, awake: 0 } }, points[1]]
  const manual = diaryNight(manualPts, computeSleepSummary(manualPts), DAY)
  eq([manual.manual, manual.bed, manual.wake], [true, null, null], 'a night entered by hand replaces the Watch and has no times (the sleep contract)')
  const mr = buildDiary({ ...base, sleep: manual, workouts: [{ id: 'w', title: 'Upper A', start_time: '2026-10-28T05:00:00Z', minutes: 40 }] })
  eq(mr.map(x => `${x.when}|${x.title}`), ['|Slept (entered by hand)', '06:00|Upper A'], 'a manual night says so and comes first')
}

// S2 health · S3 weight — the Health card's numbers; today's are "so far"; a weight only on a weigh-in day.
{
  const health = { steps: 9840.4, activeKcal: 412.2, restingHr: 54.3, hrv: 48.4 }
  const past = buildDiary({ ...base, today: '2026-10-30', health })
  eq(past.map(x => `${x.kind}|${x.title}|${x.detail}`), ['health|9,840\u00a0steps · 412\u00a0active\u00a0kcal · rest\u00a0HR\u00a054 · HRV\u00a048\u00a0ms|null'], 'the health row: steps, active kcal, resting heart rate and HRV')
  eq(buildDiary({ ...base, today: DAY, health })[0].detail, 'so far', "today's running numbers say so far")
  eq(buildDiary({ ...base, health: { steps: null, activeKcal: null, restingHr: null, hrv: 51 } })[0].title, 'HRV\u00a051\u00a0ms', 'a part with no value is left out; a count keeps its word on its line (no-break spaces)')
  eq(buildDiary({ ...base, health: { steps: null, activeKcal: null, restingHr: null, hrv: null } }), [], 'no numbers: no row')
  const w = { kg: 82.44, date: DAY, sourceLabel: 'Smart scale' }
  eq(buildDiary({ ...base, weight: w }).map(x => `${x.title}|${x.detail}`), ['Weighed 82.4 kg|Smart scale'], 'a weigh-in day: the merged weight and where it came from')
  eq(buildDiary({ ...base, weight: { ...w, date: '2026-10-26' } }), [], 'an older weight is not this day\'s')
}

// S4 Watch workouts — a Training session's Apple row is the session's; a Watch-only workout is Health's own.
{
  const aw = (id, name, extra = {}) => ({ id, name, start_time: '2026-10-28T15:00:00Z', end_time: '2026-10-28T15:34:00Z', duration_seconds: 34 * 60, kcal: 180.4, ...extra })
  const r = buildDiary({ ...base,
    workouts: [{ id: 'h1', title: 'Lower B', start_time: '2026-10-28T16:30:00Z', minutes: 52 }],
    healthWorkouts: [
      aw('a1', 'Outdoor Walk', { hevy_workout_id: null, source_app: 'com.apple.health.watch' }),
      aw('a2', 'Traditional Strength Training', { hevy_workout_id: 'h1', source_app: 'com.hevyapp.hevy', start_time: '2026-10-28T16:30:00Z' }),
      aw('a3', 'Traditional Strength Training', { start_time: '2026-10-28T16:31:00Z' }),
      aw('a4', 'Evening Ride', { hevy_workout_id: null, source_app: 'com.apple.health.watch', start_time: '2026-10-27T15:00:00Z' }),
    ] })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['16:00|workout|Outdoor Walk|34 min · 180 kcal', '17:30|training|Lower B|52 min'],
    "a Watch-only walk shows; a Hevy session's Apple row (linked, or before 211 by its strength name) doesn't; another day's doesn't")
  eq(r[0].open, { kind: 'health-workout', id: 'a1' }, 'a Watch workout opens its Health popup')
}

// S6 supplements — the doses' states in one row; a taken dose's food line leaves the meals; an extra scoop stays.
{
  const dose = { ...meal('d1', 'supplement', 'Creatine · 5 g', 0), logEntry: { supplement_schedule_id: 'sc1' }, eaten_time: '08:05:00' }
  const scoop = { ...meal('d2', 'supplement', 'Creatine · 5 g', 0), logEntry: { supplement_schedule_id: null }, eaten_time: '15:00:00' }
  const doses = [
    { scheduleId: 'sc1', title: 'Creatine', time: '08:00', status: 'taken' },
    { scheduleId: 'sc2', title: 'Omega-3', time: '08:00', status: 'skipped' },
    { scheduleId: 'sc2', title: 'Omega-3', time: '20:00', status: 'missed' },
    { scheduleId: 'sc3', title: 'Vitamin D', time: '21:00', status: 'upcoming' },
  ]
  const r = buildDiary({ ...base, meals: [dose, scoop, meal('o', 'breakfast', 'Oats', 300)], doses })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['|food|Breakfast · Oats|300 kcal', '15:00|food|Supplements · Creatine|null', '|supplement|Creatine, Omega-3 · 1\u00a0taken · 1\u00a0skipped · 1\u00a0missed|null'],
    "the doses are one Supplements row (taken, skipped, missed — never one still to come); a taken dose's line leaves the food rows, an extra scoop stays")
  eq(buildDiary({ ...base, meals: [dose], doses: null }).map(x => x.kind), ['food'], "doses not loaded: the dose's line stays a food row (never lost)")
  eq(buildDiary({ ...base, doses: [doses[3]] }), [], 'only doses still to come: no row')
  // One word for a dose not marked (review, 14.12.2026): "missed" on a day that passed, "not taken yet" today.
  eq(buildDiary({ ...base, today: DAY, doses: [{ ...doses[0], status: 'due' }, doses[0]] }).map(x => x.title), ['Creatine · 1\u00a0taken · 1\u00a0not\u00a0taken\u00a0yet'],
    'today a dose not marked yet reads "not taken yet" (a past day\'s reads "missed")')
  // The whole-day rows (doses, health, money) sit together at the end — never between timed rows.
  const order = buildDiary({ ...base, doses: [doses[0]], meals: [{ ...meal('l', 'lunch', 'Soup', 400), eaten_time: '23:30:00' }],
    health: { steps: 9000, activeKcal: null, restingHr: null, hrv: null } }).map(x => x.kind)
  eq(order, ['food', 'supplement', 'health'], 'whole-day rows after the last timed row (a 23:30 meal comes first)')
}

// S11 Strava activities — the Month picked day's rule (shownActivities), each once beside the Watch, 🏃 for cardio.
{
  const act = (id, at, extra = {}) => ({ id, title: 'Morning Run', start_date: at, minutes: 31, ...extra })
  const r = buildDiary({ ...base, activities: [act('a1', '2026-10-28T06:10:00+01:00')] })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['06:10|workout|Morning Run|31 min'], 'a Strava activity is a row at its start, with its minutes')
  eq(diaryMark(r[0]).emoji, '🏃', '…marked 🏃 (cardio), as the Month marks it')
  eq(r[0].open, { kind: 'page', to: '/training?tab=log&view=strava' }, '…and it opens Training\'s Strava log')
  eq(buildDiary({ ...base, activities: [act('a3', '2026-10-28T17:00:00+01:00', { title: 'Evening Strength' })] }).map(x => diaryMark(x).emoji), ['🏋️'], 'a strength activity is marked 🏋️ (the same check as the Watch)')
  const watch = { id: 'w1', name: 'Outdoor Run', start_time: '2026-10-28T05:12:00Z', end_time: null, duration_seconds: 1860, kcal: 300, hevy_workout_id: null, source_app: 'com.apple.health.watch' }
  eq(buildDiary({ ...base, activities: [act('a1', '2026-10-28T06:10:00+01:00')], healthWorkouts: [watch] }).map(x => x.title), ['Outdoor Run'],
    'one the Watch recorded too (starting within 5 minutes) is the Watch\'s row — each thing once')
  eq(buildDiary({ ...base, activities: [act('a2', '2026-10-27T18:00:00+01:00')] }), [], 'another day\'s activity is not this day\'s')
  const strength = { ...watch, id: 'w2', name: 'Functional Strength Training', source_app: 'com.apple.health.watch', start_time: '2026-10-28T15:00:00Z' }
  eq(buildDiary({ ...base, healthWorkouts: [strength] }).map(x => diaryMark(x).emoji), ['🏋️'], 'a Watch strength workout is marked 🏋️ (strength)')
}

// S8 work — a Work repeat's day, its log, its task once; a missed day says so, a skipped day is none.
{
  const plan = { id: 'wk', title: 'Acme', category: 'work', is_job: true, start_time: '08:00:00', days_of_week: [3], effective_from: '2026-01-01' } // 28.10.2026 is a Wednesday
  const day = (extra) => ({ id: 'wt', title: 'Acme', completed_at: '2026-10-28T15:10:00Z', schedule_block_id: 'wk', occurrence_date: DAY, ...extra })
  const done = day({ status: 'done', details: { category: 'work', where: 'office', in: '08:12', out: '16:05' } })
  const r = buildDiary({ ...base, today: '2026-10-30', repeats: [plan], repeatDays: [done], tasksDone: [done] })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['08:12|work|Work · Office|08:12–16:05'], 'the work day at its In time: where, in and out (the log), and its task is not also a Done row')
  eq(r[0].open, { kind: 'repeat-day', id: 'wk', date: DAY }, "it opens the repeat's day (This day, with In and Out)")
  const open = buildDiary({ ...base, today: DAY, repeats: [plan], repeatDays: [day({ status: 'open', details: { category: 'work', in: '08:12' } })] })
  eq(open.map(x => `${x.when}|${x.title}|${x.detail}`), ['08:12|Work · Acme|in 08:12'], "today: what is logged so far ('in 08:12'); no place: the repeat's name")
  eq(buildDiary({ ...base, today: '2026-10-30', repeats: [plan] }).map(x => `${x.when}|${x.title}|${x.detail}`), ['08:00|Work · Acme|missed'], 'a past work day with no task: missed, at its start')
  const skipped = day({ status: 'cancelled', closed_reason: null })
  eq(buildDiary({ ...base, today: '2026-10-30', repeats: [plan], repeatDays: [skipped], tasksClosed: [skipped] }), [], 'a skipped work day is no row, and its task no Skipped row')
  eq(buildDiary({ ...base, repeats: [{ ...plan, days_of_week: [4] }] }), [], 'a day the repeat doesn\'t occur on has none (recurrence.occursOn)')
  eq(buildDiary({ ...base, repeats: [{ ...plan, category: 'daily' }] }), [], 'only a Work repeat is a work day')
  // The job's day with a slot of its own (142's split: On leave today, a This day time change) is one Work row, never
  // also a planned row (review, 14.12.2026).
  const slot = { id: 'b1', title: 'Acme', start_time: '09:00:00', task_id: 'wt', task_status: 'done', schedule_block_id: 'wk', date: DAY }
  eq(buildDiary({ ...base, today: '2026-10-30', repeats: [plan], repeatDays: [done], tasksDone: [done], planned: [slot] }).map(x => `${x.kind}|${x.title}`),
    ['work|Work · Office'], "a job day with its own slot shows once, as the Work row")
  const leaveToday = day({ status: 'cancelled', closed_reason: null, details: { where: 'leave', why: 'Sick' } })
  eq(buildDiary({ ...base, today: DAY, repeats: [{ ...plan, except_dates: [DAY] }], repeatDays: [leaveToday], tasksClosed: [leaveToday],
    planned: [{ ...slot, task_status: 'cancelled', task_closed_reason: null }] }).map(x => `${x.kind}|${x.title}|${x.detail}`),
    ['work|Work · On leave|Sick'], '…On leave today (the day split off, its slot cancelled): one row, "Work · On leave"')
  // The job only (225; owner, 12.12.2026: "So just this one spesfic task should be like this not other work tasks").
  eq(buildDiary({ ...base, today: '2026-10-30', repeats: [{ ...plan, is_job: false }] }), [], 'a Work repeat that is not the job is no work row')
  const other = day({ id: 'ot', title: 'Stand-up', schedule_block_id: 'su', status: 'done', completed_at: '2026-10-28T08:15:00Z' })
  eq(buildDiary({ ...base, today: '2026-10-30', repeats: [plan, { ...plan, id: 'su', title: 'Stand-up', is_job: false }], repeatDays: [done, other], tasksDone: [done, other] })
    .map(x => `${x.kind}|${x.title}`), ['work|Work · Office', 'task|Stand-up'], "…its day is a task like any other (Done), the job's the Work row")
}

// S10 missed, skipped and cancelled tasks.
{
  const closed = [
    { id: 'c1', title: 'Stretch', completed_at: '2026-10-28T22:59:00Z', closed_reason: 'missed', schedule_block_id: 'r1', occurrence_date: DAY },
    { id: 'c2', title: 'Fix the door', completed_at: '2026-10-28T17:00:00Z', closed_reason: null },
    { id: 'c3', title: 'Read', completed_at: '2026-10-28T09:00:00Z', closed_reason: null, schedule_block_id: 'r2', occurrence_date: DAY },
    { id: 'c4', title: 'Haircut', completed_at: '2026-10-28T10:00:00Z', closed_reason: null },
    { id: 'c5', title: 'Lower A', completed_at: '2026-10-28T10:30:00Z', closed_reason: null, source_type: 'training_session' },
  ]
  const r = buildDiary({ ...base, tasksClosed: closed, planned: [{ id: 'p', title: 'Haircut', start_time: '11:00:00', task_id: 'c4', task_status: 'cancelled' }] })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['10:00|closed|Read|skipped', '11:00|planned|Haircut|skipped', '11:30|closed|Lower A|cancelled', '18:00|closed|Fix the door|cancelled', '|closed|Stretch|missed'],
    "missed (no time: the database closed it), a repeat's day skipped, a task cancelled; a slotted one shows once, at its slot")
  eq([r[0].open, r[2].open], [{ kind: 'task', id: 'c3' }, { kind: 'training-task', taskId: 'c5' }], 'a task opens its item; a training task its session')
  eq(diaryMark(r[0]).emoji, '✖️', 'a task not done is marked ✖️, apart from Done ✅')
}

// S12 iPhone items — an unticked calendar's items are left out (as the Day plan); a span shows on each of its days.
{
  const hidden = refs => refs.taskId === 't9' || refs.blockId === 'b9'
  const r = buildDiary({ ...base, hidden,
    planned: [{ id: 'b9', title: 'Hidden meeting', start_time: '09:00:00', task_id: 't9', task_status: 'done' }, { id: 'b1', title: 'Dentist', start_time: '14:00:00' }],
    tasksDone: [{ id: 't9', title: 'Hidden meeting', completed_at: '2026-10-28T09:30:00Z' }, { id: 't8', title: 'Hidden task', completed_at: '2026-10-28T10:00:00Z' }],
    spans: [
      { id: 'sp', title: 'Trip to Bergen', start_time: null, date: '2026-10-27', end_date: '2026-10-29', duration_minutes: 0 },
      { id: 'sp2', title: 'Conference', start_time: '09:00:00', date: '2026-10-27', end_date: '2026-10-28', duration_minutes: 33 * 60 },
    ] })
  eq(r.map(x => `${x.when}|${x.kind}|${x.title}|${x.detail}`), ['|planned|Trip to Bergen|Day 2 of 3', '|planned|Conference|Day 2 of 2', '11:00|task|Hidden task|null', '14:00|planned|Dentist|null'],
    "an unticked calendar's slot and its task are left out; a span's later day is on it (Day 2 of 3), at the top with no time")
  eq(buildDiary({ ...base, planned: [{ id: 'sp', title: 'Trip', start_time: null, date: DAY, end_date: '2026-10-30', duration_minutes: 0 }, { id: 'x', title: 'No time', start_time: null }] })
    .map(x => `${x.title}|${x.detail}`), ['Trip|Day 1 of 3'], "an all-day span's first day shows too; a one-day plan with no time still doesn't")
}

// S9 money — each purchase, cost and refund the Month counts; a sale is not spending.
{
  const amt = n => ({ nok: n, missing: 0, pending: 0 })
  const money = [
    { key: 'b:1', id: 'i1', day: DAY, kind: 'bought', label: null, amount: amt(3000), title: 'Desk lamp' },
    { key: 'c:2', id: 'i1', day: DAY, kind: 'cost', label: 'Wall mount', amount: amt(390), title: 'Desk lamp' },
    { key: 'g:3', id: 'i2', day: DAY, kind: 'refund', label: null, amount: amt(100), title: 'Cable' },
    { key: 'g:4', id: 'i3', day: DAY, kind: 'sold', label: null, amount: amt(900), title: 'Old phone' },
    { key: 'b:5', id: 'i4', day: '2026-10-27', kind: 'bought', label: null, amount: amt(50), title: 'Yesterday' },
  ]
  const r = buildDiary({ ...base, money })
  eq(r.map(x => `${x.kind}|${x.title}|${x.detail}`), ['money|Desk lamp|3\u00a0000\u00a0NOK', 'money|Desk lamp · Wall mount|390\u00a0NOK', 'money|Cable · Refund|−100\u00a0NOK'],
    "money: Shop's purchases, costs and refunds of the day in the Month's words; never a sale, never another day")
  eq([r[0].open, diaryMark(r[2]).label], [{ kind: 'shop-item', id: 'i1' }, 'Refund'], 'a purchase opens its Shop thing; a refund says so')
  eq(diarySummary({ ...base, money }).join(' · '), '💸 3\u00a0290\u00a0NOK', "the subtitle's spending is Shop's day sum (moneyByDay): bought + costs − refunds")
  eq(diarySummary({ ...base, money: [money[0], money[4]] }), [], '…left out when it is the day\'s only money row (said once, by the row)')
}

// The header line: the day in its features' own numbers, each only when it exists; today's steps and kcal "so far".
{
  const input = { ...base, today: DAY,
    sleep: { total: 7.2, bed: '23:40', wake: '07:10', manual: false },
    health: { steps: 9840, activeKcal: 412, restingHr: null, hrv: null },
    repeats: [{ id: 'wk', title: 'Acme', category: 'work', start_time: '08:00:00', days_of_week: [3] }],
    repeatDays: [{ id: 'wt', title: 'Acme', completed_at: null, schedule_block_id: 'wk', occurrence_date: DAY, status: 'done', details: { category: 'work', in: '08:12', out: '16:05' } }],
    meals: [meal('o', 'breakfast', 'Oats', 1933)], kcalGoal: 2200, waterMl: 2100,
    workouts: [{ id: 'h1', title: 'Lower B', start_time: '2026-10-28T16:30:00Z', minutes: 52 }],
    healthWorkouts: [{ id: 'a1', name: 'Outdoor Walk', start_time: '2026-10-28T08:00:00Z', end_time: null, duration_seconds: 1800, kcal: null, hevy_workout_id: null, source_app: 'com.apple.health.watch' }],
  }
  eq(diarySummary(input).join(' · '), '💧 2.10 L',
    'one place per number: only what no row or header says — water (the kcal is the header\'s; sleep, steps, work and workouts are rows)')
  eq(diarySummary({ ...input, waterMl: 0 }), [], 'no water and no money: no line')
  eq(diarySummary(base), [], 'an empty day has no header')
  const rows2 = buildDiary(input)
  eq(new Set(rows2.map(r => r.key)).size, rows2.length, 'every row of a full day has its own key')
}

console.log(`\nverify-diary-timeline: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
