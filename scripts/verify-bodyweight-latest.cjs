#!/usr/bin/env node
/*
 * Verification — the newest merged weight in one round trip (src/features/health/api/bodyweightApi.ts →
 * fetchLatestBodyweight; owner, 22.12.2026: "Yes, fix the bodyweight read too"). It was two rounds: each source's
 * newest day, then that day from every source. Now the first round also reads each source's newest rows and merges
 * the winning day's from them — and must answer exactly what the two rounds answered, in every case.
 *
 * So this runs the two-round logic as it was (kept here, for the comparison only) and the shipped read over the same
 * made-up data, through the harness's PostgREST copy, and compares the answers: named cases, then a few hundred
 * generated ones. It also counts the rounds. Europe/Oslo, so a local day is not a UTC day. No real health numbers.
 *
 *   Run:  node scripts/verify-bodyweight-latest.cjs
 */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const assert = require('assert')
const Module = require('module')
const { createClient } = require('@supabase/supabase-js')
const { Store, handleRest } = require('./harness/postgrest.cjs')
const { RPCS } = require('./harness/rpc.cjs')
const { localDayOf } = require('../src/shared/utils/dateUtils.ts')

let passed = 0
const failures = []
const same = (a, b) => { try { assert.deepStrictEqual(a, b); return true } catch { return false } }
function check(name, ok, detail = '') { if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) } }

// ── The made-up data and the mock database ──────────────────────────────────────────────────────────────────────
const OWNER = '00000000-0000-4000-8000-00000000a001'
let world = { tables: {}, missingReports: false, failing: null }
let store = null
let log = []          // one entry per request: { table, round }
let delivered = false, round = 0
function setWorld(w) {
  world = { missingReports: false, failing: null, ...w }
  store = new Store({ tables: { hevy_body_measurements: w.hevy ?? [], body_composition_reports: w.report ?? [], health_metrics: w.apple ?? [] }, relations: {}, ownerId: OWNER, log: () => {}, defaults: {} })
}
async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url)
  // The scale's rows of a span of days come through health_metric_points (245): the same table to these checks.
  const table = url.pathname.replace('/rest/v1/', '').replace('rpc/health_metric_points', 'health_metrics')
  // A request that starts after an answer has come back belongs to the next round trip.
  if (delivered) { round++; delivered = false }
  log.push({ table, round })
  await new Promise(r => setTimeout(r, 2))
  delivered = true
  const head = { 'content-type': 'application/json' }
  if (world.failing === table) return new Response(JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }), { status: 500, headers: head })
  if (world.missingReports && table === 'body_composition_reports') return new Response(JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.body_composition_reports' in the schema cache" }), { status: 404, headers: head })
  const headers = Object.fromEntries([...new Headers(init.headers || {}).entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const res = handleRest(store, { method: init.method || 'GET', url, headers, body: init.body ? JSON.parse(init.body) : null }, RPCS)
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers })
}
const supabase = createClient('https://mock.supabase.co', 'mock', { global: { fetch: mockFetch }, auth: { persistSession: false, autoRefreshToken: false } })

function loadApis() {
  const load = Module._load
  Module._load = function (request, parent, isMain) {
    if (/integrations\/supabase\/client$/.test(request)) return { supabase }
    return load.call(this, request, parent, isMain)
  }
  try { return { body: require('../src/features/health/api/bodyweightApi.ts'), health: require('../src/features/health/api/healthApi.ts') } } finally { Module._load = load }
}
const api = loadApis()

// ── The two rounds as they were (bodyweightApi.ts before 22.12.2026), for the comparison only ────────────────────
function isMissingTable(e) { return e?.code === '42P01' || e?.code === 'PGRST205' || /Could not find the table/i.test(e?.message ?? '') }
function localMidnightIso(date, addDays = 0) { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d + addDays).toISOString() }
async function twoRounds(onOrBefore) {
  let hevyQ = supabase.from('hevy_body_measurements').select('date').not('weight_kg', 'is', null)
  if (onOrBefore) hevyQ = hevyQ.lte('date', onOrBefore)
  let reportQ = supabase.from('body_composition_reports').select('measured_at')
  if (onOrBefore) reportQ = reportQ.lt('measured_at', localMidnightIso(onOrBefore, 1))
  const [hevyRes, reportRes, apple] = await Promise.all([
    hevyQ.order('date', { ascending: false }).limit(1),
    reportQ.order('measured_at', { ascending: false }).limit(1),
    api.health.fetchLatestHealthValue('weight_body_mass', onOrBefore),
  ])
  if (hevyRes.error) throw hevyRes.error
  if (reportRes.error && !isMissingTable(reportRes.error)) throw reportRes.error
  const candidates = []
  const hevyDate = hevyRes.data?.[0]?.date
  if (hevyDate) candidates.push(hevyDate)
  const reportAt = reportRes.error ? undefined : reportRes.data?.[0]?.measured_at
  const reportDate = localDayOf(reportAt)
  if (reportDate) candidates.push(reportDate)
  if (apple) candidates.push(apple.date)
  if (!candidates.length) return null
  const newest = candidates.sort().at(-1)
  const day = await api.body.fetchBodyweightSeries(newest, newest)
  return day.at(-1) ?? null
}

/** One read's outcome and what it cost: the answer (or that it failed), the requests and the round trips. */
async function run(fn, onOrBefore) {
  log = []; delivered = false; round = 0
  let out
  try { out = { answer: await fn(onOrBefore) } } catch (e) { out = { failed: e?.code ?? e?.message ?? String(e) } }
  return { ...out, requests: log.length, rounds: log.length ? Math.max(...log.map(l => l.round)) + 1 : 0, tables: log.map(l => l.table) }
}
async function both(onOrBefore) {
  const was = await run(twoRounds, onOrBefore)
  const now = await run(api.body.fetchLatestBodyweight, onOrBefore)
  return { was, now, equal: same(was.answer, now.answer) && was.failed === now.failed }
}

// ── Rows (made-up values) ───────────────────────────────────────────────────────────────────────────────────────
let seq = 0
// Ids in no particular order: the order inside a tie is the id's, never the order the rows were made in.
const id = () => { seq++; return `${String((seq * 7919) % 100000).padStart(8, '0')}-0000-4000-8000-${String(seq).padStart(12, '0')}` }
const hevy = (date, kg, o = {}) => ({ id: id(), user_id: OWNER, date, weight_kg: kg, fat_percent: o.fat ?? null, lean_mass_kg: o.lean ?? null, updated_at: o.at === undefined ? `${date}T07:30:00+00:00` : o.at })
const report = (at, kg, o = {}) => ({ id: id(), user_id: OWNER, measured_at: at, weight_kg: kg, body_fat_percent: o.fat ?? null, lean_body_mass_kg: o.lean ?? null })
const SCALE = 'Smart Scale App', HEVY_APP = 'Hevy'
const apple = (metric, date, at, qty, source = SCALE) => ({ id: id(), user_id: OWNER, metric_name: metric, date, recorded_at: at, unit: metric === 'body_fat_percentage' ? '%' : 'kg', source, value: qty === undefined ? {} : { qty } })
const weighIn = (date, hhmm, kg, fat, lean, source = SCALE) => {
  const at = `${date}T${hhmm}:00+01:00`
  return [apple('weight_body_mass', date, at, kg, source), ...(fat == null ? [] : [apple('body_fat_percentage', date, at, fat, source)]), ...(lean == null ? [] : [apple('lean_body_mass', date, at, lean, source)])]
}
const D = n => { const d = new Date(2026, 10, 1 + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

async function main() {
  // ── 1. Named cases ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1 · the same answer as the two rounds, case by case')
  const cases = []
  const add = (name, w, days = [undefined]) => cases.push({ name, w, days })
  add('no weight at all', {})
  add('Hevy only', { hevy: [hevy(D(3), 81.2), hevy(D(5), 80.9)] })
  add('the report only', { report: [report(`${D(4)}T06:10:00+00:00`, 81.4, { fat: 18.2, lean: 63.1 })] })
  add('Apple Health only', { apple: weighIn(D(6), '07:05', 80.7, 18.9, 62.8) })
  add('the scale and the report on one day: the scale wins, the report fills nothing it has', { apple: weighIn(D(6), '07:05', 80.7, 18.9, 62.8), report: [report(`${D(6)}T06:20:00+00:00`, 80.9, { fat: 18.1, lean: 63 })] })
  add('the scale and Hevy on one day', { apple: weighIn(D(6), '07:05', 80.7), hevy: [hevy(D(6), 80.5, { fat: 17.5 })] })
  add('the report and Hevy on one day', { report: [report(`${D(6)}T06:20:00+00:00`, 80.9)], hevy: [hevy(D(6), 80.5, { fat: 17.5, lean: 64 })] })
  add('all three on one day', { apple: weighIn(D(6), '07:05', 80.7), report: [report(`${D(6)}T06:20:00+00:00`, 80.9, { fat: 18.1 })], hevy: [hevy(D(6), 80.5, { fat: 17.5, lean: 64 })] })
  add('the weight from the scale, the fat % from the report, the lean mass from Hevy', { apple: [apple('weight_body_mass', D(6), `${D(6)}T07:05:00+01:00`, 80.7)], report: [report(`${D(6)}T06:20:00+00:00`, null, { fat: 18.1 })], hevy: [hevy(D(6), null, { lean: 64 })] })
  add('two weigh-ins on one day: the last weight, and an earlier fat % a later weight-only reading does not erase', { apple: [...weighIn(D(6), '07:05', 80.7, 18.9, 62.8), ...weighIn(D(6), '21:40', 81.3)] })
  add('several rows of each source on one day', {
    apple: [...weighIn(D(6), '07:05', 80.7, 18.9, 62.8), ...weighIn(D(6), '12:00', 81, 19.2), ...weighIn(D(6), '21:40', 81.3)],
    report: [report(`${D(6)}T06:20:00+00:00`, 80.9, { fat: 18.1 }), report(`${D(6)}T20:00:00+00:00`, 81.5, { lean: 63.3 })],
    hevy: [hevy(D(6), 80.5, { fat: 17.5 }), hevy(D(6), 80.6), hevy(D(6), null, { lean: 64 })],
  })
  // Rows of one instant: the order inside the tie is the id's, as in the series (the last one is the day's).
  add('three Hevy rows of one instant', { hevy: [hevy(D(6), 80.5, { at: null }), hevy(D(6), 80.6, { at: null }), hevy(D(6), 80.4, { at: null }), hevy(D(6), 80.9, { at: null }), hevy(D(6), 80.1, { at: null })] })
  add('reports of one instant', { report: [report(`${D(6)}T06:20:00+00:00`, 80.9), report(`${D(6)}T06:20:00+00:00`, 81.1), report(`${D(6)}T06:20:00+00:00`, 80.2), report(`${D(6)}T06:20:00+00:00`, 81.7)] })
  add('Apple Health rows of one instant', { apple: [80.7, 80.8, 80.3, 81.2, 80.1].map(v => apple('weight_body_mass', D(6), `${D(6)}T07:05:00+01:00`, v)) })
  add('rows Hevy wrote into Apple Health, of one instant', { apple: [80.7, 80.8, 80.3, 81.2, 80.1].map(v => apple('weight_body_mass', D(6), `${D(6)}T07:05:00+01:00`, v, HEVY_APP)) })
  add('a weight Hevy wrote into Apple Health is Hevy\'s, not the scale\'s', { apple: [...weighIn(D(6), '07:05', 80.2, null, null, HEVY_APP), ...weighIn(D(4), '07:00', 81, 19)], hevy: [hevy(D(6), 80.3)] })
  add('a row from Hevy and the scale together is the scale\'s; body fat as a fraction is a percentage', { apple: [apple('weight_body_mass', D(6), `${D(6)}T07:05:00+01:00`, 80.7, `${HEVY_APP}|${SCALE}`), apple('body_fat_percentage', D(6), `${D(6)}T07:05:00+01:00`, 0.187)] })
  add('each source newest on its own day: the newest day wins, whatever its source', { apple: weighIn(D(2), '07:05', 81.7, 19), report: [report(`${D(4)}T06:20:00+00:00`, 81.2, { fat: 18.4 })], hevy: [hevy(D(6), 80.5)] },
    [undefined, D(1), D(2), D(3), D(4), D(5), D(6), D(7)])
  add('on, before and after a measurement day', { apple: [...weighIn(D(3), '07:05', 81.5, 19.1, 62.5), ...weighIn(D(5), '07:10', 81.1, 18.8)], hevy: [hevy(D(4), 81.3)] }, [undefined, D(2), D(3), D(4), D(5), D(6)])
  add('a report late in the evening and one just after midnight: each on its own local day', { report: [report(`${D(4)}T22:30:00+00:00`, 81.2), report(`${D(5)}T23:20:00+00:00`, 81), report(`${D(3)}T21:59:00+00:00`, 81.6)] }, [undefined, D(3), D(4), D(5), D(6)])
  add('the newest day has no weight a person can have (pounds from the export): no weight is the answer, as before', { apple: [...weighIn(D(6), '07:05', 178.4 * 2.2), ...weighIn(D(4), '07:00', 81, 19)] })
  add('the newest report has no weight: its day decides and holds none', { report: [report(`${D(6)}T06:20:00+00:00`, null, { fat: 18.1 }), report(`${D(4)}T06:20:00+00:00`, 81.2)] })
  add('…unless another source weighed that day', { report: [report(`${D(6)}T06:20:00+00:00`, null, { fat: 18.1 })], hevy: [hevy(D(6), 80.5)] })
  add('a later Hevy row with no weight (fat only) is not the newest weight, but counts on its own day', { hevy: [hevy(D(7), null, { fat: 17 }), hevy(D(6), 80.5), hevy(D(6), null, { fat: 17.4 })] }, [undefined, D(6), D(7)])
  add('Apple Health\'s newest weight rows hold no number: the first five decide, as before', { apple: [...[1, 2, 3, 4, 5].map(i => apple('weight_body_mass', D(6), `${D(6)}T0${i}:00:00+01:00`, undefined)), ...weighIn(D(5), '07:00', 81, 19)] })
  add('…with a number among the five', { apple: [...[2, 3, 4, 5].map(i => apple('weight_body_mass', D(6), `${D(6)}T0${i}:00:00+01:00`, undefined)), ...weighIn(D(6), '01:00', 80.4), ...weighIn(D(5), '07:00', 81, 19)] })
  add('a row filed under a day its instant does not belong to (the phone abroad): its day is the row\'s own', { apple: [apple('weight_body_mass', D(5), `${D(6)}T02:00:00+01:00`, 80.4), apple('weight_body_mass', D(6), `${D(5)}T23:00:00+01:00`, 80.9), apple('body_fat_percentage', D(6), `${D(4)}T10:00:00+01:00`, 18.3)] }, [undefined, D(5), D(6)])
  add('fat % and lean mass rows on a day after the newest weight', { apple: [...weighIn(D(5), '07:00', 81, 19), apple('body_fat_percentage', D(7), `${D(7)}T07:00:00+01:00`, 18.2), apple('lean_body_mass', D(7), `${D(7)}T07:00:00+01:00`, 63)] }, [undefined, D(6), D(7)])
  add('the report table is missing (before migration 085): the other sources answer', { missingReports: true, apple: weighIn(D(6), '07:05', 80.7, 18.9), hevy: [hevy(D(6), 80.5, { lean: 64 })] })
  add('the report table is missing and nothing else is there', { missingReports: true })
  for (const c of cases) {
    const bad = []
    for (const day of c.days) {
      setWorld(c.w)
      const r = await both(day)
      if (!r.equal) bad.push(`${day ?? 'ever'}: was ${JSON.stringify(r.was.answer ?? r.was.failed)}, now ${JSON.stringify(r.now.answer ?? r.now.failed)}`)
    }
    check(`${c.name}${c.days.length > 1 ? ` (${c.days.length} days asked)` : ''}`, bad.length === 0, bad.join(' · '))
  }
  {
    setWorld({ apple: weighIn(D(6), '07:05', 80.7, 18.9, 62.8), report: [report(`${D(6)}T06:20:00+00:00`, 80.9, { fat: 18.1 })], hevy: [hevy(D(6), 80.5)] })
    const r = await both()
    check('…and the answers are real ones: the scale\'s weight with its own fat % and lean mass', r.now.answer?.kg === 80.7 && r.now.answer.source === 'scale' && r.now.answer.fatPct === 18.9 && r.now.answer.leanKg === 62.8 && r.now.answer.date === D(6), JSON.stringify(r.now.answer))
    setWorld({ apple: [apple('weight_body_mass', D(6), `${D(6)}T07:05:00+01:00`, 80.7)], report: [report(`${D(6)}T06:20:00+00:00`, null, { fat: 18.1 })], hevy: [hevy(D(6), null, { lean: 64 })] })
    const mixed = (await both()).now.answer
    check('…a weight from one source with the fat % and lean mass of the next that has them', mixed?.source === 'scale' && mixed.fatSource === 'report' && mixed.fatPct === 18.1 && mixed.leanSource === 'hevy' && mixed.leanKg === 64, JSON.stringify(mixed))
  }

  // ── 2. The round trips ────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2 · one round trip')
  {
    setWorld({ apple: [...weighIn(D(6), '07:05', 80.7, 18.9, 62.8), ...weighIn(D(4), '07:00', 81, 19)], report: [report(`${D(6)}T06:20:00+00:00`, 80.9, { fat: 18.1 })], hevy: [hevy(D(6), 80.5), hevy(D(2), 82)] })
    const r = await both(D(6))
    check('it was two round trips of three requests each', r.was.rounds === 2 && r.was.requests === 6, `${r.was.rounds} rounds, ${r.was.requests} requests`)
    check('now one round trip, of five requests (each source\'s newest day as before, and its newest rows beside it)', r.now.rounds === 1 && r.now.requests === 5, `${r.now.rounds} rounds, ${r.now.requests} requests`)
    check('…two to Hevy\'s table, one to the reports, two to Apple Health\'s', same([...r.now.tables].sort(), ['body_composition_reports', 'health_metrics', 'health_metrics', 'hevy_body_measurements', 'hevy_body_measurements']))
    setWorld({})
    const none = await both()
    check('no weight at all: still one round (it was one: nothing to read a day for)', none.now.rounds === 1 && none.was.rounds === 1 && none.now.answer === null && none.equal)
  }
  {
    // More rows on the newest day than the one round reads: the day is read again whole — and the answer is the same.
    const many = n => Array.from({ length: n }, (_, i) => weighIn(D(6), `${String(6 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`, 80 + (i % 7) / 10, 18 + (i % 5) / 10, 62 + (i % 3) / 10)).flat()
    setWorld({ apple: [...many(24), ...weighIn(D(4), '07:00', 81, 19)], hevy: [hevy(D(5), 80.9)] })
    const cut = await both()
    check('72 Apple Health rows on the newest day (the round reads 60): the day is read once more whole, the same answer', cut.equal && cut.now.rounds === 2 && cut.now.answer?.date === D(6), `${cut.now.rounds} rounds`)
    setWorld({ apple: [...many(20), ...weighIn(D(4), '07:00', 81, 19)] })
    const full = await both()
    check('exactly 60 rows on the newest day: nothing shows they are all, so it is read again (never a guess)', full.equal && full.now.rounds === 2)
    setWorld({ apple: [...many(19), ...weighIn(D(4), '07:00', 81, 19)] })
    const fits = await both()
    check('57 rows on the newest day and older ones behind them: one round', fits.equal && fits.now.rounds === 1)
    setWorld({ hevy: Array.from({ length: 25 }, (_, i) => hevy(D(6), 80 + i / 10, { at: `${D(6)}T${String(i).padStart(2, '0')}:00:00+00:00` })), apple: weighIn(D(3), '07:00', 81, 19) })
    const hv = await both()
    check('25 Hevy rows on the newest day (the round reads 20): read again whole, the same answer', hv.equal && hv.now.rounds === 2 && hv.now.answer?.kg === hv.was.answer?.kg)
    setWorld({ report: Array.from({ length: 23 }, (_, i) => report(`${D(6)}T${String(i).padStart(2, '0')}:10:00+00:00`, 80 + i / 10, { fat: 18 + i / 10 })) })
    const rp = await both(D(6))
    check('23 reports around the newest day (the round reads 20): read again whole, the same answer', rp.equal && rp.now.rounds === 2)
    setWorld({ hevy: [...Array.from({ length: 30 }, (_, i) => hevy(D(8 + i), null, { fat: 17 + i / 10 })), hevy(D(6), 80.5)], apple: weighIn(D(6), '07:00', 80.7, 19) })
    const later = await both()
    check('30 later Hevy rows with no weight hide the day\'s own: read again whole, the same answer', later.equal && later.now.rounds === 2 && later.now.answer?.date === D(6))
  }

  // ── 3. A failed read fails as it did ──────────────────────────────────────────────────────────────────────────
  console.log('\n3 · a failed read')
  for (const table of ['hevy_body_measurements', 'body_composition_reports', 'health_metrics']) {
    setWorld({ failing: table, apple: weighIn(D(6), '07:05', 80.7, 18.9), report: [report(`${D(6)}T06:20:00+00:00`, 80.9)], hevy: [hevy(D(6), 80.5)] })
    const r = await both()
    check(`${table} fails: the read fails, as before — never an answer from the sources left`, r.was.failed === '57014' && r.now.failed === '57014' && r.now.answer === undefined)
  }

  // ── 4. Generated cases ────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4 · generated data')
  {
    let state = 20261222
    const rnd = () => { state |= 0; state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const pick = list => list[Math.floor(rnd() * list.length)]
    const maybe = (p, v) => (rnd() < p ? v : null)
    const kg = () => pick([79.5, 80.1, 80.7, 81.3, 82, 12, 410, null])       // also no human weight, and none
    const fat = () => maybe(0.5, pick([17.5, 18.4, 19.2, 0.186, 1, 90]))
    const lean = () => maybe(0.4, pick([62.1, 63.4, 64, 9]))
    const clock = () => `${String(Math.floor(rnd() * 24)).padStart(2, '0')}:${pick(['00', '10', '30', '59'])}`
    const N = 400
    let bad = 0, firstBad = '', oneRound = 0, nulls = 0, sources = new Set()
    for (let n = 0; n < N; n++) {
      const dates = [D(1), D(2), D(3), D(4), D(5), D(6)].filter(() => rnd() < 0.7)
      const w = { hevy: [], report: [], apple: [], missingReports: rnd() < 0.06 }
      for (const date of dates) {
        for (let i = Math.floor(rnd() * 3); i > 0; i--) w.hevy.push(hevy(date, kg(), { fat: fat(), lean: lean(), at: pick([null, `${date}T${clock()}:00+00:00`]) }))
        for (let i = Math.floor(rnd() * 3); i > 0; i--) w.report.push(report(`${date}T${clock()}:00+00:00`, kg(), { fat: fat(), lean: lean() }))
        for (let i = Math.floor(rnd() * 4); i > 0; i--) {
          const at = `${pick([date, date, date, pick(dates)])}T${clock()}:00+01:00`
          const source = pick([SCALE, SCALE, HEVY_APP, `${HEVY_APP}|${SCALE}`, 'Other Scale'])
          const metric = pick(['weight_body_mass', 'weight_body_mass', 'body_fat_percentage', 'lean_body_mass'])
          const qty = metric === 'weight_body_mass' ? kg() ?? undefined : metric === 'body_fat_percentage' ? fat() ?? undefined : lean() ?? undefined
          w.apple.push(apple(metric, date, at, qty, source))
        }
      }
      const day = pick([undefined, undefined, D(0), D(1), D(2), D(3), D(4), D(5), D(6), D(7)])
      setWorld(w)
      const r = await both(day)
      if (!r.equal) { bad++; firstBad ||= `case ${n}, asked ${day ?? 'ever'}: was ${JSON.stringify(r.was.answer ?? r.was.failed)}, now ${JSON.stringify(r.now.answer ?? r.now.failed)}` }
      if (r.now.rounds === 1) oneRound++
      if (r.now.answer == null) nulls++; else sources.add(r.now.answer.source)
    }
    check(`${N} generated accounts (0–3 rows a source a day over six days, weights no person has, missing numbers, rows Hevy wrote, days asked on, before and after): the same answer every time`, bad === 0, `${bad} differ — ${firstBad}`)
    check('…every one in one round trip', oneRound === N, `${oneRound} of ${N}`)
    check('…and the cases are of every kind: each source wins somewhere, and some have no weight', sources.size === 3 && nulls > 10 && nulls < N - 50, `${[...sources].join(', ')}; ${nulls} with none`)
  }

  // ── 5. One path, the same keys ────────────────────────────────────────────────────────────────────────────────
  console.log('\n5 · the code')
  {
    const src = p => require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8')
    const code = src('src/features/health/api/bodyweightApi.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    check('the api holds one way to the newest weight (the two rounds as they were live in this script alone)', (code.match(/export async function fetchLatestBodyweight/g) ?? []).length === 1 && !/twoRounds|fetchLatestBodyweightOld|legacy/i.test(code))
    check('the day is merged by the series\' own rule and row readers (no second copy of a reading)', /return mergeBodyweight\(\{ scale: fromApple\.scale, report, hevy: \[\.\.\.hevy, \.\.\.fromApple\.hevy\] \}, \{ from: newest, to: newest \}\)\.at\(-1\) \?\? null/.test(code)
      && (code.match(/const hevyReading = /g) ?? []).length === 1 && (code.match(/const reportReading = /g) ?? []).length === 1 && /return rows\.map\(hevyReading\)/.test(code) && /return rows\.map\(reportReading\)/.test(code))
    check('a day that may hold more rows than were read is read whole, never merged from a part', /if \(!whole\) return \(await fetchBodyweightSeries\(newest, newest\)\)\.at\(-1\) \?\? null/.test(code))
    const hooks = src('src/features/health/hooks/useBodyweight.ts')
    check('the hook is as it was: the same key, read and stale time', /export const latestBodyweightQuery = \(onOrBefore\?: string\) => queryOptions\(\{\s+queryKey: qk\.health\.bodyweightLatest\(onOrBefore\),\s+queryFn:\s+\(\) => fetchLatestBodyweight\(onOrBefore\),\s+staleTime: STALE\.default,/.test(hooks))
  }

  console.log(`\nverify-bodyweight-latest: ${passed} passed, ${failures.length} failed`)
  process.exit(failures.length ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
