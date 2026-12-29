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
 * 5. A stop's id (cleanup, 23.12.2026): the three questions about a stop are constants and the id travels as a
 *    GraphQL variable; only an exact NSR stop place id is sent at all; one request each, the same fields, the
 *    same answers.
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
    check('the app\'s usual retry is still one', /retry: \(failures, error\) => failures < 1 && /.test(src('src/app/queryClient.ts')))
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
  const answer = (status, body) => { global.fetch = async () => { calls++; return new Response(JSON.stringify(body ?? null), { status }) } }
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
    const fetches = (text) => (text.match(/await fetchWithin\(15_000, 'Entur', /g) || []).length
    check('every Entur request in the browser passes the gate first and reads a 429 through it', fetches(sources.journey) === 2 && (sources.journey.match(/enturGate\('(journey|geocoder)'\)\n  const res = await fetchWithin\(/g) || []).length === 2 && fetches(sources.vehicles) === 1 && /enturGate\('vehicles'\)\n  const res = await fetchWithin\(/.test(sources.vehicles)
      && (sources.journey.match(/if \(res\.status === 429\) throw enturBusy\('(journey|geocoder)'\)/g) || []).length === 2 && /if \(res\.status === 429\) throw enturBusy\('vehicles'\)/.test(sources.vehicles))
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])
    const others = walk(path.join(__dirname, '..', 'src')).filter(f => /api\.entur\.io/.test(fs.readFileSync(f, 'utf8'))).map(f => path.basename(f)).sort()
    check('no other file in the app talks to Entur', others.join() === 'apiRegistry.ts,enturGeocoder.ts,ruterApi.ts,vehicleApi.ts', others)
  }
  console.log('\n5 · a stop\'s id travels as a variable, never in the question\'s text (cleanup, 23.12.2026)')
  {
    later()
    const sent = []
    const capture = (body) => { sent.length = 0; global.fetch = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response(JSON.stringify(body), { status: 200 }) } }
    const ID = 'NSR:StopPlace:58366'
    const OTHER = 'NSR:StopPlace:58381'
    const flat = (text) => text.replace(/\s+/g, ' ').trim()
    // The questions as they were sent until 23.12.2026, the id (and the count) written into the text.
    const was = {
      position: id => `{ stopPlace(id: "${id}") { latitude longitude } }`,
      directions: id => `{ stopPlace(id: "${id}") { estimatedCalls( timeRange: 86400 numberOfDepartures: 20 ) { quay { id publicCode description } destinationDisplay { frontText } serviceJourney { line { publicCode } } } } }`,
      departures: (id, n) => `{ stopPlace(id: "${id}") { name estimatedCalls(timeRange: 72100, numberOfDepartures: ${n}) { realtime date stopPositionInPattern aimedDepartureTime expectedDepartureTime destinationDisplay { frontText } quay { id publicCode name description } serviceJourney { id line { publicCode transportMode presentation { colour textColour } situations { summary { value language } severity } } } } } }`,
    }
    /** The question sent, with its variables put back where they were written: must be the old text. */
    const filled = (body) => flat(body.query).replace(/^query\([^)]*\) /, '').replace(/\$id\b/g, JSON.stringify(body.variables.id)).replace(/\$n\b/g, String(body.variables.n))
    const texts = {}

    capture({ data: { stopPlace: { latitude: 59.911898, longitude: 10.75038 } } })
    const at = await A.fetchStopPosition(ID)
    texts.position = sent[0]?.body.query
    check('a stop\'s position: one request, a constant question, the id as its variable', sent.length === 1 && sent[0].body.query === 'query($id: String!) { stopPlace(id: $id) { latitude longitude } }' && JSON.stringify(sent[0].body.variables) === `{"id":"${ID}"}`, sent[0]?.body)
    check('…the same question as before, and the same answer', filled(sent[0].body) === was.position(ID) && JSON.stringify(at) === '{"lat":59.911898,"lon":10.75038}', [filled(sent[0].body), at])

    capture({ data: { stopPlace: { estimatedCalls: [
      { quay: { id: 'NSR:Quay:7203', publicCode: 'A', description: null }, destinationDisplay: { frontText: 'Nydalen T' }, serviceJourney: { line: { publicCode: '37' } } },
      { quay: { id: 'NSR:Quay:7203', publicCode: 'A', description: null }, destinationDisplay: { frontText: 'Helsfyr' }, serviceJourney: { line: { publicCode: '21' } } },
      { quay: { id: 'NSR:Quay:7159', publicCode: '', description: 'i Tollbugata' }, destinationDisplay: { frontText: 'Nationaltheatret' }, serviceJourney: { line: { publicCode: '70' } } },
    ] } } })
    const hints = await A.fetchStopDirections(ID)
    texts.directions = sent[0]?.body.query
    check('a stop\'s directions: one request, a constant question, the id as its variable', sent.length === 1 && /^query\(\$id: String!\) \{\s+stopPlace\(id: \$id\) \{/.test(sent[0].body.query) && JSON.stringify(sent[0].body.variables) === `{"id":"${ID}"}`, sent[0]?.body)
    check('…the same question as before, and the same answer (two quays, every destination and line of each)', filled(sent[0].body) === was.directions(ID)
      && JSON.stringify(hints) === '[{"quayId":"NSR:Quay:7203","publicCode":"A","description":null,"destinations":["Nydalen T","Helsfyr"],"lines":["37","21"]},{"quayId":"NSR:Quay:7159","publicCode":null,"description":"i Tollbugata","destinations":["Nationaltheatret"],"lines":["70"]}]', [filled(sent[0].body), hints])

    const live = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/entur/journey-departures.json'), 'utf8'))
    capture(live)
    const shown = await A.fetchDepartures(ID, 24)
    texts.departures = sent[0]?.body.query
    check('the departures board: one request, a constant question, the id and the count as its variables', sent.length === 1 && /^query\(\$id: String!, \$n: Int!\) \{\s+stopPlace\(id: \$id\) \{\s+name\s+estimatedCalls\(timeRange: 72100, numberOfDepartures: \$n\) \{/.test(sent[0].body.query) && JSON.stringify(sent[0].body.variables) === `{"id":"${ID}","n":24}`, sent[0]?.body)
    check('…the same question as before, and a live answer is read as before', filled(sent[0].body) === was.departures(ID, 24) && shown.stopName === 'Jernbanetorget' && shown.departures.length === live.data.stopPlace.estimatedCalls.length && shown.departures[0].line === '3' && shown.departures[0].destination === 'Kolsås' && shown.departures[0].quayId === 'NSR:Quay:7184', [filled(sent[0].body), shown.departures[0]])
    capture(live)
    await A.fetchDepartures(ID)
    check('twelve departures when no count is given, as before', sent.length === 1 && sent[0].body.variables.n === 12 && filled(sent[0].body) === was.departures(ID, 12), sent[0]?.body.variables)

    // Another stop: the very same texts.
    capture({ data: { stopPlace: null } })
    await A.fetchStopPosition(OTHER)
    const samePosition = sent[0].body.query === texts.position && sent[0].body.variables.id === OTHER
    capture({ data: { stopPlace: null } })
    await A.fetchStopDirections(OTHER)
    const sameDirections = sent[0].body.query === texts.directions && sent[0].body.variables.id === OTHER
    capture({ data: { stopPlace: { name: 'Majorstuen', estimatedCalls: [] } } })
    await A.fetchDepartures(OTHER, 24)
    check('another stop gets the very same three texts: no id is ever part of one', samePosition && sameDirections && sent[0].body.query === texts.departures && sent[0].body.variables.id === OTHER && Object.values(texts).every(text => !/NSR:|\$\{/.test(text)), texts)
    const api = src('src/features/home/api/ruterApi.ts')
    check('…in the code too: no stop id is written into a stopPlace question', !/stopPlace\(id: "/.test(api) && (api.match(/stopPlace\(id: \$id\)/g) || []).length === 3 && /body:\s+JSON\.stringify\(\{ query, variables \}\)/.test(api))

    // Only an exact NSR stop place id is sent. Anything else — also text made to close the quotes — asks nothing.
    capture({ data: { stopPlace: { name: 'x', latitude: 1, longitude: 2, estimatedCalls: [] } } })
    const odd = ['', 'x', 'NSR:StopPlace:', 'NSR:StopPlace:58366") { name } other: stopPlace(id: "NSR:StopPlace:1', 'NSR:Quay:7202', 'NSR:GroupOfStopPlaces:1', 'KVE:TopographicPlace:0301', 'nsr:stopplace:58366', ' NSR:StopPlace:58366', 'NSR:StopPlace:58366 ', 'NSR:StopPlace:58366\n', 'NSR:StopPlace:58366\n") {']
    const answers = []
    for (const id of odd) {
      const where = await A.fetchStopPosition(id)
      const hintsFor = await A.fetchStopDirections(id)
      const board = await A.fetchDepartures(id, 24).then(() => 'answered', e => e.message)
      answers.push({ id, where, hints: hintsFor.length, board })
    }
    check('an id in any other shape (a quay, a group, an address, quotes, a line break): no request at all', sent.length === 0, sent.length)
    check('…and each read answers what such an id always got: no position, no directions, "Stop not found: …"', answers.every(a => a.where === null && a.hints === 0 && a.board === `Stop not found: ${a.id}`), answers)
    capture({ data: { stopPlace: null } })
    const unknown = await A.fetchDepartures('NSR:StopPlace:999999999', 24).then(() => 'answered', e => e.message)
    check('a well-formed id Entur does not know is asked, and says the same', sent.length === 1 && unknown === 'Stop not found: NSR:StopPlace:999999999', [sent.length, unknown])

    // The reads that take no id are as they were: their bodies have a question and nothing else.
    capture({ data: { nearest: { edges: [] }, trip: { tripPatterns: [] } } })
    await A.fetchNearestStops(59.91, 10.75)
    await A.fetchTrips(from, to, 8)
    check('nearby stops and trips send their question alone, as before', sent.length === 2 && sent.every(r => Object.keys(r.body).join() === 'query'), sent.map(r => Object.keys(r.body)))
    check('every request is still one POST to the Journey Planner under the app\'s name', sent.every(r => r.url === 'https://api.entur.io/journey-planner/v3/graphql' && r.init.method === 'POST' && r.init.headers['ET-Client-Name'] === C.ENTUR_CLIENT))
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
    check('the screens say it in the error\'s own words, with Try again', [['DeparturesTab', 'the departures'], ['RoutesTab', 'the routes'], ['CardTrips', 'the trips']].every(([f, what]) => src(`src/features/home/components/ruter/${f}.tsx`).includes(`<FailedRead what="${what}" error={error}`)) && /Rate limited — wait a moment/.test(src('src/features/home/components/ruter/StopSearchInput.tsx')))
  }

  console.log('\n6 · the trip question still writes its places into the text, so each value is checked at the last line (security review, 23.12.2026)')
  {
    // Past any wait an earlier section left behind.
    Date.now = () => realNow() + 10 * C.ENTUR_QUOTA_WAIT_MS
    const sent = []
    global.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ data: { trip: { tripPatterns: [] } } }), { status: 200 }) }
    const stop = (id) => ({ kind: 'stop', id, name: 'x' })
    const point = (lat, lon) => ({ kind: 'place', id: 'p', name: 'x', lat, lon })
    const refused = async (...args) => { sent.length = 0; try { await A.fetchTrips(...args); return false } catch (e) { return sent.length === 0 && /cannot be used for a trip search/.test(String(e.message)) } }
    const A1 = stop('NSR:StopPlace:58366'), B1 = stop('NSR:StopPlace:58381')
    sent.length = 0
    await A.fetchTrips(A1, stop('NSR:GroupOfStopPlaces:1'), 5, '2026-12-23T12:00:00.000Z', false, { walkSpeed: 1.3, maximumTransfers: 2 }, [stop('NSR:Quay:7203'), point(59.91, 10.75)])
    const text = sent[0]?.query ?? ''
    check('a well-formed trip (a stop place, a group of stop places, a quay and a coordinate) is asked, with every value in the text as before',
      sent.length === 1 && text.includes('{ place: "NSR:StopPlace:58366" }') && text.includes('{ place: "NSR:GroupOfStopPlaces:1" }') && text.includes('stopLocationIds: ["NSR:Quay:7203"]')
        && text.includes('latitude: 59.91, longitude: 10.75') && text.includes('dateTime: "2026-12-23T12:00:00.000Z"') && text.includes('walkSpeed: 1.3') && text.includes('maximumTransfers: 2'), text.slice(0, 400))
    const hostile = ['NSR:StopPlace:1" } to: { place: "NSR:StopPlace:2', 'NSR:StopPlace:1\n', 'nsr:StopPlace:1', 'NSR:StopPlace:', 'NSR:Stop Place:1', 'NSR:StopPlace:1}', '', 'NSR:StopPlace:1 ', 'XNSR:StopPlace:1']
    const ids = []
    for (const id of hostile) ids.push(await refused(stop(id), B1), await refused(A1, stop(id)), await refused(A1, B1, 5, undefined, false, undefined, [stop(id)]))
    check('an id in any other shape (quotes, braces, a line break, a space, another prefix, no digits) is refused as from, to or via: the app\'s own words, nothing asked', ids.every(Boolean), ids)
    const nums = [
      await refused(point(NaN, 10), B1), await refused(point(59, Infinity), B1), await refused(point('59 } }', 10), B1), await refused(point(91, 10), B1),
      await refused(A1, B1, 5, '2026-12-23" arriveBy: true', false), await refused(A1, B1, 5, 'now', false),
      await refused(A1, B1, 5, undefined, false, { walkSpeed: '1 } {' }), await refused(A1, B1, 5, undefined, false, { walkSpeed: 1.3, maximumTransfers: NaN }), await refused(A1, B1, 1e9),
    ]
    check('a coordinate, a time, a walking speed, a transfer limit or a count that is not a plain value in range is refused the same way', nums.every(Boolean), nums)
    Date.now = realNow
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
