#!/usr/bin/env node
/*
 * Verification — Personal → Month's lines under the dates
 * (src/features/daily/monthLines.ts, owner 25.11.2026: "Text under dates about
 * the insight. I want to see overview on my month." + "some checkbox to hide or
 * show categories"): the counts per kind per day, each from its feature's own
 * rule (Training's day marks, Shop's spent, the year review's watches), the
 * kinds hidden and shown, the stored choice, and that the month reads each
 * kind once — never one read per day. Runs the real module through sucrase.
 *
 *   Run:  node scripts/verify-month-lines.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const M = require('../src/features/daily/monthLines')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const ok = (cond, name) => eq(!!cond, true, name)
const known = nok => ({ nok, missing: 0, pending: 0 })

console.log('The kinds')
eq(M.MONTH_KINDS, ['tasks', 'training', 'plans', 'media', 'money'], 'five kinds, in the order their lines stand')
eq(M.MONTH_KINDS.map(k => M.MONTH_KIND[k].label), ['Tasks', 'Training', 'Plans', 'Media', 'Money'], 'each checkbox is one word')
ok(M.MONTH_KINDS.every(k => M.MONTH_KIND[k].tip.startsWith(M.MONTH_KIND[k].label)), 'each tooltip starts with its own word (short buttons)')
eq(new Set(M.MONTH_KINDS.map(k => M.MONTH_KIND[k].tint)).size, 5, 'each kind its own tint')
ok(M.MONTH_KIND.plans.tint === 6 && M.MONTH_KIND.training.tint === 2, "Plans is the slate, clearly apart from Training's violet (the plum read as the same purple)")

console.log('Lines per kind')
eq(M.tasksText(3, 0), '3 open', 'tasks: "3 open"')
eq(M.tasksText(3, 2), '3 open · 2 done', 'tasks: open and done')
eq(M.tasksText(0, 1), '1 done', 'tasks: only done')
eq(M.tasksText(0, 0), null, 'tasks: nothing → no line')
eq(M.tasksText(0, 1, 2, 1), '1 done · 2 missed · 1 cancelled', 'tasks: a past day keeps its record — missed and cancelled are said (owner-critic, 25.11.2026)')
eq(M.tasksText(0, 0, 1, 0), '1 missed', 'tasks: only missed')
eq(M.tasksText(0, 0, 0, 1), '1 cancelled', 'tasks: only cancelled')
eq(M.trainingText(1, 'done'), 'Trained', 'training: a workout → Trained')
eq(M.trainingText(2, 'done'), 'Trained ×2', 'training: two workouts')
eq(M.trainingText(0, 'upcoming'), 'Planned', "training: a future plan in Training's own words")
eq(M.trainingText(0, 'missed'), 'Missed plan', 'training: a missed plan')
eq(M.trainingText(0, null), null, 'training: nothing → no line')
eq(M.plansText(1), '1 plan', 'plans: one')
eq(M.plansText(2), '2 plans', 'plans: the app\'s own slots only (Google Calendar went, 25.11.2026)')
eq(M.plansText(0), null, 'plans: nothing → no line')
eq(M.mediaText(1, 3), '1 film · 3 ep', 'media: films and episodes, short enough for a day\'s line')
eq(M.mediaText(0, 1), '1 ep', 'media: one episode')
eq(M.moneyText(known(3290)), '3 290 NOK', "money: Shop's wording")
eq(M.moneyText({ nok: 0, missing: 1, pending: 0 }), 'Amount unknown', 'money: a price missing is never 0')
eq(M.moneyText(undefined), null, 'money: nothing spent → no line')

console.log('Counts per day')
{
  const p = M.plansByDay([
    { date: '2026-11-03', category: 'personal' },
    { date: '2026-11-03', category: 'work' },
    { date: '2026-11-03', category: 'training' },
    { date: '2026-11-04', category: 'personal' },
    { date: '2026-11-04', category: 'personal', task_id: 'task-1' },
  ])
  eq(p.get('2026-11-03'), { slots: 2 }, "the day's slots; a training slot is the training line's")
  eq(p.get('2026-11-04'), { slots: 1 }, "a day with one slot; a timed task's slot is the Tasks line's, never counted twice (owner-critic, 25.11.2026)")
  eq(p.has('2026-11-06'), false, 'a day with nothing has no entry')
  const hook = require('fs').readFileSync(require('path').join(__dirname, '../src/features/daily/hooks/useMonthLines.ts'), 'utf8')
  eq(/useCalendar|calendar\/hooks/.test(hook), false, 'the month reads no Google Calendar events')
}
{
  const w = M.mediaByDay([
    { day: '2026-11-03', kind: 'movie' }, { day: '2026-11-03', kind: 'episode' }, { day: '2026-11-03', kind: 'episode' },
    { day: '2026-11-04', kind: 'episode' },
  ])
  eq(w.get('2026-11-03'), { films: 1, episodes: 2 }, 'every watch on its own day')
  eq(w.get('2026-11-04'), { films: 0, episodes: 1 }, 'another day')
}
{
  const m = M.moneyByDay([
    { day: '2026-11-03', kind: 'bought', amount: known(1000) },
    { day: '2026-11-03', kind: 'cost', amount: known(200) },
    { day: '2026-11-03', kind: 'sold', amount: known(5000) },
    { day: '2026-11-04', kind: 'refund', amount: known(300) },
    { day: '2026-11-05', kind: 'sold', amount: known(700) },
  ])
  eq(m.get('2026-11-03'), known(1200), 'spent = purchases + costs; a sale is money in, not spent')
  eq(m.get('2026-11-04'), known(-300), 'a refund takes off')
  eq(m.has('2026-11-05'), false, 'a day with only a sale has no money line')
  eq(M.moneyText(m.get('2026-11-04')), '−300 NOK', 'a refund day reads as minus')
}

console.log('The phone\'s counts and the room a day keeps')
{
  const facts = { tasks: { open: 2, done: 1, missed: 1, cancelled: 0 }, training: { sessions: 0, mark: 'upcoming' }, plans: { slots: 3 },
    media: { films: 1, episodes: 2 }, money: known(500), moneyItems: 2 }
  eq(M.dayCounts(facts), { tasks: 4, training: 1, plans: 3, media: 3, money: 2 }, 'a count per kind: task rows, workouts (1 for a plan mark), slots, watches, money events')
  eq(M.dayCounts({}), { tasks: 0, training: 0, plans: 0, media: 0, money: 0 }, 'nothing that day: no counts')
  eq(M.shownSlots(M.dayTexts(facts), ['plans'], M.dayCounts(facts)).map(s => [s.kind, s.count]), [['tasks', 4], ['training', 1], ['media', 3], ['money', 2]], 'a slot carries its count; a hidden kind has none')
  const mc = M.moneyCountByDay([{ day: '2026-11-03', kind: 'bought' }, { day: '2026-11-03', kind: 'cost' }, { day: '2026-11-03', kind: 'sold' }, { day: '2026-11-04', kind: 'refund' }])
  eq([mc.get('2026-11-03'), mc.get('2026-11-04')], [2, 1], 'money events per day: purchases, costs and refunds, never a sale')
  const day = (n) => M.shownSlots(M.dayTexts({ tasks: { open: n >= 1 ? 1 : 0, done: 0 }, plans: n >= 2 ? { slots: 1 } : undefined, media: n >= 3 ? { films: 1, episodes: 0 } : undefined }), [])
  eq(M.monthLineRoom([day(0), day(2), day(1)], true), 2, 'a day keeps room for the most lines any day of the month has')
  eq(M.monthLineRoom([day(3)], false), 3, '…3 lines until every read answered')
  eq(M.monthLineRoom([day(1)], false, Infinity, 2), 2, '…while reads are coming: the room the month took last time on this device')
  eq(M.monthLineRoom([day(3)], false, Infinity, 2), 3, '…or more, once the lines already shown need it (never cut)')
  eq(M.monthLineRoom([day(0)], true), 0, 'an empty month keeps no line room')
  const long = [{ kind: 'tasks', text: '1 done · 2 missed · 1 cancelled', count: 4 }, { kind: 'plans', text: '1 plan', count: 1 }]
  eq([M.lineRows('1 done · 2 missed · 1 cancelled', 16), M.lineRows('1 plan', 16)], [2, 1], 'a line longer than the day wraps once (1469), a short one keeps one row')
  eq(M.monthLineRoom([long], true, 16), 3, "the room counts a wrapped line's two rows")
  eq(M.monthLineRoom([long], true, 40), 2, '…and one row where the day is wide enough (1795)')
}

console.log('Each kind shows as it lands, under the ones above it')
{
  const all = { tasks: true, training: true, plans: true, media: true, money: true }
  eq(M.landedKinds(all, []), ['tasks', 'training', 'plans', 'media', 'money'], 'every kind answered: every line')
  eq(M.landedKinds({ ...all, training: false }, []), ['tasks'], 'Training still reading: Tasks shows; Plans, Media and Money wait under it (a line never lands above one shown)')
  eq(M.landedKinds({ ...all, training: false }, ['training']), ['tasks', 'plans', 'media', 'money'], 'a hidden kind never holds the others back')
  eq(M.landedKinds({ ...all, tasks: false }, []), [], 'the top kind still reading: nothing yet')
}

console.log('Tasks on a calendar day: only the ones with a time (owner, 07.12.2026)')
{
  const TODAY = '2026-12-07'
  const t = (id, o = {}) => ({ id, status: 'open', due_date: null, due_time: null, completed_at: null, ...o })
  const tasks = [
    t('timed', { due_date: '2026-12-08', due_time: '08:00:00' }),
    t('anytime', { due_date: '2026-12-07' }),                                  // Kitchen Scale: dated, no time
    t('undated'),
    t('overdue', { due_date: '2026-12-01' }),                                  // open, no time, before today
    t('overdueTimed', { due_date: '2026-12-02', due_time: '16:00:00' }),     // open, timed, before today: today's ANYTIME row
    t('doneUntimed', { due_date: '2026-12-03', status: 'done', completed_at: '2026-12-03T10:00:00+01:00' }),
    t('doneTimed', { due_date: '2026-12-04', due_time: '09:00:00', status: 'done', completed_at: '2026-12-05T10:00:00+01:00' }),
    t('repeatDay', { due_date: '2026-12-09', schedule_block_id: 'gym', occurrence_date: '2026-12-09' }),
    t('allDayRepeat', { due_date: '2026-12-09', schedule_block_id: 'chores', occurrence_date: '2026-12-09' }),
    t('missedDay', { due_date: '2026-12-06', schedule_block_id: 'gym', occurrence_date: '2026-12-06', status: 'cancelled', closed_reason: 'missed', completed_at: '2026-12-06T23:59:59+01:00' }),
  ]
  const slotTask = t('slotted', { due_date: '2026-12-10' })
  const slots = [
    { date: '2026-12-10', start_time: '16:00:00', task: slotTask },          // Magic 16:00
    { date: '2026-12-11', start_time: null, task: t('allDaySlot', { due_date: '2026-12-11' }) },
    { date: '2026-12-12', start_time: '10:00:00', task: null },              // a slot with no task: the Plans line's
    { date: '2026-12-08', start_time: '08:00:00', task: tasks[0] },          // the same task by its slot and its time: once
  ]
  const plans = new Map([['gym', '07:00:00']])
  const timed = M.timedEntriesByDay(tasks, slots, plans)
  const byDay = new Map([...timed].map(([day, list]) => [day, list.map(e => e.task)]))
  const ids = day => (byDay.get(day) ?? []).map(x => x.id)
  eq(ids('2026-12-08'), ['timed'], 'a due time on its day counts there — once, with its slot at the same time')
  eq(ids('2026-12-10'), ['slotted'], 'a slot with a start counts its task on the slot\'s day')
  eq(ids('2026-12-07'), [], 'a dated task with no time (anytime) counts on no day — the Day plan\'s ANYTIME list only')
  ok(![...byDay.values()].flat().some(x => ['anytime', 'undated', 'overdue', 'doneUntimed', 'allDaySlot', 'allDayRepeat'].includes(x.id)),
    'no time, no count: undated, overdue, done without a time, a slot or a repeat with no time')
  eq(ids('2026-12-09'), ['repeatDay'], 'a repeat\'s day with a time counts on its day (the repeat\'s time); an all-day repeat\'s does not')
  const count = day => M.calendarTaskCounts(byDay.get(day) ?? [], day, TODAY)
  eq(count('2026-12-08'), { open: 1, done: 0, missed: 0, cancelled: 0 }, 'open with a time: 1 open')
  eq(count('2026-12-02'), { open: 0, done: 0, missed: 0, cancelled: 0 }, 'an overdue timed task counts neither on its old day (carried to today) nor today (no time there) — never twice')
  eq(count('2026-12-04'), { open: 0, done: 1, missed: 0, cancelled: 0 }, 'done with a time: done on its timed day, as its row shows')
  eq(count('2026-12-06'), { open: 0, done: 0, missed: 1, cancelled: 0 }, 'a repeat\'s day closed as missed on its day')
  eq(M.calendarTaskCounts([t('r', { due_date: '2026-12-05', schedule_block_id: 'gym', occurrence_date: '2026-12-05' })], '2026-12-05', TODAY), { open: 0, done: 0, missed: 1, cancelled: 0 }, 'a past repeat\'s day left open is missed, never carried')
  eq(M.calendarTaskCounts([t('c', { due_date: '2026-12-08', due_time: '08:00:00', status: 'cancelled', completed_at: '2026-12-01T10:00:00+01:00' })], '2026-12-08', TODAY), { open: 0, done: 0, missed: 0, cancelled: 1 }, 'cancelled on another day: still its timed day\'s — one rule with done (the calendar shows the plan\'s day)')
  eq(M.calendarTaskCounts([t('m', { due_date: '2026-12-05', due_time: '07:00:00', schedule_block_id: 'gym', occurrence_date: '2026-12-05', status: 'cancelled', closed_reason: 'missed', completed_at: '2026-12-06T03:00:00+01:00' })], '2026-12-05', TODAY), { open: 0, done: 0, missed: 1, cancelled: 0 }, 'missed: on its timed day too, whenever it was closed')
  {
    // A tick patches the range's own row; the slot's embedded copy is the old state until the slots are read again.
    const ticked = t('slotted', { due_date: '2026-12-10', status: 'done', completed_at: '2026-12-07T09:00:00+01:00' })
    const fresh = M.timedEntriesByDay([ticked], [{ date: '2026-12-10', start_time: '16:00:00', task: slotTask }], new Map())
    eq(M.calendarTaskCounts(fresh.get('2026-12-10').map(e => e.task), '2026-12-10', TODAY), { open: 0, done: 1, missed: 0, cancelled: 0 }, 'a slot\'s task is the range read\'s row when it has it: a tick shows at once')
    eq(M.timedEntriesByDay([], [{ date: '2026-12-10', start_time: '16:00:00', task: slotTask }], new Map()).get('2026-12-10')[0].task.status, 'open', '…the slot\'s own copy only for a task outside the range read')
  }

  // Personal → Month's Upcoming list beside the calendar (owner, 07.12.2026, asked whether it drops Kitchen Scale and
  // Huawei tartı ilan finn — today, no time — too: "Yes, drop them there too"): the same timed entries, open, today on.
  const times = day => (timed.get(day) ?? []).map(e => [e.task.id, e.time])
  eq(times('2026-12-08'), [['timed', '08:00:00']], 'each timed task carries its time: one entry for its slot and its due time at the same time')
  eq(times('2026-12-10'), [['slotted', '16:00:00']], '…a slotted task the slot\'s start')
  eq(times('2026-12-09'), [['repeatDay', '07:00:00']], '…a repeat\'s day the repeat\'s time')
  eq(M.timedEntriesByDay([t('two', { due_date: '2026-12-08', due_time: '18:00:00' })], [{ date: '2026-12-08', start_time: '09:30:00', task: t('two') }], new Map()).get('2026-12-08').map(e => e.time), ['09:30:00'],
    'a task on one day by its slot and a later due time: once, at the earliest')
  const up = M.upcomingTimed(new Map([...timed, ['2026-12-07', [{ task: t('late', { due_date: '2026-12-07', due_time: '20:00:00' }), time: '20:00:00' }, { task: t('early', { due_date: '2026-12-07', due_time: '06:00:00' }), time: '06:00:00' }, { task: t('shut', { due_date: '2026-12-07', due_time: '05:00:00', status: 'done', completed_at: '2026-12-07T05:10:00+01:00' }), time: '05:00:00' }]]]), TODAY)
  eq(up.map(([day, list]) => [day, list.map(e => e.task.id)]), [['2026-12-07', ['early', 'late']], ['2026-12-08', ['timed']], ['2026-12-09', ['repeatDay']], ['2026-12-10', ['slotted']]],
    'Upcoming: from today on, day by day, each day by time; only open tasks with a time')
  ok(!up.flatMap(([, list]) => list).some(e => ['anytime', 'undated', 'overdue', 'overdueTimed', 'allDaySlot', 'allDayRepeat'].includes(e.task.id)),
    'Upcoming lists no anytime task (Kitchen Scale under today), no undated or overdue one, no slot or repeat with no time')
  eq(M.upcomingTimed(new Map([['2026-12-07', [{ task: t('gone', { status: 'done' }), time: '09:00:00' }]]]), TODAY), [], 'a day with nothing open to come has no heading')
}

console.log('Training counts once')
{
  const session = { source_type: 'training_session', hevy_routine_id: null }
  const routine = { source_type: 'manual', hevy_routine_id: 'r1' }
  const chore = { source_type: 'manual', hevy_routine_id: null }
  eq([M.onTasksLine(session, true), M.onTasksLine(routine, true), M.onTasksLine(chore, true)], [false, false, true], 'Training shown: a training session is its line\'s, not Tasks\'')
  eq([M.onTasksLine(session, false), M.onTasksLine(routine, false)], [true, true], 'Training hidden: it counts under Tasks again')
}

console.log('Hiding and showing')
{
  const texts = M.dayTexts({ tasks: { open: 3, done: 0 }, training: { sessions: 1, mark: 'done' }, media: { films: 0, episodes: 2 } })
  eq(texts, { tasks: '3 open', training: 'Trained', plans: null, media: '2 ep', money: null }, 'one text per kind; a kind not read is null')
  eq(M.shownSlots(texts, []).map(s => s.kind), ['tasks', 'training', 'plans', 'media', 'money'], 'every kind has its slot, empty ones kept (the room never changes with the data)')
  eq(M.shownSlots(texts, ['training', 'money']).map(s => [s.kind, s.text]), [['tasks', '3 open'], ['plans', null], ['media', '2 ep']], 'a hidden kind has no slot and no line')
  eq(M.shownSlots(texts, [...M.MONTH_KINDS]), [], 'all hidden: no lines')
  eq(M.dayAccessibleName('Wednesday 25.11.2026', M.shownSlots(texts, ['training'])), 'Wednesday 25.11.2026 — Tasks: 3 open; Media: 2 ep', 'the button reads the date, then each shown line')
  eq(M.dayAccessibleName('Wednesday 25.11.2026', M.shownSlots(M.dayTexts({}), [])), 'Wednesday 25.11.2026', 'an empty day reads just the date')
}
eq(M.toggleHidden([], 'money'), ['money'], 'hide one')
eq(M.toggleHidden(['money', 'tasks'], 'training'), ['tasks', 'training', 'money'], 'hidden kinds stay in the kinds order')
eq(M.toggleHidden(['money'], 'money'), [], 'show it again')
eq(M.hiddenOf(JSON.stringify(['money', 'media'])), ['media', 'money'], 'the stored choice reads back')
eq(M.hiddenOf('not json'), [], 'a broken value shows every kind')
eq(M.hiddenOf(JSON.stringify(['money', 'weather', 3])), ['money'], 'an unknown kind is dropped')
eq(M.hiddenOf(null), [], 'nothing stored: every kind shows')

console.log('Reads: once per month, never per day; the choice is per device and cleared at sign-out')
{
  const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const hook = src('src/features/daily/hooks/useMonthLines.ts')
  const widget = src('src/features/daily/components/MonthWidget.tsx')
  const reads = ["useHevyWorkoutsRange(from, to, { enabled: on('training') })", "useStravaActivities(strava, { enabled: on('training') })", "useTrainingPlansByDate(from, to, { enabled: on('training') })",
    "usePlanContext({ enabled: on('training') })", "useTimeBlocksRange(from, to, { enabled: on('plans') })", "useWatchesBetween(from, to, { enabled: on('media') })", "useShopSpentBetween(from, to, { enabled: on('money') })"]
  ok(reads.every(r => hook.includes(r)), 'each kind is one ranged read in useMonthLines, and a hidden kind reads nothing')
  ok(!/useShopItems\(|useShopCosts\(|useYearReview|useMovies|useTVSeries/.test(hook) && !/useWatchingGlance|useYearReview/.test(src('src/features/daily/components/summary/DayLine.tsx')), 'the month never reads a whole library or every shop row (owner, 07.12.2026: "it takes so long time to load the month why?")')
  const watchApi = src('src/features/media/api/watchesApi.ts')
  const ranged = watchApi.slice(watchApi.indexOf('export async function fetchWatchesInRange'))
  ok(/from\('media_watches'\)\s*\.select\('kind, watched_at'\)\.gte\('watched_at', fromIso\)\.lte\('watched_at', toIso\)/.test(ranged) && !/metadata_json|movies\(|tv_series\(/.test(ranged),
    "the Media line reads the month's watches (media_watches by watched_at), never the TMDB answers")
  const shopApi = src('src/features/shop/api/shopApi.ts')
  ok(/fetchShopItemsSpentBetween[\s\S]{0,600}\.eq\('status', 'bought'\)[\s\S]{0,300}disposed_on\.gte/.test(shopApi) && /fetchShopCostsSpentBetween[\s\S]{0,400}\.gte\('spent_on', from\)/.test(shopApi), "the Money line reads the month's bought or gone things and costs")
  ok(/useNeighbourMonths\(neighbour\(subMonths\(viewDate, 1\)\), neighbour\(addMonths\(viewDate, 1\)\), hidden, allLanded\)/.test(widget), 'the month before and after are read once this month has landed, so the arrows switch at once')
  ok(!/days\.(map|forEach)\([^)]*use[A-Z]/.test(widget) && !/factsOf[\s\S]{0,200}useQuery/.test(hook), 'no hook is called per day')
  const calendarHook = src('src/features/daily/hooks/useCalendarTasks.ts')
  const strip = src('src/features/daily/components/WeekStrip.tsx')
  ok(/useTasksByMonth\(monthStart, monthEnd, \{ enabled: !hidden\.includes\('tasks'\) \}\)/.test(widget) && /useCalendarTasks\(fromStr, toStr, tasksQ\.data, \{ withoutTraining: trainingShown/.test(widget)
    && /useCalendarTasks\(format\(weekStart, 'yyyy-MM-dd'\), format\(weekEnd, 'yyyy-MM-dd'\), tasks\)/.test(strip) && /calendar\.countsOn\(format\(d, 'yyyy-MM-dd'\)\)\.open/.test(strip),
    'the month and the week strip count through one rule (useCalendarTasks) over their one task read')
  ok(/timedEntriesByDay\(/.test(calendarHook) && /calendarTaskCounts\(/.test(calendarHook) && /open: c\.open \+ repeats\.toDoOn\(day\), missed: c\.missed \+ repeats\.missedOn\(day\)/.test(calendarHook),
    'a day counts its tasks with a time plus the repeat days with a time to do, or missed')
  ok(/t\.start_time != null && \(!withoutTraining \|\| t\.category !== 'training'\)/.test(src('src/features/daily/hooks/useSchedule.ts')), 'a repeat with no time (an all-day series) counts on no calendar day')
  ok(/onTasksLine\(t, withoutTraining\)/.test(calendarHook) && /onTasksLine\(s\.task, withoutTraining\)/.test(calendarHook),
    'while Training is shown, its sessions and training repeats stay off the Tasks line (open, done, missed, cancelled and the header count)')
  ok(/monthDays\.reduce\(\(n, day\) => n \+ calendar\.countsOn\(day\)\.open, 0\)/.test(widget), 'the "N open" pill follows the same rule: the open tasks with a time on the month\'s days')
  ok(!/\.status\s*===\s*'done'/.test(widget), 'no hand-written done check (taskRules.countTasks)')
  const keyHook = src('src/features/daily/hooks/useMonthKinds.ts')
  const key = /MONTH_KINDS_KEY = '([^']+)'/.exec(keyHook)?.[1]
  ok(key && src('src/security/accountState.ts').includes(`'${key}'`), `the stored choice (${key}) is cleared at sign-out`)
  ok(/<Checkbox\b/.test(widget) && /from '\.\.\/\.\.\/\.\.\/shared\/ui'/.test(widget), 'the checkboxes are the shared primitive')
  ok(!/CalendarFilter/.test(widget), "the Month card's header has no Google calendar filter (Google Calendar went, 25.11.2026)")
  ok(/missedOn: \(day: string\) => \(day < today \? repeatDaysOn\(templates, day, asTasks\) : 0\)/.test(src('src/features/daily/hooks/useSchedule.ts')),
    'missed = repeat days closed as missed (or left open) on their day + past repeat days with no task')
  {
    const api = src('src/features/todo/api/tasksApi.ts')
    const byMonth = api.slice(api.indexOf('export async function fetchTasksByMonth'), api.indexOf('export async function fetchTasksByMonth') + 400)
    ok(!/neq\('status', 'cancelled'\)/.test(byMonth), "the month's task read keeps cancelled tasks (missed and cancelled are counted; a closed repeat day is not counted twice)")
  }
  ok(/workouts\.isError \|\| activities\.isError \|\| plans\.isError/.test(hook), 'a failed Strava read names Training as not loaded')
  ok(/const lineRoom = allLanded \? roomSoFar : Math\.min\(monthLineRoom\(\[\.\.\.monthSlots\.values\(\)\], false, charsPerLine, before\)/.test(widget)
    && /useRememberedCount\(`\$\{monthRoomKey\(phone\)\}:lines`/.test(widget) && /<Truncate lines=\{2\}/.test(widget) && /!inMonth && 'self-start'/.test(widget),
    'each day keeps the month\'s most lines (while reads come: the room it took last time); a day of another month is its number only')
  ok(/landedKinds\(\{ tasks:/.test(widget) && /shownSlots\(dayTexts\(facts\), MONTH_KINDS\.filter\(k => !landed\.includes\(k\)\)/.test(widget), 'each kind\'s line shows as soon as it and the kinds above it have landed')
  ok(/text-meta text-fg-2" style=\{\{ minHeight: `\$\{room\}rem` \}\}/.test(widget) && !/text-micro'\)/.test(widget), 'the lines are 12px at every grid width (no 11px step)')
  ok(/<DayCounts slots=\{allLanded \? slots : \[\]\}/.test(widget) && !/DayDots/.test(widget) && /className="tint-ink">\{s\.count\}/.test(widget), 'a phone shows tiny counts in each kind\'s tint, never dots')
  ok(!/min-h-\[44px\]/.test(widget) && !/pointer:coarse/.test(src('src/shared/ui/Checkbox.tsx')), 'no 44px touch step on the day buttons or the checkboxes')
  ok(/title=\{name\}/.test(widget) && /aria-label=\{name\}/.test(widget), 'a day\'s button shows its lines in words on hover (title) and reads them aloud')
  ok(widget.indexOf('role="alert"') > 0 && widget.indexOf('role="alert"') < widget.indexOf('<KindPicker'), 'a failed read sits in the header row (the grid never moves)')
  ok(/<KeepRoom ids=\{monthRoomKey\(phone\)\}/.test(widget) && /rememberedLayout\(monthRoomKey\(phone\)\)/.test(src('src/features/daily/pages/DailyPage.tsx')), 'the lazy month\'s fallback keeps the height the card took last time')
  {
    const page = src('src/features/daily/pages/DailyPage.tsx')
    const upcoming = page.slice(page.indexOf('function UpcomingActivities'))
    ok(/const \{ timed \} = useCalendarTasks\(todayStr, formatLocalDate\(end\), tasks\)/.test(upcoming) && /upcomingTimed\(timed, todayStr\)/.test(upcoming) && !/due_time|isOpenTask|\.filter\(/.test(upcoming),
      'the Month tab\'s Upcoming lists through the calendar\'s one rule (useCalendarTasks → upcomingTimed), never a second filter of its own')
    ok((page.match(/<UpcomingActivities /g) ?? []).length === 2 && page.indexOf('<UpcomingActivities ') > page.indexOf('function MonthSection'), 'Upcoming is the Month tab\'s only')
  }
  ok(/const NO_CAP = '200rem'/.test(src('src/features/daily/dailyBoards.ts')) && /export const PICKER_MAIN = NO_CAP/.test(src('src/features/daily/dailyBoards.ts')), 'the calendar\'s "no cap" width is named')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
