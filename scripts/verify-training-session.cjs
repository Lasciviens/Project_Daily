// Checks THE status of a planned training session and its actions
// (src/features/training/plan/sessionState.ts), the one skip lookup
// (skippedRoutines.skipForPlan) and weekly-plan days left out of projections
// (dayAgendaProjection, migration 142).
//   node scripts/verify-training-session.cjs
require('sucrase/register')
const assert = require('assert')
const S = require('../src/features/training/plan/sessionState.ts')
const { skipForPlan } = require('../src/features/training/plan/skippedRoutines.ts')
const { projectRecurringBlocksForDay } = require('../src/features/daily/components/dayAgendaProjection.ts')
const { planFacts } = require('../src/features/training/plan/planFacts.ts')
const { matchDaySessions } = require('../src/features/training/components/calendar/calendarSessions.ts')

let n = 0
const eq = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); n++ }
const st = f => S.sessionStatus({ today: '2026-10-12', ...f })
// A plan planned from a routine (141 links its task to it).
const R = { taskRoutineId: 'r-lower-b' }

// ── The owner's screenshot (12.10.2026): Sunday's plan, its task still open ──
{
  const s = st({ date: '2026-10-11', startHHMM: '14:30', minutes: 60, taskStatus: 'open', ...R })
  eq(s.state, 'pending', 'an open plan from yesterday is not "Missed": a workout still completes it')
  eq(s.countsUntil, '2026-10-17', '141 window: six days after the planned day')
  eq(S.sessionNote(s, 'Lower B'), 'Counts until 17.10.2026 — a Lower B workout closes it.', 'the note says until when, DD.MM.YYYY')
  eq(S.SESSION_LABEL[s.state], 'Still open', 'label (owner\'s sessions proposal, 27.11.2026)')
  eq(S.sessionNote(s, 'Upper B'), 'Counts until 17.10.2026 — an Upper B workout closes it.', '…"an" before a vowel')
  eq(S.SESSION_TONE[s.state], 'neutral', 'still open is never a warning')
  eq(S.sessionActions(s, { hasTask: true, weekly: false }), ['done', 'move', 'skip', 'edit', 'delete'], 'every task action while it is open')
}

// ── The task decides ──
eq(st({ date: '2026-10-11', taskStatus: 'done', taskWorkoutId: 'w1' }).doneBy, 'workout', 'done by its linked workout')
eq(st({ date: '2026-10-11', taskStatus: 'done', taskWorkoutId: 'w1' }).workoutId, 'w1', 'the workout id comes along')
eq(st({ date: '2026-10-11', taskStatus: 'done' }).doneBy, 'hand', 'a tick with no workout is done by hand')
eq(S.sessionNote(st({ date: '2026-10-11', taskStatus: 'done' })), 'Marked done by hand.', 'hand note')
eq(st({ date: '2026-10-20', taskStatus: 'done' }).state, 'done', 'done ahead of its day is done')
{
  const s = st({ date: '2026-10-11', taskStatus: 'cancelled', skipReason: 'Sick — flu' })
  eq(s.state, 'skipped', 'a cancelled task is a skipped session')
  eq(S.sessionNote(s), 'Skipped: Sick — flu', 'with its reason, exactly as written')
  eq(S.SESSION_TONE[s.state], 'neutral', 'skipped is grey (owner)')
  eq(S.sessionActions(s, { hasTask: true, weekly: false }), ['undoSkip', 'move', 'edit', 'delete'], 'undo, move (to do again inside its week, 167), edit, delete')
}
// ── 167: a session lives one week (its first day and the next six) ──
eq(st({ date: '2026-10-14', taskStatus: 'open', firstDate: '2026-10-12', today: '2026-10-17', ...R }).countsUntil, '2026-10-18',
  'moved two days inside its week: a late workout counts until the end of its week, not six days after its new day')
eq(st({ date: '2026-10-14', taskStatus: 'open', firstDate: '2026-10-12', today: '2026-10-19', ...R }).state, 'missed',
  'after its week: no longer "Not logged yet" (the database skips it on its first day)')
eq(st({ date: '2026-10-12', taskStatus: 'open', firstDate: '2026-10-12', today: '2026-10-15', ...R }).countsUntil, '2026-10-18',
  'on its first day: six days after it, as 141')
eq(S.movesPastWeek('2026-10-26', '2026-11-01'), false, 'moved 6 days: just moved')
eq(S.movesPastWeek('2026-10-26', '2026-11-02'), true, 'moved 7 days: out of its week (skipped there)')
eq(S.movesPastWeek('2026-10-26', '2026-11-04'), true, "the owner's example: 26.10 → 04.11 (9 days)")
eq(S.movesPastWeek(null, '2026-11-04'), false, 'no first day known (before 167): never claims it')
eq(S.pastWeekMoveLine('Push A', '2026-11-04', { stayedDone: false, landed: true }), "Skipped in its week · that week's Push A is on Wed 04.11.2026",
  'a move out of the week: skipped there, that week\'s session is on the new day (moved or made, 169)')
eq(S.pastWeekMoveLine('Push A', '2026-11-04', { stayedDone: false, landed: false }), "Skipped in its week · nothing planned on Wed 04.11.2026 — that week's Push A is already done or skipped",
  '…or nothing was planned there (that week\'s session already done or skipped) — never "moved"')
eq(S.pastWeekMoveLine('Push A', '2026-11-04', { stayedDone: true, landed: true }), "Stays done in its own week · that week's Push A is on Wed 04.11.2026",
  'a done session moved out of its week stays done — never "skipped"')
eq(S.pastWeekMoveLine('Push A', '2026-11-04', null), "Moved 7 or more days: kept in its own week · see Wed 04.11.2026 for that week's Push A",
  'the read back failed: only what is certain')
{
  // Edit session (the Add sheet) reads the same rule and says the same line (28.10.2026).
  const sheet = require('fs').readFileSync(require('path').join(__dirname, '../src/shared/components/plan-modal/UnifiedPlanModal.tsx'), 'utf8')
  eq(/movesPastWeek\(session\.firstDay/.test(sheet) && /pastWeekMoveLine\(input\.title\.trim\(\) \|\| session\.title, to, outcome/.test(sheet)
    && /sendPastWeekMoveSoon\(\)/.test(sheet) && /fetchPastWeekOutcome\(session\.taskId/.test(sheet), true,
    "the session's editor reads movesPastWeek, reads back what happened, says pastWeekMoveLine and sends Apple Calendar its change")
  const actions = require('fs').readFileSync(require('path').join(__dirname, '../src/features/training/hooks/useTrainingPlanActions.ts'), 'utf8')
  eq(/return fetchPastWeekOutcome\(rows\.taskId, date/.test(actions) && /pastWeekMoveLine\(v\.plan\.info\.title, v\.date, outcome\)/.test(actions), true,
    'Move reads back what happened and says it')
  const entity = require('fs').readFileSync(require('path').join(__dirname, '../src/shared/components/plan-modal/PlanEntityModals.tsx'), 'utf8')
  eq(/session: \{ taskId: task\.id, firstDay: task\.first_plan_date/.test(entity), true, "a training task's editor gets its first day")
}
eq(st({ date: '2026-10-11', taskStatus: 'cancelled' }).skipReason, null, 'cancelled with no skip row read: no reason, still skipped')
eq(st({ date: '2026-10-11', taskStatus: 'open', activityOnDay: true, ...R }).state, 'pending', 'Strava never closes an open task (only a workout or a tick)')
eq(st({ date: '2026-10-11', taskStatus: 'open', skipped: true, skipReason: 'Travel', ...R }).state, 'pending', 'a routine-week skip does not cancel an open task by itself')
eq(st({ date: '2026-10-11', taskStatus: 'in_progress', ...R }).state, 'pending', 'in progress counts as open')
eq(st({ date: '2026-10-11', taskStatus: 'waiting', ...R }).state, 'pending', 'waiting counts as open')

// ── Review fixes (12.10.2026) ──
eq(st({ date: '2026-10-11', taskStatus: 'open' }).state, 'missed', 'no routine: no later workout can close it, so not "Not logged yet"')
eq(st({ date: '2026-10-11', taskStatus: 'open', dayWorkoutId: 'w9', ...R }).state, 'pending', 'a plan with a task is done only through its task, never by a same-day workout alone')
eq(st({ date: '2026-10-12', taskStatus: 'open', dayWorkoutId: 'w9' }).state, 'today', '…also today')

// ── The six-day window, both edges ──
eq(st({ date: '2026-10-06', taskStatus: 'open', ...R }).state, 'pending', 'day 6 after the plan: still counts')
eq(st({ date: '2026-10-05', taskStatus: 'open', ...R }).state, 'missed', 'day 7: missed')
eq(S.sessionNote(st({ date: '2026-10-05', taskStatus: 'open' })), 'Nothing was logged.', 'missed note')
eq(S.sessionActions(st({ date: '2026-10-05', taskStatus: 'open' }), { hasTask: true, weekly: false }), ['done', 'move', 'skip', 'edit', 'delete'], 'a missed plan can still be done, moved or skipped')

// ── A repeat's day closed as missed (156: cancelled + closed_reason 'missed') is not a skip ──
eq(st({ date: '2026-10-11', taskStatus: 'cancelled', taskMissed: true, ...R }).state, 'pending', 'a training day the job closed as missed still reads "Not logged yet" while a late workout completes it (141)')
eq(st({ date: '2026-10-05', taskStatus: 'cancelled', taskMissed: true, ...R }).state, 'missed', '…then Missed — never Skipped')
eq(st({ date: '2026-10-05', taskStatus: 'cancelled', taskMissed: true, ...R }).open, true, '…and it can still be done, moved or skipped')
eq(planFacts({ date: '2026-10-11', taskId: 't', taskStatus: 'cancelled', taskMissed: true, routineId: 'r' },
  { today: '2026-10-12', skips: [{ id: 's', routine_id: 'r', week_start: '2026-10-05', reason: 'Travel', task_id: null }] }).skipped, false,
  'a missed day is read like an open plan: its routine\'s week skip does not make it Skipped (only its own skip row would)')

// ── A plan with no task (a weekly day, an older block) reads its day ──
eq(st({ date: '2026-10-11' }).state, 'missed', 'no task, nothing logged: missed (no late window without a task)')
eq(st({ date: '2026-10-11', dayWorkoutId: 'w9' }).state, 'done', 'a workout that day covers it')
eq(st({ date: '2026-10-11', dayWorkoutId: 'w9' }).doneBy, 'workout', 'by that workout')
eq(st({ date: '2026-10-11', activityOnDay: true }).doneBy, 'activity', 'a Strava day covers a plan with no task')
eq(S.sessionNote(st({ date: '2026-10-11', activityOnDay: true })), 'A Strava activity covered that day.', 'activity note')
eq(st({ date: '2026-10-14', activityOnDay: true }).state, 'upcoming', 'a future "activity" never marks it done')
eq(st({ date: '2026-10-11', skipped: true, skipReason: 'Busy' }).state, 'skipped', 'its routine week skipped')
eq(S.sessionActions(st({ date: '2026-10-11', skipped: true, skipReason: 'Busy' }), { hasTask: false, weekly: true }), ['undoSkip'], 'undo the week skip')
eq(S.sessionActions(st({ date: '2026-10-13' }), { hasTask: false, weekly: true }), ['done', 'move', 'skip'], 'a weekly day: done, move, skip (its weekly plan is edited apart)')
eq(S.sessionActions(st({ date: '2026-10-11', dayWorkoutId: 'w9' }), { hasTask: false, weekly: true }), [], 'a weekly day a workout did: nothing to do')
eq(S.sessionActions(st({ date: '2026-10-11', activityOnDay: true }), { hasTask: false, weekly: false }), ['delete'], 'an older block covered by Strava can be deleted')

// ── Today and now ──
eq(st({ date: '2026-10-12', startHHMM: '18:00', minutes: 60, taskStatus: 'open', nowHHMM: '17:59' }).state, 'today', 'before its time: today')
eq(st({ date: '2026-10-12', startHHMM: '18:00', minutes: 60, taskStatus: 'open', nowHHMM: '18:00' }).state, 'now', 'at its start: now')
eq(st({ date: '2026-10-12', startHHMM: '18:00', minutes: 60, taskStatus: 'open', nowHHMM: '18:59' }).state, 'now', 'inside its hour: now')
eq(st({ date: '2026-10-12', startHHMM: '18:00', minutes: 60, taskStatus: 'open', nowHHMM: '19:00' }).state, 'today', 'after it, still today (a workout today still counts)')
eq(st({ date: '2026-10-12', taskStatus: 'open', nowHHMM: '12:00' }).state, 'today', 'no time: today')
eq(st({ date: '2026-10-12', startHHMM: '18:00', taskStatus: 'open' }).state, 'today', 'no clock given: today')
eq(st({ date: '2026-10-13', taskStatus: 'open' }).state, 'upcoming', 'tomorrow: upcoming')
eq(st({ date: '2026-10-13', taskStatus: 'open' }).open, true, 'upcoming is open')
eq(st({ date: '2026-10-11', taskStatus: 'done' }).open, false, 'done is not open')

// ── Done by a workout: no Reopen (the workout would close it again) ──
eq(S.sessionActions(st({ date: '2026-10-11', taskStatus: 'done', taskWorkoutId: 'w1' }), { hasTask: true, weekly: false }), ['edit', 'delete'], 'trained: edit, delete')
eq(S.sessionActions(st({ date: '2026-10-11', taskStatus: 'done' }), { hasTask: true, weekly: false }), ['reopen', 'edit', 'delete'], 'ticked by hand: reopen too')

// ── Labels and tones cover every state ──
for (const k of ['upcoming', 'today', 'now', 'pending', 'done', 'skipped', 'missed']) {
  eq(typeof S.SESSION_LABEL[k], 'string', `label for ${k}`)
  eq(typeof S.SESSION_TONE[k], 'string', `tone for ${k}`)
}

// ── weekStartOf: the Monday a skip is keyed by ──
eq(S.weekStartOf('2026-10-11'), '2026-10-05', 'a Sunday belongs to the week before Monday')
eq(S.weekStartOf('2026-10-12'), '2026-10-12', 'a Monday is its own week')
eq(S.weekStartOf('2026-03-29'), '2026-03-23', 'across the DST change')

// ── The one skip lookup ──
{
  const skips = [
    { id: 'a', routine_id: 'r1', week_start: '2026-10-05', reason: 'Sick', task_id: 't1' },
    { id: 'b', routine_id: 'r2', week_start: '2026-10-05', reason: 'Travel', task_id: null },
  ]
  const today = '2026-10-12'
  eq(skipForPlan(skips, { taskId: 't1', taskCancelled: true, routineId: 'r1', date: '2026-10-11', today })?.id, 'a', 'the task\'s own skip')
  eq(skipForPlan(skips, { taskId: 't1', taskCancelled: false, routineId: 'r1', date: '2026-10-11', today })?.id, 'a', 'its own skip even before the status refetch')
  eq(skipForPlan(skips, { taskId: 't2', taskCancelled: false, routineId: 'r2', date: '2026-10-11', today }), null, 'an open task is not skipped by its routine\'s week')
  eq(skipForPlan(skips, { taskId: 't2', taskCancelled: true, routineId: 'r2', date: '2026-10-11', today })?.id, 'b', 'a cancelled task with no row reads its routine\'s week')
  eq(skipForPlan(skips, { taskId: null, routineId: 'r2', date: '2026-10-07', today })?.id, 'b', 'a plan with no task: its routine\'s week')
  eq(skipForPlan(skips, { taskId: null, routineId: 'r2', date: '2026-10-13', today }), null, 'another week: not skipped')
  eq(skipForPlan(skips, { taskId: null, routineId: null, date: '2026-10-07', today }), null, 'no routine, no task: nothing to match')

  // 28.10.2026 audit: a weekly Full body A on Mon + Thu; Monday's session (its
  // task) skipped by hand. Thursday, a weekly day with no task yet (156 makes
  // it on its day), read Monday's skip ("Skipped: Sick"), and its Undo skip
  // deleted Monday's skip and reopened MONDAY.
  const mon = [{ id: 'skip-mon', routine_id: 'fb', week_start: '2026-11-02', reason: 'Sick', task_id: 't-mon', plan_date: '2026-11-02' }]
  eq(skipForPlan(mon, { taskId: null, routineId: 'fb', date: '2026-11-05', today: '2026-11-02' }), null, 'another session\'s skip never covers a weekly day with no task')
  eq(skipForPlan(mon, { taskId: null, routineId: 'fb', date: '2026-11-04', today: '2026-11-06' }), null, '…not even a past one: a skip with a task covers only its own task')
  eq(skipForPlan(mon, { taskId: 't-thu', taskCancelled: true, routineId: 'fb', date: '2026-11-05', today: '2026-11-06' }), null, '…nor another cancelled task of that week')
  const thu = planFacts({ date: '2026-11-05', startHHMM: '17:00', routineId: 'fb' }, { today: '2026-11-02', skips: mon })
  eq([S.sessionStatus(thu).state, thu.skipId], ['upcoming', null], 'Thursday reads Upcoming, with no skip for Undo to delete')
  // The Missed card's routine-week skip (no task) covers the missed day, not the week's days still to come.
  const week = [{ id: 'skip-wk', routine_id: 'fb', week_start: '2026-10-26', reason: 'Travel', task_id: null }]
  eq(skipForPlan(week, { taskId: null, routineId: 'fb', date: '2026-10-26', today: '2026-10-28' })?.id, 'skip-wk', 'a routine-week skip covers its week\'s past day')
  eq(skipForPlan(week, { taskId: null, routineId: 'fb', date: '2026-10-29', today: '2026-10-28' }), null, '…never a day after today (its task is made on its day)')
  eq(skipForPlan(week, { taskId: null, routineId: 'fb', date: '2026-10-28', today: '2026-10-28' }), null, '…nor today\'s, still to do')
}

// ── A weekly plan leaves out the days that became plans of their own (142) ──
{
  const tpl = { id: 'w', title: 'Upper A', start_time: '17:00:00', end_time: '18:00:00', days_of_week: [1, 4], except_dates: ['2026-10-12'] }
  eq(projectRecurringBlocksForDay('2026-10-12', [tpl]).length, 0, 'the excepted Monday is left out')
  eq(projectRecurringBlocksForDay('2026-10-19', [tpl]).length, 1, 'the next Monday is still there')
  eq(projectRecurringBlocksForDay('2026-10-12', [{ ...tpl, except_dates: undefined }]).length, 1, 'before 142 (no column): nothing left out')
  const late = { id: 'n', title: 'Night', start_time: '23:00:00', end_time: '01:00:00', days_of_week: [1], except_dates: ['2026-10-12'] }
  eq(projectRecurringBlocksForDay('2026-10-13', [late]).length, 0, 'its tail after midnight goes with it')
  eq(projectRecurringBlocksForDay('2026-10-20', [late]).filter(p => p.spillover).length, 1, 'another week keeps its tail')
}

// ── One set of facts for every view (planFacts) ──
{
  const skips = [{ id: 's1', routine_id: 'r1', week_start: '2026-10-05', reason: 'Holiday', task_id: null }]
  const ctx = { today: '2026-10-12', skips }
  const weekly = planFacts({ date: '2026-10-08', title: 'x', routineId: 'r1' }, ctx)
  eq(S.sessionStatus(weekly).state, 'skipped', 'a weekly day whose routine week was skipped reads Skipped (every view)')
  eq(weekly.skipId, 's1', '…and carries the skip to undo')
  const open = planFacts({ date: '2026-10-08', taskId: 't1', taskStatus: 'open', taskRoutineId: 'r1' }, ctx)
  eq(S.sessionStatus(open).state, 'pending', 'an open task is not skipped by its routine\'s week')
  eq(planFacts({ date: '2026-10-11', taskId: 't1' }, ctx).taskStatus, 'open', 'a task with no status read yet counts as open')
  eq(planFacts({ date: '2026-10-11', taskId: 't1', taskStatus: 'open' }, { ...ctx, dayWorkoutId: 'w1' }).dayWorkoutId, null, 'a same-day workout is never handed to a plan with a task')
  eq(planFacts({ date: '2026-10-11', taskId: 't1', taskRoutineId: 'r9', routineId: 'r1' }, ctx).routineId, 'r9', 'the task\'s routine wins over a title match')
}

// ── The calendar pairs a plan with a task only through its task (141) ──
{
  const W = (id, routine_id, t) => ({ id, title: 'Lower B', routine_id, start_time: `2026-10-11T${t}:00` })
  const plan = (id, tb) => ({ id, title: 'Lower B', kind: 'block', timeBlock: { id, title: 'Lower B', date: '2026-10-11', start_time: '18:00:00', source_type: 'training_session', source_id: 'r1', ...tb } })
  const day = (plans, workouts) => matchDaySessions({ date: '2026-10-11', todayStr: '2026-10-12', plans, workouts, hasActivity: false })
  let d = day([plan('p1', { task_id: 't1', task_status: 'cancelled' })], [W('w1', 'r1', '18:05')])
  eq([d.sessions[0].plans.length, d.openPlans[0].status], [0, 'skipped'], 'a skipped plan is not covered by a freeform/any workout that day: it stays Skipped')
  d = day([plan('p1', { task_id: 't1', task_status: 'open', task_routine_id: 'r1' })], [W('w1', 'r1', '18:05')])
  eq([d.sessions[0].plans.length, d.openPlans[0].status], [0, 'pending'], 'an open task the database did not close stays open (the task row agrees)')
  d = day([plan('p1', { task_id: 't1', task_status: 'done', task_workout_id: 'w2' })], [W('w1', 'r1', '18:05'), W('w2', 'r1', '19:30')])
  eq(d.sessions.find(x => x.workout.id === 'w2').plans.map(p => p.id), ['p1'], 'a done plan pairs with the workout linked to its task')
  d = day([plan('p1', { task_id: 't1', task_status: 'done' })], [W('w1', null, '18:05')])
  eq(d.sessions[0].plans.map(p => p.id), ['p1'], 'a plan ticked done by hand may show the day\'s workout')
  d = day([plan('p1', {})], [W('w1', 'r1', '18:05')])
  eq(d.sessions[0].plans.map(p => p.id), ['p1'], 'a plan with no task is covered by its routine\'s workout, as before')
}

// ── 28.10.2026 audit: a skip after its week can't be undone (167) ──
{
  // Reopened after its week, the hourly job (training_weeks_close) skips it again
  // within the hour; Move plans that week's session on the new day instead.
  const skipped = (f) => S.sessionStatus({ taskStatus: 'cancelled', skipReason: 'Not done within 7 days', ...f })
  const over = skipped({ date: '2026-10-19', firstDate: '2026-10-19', today: '2026-10-26' })
  eq([over.state, over.weekOver], ['skipped', true], 'first day + 7 = today: its week is over')
  eq(S.sessionActions(over, { hasTask: true, weekly: false }), ['move', 'edit', 'delete'], 'no Undo skip after its week: Move, edit, delete')
  eq(S.sessionActions(over, { hasTask: true, weekly: true }), ['move', 'edit', 'delete'], '…a weekly day\'s task too')
  const inside = skipped({ date: '2026-10-19', firstDate: '2026-10-19', today: '2026-10-25', skipReason: 'Sick' })
  eq([inside.weekOver, S.sessionActions(inside, { hasTask: true, weekly: false })], [false, ['undoSkip', 'move', 'edit', 'delete']], 'inside its week: Undo skip stays')
  const moved = skipped({ date: '2026-10-24', firstDate: '2026-10-19', today: '2026-10-26', skipReason: 'Busy' })
  eq(moved.weekOver, true, 'moved inside its week and skipped: its week still ends 7 days after its FIRST day')
  eq(skipped({ date: '2026-10-19', today: '2026-10-26' }).weekOver, true, 'no first day read: its planned day stands in')
  eq(S.sessionStatus({ date: '2026-10-19', taskStatus: 'open', firstDate: '2026-10-19', today: '2026-10-30' }).weekOver, false, 'only a skip carries it')
  eq(S.sessionActions(S.sessionStatus({ date: '2026-10-05', skipped: true, skipReason: 'Travel', today: '2026-10-28' }), { hasTask: false, weekly: true }), ['undoSkip'],
    'a routine-week skip with no task (Missed sessions) is still undone by its id')
  eq([S.weekIsOver('2026-10-19', '2026-10-25'), S.weekIsOver('2026-10-19', '2026-10-26'), S.weekIsOver(null, '2026-12-01')], [false, true, false], 'weekIsOver: first day + 7')

  const fs = require('fs'), path = require('path')
  const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  eq(/onUndoSkip: weekIsOver\(task\.first_plan_date \?\? task\.due_date/.test(src('src/features/todo/hooks/useTaskRowActions.tsx')), true,
    'the task row: no Undo skip after its week (Move instead)')

  // Daily's training row hands its skip to Undo skip; an Undo with nothing to undo says so.
  eq(/<TrainingPlanMenu plan=\{plan\} status=\{status\} weekly=\{weekly\} skipId=\{facts\.skipId\} \/>/.test(src('src/features/daily/components/DayAgendaRows.tsx')), true,
    'Daily\'s training row passes the skip its facts found')
  eq(/if \(!s\.skipId\) throw new Error\(/.test(src('src/features/training/api/trainingPlanApi.ts')), true,
    'undoPlanSkip with neither a task nor a skip throws instead of reporting "Skip undone"')

  // "Plan it" for a picked day: Move of the open past plan starts on that day.
  eq(/toDate: opts\.date/.test(src('src/features/training/planTraining.ts')) && /useState\(toDate \?\? /.test(src('src/features/training/modals/TrainingPlanSheets.tsx')), true,
    '"Plan it" for a day moves the open session to that day, not today')
}

// ── This week (213 + the sessions proposal; owner, 27.11.2026: "Missed sessions, sessions I did but in different
//    days.. What I actually should do"; "One truth! … It has to stick to the real data!"; "It should be an option not
//    must"). Week Mon 23.11.2026 – Sun 29.11.2026; program order Upper A, Lower A, Upper B, Lower B (science.md S20–S29). ──
{
  const ORDER = ['ua', 'la', 'ub', 'lb']
  const TITLE = { ua: 'Upper A', la: 'Lower A', ub: 'Upper B', lb: 'Lower B' }
  const at = (today) => (r, date, f = {}, extra = {}) => ({
    key: `${r}@${date}`, title: TITLE[r], routineId: r, date, taskId: `t-${r}-${date}`,
    status: S.sessionStatus({ date, today, taskStatus: 'open', taskRoutineId: r, firstDate: date, ...f }), ...extra,
  })
  const week = (today, sessions, trainedToday = false) => S.planWeek({ sessions, order: ORDER, program: ORDER, today, monday: '2026-11-23', trainedToday })
  const marks = w => Object.fromEntries(w.sessions.map(x => [x.routineId, x.mark]))
  const byR = (w, r) => w.sessions.find(x => x.routineId === r)

  // The owner's case: Upper A done on another day (Wednesday, 2 days late), Lower A done 1 day late.
  {
    const s = at('2026-11-27')
    const w = week('2026-11-27', [
      s('ua', '2026-11-23', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-25' }),
      s('la', '2026-11-24', { taskStatus: 'done', taskWorkoutId: 'w2' }, { workoutDate: '2026-11-25' }),
      s('ub', '2026-11-26'), s('lb', '2026-11-28', {}, { taskId: null }),
    ])
    eq([byR(w, 'ua').mark, byR(w, 'ua').shift, S.weekSessionWord(byR(w, 'ua')), S.weekChipWord(byR(w, 'ua'))], ['done', 2, 'Done 25.11.2026 · 2 days late', '2d late'],
      "the owner's case: Upper A done on another day reads done, 2 days late — never missed")
    eq([byR(w, 'la').mark, S.weekChipWord(byR(w, 'la')), S.weekSessionWord(byR(w, 'la'))], ['done', '1d late', 'Done 25.11.2026 · 1 day late'],
      "the owner's case: Lower A done 1 day late reads done · 1d late")
    eq([w.next.routineId, w.next.date, byR(w, 'lb').mark, byR(w, 'lb').date], ['ub', '2026-11-26', 'open', '2026-11-28'],
      'Upper B (missed Thursday, still open) is next; every session keeps its stored day — nothing moves on screen')
    eq(S.todaysCall(w, '2026-11-27'), "Do Upper B next — it's still open until 02.12.2026.", "Today's call starts with a verb and reads the stored days")
    eq([w.offer.days, w.offer.anchor.routineId, w.offer.moving.map(m => m.routineId)], [1, 'ub', ['ub', 'lb']],
      'the move is offered, not made: Upper B and the rest one day later (lands today) — a weekly plan\'s day with no task yet too (the database splits it)')
    eq(S.shiftOfferWords(w.offer), { question: "Upper B wasn't done on Thu 26.11.2026 — move it and the rest one day later?", button: 'Move', tip: 'Move Upper B, Lower B one day later' },
      'the offer: a question and a 1-word button, the full words in its tooltip')
  }
  // A missed Lower A and today's Upper B: the missed one is next (S23), today's keeps its day.
  {
    const s = at('2026-11-26')
    const w = week('2026-11-26', [
      s('ua', '2026-11-23', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }),
      s('la', '2026-11-24'), s('ub', '2026-11-26'), s('lb', '2026-11-28'),
    ])
    eq(marks(w), { ua: 'done', la: 'next', ub: 'open', lb: 'open' }, 'a missed Lower A is next before today\'s Upper B')
    eq(byR(w, 'ua').shift, 0, 'done on its day: no shift')
    eq([w.offer.days, w.offer.moving.map(m => m.routineId)], [2, ['la', 'ub', 'lb']], 'Move: Lower A lands today, the rest two days later, the gaps kept')
  }
  // Today's session stays next all day, also after its time.
  {
    const s = at('2026-11-26')
    const w = week('2026-11-26', [s('ua', '2026-11-23', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }),
      s('la', '2026-11-24', { taskStatus: 'done', taskWorkoutId: 'w2' }, { workoutDate: '2026-11-24' }), s('ub', '2026-11-26', { startHHMM: '07:00', nowHHMM: '22:00' })])
    eq([w.next.routineId, w.offer], ['ub', null], "today's session stays next all day; nothing to offer")
    eq(S.todaysCall(w, '2026-11-26'), 'Do Upper B today.', '…and the call says so (its time is in the header under it)')
  }
  // Already trained today: a missed one is offered for tomorrow, never two on one day.
  {
    const s = at('2026-11-26')
    const w = week('2026-11-26', [s('la', '2026-11-24'), s('lb', '2026-11-28')], true)
    eq([w.offer.days, w.offer.moving.map(m => m.routineId)], [3, ['la', 'lb']], 'trained today: the missed Lower A is offered for tomorrow')
  }
  // A done session on the day one would land: no offer.
  {
    const s = at('2026-11-26')
    const w = week('2026-11-26', [s('la', '2026-11-25'), s('ub', '2026-11-26', { taskStatus: 'done', taskWorkoutId: 'w' }, { workoutDate: '2026-11-26' })])
    eq(w.offer, null, 'never two sessions on one day: no Move onto a day already done')
  }
  // A swap: Lower A done on Upper A's Monday (it completed Thursday's Lower A, 213); Upper A stays to do and is next.
  {
    const s = at('2026-11-24')
    const w = week('2026-11-24', [
      s('ua', '2026-11-23', {}, { insteadTitle: 'Lower A' }),
      s('la', '2026-11-26', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }),
      s('ub', '2026-11-27'), s('lb', '2026-11-29'),
    ])
    eq([byR(w, 'la').mark, S.weekChipWord(byR(w, 'la')), S.weekSessionWord(byR(w, 'la'))], ['done', '3d early', 'Done 23.11.2026 · 3 days early'],
      'the swapped-in Lower A reads done, 3 days early')
    eq([S.weekChipWord(byR(w, 'ua')), w.next.routineId], ['swapped', 'ua'], 'Upper A: "swapped", and next')
    eq(S.weekSessionWord(byR(w, 'ua')).includes('Did Lower A instead'), true, '…its words: "Did Lower A instead"')
  }
  // Done early today: Pull is offered.
  {
    const s = at('2026-11-23')
    const w = week('2026-11-23', [s('ua', '2026-11-24', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }), s('la', '2026-11-25'), s('ub', '2026-11-27')])
    eq([w.offer.days, w.offer.moving.map(m => m.routineId), S.shiftOfferWords(w.offer).button], [-1, ['la', 'ub'], 'Pull'],
      'done a day early: the rest are offered one day earlier ("Pull")')
    eq(S.shiftOfferWords(w.offer).question, 'Upper A done a day early — pull the rest one day earlier?', 'the Pull question')
    eq(S.shiftResultLine(['Lower A', 'Upper B'], -1), 'Moved Lower A, Upper B one day earlier', 'the result line, from what the database answered')
  }
  // Pull is offered while every session still lands today or later — also the day after the early workout.
  {
    const s = at('2026-11-24')
    const w = week('2026-11-24', [s('ua', '2026-11-25', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }), s('la', '2026-11-26'), s('ub', '2026-11-28')])
    eq([w.offer?.days, w.offer?.moving.map(m => m.routineId)], [-2, ['la', 'ub']], 'done 2 days early yesterday: Pull still offered (Lower A lands today)')
    const late = week('2026-11-25', [at('2026-11-25')('ua', '2026-11-25', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }), at('2026-11-25')('la', '2026-11-26')])
    eq(late.offer, null, 'no Pull once a session would land on a day already past')
  }
  // Pull counts the anchor: it goes to its workout's day — a session that isn't moving there means no offer.
  {
    const s = at('2026-11-23')
    const w = week('2026-11-23', [s('ua', '2026-11-24', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-23' }),
      s('lb', '2026-11-23', {}, { taskId: null, routineId: 'lb' }), s('la', '2026-11-26')])
    eq(w.offer?.days ?? null, null, 'Pull would put Upper A on a day Lower B still holds: no offer (never two on one day)')
  }
  // Never 7 or more days from a session's first day (167 would skip it there): no Move then.
  {
    const s = at('2026-11-27')
    const w = week('2026-11-27', [s('la', '2026-11-21', {}, {}), s('ub', '2026-11-23', { firstDate: '2026-11-22' }, { firstDate: '2026-11-22' })])
    eq(w.offer, null, 'a Move that would take Upper B 7 days from its first day is not offered')
  }
  // Skipped over: a later session of the week was done first — no Move then.
  {
    const s = at('2026-11-25')
    const w = week('2026-11-25', [s('ua', '2026-11-23'), s('la', '2026-11-24', { taskStatus: 'done', taskWorkoutId: 'w1' }, { workoutDate: '2026-11-24' }), s('ub', '2026-11-26')])
    eq([byR(w, 'ua').skippedOver, w.next.routineId, w.offer], [true, 'ua', null], 'a session passed over by a later one is "Skipped over" and next; no move offered (S21–S23)')
    eq(S.SESSION_TONE[byR(w, 'ua').status.state], 'neutral', 'never a warn or danger tone')
  }
  // Last week's sessions still in their week come along; a week that is over has no next.
  {
    const s = at('2026-11-24')
    const w = week('2026-11-24', [s('ub', '2026-11-19'), s('lb', '2026-11-21'), s('ua', '2026-11-23'), s('la', '2026-11-24')])
    eq(w.sessions.map(x => x.routineId), ['ub', 'lb', 'ua', 'la'], 'last week\'s sessions still in their week come first, as stored')
    const over = S.planWeek({ sessions: [at('2026-12-02')('ua', '2026-11-23')], order: ORDER, today: '2026-12-02', monday: '2026-11-23', trainedToday: false })
    eq([over.next, over.sessions[0].mark], [null, 'open'], 'a week that is over has no next')
    eq(S.todaysCall(S.planWeek({ sessions: [], order: ORDER, today: '2026-11-24', monday: '2026-11-23', trainedToday: false }), '2026-11-24'), null, 'no sessions, no call')
  }
  // Words and the break note.
  eq([S.doneWord(0), S.doneWord(1), S.doneWord(-2), S.doneWord(3, '2026-11-26')],
    ['Done', 'Done · 1 day late', 'Done · 2 days early', 'Done 26.11.2026 · 3 days late'], 'done words: late, early, with the day')
  eq(S.stillOpenLine('2026-12-03'), 'Still open — counts until 03.12.2026', 'still open says until when, DD.MM.YYYY')
  eq([S.gapNote(null), S.gapNote(14), S.gapNote(15), S.gapNote(28), S.gapNote(29)],
    [null, null, 'First 1–2 sessions: same weights, stop 2 reps earlier', 'First 1–2 sessions: same weights, stop 2 reps earlier', 'Comeback week: half the sets, a little lighter — losses come back within a few weeks'],
    'a break: none up to 14 days (S27), lighter for 15–28 (S28), a comeback week after 28 (S29)')
  eq([S.SESSION_TONE.missed, S.SESSION_TONE.pending], ['neutral', 'neutral'], 'missed or still open is never a warning')
  eq(S.EARLY_WINDOW_DAYS, 2, 'the early window is 213\'s (training_plan_candidates: p_day + 2)')
  const mig = require('fs').readFileSync(require('path').join(__dirname, '../supabase/migrations/213_training_sessions.sql'), 'utf8')
  eq(/c\.plan_day between p_day - 6 and p_day \+ 2/.test(mig) && /p_day <= coalesce\(c\.first_plan_date, c\.plan_day\) \+ 6/.test(mig), true,
    'the app\'s windows are the database\'s: 2 days early, 6 late, never past the session\'s week (213)')
  eq(/p_days < -6 or p_days > 14/.test(mig) && /v_end := d0 \+ 6/.test(mig), true, 'the offer\'s bounds are the move\'s (1–14 later, 1–6 earlier, the anchor\'s day and six after)')
}

// ── The Log's "Planned: Upper A · Mark done" (29.12.2026: offered on a Lower A workout, against 167 and 213) ──
{
  const fs = require('fs'), path = require('path')
  eq([S.mayCoverSession('la', 'ua'), S.mayCoverSession('ua', 'UA'), S.mayCoverSession(null, 'ua'), S.mayCoverSession('la', null)], [false, true, true, true],
    'a workout is offered for a planned session only where a routine is missing, or it is the session\'s own')
  const list = fs.readFileSync(path.join(__dirname, '../src/features/training/components/HevyWorkoutsList.tsx'), 'utf8')
  eq(/find\(t => mayCoverSession\(w\.routine_id, t\.hevy_routine_id/.test(list) && /matchedTask=\{taskFor\(workout\)\}/.test(list), true, 'the Log asks that rule')
  eq(/setPage\(to\); top\.current\?\.scrollIntoView/.test(list) && (list.match(/setPage\(/g) || []).length, 1, 'Next and Previous start the other page at its first workout')
  eq(/isError && workouts\.length === 0 \? \(\s*<FailedRead/.test(list), true, 'a failed read is never "No workouts yet"')
  const band = fs.readFileSync(path.join(__dirname, '../src/features/daily/components/summary/TrainingBand.tsx'), 'utf8')
  eq(/session \|\| open\?\.status === 'done' \? ' done'/.test(band), true, 'Personal\'s line says "done" for a session a workout on another day closed')
}

// ── Guard: one status, one writer (owner, 12.10.2026: "shared components and
//    hooks, so this can't come back") ──
{
  const fs = require('fs')
  const path = require('path')
  const files = []
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(ts|tsx)$/.test(e.name)) files.push(f) } }
  walk(path.join(__dirname, '..', 'src'))
  const rel = f => path.relative(path.join(__dirname, '..'), f).split(path.sep).join('/')
  const offenders = (re, allowed) => files.filter(f => !allowed.includes(rel(f)) && re.test(fs.readFileSync(f, 'utf8'))).map(rel)
  eq(offenders(/['"]Not logged yet['"]|['"]Missed['"]/, ['src/features/training/plan/sessionState.ts']), [],
    'a session\'s status words come only from plan/sessionState (no view computes its own)')
  eq(offenders(/from\(['"]training_skips['"]\)/, ['src/features/training/api/trainingSkipsApi.ts', 'src/features/training/api/trainingPlanApi.ts']), [],
    'only the two training APIs read or write training_skips')
}

console.log(`verify-training-session: ${n} checks passed`)
