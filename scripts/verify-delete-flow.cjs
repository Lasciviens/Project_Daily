#!/usr/bin/env node
/*
 * Verification — step 3 (13.10.2026): one delete flow, results said from the
 * write's own answer, and writes that don't wait for re-reads.
 *
 *  1. runDeleteFlow (src/shared/modals/deleteFlowCore.ts): asks first, a "no"
 *     deletes nothing (a question closed by a route change is a "no"), the delete's answer decides the message (nothing there
 *     = "Already deleted"), Undo restores and says what didn't come back, a
 *     delete with no Undo says so in the question, too-big deletes say so.
 *  2. cachePatch (src/shared/query/cachePatch.ts) against a small fake
 *     QueryClient: rows patched / replaced / removed in every cached list and
 *     single row, other shapes left alone, snapshot + restore.
 *  3. taskWrites (src/features/todo/taskWrites.ts): the optimistic task
 *     (completed_at and focus like migrations 129/143), the result message and
 *     Done on's days and close time (owner, 07.12.2026).
 *  4. deletedRows helpers: rowsOf, notRestoredNote.
 *  5. Guards over src/: the mutation primitive no longer waits for its
 *     refresh by default and demands a result or a reason to stay silent;
 *     requireUser reads the local session; a raw supabase `.delete()` only
 *     where listed below (a new delete goes through useRowsDelete /
 *     confirmDelete, or is added here with its reason).
 *
 *   Run:  node scripts/verify-delete-flow.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
let pass = 0
let fail = 0
function ok(cond, msg) {
  if (cond) { pass++; return }
  fail++
  console.error('FAIL', msg)
}

// sucrase/register can't load the live supabase client: stub what the pure
// modules' neighbours import.
const Module = require('module')
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: {} }
  return origLoad.call(this, request, parent, isMain)
}

const { runDeleteFlow, NO_UNDO } = require('../src/shared/modals/deleteFlowCore')
const { mapRowsInCache, putRowsInCache, removeRowsFromCache, snapshotCache, restoreCache } = require('../src/shared/query/cachePatch')
const { applyTaskPatch, taskUpdateMessage, doneOnBounds, doneAtOnDay, lateTickDay, plainOwnDay } = require('../src/features/todo/taskWrites')
const { rowsOf, notRestoredNote, restoreAnswer } = require('../src/shared/utils/deletedRows')
const { useModalStore } = require('../src/shared/modals/modalStore')

function deps(answer = true) {
  const log = { asked: null, undo: null, success: [], info: [], warning: [] }
  return {
    log,
    deps: {
      confirm: async o => { log.asked = o; return answer },
      undoToast: (m, onUndo) => { log.undo = { m, onUndo } },
      success: m => log.success.push(m),
      info: m => log.info.push(m),
      warning: m => log.warning.push(m),
    },
  }
}
const tick = () => new Promise(r => setTimeout(r, 0))

;(async () => {
  // ── 1. the flow ─────────────────────────────────────────────────────────
  {
    // The question itself (entityModal.confirm's request) when a route change closes the whole stack.
    const store = useModalStore.getState()
    const asked = new Promise(resolve => store.open({ kind: 'confirm', title: 'Delete?', resolve }))
    store.open({ kind: 'task', id: 't1' })
    store.closeAll()
    const answered = await Promise.race([asked, tick().then(() => 'never answered')])
    ok(answered === false && useModalStore.getState().stack.length === 0, `a question closed with the whole stack (a route change) answers "no", so the flow ends (got ${answered})`)
    let answer
    const yes = new Promise(resolve => { answer = resolve; store.open({ kind: 'confirm', title: 'Delete?', resolve }) })
    answer(true)
    store.close()
    ok(await yes === true, 'a question already answered keeps its answer when it closes')
  }
  {
    const { log, deps: d } = deps(false)
    let removed = false
    const r = await runDeleteFlow({ title: 'Delete this task?', remove: async () => { removed = true; return [1] }, restore: async () => {}, done: 'Task deleted' }, d)
    ok(r === 'kept' && !removed, 'a "no" deletes nothing')
    ok(log.asked && log.asked.title === 'Delete this task?' && log.asked.destructive === true && log.asked.confirmLabel === 'Delete', 'it asks with the title, a red Delete')
    ok(log.asked.message === undefined, 'an undoable delete does not say "can\'t be undone"')
  }
  {
    const { log, deps: d } = deps(true)
    let restoredWith = null
    const snap = { rows: [{ id: 'a' }] }
    const r = await runDeleteFlow({ title: 'Delete?', remove: async () => snap, restore: async s => { restoredWith = s }, done: s => `Deleted ${s.rows.length}` }, d)
    ok(r === 'deleted', 'a yes deletes')
    ok(log.undo && log.undo.m === 'Deleted 1', 'the result is said with Undo, from the delete\'s own answer')
    log.undo.onUndo(); await tick()
    ok(restoredWith === snap, 'Undo restores exactly what the delete returned')
    ok(log.success.includes('Restored'), 'Undo says Restored')
  }
  {
    const { log, deps: d } = deps(true)
    await runDeleteFlow({ title: 'Delete?', remove: async () => [1], restore: async () => 'Not brought back: price history', done: 'Deleted', restored: 'Back' }, d)
    log.undo.onUndo(); await tick()
    ok(log.warning[0] === 'Back · Not brought back: price history', 'an Undo that could not bring everything back says so')
  }
  {
    const { log, deps: d } = deps(true)
    await runDeleteFlow({ title: 'Delete?', remove: async () => [1], restore: async () => ({ nothing: "Not restored — it's already there again" }), done: 'Deleted' }, d)
    log.undo.onUndo(); await tick()
    ok(log.warning[0] === "Not restored — it's already there again" && !log.success.length, 'an Undo that brought nothing back never says "Restored"')
  }
  {
    const { log, deps: d } = deps(true)
    const r = await runDeleteFlow({ title: 'Delete?', remove: async () => null, restore: async () => {}, done: 'Deleted' }, d)
    ok(r === 'gone' && log.info[0] === 'Already deleted' && !log.undo, 'nothing deleted (sy-subrc 4): "Already deleted", no Undo')
    const r2 = await runDeleteFlow({ title: 'Delete?', remove: async () => [], restore: async () => {}, done: 'Deleted' }, deps(true).deps)
    ok(r2 === 'gone', 'an empty answer is nothing deleted too')
  }
  {
    const { log, deps: d } = deps(true)
    const r = await runDeleteFlow({ title: 'Delete?', remove: async () => { throw new Error('x') }, restore: async () => {}, done: 'Deleted' }, d)
    ok(r === 'failed' && !log.undo && log.success.length === 0 && log.info.length === 0, 'a failed delete adds no message (its mutation showed the error)')
  }
  {
    const { log, deps: d } = deps(true)
    await runDeleteFlow({ title: 'Delete list?', message: 'On Google too.', remove: async () => true, done: 'List deleted' }, d)
    ok(log.asked.message === `On Google too. ${NO_UNDO}`, 'a delete with no Undo says so in the question')
    ok(log.success[0] === 'List deleted' && !log.undo, 'and reports without an Undo button')
  }
  {
    const { log, deps: d } = deps(true)
    await runDeleteFlow({ title: 'Delete?', remove: async () => ({ too_big: true }), restore: async () => {}, canUndo: s => !s.too_big, done: 'Book deleted' }, d)
    ok(log.success[0] === 'Book deleted · too much to undo' && !log.undo, 'a delete too big to hold says it can\'t be undone')
  }
  {
    const { log, deps: d } = deps(true)
    const r = await runDeleteFlow({ title: 'x', ask: false, remove: async () => [1], restore: async () => {}, done: 'Deleted' }, d)
    ok(r === 'deleted' && log.asked === null, 'ask: false (the screen already asked) skips the question')
  }

  // ── 2. cache patches ────────────────────────────────────────────────────
  function fakeQc(entries) {
    const map = new Map(entries.map(([k, v]) => [JSON.stringify(k), { key: k, data: v }]))
    return {
      getQueriesData: ({ queryKey }) => [...map.values()].filter(e => queryKey.every((p, i) => JSON.stringify(e.key[i]) === JSON.stringify(p))).map(e => [e.key, e.data]),
      setQueryData: (key, data) => { map.set(JSON.stringify(key), { key, data }) },
      get: key => map.get(JSON.stringify(key))?.data,
    }
  }
  {
    const qc = fakeQc([
      [['tasks', 'day', '2026-10-13'], [{ id: 'a', status: 'open' }, { id: 'b', status: 'open' }]],
      [['tasks', 'work'], [{ id: 'a', status: 'open' }]],
      [['tasks', 'by-id', 'a'], { id: 'a', status: 'open' }],
      [['tasks', 'counts'], { open: 2 }],
      [['schedule', 'day', '2026-10-13'], [{ id: 'a', title: 'not a task' }]],
    ])
    const snap = snapshotCache(qc, ['tasks'])
    mapRowsInCache(qc, ['tasks'], new Set(['a']), t => ({ ...t, status: 'done' }))
    ok(qc.get(['tasks', 'day', '2026-10-13'])[0].status === 'done' && qc.get(['tasks', 'day', '2026-10-13'])[1].status === 'open', 'a patch reaches the row in a list, not its neighbours')
    ok(qc.get(['tasks', 'work'])[0].status === 'done' && qc.get(['tasks', 'by-id', 'a']).status === 'done', '…in every list and the single-row read')
    ok(qc.get(['tasks', 'counts']).open === 2, 'other shapes are left to the refresh')
    ok(qc.get(['schedule', 'day', '2026-10-13'])[0].title === 'not a task', 'only under its own root')
    putRowsInCache(qc, ['tasks'], [{ id: 'a', status: 'done', completed_at: '2026-10-13T10:00:00Z' }])
    ok(qc.get(['tasks', 'work'])[0].completed_at === '2026-10-13T10:00:00Z', 'the write\'s answer replaces the guess')
    removeRowsFromCache(qc, ['tasks'], new Set(['a']))
    ok(qc.get(['tasks', 'day', '2026-10-13']).length === 1 && qc.get(['tasks', 'work']).length === 0, 'a deleted row leaves every list')
    ok(qc.get(['tasks', 'by-id', 'a']).id === 'a', 'a single-row read is left for its own re-read')
    restoreCache(qc, snap)
    ok(qc.get(['tasks', 'day', '2026-10-13']).length === 2 && qc.get(['tasks', 'day', '2026-10-13'])[0].status === 'open', 'a failed write puts the snapshot back')
  }

  // ── 3. task writes ──────────────────────────────────────────────────────
  {
    const t = { id: 'a', title: 'T', status: 'in_progress', is_focused: true, completed_at: null }
    const now = '2026-10-13T08:00:00.000Z'
    const done = applyTaskPatch(t, { status: 'done' }, now)
    ok(done.completed_at === now && done.is_focused === false, 'done: closed now, out of the focus (129, 143)')
    const back = applyTaskPatch({ ...done }, { status: 'open' }, now)
    ok(back.completed_at === null && back.is_focused === false, 'reopened: no close time, focus not brought back')
    const same = applyTaskPatch({ ...done }, { title: 'U' }, now)
    ok(same.completed_at === now && same.title === 'U', 'a title edit keeps the close time')
    ok(taskUpdateMessage({ status: 'cancelled' }) === 'Task cancelled', 'cancel says so')
    ok(taskUpdateMessage({ is_focused: true, status: 'in_progress' }) === 'In focus · started', 'focus that starts it says both')
    ok(taskUpdateMessage({ is_focused: false }) === 'Removed from focus', 'unfocus says so')
    ok(taskUpdateMessage({ status: 'waiting', waiting_for: 'Ola' }) === 'Waiting for Ola', 'waiting names who')
    ok(taskUpdateMessage({ title: 'x', description: 'y' }) === 'Task saved', 'an edit says saved')
    // Done on (owner, 07.12.2026: "Today, change later"): from the day the task was made to today, at the tick's time.
    {
      const local = (d, t) => new Date(`${d}T${t}`)
      const closed = { created_at: local('2026-11-20', '18:00').toISOString(), completed_at: local('2026-12-07', '14:32').toISOString() }
      const now = local('2026-12-07', '15:00')
      ok(JSON.stringify(doneOnBounds(closed, '2026-12-07')) === JSON.stringify({ min: '2026-11-20', max: '2026-12-07' }), 'Done on: from the day it was made to today')
      ok(JSON.stringify(doneOnBounds({ created_at: local('2026-12-09', '08:00').toISOString() }, '2026-12-07')) === JSON.stringify({ min: '2026-12-07', max: '2026-12-07' }), 'Done on: a task made "in the future" (a clock error) gets today alone')
      ok(doneAtOnDay(closed, '2026-12-01', now) === local('2026-12-01', '14:32').toISOString(), 'Done on: the tick\'s time of day on the picked day')
      ok(doneAtOnDay({ ...closed, completed_at: local('2026-12-01', '21:10').toISOString() }, '2026-12-07', now) === now.toISOString(), 'Done on: today with an evening tick from an earlier day is capped at now, never the future')
      ok(doneAtOnDay(closed, '2026-11-20', now) === closed.created_at, 'Done on: the day it was made, before the time it was made, is the time it was made')
    }
    // A late tick (owner, 14.12.2026: "if I have completed a task on some day but it was a task from 2 days ago maybe i
    // did that 2 days ago and forgot to mark. need a solution quick simple."): the Done toast offers the task's own day.
    {
      const local = (d, t) => new Date(`${d}T${t}`)
      const today = '2026-12-14'
      const ticked = { status: 'done', completed_at: local(today, '09:10').toISOString(), created_at: local('2026-12-01', '08:00').toISOString(),
        due_date: '2026-12-12', source_type: null, hevy_routine_id: null, schedule_block_id: null, occurrence_date: null }
      const late = (t, slot = null) => lateTickDay(t, plainOwnDay(t, slot), today)
      ok(late(ticked) === '2026-12-12', 'late tick: an overdue task offers its due day')
      ok(late({ ...ticked, due_date: today }) === null, 'late tick: a task of today offers nothing')
      ok(late({ ...ticked, due_date: '2026-12-20' }) === null, 'late tick: a task of a day to come offers nothing')
      ok(late({ ...ticked, due_date: null }) === null, 'late tick: an undated task offers nothing')
      ok(late({ ...ticked, due_date: '2026-12-20' }, { date: '2026-12-11', end_date: null }) === '2026-12-11', 'late tick: its slot\'s day before a later deadline')
      ok(late(ticked, { date: today, end_date: null }) === null, 'late tick: a slot today offers nothing, whatever the due')
      ok(late(ticked, { date: '2026-12-10', end_date: '2026-12-13' }) === '2026-12-13', 'late tick: an event over several days offers its last day')
      ok(late(ticked, { date: '2026-12-10', end_date: '2026-12-16' }) === null, 'late tick: an event still going on offers nothing')
      ok(late({ ...ticked, created_at: local('2026-12-13', '08:00').toISOString() }) === null, 'late tick: a day before the task was made offers nothing (Done on\'s limit)')
      ok(late({ ...ticked, status: 'open', completed_at: null }) === null, 'late tick: an untick offers nothing')
      ok(late({ ...ticked, completed_at: local('2026-12-13', '22:00').toISOString() }) === null, 'late tick: a task closed on another day offers nothing')
      // A repeat's day: its occurrence date (useRepeatDay), never its due or slot through the plain tick.
      const day = { ...ticked, due_date: '2026-12-12', schedule_block_id: 'r1', occurrence_date: '2026-12-12' }
      ok(plainOwnDay(day, null) === null, 'late tick: the plain tick never dates a repeat\'s day (useRepeatDay does)')
      ok(lateTickDay(day, '2026-12-12', today) === '2026-12-12', 'late tick: a repeat\'s past day offers its occurrence date')
      ok(lateTickDay(day, today, today) === null, 'late tick: a repeat\'s day of today offers nothing')
      {
        const old = { ...day, created_at: local('2026-11-01', '09:00').toISOString() }
        const back = n => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
        ok(lateTickDay(old, back(7), today) === back(7) && lateTickDay(old, back(8), today) === null && lateTickDay(old, back(30), today) === null,
          'late tick: only a day of the last 7 is offered (a task 8 or 30 days old ticked now offers no day)')
      }
      ok(lateTickDay({ ...day, created_at: local(today, '09:10').toISOString() }, '2026-12-12', today) === null,
        'late tick: a repeat\'s day whose task the tick made today offers nothing (Done on\'s limit: not before the task was made)')
      // A training session: Done on never takes one (its session or its Hevy workout closes it).
      ok(lateTickDay({ ...ticked, hevy_routine_id: 'h1' }, '2026-12-12', today) === null, 'late tick: a training session offers nothing (Done on refuses it)')
      ok(plainOwnDay({ ...ticked, hevy_routine_id: 'h1' }, null) === null, 'late tick: a training session has no plain own day')
      // Every way in: the one tick (useTaskActions → useToggleTask) and every repeat day's tick (useRepeatDay) offer it,
      // with one button, and its tap is Done on.
      const fs = require('fs')
      const src = f => fs.readFileSync(require('path').join(__dirname, '..', f), 'utf8')
      const todos = src('src/features/todo/hooks/useTodos.ts') + src('src/features/todo/hooks/keptTaskWrites.ts')
      const items = src('src/features/items/useItems.ts') + src('src/features/items/keptRepeatDay.ts')
      const actions = src('src/features/todo/hooks/useTaskActions.ts')
      ok(/lateTickDay\(r\.task, plainOwnDay\(r\.task, slot\), todayStr\(\)\)/.test(todos) && /toast\.doneOffer\(doneMessage\(r\.outcomes, r\.next\?\.due_date, true\), lateTickStep\(day, \(\) => \{ void doneOn\.setDoneOn\(r\.task, day\) \}\)\)/.test(todos),
        'late tick: a task\'s tick keeps its words and adds the day; its tap is Done on')
      ok(/lateTickDay\(task, v\.date, today\)/.test(items) && /toast\.doneWith\('Day done', lateTickStep\(late\.day, \(\) => \{ void doneOn\.setDoneOn\(late\.task, late\.day\) \}\), undoIt\)/.test(items),
        'late tick: a repeat day\'s tick keeps its Undo and adds the day ("Day done · On … · Undo"); its tap is Done on')
      ok(/dropLateTickOffer\(id\)\s+if \(!isDone\)/.test(todos) && /if \(day && !newer\) lateTickOffered\(id, /.test(todos) && /if \(a\.changed\) dropLateTickOffer\(a\.taskId\)/.test(items),
        'late tick: its offer goes with the tick (unticked, skipped or cancelled: nothing to date any more)')
      ok(/const doneOn = useDoneOn\(\)/.test(actions) && /const setDoneOn = doneOn\.setDoneOn/.test(actions), 'late tick: the item screen\'s Done on is the same action')
      ok(/const on = `On \$\{formatWeekdayDate\(day\)\}`/.test(todos) && /tip: `\$\{on\} /.test(todos), 'late tick: "On <weekday> DD.MM.YYYY", its tip starting with its words')
    }
  }

  // ── 4. deleted rows helpers ─────────────────────────────────────────────
  {
    const snap = { v: 1, root: 'games', deleted: 1, groups: [{ table: 'games', pk: 'id', rows: [{ id: 'g' }] }, { table: 'game_platforms', pk: 'id', rows: [{ id: 'p1' }, { id: 'p2' }] }], links: [], touched: [], hidden: ['secret_table'] }
    ok(rowsOf(snap, 'game_platforms').length === 2 && rowsOf(null, 'x').length === 0, 'rowsOf reads one table\'s deleted rows')
    ok(notRestoredNote(snap, { restored: 3, relinked: 0, skipped: ['scrape_decisions'] }, { scrape_decisions: 'its ScreenScraper history' }) === 'Not brought back: secret table, its ScreenScraper history', 'what didn\'t come back is named plainly')
    ok(notRestoredNote({ ...snap, hidden: [] }, { restored: 3, relinked: 0, skipped: [] }) === '', 'nothing to say when everything came back')
    const clean = { ...snap, hidden: [] }
    const total = clean.groups.reduce((n, g) => n + g.rows.length, 0)
    ok(restoreAnswer(clean, { restored: total, relinked: 0, skipped: [] }) === '', 'everything back: Undo just says "Restored"')
    ok(JSON.stringify(restoreAnswer(clean, { restored: 0, relinked: 0, skipped: [] })) === JSON.stringify({ nothing: "Not restored — it's already there again" }), 'nothing back (it exists again): said instead of "Restored"')
    ok(restoreAnswer(clean, { restored: total - 1, relinked: 0, skipped: [] }) === '1 already there', 'some rows already there are counted')
    ok(typeof restoreAnswer(clean, { restored: 0, relinked: 0, skipped: [clean.groups[0].table] }) === 'object', 'nothing back because it may not be written: not "Restored" either')
  }

  // ── 5. guards ───────────────────────────────────────────────────────────
  const read = p => fs.readFileSync(path.join(root, p), 'utf8')
  const primitive = read('src/shared/hooks/useMutationWithFeedback.ts')
  ok(/refresh = 'background'/.test(primitive) && /if \(refresh === 'wait'\) await refreshed/.test(primitive), 'mutations resolve when the write answers; the refresh runs on its own')
  ok(/\{ successMessage: .*silent\?: never \}\s*\|\s*\{ silent: string/s.test(primitive), 'a mutation must give a result message or a reason to stay silent')
  ok(!/supabase\.auth\.getUser\(\)/.test(read('src/shared/utils/requireUser.ts')), 'requireUser reads the local session (no auth round trip per save)')

  // Every raw `.delete()` left in the client — how many per file, and why
  // none is a user delete with Undo. A new one (also in a listed file) fails
  // here until it goes through the flow or is counted with its reason.
  const ALLOWED_RAW_DELETES = {
    'src/features/ai/chat/chatApi.ts': [1, 'the Undo of a task or food line Ask AI just added after the owner\'s Confirm (removeCreatedRow): the undo itself, nothing to ask'],
    'src/features/diary/api/diaryChecksApi.ts': [1, 'Undo of a Check your day answer (224): "Noted · Undo" takes the answer just stored back — the undo itself, nothing to ask'],
    'src/features/health/api/sleepConfirmApi.ts': [1, 'Undo of "It\'s complete" (164): takes the confirmation back from the toast\'s Undo — the undo itself, nothing to ask'],
    'src/shared/utils/logError.ts': [1, 'trims old error logs'],
    'src/shared/utils/deletedRows.ts': [1, 'the shared delete itself (fallback before migration 144)'],
    'src/features/training/api/trainingPlanApi.ts': [2, 'Undo skip (the undo itself)'],
    'src/features/training/api/trainingReviewsApi.ts': [1, 'the Undo of a review just closed (250), also when its save\'s answer was lost (the undo itself)'],
    'src/features/training/api/athleteProfileApi.ts': [1, 'saving the current program replaces its rows'],
    'src/features/todo/api/googleTasksOutbox.ts': [1, 'a delivered outbox row'],
    'src/features/todo/api/googleTaskListsApi.ts': [1, 'the list deleted on Google (no Undo: confirmDelete says so)'],
    'src/features/recipes/api/recipesApi.ts': [1, 'saving a recipe replaces its ingredient lines (fallback before 123)'],
    'src/features/recipes/api/mealPlanApi.ts': [1, 'the legacy plan table before migration 061'],
    'src/features/recipes/api/foodLogApi.ts': [2, 'a star toggled off (favourite); Undo of Remove from Recent (the undo itself: the row that tap just wrote)'],
    'src/features/supplements/api/supplementsApi.ts': [1, 'Undo of a supplement Take (the undo itself: the lines that Take just wrote)'],
    'src/features/health/api/manualSleepApi.ts': [2, 'a night added by hand: a correction in another time zone takes the earlier entry it replaces away, and its Undo the rows that save just wrote; removing one goes through useRowsDelete'],
    'src/features/media/reminders/remindersApi.ts': [1, 'a reminder bell toggled off'],
    'src/features/media/api/watchedEpisodesApi.ts': [1, 'Not watched (step 5 brings its Undo)'],
    'src/features/media/api/followsApi.ts': [1, 'a self-filling list deleted with its Trakt list (no Undo: confirmDelete says so); Stop filling and a rule\'s own delete go through useRowsDelete'],
    'src/features/home/api/transitStoreApi.ts': [2, 'a Home/Work place replaced by a new stop; recent searches trimmed'],
    'src/features/developer/api/logsApi.ts': [2, 'Clear all logs (no Undo: confirmDelete says so)'],
    'src/features/daily/api/waterApi.ts': [1, 'the water card\'s own Undo chip (the undo itself)'],
    'src/features/books/api/libraryApi.ts': [1, 'merging two books deletes the duplicate'],
    'src/features/books/api/koboControlApi.ts': [2, 'a Kobo sleep image (its file is deleted: no Undo) and its storage cleanup'],
    'src/features/books/api/booksApi.ts': [3, 'Kobo inbox housekeeping (files leave storage: no Undo)'],
    'src/features/shop/api/shopCategoryApi.ts': [2, 'Undo of a suggested category just added from a picker (the undo itself: its things move to its parent first), and Undo of Add the suggested categories (the rows it made, only those still empty and as made)'],
    'src/features/shop/api/shopStoresApi.ts': [3, 'a deal day\'s Reset to the app\'s rule (its own version goes; the toast\'s Undo puts it back — 191), the Undo of a first edit, and the Undo of a rule the owner just added (the undos themselves)'],
    'src/features/shop/api/shopApi.ts': [1, 'the Undo of "Money linked" and of a read receipt\'s links (deletes exactly the link ids that call made; its own toast is the question)'],
    'src/features/shop/api/shopPurchaseApi.ts': [1, 'the Undo of "Got 500 back" (the rebate just recorded goes again — the undo itself)'],
  }
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : [])
  const found = new Map()
  for (const f of walk('src')) {
    const n = read(f).split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l))
      .reduce((c, l) => c + (l.match(/\.delete\(\)/g) || []).length, 0)
    if (n) found.set(f.split(path.sep).join('/'), n)
  }
  for (const [f, n] of found) {
    const listed = ALLOWED_RAW_DELETES[f]
    ok(listed && listed[0] === n, `${f} has ${n} raw delete(s), ${listed ? listed[0] : 0} listed — use useRowsDelete / confirmDelete, or count it with its reason`)
  }
  for (const f of Object.keys(ALLOWED_RAW_DELETES)) ok(found.has(f), `${f} is listed but no longer deletes — take it off the list`)

  console.log(`verify-delete-flow: ${pass} passed${fail ? `, ${fail} FAILED` : ''}`)
  process.exit(fail ? 1 : 0)
})()
