#!/usr/bin/env node
/*
 * Verification — Home's day card on a phone, folded to what matters now (src/features/daily/foldedDay.ts; owner,
 * 26.12.2026: "B both"): which rows of a made-up day it shows, over the real rows (buildDaySchedule → buildDayRows).
 * No row is ever lost: each is in the overdue line, on show, or counted by "All · n" (NEVER_HIDES).
 *
 *   node scripts/verify-folded-day.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const D = require('../src/features/daily/dayItems')
const S = require('../src/features/daily/daySchedule')
const F = require('../src/features/daily/foldedDay')
const { isOverdueOn } = require('../src/features/todo/taskRules')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}

const TODAY = '2026-10-15', NOW = 11 + 17 / 60
const task = (id, extra = {}) => ({ id, title: id, status: 'open', due_date: TODAY, due_time: null, ...extra })
const late = (id, extra = {}) => task(id, { due_date: '2026-10-10', ...extra })
const block = (id, start, minutes, extra = {}) => ({ id, title: id, date: TODAY, start_time: `${start}:00`, duration_minutes: minutes, category: 'daily', color: 'accent', task_id: null, ...extra })
const plan = (id, start, end, extra = {}) => ({ id, title: id, days_of_week: [0, 1, 2, 3, 4, 5, 6], start_time: `${start}:00`, end_time: `${end}:00`, category: 'daily', color: 'blue', effective_from: '2026-10-01', ...extra })

const rowsOf = (input) => D.buildDayRows({
  day: TODAY, today: TODAY, tasks: { open: [], done: [], cancelled: [], ...input.tasks }, repeatDays: input.repeatDays,
  items: S.buildDaySchedule({ date: TODAY, blocks: input.blocks ?? [], prevBlocks: input.prevBlocks ?? [], templates: input.templates ?? [] }),
})
const isLate = (r) => r.kind === 'task' && r.state === 'open' && !!r.task && isOverdueOn(r.task, TODAY)
const fold = (input, o = {}) => F.foldDay(rowsOf(input), { nowHour: NOW, isLate, ...o })
const names = (rs) => rs.map(r => r.title)
const shape = (f) => f && { late: names(f.late), started: names(f.started), next: names(f.next), anytime: names(f.anytime), all: f.total }

// The day of the picture: an office day still on, a 10:00 session nobody ticked, slots, tasks with and without a time.
const full = {
  templates: [plan('Office', '08:00', '16:00'), plan('Session', '10:00', '11:00', { category: 'training' }), plan('Stretch', '21:00', '21:20')],
  blocks: [block('Coffee', '12:00', 60), block('Groceries', '15:00', 45), block('Film', '20:00', 120)],
  tasks: { open: [late('Library books'), late('Passport'), task('Plumber'), task('Parcel'), task('Card', { due_time: '17:00:00' })], done: [task('Permit', { status: 'done', completed_at: `${TODAY}T07:00:00Z` })] },
}

console.log('\n== 1. A full day: overdue in one line, then passed, now and next ==')
eq(shape(fold(full)), { late: ['Library books', 'Passport'], started: ['Office', 'Session'], next: ['Coffee', 'Groceries'], anytime: [], all: 12 },
  'the 10:00 session at 11:17 stays in sight, with what is on now and the next two; "All" counts every row of the day')
{
  const rows = rowsOf(full), all = [...rows.timed, ...rows.anytime, ...rows.done, ...rows.cancelled], f = F.foldDay(rows, { nowHour: NOW, isLate })
  eq(f.total, all.length, '…the number is the rows the whole list draws')
  const seen = [...f.late, ...f.started, ...f.next, ...f.anytime]
  eq(new Set(seen.map(r => r.key)).size === seen.length && seen.every(r => all.includes(r)), true, '…a row is shown once, and it is the list\'s own row')
}

console.log('\n== 2. By time, whatever the hour ==')
eq(shape(fold(full, { nowHour: 6 })), { late: ['Library books', 'Passport'], started: [], next: ['Office', 'Session', 'Coffee', 'Groceries'], anytime: [], all: 12 }, 'early: the first four of the day')
eq(shape(fold(full, { nowHour: 21.7 })), { late: ['Library books', 'Passport'], started: ['Office', 'Session', 'Card', 'Film', 'Stretch'], next: [], anytime: [], all: 12 },
  'late: every unticked one stays in sight, however many; a slot with nothing to tick that is over (Coffee, Groceries) does not, one still on (Film) does')
{
  const busy = { templates: ['07:00', '08:00', '09:00', '10:00', '11:00'].map((t, i) => plan(`Repeat ${i + 1}`, t, `${String(7 + i).padStart(2, '0')}:10`)), blocks: [block('Dentist', '14:00', 30), block('Bus', '18:00', 30)] }
  eq(shape(fold(busy)), null, 'five passed and the next: only one row would be out of sight — no fold')
  eq(shape(fold({ ...busy, tasks: { open: [task('a'), task('b'), task('c')] } })), { late: [], started: ['Repeat 1', 'Repeat 2', 'Repeat 3', 'Repeat 4', 'Repeat 5'], next: ['Dentist'], anytime: [], all: 10 },
    'four or more passed: the next one is always there too')
}

console.log('\n== 3. Tasks without a time fill up, in the list\'s own order ==')
eq(shape(fold({ blocks: [block('Dentist', '14:00', 30)], tasks: { open: [late('Late'), task('a'), task('b'), task('c'), task('d'), task('e')] } })),
  { late: ['Late'], started: [], next: ['Dentist'], anytime: ['a', 'b', 'c'], all: 7 }, 'one row by time, then three of the five untimed: four in all, the overdue one in its line')
eq(shape(fold({ tasks: { open: [task('a'), task('b'), task('c'), task('d'), task('e'), task('f'), task('g')] } })),
  { late: [], started: [], next: [], anytime: ['a', 'b', 'c', 'd'], all: 7 }, 'only untimed ones and nothing overdue: no line, the first four')

console.log('\n== 4. No fold where it would hide only a row or two ==')
eq([shape(fold({ tasks: { open: [task('a'), task('b')] } })), shape(fold({})), shape(fold({ tasks: { open: [task('a'), task('b'), task('c'), task('d'), task('e'), task('f')] } }))], [null, null, null],
  'two rows, a day without anything, six rows (two would be hidden): the whole list')
eq(shape(fold({ tasks: { open: [late('x'), late('y'), task('a'), task('b')] } })), null, 'two overdue and two more: the whole list, no line for them')
eq(shape(fold({ tasks: { open: [late('x'), late('y'), late('z')] } })), { late: ['x', 'y', 'z'], started: [], next: [], anytime: [], all: 3 }, 'three overdue and nothing else: their line')
{
  const done = ['a', 'b', 'c', 'd'].map(id => task(id, { status: 'done', completed_at: `${TODAY}T07:00:00Z` }))
  eq(shape(fold({ tasks: { done } })), { late: [], started: [], next: [], anytime: [], all: 4 }, 'all done: nothing to do is shown, "All" has the four')
}

console.log('\n== 5. An overdue one with a time today ==')
{
  const input = (time) => ({ ...full, blocks: [...full.blocks, block('Report', time, 30, { task_id: 'Report' })], tasks: { ...full.tasks, open: [late('Library books'), late('Report'), ...full.tasks.open.slice(2)] } })
  eq(shape(fold(input('11:30'))), { late: ['Library books'], started: ['Office', 'Session'], next: ['Report', 'Coffee'], anytime: [], all: 12 }, 'what is next stays at its time (its row says it is overdue), not in the line as well')
  eq(shape(fold(input('19:00'))).late, ['Library books', 'Report'], 'out of sight later in the day: it is in the line — an overdue one is always in one of the two')
}

console.log('\n== 6. A row ticked a moment ago keeps its place (useTickHold) ==')
{
  const ticked = { ...full, repeatDays: [task('Session', { status: 'done', schedule_block_id: 'Session', occurrence_date: TODAY, completed_at: `${TODAY}T09:17:00Z` })] }
  const key = rowsOf(ticked).timed.find(r => r.title === 'Session').key
  eq(names(fold(ticked, { isHeld: r => r.key === key }).started), ['Office', 'Session'], 'held: still there, ticked')
  eq([names(fold(ticked).started), names(fold(ticked).next)], [['Office'], ['Coffee', 'Groceries', 'Card']], 'then it leaves and the next one comes in under it')
}

console.log('\n== 6b. Something just added is in sight ==')
{
  const more = { ...full, tasks: { ...full.tasks, open: [...full.tasks.open, task('Just typed')] } }
  eq([names(fold(more).anytime).includes('Just typed'), names(fold(more, { isFresh: r => r.title === 'Just typed' }).anytime)], [false, ['Just typed']], 'four rows on show already: it comes under them, and nothing else does')
  eq(names(fold(full, { isFresh: r => r.title === 'Film' }).next).at(-1), 'Film', 'one with a time late in the day too')
}

console.log('\n== 7. Yesterday\'s tail past midnight has nothing to tick ==')
eq([0.5, 9].map(nowHour => names((fold({ ...full, prevBlocks: [{ ...block('Night shift', '23:00', 120), date: '2026-10-14' }] }, { nowHour })?.started) ?? [])), [['Night shift'], ['Office']], 'on until 01:00, gone after')

console.log('\n== 8. The card ==')
{
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  const agenda = src('src/features/daily/components/DayAgenda.tsx'), home = src('src/features/home/components/HomeDayCard.tsx')
  eq(/const fold = folded && viewingToday \? foldDay\(rows, \{/.test(agenda), true, 'only today folds; another day picked on the strip is the whole list')
  eq(/const phone = useBreakpoint\(\) === 'phone'/.test(home) && /<DayAgenda date=\{parseISO\(day\)\} bare addButton=\{false\} folded=\{phone\} datesSaid=\{day === today\} \/>/.test(home), true, 'only on Home, only on a phone')
  eq((agenda.match(/total=\{fold\.total\}/g) ?? []).length === 1 && /\{fold\.late\.length\} overdue/.test(agenda), true, 'both numbers are the fold\'s own')
  eq(/isHeld: r => held\.has\(r\.key\) \|\| \(!!r\.task && held\.has\(r\.task\.id\)\)/.test(agenda), true, 'a repeat and a session are held by their row, a task by its id')
  const fd = src('src/features/daily/foldedDay.ts')
  eq(!/supabase|useQuery|fetch/.test(fd.replace(/^\/\/.*$/gm, '')) && !/remember|localStorage/.test(fd), true, 'the rule reads no data and remembers nothing')
}

console.log(`\nverify-folded-day: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
