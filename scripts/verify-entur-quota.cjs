#!/usr/bin/env node
/*
 * Verification — Entur's 429 rule (22.12.2026).
 *
 * Entur's Rate Limiting page: "Clients should NOT implement a retry policy for quota violations" — wait for the
 * quota's window instead. A page in a browser can't read which kind of 429 it got (the headers aren't exposed),
 * so the app retries no 429 at all, and a read that repeats by itself waits a whole window after one.
 *
 * 1. The rule: a 429 is its own error with the message the screens already show; it is never retried; any other
 *    error keeps the app's one retry.
 * 2. The reads: the Journey Planner's and the place search's 429 throw that error — one request, no second —
 *    while a 500 is asked once more (run on a real query client).
 * 3. The hooks: departures and trips use the rule; the reads that never retried still don't; the board and the
 *    vehicle line wait a window after a 429.
 * 4. The wait is kept outside the queries, one per Entur service (security review, 22.12.2026): a new key, a
 *    reopened popup and a tap on Retry make no request inside it; another service is not held back.
 *
 *   Run:  node scripts/verify-entur-quota.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const { QueryClient } = require('@tanstack/query-core')
const A = require('../src/features/home/api/ruterApi.ts')
const C = require('../src/features/home/api/enturClient.ts')

let passed = 0
let failed = 0
const check = (name, cond, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

async function main() {
  console.log('1 · the rule')
  {
    const busy = new C.EnturBusy()
    check('a 429 is an Error with the message the screens already show', busy instanceof Error && busy.message === 'Rate limited — wait a moment and try again')
    check('the screens recognise it as before (the word "Rate")', busy.message.includes('Rate'))
    check('never retried', C.enturRetry(0, busy) === false && C.enturRetry(1, busy) === false)
    check('any other error keeps the app\'s one retry', C.enturRetry(0, new Error('EnTur 500')) === true && C.enturRetry(1, new Error('EnTur 500')) === false)
    check('the app\'s usual retry is still one', /retry: 1,/.test(src('src/app/queryClient.ts')))
    check('a repeating read waits one quota window after a 429 (2 minutes, the window on live answers), else keeps its pace',
      C.ENTUR_QUOTA_WAIT_MS === 120_000 && C.enturPace(60_000)({ state: { error: busy } }) === 120_000 && C.enturPace(60_000)({ state: { error: null } }) === 60_000 && C.enturPace(30_000)({ state: { error: new Error('x') } }) === 30_000)
  }

  console.log('\n2 · the reads, on a real query client')
  const realFetch = global.fetch
  const realNow = Date.now
  let clock = realNow()
  Date.now = () => clock
  /** Past every wait: each case starts with no service waiting. */
  const later = (ms = C.ENTUR_QUOTA_WAIT_MS + 1) => { clock += ms }
  let calls = 0
  const answer = (status, body) => { global.fetch = async () => { calls++; return { status, ok: status >= 200 && status < 300, json: async () => body } } }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } })
  const run = async (fn, key = ['t', Math.random()], retry = C.enturRetry) => {
    calls = 0
    let error = null
    try { await qc.fetchQuery({ queryKey: key, queryFn: fn, retry, retryDelay: 1, staleTime: 0 }) } catch (e) { error = e }
    return { calls, error }
  }
  const from = { kind: 'stop', id: 'NSR:StopPlace:58366', name: 'Jernbanetorget' }
  const to = { kind: 'stop', id: 'NSR:StopPlace:58381', name: 'Majorstuen' }
  const board = { data: { stopPlace: { name: 'Jernbanetorget', estimatedCalls: [] } } }
  {
    answer(429, {})
    let r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('departures, 429: one request, the 429 error, no retry', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls, error: String(r.error) })
    later()
    r = await run(() => A.fetchTrips(from, to, 8))
    check('trips, 429: one request, no retry', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls })
    later()
    r = await run(() => A.searchStops('Jernbanetorget'))
    check('the place search, 429: the same error', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls })

    later()
    answer(500, {})
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('departures, 500: asked once more, as before', r.calls === 2 && r.error && r.error.message === 'EnTur 500' && !(r.error instanceof C.EnturBusy), { calls: r.calls, error: String(r.error) })
    r = await run(() => A.fetchTrips(from, to, 8))
    check('trips, 500: asked once more, as before — a 500 starts no wait', r.calls === 2, { calls: r.calls })

    answer(200, board)
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('an answer: one request', r.calls === 1 && r.error === null, { calls: r.calls, error: String(r.error) })
  }

  console.log('\n4 · the wait holds outside the queries (security review, 22.12.2026)')
  {
    const V = require('../src/features/home/api/vehicleApi.ts')
    const setA = [{ id: 'BRA:ServiceJourney:a', date: '2026-12-22' }]
    const setB = [{ id: 'BRA:ServiceJourney:b', date: '2026-12-22' }]
    const setC = [{ id: 'BRA:ServiceJourney:c', date: '2026-12-22' }]
    const vehicles = (set) => run(() => V.fetchVehicles(set), ['vehicles', set[0].id], false)
    later()
    answer(429, {})
    let total = 0
    let r = await vehicles(setA); total += r.calls
    check('the vehicle line, 429 on the first set of departures: one request', r.calls === 1 && r.error instanceof C.EnturBusy, r.calls)
    r = await vehicles(setB); total += r.calls
    check('a departure leaves the board (a new key): no request, the same error', r.calls === 0 && r.error instanceof C.EnturBusy, r.calls)
    r = await vehicles(setC); total += r.calls
    later(30_000)
    qc.removeQueries({ queryKey: ['vehicles'] })   // the popup closed and reopened: its queries start over
    r = await vehicles(setA); total += r.calls
    check('another change, and the popup reopened 30 s later: still no request — one in the whole window (it was four)', r.calls === 0 && total === 1 && r.error instanceof C.EnturBusy, total)
    later(C.ENTUR_QUOTA_WAIT_MS - 30_001)
    r = await vehicles(setB)
    check('one millisecond before the window ends: still none', r.calls === 0, r.calls)
    later(2)
    answer(200, { data: { vehicles: [], timetables: [] } })
    r = await vehicles(setB)
    check('after the window (2 minutes from the 429): asked again — vehicles, then the records of the run without one', r.calls === 2 && r.error === null, { calls: r.calls, error: String(r.error) })

    // The departures board: another stop, and a tap on Retry, inside the wait.
    later()
    answer(429, {})
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24), ['departures', 'NSR:StopPlace:58366'])
    answer(200, board)
    const other = await run(() => A.fetchDepartures('NSR:StopPlace:58381', 24), ['departures', 'NSR:StopPlace:58381'])
    check('the board, 429, then another stop: no request inside the wait', r.calls === 1 && other.calls === 0 && other.error instanceof C.EnturBusy, [r.calls, other.calls])
    calls = 0
    let retryError = null
    try { await qc.refetchQueries({ queryKey: ['departures', 'NSR:StopPlace:58366'] }, { throwOnError: true }) } catch (e) { retryError = e }
    check('a tap on Retry inside the wait: the same message, no request', calls === 0 && retryError instanceof C.EnturBusy && retryError.message === 'Rate limited — wait a moment and try again', { calls, error: String(retryError) })
    const trips = await run(() => A.fetchTrips(from, to, 8))
    check('the same service\'s other reads wait too (trips: the Journey Planner)', trips.calls === 0 && trips.error instanceof C.EnturBusy, trips.calls)
    answer(200, { features: [] })
    const search = await run(() => A.searchStops('Jernbanetorget'))
    check('another service is not held back (the place search has its own quota)', search.calls === 1 && search.error === null, search.calls)
    answer(200, { data: { vehicles: [], timetables: [] } })
    const veh = await vehicles(setC)
    check('…nor is the vehicle line by the board\'s 429', veh.calls === 2 && veh.error === null, veh.calls)

    later()
    answer(429, {})
    await vehicles(setA)
    answer(200, board)
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('a 429 from the vehicle service never hides the departures board', r.calls === 1 && r.error === null, { calls: r.calls, error: String(r.error) })

    const client = src('src/features/home/api/enturClient.ts').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    check('the wait holds times only (nothing of the account, nothing stored): sign-out has nothing to clear', /const busyUntil: Partial<Record<EnturService, number>> = \{\}/.test(client) && !/localStorage|sessionStorage|indexedDB|supabase|user/i.test(client))
    const sources = { journey: src('src/features/home/api/ruterApi.ts'), vehicles: src('src/features/home/api/vehicleApi.ts') }
    const fetches = (text) => (text.match(/await fetch\(/g) || []).length
    check('every Entur request in the browser passes the gate first and reads a 429 through it', fetches(sources.journey) === 2 && (sources.journey.match(/enturGate\('(journey|geocoder)'\)\n  const res = await fetch\(/g) || []).length === 2 && fetches(sources.vehicles) === 1 && /enturGate\('vehicles'\)\n  const res = await fetch\(/.test(sources.vehicles)
      && (sources.journey.match(/if \(res\.status === 429\) throw enturBusy\('(journey|geocoder)'\)/g) || []).length === 2 && /if \(res\.status === 429\) throw enturBusy\('vehicles'\)/.test(sources.vehicles))
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])
    const others = walk(path.join(__dirname, '..', 'src')).filter(f => /api\.entur\.io/.test(fs.readFileSync(f, 'utf8'))).map(f => path.basename(f)).sort()
    check('no other file in the app talks to Entur', others.join() === 'apiRegistry.ts,enturGeocoder.ts,ruterApi.ts,vehicleApi.ts', others)
  }
  qc.clear()
  global.fetch = realFetch
  Date.now = realNow

  console.log('\n3 · the hooks')
  {
    const hooks = src('src/features/home/hooks/useTransitQueries.ts')
    const body = (name) => hooks.split(`export function ${name}(`)[1]?.split('\nexport ')[0] ?? ''
    check('departures and trips use the rule', /retry:\s+enturRetry/.test(body('useDepartures')) && /retry:\s+enturRetry/.test(body('useTrips')))
    check('the reads that never retried still never do', ['useNearbyStops', 'useStopSearch', 'useStopDirections', 'useStopPosition'].every(n => /retry:\s+false/.test(body(n))), ['useNearbyStops', 'useStopSearch', 'useStopDirections', 'useStopPosition'].filter(n => !/retry:\s+false/.test(body(n))))
    check('the departures board waits a window after a 429', /refetchInterval: enabled && live \? enturPace\(DEPARTURES_INTERVAL_MS\) : false/.test(body('useDepartures')))
    check('so does the vehicle line, which never retries', /enturPace\(VEHICLES_INTERVAL_MS\)/.test(src('src/features/home/hooks/useVehicles.ts')))
    const api = src('src/features/home/api/ruterApi.ts')
    check('every Entur read in the browser throws the one 429 error', !/throw new EnturBusy\(\)/.test(api) && !/status === 429\) throw new Error/.test(api) && /import \{ ENTUR_CLIENT, enturBusy, enturGate \} from '\.\/enturClient'/.test(api))
    check('the screens\' own wording is unchanged', /Rate limited — wait a moment and retry\./.test(src('src/features/home/components/ruter/DeparturesTab.tsx')) && /Rate limited — wait a moment/.test(src('src/features/home/components/ruter/StopSearchInput.tsx')))
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
