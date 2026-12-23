#!/usr/bin/env node
/*
 * Verification — Health's raw points in one request (src/features/health/api/healthApi.ts, metricPoints.ts; migration
 * 245). fetchHealthMetricSeries and fetchHealthMetricsBatch paged the table 1,000 rows at a time; now one call answers
 * the whole window as columns. Every caller must get exactly the rows, in exactly the order, it got before.
 *
 * Runs the shipped api on the harness's PostgREST copy twice over the same made-up points — with the function, and
 * without it (the paged read as it was) — and compares the answers field for field; then what happens when the
 * function is missing, too big, failing or answers another shape. The database's own function is compared the same way
 * by scripts/verify-db-health-points.mjs. No real health numbers.
 *
 *   Run:  node scripts/verify-health-points.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { RPCS } = require('./harness/rpc.cjs')

let passed = 0
const failures = []
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true } catch { return false } }
function check(name, ok, detail = '') { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) } }

const OWNER = '00000000-0000-4000-8000-00000000a001'
let rows = [], answer = null, asked = []
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const name = url.pathname.replace('/rest/v1/', '')
  const method = init.method || 'GET'
  asked.push({ name, method })
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  if (name.startsWith('rpc/') && answer) return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
  const store = new Store({ tables: { health_metrics: rows }, relations: {}, ownerId: OWNER, log: () => {}, defaults: {} })
  const res = handleRest(store, { method, url, headers, body: null }, RPCS)
  return new Response(res.body, { status: res.status, headers: res.headers })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })

const API = require.resolve('../src/features/health/api/healthApi.ts')
/** The api as a freshly opened page has it (it remembers a missing function for the session). */
function freshApi() {
  delete require.cache[API]
  const load = Module._load
  Module._load = function (request, parent, isMain) {
    if (/integrations\/supabase\/client$/.test(request)) return { supabase }
    return load.call(this, request, parent, isMain)
  }
  try { return require(API) } finally { Module._load = load }
}

let seq = 0
const uuid = () => { seq = (seq * 48271 + 11) % 2147483647; return `${seq.toString(16).padStart(8, '0')}-0000-4000-8000-${(seq * 7 % 2147483647).toString(16).padStart(12, '0')}` }
const point = (metric_name, date, recorded_at, unit, source, value) => ({ id: uuid(), user_id: OWNER, metric_name, date, recorded_at, unit, source, source_family: 'apple', synced_at: recorded_at, value })
const iso = ms => new Date(ms).toISOString().replace('.000Z', '+00:00')
const DAY = 864e5, H = 36e5, START = Date.UTC(2026, 2, 1)
const dayOf = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Oslo' }).format(ms)

/** 120 days: an hourly metric with re-deliveries at one instant and a part-hour (8,640 rows), a small one, odd shapes. */
function madeUp() {
  const out = []
  for (let t = START; t < START + 120 * DAY; t += H) {
    const qty = 100 + (t / H) % 37 + 0.123456789
    out.push(point('step_count', dayOf(t), iso(t), 'count', "Ola's Apple Watch|Ola's iPhone", { qty }))
    out.push(point('step_count', dayOf(t), iso(t), 'count', "Ola's Apple Watch", { qty }))
    out.push(point('step_count', dayOf(t), iso(t + 2374e3), 'count', "Ola's Apple Watch", { qty: qty / 2 }))
    if ((t / H) % 24 === 7) out.push(point('resting_heart_rate', dayOf(t), iso(t), 'count/min', "Ola's Apple Watch", { qty: 55 }))
  }
  const t = Date.UTC(2026, 3, 10, 6)
  out.push(
    point('odd', '2026-04-10', iso(t), null, '', { qty: '12' }), point('odd', '2026-04-10', iso(t), 'mg "x"', 'Vekt på badet, 2. etasje', { qty: null }),
    point('odd', '2026-04-10', iso(t), '', 'manual', 7), point('odd', '2026-04-11', iso(t + DAY), null, 'manual', null),
    point('odd', '2026-04-12', iso(t - H), 'æøå', 'manual', [1, { a: 'b' }]), point('odd', '2026-04-12', iso(t + 2 * DAY), 'hr', 'manual', { totalSleep: 7.1, sleepStart: '2026-04-11 23:10:00 +0200' }),
  )
  return out
}

/** One question asked with the function and by pages; and what each needed. */
async function both(run) {
  answer = null; asked = []
  const whole = await run(freshApi()), one = asked
  answer = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.health_metric_points(p_from, p_metrics, p_to) in the schema cache' } }; asked = []
  const paged = await run(freshApi()), pages = asked
  answer = null
  return { whole, paged, one, pages, equal: same(whole, paged) }
}

async function main() {
  rows = madeUp()
  console.log('\n1 · the same rows, field for field')
  {
    const r = await both(a => a.fetchHealthMetricSeries('step_count', '2026-03-02', '2026-06-27'))
    check('8,493 rows of one metric (118 days, one of 23 hours), many at the same instant: the same rows in the same order', r.equal && r.whole.length === 8493, `${r.whole.length}`)
    check('…in one request, a GET (it was the first page, then eight more at once)', same(r.one, [{ name: 'rpc/health_metric_points', method: 'GET' }]) && r.pages.filter(p => p.name === 'health_metrics').length === 9)
    check('a row has the same fields in the same order as a table row', same(Object.keys(r.whole[0]), ['id', 'metric_name', 'date', 'recorded_at', 'unit', 'source', 'value']) && same(Object.keys(r.whole[0]), Object.keys(r.paged[0])))
  }
  {
    const r = await both(a => a.fetchHealthMetricSeries('odd', '2026-04-01', '2026-04-30'))
    check('no unit, an empty unit, an empty source, text or null for a number, a bare value, a list: as stored', r.equal && r.whole.length === 6 && r.whole.some(p => p.unit === null) && r.whole.some(p => p.unit === '') && r.whole.some(p => p.source === '') && r.whole.some(p => p.value === null))
  }
  for (const [name, metric, from, to, n] of [
    ['one day', 'step_count', '2026-04-10', '2026-04-10', 72], ['the night the clock goes forward (29.03.2026)', 'step_count', '2026-03-28', '2026-03-30', 213],
    ['a window without rows', 'step_count', '2020-01-01', '2020-02-01', 0], ['a metric nobody wrote', 'never_seen', '2026-03-01', '2026-06-30', 0], ['days the wrong way round', 'step_count', '2026-04-10', '2026-04-01', 0],
  ]) {
    const r = await both(a => a.fetchHealthMetricSeries(metric, from, to))
    check(`${name}: the same ${n} rows`, r.equal && r.whole.length === n, `${r.whole.length}`)
  }
  {
    const names = ['resting_heart_rate', 'step_count', 'odd', 'never_seen']
    const r = await both(a => a.fetchHealthMetricsBatch(names, '2026-04-01', '2026-05-15'))
    check('several metrics: each its own rows, a metric without rows an empty list, in the order asked', r.equal && same(Object.keys(r.whole), names) && r.whole.never_seen.length === 0 && r.whole.odd.length === 6 && r.whole.step_count.length > 3000)
    check('…in one request', r.one.length === 1)
    asked = []
    check('no metric asked: nothing is read', same(await freshApi().fetchHealthMetricsBatch([], '2026-04-01', '2026-05-15'), {}) && asked.length === 0)
  }

  console.log('\n2 · when the one answer can’t be had')
  const steps = a => a.fetchHealthMetricSeries('step_count', '2026-04-01', '2026-04-20')
  answer = null
  const right = await steps(freshApi())
  {
    const api = freshApi()
    answer = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function' } }; asked = []
    const first = await steps(api)
    check('the function isn’t there yet (a page opened during a deploy): read by pages, the same rows', same(first, right) && asked[0].name === 'rpc/health_metric_points')
    asked = []
    await steps(api)
    check('…and this page doesn’t ask for it again', asked.length > 0 && asked.every(q => q.name === 'health_metrics'))
  }
  for (const [name, code, status] of [['more than one answer holds (54000)', '54000', 413], ['out of time (57014)', '57014', 500]]) {
    const api = freshApi()
    answer = { status, body: { code, message: 'refused' } }; asked = []
    const got = await steps(api)
    answer = null; asked = []
    await steps(api)
    check(`${name}: read by pages, the same rows; the next read asks the function again`, same(got, right) && asked[0].name === 'rpc/health_metric_points')
  }
  for (const [name, code, status] of [['the session has ended', 'PGRST301', 401], ['no rights', '42501', 403]]) {
    answer = { status, body: { code, message: name } }; asked = []
    const err = await steps(freshApi()).then(() => null, e => e)
    check(`${name}: the read's own error, no second try by pages`, err?.code === code && asked.length === 1)
  }
  answer = null
  const good = RPCS.health_metric_points({ p_metrics: ['step_count'], p_from: '2026-04-01', p_to: '2026-04-20' }, new Store({ tables: { health_metrics: rows }, relations: {}, ownerId: OWNER, log: () => {}, defaults: {} }))
  const bent = change => { const c = structuredClone(good); change(c.step_count); return c }
  for (const [name, body] of [
    ['a list', []], ['null', null], ['text', 'x'], ['a column missing', bent(c => { delete c.unit })], ['a column one short', bent(c => { c.value.pop() })],
    ['a place outside its texts', bent(c => { c.source[3] = 9 })], ['a day that is no number', bent(c => { c.day[0] = null })],
    ['the ids one short', bent(c => { c.id.pop() })], ['a day sent as text', bent(c => { c.day[0] = '0' })], ['the metric null', { step_count: null }], ['an error\'s text', { message: 'x' }],
  ]) {
    answer = { status: 200, body }
    check(`an answer of another shape (${name}): read by pages, never a guessed list`, same(await steps(freshApi()), right))
  }
  answer = null

  console.log('\n3 · the code')
  const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
  const files = fs.readdirSync(path.join(__dirname, '../src'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f)).map(f => `src/${f.replace(/\\/g, '/')}`)
  check('the function is called in one place', same(files.filter(f => src(f).includes("rpc('health_metric_points'")), ['src/features/health/api/healthApi.ts']))

  console.log(`\nverify-health-points: ${passed} passed, ${failures.length} failed`)
  if (failures.length) process.exit(1)
}
main().catch(e => { console.error(e); process.exit(1) })
