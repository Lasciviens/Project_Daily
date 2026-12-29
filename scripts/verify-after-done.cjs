#!/usr/bin/env node
/**
 * Checks repeat after done (migration 256) and the earlier items offered while a title is typed, outside the database:
 *   1. the rule and the day it comes back (src/features/todo/afterDone.ts, afterDoneDay.ts; the day math against the database is
 *      verify-db-after-done's), and what a tick, a reopen and Done on say (items/tickMessage.ts)
 *   2. quick add reads "every 4 weeks after done" (items/quickAdd.ts), and the item it makes (items/sheetRules.ts)
 *   3. the item screen's form: After done beside set days, a length, an edit, a kept quick add (plan-modal/planForm.ts …)
 *   4. earlier items: what is asked, what a line says, what a picked one fills (items/earlierItems.ts) — never its day
 *   5. the ways in: one field for Home, Work and the item screen, Enter and Tab stay the field's, no list kept on the device
 *   node scripts/verify-after-done.cjs
 */
require('sucrase/register')
const fs = require('fs'), path = require('path'), { isDeepStrictEqual: same } = require('util')
const root = path.join(__dirname, '..'), src = p => fs.readFileSync(path.join(root, p), 'utf8')
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail)) } }
const stand = (file, exports) => { const f = path.join(root, file); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] } }
stand('src/integrations/supabase/client.ts', { supabase: {} })
stand('src/app/store.ts', { toast: {} })
stand('src/features/items/useItems.ts', { itemSaved: () => {} })

const A = { ...require('../src/features/todo/afterDone.ts'), ...require('../src/features/todo/afterDoneDay.ts') }
const M = require('../src/features/items/tickMessage.ts')
const Q = require('../src/features/items/quickAdd.ts')
const S = require('../src/features/items/sheetRules.ts')
const R = require('../src/features/items/itemRules.ts')
const E = require('../src/features/items/earlierItems.ts')
const F = require('../src/shared/components/plan-modal/planForm.ts')
const C = require('../src/shared/components/plan-modal/itemScreenRules.ts')
const X = require('../src/shared/components/plan-modal/itemFillForm.ts')
const K = require('../src/features/items/keptQuickAdd.ts')
const W = require('../src/shared/components/plan-modal/waitingItem.ts')
const day = '2026-12-26'
const weeks4 = { every: 4, unit: 'week' }

console.log('1. The rule, the day it is back, and what is said')
check('a rule is 1 to 99 whole days, weeks or months; anything else is none',
  same(A.afterDoneOf(4, 'week'), weeks4) && [[0, 'week'], [100, 'day'], [1.5, 'day'], ['4', 'week'], [4, 'year'], [4, null], [undefined, 'week']].every(([n, u]) => A.afterDoneOf(n, u) === null))
check('days, weeks and months on; a month too short ends on its last day', same(
  [['2026-12-26', weeks4], ['2026-01-31', { every: 1, unit: 'month' }], ['2024-01-31', { every: 1, unit: 'month' }], ['2026-12-31', { every: 2, unit: 'month' }], ['2026-03-28', { every: 1, unit: 'day' }], ['2026-12-26', { every: 99, unit: 'month' }]].map(([d, r]) => A.backOnDay(d, r)),
  ['2027-01-23', '2026-02-28', '2024-02-29', '2027-02-28', '2026-03-29', '2035-03-26']))
const row = { after_done_every: 4, after_done_unit: 'week', source_type: 'manual' }
check('it comes back only as an item of its own', same(A.comesBack(row), weeks4)
  && [{ schedule_block_id: 'p' }, { project_id: 'p' }, { hevy_routine_id: 'r' }, { source_type: 'training_session' }, { after_done_every: null }].every(x => A.comesBack({ ...row, ...x }) === null))
check('its words: "4 weeks after done", "1 day after done"', A.afterDoneText(weeks4) === '4 weeks after done' && A.afterDoneText({ every: 1, unit: 'day' }) === '1 day after done')
check('a tick says when it is back', M.doneMessage([], '2027-01-24') === 'Done · back on 24.01.2027' && M.doneMessage([]) === 'Task done')
check('…beside what else it did', M.doneMessage([{ effect: { effect: 'wish_done', target_id: 'w', before: {} }, now: { title: null, status: null } }], '2027-01-24') === 'Task done · wish fulfilled · back on 24.01.2027')
check('…shorter beside a button (a late tick, sent later), and after Done on', M.doneMessage([], '2027-01-24', true) === 'Done · back 24.01.2027' && M.doneOnMessage('2026-12-25', '2027-01-22') === 'Done 25.12.2026 · back 22.01.2027' && M.doneOnMessage('2026-12-25') === 'Done on 25.12.2026')
check('a reopen says that the next one is gone, or that it stays', M.reopenMessage([], 'Task reopened', { gone: '2027-01-24' }) === 'Reopened · no longer back on 24.01.2027'
  && M.reopenMessage([], 'Task reopened', { next: { due_date: '2027-01-24' } }) === 'Reopened · the next one stays on 24.01.2027' && M.reopenMessage([]) === 'Task reopened')
check('…a cancel too, and an open one says that it won’t come back', M.reopenMessage([], 'Task cancelled', { gone: '2027-01-24' }) === 'Cancelled · no longer back on 24.01.2027' && M.reopenMessage([], 'Task cancelled', { ends: true }) === 'Cancelled · won’t come back'
  && M.reopenMessage([], 'Task cancelled', { ends: false, next: null, gone: null }) === 'Task cancelled')

console.log('2. Quick add')
const read = t => Q.parseQuickAdd(t, day)
for (const [text, title, every, unit, more] of [
  ['Clean the coffee machine every 4 weeks after done', 'Clean the coffee machine', 4, 'week'],
  ['Clean the coffee machine 4 weeks after done', 'Clean the coffee machine', 4, 'week'],
  ['Water the plants every week after done', 'Water the plants', 1, 'week'],
  ['Descale every other month after done', 'Descale', 2, 'month'],
  ['Change the filter 90 days after done, 18:30 tomorrow', 'Change the filter', 90, 'day', { time: '18:30', date: '2026-12-27' }],
  ['Every 3 days after done water the basil', 'water the basil', 3, 'day'],
]) check(`reads “${text}”`, same({ ...read(text), read: 0 }, { title, read: 0, afterDone: { every, unit }, ...more }), read(text))
check('without "after done" nothing changes', same(read('Gym 17:30 1h every 4 weeks').repeat, { kind: 'interval', interval: 4, unit: 'week' }) && !read('Gym 17:30 1h every 4 weeks').afterDone && read('Tidy after lunch') === null)
check('never a bare number, 0, 100 or a word between', ['Call 4 after done', 'Tidy 0 weeks after done', 'Tidy 100 weeks after done', 'Tidy 4 weeks after it is done', 'Tidy week after done'].every(t => !read(t)?.afterDone))
const both = { title: 'Clean the coffee machine', read: 0, time: '18:00', durationMinutes: 30, afterDone: weeks4 }
check('a length beside it is read too, wherever it stands', ['Clean the coffee machine 18:00 30 min, 4 weeks after done', 'Clean the coffee machine 18:00 30m every 4 weeks after done', '4 weeks after done Clean the coffee machine 18:00-18:30'].every(t => same({ ...read(t), read: 0 }, both)), read('Clean the coffee machine 18:00 30 min, 4 weeks after done'))
check('set days beside it stay in the title', same({ ...read('Tidy every Mon 4 weeks after done'), read: 0 }, { title: 'Tidy every Mon', read: 0, afterDone: weeks4 }))
check('the Read as line says it', same(S.readAsParts(read('Tidy tomorrow 4 weeks after done'), day), ['Sun 27.12.2026', '4 weeks after done']))
const quick = (t, like = null, google = false) => { const made = S.itemFromQuickAdd(t, read(t), day, google, false, 'personal'); return like ? E.likeEarlier(like, made) : made }
const plain = quick('Tidy 10:00 4 weeks after done')
check('the item: on the day, at its time, with the rule, and the length when it says one', plain.date === day && plain.time === '10:00' && plain.durationMinutes === null && plain.repeat === null && same(plain.repeatAfter, weeks4)
  && quick('Tidy 10:00 30m 4 weeks after done').durationMinutes === 30 && same(quick('Tidy 10:00 30m 4 weeks after done').repeatAfter, weeks4))
check('the save’s own check: not beside set days or on one day of a repeat, 1 to 99', R.itemInputProblem(plain) === null && !!R.itemInputProblem({ ...plain, repeat: { kind: 'weekly', daysOfWeek: [1], startsOn: day } })
  && !!R.itemInputProblem({ ...plain, scope: 'day', scheduleBlockId: 'p', occurrenceDate: day }) && !!R.itemInputProblem({ ...plain, repeatAfter: { every: 0, unit: 'week' } }))
check('the result line names it', R.describeSaved(plain, { created: true }, 'none') === 'Added · 26.12.2026 10:00 · 4 weeks after done')

console.log('3. The item screen')
const seed = { mode: 'task', today: day, nextTime: '18:00' }
const fresh = F.buildInitialForm(seed)
const ctx = { today: day, googleConnected: false }
check('a new item has no rule and sends none', fresh.after === null && !('repeatAfter' in F.inputFromForm(fresh, ctx)))
const picked = { ...fresh, title: 'Tidy', time: '10:00', duration: 60, recurrence: 'weekly', weeklyDays: [1], ...F.withAfterDone({ every: '4', unit: 'week' }) }
check('After done picked: set days go, the time and the length stay', picked.recurrence === 'none' && F.inputFromForm(picked, ctx).durationMinutes === 60 && picked.time === '10:00' && same(F.inputFromForm(picked, ctx).repeatAfter, weeks4) && F.inputFromForm(picked, ctx).repeat === null)
check('a number it can’t take stops the save and says why', F.afterProblem({ after: { every: '0', unit: 'week' } }) === 'After done: 1 to 99 weeks' && ['', '100', '1.5', '-2', 'x'].every(every => F.afterProblem({ after: { every, unit: 'day' } })) && F.afterProblem({ after: null }) === null)
const task = { id: 't', title: 'Tidy', description: null, domain: 'personal', priority: 'medium', due_date: day, due_time: null, source_type: 'manual', source_id: null, google_tasklist_id: null, google_sync_enabled: false, labels: [], after_done_every: 4, after_done_unit: 'week' }
const item = R.itemFromRows(task, null, null), edit = F.buildInitialForm({ ...seed, item })
check('an edit opens with its rule and sends it back', same(edit.after, { every: '4', unit: 'week' }) && same(F.inputFromForm(edit, { ...ctx, item }).repeatAfter, weeks4))
check('…null when it is taken off', F.inputFromForm({ ...edit, after: null }, { ...ctx, item }).repeatAfter === null)
const { after_done_every: _e, after_done_unit: _u, ...old } = task
const oldItem = R.itemFromRows(old, null, null)
check('…and nothing on a database without 256', !('repeatAfter' in oldItem) && !('repeatAfter' in F.inputFromForm(F.buildInitialForm({ ...seed, item: oldItem }), { ...ctx, item: oldItem })))
check('a move leaves the rule to the database', !('repeatAfter' in R.movedToDay(item, '2026-12-28')))
const typed = read('Tidy 4 weeks after done'), first = F.applyQuickAdd({ ...fresh, time: '10:00', duration: 45 }, {}, null, typed, day)
check('typed in the title it fills the row, and back when the words go', same(first.form.after, { every: '4', unit: 'week' }) && first.form.duration === 45
  && same(F.applyQuickAdd(first.form, first.base, typed, null, day).form, { ...fresh, time: '10:00', duration: 45 }))
const byHand = { ...fresh, title: 'Tidy', time: '10:00', ...F.withAfterDone({ every: '4', unit: 'week' }) }
check('a length typed, or ✨’s, stands beside it', [F.applyQuickAdd(byHand, {}, null, read('Tidy 1h'), day).form, ...[{ durationMinutes: 60 }, { endTime: '11:00' }].map(fill => X.fillForm(byHand, fill, { today: day, nextTime: '18:00', choiceShown: false }).form)]
  .every(f => same(f.after, byHand.after) && f.duration === 60))
check('set days typed after it take its place', F.applyQuickAdd(first.form, first.base, typed, read('Tidy every Mon'), day).form.after === null)
const offer = x => C.offersAfterDone({ plain: true, savedRepeat: false, day: false, ...x })
check('offered for an item of its own; not for a repeat, its day, or an item that isn’t', offer({}) && !offer({ plain: false }) && !offer({ savedRepeat: true }) && !offer({ day: true }))
check('All-day on: no time and no length, the rule stays', (() => { const f = { ...picked, ...F.withAllDaySwitch(picked, true, 'none', '18:00') }; return f.time === null && f.duration === null && same(f.after, { every: '4', unit: 'week' }) })())

console.log('4. Earlier items')
check('three letters bring the list, spaces and signs don’t count', E.earlierWords('cl') === '' && E.earlierWords(' c l ') === '' && E.earlierWords('--- cl') === '' && E.earlierWords('  cle  an ') === 'cle an' && E.earlierWords('blå') === 'blå')
const raw = { task_id: 't9', title: ' Clean the oven ', is_open: false, day: '2026-11-28', domain: 'work', category: 'projects', priority: 'high', labels: ['Kitchen', 'kitchen', 3], duration_minutes: 45, google_tasklist_id: 'l1', after_done_every: 4, after_done_unit: 'week' }
const done = E.earlierItemOf(raw), noRule = { ...done, repeatAfter: null }
check('a row is read as input', done.title === 'Clean the oven' && same(done.labels, ['Kitchen']) && same(done.repeatAfter, weeks4) && E.earlierItemOf({ ...raw, domain: 'x' }) === null && E.earlierItemOf(null) === null
  && E.earlierItemOf({ ...raw, day: 'soon', category: 'x', priority: 'x', duration_minutes: 9999, after_done_every: 0 }).day === null)
check('its line: when it was last done, or that it is open', E.earlierWhen(done) === 'last done 28.11.2026' && E.earlierWhen({ open: true, day: '2027-01-03' }) === 'open, 03.01.2027' && E.earlierWhen({ open: true, day: null }) === 'open')
check('picked, it counts while the title is still its own', E.stillLike(done, 'clean the oven ') === done && E.stillLike(done, 'Clean the oven and hob') === null && E.stillLike(null, 'x') === null)
const like = quick('Clean the oven tomorrow', done, true)
check('a quick add like it: area, priority, labels, category, list and rule — its day is the typed one, never the old', like.domain === 'work' && like.priority === 'high' && same(like.labels, ['Kitchen']) && like.category === 'projects'
  && same(like.details, { category: 'projects' }) && like.googleTaskList === 'l1' && same(like.repeatAfter, weeks4) && like.date === '2026-12-27' && like.durationMinutes === null)
check('its length comes with a typed time, beside its rule', quick('Clean the oven 10:00', noRule).durationMinutes === 45 && quick('Clean the oven 10:00', done).durationMinutes === 45 && same(quick('Clean the oven 10:00', done).repeatAfter, weeks4) && quick('Clean the oven', done).durationMinutes === null)
check('what the text says wins: its length, its rule, and set days over a rule', quick('Clean the oven 10:00 1h', done).durationMinutes === 60 && same(quick('Clean the oven 10:00 1h', done).repeatAfter, weeks4) && !quick('Clean the oven every Mon', done).repeatAfter && quick('Clean the oven 2 days after done', done).repeatAfter.every === 2)
const parts = t => { const p = read(t); return E.likeParts(done, { time: p?.time ?? null, durationMinutes: p?.durationMinutes ?? null, repeat: p?.repeat, repeatAfter: p?.afterDone }) }
check('its line says what comes along, and not what the text says itself', same(parts('Clean the oven tomorrow'), ['Work', 'High priority', '#Kitchen', '4 weeks after done'])
  && same(parts('Clean the oven 10:00 1h'), ['Work', 'High priority', '#Kitchen', '4 weeks after done']) && same(parts('Clean the oven 2 days after done'), ['Work', 'High priority', '#Kitchen']) && same(E.likeParts(noRule, { time: '10:00', durationMinutes: null }), ['Work', 'High priority', '#Kitchen', '45m']))
check('nothing picked: the item as it always was', same(quick('Gym 17:30 1h'), { title: 'Gym', domain: 'personal', priority: 'medium', date: day, time: '17:30', durationMinutes: 60, repeat: null, google: 'none' }))
const filled = F.withEarlierItem({ ...fresh, date: '2026-12-30' }, done, null, 'Home list')
check('on the item screen it fills the form, never its day', filled.title === 'Clean the oven' && filled.domain === 'work' && filled.category === 'projects' && filled.priority === 'high' && same(filled.labels, ['Kitchen']) && filled.labelsTouched
  && filled.googleListTitle === 'Home list' && same(filled.after, { every: '4', unit: 'week' }) && filled.date === '2026-12-30' && filled.time === null && filled.duration === 45)
check('…a length when it had one, and a Repeat already picked stays when it brings no rule', F.withEarlierItem({ ...fresh, time: '10:00' }, noRule, null, null).duration === 45 && F.withEarlierItem({ ...fresh, recurrence: 'weekly' }, noRule, null, null).recurrence === 'weekly')

console.log('5. Kept without a connection')
const tapOf = i => K.tapOfItem(i, false), back = t => K.keptQuickAdd.read(structuredClone(t))
const kept = tapOf({ ...like, googleTaskList: 'aaaaaaaa-0000-4000-8000-000000000001' })
check('a quick add keeps the rule and what a picked one brought', same({ ...K.itemOfTap(back(kept)), timeZone: 0 }, { ...like, googleTaskList: 'aaaaaaaa-0000-4000-8000-000000000001', timeZone: 0 }), K.itemOfTap(kept))
const { repeatAfter: _r, priority: _p, labels: _l, category: _c, googleTaskList: _g, ...before256 } = kept
check('one kept before 256 is still read, and says none of it', !!back(before256) && !('repeatAfter' in K.itemOfTap(back(before256))) && K.itemOfTap(back(before256)).priority === 'medium')
check('a forged one is refused', [{ repeatAfter: { every: 0, unit: 'week' } }, { repeatAfter: { every: 4, unit: 'week', x: 1 } }, { priority: 'urgent' }, { labels: 'x' }, { labels: Array(11).fill('a') }, { category: '<b>' }, { googleTaskList: '../x' }, { notes: 'x' },
  { repeat: { kind: 'weekly', daysOfWeek: [1], startsOn: day } }].every(x => back({ ...kept, ...x }) === null))
const form = F.buildInitialForm({ ...seed, item: W.itemOfWaiting(back(kept)), category: kept.category })
const renamed = W.tapOfForm({ ...form, title: 'Clean the big oven' }, back(kept), day, false)
check('edited while it waits it keeps all of it', renamed?.title === 'Clean the big oven' && same(renamed.repeatAfter, weeks4) && same(renamed.labels, ['Kitchen']) && renamed.category === 'projects' && renamed.priority === 'high', renamed)
check('…and a note is still refused there', W.tapOfForm({ ...form, notes: 'x' }, back(kept), day, false) === null)

{
  stand('src/features/todo/api/tasksApi.ts', {}); stand('src/features/todo/hooks/taskEffects.ts', {}); stand('src/features/todo/hooks/taskSends.ts', {})
  const { keptToggle } = require('../src/features/todo/hooks/keptTaskWrites.ts'), id = 'aaaaaaaa-0000-4000-8000-000000000002', tick = { id, isDone: true, title: 'Tidy' }
  check('a kept tick may carry its rule (what is said without a connection), one from before has none, a forged one is refused', same(keptToggle.read({ ...tick, after: weeks4 }), { ...tick, after: weeks4 }) && same(keptToggle.read(tick), tick)
    && [{ every: 0, unit: 'week' }, { every: 4, unit: 'week', x: 1 }, 'x', null].every(after => keptToggle.read({ ...tick, after }) === null))
}

console.log('6. The ways in')
const field = src('src/features/items/components/EarlierField.tsx'), line = src('src/features/items/components/QuickAddLine.tsx'), itemForm = src('src/shared/components/plan-modal/ItemForm.tsx'), sheet = src('src/shared/components/plan-modal/UnifiedPlanModal.tsx')
check('Home and Work draw the one quick add line, the item screen the one field', /<QuickAddLine domain="personal"/.test(src('src/features/home/components/HomeDayCard.tsx')) && /<QuickAddLine\s+domain="work"/.test(src('src/features/work/components/WorkToolbar.tsx'))
  && /<EarlierField/.test(line) && /<EarlierField/.test(itemForm))
const bar = src('src/shared/components/CommandPalette.tsx')
check('the search bar’s “add …” offers them too, with the same pick: opened when open, else its line (pickedLine) and what it brings', /useEarlierItems\(like \? '' : addTitle\)/.test(bar) && /pickedLine\(item\.earlier, read, today\)/.test(bar) && /if \(item\.earlier\.open\) \{\s*onClose\(\)\s*modal\.open\(\{ kind: 'task', id: item\.earlier\.taskId \}\)/.test(bar) && /likeEarlier\(like, i\)/.test(bar) && /pickedLine\(e, parse, today\)/.test(line))
check('…its line keeps the day already typed, and a title that would be read stays whole', same(E.pickedLine(done, read('oven tomorrow 18:00'), day), { text: 'Clean the oven tomorrow 18:00', keepText: false }) && same(E.pickedLine({ ...done, title: 'Gym 17:30' }, read('gym tomorrow'), day), { text: 'Gym 17:30', keepText: true }))
const acts = src('src/features/todo/hooks/useTaskActions.ts')
check('deleting an open one asks with “It won’t come back.”: every row, the item screen, one not sent yet', /message: isOpenTask\(task\) && comesBack\(task\) \? WONT_COME_BACK/.test(acts) && /message: ends \? WONT_COME_BACK/.test(sheet) && /repeatAfter \? WONT_COME_BACK/.test(src('src/features/items/useUnsentItem.ts')))
check('new words the owner reads have no em dash', !/—/.test([...src('src/features/items/itemApi.ts').matchAll(/AFTER_DONE_NOT_MIGRATED = '([^']*)'/g)].map(m => m[1]).join('') + [...src('src/features/items/components/LikeLine.tsx').matchAll(/title="([^"]*)"/g)].map(m => m[1]).join('') + A.WONT_COME_BACK))
check('…whose code is no part of a page\'s first download (lazyPart, once the page has its data)', /lazyPart\('EarlierField', \(\) => import\('\.\/EarlierField'\)/.test(line) && !/import \{ EarlierField \}/.test(line) && /whenSettled\(qc/.test(line))
check('Enter, Tab, Home and End stay the field’s until ↓ has chosen a line', /FIELD_KEYS = new Set\(\['Enter', 'Tab', 'Home', 'End'/.test(field) && /!chosen && FIELD_KEYS\.has\(e\.key\)\) e\.stopPropagation\(\)/.test(field) && /onKeyDownCapture=\{keys\}/.test(field))
check('only a new item the owner types is offered any', /const offersEarlier = !editMode && !waiting && !blocked && !source/.test(sheet))
check('an open one is opened, never made twice; more than a title filled in asks before it goes', /if \(e\.open\) \{\s*clear\(\)\s*entityModal\.open\(\{ kind: 'task', id: e\.taskId \}\)/.test(line) && /if \(more && \(await closeNew\(\)\) === false\) return\s*if \(!more\) onClose\(\)\s*entityModal\.open\(\{ kind: 'task', id: e\.taskId \}\)/.test(sheet))
check('the list is never kept on the device', /gcTime: 0,/.test(src('src/features/items/useEarlierItems.ts')))
check('a row shows the mark only while it is open', /isOpenTask\(task\) \? comesBack\(task\) : null/.test(src('src/features/todo/components/TaskRowParts.tsx')))
check('a database without 256 says so on a save', /input\.repeatAfter && !answer\.afterDone\) toast\.warning\(AFTER_DONE_NOT_MIGRATED\)/.test(src('src/features/items/useItems.ts')) && /migration 256/.test(src('src/features/items/itemApi.ts')))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
