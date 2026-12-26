#!/usr/bin/env node
/*
 * Verification — the work log (migration 222; owner, 07.12.2026: "home or office, in and out times. One more thing, if
 * i pick route from transport section on the app that is from/to work than the app should understand this is time i
 * left/went. Left time is when the transport starts, went to job is when i arrive to work."). Runs the real modules:
 *   1. the registry: Work's fields (Where, In, Out), and cleanDetails as 222's rule reads them;
 *   2. the line a row shows ("Office · 08:12–16:05") and the toast's words;
 *   3. a trip's direction by the exact saved Work place (never by name) or a start within 300 m of it, and what it logs;
 *   4. the item screen: the form's fields, a time typed, a repeat's day saving only its fields;
 *   5. the guards: every way in (the planner's cards, Home's card, Daily's rows, the item screen), one mutation each.
 *
 *   Run:  node scripts/verify-work-log.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const REPO = path.join(__dirname, '..')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓', name) } else { failed++; console.log('  ✗', name, detail === undefined ? '' : JSON.stringify(detail)) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const src = p => fs.readFileSync(path.join(REPO, p), 'utf8')

const D = require('../src/features/items/categoryDetails')
const L = require('../src/features/items/workLog')
const T = require('../src/features/home/workTrip')
const F = require('../src/shared/components/plan-modal/planForm')

console.log('\n== 1. Work\'s fields ==')
check('Work asks Where, In and Out ("home or office, in and out times"); no type, no linked thing',
  same(D.detailFields('work', undefined), ['where', 'in', 'out']) && !D.CATEGORY_DETAILS.work.types && !D.CATEGORY_DETAILS.work.linkKind)
check('Where is Home or Office (222\'s list)', same([...D.WORK_PLACES], ['home', 'office']))
check('a full log is kept as it is (a Work item with no slot keeps its category)',
  same(D.cleanDetails({ category: 'work', where: 'office', in: '08:12', out: '16:05' }), { category: 'work', where: 'office', in: '08:12', out: '16:05' }))
check('…a repeat\'s day or a slot item keeps it without a category, read as Work\'s',
  same(D.cleanDetails({ where: 'home', in: '07:00' }), { where: 'home', in: '07:00' }) && same(D.cleanDetails({ out: '23:59' }), { out: '23:59' }))
check('a place or a time 222 refuses is left out (garden, Office, 8:12, 24:00, 08:60, a number, seconds)',
  same(D.cleanDetails({ category: 'work', where: 'garden', in: '8:12', out: '24:00' }), { category: 'work' })
  && same(D.cleanDetails({ category: 'work', where: 'Office', in: '08:60', out: 815 }), { category: 'work' })
  && same(D.cleanDetails({ category: 'work', in: '08:00:00' }), { category: 'work' }))
check('Work\'s keys never under another category: Media and Games drop them', same(D.cleanDetails({ category: 'media', type: 'movie', where: 'home', in: '08:00' }), { category: 'media', type: 'movie' })
  && same(D.cleanDetails({ category: 'games', on: 'RP6', out: '16:00' }), { category: 'games', on: 'RP6' }))
check('…and Work drops theirs', same(D.cleanDetails({ category: 'work', with: ['Ola'], on: 'PS5', where: 'home' }), { category: 'work', where: 'home' }))
check('a time typed: 08:12, 8:12, 0812 and " 812 " are 08:12; 24:00, 8, 08:5, ab:cd are not',
  ['08:12', '8:12', '0812', ' 812 '].every(t => D.cleanTime(t) === '08:12') && ['24:00', '8', '08:5', 'ab:cd', '', null, 812].every(t => D.cleanTime(t) === undefined))
check('the HH:MM pattern is 222\'s', String(D.HHMM) === '/^([01][0-9]|2[0-3]):[0-5][0-9]$/')

console.log('\n== 2. The line and the toast ==')
check('the row\'s line: "Office · 08:12–16:05"', L.workLogLine({ where: 'office', in: '08:12', out: '16:05' }) === 'Office · 08:12–16:05')
check('…part of a day: "Home · in 08:12", "out 16:05", "Office"',
  L.workLogLine({ where: 'home', in: '08:12' }) === 'Home · in 08:12' && L.workLogLine({ out: '16:05' }) === 'out 16:05' && L.workLogLine({ where: 'office' }) === 'Office')
check('…said in full for a screen reader', L.workLogText({ where: 'home', in: '08:12', out: '16:05' }) === 'Worked from home, in 08:12, out 16:05')
check('a task\'s log comes only from its details, cleaned again (input); none = no pill',
  same(L.workLogOf({ where: 'office', in: '08:12' }), { where: 'office', in: '08:12' }) && L.workLogOf(null) === null && L.workLogOf({ category: 'work' }) === null
  && L.workLogOf({ category: 'media', type: 'movie' }) === null && L.workLogOf('{"in":"08:12"}') === null && L.workLogOf({ in: '8:12' }) === null)
check('the toast: "Work day: in 08:12 · Office" (owner\'s ask), "Work day 08.12.2026: out 16:05" on another day',
  L.workTripMessage({ day: '2026-12-07', direction: 'to', time: '08:12', where: 'office' }, '2026-12-07') === 'Work day: in 08:12 · Office'
  && L.workTripMessage({ day: '2026-12-08', direction: 'from', time: '16:05', where: 'office' }, '2026-12-07') === 'Work day 08.12.2026: out 16:05')

console.log('\n== 3. A trip to or from work ==')
const work = { id: 'w', stop_id: 'NSR:StopPlace:58366', stop_name: 'Jernbanetorget', stop_locality: 'Oslo', label: 'Work', is_default: false, sort_order: 1 }
const home = { id: 'h', stop_id: 'NSR:StopPlace:6488', stop_name: 'Majorstuen', stop_locality: 'Oslo', label: 'Home', is_default: true, sort_order: 0 }
const addressWork = { id: 'a', stop_id: 'osm:address:1', stop_name: 'Karl Johans gate 1', stop_locality: 'Oslo', label: 'Jobb', is_default: false, sort_order: 2, lat: 59.91, lon: 10.75 }
const stop = (s, name = 'Somewhere') => ({ kind: 'stop', id: s.stop_id, name })
const gps = { kind: 'coords', lat: 59.92, lon: 10.71, name: 'Current location' }
check('to the saved Work stop: going; from it: leaving (the owner\'s "from/to work")',
  T.workDirectionOf(stop(home), stop(work), [home, work]) === 'to' && T.workDirectionOf(stop(work), stop(home), [home, work]) === 'from')
check('…from where you are to Work (Home\'s To work card) is going too', T.workDirectionOf(gps, stop(work), [home, work]) === 'to')
check('matched by the stop\'s id, never its name: a stop named "Work" elsewhere is not Work',
  T.workDirectionOf(stop(home), { kind: 'stop', id: 'NSR:StopPlace:1', name: 'Work' }, [home, work]) === null
  && T.workDirectionOf(stop(home), { kind: 'stop', id: 'NSR:StopPlace:1', name: 'Jernbanetorget' }, [home, work]) === null)
check('an address favourite as Work: by its own coordinates, exactly',
  T.workDirectionOf(gps, { kind: 'coords', lat: 59.91, lon: 10.75, name: 'Jobb' }, [home, addressWork]) === 'to'
  && T.workDirectionOf(gps, { kind: 'coords', lat: 59.9101, lon: 10.75, name: 'Jobb' }, [home, addressWork]) === null)
check('no saved Work place, Work to Work, or neither end: no button',
  T.workDirectionOf(stop(home), stop(work), [home]) === null && T.workDirectionOf(stop(work), stop(work), [home, work]) === null
  && T.workDirectionOf(stop(home), gps, [home, work]) === null && T.workDirectionOf(null, stop(work), [home, work]) === 'to')
// 300 m due north of a point is exactly 300 m on the haversine (a meridian): Δlat = d / R.
const north = (p, m) => ({ ...p, lat: p.lat + (m / 6_371_000) * 180 / Math.PI })
const workAt = { lat: 59.9119, lon: 10.7504 }                       // the Work stop's position (EnTur's, made up)
const homeAt = { lat: 59.9296, lon: 10.7146 }
const here = (p, name = 'Current location') => ({ kind: 'coords', lat: p.lat, lon: p.lon, name })
check('the distance is the haversine\'s (one degree of latitude ≈ 111.2 km; 299 m north measures 299 m)',
  Math.abs(T.distanceM({ lat: 59, lon: 10 }, { lat: 60, lon: 10 }) - 111195) < 1 && Math.abs(T.distanceM(workAt, north(workAt, 299)) - 299) < 0.01
  && T.NEAR_WORK_M === 300)
check('a trip starting 299 m from Work\'s stop is leaving work ("Yes, within ~300 m"); 301 m is not',
  T.workDirectionOf(here(north(workAt, 299)), stop(home), [home, work], workAt) === 'from'
  && T.workDirectionOf(here(north(workAt, 301)), stop(home), [home, work], workAt) === null
  && T.startsAtWork(here(north(workAt, 299)), work, workAt) && !T.startsAtWork(here(north(workAt, 301)), work, workAt))
check('…at any compass point (299 m east is leaving too), and to anywhere, not only Home',
  T.workDirectionOf(here({ lat: workAt.lat, lon: workAt.lon + 299 / (6_371_000 * Math.cos(workAt.lat * Math.PI / 180)) * 180 / Math.PI }), gps, [home, work], workAt) === 'from')
check('no coordinates, no near: a start that is a stop (not Work\'s), Work\'s position unknown, or a position that isn\'t one',
  T.workDirectionOf({ kind: 'stop', id: 'NSR:StopPlace:2', name: 'Next to work' }, stop(home), [home, work], workAt) === null
  && T.workDirectionOf(here(north(workAt, 10)), stop(home), [home, work], null) === null
  && T.workDirectionOf(here(north(workAt, 10)), stop(home), [home, work]) === null
  && T.workDirectionOf({ kind: 'coords', lat: NaN, lon: 10.75, name: 'x' }, stop(home), [home, work], workAt) === null
  && T.workDirectionOf(here(north(workAt, 10)), stop(home), [home, work], { lat: 'x', lon: 10.75 }) === null
  && T.workDirectionOf(null, stop(home), [home, work], workAt) === null)
check('the exact match still wins with no position: from Work\'s stop is leaving', T.workDirectionOf(stop(work), stop(home), [home, work], null) === 'from')
check('an address favourite as Work: near its own coordinates (no lookup needed)',
  T.workDirectionOf(here(north({ lat: 59.91, lon: 10.75 }, 250)), stop(home), [home, addressWork]) === 'from'
  && T.workDirectionOf(here(north({ lat: 59.91, lon: 10.75 }, 350)), stop(home), [home, addressWork]) === null)
check('a trip starting at Home with GPS: To work is going (decided by its end — no "near Home" rule needed); To home is neither',
  T.workDirectionOf(here(homeAt), stop(work), [home, work], workAt) === 'to' && T.workDirectionOf(here(homeAt), stop(home), [home, work], workAt) === null)
check('…and near Work to Work stays going, as before (the near rule only adds Leaving)',
  T.workDirectionOf(here(north(workAt, 100)), stop(work), [home, work], workAt) === 'to')
check('the words: Going / Leaving, each with its full tip (short buttons)',
  T.WORK_TRIP_WORD.to.label === 'Going' && T.WORK_TRIP_WORD.to.tip === 'Log this trip as going to work' && T.WORK_TRIP_WORD.from.label === 'Leaving'
  && Object.values(T.WORK_TRIP_WORD).every(w => w.label.split(' ').length <= 2))
const now = Date.parse('2026-12-07T06:00:00Z')
const trip = { departure: '2026-12-07T07:41:00+01:00', arrival: '2026-12-07T08:12:00+01:00' }
check('going logs the ARRIVAL, leaving the START ("Left time is when the transport starts, went to job is when i arrive")',
  same(T.workTripRequest(trip, 'to', now), { day: '2026-12-07', direction: 'to', at: '2026-12-07T07:12:00.000Z' })
  && same(T.workTripRequest(trip, 'from', now), { day: '2026-12-07', direction: 'from', at: '2026-12-07T06:41:00.000Z' }))
check('the day is Oslo\'s (a trip arriving 00:20 Oslo is that day, whatever the phone\'s zone)',
  T.workTripRequest({ departure: '2026-12-07T23:50:00Z', arrival: '2026-12-07T23:20:00Z' }, 'to', now).day === '2026-12-08'
  && same(T.osloClock(Date.parse('2026-07-01T22:30:00Z')), { day: '2026-07-02', time: '00:30' }))
check('EnTur\'s time is input: not a time, or more than a day ahead → no button (222 refuses the same)',
  T.workTripRequest({ departure: 'soon', arrival: '' }, 'to', now) === null && T.workTripRequest({ departure: null, arrival: 42 }, 'from', now) === null
  && T.workTripRequest({ departure: '2026-12-09T08:00:00Z', arrival: '2026-12-09T08:30:00Z' }, 'to', now) === null
  && T.workTripRequest({ departure: '2026-12-08T05:00:00Z', arrival: '2026-12-08T05:30:00Z' }, 'to', now) !== null)

console.log('\n== 4. The item screen ==')
const base = F.buildInitialForm({ mode: 'recurring', today: '2026-12-07', nextTime: '09:00', defaults: { category: 'work', domain: 'work', title: 'Job Power' } })
check('a Work item\'s form starts with no log', base.details.where === null && base.details.in === '' && base.details.out === '')
const typed = { ...base, details: { ...base.details, where: 'office', in: '812', out: '16:05' } }
check('the save sends the log cleaned, with the category (the database keeps it only without a slot or repeat)',
  same(F.detailsOf(typed), { category: 'work', where: 'office', in: '08:12', out: '16:05' }))
check('a time that isn\'t one stops the save and says why', F.detailsProblem({ ...typed, details: { ...typed.details, in: '8:7' } }) === 'In is a time like 08:12'
  && F.detailsProblem({ ...typed, details: { ...typed.details, out: '25:00' } }) === 'Out is a time like 08:12' && F.detailsProblem(typed) === null)
check('…another category\'s screen never asks about In / Out', F.detailsProblem({ ...typed, category: 'media', details: { ...typed.details, type: 'movie', in: 'x' } }) === null)
const day = { ...base, scope: 'day' }
const savedKey = F.formContentKey(day)
check('a repeat\'s day where only its fields changed saves them alone (no split, 222)',
  F.onlyDetailsChanged(savedKey, { ...day, ...F.withDetails(day, { details: { where: 'home', in: '08:00' } }) }))
check('…a title, a time or the scope changed too: the full save, as before',
  !F.onlyDetailsChanged(savedKey, { ...day, title: 'Job Power!', details: { ...day.details, where: 'home' }, detailsTouched: true })
  && !F.onlyDetailsChanged(savedKey, { ...day, time: day.time === '10:30' ? '11:00' : '10:30', details: { ...day.details, where: 'home' }, detailsTouched: true })
  && !F.onlyDetailsChanged(savedKey, { ...day, scope: 'all', details: { ...day.details, where: 'home' } }))
check('…nothing changed, or a key it can\'t read: no', !F.onlyDetailsChanged(savedKey, day) && !F.onlyDetailsChanged('not json', day) && !F.onlyDetailsChanged('null', day))

console.log('\n== 5. Every way in, one action each ==')
const modal = src('src/shared/components/plan-modal/UnifiedPlanModal.tsx')
const entity = src('src/shared/components/plan-modal/PlanEntityModals.tsx')
const det = src('src/shared/components/plan-modal/DetailsSection.tsx')
check('the item screen draws Work\'s fields in the one Details section (Where a segmented control, In / Out times)',
  /fields\.includes\('where'\)/.test(det) && /<SegmentedControl<WorkWhere>/.test(det) && /<TimeRow label="In"/.test(det) && /<TimeRow label="Out"/.test(det))
check('a repeat\'s day opens with its own task\'s fields (Daily\'s row → schedule-block, a day\'s task → This day)',
  /dayTask=\{occurrenceDate \? day\.task : undefined\}/.test(entity) && /dayTask=\{task \?\? null\}/.test(entity))
check('…and saves only them through app_repeat_day_details when nothing else changed',
  /onlyDetailsChanged\(autosave\.savedKey, f\)/.test(modal) && /dayDetails\.mutateAsync\(/.test(modal) && /app_repeat_day_details/.test(src('src/features/items/workLogApi.ts')))
check('Daily\'s repeat row, every task row and Work\'s card and list show the log through the one pill',
  /<WorkLogPill details=\{row\.task\?\.details\} \/>/.test(src('src/features/daily/components/DayAgendaRows.tsx'))
  && /<WorkLogPill details=\{task\.details\} \/>/.test(src('src/features/todo/components/TaskRowParts.tsx')) && /<TaskPills task=\{task\}/.test(src('src/features/todo/components/ToDoItem.tsx'))
  && /<WorkLogPill details=\{task\.details\} \/>/.test(src('src/features/work/components/WorkTaskCard.tsx'))
  && /<TaskPills task=\{task\}/.test(src('src/features/work/components/WorkListView.tsx')))
check('the trip planner\'s cards and Home\'s To work / To home card both offer it, by the search\'s own places',
  /workDirectionOf\(search\.from, search\.to, savedStops, workAt \?\? null\)/.test(src('src/features/home/components/ruter/RoutesTab.tsx'))
  && /workDirectionOf\(from, to, stops, workAt \?\? null\)/.test(src('src/features/home/components/ruter/CardTrips.tsx')))
const rut = src('src/features/home/api/ruterApi.ts')
check('…from your location, with Work\'s stop position from EnTur: only an exact NSR:StopPlace id is asked, the answer read as numbers in range',
  /useStopPosition\(findPlace\(savedStops, 'work'\)\?\.stop_id/.test(src('src/features/home/components/ruter/RoutesTab.tsx'))
  && /useStopPosition\(findPlace\(stops, 'work'\)\?\.stop_id/.test(src('src/features/home/components/ruter/CardTrips.tsx'))
  && /const STOP_PLACE_ID = \/\^NSR:StopPlace:\\d\+\$\//.test(rut) && /if \(!STOP_PLACE_ID\.test\(stopId\)\) return null/.test(rut)
  && /Number\.isFinite\(lat\)/.test(rut))
const hooks = src('src/features/items/useWorkLog.ts')
check('one mutation each, through useMutationWithFeedback; the trip\'s toast offers Undo, and so does a Diary check\'s one-tap answer (useSetWorkDayLog)',
  (hooks.match(/useMutationWithFeedback</g) || []).length === 5 && /toast\.undo\(workTripMessage/.test(hooks)
  && /toast\.undo\(`Work day \$\{formatDate\(v\.date\)\}: \$\{workLogLine\(v\.log\)\}`/.test(hooks) && !/supabase/.test(hooks))
check('the button never sits inside the card\'s own button (a trip card stays one tap to expand)',
  /\{action && <div className="shrink-0 pr-3">\{action\}<\/div>\}\n\s*<\/div>/.test(src('src/features/home/components/ruter/TripCard.tsx')))

console.log(`\nverify-work-log: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
