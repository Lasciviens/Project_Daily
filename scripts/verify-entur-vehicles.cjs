#!/usr/bin/env node
/*
 * Verification — where a departure's vehicle is (Entur's Vehicle Positions), 22.12.2026.
 *
 * 1. The question: a constant, the runs as variables; only runs with an exact id and day; each once,
 *    twelve at most, in a stable order.
 * 2. The answer (a trimmed live one, scripts/fixtures/entur/vehicles-v2.json): every field is checked,
 *    the vehicle that reported last wins, a finished run's vehicle is left out, an odd answer gives nothing.
 * 3. "N stops away": the vehicle's own stop number against the Journey Planner's (live pairs in
 *    journey-run-calls.json), and where the two disagree nothing is said.
 * 4. The words: delay from a minute up, how full only when the data says so, nothing for an unknown vehicle
 *    or an answer that is too old.
 * 6. The second source (owner, 22.12.2026: "A and B"): a run with no live vehicle may show its recorded stops —
 *    with the time, only while the run still reports (60 s), only the soonest six, never for a run with a vehicle.
 * 5. The wiring: the code loads with the popup only, one reader per list, only while the popup is open,
 *    twice a minute, never kept on the device, no WebSocket, and the service worker never answers it.
 * 7. The cleanup (23.12.2026): what the line is and when the run reported is a peek that opens on a tap, not a
 *    hover-only title; the line leaves its delay out where the row above already shows it; its times come from
 *    the app's one date format.
 *
 *   Run:  node scripts/verify-entur-vehicles.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const R = require('../src/features/home/api/vehicleRules.ts')

let passed = 0
let failed = 0
const check = (name, cond, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const ROOT = path.join(__dirname, '..')
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/entur', name), 'utf8'))

const live = fixture('vehicles-v2.json')
const jp = fixture('journey-run-calls.json')
const RUN = 'RUT:ServiceJourney:cb2b888d8d2dc435e08d8104b28b4430'
const DAY = '2026-12-22'

console.log('1 · the question')
{
  const q = R.VEHICLES_QUERY
  check('one constant question, the runs as a variable', /^query\(\$runs: \[ServiceJourneyIdAndDate\]\)/.test(q) && /vehicles\(serviceJourneyIdAndDates: \$runs, maxDataAge: "PT3M"\)/.test(q) && !q.includes('${'))
  const fields = [...q.replace(/^[^{]*\{/, '').matchAll(/[A-Za-z]+/g)].map(m => m[0])
  const known = ['vehicles', 'serviceJourneyIdAndDates', 'runs', 'maxDataAge', 'PT', 'M', 'serviceJourney', 'id', 'date', 'lastUpdated', 'vehicleStatus', 'delay', 'occupancyStatus', 'monitoredCall', 'stopPointRef', 'order', 'vehicleAtStop']
  check('only fields seen live (docs/integrations/entur.md): no position, speed or vehicle id', fields.every(f => known.includes(f)), fields.filter(f => !known.includes(f)))
  check('the silence limit is the same in the question and the rules (3 minutes)', R.VEHICLE_MAX_AGE_MS === 3 * 60_000)

  check('a run from the Journey Planner: its id, its day, the stop counted from 1, its quay',
    JSON.stringify(R.runAt({ id: RUN, date: DAY, position: 19, quayId: 'NSR:Quay:7202' })) === JSON.stringify({ id: RUN, date: DAY, order: 20, quayId: 'NSR:Quay:7202' }))
  check('the live departure and trip leg carry a run', !!R.runAt({ id: jp.departure.serviceJourney.id, date: jp.departure.date, position: jp.departure.stopPositionInPattern, quayId: jp.departure.quay.id })
    && !!R.runAt({ id: jp.leg.fromEstimatedCall.serviceJourney.id, date: jp.leg.fromEstimatedCall.date, position: jp.leg.fromEstimatedCall.stopPositionInPattern, quayId: jp.leg.fromEstimatedCall.quay.id }))
  const bad = [null, undefined, {}, { id: RUN }, { id: RUN, date: '22.12.2026' }, { id: 42, date: DAY }, { id: 'RUT:ServiceJourney:a") { x }', date: DAY },
    { id: 'RUT:Line:37', date: DAY }, { id: `RUT:ServiceJourney:${'a'.repeat(121)}`, date: DAY }, { id: RUN, date: `${DAY}T00:00` }]
  check('anything else is no run (a missing id, another kind of id, a date in another form, quotes)', bad.every(c => R.runAt(c) === null), bad.map(c => R.runAt(c)))
  const loose = R.runAt({ id: RUN, date: DAY, position: '19', quayId: 'NSR:StopPlace:58366' })
  check('a position or quay in another form is left unknown, the run stays', loose && loose.order === null && loose.quayId === null, loose)
  check('ids of every operator seen live pass', live.data.vehicles.every(v => R.runAt(v.serviceJourney)), live.data.vehicles.map(v => v.serviceJourney.id))

  const many = Array.from({ length: 20 }, (_, i) => ({ id: `RUT:ServiceJourney:${String(20 - i).padStart(2, '0')}`, date: DAY }))
  const asked = R.runsAsked([undefined, many[0], many[0], { id: 'x' }, ...many])
  check(`at most ${R.MAX_RUNS} runs, the first given`, asked.runs.length === 12 && R.MAX_RUNS === 12 && asked.runs.every(r => Number(r.id.slice(-2)) >= 9), asked.runs.map(r => r.id.slice(-2)))
  check('each run once; a call that is no run is skipped', new Set(asked.runs.map(r => r.id)).size === 12)
  check('the key is stable: the same runs in another order give the same key', R.runsAsked([...many.slice(0, 12)].reverse()).key === asked.key && asked.key.split(',').length === 12)
  check('the runs keep the order given (soonest first)', asked.runs.map(r => r.id.slice(-2)).join() === many.slice(0, 12).map(r => r.id.slice(-2)).join())
  check('only id and date travel (never the quay or the stop number)', asked.runs.every(r => Object.keys(r).join() === 'id,date'))
  check('nothing on screen: nothing to ask', R.runsAsked([]).runs.length === 0 && R.runsAsked([null, {}]).key === '')
}

console.log('\n2 · the answer (live, 22.12.2026)')
const byRun = R.parseVehicles(live)
const of = (prefix) => Object.entries(byRun).find(([k]) => k.startsWith(prefix))?.[1]
{
  check('eight runs from nine vehicles (two vehicles reported for one run)', Object.keys(byRun).length === 8 && live.data.vehicles.length === 9, Object.keys(byRun))
  const sjn = of('SJN:')
  check('of two vehicles on one run, the one that reported last', sjn && sjn.at === Date.parse('2026-12-22T16:28:00Z'), sjn)
  const nbu = of('NBU:ServiceJourney:b99eb57a')
  check('a bus on its way: the stop it heads for, by number and quay, not standing there', nbu && nbu.call.order === 12 && nbu.call.quayId === 'NSR:Quay:102016' && nbu.call.atStop === false && nbu.status === 'IN_PROGRESS' && nbu.delaySec === 350, nbu)
  const train = of('VYG:')
  check('a train: no stop named, its delay and how full it is', train && train.call === null && train.delaySec === 209 && train.occupancy === 'manySeatsAvailable', train)
  const nwy = of('NWY:')
  check('a bus standing at a stop (vehicleAtStop)', nwy && nwy.call.atStop === true && nwy.call.order === 1, nwy)

  const P = R.parseVehicles
  check('null, text, no data, no list: no vehicles, nothing thrown', [null, 'x', {}, { data: null }, { data: { vehicles: 'x' } }].every(a => Object.keys(P(a)).length === 0))
  const v = (over) => ({ serviceJourney: { id: RUN, date: DAY }, lastUpdated: '2026-12-22T16:30:00Z', vehicleStatus: null, delay: 0, occupancyStatus: 'noData', monitoredCall: null, ...over })
  const one = (over) => P({ data: { vehicles: [v(over)] } })[`${RUN}|${DAY}`]
  check('a vehicle without a run, or without a time it reported, is skipped', !one({ serviceJourney: null }) && !one({ serviceJourney: { id: 'x', date: DAY } }) && !one({ lastUpdated: 'soon' }) && !one({ lastUpdated: 5 }))
  check('a finished or cancelled run\'s vehicle is left out', !one({ vehicleStatus: 'COMPLETED' }) && !one({ vehicleStatus: 'CANCELLED' }) && !!one({ vehicleStatus: 'IN_PROGRESS' }))
  const odd = one({ delay: '350', occupancyStatus: 7, vehicleStatus: 3, monitoredCall: { stopPointRef: '<b>x</b>', order: 2.5, vehicleAtStop: 'true' } })
  check('fields in another form are dropped one by one, never trusted', odd && odd.delaySec === null && odd.occupancy === null && odd.status === null && odd.call.quayId === null && odd.call.order === null && odd.call.atStop === false, odd)
  check('a stop number of 0, below, or absurd is no number', [0, -3, 1000, NaN].every(n => one({ monitoredCall: { stopPointRef: 'NSR:Quay:1', order: n, vehicleAtStop: false } }).call.order === null))
  check('null entries in the list are skipped', Object.keys(P({ data: { vehicles: [null, 5, v({})] } })).length === 1)
  // However long Entur's lists are, only what the screen can use is read (security review, 22.12.2026).
  const flood = Array.from({ length: 300_000 }, (_, i) => v({ serviceJourney: { id: `RUT:ServiceJourney:f${i}`, date: DAY } }))
  const started = Date.now()
  const read = P({ data: { vehicles: flood } })
  check(`a list of 300 000 vehicles: the first ${R.MAX_VEHICLES_READ} are read, the rest ignored, in no time`, R.MAX_VEHICLES_READ === 50 && Object.keys(read).length === 50 && !!read[`RUT:ServiceJourney:f49|${DAY}`] && !read[`RUT:ServiceJourney:f50|${DAY}`] && Date.now() - started < 500, Object.keys(read).length)
  check('the cap holds every vehicle a question can bring (12 runs, two vehicles seen for one run)', R.MAX_VEHICLES_READ >= R.MAX_RUNS * 2)
}

console.log('\n3 · "N stops away"')
{
  // Live pairs: the vehicle service's number for a stop is the Journey Planner's position + 1.
  check('live, four runs of two operators: the vehicle service\'s stop number = the Journey Planner\'s position + 1',
    jp.calls.length === 4 && jp.calls.every(c => R.runAt({ id: c.serviceJourney.id, date: c.date, position: c.stopPositionInPattern, quayId: c.quay.id }).order === c.vehicleOrderThere), jp.calls)
  const at = (c) => R.runAt({ id: c.serviceJourney.id, date: c.date, position: c.stopPositionInPattern, quayId: c.quay.id })
  const helsfyr = jp.calls.find(c => c.quay.name === 'Helsfyr T')
  const nbu = byRun[R.runKey(at(helsfyr))]
  check('live: a bus heading for stop 12, seen from stop 18 of its run, is 7 stops away', R.stopsToGo(at(helsfyr), nbu) === 7, R.stopsToGo(at(helsfyr), nbu))
  const origin = jp.calls.find(c => c.quay.name === 'Alexander Kiellands plass')
  check('live: a bus still at the start of its run, seen from stop 8, is 7 stops away', byRun[R.runKey(at(origin))].status === 'AT_ORIGIN' && R.stopsToGo(at(origin), byRun[R.runKey(at(origin))]) === 7)

  const run = { id: RUN, date: DAY, order: 20, quayId: 'NSR:Quay:7202' }
  const veh = (call, over) => ({ at: 0, status: null, delaySec: null, occupancy: null, call, ...over })
  const to = (order, atStop, quayId = `NSR:Quay:${order}`) => R.stopsToGo(run, veh({ order, atStop, quayId }))
  check('standing two stops before: 2', to(18, true) === 2)
  check('on its way to the stop two before: 3', to(18, false) === 3)
  check('standing at the stop before: 1', to(19, true) === 1)
  check('its next stop is the owner\'s: 1', to(20, false, 'NSR:Quay:7202') === 1)
  check('standing at the owner\'s stop: 0', to(20, true, 'NSR:Quay:7202') === 0)
  check('on its way to the stop after, or standing further on: it has left', to(21, false) < 0 && to(21, true) < 0 && to(30, false) < 0)
  check('the same stop number but another quay: the numbering is off for this run, nothing is said', to(20, true, 'NSR:Quay:9999') === null && to(20, false, 'NSR:Quay:9999') === null)
  check('the owner\'s quay under another stop number (a run that passes it twice): nothing is said', to(12, false, 'NSR:Quay:7202') === null)
  check('no stop number, the owner\'s quay: at the stop, or on its way to it', R.stopsToGo(run, veh({ order: null, atStop: true, quayId: 'NSR:Quay:7202' })) === 0 && R.stopsToGo(run, veh({ order: null, atStop: false, quayId: 'NSR:Quay:7202' })) === 1)
  check('no stop number, another quay: unknown', R.stopsToGo(run, veh({ order: null, atStop: false, quayId: 'NSR:Quay:1' })) === null)
  check('the owner\'s stop number unknown, another quay: unknown', R.stopsToGo({ ...run, order: null }, veh({ order: 5, atStop: false, quayId: 'NSR:Quay:1' })) === null)
  check('a quay unknown on one side: the numbers alone', R.stopsToGo({ ...run, quayId: null }, veh({ order: 18, atStop: true, quayId: 'NSR:Quay:1' })) === 2 && to(18, true, null) === 2)
  check('no stop named (a train): unknown', R.stopsToGo(run, veh(null)) === null)
  check('waiting where its run begins: the stops up to the owner\'s, whatever stop it names', R.stopsToGo(run, veh({ order: 2, atStop: false, quayId: 'NSR:Quay:2' }, { status: 'AT_ORIGIN' })) === 19 && R.stopsToGo({ ...run, order: 1 }, veh(null, { status: 'AT_ORIGIN' })) === 0)
  check('not yet on its run, or off its route: unknown', R.stopsToGo(run, veh({ order: 18, atStop: true, quayId: 'NSR:Quay:18' }, { status: 'ASSIGNED' })) === null && R.stopsToGo(run, veh({ order: 18, atStop: true, quayId: 'NSR:Quay:18' }, { status: 'OFF_ROUTE' })) === null)
}

console.log('\n4 · the words')
{
  const run = { id: RUN, date: DAY, order: 20, quayId: 'NSR:Quay:7202' }
  const now = Date.parse('2026-12-22T16:30:30Z')
  const veh = (over) => ({ at: now - 20_000, status: 'IN_PROGRESS', delaySec: null, occupancy: null, call: { order: 18, atStop: true, quayId: 'NSR:Quay:18' }, ...over })
  const words = (over, n = now, readAt = now - 5_000) => R.vehicleWords(run, over === undefined ? undefined : veh(over), n, readAt)
  check('"2 stops away"', words({})?.text === '2 stops away', words({}))
  check('"1 stop away" (singular)', words({ call: { order: 19, atStop: true, quayId: 'NSR:Quay:19' } })?.text === '1 stop away')
  check('"At the stop"', words({ call: { order: 20, atStop: true, quayId: 'NSR:Quay:7202' } })?.text === 'At the stop')
  check('"Left the stop", and no more words after it', words({ call: { order: 22, atStop: false, quayId: 'NSR:Quay:22' }, delaySec: 300, occupancy: 'full' })?.text === 'Left the stop')
  check('place, delay, seats, in that order', words({ delaySec: 215, occupancy: 'fewSeatsAvailable' })?.text === '2 stops away · 3 min late · Few seats' && words({ delaySec: 215, occupancy: 'fewSeatsAvailable' }).parts.join('|') === '2 stops away|3 min late|Few seats', words({ delaySec: 215, occupancy: 'fewSeatsAvailable' }))
  check('every word in the line is the app\'s own: nothing Entur wrote reaches the screen', (() => {
    const hostile = { at: now - 1000, status: '<img src=x>', delaySec: 215, occupancy: '<b>full</b>', call: { order: 18, atStop: true, quayId: 'NSR:Quay:18' } }
    return R.vehicleWords(run, hostile, now, now)?.text === '2 stops away · 3 min late'
  })())
  check('a delay under a minute is no delay; from a minute up it is cut to whole minutes', R.delayWords(59) === undefined && R.delayWords(-59) === undefined && R.delayWords(60) === '1 min late' && R.delayWords(119.9) === '1 min late' && R.delayWords(350) === '5 min late')
  check('ahead of its timetable: "2 min early"', R.delayWords(-150) === '2 min early')
  check('no delay known, or an absurd one: nothing', R.delayWords(null) === undefined && R.delayWords(13 * 3600) === undefined)
  check('a vehicle still waiting at its first stop has no delay yet (live: −600 s there)', words({ status: 'AT_ORIGIN', delaySec: -600, occupancy: 'seatsAvailable' })?.text === '19 stops away · Seats free', words({ status: 'AT_ORIGIN', delaySec: -600, occupancy: 'seatsAvailable' }))
  check('a train: delay and seats, no place', words({ call: null, delaySec: 209, occupancy: 'manySeatsAvailable' })?.text === '3 min late · Many seats')
  check('a vehicle with nothing to say gives no line', words({ call: null, delaySec: 10, occupancy: 'noData' }) === null)
  check('no vehicle known for the run: no line', words(undefined) === null)
  // Every value of the live schema's OccupancyStatus (22.12.2026): a word, or silence for noData.
  const enumValues = ['crushedStandingRoomOnly', 'empty', 'fewSeatsAvailable', 'full', 'manySeatsAvailable', 'seatsAvailable', 'noData', 'notAcceptingPassengers', 'standingRoomOnly', 'standingAvailable']
  check('how full: every value Entur lists has words, "noData" and an unknown value have none', enumValues.every(v => (v === 'noData') === (R.seatsWords(v) === undefined)) && R.seatsWords('roomy') === undefined && R.seatsWords(null) === undefined && R.seatsWords('toString') === undefined && R.seatsWords('constructor') === undefined,
    enumValues.map(v => [v, R.seatsWords(v)]))
  check('seat words are short (a phone\'s line)', enumValues.every(v => (R.seatsWords(v) ?? '').length <= 13))
  check(`an answer read more than ${R.READ_MAX_AGE_MS / 1000} s ago is no longer shown (the reads stopped)`, words({}, now, now - R.READ_MAX_AGE_MS - 1) === null && words({}, now, now - R.READ_MAX_AGE_MS + 1) !== null)
  check('a vehicle that stopped reporting is not shown', words({ at: now - 10 * 60_000 }) === null)
  const w = words({ at: new Date(2026, 11, 22, 7, 5, 9).getTime() }, new Date(2026, 11, 22, 7, 5, 30).getTime(), new Date(2026, 11, 22, 7, 5, 29).getTime())
  check('when the vehicle reported, as HH:MM', w?.reported === '07:05', w)
}

console.log('\n6 · the second source: recorded stops (live, 22.12.2026)')
{
  const tt = fixture('timetables-v2.json')
  const readAt = Date.parse(tt.readAt)
  const records = R.parseRecords({ data: { timetables: tt.runs.map(r => r.timetable) } })
  const of = (about) => {
    const r = tt.runs.find(x => x.about.startsWith(about))
    const run = R.runAt({ id: r.departure.serviceJourney.id, date: r.departure.date, position: r.departure.stopPositionInPattern, quayId: r.departure.quay.id })
    return { run, record: records[R.runKey(run)] }
  }
  const q = R.RECORDS_QUERY
  check('one constant question, the runs as a variable, only the fields the rule reads', /^query\(\$runs: \[ServiceJourneyIdAndDate\]\)/.test(q) && /timetables\(serviceJourneyIdAndDates: \$runs\)/.test(q) && /calls \{ order callType stopPoint \{ id \} actualDepartureTime \}/.test(q) && !q.includes('${') && !/name|location|aimed|expected/.test(q))
  check('four live runs read', Object.keys(records).length === 4, Object.keys(records))
  const bus = of('line 37')
  check('live: every run\'s quay at the departure\'s stop number is the departure\'s quay', tt.runs.every(r => r.timetable.calls.find(c => c.order === r.departure.stopPositionInPattern + 1)?.stopPoint.id === r.departure.quay.id))
  check('fresh (a bus that reported 1 s before): its last recorded stop is the one before → "1 stop away at HH:MM"', /^1 stop away at \d\d:\d\d$/.test(R.recordWords(bus.run, bus.record, readAt, readAt)?.text ?? ''), R.recordWords(bus.run, bus.record, readAt, readAt))
  const seen = R.recordAt(bus.run, bus.record)
  check('the time said is when it left that stop, not now', seen.left === 1 && seen.at === Date.parse(tt.runs.find(r => r.about.startsWith('line 37')).timetable.calls.filter(c => c.callType === 'RECORDED').at(-1).actualDepartureTime) && seen.at < readAt - 60_000, seen)
  const older = of('line 54')
  check('fresh, though its last record is 172 s old (the run still reports): shown, with its time', /^1 stop away at \d\d:\d\d$/.test(R.recordWords(older.run, older.record, readAt, readAt)?.text ?? ''))
  const metro = of('line 1')
  check('stale (a metro run silent for 135 s, two stops back 24 s before its departure): nothing', R.recordAt(metro.run, metro.record)?.left === 2 && R.recordWords(metro.run, metro.record, readAt, readAt) === null)
  const waiting = of('line 74')
  check('missing (a run with no recorded stop yet): nothing', R.recordAt(waiting.run, waiting.record) === null && R.recordWords(waiting.run, waiting.record, readAt, readAt) === null)
  check('no record for the run: nothing', R.recordWords(bus.run, undefined, readAt, readAt) === null)

  const run = { id: RUN, date: DAY, order: 20, quayId: 'NSR:Quay:7202' }
  const now = Date.parse('2026-12-22T16:30:30Z')
  const rec = (lastOrder, over = {}) => ({ at: now - 10_000, calls: Array.from({ length: 30 }, (_, i) => ({ order: i + 1, quayId: i + 1 === 20 ? 'NSR:Quay:7202' : `NSR:Quay:${i + 1}`, leftAt: i + 1 <= lastOrder ? now - (lastOrder - i) * 90_000 : null })), ...over })
  const words = (record, n = now, readAt2 = now) => R.recordWords(run, record, n, readAt2)?.text
  const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
  check('"3 stops away at HH:MM", the minute it left that stop', words(rec(17)) === `3 stops away at ${hhmm(now - 90_000)}`, words(rec(17)))
  check('recorded leaving the owner\'s stop, or one after: "Left the stop at HH:MM" (when it left the owner\'s)', words(rec(20)) === `Left the stop at ${hhmm(now - 90_000)}` && words(rec(22)) === `Left the stop at ${hhmm(now - 3 * 90_000)}`, [words(rec(20)), words(rec(22))])
  check(`the age limit: the run reported at most ${R.RECORD_MAX_AGE_MS / 1000} s before the answer was read`, R.RECORD_MAX_AGE_MS === 60_000 && words(rec(17, { at: now - 60_000 })) !== undefined && words(rec(17, { at: now - 60_001 })) === undefined)
  check('the limit is by age alone: the rule never reads a transport mode', !/mode|metro|tram|bus\b/i.test(src('src/features/home/api/vehicleRules.ts').split('export function recordWords')[1].split('\n}')[0]) && !/mode/.test(q))
  check('an answer read too long ago is not shown (the reads stopped)', words(rec(17), now + R.READ_MAX_AGE_MS + 1, now) === undefined && words(rec(17), now + R.READ_MAX_AGE_MS - 1, now) !== undefined)
  check('the quay at the owner\'s stop number is another quay: nothing is said', words({ ...rec(17), calls: rec(17).calls.map(c => c.order === 20 ? { ...c, quayId: 'NSR:Quay:9999' } : c) }) === undefined)
  check('the owner\'s stop number unknown: its quay finds it, if it is on the run once', R.recordWords({ ...run, order: null }, rec(17), now, now)?.text === words(rec(17)) && R.recordWords({ ...run, order: null }, { ...rec(17), calls: [...rec(17).calls, { order: 31, quayId: 'NSR:Quay:7202', leftAt: null }] }, now, now) === null)
  check('a record from the future, or an hour old, is not repeated', words({ ...rec(17), calls: rec(17).calls.map(c => c.order === 17 ? { ...c, leftAt: now + 5 * 60_000 } : c) }) === undefined && words({ ...rec(17), calls: rec(17).calls.map(c => c.leftAt ? { ...c, leftAt: c.leftAt - 2 * 3600_000 } : c) }) === undefined)

  const P = R.parseRecords
  check('null, text, no list: no records, nothing thrown', [null, 'x', {}, { data: { timetables: 'x' } }, { data: { timetables: [null, 5] } }].every(a => Object.keys(P(a)).length === 0))
  const t = (over) => P({ data: { timetables: [{ serviceJourney: { id: RUN, date: DAY }, lastUpdated: '2026-12-22T16:30:00Z', cancellation: null, calls: [{ order: 1, callType: 'RECORDED', stopPoint: { id: 'NSR:Quay:1' }, actualDepartureTime: '2026-12-22T16:29:00Z' }], ...over }] } })[`${RUN}|${DAY}`]
  check('a cancelled run, a run without a time it reported, or without calls: left out', !t({ cancellation: true }) && !t({ lastUpdated: null }) && !t({ calls: null }) && !!t({}))
  const odd = t({ calls: [null, { order: 'x' }, { order: 2, callType: 'ESTIMATED', stopPoint: { id: 'NSR:Quay:2' }, actualDepartureTime: '2026-12-22T16:29:00Z' }, { order: 3, callType: 'RECORDED', stopPoint: { id: '<b>' }, actualDepartureTime: 'soon' }] })
  check('a call in another form is skipped; only a RECORDED call with a real time counts as left', odd.calls.length === 2 && odd.calls.every(c => c.leftAt === null) && odd.calls[1].quayId === null, odd)

  const call = (order) => ({ order, callType: 'RECORDED', stopPoint: { id: `NSR:Quay:${order}` }, actualDepartureTime: '2026-12-22T16:29:00Z' })
  const longRun = t({ calls: Array.from({ length: 500_000 }, (_, i) => call((i % 999) + 1)) })
  check(`one run with 500 000 calls: the first ${R.MAX_CALLS_READ} are read (the longest run seen live had 46)`, R.MAX_CALLS_READ === 300 && longRun.calls.length === 300, longRun.calls.length)
  const manyRuns = P({ data: { timetables: Array.from({ length: 100_000 }, (_, i) => ({ serviceJourney: { id: `RUT:ServiceJourney:m${i}`, date: DAY }, lastUpdated: '2026-12-22T16:30:00Z', calls: [call(1)] })) } })
  check(`100 000 runs' records: the first ${R.MAX_RECORDS_READ} are read (a question names ${R.MAX_RECORD_RUNS})`, R.MAX_RECORDS_READ === 12 && Object.keys(manyRuns).length === 12 && R.MAX_RECORDS_READ >= R.MAX_RECORD_RUNS, Object.keys(manyRuns).length)
  const veh = { [`${RUN}|${DAY}`]: { at: now, status: null, delaySec: null, occupancy: null, call: null } }
  const runs = [{ id: RUN, date: DAY }, ...Array.from({ length: 9 }, (_, i) => ({ id: `RUT:ServiceJourney:r${i}`, date: DAY }))]
  const askedFor = R.recordRunsAsked(runs, veh)
  check(`records are asked only for runs with no live vehicle, the first ${R.MAX_RECORD_RUNS} given`, R.MAX_RECORD_RUNS === 6 && askedFor.length === 6 && askedFor.every(r => r.id !== RUN) && askedFor[0].id === 'RUT:ServiceJourney:r0', askedFor.map(r => r.id))
  check('every run has a vehicle: no second question', R.recordRunsAsked([{ id: RUN, date: DAY }], veh).length === 0)

  const api = src('src/features/home/api/vehicleApi.ts')
  const note = src('src/features/home/components/ruter/VehicleNote.tsx')
  check('the second question goes out only when a run lacks a vehicle, after the first, in the same refresh', /const without = recordRunsAsked\(runs, byRun\)/.test(api) && /if \(without\.length > 0\)/.test(api) && /ask\(RECORDS_QUERY, without, signal\)/.test(api))
  check('if it fails the vehicles still count; a 429 stops the refresh', /catch \(error\) \{ if \(error instanceof EnturBusy\) throw error \}/.test(api))
  check('a run with a live vehicle never shows a record', /const words = run && data && !vehicle \? recordWords\(run, data\.records\[runKey\(run\)\], now, data\.readAt\) : live/.test(note))
  check('the line says what it is: its own icon and "not a live position" in its tip', /not a live position/.test(note) && /const Icon = live \? LocateFixed : History/.test(note))
}

console.log('\n5 · the wiring')
{
  const slot = src('src/features/home/components/ruter/VehicleSlot.tsx')
  const note = src('src/features/home/components/ruter/VehicleNote.tsx')
  const hook = src('src/features/home/hooks/useVehicles.ts')
  const api = src('src/features/home/api/vehicleApi.ts')
  const card = src('src/features/home/components/TransitCard.tsx')
  const board = src('src/features/home/components/ruter/DeparturesTab.tsx')
  const routes = src('src/features/home/components/ruter/RoutesTab.tsx')

  check('the line\'s code is loaded on demand, behind a boundary that shows nothing when it fails', /lazy\(\(\) => import\('\.\/VehicleNote'\)\)/.test(slot) && /<ErrorBoundary fallback=\{null\}/.test(slot) && /<Suspense fallback=\{null\}>/.test(slot))
  // Nothing but the lazy import (and a type) reaches the vehicle code: it stays out of Home's first download.
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])
  const own = ['vehicleRules.ts', 'vehicleApi.ts', 'useVehicles.ts', 'VehicleNote.tsx']
  const leaks = walk(path.join(ROOT, 'src')).filter(f => !own.includes(path.basename(f))).flatMap(f => {
    const text = fs.readFileSync(f, 'utf8')
    return [...text.matchAll(/^import (?!type )[^\n]*from '[^']*\/(vehicleRules|vehicleApi|useVehicles|VehicleNote)'/gm)].map(m => `${path.relative(ROOT, f)}: ${m[0]}`)
  })
  check('no other file imports the vehicle code (only a type, and the one lazy import)', leaks.length === 0, leaks)
  check('Home\'s card shows no vehicle line and loads none of it', !/VehicleSlot|note=/.test(card) && /<DepartureRow key=/.test(card))
  check('the popup\'s board: one reader, on only while the tab is open; a line per row', /<VehicleSlot calls=\{shownCalls\} active=\{active\} \/>/.test(board) && /note=\{delayShown => <VehicleSlot calls=\{shownCalls\} call=\{lg\.departures\[0\]\.journey\} now=\{now\} delayShown=\{delayShown\} \/>\}/.test(board))
  check('the planner: one reader, on only while the tab is open; a line per trip, for its first ride', /<VehicleSlot calls=\{rideCalls\} active=\{active\} \/>/.test(routes) && /<VehicleSlot calls=\{rideCalls\} call=\{firstRideCall\(trip\)\} now=\{now\} \/>/.test(routes))
  const T = require('../src/features/home/components/ruter/tripRoutes.ts')
  const ride = { id: RUN, date: DAY, position: 3, quayId: 'NSR:Quay:7202' }
  check('a trip\'s vehicle is its first ride\'s, at the stop where you get on; a walk has none', T.firstRideCall({ legs: [{ mode: 'foot' }, { mode: 'bus', journey: ride }, { mode: 'metro', journey: { id: 'x' } }] }) === ride && T.firstRideCall({ legs: [{ mode: 'foot' }] }) === undefined)
  check('a line never asks by itself: only the reader (no `call`, `active`) drives the reads', /useVehicles\(asked, \{ drive: !call && active \}\)/.test(note) && /enabled:\s+drive && asked\.runs\.length > 0/.test(hook) && /refetchInterval: drive \? enturPace\(VEHICLES_INTERVAL_MS\) : false/.test(hook))
  check('twice a minute, never in the background, never retried', /VEHICLES_INTERVAL_MS = 30_000/.test(hook) && !/refetchIntervalInBackground/.test(hook) && /retry:\s+false/.test(hook))
  check('its key comes from qk and is never kept on the device', /qk\.external\.vehicles\(asked\.key\)/.test(hook) && /vehicles: \(runs: string\) => \['vehicles', runs\]/.test(src('src/shared/query/keys.ts')) && require('../src/shared/query/persistRules.ts').NEVER_KEPT.has('vehicles'))
  check('the request: a POST to Entur\'s vehicle service with the app\'s client name, and the constant question', /'https:\/\/api\.entur\.io\/realtime\/v2\/vehicles\/graphql'/.test(api) && /'ET-Client-Name': ENTUR_CLIENT/.test(api) && /method:\s+'POST'/.test(api) && /JSON\.stringify\(\{ query, variables: \{ runs \} \}\)/.test(api) && /ask\(VEHICLES_QUERY, runs, signal\)/.test(api))
  check('it carries nothing of the account and no position', !/supabase|session|geolocation|lat\b|lon\b|Authorization|credentials/i.test(api.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')))
  check('a 429 is the shared "rate limited" error; Entur\'s own error text is never passed on', /if \(res\.status === 429\) throw enturBusy\('vehicles'\)/.test(api) && !/errors\[0\]|\.message/.test(api))
  check('no WebSocket anywhere in Home\'s code (the subscription needs a header a browser can\'t send)', walk(path.join(ROOT, 'src/features/home')).every(f => !/WebSocket|wss:/.test(fs.readFileSync(f, 'utf8'))))
  // The service worker's Entur rule answers GET only (workbox's default), so a POST is never served from its cache.
  const rule = src('vite.config.ts').split('// EnTur transit API')[1]?.split('},\n          {')[0] ?? ''
  check('the service worker\'s Entur rule is GET-only: the vehicle answer (a POST) is never served from its cache', /urlPattern: \/\^https:\\\/\\\/api\\\.entur\\\.io/.test(rule) && !/method:/.test(rule), rule.slice(0, 200))
  check('the one Entur GET, the place search, is never kept by the service worker either (NetworkOnly, listed before the Entur rule)', /urlPattern: \/\^https:\\\/\\\/api\\\.entur\\\.io\\\/geocoder\\\/\/i,\s+handler: 'NetworkOnly'/.test(src('vite.config.ts')) && src('vite.config.ts').indexOf('api\\.entur\\.io\\/geocoder') < src('vite.config.ts').indexOf('// EnTur transit API'))
  check('the line is the rules\' own words as plain text, each part whole (nothing of Entur\'s is drawn, nothing is cut mid-word)', /\{words\.parts\.map\(/.test(note) && /whitespace-nowrap/.test(note) && /flex-wrap/.test(note) && !/dangerouslySetInnerHTML/.test(note))
}

console.log('\n7 · the cleanup: a tip that opens on touch, no delay said twice, the one time format')
{
  const note = src('src/features/home/components/ruter/VehicleNote.tsx')
  const board = src('src/features/home/components/ruter/DeparturesTab.tsx')
  const card = src('src/features/home/components/ruter/TripCard.tsx')
  const rules = src('src/features/home/api/vehicleRules.ts')

  // The tip (AGENTS.md: "Hover-only actions get a touch fallback").
  check('the line is the app\'s own peek — a tap, hover or Enter opens it — and no longer a hover-only title', /import \{ HoverPeek \} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/components\/HoverPeek'/.test(note) && /<HoverPeek\s/.test(note) && !/\btitle=/.test(note))
  check('the peek says what the line is and when the run reported — the title\'s facts, the rules\' own time', /const what = live \? 'From the vehicle' : 'Its last recorded stop, not a live position'/.test(note) && /<p className="font-semibold text-fg">\{what\}<\/p>\s+<p className="text-fg-muted">\{live \? 'Reported' : 'The run reported'\} \{words\.reported\}<\/p>/.test(note))
  check('a screen reader hears the line and what it is in the button\'s name', /label=\{`\$\{words\.text\}: \$\{what\.toLowerCase\(\)\}`\}/.test(note))
  // The trigger is the line itself — its icon and its parts — so the line gains no element, and the peek's words are
  // drawn only while it is open (HoverPeek renders its panel in a portal).
  const trigger = note.split('trigger={(')[1]?.split('\n        )}')[0] ?? ''
  check('the line gains nothing beside its words: the button holds the icon and the parts, the peek opens outside the row', (trigger.match(/<Icon /g) || []).length === 1 && /\{words\.parts\.map\(/.test(trigger) && !/words\.reported|what\b/.test(trigger) && /\{open && \(\s+<Portal>/.test(src('src/shared/components/HoverPeek.tsx')))
  check('a line that opens a peek wears the dotted underline (THEME §5)', /<span className="underline decoration-line-strong decoration-dotted underline-offset-2">\{part\}<\/span>/.test(trigger))
  check('a trip\'s line stands under the card\'s expand button, never inside it (a button in a button)', /<JourneySummaryStrip legs=\{trip\.legs\} \/>\s+<\/button>\s+\{note\}/.test(card) && (card.match(/\{note\}/g) || []).length === 1)
  check('…and the whole summary is still one tap to expand (the button\'s ::after covers it)', /<div className="relative min-h-\[52px\] min-w-0 flex-1 px-3 pb-2\.5 pt-3">\s+<button\s+type="button"\s+onClick=\{\(\) => setExpanded\(v => !v\)\}\s+aria-expanded=\{expanded\}\s+className="block w-full text-left after:absolute after:inset-0 after:content-\[''\]"/.test(card))
  check('a departure row is not a button: its line can be one', !/<button[^>]*>\s*(?:<[^>]+>\s*)*\{note\?\.\(delayed\)\}/.test(board) && /<div className="flex-1 min-w-0">\s+<Truncate as="div" [^>]+>\{group\.destination\}<\/Truncate>\s+\{note\?\.\(delayed\)\}/.test(board))

  // The delay, once.
  const run = { id: RUN, date: DAY, order: 20, quayId: 'NSR:Quay:7202' }
  const now = Date.parse('2026-12-22T16:30:30Z')
  const veh = (over) => ({ at: now - 20_000, status: 'IN_PROGRESS', delaySec: 215, occupancy: 'fewSeatsAvailable', call: { order: 18, atStop: true, quayId: 'NSR:Quay:18' }, ...over })
  const said = (over, delayShown) => R.vehicleWords(run, veh(over), now, now - 5_000, delayShown)
  check('the row above shows the delay: the line leaves it out — "2 stops away · Few seats"', said({}, true)?.text === '2 stops away · Few seats' && said({}, true).parts.join('|') === '2 stops away|Few seats', said({}, true))
  check('the row shows no delay: the line keeps it — "2 stops away · 3 min late · Few seats" (also when nothing is passed)', said({}, false)?.text === '2 stops away · 3 min late · Few seats' && said({})?.text === '2 stops away · 3 min late · Few seats')
  check('a train whose only word was its delay has no line under a row that shows it', said({ call: null, occupancy: 'noData' }, true) === null && said({ call: null, occupancy: 'noData' }, false)?.text === '3 min late')
  check('early counts as the row\'s delay too', said({ delaySec: -150 }, true)?.text === '2 stops away · Few seats' && said({ delaySec: -150 }, false)?.text === '2 stops away · 2 min early · Few seats')
  check('the board\'s row tells its line what it shows: the same flag that draws the struck-through time', /const delayed\s+= Math\.abs\(new Date\(first\.expected\)\.getTime\(\) - new Date\(first\.aimed\)\.getTime\(\)\) > 60_000/.test(board) && /\{note\?\.\(delayed\)\}/.test(board) && /\{delayed && \(\s+<span className="[^"]*line-through[^"]*">\{fmtTime\(first\.aimed\)\}<\/span>/.test(board) && /note\?: \(delayShown: boolean\) => ReactNode/.test(board))
  check('…and the line hands it to the rules', /vehicleWords\(run, vehicle, now, data\.readAt, delayShown\)/.test(note) && /delayShown\?: boolean/.test(note))
  // A trip's summary row shows no delay (only its opened legs do), so the planner's line keeps its own.
  const summary = card.split('export function TripCard(')[1]?.split('{/* Expandable leg details */}')[0] ?? ''
  check('a trip\'s row shows no delay itself, so its line keeps saying it', summary.length > 500 && !/line-through|aimed|isDelayed/.test(summary) && /<VehicleSlot calls=\{rideCalls\} call=\{firstRideCall\(trip\)\} now=\{now\} \/>/.test(src('src/features/home/components/ruter/RoutesTab.tsx')))

  // One time format.
  const D = require('../src/shared/utils/dateFormat.ts')
  check('the rules format no time themselves: the app\'s formatTime, nothing of their own', /^import \{ formatTime \} from '\.\.\/\.\.\/\.\.\/shared\/utils\/dateFormat'$/m.test(rules) && !/padStart|getHours|getMinutes|toLocaleTimeString|\bclock\(/.test(rules) && (rules.match(/formatTime\(/g) || []).length === 4)
  const times = [new Date(2026, 11, 22, 0, 5, 59), new Date(2026, 11, 22, 7, 5, 9), new Date(2026, 11, 22, 23, 59, 0)].map(d => d.getTime())
  const reported = times.map(at => R.vehicleWords(run, veh({ at }), at + 10_000, at + 9_000)?.reported)
  check('a vehicle\'s report is still HH:MM, 24 hours ("00:05", "07:05", "23:59")', reported.join() === '00:05,07:05,23:59' && times.every((at, i) => reported[i] === D.formatTime(at)), reported)
  const rec = (leftAt, at) => ({ at, calls: [{ order: 19, quayId: 'NSR:Quay:19', leftAt }, { order: 20, quayId: 'NSR:Quay:7202', leftAt: null }] })
  const lines = times.map(at => R.recordWords(run, rec(at, at + 30_000), at + 40_000, at + 35_000))
  check('a record\'s line and its report too ("1 stop away at 00:05")', lines.map(l => l?.text).join() === '1 stop away at 00:05,1 stop away at 07:05,1 stop away at 23:59' && lines.every((l, i) => l.reported === D.formatTime(times[i] + 30_000)), lines.map(l => l?.text))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
