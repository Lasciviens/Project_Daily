// Checks the merged reads (src/shared/query/batchRead.ts and the reads built on it: a task's subtasks, a day's
// tasks, a day's slots): the keys asked at the same moment go out as ONE request, and every key still gets
// exactly the rows — and the order — its own read gives. Runs the real api modules against the harness's
// PostgREST copy and made-up data.
//   node scripts/verify-batch-read.cjs
process.env.TZ = 'Europe/Oslo' // a local day that is not a UTC day: "closed on a day" is cut at local midnight
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { batchRead, BATCH_ROW_LIMIT } = require('../src/shared/query/batchRead.ts')

let n = 0
const check = (name, ok, extra = '') => { assert.ok(ok, `${name} ${extra}`); n++ }
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true } catch { return false } }
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const settled = ps => Promise.allSettled(ps)
/** The next task: everything asked before it has gone out. */
const nextTask = () => new Promise(r => setTimeout(r, 0))

// ── 1. The helper ────────────────────────────────────────────────────────────

/** A reader over `rows` ({ k, v }) that notes what it was asked. */
function reader(rows, over = {}) {
  const asked = { one: [], many: [] }
  const read = batchRead({
    id: k => k,
    one: async k => { asked.one.push(k); return rows.filter(r => r.k === k) },
    many: async (keys, limit) => { asked.many.push({ keys: [...keys], limit }); return rows.filter(r => keys.includes(r.k)).slice(0, limit) },
    owns: (r, k) => r.k === k,
    ...over,
  })
  return { read, asked }
}
const ROWS = [{ k: 'b', v: 1 }, { k: 'a', v: 2 }, { k: 'c', v: 3 }, { k: 'a', v: 4 }, { k: 'b', v: 5 }, { k: 'a', v: 6 }]

async function helperChecks() {
  {
    const { read, asked } = reader(ROWS)
    const [a, b, c, none] = await Promise.all([read('a'), read('b'), read('c'), read('nothing')])
    check('keys asked at the same moment go out as one read, in the order asked', asked.many.length === 1 && same(asked.many[0].keys, ['a', 'b', 'c', 'nothing']) && asked.one.length === 0)
    check('…which asks for at most the row limit', asked.many[0].limit === BATCH_ROW_LIMIT && BATCH_ROW_LIMIT === 1000)
    check('each key gets its own rows, in the answer\'s order', same(a, [{ k: 'a', v: 2 }, { k: 'a', v: 4 }, { k: 'a', v: 6 }]) && same(b, [{ k: 'b', v: 1 }, { k: 'b', v: 5 }]) && same(c, [{ k: 'c', v: 3 }]))
    check('a key with no rows gets an empty list', same(none, []))
  }
  {
    const { read, asked } = reader(ROWS)
    const a = await read('a')
    check('a key asked alone runs the single read, never the merged one', same(asked.one, ['a']) && asked.many.length === 0 && a.length === 3)
    const b = await read('b')
    await nextTask()
    const c = await read('c')
    check('keys asked at different moments are separate reads', same(asked.one, ['a', 'b', 'c']) && asked.many.length === 0 && b.length === 2 && c.length === 1)
  }
  {
    const { read, asked } = reader(ROWS)
    const [a1, b, a2] = await Promise.all([read('a'), read('b'), read('a')])
    check('the same key asked twice at once is read once', asked.many.length === 1 && same(asked.many[0].keys, ['a', 'b']))
    check('…and both callers get the same rows, each in a list of its own', same(a1, a2) && a1 !== a2 && a1[0] === a2[0] && b.length === 2)
  }
  {
    const { read, asked } = reader(ROWS, { maxKeys: 2 })
    const got = await Promise.all(['a', 'b', 'c', 'x', 'y'].map(read))
    check('a request carries at most maxKeys keys; a key left over alone runs the single read',
      same(asked.many.map(m => m.keys), [['a', 'b'], ['c', 'x']]) && same(asked.one, ['y']) && same(got.map(r => r.length), [3, 2, 1, 0, 0]))
  }
  {
    // The second moment's asks must not join the first moment's request, even while it is still on its way.
    let release
    const gate = new Promise(r => { release = r })
    const { read, asked } = reader(ROWS, { many: async keys => { asked.many.push({ keys: [...keys] }); await gate; return ROWS.filter(r => keys.includes(r.k)) } })
    const first = Promise.all([read('a'), read('b')])
    await nextTask()
    const second = Promise.all([read('c'), read('a')])
    await nextTask()
    release()
    const [[a, b], [c, a2]] = await Promise.all([first, second])
    check('asks made while a merged read is on its way form the next one', same(asked.many.map(m => m.keys), [['a', 'b'], ['c', 'a']]) && a.length === 3 && b.length === 2 && c.length === 1 && a2.length === 3)
  }
  {
    const boom = new Error('boom')
    let fail = true
    const { read, asked } = reader(ROWS, { many: async keys => { asked.many.push({ keys: [...keys] }); if (fail) throw boom; return ROWS.filter(r => keys.includes(r.k)) } })
    const res = await settled([read('a'), read('b'), read('a')])
    check('a failed merged read fails no key: every key is read alone and gets its own answer', res.every(r => r.status === 'fulfilled') && res[0].value.length === 3 && res[1].value.length === 2 && res[2].value.length === 3)
    check('…one single read per key (the two asks for a share it), after the one merged try', same([...asked.one].sort(), ['a', 'b']) && asked.many.length === 1)
    fail = false
    const [a, b] = await Promise.all([read('a'), read('b')])
    check('…and the reader merges again at the next ask', a.length === 3 && b.length === 2 && asked.many.length === 2)
    const sync = reader(ROWS, { many: () => { throw boom } })
    const res2 = await settled([sync.read('a'), sync.read('b')])
    check('a merged read that throws at once is read alone too', res2.every(r => r.status === 'fulfilled') && res2[0].value.length === 3 && res2[1].value.length === 2)
  }
  {
    // The row limit: an answer as long as the limit may be cut, so nothing of it is used.
    const many = Array.from({ length: 1200 }, (_, i) => ({ k: ['a', 'b', 'c'][i % 3], v: i }))
    const { read, asked } = reader(many)
    const [a, b, c] = await Promise.all([read('a'), read('b'), read('c')])
    check('a merged answer as long as the row limit is not trusted: every key runs its single read', asked.many.length === 1 && same(asked.one, ['a', 'b', 'c']))
    check('…so no key loses a row (400 each, where the merged answer held 334 / 333 / 333)', [a, b, c].every(r => r.length === 400) && same(a, many.filter(r => r.k === 'a')))
    const edge = reader(many.slice(0, 999))
    const got = await Promise.all([edge.read('a'), edge.read('b'), edge.read('c')])
    check('one row under the limit is whole: used as it is', edge.asked.one.length === 0 && same(got.map(r => r.length), [333, 333, 333]))
    const full = reader(many.slice(0, 1000))
    await Promise.all([full.read('a'), full.read('b'), full.read('c')])
    check('exactly the limit may be cut: single reads', same(full.asked.one, ['a', 'b', 'c']))
  }
  {
    const boom = new Error('only b')
    const many = Array.from({ length: 1000 }, (_, i) => ({ k: i % 2 ? 'a' : 'b', v: i }))
    const { read } = reader(many, { one: async k => { if (k === 'b') throw boom; return many.filter(r => r.k === k) } })
    const res = await settled([read('a'), read('b')])
    check('in the fallback each key has its own answer and its own error', res[0].status === 'fulfilled' && res[0].value.length === 500 && res[1].status === 'rejected' && res[1].reason === boom)
    const thrower = reader(many, { one: k => { throw new Error(`sync ${k}`) } })
    const res2 = await settled([thrower.read('a'), thrower.read('b')])
    check('a single read that throws at once rejects only its caller', res2.every(r => r.status === 'rejected') && res2[0].reason.message === 'sync a' && res2[1].reason.message === 'sync b')
  }
  {
    // A row no asking key owns means the slicing rule and the database disagree: don't guess.
    const stray = [...ROWS, { k: 'A', v: 9 }]
    const { read, asked } = reader(stray, { many: async keys => { asked.many.push({ keys: [...keys] }); return stray.filter(r => keys.includes(r.k.toLowerCase())) } })
    const [a, b] = await Promise.all([read('a'), read('b')])
    check('a merged answer with a row that belongs to no asking key is not trusted: single reads', asked.many.length === 1 && same(asked.one, ['a', 'b']) && a.length === 3 && b.length === 2)
    const broken = reader(ROWS, { owns: () => { throw new Error('bad row') } })
    const [a2, b2] = await Promise.all([broken.read('a'), broken.read('b')])
    check('a slicing rule that throws: single reads, nobody left waiting', same(broken.asked.one, ['a', 'b']) && a2.length === 3 && b2.length === 2)
  }
  {
    // Keys that are objects: the id decides what is the same key.
    const asked = []
    const read = batchRead({
      id: k => k.day,
      one: async k => { asked.push(['one', k.day]); return ROWS.filter(r => r.k === k.day) },
      many: async keys => { asked.push(['many', ...keys.map(k => k.day)]); return ROWS.filter(r => keys.some(k => k.day === r.k)) },
      owns: (r, k) => r.k === k.day,
    })
    const [a, a2, b] = await Promise.all([read({ day: 'a' }), read({ day: 'a' }), read({ day: 'b' })])
    check('a key\'s id decides what is the same key', same(asked, [['many', 'a', 'b']]) && same(a, a2) && b.length === 2)
  }
}

// ── 2. The reads built on it, against made-up data ───────────────────────────

const OWNER = '00000000-0000-4000-8000-000000000001'
const TODAY = '2026-12-22'
const DAYS = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']
const tid = i => `7a5c0000-${String(i).padStart(4, '0')}-4000-8000-000000000000`
const bid = i => `b10c0000-${String(i).padStart(4, '0')}-4000-8000-000000000000`
/** Local midnight (Europe/Oslo) of a day, moved by `ms`, as the database writes an instant (microseconds, +00:00). */
const atLocalMidnight = (day, ms = 0, micro = '000') => new Date(new Date(`${day}T00:00:00`).getTime() + ms).toISOString().replace('Z', `${micro}+00:00`)

function madeUpTables() {
  const tasks = []
  let i = 0
  const task = over => {
    i++
    const row = {
      id: tid(i), user_id: OWNER, title: `Task ${i}`, status: 'open', section: 'backlog', domain: 'personal', due_date: null, due_time: null,
      sort_order: null, parent_task_id: null, completed_at: null, schedule_block_id: null, occurrence_date: null, closed_reason: null,
      hevy_workout_id: null, hevy_routine_id: null, first_plan_date: null,
      created_at: new Date(Date.UTC(2026, 10, 1, 8, 0, i)).toISOString(), ...over,
    }
    tasks.push(row)
    return row
  }
  // Each day: tasks in every order the list sorts by — a set order, the same order twice (ties), none — plus one
  // cancelled (never in the due read), one done on its day, one done the day after and one closed at the day's edges.
  DAYS.forEach((day, d) => {
    task({ due_date: day, sort_order: 3 })
    task({ due_date: day, sort_order: 1 })
    task({ due_date: day, sort_order: 1 })
    task({ due_date: day })
    task({ due_date: day, sort_order: 0, title: 'Call Ola Nordmann' })
    task({ due_date: day })
    task({ due_date: day, status: 'cancelled', completed_at: atLocalMidnight(day, 9 * 3_600_000) })
    task({ due_date: day, status: 'done', sort_order: 2, completed_at: atLocalMidnight(day, 15 * 3_600_000, '123') })
    if (d + 1 < DAYS.length) task({ due_date: day, status: 'done', completed_at: atLocalMidnight(DAYS[d + 1], 7 * 3_600_000) })
    // The edges of a local day: its first instant is the day's, the microsecond before it is the day before's.
    task({ status: 'done', title: `First instant of ${day}`, completed_at: atLocalMidnight(day, 0, '000') })
    task({ status: 'done', title: `Just into ${day}`, completed_at: atLocalMidnight(day, 0, '001') })
    task({ status: 'cancelled', closed_reason: 'missed', title: `Last instant before ${day}`, completed_at: atLocalMidnight(day, -1, '999') })
  })
  // Today's third read: overdue open tasks and undated ones parked in Today.
  task({ due_date: '2026-12-10', sort_order: 4, title: 'Overdue' })
  task({ due_date: '2026-12-21', status: 'waiting', title: 'Overdue since yesterday' })
  task({ section: 'today', title: 'Undated in Today' })
  task({ section: 'backlog', title: 'Undated in Backlog (not on any day)' })
  // Subtasks: parents with several, one and no children; children in set order, tied and without one; one cancelled.
  const parents = tasks.filter(t => t.due_date === TODAY && t.status === 'open').slice(0, 5)
  const child = (p, over) => task({ parent_task_id: parents[p].id, due_date: TODAY, ...over })
  child(0, { sort_order: 2, title: 'Buy tickets at Jernbanetorget' }); child(0, { sort_order: 0 }); child(0, {}); child(0, { sort_order: 2 }); child(0, { status: 'cancelled' })
  child(1, {}); child(1, { sort_order: 5, status: 'done', completed_at: atLocalMidnight(TODAY, 10 * 3_600_000) })
  child(3, { sort_order: 1 })
  // Slots: several a day (timed, tied, with no time), some tied to a task, on some days none.
  const time_blocks = []
  let b = 0
  const block = over => { b++; time_blocks.push({ id: bid(b), user_id: OWNER, title: `Slot ${b}`, category: 'daily', color: 'accent', duration_minutes: 30, start_time: null, task_id: null, end_date: null, ...over }) }
  DAYS.forEach((day, d) => {
    if (d === 5) return
    block({ date: day, start_time: '14:00:00' })
    block({ date: day, start_time: '08:30:00', task_id: tasks.find(t => t.due_date === day && t.status === 'done').id })
    block({ date: day })
    block({ date: day, start_time: '08:30:00' })
    if (d % 2) block({ date: day, start_time: '06:00:00', category: 'training', task_id: tasks.find(t => t.due_date === day && t.status === 'open').id })
  })
  return { tasks, time_blocks, parents }
}

const made = madeUpTables()
const store = new Store({ tables: { tasks: made.tasks, time_blocks: made.time_blocks }, relations: {}, ownerId: OWNER, log: () => {}, defaults: {} })
const calls = []
let failWhen = null // a test's own failure: (address) => boolean
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const address = decodeURIComponent(url.pathname.replace('/rest/v1/', '') + url.search)
  calls.push(address)
  if (failWhen && failWhen(address)) return new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), { status: 500, headers: { 'content-type': 'application/json' } })
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const res = handleRest(store, { method: init.method || 'GET', url, headers, body: init.body ? JSON.parse(init.body) : null }, {})
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })
const sent = () => calls.splice(0)

function loadApis() {
  const load = Module._load
  Module._load = function (request, parent, isMain) {
    if (/integrations\/supabase\/client$/.test(request)) return { supabase }
    if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: OWNER }) }
    return load.call(this, request, parent, isMain)
  }
  try {
    return { tasksApi: require('../src/features/todo/api/tasksApi.ts'), scheduleApi: require('../src/features/daily/api/scheduleApi.ts') }
  } finally { Module._load = load }
}

/** One key at a time, each alone at its moment: the read as it was before merging. */
async function oneByOne(keys, read) {
  const out = []
  for (const k of keys) { out.push(await read(k)); await nextTask() }
  return out
}
const ids = rows => rows.map(r => r.id)
/** The list's order as the database gives it: `by` in turn, a missing value last, ties in table order. */
const ordered = (rows, ...by) => rows.map((r, i) => ({ r, i })).sort((x, y) => {
  for (const [col, dir] of by) {
    const a = x.r[col], b = y.r[col]
    if (a === b) continue
    if (a == null) return 1
    if (b == null) return -1
    return (a < b ? -1 : 1) * dir
  }
  return x.i - y.i
}).map(x => x.r)
const paramsOf = address => new Map([...new URLSearchParams(address.slice(address.indexOf('?') + 1))])

async function apiChecks() {
  const { tasksApi, scheduleApi } = loadApis()
  const T = made.tasks
  const dayStart = day => new Date(`${day}T00:00:00`).getTime()
  const closedOn = day => ordered(T.filter(t => t.completed_at && Date.parse(t.completed_at) >= dayStart(day) && Date.parse(t.completed_at) < dayStart(day) + 86_400_000), ['completed_at', 1])
  const dueOn = day => ordered(T.filter(t => t.due_date === day && t.status !== 'cancelled'), ['sort_order', 1], ['created_at', -1])
  const carried = () => ordered(T.filter(t => ['open', 'in_progress', 'waiting'].includes(t.status) && ((t.due_date && t.due_date < TODAY) || (!t.due_date && t.section === 'today'))), ['sort_order', 1], ['created_at', -1])
  const dayList = day => [...new Map([...dueOn(day), ...closedOn(day), ...(day === TODAY ? carried() : [])].map(t => [t.id, t])).values()]

  // ── a day's tasks ──
  sent()
  const daysAlone = await oneByOne(DAYS, d => tasksApi.fetchTasksForDay(d, TODAY))
  const aloneCalls = sent()
  check('a day read alone sends the requests it sent before merging (due that day, closed that day; today also the overdue ones)',
    aloneCalls.length === DAYS.length * 2 + 1
    && aloneCalls[0] === 'tasks?select=*&due_date=eq.2026-12-20&status=neq.cancelled&order=sort_order.asc.nullslast,created_at.desc'
    && aloneCalls[1] === 'tasks?select=*&completed_at=gte.2026-12-19T23:00:00.000Z&completed_at=lt.2026-12-20T23:00:00.000Z&order=completed_at.asc'
    && aloneCalls.includes('tasks?select=*&status=in.(open,in_progress,waiting)&or=(due_date.lt.2026-12-22,and(due_date.is.null,section.eq.today))&order=sort_order.asc.nullslast,created_at.desc'),
    aloneCalls.slice(0, 2).join('\n'))
  check('the made-up days hold what the list is made of (ties, no order, done, cancelled, closed at the day\'s edges)',
    DAYS.every(d => dueOn(d).length >= 7 && closedOn(d).length >= 4) && carried().length === 15)
  check('…and each day alone is the list worked out from the rows here', DAYS.every((d, i) => same(ids(daysAlone[i]), ids(dayList(d)))))

  const daysTogether = await Promise.all(DAYS.map(d => tasksApi.fetchTasksForDay(d, TODAY)))
  const togetherCalls = sent()
  check('the same days asked together: one request for the due reads, one for the closed reads, today\'s overdue read as it was',
    togetherCalls.length === 3 && togetherCalls.filter(c => c.includes('due_date=in.(')).length === 1 && togetherCalls.filter(c => c.includes('or=(and(completed_at.gte.')).length === 1,
    togetherCalls.join('\n'))
  check('every day gets the same rows in the same order, field for field', same(daysTogether, daysAlone))
  check('…the day\'s first instant on that day, the microsecond before it on the day before',
    DAYS.every((d, i) => daysTogether[i].some(t => t.title === `First instant of ${d}`) && daysTogether[i].some(t => t.title === `Just into ${d}`) && !daysTogether[i].some(t => t.title === `Last instant before ${d}`))
    && daysTogether[0].some(t => t.title === 'Last instant before 2026-12-21'))
  const doneLate = T.find(t => t.due_date === '2026-12-20' && t.status === 'done' && closedOn('2026-12-21').includes(t))
  check('…a cancelled task only on the day it closed, a task done the day after on both days',
    DAYS.every((d, i) => daysTogether[i].filter(t => t.status === 'cancelled').every(t => closedOn(d).includes(T.find(x => x.id === t.id))))
    && [0, 1].every(i => daysTogether[i].some(t => t.id === doneLate.id)))

  // NEVER_HIDES: the merged request filters by nothing the single one doesn't.
  {
    const due = paramsOf(togetherCalls.find(c => c.includes('due_date=in.(')))
    const dueOne = paramsOf(aloneCalls[0])
    check('the merged due read: the same columns, filters and order; the days as a list; the row limit',
      same([...due.keys()].sort(), [...dueOne.keys(), 'limit'].sort()) && due.get('select') === '*' && due.get('status') === dueOne.get('status') && due.get('order') === dueOne.get('order')
      && due.get('due_date') === `in.(${DAYS.join(',')})` && due.get('limit') === '1000')
    const closed = paramsOf(togetherCalls.find(c => c.includes('or=(and(completed_at.gte.')))
    const span = d => `and(completed_at.gte.${new Date(`${d}T00:00:00`).toISOString()},completed_at.lt.${new Date(dayStart(d) + 86_400_000).toISOString()})`
    check('the merged closed read: each day\'s own two bounds and nothing else; the same order; the row limit',
      same([...closed.keys()].sort(), ['limit', 'or', 'order', 'select']) && closed.get('select') === '*' && closed.get('order') === 'completed_at.asc'
      && closed.get('or') === `(${DAYS.map(span).join(',')})` && closed.get('limit') === '1000')
  }

  // Days that are not neighbours, and a day asked twice.
  {
    const picked = ['2026-12-27', '2026-12-21', '2026-12-24', '2026-12-21']
    sent()
    const got = await Promise.all(picked.map(d => tasksApi.fetchTasksForDay(d, TODAY)))
    const c = sent()
    check('days in any order, with gaps and one twice: two requests, each day its own list', c.length === 2 && same(got.map(ids), picked.map(d => ids(dayList(d)))), c.join('\n'))
  }

  // ── a task's subtasks ──
  const parentIds = [...made.parents.map(p => p.id), tid(9999)]
  sent()
  const subsAlone = await oneByOne(parentIds, id => tasksApi.fetchSubtasks(id))
  const subAloneCalls = sent()
  check('subtasks of one task: the request as it was', subAloneCalls.length === parentIds.length
    && subAloneCalls[0] === `tasks?select=*&parent_task_id=eq.${parentIds[0]}&status=neq.cancelled&order=sort_order.asc.nullslast`, subAloneCalls[0])
  check('…and the rows worked out here (set order first, none last, the cancelled one left out)',
    same(subsAlone.map(ids), parentIds.map(p => ids(ordered(T.filter(t => t.parent_task_id === p && t.status !== 'cancelled'), ['sort_order', 1]))))
    && same(subsAlone.map(r => r.length), [4, 2, 0, 1, 0, 0]))
  const subsTogether = await Promise.all(parentIds.map(id => tasksApi.fetchSubtasks(id)))
  const subCalls = sent()
  check('every row\'s subtasks asked together: one request', subCalls.length === 1, subCalls.join('\n'))
  check('…with the same rows in the same order for each task, field for field', same(subsTogether, subsAlone))
  {
    const p = paramsOf(subCalls[0]), one = paramsOf(subAloneCalls[0])
    check('the merged subtask read: the same columns, filters and order; the tasks as a list; the row limit',
      same([...p.keys()].sort(), [...one.keys(), 'limit'].sort()) && p.get('select') === '*' && p.get('status') === 'neq.cancelled' && p.get('order') === one.get('order')
      && p.get('parent_task_id') === `in.(${parentIds.join(',')})` && p.get('limit') === '1000')
  }

  // ── a day's slots ──
  const slotDays = ['2026-12-19', ...DAYS]
  sent()
  const slotsAlone = await oneByOne(slotDays, d => scheduleApi.fetchTimeBlocks(d))
  const slotAloneCalls = sent()
  check('a day\'s slots read alone: the request as it was', slotAloneCalls.length === slotDays.length
    && slotAloneCalls[1] === 'time_blocks?select=*,task:tasks(status,hevy_workout_id,hevy_routine_id,closed_reason,first_plan_date)&date=eq.2026-12-20&order=start_time.asc.nullslast', slotAloneCalls[1])
  check('…and the rows worked out here (by start, no time last, ties in table order; a day without slots is empty)',
    same(slotsAlone.map(ids), slotDays.map(d => ids(ordered(made.time_blocks.filter(x => x.date === d), ['start_time', 1]))))
    && slotsAlone[0].length === 0 && slotsAlone[6].length === 0 && slotsAlone[1].length === 4 && slotsAlone[2].length === 5)
  check('…each with its task\'s state beside it', slotsAlone.flat().every(x => !('task' in x) && (x.task_id ? x.task_status === T.find(t => t.id === x.task_id).status : x.task_status === null)))
  const slotsTogether = await Promise.all(slotDays.map(d => scheduleApi.fetchTimeBlocks(d)))
  const slotCalls = sent()
  check('a week\'s days asked together: one request', slotCalls.length === 1, slotCalls.join('\n'))
  check('…with the same slots in the same order for each day, field for field', same(slotsTogether, slotsAlone))
  {
    const p = paramsOf(slotCalls[0]), one = paramsOf(slotAloneCalls[1])
    check('the merged slot read: the same columns and order; the days as a list; the row limit',
      same([...p.keys()].sort(), [...one.keys(), 'limit'].sort()) && p.get('select') === one.get('select') && p.get('order') === one.get('order')
      && p.get('date') === `in.(${slotDays.join(',')})` && p.get('limit') === '1000')
  }

  // ── a merged read that fails ──
  {
    failWhen = a => a.includes('=in.(') || a.includes('or=(and(completed_at')
    sent()
    const res = await settled([...['2026-12-23', '2026-12-24'].map(d => tasksApi.fetchTasksForDay(d, TODAY)), ...parentIds.slice(0, 3).map(id => tasksApi.fetchSubtasks(id)), ...['2026-12-23', '2026-12-24'].map(d => scheduleApi.fetchTimeBlocks(d))])
    const c = sent()
    check('a merged request the database refuses fails no read: each key is then read alone, as before merging (4 merged tries, then 9 single reads)',
      res.every(r => r.status === 'fulfilled') && c.length === 13 && c.filter(a => a.includes('=in.(') || a.includes('or=(and(completed_at')).length === 4, c.join('\n'))
    failWhen = a => a.includes('parent_task_id=eq.' + parentIds[1])
    const one = await settled([tasksApi.fetchSubtasks(parentIds[1])])
    check('a single read that fails is its caller\'s own error, as before', one[0].status === 'rejected' && one[0].reason.code === '57014')
    failWhen = null
    check('…and the next read works', same(await Promise.all(parentIds.map(id => tasksApi.fetchSubtasks(id))), subsAlone))
  }

  // ── an older database (before 167: no first_plan_date) ──
  {
    const before167 = async (input, init) => {
      const address = decodeURIComponent(new URL(typeof input === 'string' ? input : input.url).search)
      if (address.includes('first_plan_date')) return new Response(JSON.stringify({ code: '42703', message: 'column tasks_1.first_plan_date does not exist' }), { status: 400, headers: { 'content-type': 'application/json' } })
      return mockFetch(input, init)
    }
    const old = createClient('https://mock.supabase.co', 'mock', { global: { fetch: before167 }, auth: { persistSession: false, autoRefreshToken: false } })
    const swap = supabase.from
    supabase.from = (...a) => old.from(...a)
    try {
      sent()
      const got = await Promise.all(slotDays.map(d => scheduleApi.fetchTimeBlocks(d)))
      check('before migration 167 the merged slot read retries without the missing column, as the single read does',
        same(got.map(ids), slotsAlone.map(ids)) && sent().length === 1)
    } finally { supabase.from = swap }
  }

  // ── more rows than one answer holds ──
  {
    const big = made.parents.slice(0, 3).map(p => p.id)
    const extra = []
    for (let i = 0; i < 1050; i++) extra.push({ ...T.find(t => t.parent_task_id === big[0]), id: tid(20_000 + i).replace('7a5c0000', '7a5c0001'), parent_task_id: big[i % 3], sort_order: i % 7 ? i : null, title: `Step ${i}`, status: 'open' })
    T.push(...extra)
    const want = big.map(p => ids(ordered(T.filter(t => t.parent_task_id === p && t.status !== 'cancelled'), ['sort_order', 1])))
    sent()
    const got = await Promise.all(big.map(id => tasksApi.fetchSubtasks(id)))
    const c = sent()
    check('1,050 subtasks under three tasks: the merged answer is full, so each task is read alone',
      c.length === 4 && c[0].includes('parent_task_id=in.(') && c.slice(1).every(a => a.includes('parent_task_id=eq.')), c.map(a => a.slice(0, 80)).join('\n'))
    check('…and no row is cut (354 + 352 + 350)', same(got.map(ids), want) && same(got.map(r => r.length), [354, 352, 350]))
    T.splice(T.length - extra.length)

    // The day lists: 150 tasks due on each of eight days.
    const due = []
    DAYS.forEach((day, d) => { for (let i = 0; i < 150; i++) due.push({ ...T[0], id: tid(30_000 + d * 200 + i).replace('7a5c0000', '7a5c0002'), due_date: day, sort_order: i % 5 ? i : null, title: `Errand ${d}-${i}`, created_at: new Date(Date.UTC(2026, 10, 2, 8, 0, d * 200 + i)).toISOString() }) })
    T.push(...due)
    sent()
    const days = await Promise.all(DAYS.map(d => tasksApi.fetchTasksForDay(d, TODAY)))
    const dc = sent()
    check('1,200 more tasks due in the week: the merged due read is full, so each day\'s due read runs alone — the closed read stays merged',
      dc.filter(a => a.includes('due_date=in.(')).length === 1 && dc.filter(a => a.includes('due_date=eq.')).length === DAYS.length && dc.filter(a => a.includes('or=(and(completed_at')).length === 1 && dc.length === DAYS.length + 3)
    check('…and every day has all its rows, in order', same(days.map(ids), DAYS.map(d => ids(dayList(d)))) && days.every(r => r.length > 150))
    T.splice(T.length - due.length)
  }

  // ── the hooks still ask for one key each, under their own query key ──
  const todos = src('src/features/todo/hooks/useTodos.ts'), schedule = src('src/features/daily/hooks/useSchedule.ts')
  check('each task still asks for its own subtasks under its own key', /queryKey: qk\.tasks\.subtasks\((\w+)\),\s+queryFn: \(\) => fetchSubtasks\(\1\)/.test(todos))
  check('each day still asks for its own list under its own key', /queryKey: qk\.tasks\.day\((\w+), (\w+)\),\s+queryFn: \(\) => fetchTasksForDay\(\1, \2\)/.test(todos))
  check('each day still asks for its own slots under its own key', /queryKey: qk\.schedule\.day\((\w+)\),\s+queryFn: +\(\) => fetchTimeBlocks\(\1\)/.test(schedule))
  const tasksSrc = src('src/features/todo/api/tasksApi.ts')
  check('the merging lives in the api layer: no component or hook imports the helper',
    !/batchRead/.test(todos) && !/batchRead/.test(schedule) && /from '..\/..\/..\/shared\/query\/batchRead'/.test(tasksSrc))
}

;(async () => {
  await helperChecks()
  await apiChecks()
  console.log(`${n} passed, 0 failed`)
})().catch(e => { console.error(e.stack || e); process.exit(1) })
