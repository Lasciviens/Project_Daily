#!/usr/bin/env node
/*
 * Verification — the job day's question on tick (migration 225; owner, 12.12.2026: "when I comple Job Power task(i dont
 * know how you identify that task as my job?) it should ask me if I was home or office and 3d option is on leave (when
 * choosed ask why -optional)"; "Not all work tasks are same.. This one is the one that represent my physical working
 * env. So just this one spesfic task should be like this not other work tasks. And lastly mark it skipped"). Runs the
 * real modules:
 *   1. which repeat is the job, and which tick asks (the job's day with no Where only);
 *   2. what an answer writes (Where; In and Out kept; On leave's reason only beside leave) and says, and its Undo;
 *   3. the browser's copy of 225's rule, the row's pill and the Diary's work row and its check C4;
 *   4. every way in: Daily's repeat row and every task row through useTaskActions ask first; the Diary's On leave opens
 *      the same question; the answer is one action (useRepeatDay's send + the work log's write) with one Undo; the
 *      item screen's My job switch only on a saved Work repeat's All days.
 *
 *   Run:  node scripts/verify-job-day.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const REPO = path.join(__dirname, '..')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓', name) } else { failed++; console.log('  ✗', name, detail === undefined ? '' : JSON.stringify(detail)) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const src = p => fs.readFileSync(path.join(REPO, p), 'utf8')

const J = require('../src/features/items/jobDay')
const D = require('../src/features/items/categoryDetails')
const L = require('../src/features/items/workLog')
const C = require('../src/features/diary/dayChecks')
const T = require('../src/features/diary/diaryTimeline')
const F = require('../src/shared/components/plan-modal/planForm')

const JOB = '11111111-2222-4333-8444-555555555555'
const STANDUP = '22222222-2222-4333-8444-555555555555'
const repeats = [
  { id: STANDUP, title: 'Standup', category: 'work', is_job: false },
  { id: JOB, title: 'Job Power', category: 'work', is_job: true },
  { id: 'walk', title: 'Morning walk', category: 'daily', is_job: false },
]

console.log('\n== 1. The job, and which tick asks ==')
check('the job is the Work repeat marked My job', J.jobPlanId(repeats) === JOB)
check('none marked (or not read yet) → no job: nothing asks', J.jobPlanId(repeats.map(r => ({ ...r, is_job: false }))) === null && J.jobPlanId(undefined) === null)
check('a mark on a repeat that is not Work is no job (225 takes it off too)', J.jobPlanId([{ id: 'walk', category: 'daily', is_job: true }]) === null)
check('ticking the job\'s day with no log asks', J.asksJobDay({ scheduleBlockId: JOB, jobId: JOB, details: null }))
check('…with In or Out but no Where it asks too', J.asksJobDay({ scheduleBlockId: JOB, jobId: JOB, details: { in: '08:12' } }))
check('the job\'s day already answered (Office from a trip, Home, On leave) ticks with no question',
  !J.asksJobDay({ scheduleBlockId: JOB, jobId: JOB, details: { where: 'office', in: '08:12' } })
  && !J.asksJobDay({ scheduleBlockId: JOB, jobId: JOB, details: { where: 'home' } })
  && !J.asksJobDay({ scheduleBlockId: JOB, jobId: JOB, details: { where: 'leave' } }))
check('another Work repeat ("not other work tasks") and a plain task never ask',
  !J.asksJobDay({ scheduleBlockId: STANDUP, jobId: JOB, details: null }) && !J.asksJobDay({ scheduleBlockId: null, jobId: JOB, details: null })
  && !J.asksJobDay({ scheduleBlockId: JOB, jobId: null, details: null }))

console.log('\n== 2. What an answer writes and says ==')
// What an answer writes (Where, In and Out kept, the reason only beside leave) and its Undo are the database's now —
// 227's app_job_day_answer / app_job_day_undo, verify-db-job-day's B and U.
check('a reason over 100 characters or with an invisible character can\'t be saved; none is fine',
  J.jobReasonProblem('a'.repeat(101)) !== null && J.jobReasonProblem('Vac​ation') !== null && J.jobReasonProblem('') === null
  && J.jobReasonProblem('Sick') === null && J.jobReasonProblem('a'.repeat(100)) === null)
check('the toast: "Job Power: Office", "Job Power skipped: on leave"; another day names it',
  J.jobDayMessage({ title: 'Job Power', date: '2026-12-12', answer: 'office' }, '2026-12-12') === 'Job Power: Office'
  && J.jobDayMessage({ title: 'Job Power', date: '2026-12-12', answer: 'leave' }, '2026-12-12') === 'Job Power skipped: on leave'
  && J.jobDayMessage({ title: 'Job Power', date: '2026-12-09', answer: 'home' }, '2026-12-12') === 'Job Power 09.12.2026: Home')

console.log('\n== 3. The rule\'s browser copy, the pill, the Diary ==')
check('Where is home, office or leave (225); the places stay home and office (222)',
  same([...D.WORK_WHERE], ['home', 'office', 'leave']) && same([...D.WORK_PLACES], ['home', 'office']) && D.DETAIL_LIMITS.why === 100)
check('cleanDetails keeps a reason only beside leave, cleaned and at most 100 characters',
  same(D.cleanDetails({ where: 'leave', why: 'Vacation' }), { where: 'leave', why: 'Vacation' })
  && same(D.cleanDetails({ where: 'home', why: 'Vacation' }), { where: 'home' })
  && same(D.cleanDetails({ why: 'Vacation' }), {})
  && same(D.cleanDetails({ where: 'leave', why: 'a'.repeat(101) }), { where: 'leave' })
  && same(D.cleanDetails({ category: 'media', type: 'movie', where: 'leave', why: 'x' }), { category: 'media', type: 'movie' }))
check('the pill\'s line: "On leave · Vacation", "On leave"; the times of a leave day aren\'t said',
  L.workLogLine(L.workLogOf({ where: 'leave', why: 'Vacation' })) === 'On leave · Vacation'
  && L.workLogLine(L.workLogOf({ where: 'leave', in: '08:00' })) === 'On leave'
  && L.workLogText(L.workLogOf({ where: 'leave', why: 'Sick' })) === 'On leave: Sick'
  && L.workLogLine(L.workLogOf({ where: 'office', in: '08:12', out: '16:05' })) === 'Office · 08:12–16:05')
const pill = src('src/features/items/components/WorkLogPill.tsx')
check('the pill cuts a long reason with Truncate (never a bare truncate), a leave icon', /<Truncate/.test(pill) && /CalendarOff/.test(pill) && !/\btruncate\b/.test(pill))
const row = src('src/features/daily/components/DayAgendaRows.tsx')
check('Daily\'s repeat row: a day skipped On leave reads its pill, not "Skipped"',
  /where === 'leave' \? null : <TonePill tone="neutral">Skipped<\/TonePill>/.test(row) && /<WorkLogPill details=\{row\.task\?\.details\}/.test(row))

const dayOf = '2026-12-09' // a Wednesday
const plan = { id: JOB, title: 'Job Power', category: 'work', is_job: true, start_time: '08:00:00', days_of_week: [1, 2, 3, 4, 5], effective_from: '2026-01-01' }
const base = { day: dayOf, today: '2026-12-12', meals: [], workouts: [], watches: [], reading: [], bookTitles: new Map(), tasksDone: [], planned: [], lastPlayed: null }
const leaveDay = { id: 'lt', title: 'Job Power', completed_at: '2026-12-09T22:59:00Z', status: 'cancelled', closed_reason: null, schedule_block_id: JOB, occurrence_date: dayOf, details: { where: 'leave', why: 'Vacation' } }
const diary = T.buildDiary({ ...base, repeats: [plan], repeatDays: [leaveDay], tasksClosed: [leaveDay] })
check('the Diary\'s work row: "Work · On leave", the reason beside it, and no second Skipped row',
  same(diary.map(x => `${x.kind}|${x.title}|${x.detail}`), ['work|Work · On leave|Vacation']), diary.map(x => `${x.kind}|${x.title}|${x.detail}`))
const split = T.buildDiary({ ...base, repeats: [{ ...plan, except_dates: [dayOf] }], repeatDays: [leaveDay], tasksClosed: [leaveDay] })
check('…also when the day left the repeat (skipped on its day: 142\'s split, an EXDATE)', same(split.map(x => x.title), ['Work · On leave']), split.map(x => x.title))
const plainSkip = { ...leaveDay, details: null }
check('a day skipped any other way is still no row (as before)', same(T.buildDiary({ ...base, repeats: [plan], repeatDays: [plainSkip], tasksClosed: [plainSkip] }), []))

const quiet = (extra = {}) => ({
  day: dayOf, today: '2026-12-12', nowMin: 23 * 60, answers: [], sleep: null, training: [], doses: [], food: null, ...extra,
})
const wr = (id, title, extra = {}) => ({ id, title, category: 'work', days_of_week: [1, 2, 3, 4, 5], start_time: '08:00:00', end_time: '16:00:00', effective_from: '2026-01-01', except_dates: [], ...extra })
const both = [wr(STANDUP, 'Standup', { start_time: '07:00:00', end_time: '07:15:00' }), wr(JOB, 'Job Power', { is_job: true })]
check('Check your day asks about the job alone when one is marked ("not other work tasks")',
  same(C.workRepeatsOn(both, dayOf).map(r => r.id), [JOB]))
check('…and about no work day when none is marked ("Mark your job" instead)',
  same(C.workRepeatsOn(both.map(r => ({ ...r, is_job: false })), dayOf), []) && C.jobToMark(both.map(r => ({ ...r, is_job: false })))?.id === STANDUP)
const asked = C.dayChecks(quiet({ work: { repeats: both, tasks: new Map([[JOB, null]]) } }))
check('…its question names the job', same(asked.map(c => c.question), ['Work day (Job Power): where?']), asked.map(c => c.question))
const onLeaveOpen = C.dayChecks(quiet({ work: { repeats: both, tasks: new Map([[JOB, { status: 'open', details: { where: 'leave' } }]]) } }))
check('a day that says On leave asks no times', same(onLeaveOpen, []), onLeaveOpen.map(c => c.code))

console.log('\n== 4. Every way in ==')
const actions = src('src/features/todo/hooks/useTaskActions.ts')
const setDone = actions.slice(actions.indexOf('function setDone('), actions.indexOf('function cancel('))
check('every task row (Today, Tasks, Work\'s board and list, projects, Home) ticks through useTaskActions.setDone — it asks first, then ticks as before',
  /askJob\(\{ \.\.\.day, title: task\.title, details: task\.details, taskId: task\.id \},\s*\(\) => \{ void quietly\(repeatDay\.mutateAsync\(\{ \.\.\.day, action: 'done'/.test(setDone)
  && setDone.indexOf('askJob(') < setDone.indexOf("repeatDay.mutateAsync({ ...day, action: done ? 'done' : 'undo'"))
const act = row.slice(row.indexOf('const act = (action: RepeatDayAction)'), row.indexOf('const importSend = useImportSend()', row.indexOf('const act = (action: RepeatDayAction)')))
check('Daily\'s repeat row (Today\'s Day plan, the month\'s picked day, Home\'s day card) asks first on a tick',
  /if \(action === 'done' && askJob\(\{[^}]*\}, send\)\) return\s*send\(\)/.test(act))
const q = src('src/features/items/useJobDayQuestion.ts')
check('a tick before the repeats have answered waits for them, then asks or ticks — never ticks the job unasked',
  /if \(loaded\)/.test(q) && /qc\.fetchQuery\(scheduleBlocksQuery\(\)\)\.then\(\s*data => \(asksJobDay\([^)]*jobPlanId\(data\)[^)]*\) \? open\(\) : tick\(\)\)/.test(q) && /return true\s*\}, \[/.test(q))
check('both render the one question: useJobDayQuestion opens the job-day popup',
  /useJobDayQuestion\(\)/.test(row) && /useJobDayQuestion\(\)/.test(actions)
  && /modal\.open\(\{ kind: 'job-day'/.test(src('src/features/items/useJobDayQuestion.ts')))
// No other way ticks a repeat's day in the browser.
const files = []
const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name)) files.push(p) } }
walk(path.join(REPO, 'src'))
const tickers = files.filter(f => /repeatDay\.mutate(Async)?\(\{[^}]*\baction(?!: '(skip|undo)')/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f)).sort()
check('no other screen ticks a repeat\'s day (only the two that ask)',
  same(tickers, ['src/features/daily/components/DayAgendaRows.tsx', 'src/features/todo/hooks/useTaskActions.ts']), tickers)
const hook = src('src/features/items/useJobDay.ts')
check('the answer is ONE transaction (227\'s app_job_day_answer — never a tick and a details write apart); a past day\'s tick is dated to that day (owner, 14.12.2026: "on that day"), today\'s counts as now',
  /answerJobDay\(\{ scheduleBlockId, date, answer, why: answer === 'leave' \? why : undefined, doneOn: jobDoneOn\(answer, date, todayStr\(\)\) \}\)/.test(hook)
  && J.jobDoneOn('office', '2026-12-09', '2026-12-14') === '2026-12-09' && J.jobDoneOn('home', '2026-12-14', '2026-12-14') === null
  && J.jobDoneOn('leave', '2026-12-09', '2026-12-14') === null
  && /rpc\('app_job_day_answer'/.test(src('src/features/items/workLogApi.ts')) && !/saveRepeatDayDetails|sendRepeatDay/.test(hook))
check('…said once with Undo, which puts back exactly what the day was (app_job_day_undo: status, marker, done date, details)',
  /toast\.undo\(jobDayMessage\(/.test(hook) && /undo\.mutateAsync\(\{ scheduleBlockId: v\.scheduleBlockId, date: v\.date, title: v\.title, before: r\.before, after: r\.after \}\)/.test(hook)
  && /rpc\('app_job_day_undo'/.test(src('src/features/items/workLogApi.ts')))
check('the On leave reason is never logged (every write that carries a day\'s details)',
  (hook.match(/logPayload: false/g) || []).length >= 2
  && (src('src/features/items/useWorkLog.ts').match(/logPayload: false/g) || []).length >= 3
  && /action: 'save_item',[\s\S]{0,200}logPayload: false/.test(src('src/features/items/useItems.ts')))
const modal = src('src/features/items/components/JobDayModal.tsx')
check('the popup is a ModalShell with Home, Office and On leave; Cancel answers nothing (it only asks when a Why? is typed)',
  /<ModalShell/.test(modal) && /JOB_ANSWERS\.map\(value => \(\{ value, label: WORK_WHERE_LABEL\[value\], tip: JOB_ANSWER_TIP\[value\]/.test(modal)
  && same([...J.JOB_ANSWERS], ['home', 'office', 'leave']) && /useGuardedClose\(useDirty\(why\) && !busy, onClose\)/.test(modal) && /<FormFooter onCancel=\{close\}/.test(modal))
check('Home / Office answer in one tap; On leave asks Why? (optional) and skips through D11\'s check like Skip this day',
  /if \(value === 'leave'\) \{ setLeave\(true\); return \}/.test(modal) && /importSend\.run\(/.test(modal)
  && /answer: 'leave', why/.test(modal) && /placeholder="Vacation, sick…"/.test(modal) && /\(optional\)/.test(modal))
check('every label is 1–2 words (the rest is its tip)', [...modal.matchAll(/label: '([^']+)'/g)].every(m => m[1].split(' ').length <= 2))
const card = src('src/features/diary/components/DiaryChecksCard.tsx')
check('the Diary\'s C4a: the same list and the same answer — Home / Office through useAnswerJobDay (ticked, Where set), On leave opens the question on its reason; no skip of its own',
  /JOB_ANSWERS\.map\(/.test(card) && /a\.jobDay\.mutate\(/.test(card) && /kind: 'job-day'[^\n]*leave: true \}\)/.test(card) && !/action: 'skip'/.test(card))
const det = src('src/shared/components/plan-modal/DetailsSection.tsx')
check('the item screen on a day On leave offers only On leave and Why (never skipped and worked from Home at once)',
  /onLeave \? \(/.test(det) && /fields\.includes\('in'\) && !onLeave/.test(det) && /fields\.includes\('out'\) && !onLeave/.test(det)
  && /options=\{WORK_PLACES\.map\(/.test(det))
check('the popup is registered once', (src('src/shared/modals/registry.ts').match(/'job-day':/g) || []).length === 1)
const form = src('src/shared/components/plan-modal/ItemForm.tsx')
check('My job: the item screen\'s switch only on a saved repeat\'s All days, through app_set_job with Undo',
  /repeating && !day && savedKind === 'repeat' && own\.scheduleBlockId && \(\s*<JobSwitchRow/.test(form)
  && /useSetJob\(\)/.test(src('src/features/items/components/JobSwitchRow.tsx')) && /toast\.undo\(/.test(hook.slice(hook.indexOf('export function useSetJob'))))
check('the item screen keeps a day\'s On leave and its reason (Where shows it; Why is a field beside it)',
  same(F.detailsOf({ category: 'work', details: { ...F.detailsForm('work', { where: 'leave', why: 'Vacation' }) }, place: null }), { category: 'work', where: 'leave', why: 'Vacation' })
  && F.detailsProblem({ category: 'work', details: { ...F.detailsForm('work', null), where: 'leave', why: 'a'.repeat(101) } }) !== null)

check('On leave is locked on the item screen only while the day is skipped; a day not skipped may switch away (227)',
  /const onLeave = form\.details\.where === 'leave' && daySkipped/.test(src('src/shared/components/plan-modal/DetailsSection.tsx'))
  && /daySkipped=\{isSkippedDay\(/.test(src('src/shared/components/plan-modal/UnifiedPlanModal.tsx')))
check('the popup: today asks "Where are you working today?", a past day "Where were you on …?"; a footer only with Skip day (the × closes otherwise)',
  /date === today \? 'Where are you working today\?' : `Where were you on \$\{formatDate\(date\)\}\?`/.test(modal) && /footer=\{leave \? \(/.test(modal) && /\) : undefined\}/.test(modal))
check('My job has its tip: "My job — ticking a day asks Home, Office or On leave"',
  /tip="My job — ticking a day asks Home, Office or On leave"/.test(src('src/features/items/components/JobSwitchRow.tsx'))
  && /<div title=\{tip\}/.test(src('src/shared/components/plan-modal/ItemRows.tsx')))
check('the Undo says what the day is now (227 answers status and missed): done again, skipped again, back to missed, open again; a later change says so',
  J.jobUndoMessage('Job Power', { changed: true, status: 'done', missed: false }) === 'Job Power: done again'
  && J.jobUndoMessage('Job Power', { changed: true, status: 'cancelled', missed: false }) === 'Job Power: skipped again'
  && J.jobUndoMessage('Job Power', { changed: true, status: 'cancelled', missed: true }) === 'Job Power: back to missed'
  && J.jobUndoMessage('Job Power', { changed: true, status: 'open', missed: false }) === 'Job Power: open again'
  && J.jobUndoMessage('Job Power', { changed: false, status: 'done', missed: false }) === 'Changed since — left as it is'
  && /successMessage: \(r, v\) => jobUndoMessage\(v\.title, r\)/.test(hook) && /status: str\(r\.status\), missed: r\.missed === true/.test(src('src/features/items/workLogApi.ts')))
check('an answer that changed nothing offers no Undo — a plain toast ("Job Power: Office — already so")',
  /if \(!r\.changed\) \{ toast\.success\(jobSameMessage\(v, todayStr\(\)\)\); return \}/.test(hook)
  && J.jobSameMessage({ title: 'Job Power', date: '2026-12-14', answer: 'office' }, '2026-12-14') === 'Job Power: Office — already so')
check('a database without 227 says so plainly', /'The job day needs migration 227 — not applied yet\.'/.test(src('src/features/items/workLogApi.ts')))
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
