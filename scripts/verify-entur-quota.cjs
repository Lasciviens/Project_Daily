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
  {
    const realFetch = global.fetch
    let calls = 0
    const answer = (status, body) => { global.fetch = async () => { calls++; return { status, ok: status >= 200 && status < 300, json: async () => body } } }
    const run = async (fn) => {
      calls = 0
      const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } })
      let error = null
      try { await qc.fetchQuery({ queryKey: ['t', Math.random()], queryFn: fn, retry: C.enturRetry, retryDelay: 1 }) } catch (e) { error = e }
      qc.clear()
      return { calls, error }
    }
    const from = { kind: 'stop', id: 'NSR:StopPlace:58366', name: 'Jernbanetorget' }
    const to = { kind: 'stop', id: 'NSR:StopPlace:58381', name: 'Majorstuen' }

    answer(429, {})
    let r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('departures, 429: one request, the 429 error, no retry', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls, error: String(r.error) })
    r = await run(() => A.fetchTrips(from, to, 8))
    check('trips, 429: one request, no retry', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls })
    r = await run(() => A.searchStops('Jernbanetorget'))
    check('the place search, 429: the same error', r.calls === 1 && r.error instanceof C.EnturBusy, { calls: r.calls })

    answer(500, {})
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('departures, 500: asked once more, as before', r.calls === 2 && r.error && r.error.message === 'EnTur 500' && !(r.error instanceof C.EnturBusy), { calls: r.calls, error: String(r.error) })
    r = await run(() => A.fetchTrips(from, to, 8))
    check('trips, 500: asked once more, as before', r.calls === 2, { calls: r.calls })

    answer(200, { data: { stopPlace: { name: 'Jernbanetorget', estimatedCalls: [] } } })
    r = await run(() => A.fetchDepartures('NSR:StopPlace:58366', 24))
    check('an answer: one request', r.calls === 1 && r.error === null, { calls: r.calls, error: String(r.error) })
    global.fetch = realFetch
  }

  console.log('\n3 · the hooks')
  {
    const hooks = src('src/features/home/hooks/useTransitQueries.ts')
    const body = (name) => hooks.split(`export function ${name}(`)[1]?.split('\nexport ')[0] ?? ''
    check('departures and trips use the rule', /retry:\s+enturRetry/.test(body('useDepartures')) && /retry:\s+enturRetry/.test(body('useTrips')))
    check('the reads that never retried still never do', ['useNearbyStops', 'useStopSearch', 'useStopDirections', 'useStopPosition'].every(n => /retry:\s+false/.test(body(n))), ['useNearbyStops', 'useStopSearch', 'useStopDirections', 'useStopPosition'].filter(n => !/retry:\s+false/.test(body(n))))
    check('the departures board waits a window after a 429', /refetchInterval: enabled && live \? enturPace\(DEPARTURES_INTERVAL_MS\) : false/.test(body('useDepartures')))
    check('so does the vehicle line, which never retries', /enturPace\(VEHICLES_INTERVAL_MS\)/.test(src('src/features/home/hooks/useVehicles.ts')))
    const api = src('src/features/home/api/ruterApi.ts')
    check('every Entur read in the browser throws the one 429 error', (api.match(/if \(res\.status === 429\) throw new EnturBusy\(\)/g) || []).length === 2 && /if \(res\.status === 429\) throw new EnturBusy\(\)/.test(src('src/features/home/api/vehicleApi.ts')) && !/status === 429\) throw new Error/.test(api) && [api, src('src/features/home/api/vehicleApi.ts')].every(t => /import \{ ENTUR_CLIENT, EnturBusy \} from '\.\/enturClient'/.test(t)))
    check('the screens\' own wording is unchanged', /Rate limited — wait a moment and retry\./.test(src('src/features/home/components/ruter/DeparturesTab.tsx')) && /Rate limited — wait a moment/.test(src('src/features/home/components/ruter/StopSearchInput.tsx')))
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
