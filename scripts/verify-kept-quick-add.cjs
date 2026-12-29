#!/usr/bin/env node
// Checks the quick add of an item as a tap that is never lost (src/features/items/keptQuickAdd.ts, migration 251): what is
// taken back from the device, what is sent, where its row shows until it is stored, a database without 251, and that every
// quick add goes this way. The real module against a made-up server; the outbox itself is verify-outbox's.
//   node scripts/verify-kept-quick-add.cjs
require('sucrase/register')
const fs = require('fs'), path = require('path'), { isDeepStrictEqual: same } = require('util')
const root = path.join(__dirname, '..'), src = p => fs.readFileSync(path.join(root, p), 'utf8')
let passed = 0, failed = 0
const check = (name, ok, detail) => { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail)) } }

const calls = [], said = [], followed = []
let answer = () => ({ data: { taskId: 't1', blockId: 'b1', scheduleBlockId: null, created: true }, error: null })
const stand = (file, exports) => { const f = path.join(root, file); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] } }
stand('src/integrations/supabase/client.ts', { supabase: { rpc: async (fn, args) => { calls.push({ fn, args }); return answer(args) } } })
stand('src/app/store.ts', { toast: { warning: m => said.push(m) } })
stand('src/features/items/useItems.ts', { itemSaved: (_qc, item, a) => followed.push({ item, a }) })

const K = require('../src/features/items/keptQuickAdd.ts')
const { isUnsent } = require('../src/features/items/unsentItems.ts')
const { itemFromQuickAdd } = require('../src/features/items/sheetRules.ts')
const { parseQuickAdd } = require('../src/features/items/quickAdd.ts')
const { isNotYet, notReached } = require('../src/shared/outbox/rules.ts')
const write = K.keptQuickAdd
const typed = (text, day = '2026-12-26', google = false, apple = false, domain = 'personal') => itemFromQuickAdd(text, parseQuickAdd(text, day), day, google, apple, domain)
const tap = { id: 'aaaaaaaa-0000-4000-8000-000000000001', at: '2026-12-26T22:50:00.000Z' }
const good = { title: 'Gym', domain: 'personal', date: '2026-12-26', time: '17:30', durationMinutes: 60, repeat: null, google: 'none', today: '2026-12-26', zone: 'Europe/Oslo', googleConnected: false }

console.log('1. What is kept is what was typed')
const TYPED = ['Gym 17:30', 'Gym 7:05 1h30', 'Call the plumber', 'Swim every Mon Wed 18:00 45m', 'Clean every month', 'Report every 2 weeks on Tue', 'Water plants every 3 days', 'Dentist 15.10 09:00', 'Blåbær på Grønland']
check('every kind of quick add can be kept, and reads back as the same item', TYPED.every(t => {
  const item = typed(t, '2026-12-26', true), kept = K.tapOfItem(item, true), back = kept && write.read(structuredClone(kept))
  return back && same({ ...K.itemOfTap(back), timeZone: undefined }, { ...K.itemOfTap(kept), timeZone: undefined })
    && ['title', 'domain', 'priority', 'date', 'time', 'durationMinutes', 'google'].every(k => same(K.itemOfTap(kept)[k], item[k])) && same(K.itemOfTap(kept).repeat, item.repeat)
}))
check('a title too long to keep is not kept (it is saved as before)', K.tapOfItem({ ...typed('Gym'), title: 'x'.repeat(2001) }, false) === null)

console.log('2. What the device gives back is input')
check('the fields of a quick add, each of its kind', !!write.read(good))
for (const [what, more] of [
  ['an existing task, slot or repeat', { taskId: 't' }], ['a slot', { blockId: 'b' }], ['a repeat', { scheduleBlockId: 'p' }], ['a scope', { scope: 'all' }],
  ['a note', { notes: 'x' }], ['a link', { url: 'https://example.com' }], ['a place', { place: {} }], ['details', { details: {} }], ['"waited" of its own', { waited: true }],
]) check(`refused with ${what}`, write.read({ ...good, ...more }) === null)
check('refused with a wrong value', [
  { title: '  ' }, { title: 5 }, { title: 'x'.repeat(2001) }, { domain: 'admin' }, { date: '2026-13-01' }, { date: null }, { today: 'now' }, { time: '25:00' }, { time: '7:05' }, { durationMinutes: 0 }, { durationMinutes: 1441 }, { durationMinutes: '60' },
  { google: 'email' }, { googleConnected: 'yes' }, { zone: 'x; drop' }, { zone: 'x'.repeat(65) }, { repeat: undefined }, { repeat: 'weekly' }, { repeat: { kind: 'dates', dates: ['2026-12-26'], startsOn: '2026-12-26' } },
  { repeat: { kind: 'weekly', daysOfWeek: [7], startsOn: '2026-12-26' } }, { repeat: { kind: 'weekly', daysOfWeek: [1], startsOn: 'soon' } }, { repeat: { kind: 'interval', daysOfWeek: [], interval: 100, unit: 'day', startsOn: '2026-12-26' } },
].every(x => write.read({ ...good, ...x }) === null) && [null, [], 'x', 5].every(x => write.read(x) === null))

console.log('3. Where its row shows until it is stored')
const lists = v => {
  const cache = new Map([['tasks', 'all'], ['tasks', 'work'], ['tasks', 'section', 'today'], ['tasks', 'section', 'backlog'], ['tasks', 'day', '2026-12-26', '2026-12-26'], ['tasks', 'day', '2026-12-28', '2026-12-26'],
    ['tasks', 'week', '2026-12-28', '2027-01-03'], ['tasks', 'month', '2026-12-01', '2026-12-31'], ['tasks', 'by-ids', 'x'], ['tasks', 'subtasks', 'x'], ['tasks', 'labels']].map(k => [JSON.stringify(k), []]))
  const qc = { getQueriesData: () => [...cache].map(([k, d]) => [JSON.parse(k), d]), setQueryData: (k, d) => { cache.set(JSON.stringify(k), d) } }
  write.show(qc, v, tap); write.show(qc, v, tap)
  return { on: [...cache].filter(([, d]) => d.length).map(([k]) => JSON.parse(k).slice(1).join(' ')), rows: [...cache.values()].flat(), once: [...cache.values()].every(d => d.length <= 1) }
}
const today = lists(write.read(good))
check('today\'s: the day, Today, the month and the whole list — once', same(today.on, ['all', 'section today', 'day 2026-12-26 2026-12-26', 'month 2026-12-01 2026-12-31']) && today.once, today.on)
check('…as an open task at its time, under the tap\'s id, which no action touches', today.rows.every(t => t.id === tap.id && t.status === 'open' && t.due_time === '17:30:00') && isUnsent(tap.id) && !isUnsent('t1'))
check('a Work item on another day: Work, Backlog, that day and its week', same(lists(K.tapOfItem(typed('Review 28.12 14:00', '2026-12-26', false, false, 'work'), false) && { ...good, domain: 'work', date: '2026-12-28' }).on,
  ['all', 'work', 'section backlog', 'day 2026-12-28 2026-12-26', 'week 2026-12-28 2027-01-03', 'month 2026-12-01 2026-12-31']))
check('a repeat: on its first day', lists({ ...good, repeat: { kind: 'weekly', daysOfWeek: [1], startsOn: '2026-12-26' } }).rows.every(t => t.due_date === '2026-12-28'))

;(async () => {
  console.log('4. What is sent')
  const a = await write.send(good, tap)
  check('one call, with the tap\'s id as its key', calls.length === 1 && calls[0].fn === 'app_save_item_once' && calls[0].args.p_key === tap.id && a.taskId === 't1')
  check('…a new item with the day and the section of the tap, and nothing that names an old one', same(calls[0].args.p_item, { title: 'Gym', domain: 'personal', priority: 'medium', date: '2026-12-26', time: '17:30', durationMinutes: 60, repeat: null, google: 'none', section: 'today', today: '2026-12-26', googleConnected: false }), calls[0].args.p_item)
  await write.send(write.read({ ...good, zone: 'Asia/Tokyo' }), tap)
  check('one that waited names the zone it was typed in', calls[1].args.p_item.timeZone === 'Asia/Tokyo' && calls[1].args.p_item.today === '2026-12-26')
  write.after({}, a, good); write.after({}, null, good)
  check('Google Tasks and Apple Calendar follow a stored one, whoever sent it — and nothing follows none', followed.length === 1 && followed[0].item.title === 'Gym' && followed[0].a === a)
  answer = () => ({ data: { taskId: 't1', blockId: 'b1', blockToDrop: 'b1', replacedTaskId: 'x', replacedScheduleBlockId: 'x', replacedEventId: 'x' }, error: null })
  const forged = await write.send(good, tap)
  check('an answer that names something to drop or replace is not believed', [forged.blockToDrop, forged.replacedTaskId, forged.replacedScheduleBlockId, forged.replacedEventId].every(x => x === null))
  answer = () => ({ data: null, error: { code: 'IT005', message: 'A length is 1 minute to 24 hours' } })
  check('the server\'s no is final, in its own words', await write.send(good, tap).then(() => false, e => /24 hours/.test(e.message) && !notReached(e)))
  answer = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.app_save_item_once' } })
  check('a database without 251, asked just now: nothing written, and the plain save takes over', await write.send(good, tap) === null && said.length === 0 && /if \(tap && await kept\.mutateAsync\(tap\) !== null\) return true[\s\S]{0,140}await save\.mutateAsync\(input\)/.test(src('src/features/items/useQuickAdd.ts')))
  const waits = await write.send(write.read(good), tap).then(() => null, e => e), again = await write.send(write.read(good), tap).then(() => null, e => e)
  check('…and for a kept one it goes on waiting, said once — never the plain save, which would make a second item', isNotYet(waits) && isNotYet(again) && said.length === 1 && /migration 251/.test(said[0])
    && calls.every(c => c.fn === 'app_save_item_once') && !/\bsaveItem\b|'app_save_item'/.test(src('src/features/items/keptQuickAdd.ts')))

  console.log('5. Every quick add, every action on a row that waits')
  // Home's day card with 08.01.2027 picked: "05.01", "today" and "tomorrow" count from today, never from the day shown
  // (29.12.2026: "Dentist 05.01" went to 2028); only a text that names no day lands on the day shown.
  const shown = (text) => itemFromQuickAdd(text, parseQuickAdd(text, '2026-12-29'), '2027-01-08', false, false, 'personal').date
  check('a day shown is only where a text without a day lands', shown('Dentist 05.01 10:00') === '2027-01-05' && shown('Call the bank tomorrow') === '2026-12-30' && shown('Pay rent today') === '2026-12-29' && shown('Water the plants 12:00') === '2027-01-08')
  check('…and the line reads its text from today', /const today = useTodayStr\(\)\s+const parse = keepText \? null : parseQuickAdd\(text, today\)/.test(require('fs').readFileSync(require('path').join(__dirname, '../src/features/items/components/QuickAddLine.tsx'), 'utf8')))
  // Home's and Work's line is one component since 256 (QuickAddLine).
  check('Home\'s, Work\'s and the search bar\'s are the one hook', [['src/features/home/components/HomeDayCard.tsx', '<QuickAddLine domain="personal"'], ['src/features/work/components/WorkToolbar.tsx', 'domain="work"'],
    ['src/features/items/components/QuickAddLine.tsx', 'useQuickAdd(domain, like)'], ['src/shared/components/CommandPalette.tsx', 'useQuickAdd(\'personal\', like)']]
    .every(([f, has]) => src(f).includes(has) && !/useSaveItem|itemFromQuickAdd/.test(src(f))))
  const given = src('src/features/todo/hooks/useTaskActions.ts').match(/return \{\n\s*setDone[\s\S]*?\n {2}\}/)?.[0] ?? ''
  check('a task\'s actions say that it isn\'t sent yet', ['setDone', 'cancel', 'reopen', 'setStatus', 'toggleFocus', 'moveToDay', 'moveToToday'].every(n => given.includes(`${n}: stored(${n})`)))
  check('…but Edit and Delete change the waiting item itself', /remove: \(task: Task\) => \(isUnsent\(task\.id\) \? quietly\(unsent\.remove\(task\.id\)\) : removeTask\(task\)\), edit, open,/.test(given)
    && /isUnsent\(id\) \? <WaitingItemModal/.test(src('src/shared/components/plan-modal/PlanEntityModals.tsx')))

  console.log('6. A waiting item on the item screen')
  const W = require('../src/shared/components/plan-modal/waitingItem.ts'), P = require('../src/shared/components/plan-modal/planForm.ts'), U = require('../src/features/items/unsentItems.ts')
  const day = '2026-12-26', formOf = t => P.buildInitialForm({ mode: 'task', item: W.itemOfWaiting(t), today: day, nextTime: '12:00' })
  const back = (t, change = {}, google = t.googleConnected) => W.tapOfForm({ ...formOf(t), ...change }, t, day, google)
  const plain = t => ({ ...t, today: 0, repeat: t.repeat && { ...t.repeat, startsOn: 0 } })
  const all = TYPED.map(x => K.tapOfItem(typed(x), false))
  check('opened and saved as it is, every kind of quick add stays the same', all.every(t => same(plain(back(t) ?? {}), plain(t))), all.map(t => [t.title, back(t)]).filter(([, b], i) => !same(plain(b ?? {}), plain(all[i]))))
  check('its title, day, time and length can change', (() => { const b = back(good, { title: 'Swim', date: '2026-12-28', time: '18:00', duration: 45 }); return b && b.title === 'Swim' && b.date === '2026-12-28' && b.time === '18:00' && b.durationMinutes === 45 && !!write.read(b) })())
  check('…what a quick add can\'t hold is refused, never dropped without a word', [{ notes: 'Bring shoes' }, { deadlineDate: '2026-12-30' }, { url: 'https://example.com' }, { place: { name: 'Jernbanetorget' }, placeTouched: true }, { googleListTitle: 'Another list' },
    { pendingTitle: { kind: 'movie', tmdbId: 1, title: 'x' } }].every(x => back(good, x) === null))
  const g = { ...good, google: 'calendar', googleConnected: true }
  check('signed out of Google meanwhile (no connection): it keeps the calendar it was typed for', back(g, { title: 'Swim' }, false)?.google === 'calendar' && back(g, {}, false)?.googleConnected === true)
  const screen = src('src/shared/components/plan-modal/UnifiedPlanModal.tsx'), modals = src('src/shared/components/plan-modal/PlanEntityModals.tsx'), hook = src('src/features/items/useUnsentItem.ts'), row = src('src/features/todo/hooks/useTaskRowActions.tsx')
  check('its screen has the bin too, and doesn\'t read its title as a new quick add', /onDelete=\{editMode \|\| waiting \?/.test(screen) && /onDeleteOverride=\{\(\) => remove\(id\)\}/.test(modals) && /const reading = !editMode && !waiting && !keepText/.test(screen))
  check('one on its way, or sent already, says so before anything is typed or asked', /void can\(id\)\.then/.test(modals) && /if \(!was \|\| !await can\(id\)\) return false\n\s*return await confirmDelete/.test(hook) && /state === 'gone' \? SENT_TEXT : ON_ITS_WAY_TEXT/.test(hook))
  check('a parent and a list wait for the stored item', (row.match(/unsent \? toast\.info\(UNSENT_TEXT\)/g) ?? []).length === 2)
  U.noteUnsent('x1', { ...good, waited: true }, tap.at)
  check('what is put back in the outbox can be read again (no mark of its own)', !!write.read(U.unsentItem('x1').input) && U.isUnsent('x1'))

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
