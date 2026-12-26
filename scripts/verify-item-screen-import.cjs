#!/usr/bin/env node
/*
 * iPhone calendars in the app, P6 — the item screen and the lists (docs/features/icloud-import.md §8), against the
 * real modules through sucrase:
 *   src/features/items/itemRules.ts                      the mark of an item (importMarkOf, hidden — D8), spans (D9)
 *   src/shared/components/plan-modal/itemScreenRules.ts  read-only, the Calendar row, IT022, D11's question and hold
 *   src/shared/components/plan-modal/planForm.ts         an iPhone event's save (only what changed here), the span's
 *                                                        end day and length
 *   src/features/daily/{daySchedule,dayItems,monthLines} a span on every day it covers; never overdue or carried
 *                                                        while it lasts; Missed (D5); hidden left out of the rows
 *   src/features/todo/{taskRules,needsDecision}          overdue / Someday rule with a span's last day
 * and source checks: the mark is one component on every list, the browser never names an href, a UID or an ETag,
 * the delete asks D11's question on every way in.
 *
 *   Run:  node scripts/verify-item-screen-import.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const IR = require('../src/features/items/itemRules')
const R = require('../src/shared/components/plan-modal/itemScreenRules')
const F = require('../src/shared/components/plan-modal/planForm')
const S = require('../src/features/daily/daySchedule')
const D = require('../src/features/daily/dayItems')
const M = require('../src/features/daily/monthLines')
const T = require('../src/features/todo/taskRules')
const N = require('../src/features/todo/needsDecision')
const P = require('../src/features/daily/components/dayAgendaProjection')
const C = require('../src/features/calendar/imports/importCardRules')

let passed = 0
let failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const ok = (cond, name) => eq(!!cond, true, name)
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')

const SLOT = '11111111-1111-4111-8111-111111111111'
const TASK = '22222222-2222-4222-8222-222222222222'
const PLAN = '33333333-3333-4333-8333-333333333333'
const CAL = '44444444-4444-4444-8444-444444444444'
const mark = (x = {}) => ({ entity: 'slot', entityId: SLOT, taskId: TASK, calendarId: CAL, calendarName: 'Family', calendarColor: '#FF2D55', readOnly: false, shared: false, hidden: false, invitees: 0, confirmNeeded: false, waiting: null, ...x })
const lookupOf = marks => ({
  markOf: (e, id) => (id ? marks.find(m => m.entity === e && m.entityId === id) ?? null : null),
  markOfTask: id => (id ? marks.find(m => m.taskId === id) ?? null : null),
})

console.log('\n== 1. The mark: which items are iPhone events (from the marks only) ==')
{
  const L = lookupOf([mark(), mark({ entity: 'plan', entityId: PLAN, taskId: null, calendarName: 'Work' })])
  eq(IR.importMarkOf(L, { blockId: SLOT })?.calendarName, 'Family', 'a one-off by its slot')
  eq(IR.importMarkOf(L, { taskId: TASK })?.calendarName, 'Family', '…and by its task (the lists have tasks)')
  eq(IR.importMarkOf(L, { taskId: 'x', scheduleBlockId: PLAN })?.calendarName, 'Work', 'a day of an accepted series: the series\' mark')
  eq(IR.importMarkOf(L, { taskId: 'x', blockId: 'y' }), null, 'any other item has none')
  eq(IR.importMarkWords(mark({ shared: true })), 'On your iPhone · Family · Shared', 'its words: the calendar and Shared')
  eq(IR.importMarkWords(mark({ shared: true, readOnly: true })), 'On your iPhone · Family · Shared · Read-only', '…and Read-only')
  eq(IR.hiddenByImport(lookupOf([mark({ hidden: true })]), { taskId: TASK }), true, 'D8: an unticked calendar\'s item is hidden')
  eq(IR.hiddenByImport(lookupOf([mark()]), { taskId: TASK }), false, '…a picked one\'s is not')
}

console.log('\n== 2. The item screen: read-only, the Calendar row, an accepted series, D11 ==')
{
  const ro = R.phoneScreen(mark({ readOnly: true, shared: true, invitees: 3 }), 'all')
  eq([ro.readOnly, ro.header, ro.line, ro.invitees], [true, 'Shared read-only · change it on the iPhone', null, 0], 'a shared read-only calendar: read-only, its reason in the heading (once — no line under the title), never asks')
  eq(R.phoneScreen(mark({ readOnly: true }), 'all').header, 'Read-only · change it on the iPhone', 'a read-only calendar that isn\'t shared says so')
  eq(R.phoneScreen(mark(), 'all').header, null, '…any other: "Changes save by themselves"')
  eq(R.phoneScreen(mark({ shared: true }), 'all').line, 'Shared · the person who shared it sees changes', 'a writable share: who sees a change (one line on a phone)')
  eq(R.phoneScreen(mark(), 'all').line, null, 'an own calendar: no line')
  eq(R.phoneScreen(mark(), 'all').calendar, 'On your iPhone · Family', 'the Calendar row names the calendar, never an area')
  eq(R.phoneScreen(mark({ entity: 'plan' }), 'all').timeLocked, 'Change the time and the repeat of all days on the iPhone', 'an accepted series\' All days: time and repeat are the iPhone\'s (IT022)')
  eq(R.phoneScreen(mark({ entity: 'plan' }), 'day').timeLocked, null, '…This day can be edited')
  eq(R.phoneScreen(mark({ invitees: 4 }), 'all').invitees, 4, 'invitees: the save and the delete ask')
  eq(R.inviteeQuestion(4), 'This event has 4 invitees. iCloud will send them an update in your name. Send?', 'D11: the owner\'s words')
  eq(R.inviteeQuestion(1), 'This event has 1 invitee. iCloud will send them an update in your name. Send?', '…one invitee')
  eq(R.inviteeQuestion(2, { earlier: true }), 'This event has 2 invitees. An earlier change made elsewhere waits too and is sent with this one. iCloud will send them an update in your name. Send?',
    'a change already waiting (made elsewhere) is named in the question — a Send never sweeps it in unsaid')
  const goes = f => R.fieldGoes(f, { target: 'none', calendarApp: 'none', dated: true, iphone: true })
  eq(['title', 'notes', 'time', 'clock', 'place', 'alerts', 'showAs', 'url', 'travel', 'repeat', 'repeatEnd'].map(goes), Array(11).fill('apple'),
    'an iPhone event: its own fields go to the iPhone whatever its area\'s calendar (no red app-only mark on them)')
  eq(['own', 'list', 'deadline'].map(goes), ['app', 'app', 'app'], '…the category, labels, priority stay in the app (D6/D7)')
  const saved = { title: 'Dinner', notes: '', date: '2026-12-10', time: '18:00', duration: 90, endDate: null, timeZone: 'Europe/Oslo', place: null, alerts: null, url: '', showAs: null, travelMinutes: null, category: 'other', priority: 'medium' }
  eq(R.phoneFieldsChanged({ ...saved, category: 'work', priority: 'high' }, saved), false, 'the category and priority are the app\'s own (D7): not an iPhone change')
  for (const k of ['title', 'date', 'time', 'duration', 'notes', 'place', 'alerts', 'url', 'travelMinutes', 'endDate']) {
    const v = { title: 'Lunch', date: '2026-12-11', time: '19:00', duration: 30, notes: 'x', place: { name: 'Jernbanetorget' }, alerts: [15], url: 'https://example.com', travelMinutes: 15, endDate: '2026-12-12' }[k]
    eq(R.phoneFieldsChanged({ ...saved, [k]: v }, saved), true, `${k}: goes back to the iPhone`)
  }
  const f = { ...saved, shown: [] }
  eq(R.heldChange({ ...f, title: 'Lunch' }, saved, { asksFirst: true }), 'Asks before sending · when you close it', 'invitees: an iPhone change waits for the close (asked once, never per keystroke)')
  eq(R.heldChange({ ...f, category: 'work' }, saved, { asksFirst: true }), null, '…the app\'s own change saves as before')
  eq(R.heldChange({ ...f, title: 'Lunch' }, saved), null, 'no invitees: nothing waits')
}

console.log('\n== 2b. D11: what waits, from the marks; the confirm\'s answers ==')
{
  const row = { entity: 'plan', entity_id: PLAN, task_id: null, calendar_id: CAL, calendar_name: 'Family', invitees: 2, confirm_needed: true,
    waiting_entity: 'slot', waiting_id: SLOT.toUpperCase(), waiting_requested_at: '2026-12-07T14:05:03.123456+00:00' }
  eq(C.parseImportMarks([row])[0].waiting, { entity: 'slot', id: SLOT, requestedAt: '2026-12-07T14:05:03.123456+00:00' }, 'the waiting row: a series\' day slot, as read (p_seen is this stamp)')
  eq(C.parseImportMarks([{ ...row, confirm_needed: false }])[0].waiting, null, 'nothing waits unless confirm_needed')
  eq(C.parseImportMarks([{ ...row, waiting_id: 'x' }])[0].waiting, null, 'a bad id: nothing to confirm (never confirmed blind)')
  eq(C.parseImportMarks([{ ...row, waiting_requested_at: 'yesterday' }])[0].waiting, null, '…nor a bad stamp')
  eq(C.parseConfirmAnswer('changed'), 'changed', '`changed`: the row moved on since it was shown — nothing set, asked again')
  const hook = src('src/features/calendar/imports/useImportMarks.ts')
  ok(/seen: m\.waiting\.requestedAt/.test(hook) && /m\.waiting\.entity, id: m\.waiting\.id/.test(hook), 'the confirm names the row the marks name, with the stamp read then')
  ok(/staleTime: 0/.test(hook), '…read again before the question and the confirm (never the cached copy)')
  ok(/p_seen: v\.seen/.test(src('src/features/calendar/imports/importApi.ts')), 'the RPC call passes p_seen')
  const modal = src('src/shared/components/plan-modal/UnifiedPlanModal.tsx')
  for (const fn of ['closeEdit', 'handleDelete', 'deleteRepeat']) {
    const body = modal.slice(modal.indexOf(`async function ${fn}`), modal.indexOf('\n  }\n', modal.indexOf(`async function ${fn}`)))
    ok(/importSend\.markNow/.test(body), `${fn}: reads the marks now before asking`)
    ok(/const \{ mark, fresh \} = await importSend\.markNow/.test(body) && /!fresh/.test(body), `${fn}: a failed read never asks from the cached copy`)
  }
  {
    const close = modal.slice(modal.indexOf('async function closeEdit'), modal.indexOf('\n  }\n', modal.indexOf('async function closeEdit')))
    ok(/if \(!fresh\) sends = false/.test(close) && /if \(sends && done\.kind === 'done'\) await importSend\.sendWaiting/.test(close) && /toast\.info\(WAITS_TEXT\)/.test(close),
      'closeEdit, read failed: saved without the question or a Send — it waits for the item\'s line')
    for (const fn of ['handleDelete', 'deleteRepeat']) {
      const body = modal.slice(modal.indexOf(`async function ${fn}`), modal.indexOf('\n  }\n', modal.indexOf(`async function ${fn}`)))
      ok(/if \(!fresh\) \{ toast\.warning\(UNCHECKED_TEXT\); return \}/.test(body), `${fn}, read failed: refused (a deleted item has no line to answer later)`)
    }
  }
  ok(/fresh: !!l/.test(hook) && /'unchecked'/.test(hook) && /if \(mark === 'unchecked'\) \{ toast\.warning\(UNCHECKED_TEXT\); return 'refused' \}/.test(hook),
    'markNow says whether it was read now; a list change of an invited event (or with marks never read) is refused when it wasn\'t')
  ok(/if \(!shown\.waiting \|\| shown\.waiting\.requestedAt !== m\.waiting\.requestedAt\)/.test(hook), 'the Waiting line drawn without a row confirms nothing (refused)')
  ok(/importSend\.answer\(refNow\(\), importMark, send\)/.test(modal), 'the Waiting line answers the change it showed')
  const acts = src('src/features/todo/hooks/useTaskActions.ts')
  ok(/importSend\.markForChange\(refs\)/.test(acts) && /importSend\.run\(refsOf\(task\)/.test(acts), 'a list row\'s delete, move and skip: D11 from the marks as they are now')
  {
    const rm = acts.slice(acts.indexOf('async function removeTask'), acts.indexOf('\n  }\n', acts.indexOf('async function removeTask')))
    ok(!/importSend\.markOf\(/.test(rm) && /mark === 'unchecked'/.test(rm), 'a row\'s delete: marks not loaded are read first, never an iPhone task taken for an app item')
  }
  ok(/afterUndo/.test(acts) && /afterUndo: undoAsks/.test(modal), 'an Undo of an invited event asks for its Send then (through the Undo flow)')
}

console.log('\n== 2c. The iPhone filter (D10): a view rule, remembered on this device ==')
{
  const cals = C.filterCalendars([mark(), mark({ entityId: 'b', calendarId: 'c2', calendarName: 'Club', shared: true }), mark({ entityId: 'c', calendarId: 'c3', calendarName: 'Old', hidden: true })])
  eq(cals.map(c => c.name), ['Club', 'Family'], 'the calendars with items, by name; an unticked one is hidden anyway (D8)')
  eq(C.importFilterChoices(cals).map(c => c.value), ['all', 'own', 'shared', 'cal:c2', `cal:${CAL}`, 'none'], 'the choices: all, not shared, shared only, each calendar, none')
  eq(C.importFilterChoices(cals.filter(c => !c.shared)).map(c => c.value), ['all', `cal:${CAL}`, 'none'], 'no shared calendar: no Shared choices')
  const sh = mark({ shared: true })
  eq([C.importFilterShows('all', sh), C.importFilterShows('own', sh), C.importFilterShows('shared', sh), C.importFilterShows('own', mark()), C.importFilterShows('none', mark())],
    [true, false, true, true, false], 'shows: all · not shared · shared only · none')
  eq([C.importFilterShows(`cal:${CAL}`, mark()), C.importFilterShows('cal:c2', mark())], [true, false], 'one calendar')
  eq(C.importFilterShows('none', null), true, 'the app\'s own items always show (it narrows only iPhone events)')
  eq([C.parseImportFilter('shared'), C.parseImportFilter(`cal:${CAL.toUpperCase()}`), C.parseImportFilter('cal:x'), C.parseImportFilter(null)], ['shared', `cal:${CAL}`, 'all', 'all'], 'the stored choice is checked where it enters')
  eq(C.filterInForce('cal:gone', cals), 'all', 'a calendar no longer among the marks falls back to all')
  eq(C.filterInForce('shared', cals.filter(c => !c.shared)), 'all', '…and Shared with no shared calendar')
  const L = lookupOf([mark({ shared: true })])
  const task = { id: TASK, title: 'x', status: 'open', due_date: '2026-12-10', due_time: null }
  const hide = ref => { const m = IR.importMarkOf(L, ref); return !!m && (m.hidden || !C.importFilterShows('own', m)) }
  eq(D.buildDayRows({ day: '2026-12-10', today: '2026-12-10', tasks: { open: [task], done: [], cancelled: [] }, items: [], hidden: hide }).anytime.length, 0, 'the Day plan leaves a filtered-out event out of its rows')
  ok(/useImportView/.test(src('src/features/daily/components/DayAgenda.tsx')) && /useImportView/.test(src('src/features/daily/hooks/useCalendarTasks.ts')), 'the Day plan and the month (and the week, Upcoming) read the filter')
  ok(/ImportFilterPicker/.test(src('src/features/daily/components/DayAgenda.tsx')) && /ImportFilterPicker/.test(src('src/features/daily/components/MonthWidget.tsx')), '…with the one dropdown in both')
  ok(/<FieldSelect/.test(src('src/features/calendar/imports/ImportFilterPicker.tsx')), 'the dropdown is the shared FieldSelect (THEME §8)')
  ok(src('src/security/accountState.ts').includes(`'${C.IMPORT_FILTER_KEY}'`), 'sign-out clears the remembered choice (it names a calendar)')
  eq((/const IPHONE_FILTER_KEY = '([^']+)'/.exec(src('src/security/accountState.ts')) || [])[1], C.IMPORT_FILTER_KEY,
    'accountState\'s IPHONE_FILTER_KEY is the same key as IMPORT_FILTER_KEY (a hand copy: a rename must change both)')
}

console.log('\n== 3. The save of an iPhone event: only what changed here (D7) ==')
{
  const item = {
    taskId: TASK, blockId: SLOT, scheduleBlockId: null, scope: 'item', title: 'Cabin trip', notes: null, domain: 'personal', priority: 'medium',
    date: '2026-12-10', time: null, durationMinutes: null, deadline: null, repeat: null, google: 'calendar', googleTaskList: null,
    timeZone: null, place: { name: 'Jernbanetorget' }, alerts: [-900], showAs: null, url: null, travelMinutes: null, endDate: '2026-12-12', source: { type: 'calendar', id: '' },
  }
  const form = F.buildInitialForm({ mode: 'task', item, storedGoogle: 'calendar', category: 'other', today: '2026-12-07', nextTime: '10:00' })
  eq([form.spans, form.endDate], [true, '2026-12-12'], 'an iPhone event opens with its span and its last day')
  const ctx = { item, googleConnected: true, today: '2026-12-07', iphone: true }
  const input = F.inputFromForm({ ...form, category: 'work' }, ctx)
  eq(['timeZone' in input, 'place' in input, 'alerts' in input, 'url' in input, 'travelMinutes' in input, 'showAs' in input], [false, false, false, false, false, false],
    'a category change sends no zone, place or calendar field (they would queue an iPhone change)')
  eq(input.endDate, '2026-12-12', 'an all-day span sends its last day')
  eq(F.inputFromForm({ ...form, ...F.withCalendarField(form, 'url', 'https://example.com/trip') }, ctx).url, 'https://example.com/trip', 'a field changed here goes')
  eq(F.inputFromForm(form, { ...ctx, iphone: false }).timeZone, 'Europe/Oslo', 'any other item sends its zone as before')
  eq(F.withSpanStart(form, '2026-12-11'), { endDate: '2026-12-13' }, 'a new start keeps the span\'s length (the screen shows the moved end)')
  eq(F.withSpanEnd(form, '2026-12-10'), { endDate: null }, 'the last day on the start day: one day')
  eq(F.withSpanEnd(form, '2028-01-01'), { endDate: '2027-12-11' }, 'at most 366 days on')
  const timed = { ...form, time: '20:00', duration: 3000 }
  eq(F.inputFromForm(timed, ctx).durationMinutes, 3000, 'a timed iPhone event keeps a length past 24 hours (D9)')
  eq(F.inputFromForm({ ...timed, spans: false }, ctx).durationMinutes, 1440, 'any other item stays within a day (080)')
  eq(F.withEnd({ date: '2026-12-10', time: '20:00', spans: true }, { date: '2026-12-12', time: '10:00' }), { duration: 2280, badEnd: null }, 'Ends two days later: the length (a span)')
  eq(F.withEnd({ date: '2026-12-10', time: '20:00' }, { date: '2026-12-12', time: '10:00' }).badEnd?.problem, 'too-long', '…24 hours for any other item')
  eq(R.lengthToEnd({ date: '2026-12-10', time: '20:00' }, { date: '2028-01-10', time: '10:00' }, R.SPAN_MAX_MINUTES), { problem: 'too-long-span' }, 'a span past 366 days is refused with its own words')
  eq(IR.itemFromRows({ id: TASK, title: 'x', due_date: '2026-12-10' }, { id: SLOT, date: '2026-12-10', title: 'x', start_time: null, duration_minutes: 60, category: 'other', notes: null, source_type: 'calendar', end_date: '2026-12-12' }).endDate, '2026-12-12', 'itemFromRows: an iPhone event\'s end day')
  eq('endDate' in IR.itemFromRows({ id: TASK, title: 'x' }, { id: SLOT, date: '2026-12-10', title: 'x', start_time: null, duration_minutes: 60, category: 'other', notes: null, source_type: 'manual', end_date: null }), false, '…none for any other item (its save never names a span)')
}

console.log('\n== 4. Spans (D9): on every day they cover ==')
{
  const allDay = { id: SLOT, title: 'Cabin trip', date: '2026-12-10', end_date: '2026-12-12', start_time: null, duration_minutes: 60, task_id: TASK, category: 'other', color: 'accent' }
  const timed = { id: 'b2', title: 'Conference', date: '2026-12-10', end_date: '2026-12-12', start_time: '20:00:00', duration_minutes: 2400, task_id: 't2', category: 'work', color: 'accent' }
  eq([IR.spanLastDay(allDay), IR.spanLastDay(timed)], ['2026-12-12', '2026-12-12'], 'the last day: all day\'s end_date, a timed one\'s from its length')
  eq([IR.spanDay(allDay, '2026-12-10'), IR.spanDay(allDay, '2026-12-11'), IR.spanDay(allDay, '2026-12-13')], [{ n: 1, of: 3 }, { n: 2, of: 3 }, null], 'Day 1 of 3, Day 2 of 3, none after')
  eq(IR.spanText({ n: 2, of: 5 }), 'Day 2 of 5', 'its words')
  eq(IR.spanDay({ ...allDay, end_date: null }, '2026-12-10'), null, 'a slot without end_date is one day')
  eq(IR.spanLaterDays(allDay, '2026-12-31'), ['2026-12-11', '2026-12-12'], 'the days after its first')
  const p = P.projectSpansForDay('2026-12-12', [allDay, timed])
  eq(p.map(x => [x.canonicalId, x.startHour, x.endHour, x.spillover]), [[SLOT, -1, -1, true], ['b2', 0, 12, true]], 'projected: all day as an anytime row, a timed one 00:00 to its end')
  const items = S.buildDaySchedule({ date: '2026-12-11', blocks: [], prevBlocks: [timed], templates: [], spans: [allDay, timed] })
  eq(items.filter(i => i.canonicalId === 'b2').length, 1, 'the day after a timed span\'s first: once (its tail and the span read are one row)')
  const task = { id: TASK, title: 'Cabin trip', status: 'open', due_date: '2026-12-10', due_time: null }
  const rows = D.buildDayRows({ day: '2026-12-11', today: '2026-12-11', tasks: { open: [task], done: [], cancelled: [] }, items: S.buildDaySchedule({ date: '2026-12-11', blocks: [], prevBlocks: [], templates: [], spans: [allDay] }) })
  eq([rows.anytime.length, rows.anytime[0].task?.id, rows.anytime[0].carriesTask, rows.anytime[0].span], [1, TASK, true, { n: 2, of: 3, last: '2026-12-12' }], 'Day 2 of 3 is its task\'s row there, tickable, once (not again as overdue)')
  const first = D.buildDayRows({ day: '2026-12-10', today: '2026-12-11', tasks: { open: [task], done: [], cancelled: [] }, items: S.buildDaySchedule({ date: '2026-12-10', blocks: [allDay], prevBlocks: [], templates: [] }) })
  eq(first.anytime[0].carried, false, 'its first day while it lasts: never "On today" (carried)')
  const later = D.buildDayRows({ day: '2026-12-12', today: '2026-12-11', tasks: { open: [], done: [], cancelled: [] }, items: S.buildDaySchedule({ date: '2026-12-12', blocks: [], prevBlocks: [], templates: [], spans: [allDay] }), linkedTasks: [task] })
  eq([later.anytime[0].task?.id, later.anytime[0].span?.n], [TASK, 3], 'a day ahead: its task read by id, Day 3 of 3')
}

console.log('\n== 5. Never overdue, carried or a decision while it lasts; Missed after (D5) ==')
{
  const task = { id: TASK, title: 'Cabin trip', status: 'open', due_date: '2026-12-10', due_time: null, section: 'backlog', completed_at: null, start_date: null }
  eq([T.isOverdueOn(task, '2026-12-11'), T.isOverdueOn(task, '2026-12-11', '2026-12-12'), T.isOverdueOn(task, '2026-12-13', '2026-12-12')], [true, false, true], 'overdue only after its last day')
  eq(T.carriedToToday(task, '2026-12-10', '2026-12-11', '2026-12-12'), false, 'not carried to today while it lasts')
  eq(T.movesToToday({ ...task, source_type: 'calendar' }, '2026-12-11', '2026-12-12'), false, 'no Move to today on a span still on')
  const g = T.taskGroups([task], '2026-12-11', () => '2026-12-12')
  eq([g.overdue.length, g.today.length], [0, 1], 'the Tasks tab: today\'s, not overdue')
  const old = { ...task, created_at: '2026-01-01T10:00:00Z', labels: [], due_date: '2026-11-01' }
  eq(N.needsDecision([old], '2026-12-11', () => '2026-12-20').length, 0, 'Someday rule: a span still on never needs a decision')
  eq(N.needsDecision([old], '2026-12-11').length, 1, '…any other task a week late does')
  const missed = { ...task, status: 'cancelled', closed_reason: 'missed' }
  const allDay = { id: SLOT, title: 'Cabin trip', date: '2026-12-10', end_date: null, start_time: null, duration_minutes: 60, task_id: TASK, category: 'other', color: 'accent' }
  const rows = D.buildDayRows({ day: '2026-12-10', today: '2026-12-11', tasks: { open: [], done: [], cancelled: [missed] }, items: S.buildDaySchedule({ date: '2026-12-10', blocks: [allDay], prevBlocks: [], templates: [] }) })
  eq(rows.anytime.map(r => r.state), ['missed'], 'D5: an iPhone event that passed unticked reads Missed, as a repeat\'s day')
  const done = { ...task, status: 'done', completed_at: '2026-12-10T22:59:59Z' }
  const doneRows = D.buildDayRows({ day: '2026-12-10', today: '2026-12-11', tasks: { open: [], done: [done], cancelled: [] }, items: S.buildDaySchedule({ date: '2026-12-10', blocks: [allDay], prevBlocks: [], templates: [] }) })
  eq(doneRows.done.map(r => r.state), ['done'], 'D1: a past import arrives done and reads Done')
}

console.log('\n== 6. The month and the week (#674\'s timed rule) ==')
{
  const t1 = { id: 't1', status: 'open', due_date: '2026-12-10', due_time: '20:00:00', completed_at: null }
  const t2 = { id: 't2', status: 'open', due_date: '2026-12-10', due_time: null, completed_at: null }
  const slots = [
    { date: '2026-12-10', start_time: '20:00:00', duration_minutes: 2400, end_date: '2026-12-12', task: t1 },
    { date: '2026-12-10', start_time: null, duration_minutes: 60, end_date: '2026-12-12', task: t2 },
  ]
  const by = M.timedEntriesByDay([t1, t2], slots, new Map())
  eq([...by.keys()].sort(), ['2026-12-10', '2026-12-11', '2026-12-12'], 'a timed span counts on each day it covers')
  eq(by.get('2026-12-11').map(e => [e.task.id, e.span]), [['t1', { n: 2, of: 3 }]], '…with which day it is (Upcoming shows Day 2); an all-day span counts on no day ("Every task without a time")')
  const last = M.spanLastDays(slots)
  eq(M.calendarTaskCounts([t1], '2026-12-11', '2026-12-12', id => last.get(id) ?? null).open, 1, 'a past day of a span still on counts open, never carried')
  eq(M.calendarTaskCounts([t1], '2026-12-11', '2026-12-12').open, 0, '…without its last day it would read carried (the old rule)')
}

console.log('\n== 7. D8: hidden in the view, never in a query ==')
{
  const L = lookupOf([mark({ hidden: true })])
  const task = { id: TASK, title: 'x', status: 'open', due_date: '2026-12-10', due_time: null }
  const rows = D.buildDayRows({ day: '2026-12-10', today: '2026-12-10', tasks: { open: [task], done: [], cancelled: [] }, items: [], hidden: ref => IR.hiddenByImport(L, ref) })
  eq(rows.anytime.length, 0, 'the day plan leaves an unticked calendar\'s item out')
  for (const f of ['src/features/todo/api/tasksApi.ts', 'src/features/home/hooks/useDailyBrief.ts']) {
    ok(!/hidden|import_marks|useImportMarks/.test(src(f)), `${f}: no D8 filter in a task read (NEVER_HIDES)`)
  }
  for (const fn of ['phone-gateway', 'push-send']) {
    const p = `supabase/functions/${fn}/index.ts`
    if (fs.existsSync(path.join(__dirname, '..', p))) ok(!/icloud_import_events|import_marks|picked/.test(src(p)), `${fn}: no D8 filter (no read of the import's rows)`)
  }
}

console.log('\n== 8. Source checks ==')
{
  const MARKED = [
    'src/features/todo/components/TaskRowParts.tsx', 'src/features/daily/components/DayAgendaRows.tsx', 'src/features/daily/pages/DailyPage.tsx',
    'src/shared/components/plan-modal/OptionsSection.tsx',
  ]
  for (const f of MARKED) ok(/ImportBadge|ItemImportMark/.test(src(f)), `${f}: the one mark component`)
  for (const f of ['todo/components/ToDoItem', 'work/components/WorkTaskCard', 'work/components/WorkListView', 'projects/components/ProjectTaskRow']) ok(/<TaskTitle task=\{task\}/.test(src(`src/features/${f}.tsx`)), `${f}: its title is the task row's (TaskRowParts), mark included`)
  ok(!/tone-pill[^\n]*Shared|MarkIcon goes="apple"/.test(MARKED.map(src).join('\n')), 'no list draws a mark of its own')
  const browser = [
    'src/features/calendar/imports/ImportMark.tsx', 'src/shared/components/plan-modal/UnifiedPlanModal.tsx', 'src/shared/components/plan-modal/ItemForm.tsx',
    'src/shared/components/plan-modal/OptionsSection.tsx', 'src/features/daily/api/scheduleApi.ts',
  ]
  for (const f of browser) ok(!/\bhref\b(?!=)|\buid\b|\betag\b/i.test(src(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), `${f}: never an href, a UID or an ETag`)
  ok(/inviteeQuestion/.test(src('src/features/todo/hooks/useTaskActions.ts')), 'a list row\'s delete asks D11\'s question too (every way in)')
  const modal = src('src/shared/components/plan-modal/UnifiedPlanModal.tsx')
  ok(/asksFirst: !!phone\?\.invitees/.test(modal) && /importSend\.ask\(now, SEND_TITLE\)/.test(modal) && /inviteeQuestion\(now\.invitees, \{ earlier: now\.confirmNeeded \}\)/.test(modal), 'the item screen holds and asks before an invited event\'s save and delete')
  ok(/enabled: open && editMode && !blocked, form/.test(modal), 'a read-only calendar\'s event still saves the app\'s own fields (D6/D7; IT021 allows them)')
  const form = src('src/shared/components/plan-modal/ItemForm.tsx')
  ok(!/<Locked on=\{readOnly\}>\s*<div className="flex flex-col gap-4/.test(form), '…its form is not locked whole')
  for (const part of ['<TitleField', '<PlaceRow', '<AlertRows', '<UrlRow', '<NotesField']) {
    const at = form.indexOf(part)
    ok(form.lastIndexOf('<Locked on={readOnly}>', at) > form.lastIndexOf('</Locked>', at), `${part}: locked on a read-only event (an iPhone field)`)
  }
  for (const part of ['<CategoryRow', '<DetailsSection', '<PlanningSection']) {
    const at = form.indexOf(part)
    ok(form.lastIndexOf('<Locked', at) < form.lastIndexOf('</Locked>', at) || form.lastIndexOf('<Locked', at) === -1, `${part}: stays editable (the app's own)`)
  }
  ok(/idle=\{phone\?\.header/.test(modal), 'its heading says "Read-only · change it on the iPhone" instead of "Changes save by themselves"')
  ok(/movesToToday\(task, todayStr\(\), lastDay\) && !act\.readOnly\(task\)/.test(src('src/features/todo/hooks/useTaskRowActions.tsx')), 'no Move to today on a read-only event')
  ok(/const edit: MenuEntry = \{ key: 'edit'/.test(src('src/features/daily/components/DayAgendaRows.tsx')) && /= readOnly \? \[edit\] : \[/.test(src('src/features/daily/components/DayAgendaRows.tsx')) && /mark\?\.readOnly \? null/.test(src('src/features/daily/components/DayAgendaRows.tsx')), 'the Day plan\'s slot and repeat rows offer no move or skip on a read-only event')
  ok(/!importMark && appleArea/.test(modal), 'no red dot for an iPhone event (it is never an area copy)')
  ok(!/supabase/.test(src('src/features/calendar/imports/ImportMark.tsx')), 'the mark component reads no table itself')
}

console.log('\n== 9. Spans on Work; hidden on every list (D8) ==')
{
  const task = { id: TASK, title: 'Cabin', status: 'open', due_date: '2026-12-10', section: 'backlog', completed_at: null }
  eq([T.countTasks([task], '2026-12-11', '2026-12-11').overdue, T.countTasks([task], '2026-12-11', '2026-12-11', () => '2026-12-12').overdue], [1, 0], 'Work\'s counts: a span still on is never overdue')
  for (const f of ['src/features/work/pages/WorkPage.tsx', 'src/features/work/components/WorkListView.tsx', 'src/features/work/components/WorkTaskCard.tsx', 'src/features/work/components/WorkBoard.tsx', 'src/features/work/components/WeekSheet.tsx']) {
    ok(/useSpanLastDays/.test(src(f)), `${f}: reads the spans' last days`)
  }
  for (const f of ['src/features/work/pages/WorkPage.tsx', 'src/features/daily/components/TasksPanel.tsx', 'src/shared/components/plan-modal/DayTimeline.tsx', 'src/features/home/hooks/useTodayOverview.ts']) {
    ok(/useHiddenImport/.test(src(f)), `${f}: leaves an unticked calendar's items out of its view and counts`)
  }
  ok(/useSpanBlocks/.test(src('src/shared/components/plan-modal/DayTimeline.tsx')), 'the item screen\'s day ribbon shows the spans that cover the day')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
