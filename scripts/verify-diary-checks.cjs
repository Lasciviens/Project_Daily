#!/usr/bin/env node
/*
 * Verification — Personal → Diary's "Check your day" (src/features/diary/dayChecks.ts; owner, 11.12.2026: "if
 * something is missing are seems faulty it should ask me questions with easy, short, quick answers or if wanted
 * detailed ones"): each rule (C1–C7) with its threshold and the time it may ask from, a stored answer silences its
 * (day, check, subject) and nothing else, a check whose data answers it stops, no question older than 7 days or about
 * a day ahead, the typed notes. Then the card's source: each chip calls its feature's own hook, the sleep lengths
 * open Health's form and never save (owner, 12.12.2026: "No, open the form"), and Later stores nothing.
 * Runs the real module through sucrase under Europe/Oslo.
 *
 *   Run:  node scripts/verify-diary-checks.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const {
  dayChecks, isCheckDay, jobToMark, notesOn, workRepeatsOn, CHECK_SETTLE, SLEEP_ASK_FROM_MIN, FOOD_ASK_FROM_MIN,
} = require('../src/features/diary/dayChecks')
const { DIARY_CHECK_CODES, DIARY_CHECK_ANSWERS } = require('../src/features/diary/diaryCheckTypes')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
function ok(cond, name) { eq(!!cond, true, name) }

const TODAY = '2026-12-10' // a Thursday
const Y = '2026-12-09'
const WORK = '11111111-2222-4333-8444-555555555555'
const SUPP = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const TASK = '99999999-8888-4777-8666-555555555555'

const eaten = [{ source: 'log', meal_slot: 'breakfast', logEntry: { supplement_schedule_id: null } }]
const night = (date, total) => ({ date, total })
const sleepOf = (nights, extra = {}) => ({ nights, manual: new Set(), confirmed: new Set(), incomplete: [], ...extra })
const workRepeat = (extra = {}) => ({
  id: WORK, title: 'Job Power', category: 'work', is_job: true, days_of_week: [1, 2, 3, 4, 5],
  start_time: '08:00:00', end_time: '16:00:00', effective_from: '2026-01-01', except_dates: [], ...extra,
})
// Every kind answered and quiet: each case below changes one thing.
const quiet = (day, extra = {}) => ({
  day, today: TODAY, nowMin: 23 * 60, answers: [],
  sleep: sleepOf([night(day, 7.5)]),
  work: { repeats: [], tasks: new Map() },
  training: [], doses: [], food: eaten,
  ...extra,
})
const codes = f => dayChecks(f).map(c => c.code)
const only = (f, code) => dayChecks(f).filter(c => c.code === code)

console.log('Which days ask')
eq(isCheckDay(TODAY, TODAY), true, 'today asks')
eq(isCheckDay('2026-12-03', TODAY), true, 'today − 7 asks')
eq(isCheckDay('2026-12-02', TODAY), false, 'today − 8 never asks (a record)')
eq(isCheckDay('2026-12-11', TODAY), false, 'a day ahead never asks')
eq(codes(quiet(Y)), [], 'a day whose data answers everything asks nothing (no card)')
eq(codes({ ...quiet('2026-12-02'), sleep: sleepOf([]), food: [] }), [], 'no question older than 7 days, whatever is missing')
eq(codes({ ...quiet('2026-12-11'), sleep: sleepOf([]), food: [] }), [], 'no question about a day ahead')

console.log('C1 sleep_missing — no night filed under the wake day')
eq(codes({ ...quiet(Y), sleep: sleepOf([night('2026-12-08', 7)]) }), ['sleep_missing'], 'a past day with no night asks (another day\'s night never counts)')
eq(only({ ...quiet(Y), sleep: sleepOf([]) }, 'sleep_missing')[0].question, 'No sleep recorded that night?', 'its words: Health\'s own (nightMissingText) + "?"')
eq(only({ ...quiet(TODAY), sleep: sleepOf([]), nowMin: SLEEP_ASK_FROM_MIN }, 'sleep_missing')[0].question, 'No sleep recorded last night?', 'today: "last night", from 12:00')
eq(codes({ ...quiet(TODAY), sleep: sleepOf([]), nowMin: SLEEP_ASK_FROM_MIN - 1 }), [], 'today before 12:00 never asks (the catch-up has not run)')
eq(codes({ ...quiet(Y), sleep: null }), [], 'a sleep read that has not answered asks nothing')
eq(codes({ ...quiet(Y), sleep: sleepOf([]), answers: [{ day: Y, check_code: 'sleep_missing', subject: '' }] }), [], 'a stored answer silences it')
eq(codes({ ...quiet(Y), sleep: sleepOf([]), answers: [{ day: '2026-12-08', check_code: 'sleep_missing', subject: '' }] }), ['sleep_missing'], 'another day\'s answer does not')
eq(codes({ ...quiet(Y), sleep: sleepOf([]), answers: [{ day: Y, check_code: 'sleep_odd', subject: '' }] }), ['sleep_missing'], 'another check\'s answer does not')

console.log('C2 sleep_cut — Health\'s incomplete-night rule')
const cut = { date: Y, startClock: '04:54', typicalStartClock: '23:30', lateByMin: 324, total: 3.2, usualTotal: 7.4 }
const c2 = only({ ...quiet(Y), sleep: sleepOf([night(Y, 3.2)], { incomplete: [cut] }) }, 'sleep_cut')
eq(c2.map(c => c.question), ['Asleep 04:54 (usual 23:30) — complete?'], 'a flagged night asks, with its start and the usual, in one short line')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 3.2)], { incomplete: [cut] }) }), ['sleep_cut'], 'a flagged night is not also asked as short (C3)')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 3.2)], { incomplete: [{ ...cut, date: '2026-12-08' }] }) }), ['sleep_odd'], 'another night\'s flag is not this night\'s')

console.log('C3 sleep_odd — under 5 h or over 11 h')
eq(only({ ...quiet(Y), sleep: sleepOf([night(Y, 4 + 10 / 60)]) }, 'sleep_odd').map(c => c.question), ['Slept 4h 10m that night — right?'], 'under 5 h asks, in Health\'s own words')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 5)]) }), [], 'exactly 5 h does not')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 11)]) }), [], 'exactly 11 h does not')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 11.5)]) }), ['sleep_odd'], 'over 11 h asks')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 4)], { manual: new Set([Y]) }) }), [], 'a night entered by hand is never asked')
eq(codes({ ...quiet(Y), sleep: sleepOf([night(Y, 4)], { confirmed: new Set([Y]) }) }), [], 'a night confirmed complete is never asked')
eq(codes({ ...quiet(TODAY), sleep: sleepOf([night(TODAY, 4)]), nowMin: 7 * 60 }), ['sleep_odd'], 'today\'s short night asks as soon as it is there')

console.log('C4a work_where / C4b work_times — a Work repeat\'s day and its log')
const work = (task, extra = {}) => ({ repeats: [workRepeat(extra)], tasks: new Map([[WORK, task]]) })
eq(only({ ...quiet(Y), work: work(null) }, 'work_where').map(c => [c.subject, c.question]), [[WORK, 'Work day (Job Power): where?']], 'a work day with no log asks where (subject: the repeat)')
eq(codes({ ...quiet('2026-12-06'), work: work(null) }), [], 'a day the repeat does not occur on (Sunday) asks nothing')
eq(codes({ ...quiet(Y), work: work(null, { category: 'daily' }) }), [], 'a repeat that is not Work asks nothing')
eq(codes({ ...quiet(Y), work: work(null, { except_dates: [Y] }) }), [], 'a day left out of the repeat asks nothing (occursOn)')
eq(codes({ ...quiet(Y), work: { repeats: [workRepeat()], tasks: new Map() } }), [], 'a day whose task read has not answered asks nothing')
eq(codes({ ...quiet(Y), work: work({ status: 'cancelled', closed_reason: null, details: null }) }), [], 'On leave / skipped: asks nothing')
eq(codes({ ...quiet(Y), work: work({ status: 'cancelled', closed_reason: 'missed', details: null }) }), ['work_where'], 'a missed day (passed unticked) still asks')
eq(codes({ ...quiet(Y), work: work({ status: 'done', details: { category: 'work', where: 'office', in: '08:12', out: '16:05' } }) }), [], 'a full log asks nothing')
const c4b = only({ ...quiet(Y), work: work({ status: 'done', details: { category: 'work', where: 'office' } }) }, 'work_times')
eq(c4b.map(c => [c.question, c.planned]), [['Work day (Job Power): in and out?', { in: '08:00', out: '16:00' }]], 'where known → asks in and out, "as planned" is the repeat\'s own start and end')
eq(only({ ...quiet(Y), work: work({ status: 'done', details: { category: 'work', where: 'home', in: '08:12' } }) }, 'work_times').map(c => [c.question, c.planned]),
  [['Work day (Job Power): out?', { in: '08:12', out: '16:00' }]], 'a logged in is kept; only out is asked and planned')
eq(codes({ ...quiet(Y), work: work(null), answers: [{ day: Y, check_code: 'work_where', subject: WORK }] }), ['work_times'], 'C4b asks once C4a is answered')
eq(codes({ ...quiet(Y), work: work(null), answers: [{ day: Y, check_code: 'work_where', subject: WORK }, { day: Y, check_code: 'work_times', subject: WORK }] }), [], 'both answered: nothing')
eq(only({ ...quiet(Y), work: work({ status: 'open', details: { category: 'work', where: 'home' } }, { start_time: null, end_time: null }) }, 'work_times').map(c => c.planned), [null], 'a repeat with no time offers no planned times')
eq(codes({ ...quiet(TODAY), work: work(null), nowMin: 16 * 60 + 29 }), [], 'today: not before the planned end + 30 min')
eq(codes({ ...quiet(TODAY), work: work(null), nowMin: 16 * 60 + 30 }), ['work_where'], 'today: from the planned end + 30 min')
eq(codes({ ...quiet(TODAY), work: work(null, { start_time: null, end_time: null }) }), [], 'today, a repeat with no time: only from the next day')
eq(workRepeatsOn([workRepeat(), workRepeat({ id: 'x', category: 'training' })], Y).map(r => r.id), [WORK], 'workRepeatsOn: the job, on a day it occurs')
// The job only (225; owner, 12.12.2026: "So just this one spesfic task should be like this not other work tasks").
eq(workRepeatsOn([workRepeat({ is_job: false }), workRepeat({ id: 'x', title: 'Stand-up', is_job: false })], Y), [], 'no job marked: no work day is asked about')
eq(workRepeatsOn([workRepeat({ id: 'x', title: 'Stand-up', is_job: false }), workRepeat()], Y).map(r => r.id), [WORK], 'another Work repeat is never asked about')
eq(codes({ ...quiet(Y), work: { repeats: [workRepeat({ is_job: false })], tasks: new Map([[WORK, null]]) } }), [], '…and with none marked, nothing about where, in or out')
eq(jobToMark([workRepeat({ is_job: false }), workRepeat({ id: 'early', start_time: '07:00:00', is_job: false })])?.id, 'early', '"Mark your job" opens the earliest Work repeat while none is the job')
eq([jobToMark([workRepeat()]), jobToMark([workRepeat({ category: 'daily', is_job: false })]), jobToMark([])], [null, null, null], '…never once one is, nor with no Work repeat')

console.log('C5 training_open — a past session still missed or pending')
const session = (status, subject = TASK) => ({ subject, title: 'Lower A', status, ref: {}, more: { kind: 'training-session', taskId: subject } })
eq(only({ ...quiet(Y), training: [session('missed')] }, 'training_open').map(c => [c.subject, c.question]), [[TASK, 'Lower A: no workout logged — did you train?']], 'missed asks (subject: its task); the card\'s day is its header\'s')
eq(codes({ ...quiet(Y), training: [session('pending')] }), ['training_open'], 'pending asks')
eq(codes({ ...quiet(Y), training: [session('done'), session('skipped')] }), [], 'done and skipped never ask')
eq(codes({ ...quiet(TODAY), training: [session('missed')] }), [], 'today never asks (the Today tab\'s job)')
eq(codes({ ...quiet(Y), training: [session('missed', 'not-a-uuid')] }), [], 'a subject that is not an id is never stored or asked')
eq(codes({ ...quiet(Y), training: [session('missed')], answers: [{ day: Y, check_code: 'training_open', subject: TASK }] }), [], 'a stored answer silences that session')

console.log('C6 dose_open — yesterday\'s and the day before\'s unmarked doses')
const dose = (date, status, time = '08:00') => ({ key: `${SUPP}|${date}|${time}`, scheduleId: SUPP, title: 'Creatine', date, time, status })
eq(only({ ...quiet(Y), doses: [dose(Y, 'missed')] }, 'dose_open').map(c => [c.subject, c.question]), [[`${SUPP}|08:00`, 'Creatine 08:00 missed — taken?']], 'yesterday\'s missed dose asks (subject: schedule|HH:MM)')
eq(codes({ ...quiet('2026-12-08'), doses: [dose('2026-12-08', 'missed')] }), ['dose_open'], 'the day before yesterday asks')
eq(codes({ ...quiet('2026-12-07'), doses: [dose('2026-12-07', 'missed')] }), [], 'three days back does not')
eq(codes({ ...quiet(TODAY), doses: [dose(TODAY, 'due')] }), [], 'today never asks (the reminders\' job)')
eq(codes({ ...quiet(Y), doses: [dose(Y, 'taken'), dose(Y, 'skipped', '20:00')] }), [], 'taken and skipped never ask')
eq(only({ ...quiet(Y), doses: [dose(Y, 'missed'), dose(Y, 'missed', '20:00')], answers: [{ day: Y, check_code: 'dose_open', subject: `${SUPP}|08:00` }] }, 'dose_open').map(c => c.question), ['Creatine 20:00 missed — taken?'], 'an answer silences only its own dose time')
const three = only({ ...quiet(Y), doses: [dose(Y, 'missed'), dose(Y, 'missed', '13:00'), dose(Y, 'missed', '20:00'), dose(Y, 'taken', '22:00')] }, 'dose_open')
eq(three.map(c => [c.subject, c.question, c.doses.length]), [['', '3 doses missed — taken?', 3]], 'several doses: one row for the day, "3 doses missed — taken?" (subject \'\': a note is about them all)')
eq(codes({ ...quiet(Y), doses: [dose(Y, 'missed'), dose(Y, 'missed', '20:00')], answers: [{ day: Y, check_code: 'dose_open', subject: '' }] }), [], '…its answer silences the day\'s row')
eq(codes({ ...quiet(Y), doses: [dose(Y, 'missed'), dose(Y, 'taken', '20:00')], answers: [{ day: Y, check_code: 'dose_open', subject: '' }] }), [], '…and the one dose left after the others were marked (the day\'s answer covers it)')

console.log('C7 food_none — nothing eaten logged')
eq(only({ ...quiet(Y), food: [] }, 'food_none').map(c => c.question), ['Nothing eaten logged — did you eat?'], 'nothing logged asks')
eq(codes({ ...quiet(Y), food: [{ source: 'plan', meal_slot: 'dinner' }] }), ['food_none'], 'a planned meal is not eaten')
eq(codes({ ...quiet(Y), food: [{ source: 'log', meal_slot: 'supplement' }, { source: 'log', meal_slot: 'snack', logEntry: { supplement_schedule_id: SUPP } }] }), ['food_none'], 'a dose\'s line and the supplement meal are not food')
eq(codes({ ...quiet(Y), food: null }), [], 'a food read that has not answered asks nothing')
eq(codes({ ...quiet(TODAY), food: [], nowMin: FOOD_ASK_FROM_MIN - 1 }), [], 'today before 20:00 never asks')
eq(codes({ ...quiet(TODAY), food: [], nowMin: FOOD_ASK_FROM_MIN }), ['food_none'], 'today from 20:00 asks')

console.log('Order, keys, notes')
const many = dayChecks({ ...quiet(Y), sleep: sleepOf([]), food: [], work: work(null), training: [session('missed')], doses: [dose(Y, 'missed')] })
eq(many.map(c => c.code), ['sleep_missing', 'work_where', 'training_open', 'dose_open', 'food_none'], 'questions come in the contract\'s order')
eq(many.map(c => c.key)[0], `${Y}|sleep_missing|`, 'key = day|code|subject')
eq([...new Set(many.map(c => c.key))].length, many.length, 'every key is unique')
ok(DIARY_CHECK_CODES.every(c => DIARY_CHECK_ANSWERS.includes(CHECK_SETTLE[c])), 'every check\'s note answer is one the database takes')
eq(notesOn([
  { id: '1', day: Y, note: 'At a friend\'s, no watch' },
  { id: '2', day: Y, note: null },
  { id: '3', day: Y, note: '   ' },
  { id: '4', day: '2026-12-08', note: 'other day' },
], Y).map(n => n.id), ['1'], 'notes: the day\'s rows with words only')

console.log('The card: each answer is its feature\'s own action')
const card = fs.readFileSync(path.join(__dirname, '../src/features/diary/components/DiaryChecksCard.tsx'), 'utf8')
const caseOf = code => {
  const i = card.indexOf(`case '${code}'`)
  const next = card.slice(i + 6).search(/\n {4}case '|\n {2}\}\n\}/)
  return i < 0 ? '' : card.slice(i, i + 6 + next)
}
for (const hook of ['useAnswerDiaryCheck', 'useConfirmSleepNight', 'useSetWorkDayLog', 'useTrainingPlanActions', 'useTakeDoses', 'useSkipDose', 'useEntityModal']) {
  ok(new RegExp(`\\b${hook}\\(\\)`).test(card), `the card calls ${hook}()`)
}
ok(!/useAddManualSleep|addManualSleep/.test(card), 'no sleep length is saved from the card (owner, 12.12.2026: "No, open the form")')
ok(/sleepPage\(h\)/.test(caseOf('sleep_missing')) && /addNight=/.test(card), '6 h / 7 h / 8 h open Health\'s Add night with that length')
ok(/'not_tracked'/.test(caseOf('sleep_missing')), 'C1 Not tracked stores not_tracked')
ok(/confirm\.mutate/.test(caseOf('sleep_cut')), 'C2 It\'s complete → useConfirmSleepNight')
ok(/'fine'/.test(caseOf('sleep_odd')), 'C3 Right stores fine')
ok(/JOB_ANSWERS\.map\([\s\S]*WORK_WHERE_LABEL\[answer\][\s\S]*answer === 'leave'[\s\S]*kind: 'job-day'[^\n]*leave: true[\s\S]*jobDay\.mutate\(\{[^}]*answer \}\)/.test(caseOf('work_times')) && !/workLog\.mutate\([^)]*where/.test(card),
  'C4a: the job day\'s one list (Home / Office / On leave) — Home and Office tick and set Where through useAnswerJobDay, On leave opens the question on its reason; the work log only for the times')
ok(/<MarkJobRow/.test(card) && /kind: 'schedule-block', id: repeat\.id, startScope: 'all'/.test(card), '"Mark your job" opens the item screen on All days (My job)')
ok(/training\.markDone[\s\S]*training\.openSkip[\s\S]*training\.openMove/.test(caseOf('training_open')), 'C5 Did it / Skipped / Moved → the session\'s own actions')
ok(/take\.mutate[\s\S]*skipDose\.mutate[\s\S]*label: 'All taken'[^\n]*take\.mutate\(\{ doses \}\)[\s\S]*label: 'All skipped'[^\n]*skipDose\.mutate\(doses\)[\s\S]*kind: 'supplement-dose', date: doses\[0\]\.date \}/.test(caseOf('dose_open')),
  'C6 Taken / Skipped, or All taken / All skipped for several → the doses\' own hooks; each dose through More (the day\'s dose sheet)')
ok(/kind: 'food-log'/.test(caseOf('food_none')) && /'not_tracked'/.test(caseOf('food_none')), 'C7 Log food → Food\'s sheet, Not tracked stores not_tracked')
ok(/onLater=\{\(\) => setLater\(/.test(card) && !/onLater[^\n]*answer/.test(card), 'Later only hides the row for this visit (never stored)')
const labels = [...card.matchAll(/label: '([^']+)'/g)].map(m => m[1])
ok(labels.length > 10 && labels.every(l => l.split(/\s+/).length <= 2), 'every chip is 1–2 words (the rest is its tip)')

const every = dayChecks({ ...quiet(Y), sleep: sleepOf([]), food: [], work: work(null), training: [session('missed')], doses: [dose(Y, 'missed'), dose(Y, 'missed', '20:00')] })
ok(every.length >= 5 && every.every(c => c.question.endsWith('?')), 'every line is a question (it ends with "?")')
ok(/<CheckMenu entries=\{\[/.test(card) && /label: 'Open'/.test(card) && /label: 'Note'/.test(card) && !/label: 'Later'/.test(card)
    && /<LaterButton onLater=\{onLater\} \/>/.test(card) && /<IconButton size="sm" label="Later — ask again on the next visit"/.test(card),
  'each row: ⋯ holds Open and Note; Later stays one tap (its clock and tip)')
ok(/if \(entries\.length === 1\) \{[\s\S]{0,120}<IconButton size="sm" label=\{e\.tip\}/.test(card), 'a ⋯ with one entry is that entry\'s own icon button, no menu')
ok(/Which repeat is your job\?/.test(card), 'the job row asks "Which repeat is your job?"')
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
