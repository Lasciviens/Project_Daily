#!/usr/bin/env node
/*
 * Verification — the app's events in Apple Calendar (Phase 2b-1,
 * src/features/calendar/areas/icloudEvents.ts, run by icloud-calendar's
 * `drain`): which area an item goes to, that an item wants a calendar only by
 * its Google choice, and the iCalendar object — Google's own event rules
 * (blockEventBody, seriesEventFor) plus the area's emoji and alert and a link
 * back. Plus: the function's generated copy is current, and the drain only
 * ever writes into the app's own area calendars, the new copy before the old.
 *
 *   Run:  node scripts/verify-icloud-events.cjs
 */
process.env.TZ = 'Europe/Oslo'
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
require('sucrase/register')
const E = require('../src/features/calendar/areas/icloudEvents')
const { DEFAULT_AREAS } = require('../src/features/calendar/areas/calendarAreas')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const unfold = ics => ics.replace(/\r\n[ \t]/g, '')
// A property of the event itself (not of the time zone block before it).
const line = (ics, name) => { const u = unfold(ics); return u.slice(u.indexOf('BEGIN:VEVENT')).split('\r\n').find(l => l.startsWith(name)) ?? null }

console.log('\n== The area ==')
eq([
  E.itemArea({ category: 'football', source_type: 'training_session' }),
  E.itemArea({ category: 'daily', task_source_type: 'training_session' }),
  E.itemArea({ hevy_routine_id: 'r1' }),
  E.itemArea({ source_type: 'tv_episode' }),
  E.itemArea({ domain: 'media' }),
  E.itemArea({ category: 'projects' }),
  E.itemArea({ project_id: 'p1', domain: 'personal' }),
  E.itemArea({ domain: 'work' }),
  E.itemArea({ category: 'daily', domain: 'personal', source_type: null }),
  E.itemArea({}),
], ['football', 'training', 'training', 'media', 'media', 'work', 'work', 'work', 'personal', 'personal'],
  'football → training → media → work (with projects) → personal')
eq([E.itemArea({ category: 'games' }), E.itemArea({ task_source_type: 'game', domain: 'personal' }), E.itemArea({ category: 'games', hevy_routine_id: 'r1' }), E.itemArea({ category: 'other' })],
  ['games', 'games', 'training', 'personal'], 'Games has its own calendar (owner, 31.10.2026): category Games or a game as origin; training still comes first')
{
  const sheet = fs.readFileSync(path.join(__dirname, '../src/shared/components/plan-modal/UnifiedPlanModal.tsx'), 'utf8')
  eq(/useItemCalendarApp\(\{\n\s*category: form\.category, domain: form\.domain,\n\s*source_type: [^\n]*,\n\s*task_source_type: [^\n]*,\n\s*project_id: [^\n]*hevy_routine_id: /.test(sheet)
    && !/useItemCalendarApp/.test(fs.readFileSync(path.join(__dirname, '../src/shared/components/plan-modal/ItemForm.tsx'), 'utf8')), true,
    "the Add sheet's chip asks the server's own area rule with its inputs, once (a project's task with category Other is Work)")
}
eq([E.wantsCalendar('calendar', false), E.wantsCalendar('both', false), E.wantsCalendar('tasks', true), E.wantsCalendar('none', true), E.wantsCalendar(null, true), E.wantsCalendar(null, false)],
  [true, true, false, false, true, false], "an item wants a calendar by its Google choice; an old row (no choice saved) where it is now")

console.log('\n== A slot ==')
const now = new Date('2026-10-30T10:00:00Z')
// A Training area with an alert of 60 min (no area has one by default since 31.10.2026).
const training60 = { ...DEFAULT_AREAS.training, alertMinutes: 60 }
const base = { timeZone: 'Europe/Oslo', appUrl: 'https://lasciviens.github.io/Project_Daily/#/daily', now, look: { notes: 'notes+link', allDayAlert: null } }
const gym = E.slotEvent({ id: 'b1', date: '2026-11-02', start_time: '17:30:00', duration_minutes: 60, title: 'Lower B', busy: true, notes: 'Squat, RDL; leg press' },
  { ...base, done: false, area: training60 })
// An iCalendar uid has an address shape; the public scan for email addresses would read it as one, so it is checked in parts.
const uidParts = uid => [uid.split('@')[0], uid.split('@')[1]]
eq(uidParts(gym.uid), ['lasci-slot-b1', 'lasciviens.github.io'], 'the uid names the slot (on the app\'s own site), so a move or rename replaces its event')
eq(E.eventFileName(gym.uid), 'lasci-slot-b1.ics', 'and its file in the area calendar')
eq([line(gym.ics, 'DTSTART'), line(gym.ics, 'DTEND'), line(gym.ics, 'TRANSP')],
  ['DTSTART;TZID=Europe/Oslo:20261102T173000', 'DTEND;TZID=Europe/Oslo:20261102T183000', 'TRANSP:OPAQUE'], "Google's rules: wall-clock time in Oslo, an hour, busy")
eq(gym.ics.includes('BEGIN:VTIMEZONE') && gym.ics.includes('TZID:Europe/Oslo'), true, 'the Oslo time zone travels with the event')
eq(line(gym.ics, 'SUMMARY'), 'SUMMARY:🏋️ Lower B', "the area's emoji in front of the title")
eq([line(gym.ics, 'TRIGGER'), line(gym.ics, 'ACTION')], ['TRIGGER:-PT60M', 'ACTION:DISPLAY'], "the area's alert: Training 60 min before")
eq(line(gym.ics, 'DESCRIPTION'), "DESCRIPTION:Squat\\, RDL\\; leg press\\n\\nOpen in Lasci's Board: https://lasciviens.github.io/Project_Daily/#/daily?date=2026-11-02",
  'notes escaped, with a link back to the day')
eq(line(gym.ics, 'URL'), 'URL;VALUE=URI:https://lasciviens.github.io/Project_Daily/#/daily?date=2026-11-02', "and the same link in Apple's URL field")
const done = E.slotEvent({ id: 'b1', date: '2026-11-02', start_time: '17:30', duration_minutes: 60, title: 'Lower B', busy: true },
  { ...base, done: true, area: training60 })
eq(line(done.ics, 'SUMMARY'), 'SUMMARY:✓ 🏋️ Lower B', "done: Google's ✓ first, then the emoji")
const allDay = E.slotEvent({ id: 'b2', date: '2026-11-03', start_time: null, duration_minutes: 60, title: 'Pay rent æøå', busy: true },
  { ...base, done: false, area: DEFAULT_AREAS.work })
eq([line(allDay.ics, 'DTSTART'), line(allDay.ics, 'DTEND'), line(allDay.ics, 'TRANSP'), allDay.ics.includes('ACTION:DISPLAY'), line(allDay.ics, 'ACTION'), allDay.ics.includes('VTIMEZONE')],
  ['DTSTART;VALUE=DATE:20261103', 'DTEND;VALUE=DATE:20261104', 'TRANSP:TRANSPARENT', false, 'ACTION:NONE', false],
  "no time: all day, free, no alert unless the owner set an all-day one (Apple's no-alert marker, not the iPhone's default), no zone")
eq(line(allDay.ics, 'SUMMARY'), 'SUMMARY:💼 Pay rent æøå', 'æøå kept')
const free = E.slotEvent({ id: 'b3', date: '2026-11-03', start_time: '14:00', duration_minutes: 0, title: 'Call', busy: false },
  { ...base, done: false, area: { ...DEFAULT_AREAS.personal, emoji: '', alertMinutes: 0 } })
eq([line(free.ics, 'DTEND'), line(free.ics, 'TRANSP'), line(free.ics, 'SUMMARY'), line(free.ics, 'TRIGGER')],
  ['DTEND;TZID=Europe/Oslo:20261103T141500', 'TRANSP:TRANSPARENT', 'SUMMARY:Call', 'TRIGGER:PT0S'], 'no length: free with a nominal end; no emoji; an alert at the start')
eq(E.slotEvent({ id: 'b4', date: 'not a day', start_time: null, duration_minutes: 60, title: 'x' }, { ...base, done: false, area: DEFAULT_AREAS.personal }), null, 'a slot with no usable day has no event')
const long = E.slotEvent({ id: 'b5', date: '2026-11-03', start_time: '09:00', duration_minutes: 30, title: 'Ø'.repeat(80), busy: true }, { ...base, done: false, area: DEFAULT_AREAS.personal })
eq(long.ics.split('\r\n').every(l => Buffer.byteLength(l, 'utf8') <= 75) && unfold(long.ics).includes('Ø'.repeat(80)), true, 'lines folded at 75 octets, never inside a letter')
eq(long.ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n') && !/[^\r]\n/.test(long.ics), true, 'CRLF throughout')

console.log('\n== A repeating plan ==')
const weekly = { id: 'p1', title: 'Gym', start_time: '07:00:00', end_time: '08:00:00', busy: true, days_of_week: [1, 3], repeat_kind: 'weekly',
  effective_from: '2026-10-01', except_dates: ['2026-11-04'], notes: null, icloud_from: null }
{
  // 179: a Hevy workout's event (UTC from Hevy → Oslo's clock; summer and winter time).
  const key = 'a7d5c2f0-1b2c-4d3e-8f9a-0b1c2d3e4f50'
  const w = E.workoutEvent({ key, title: 'Lower B', description: 'Felt strong', start_time: '2026-10-21T16:30:00Z', end_time: '2026-10-21T17:35:00Z' },
    { area: training60, look: { notes: 'notes+link', allDayAlert: null }, appUrl: base.appUrl, now })
  eq([w.uid, line(w.ics, 'DTSTART'), line(w.ics, 'DTEND'), line(w.ics, 'SUMMARY'), line(w.ics, 'ACTION')],
    [`lasci-workout-${key}@lasciviens.github.io`, 'DTSTART;TZID=Europe/Oslo:20261021T183000', 'DTEND;TZID=Europe/Oslo:20261021T193500', 'SUMMARY:🏋️ Lower B', 'ACTION:NONE'],
    "a workout's event: its real times on Oslo's clock (summer time), the area's emoji, never an alert — even when the area has one")
  const winter = E.workoutEvent({ key, title: '', start_time: '2026-11-04T17:00:00Z', end_time: null },
    { area: training60, look: { notes: 'link', allDayAlert: null }, appUrl: base.appUrl, now })
  eq([line(winter.ics, 'DTSTART'), line(winter.ics, 'DTEND'), line(winter.ics, 'SUMMARY'), unfold(winter.ics).includes('Felt')],
    ['DTSTART;TZID=Europe/Oslo:20261104T180000', 'DTEND;TZID=Europe/Oslo:20261104T190000', 'SUMMARY:🏋️ Workout', false],
    'winter time; no real end: an hour; no title: "Workout"; the notes setting applies')
  eq([E.workoutEvent({ key: 'hevy-1', title: 'x', start_time: '2026-10-21T16:30:00Z', end_time: null }, { area: training60, look: base.look, appUrl: base.appUrl, now }),
      E.workoutEvent({ key, title: 'x', start_time: null, end_time: null }, { area: training60, look: base.look, appUrl: base.appUrl, now })],
    [null, null], 'no event without a uuid key (never an outside id in an address) or without a start')
  const fnSrc = fs.readFileSync(path.join(__dirname, '../supabase/functions/icloud-calendar/index.ts'), 'utf8')
  const dw = fnSrc.slice(fnSrc.indexOf('async function drainWorkout'), fnSrc.indexOf('/** Rows read per page when an area moves'))
  eq(/\.eq\('icloud_key', q\.entity_id\)\.eq\('user_id', userId\)/.test(dw) && /if \(onApple\(conf\) && !shownBySession && w\.start_time\)/.test(dw)
    && /ownEventUrl\('workout', w\.icloud_key, 'training', areaCals\)/.test(dw) && /const shownBySession = await sessionShown\(db, userId, w\.id\)/.test(dw)
    && /putEvent\(c, url, ev\.ics, null\)/.test(dw), true,
    'a workout is read live by its key, put only while Training is on Apple and its planned session\'s event is not there (never twice), at an address built from its key, over the version just read')
  const shown = fnSrc.slice(fnSrc.indexOf('async function sessionShown'), fnSrc.indexOf('/** A slot\'s task'))
  eq(/if \(\(slots \?\? \[\]\)\.length\) return \(slots \?\? \[\]\)\.some\(b => !!b\.icloud_area\)/.test(shown)
    && /return !!plan\?\.icloud_area && !!plan\.icloud_from && session\.occurrence_date >= plan\.icloud_from/.test(shown), true,
    'shown by its session: its own slot in Apple Calendar, or a repeat\'s day inside the repeat\'s Apple series (from icloud_from) — a weekly plan\'s workout is never there twice')
  eq((fnSrc.match(/await requeueSessionWorkouts\(db, userId, /g) || []).length, 5,
    'a session\'s event put or removed (slot, plan) or deleted on the iPhone looks at its workout again — never none, never two')
}
const pe = E.planEvent(weekly, { ...base, area: training60, today: '2026-10-30' })
eq([uidParts(pe.uid)[0], line(pe.ics, 'DTSTART'), line(pe.ics, 'RRULE'), line(pe.ics, 'EXDATE')],
  ['lasci-plan-p1', 'DTSTART;TZID=Europe/Oslo:20261102T070000', 'RRULE:FREQ=WEEKLY;WKST=MO;BYDAY=MO,WE', 'EXDATE;TZID=Europe/Oslo:20261104T070000'],
  "ONE series from the first day on or after the day it reached Apple Calendar (today), Google's RRULE and EXDATE")
eq([pe.plan.from, line(pe.ics, 'SUMMARY'), line(pe.ics, 'TRIGGER')], ['2026-10-30', 'SUMMARY:🏋️ Gym', 'TRIGGER:-PT60M'], 'its start day is stored (icloud_from); emoji and alert as a slot')
const kept = E.planEvent({ ...weekly, icloud_from: '2026-10-05' }, { ...base, area: training60, today: '2026-10-30' })
eq(line(kept.ics, 'DTSTART'), 'DTSTART;TZID=Europe/Oslo:20261005T070000', 'a series keeps the start day it was given (never moved by a later push)')
const allDayPlan = E.planEvent({ ...weekly, id: 'p2', start_time: null, end_time: null, except_dates: [] }, { ...base, area: DEFAULT_AREAS.personal, today: '2026-10-30' })
eq([line(allDayPlan.ics, 'DTSTART'), allDayPlan.ics.includes('ACTION:DISPLAY')], ['DTSTART;VALUE=DATE:20261102', false], 'a repeat with no time is an all-day series, no alert (unless the owner set an all-day one)')
eq(E.planEvent({ ...weekly, days_of_week: [] }, { ...base, area: training60, today: '2026-10-30' }), null, 'a repeat with no day left has no event')

console.log('\n== Every event: notes and alerts (2b-3) ==')
const look = (o) => ({ ...base, done: false, look: { ...base.look, ...o } })
const slot = { id: 'b7', date: '2026-11-03', start_time: '18:00', duration_minutes: 60, title: 'Match', busy: true, notes: 'Bring scarf' }
const desc = (o) => { const ics = unfold(E.slotEvent(slot, { ...look(o), area: DEFAULT_AREAS.football }).ics); return ics.slice(0, ics.indexOf('BEGIN:VALARM')).split('\r\n').find(l => l.startsWith('DESCRIPTION:')) ?? null }
eq([desc({ notes: 'notes+link' })?.startsWith('DESCRIPTION:Bring scarf\\n\\nOpen in Lasci'), desc({ notes: 'notes' }), desc({ notes: 'link' })?.startsWith("DESCRIPTION:Open in Lasci's Board"), desc({ notes: 'none' })],
  [true, 'DESCRIPTION:Bring scarf', true, null], "an event's notes carry what the owner picked: notes and the link, notes only, the link only, or nothing")
eq(E.slotEvent(slot, { ...look({ notes: 'none' }), area: DEFAULT_AREAS.football }).ics.includes('URL;VALUE=URI:'), true, "the link field itself stays (Apple's URL field, #7)")
const allDaySlot = { id: 'b8', date: '2026-11-03', start_time: null, duration_minutes: 60, title: 'Birthday', busy: true }
const trig = (o) => line(E.slotEvent(allDaySlot, { ...look(o), area: DEFAULT_AREAS.personal }).ics, 'TRIGGER')
eq([trig({ allDayAlert: { dayBefore: false, time: '09:00' } }), trig({ allDayAlert: { dayBefore: true, time: '09:00' } }), trig({ allDayAlert: { dayBefore: false, time: '00:00' } }), trig({ allDayAlert: null })],
  ['TRIGGER:PT540M', 'TRIGGER:-PT900M', 'TRIGGER:PT0S', 'TRIGGER;VALUE=DATE-TIME:19760401T005545Z'],
  'an all-day alert at a time on the day (PT540M = 09:00), the day before (-PT900M = 09:00 the day before), or Apple\'s no-alert marker')
const timedNone = E.slotEvent(slot, { ...look({}), area: { ...DEFAULT_AREAS.football, alertMinutes: null } }).ics
eq([timedNone.includes('ACTION:NONE'), timedNone.includes('ACTION:DISPLAY')], [true, false], 'an area with alert "None" writes Apple\'s no-alert marker (the iPhone adds no default alert)')
eq(trig({ allDayAlert: { dayBefore: false, time: '25:99' } }), 'TRIGGER;VALUE=DATE-TIME:19760401T005545Z', 'a time that isn\'t one gives no alert, never a broken line')

console.log('\n== No alert by default, on every event (owner, 24.11.2026: "Default alert on apple calendar should be none on everything") ==')
{
  // Without any VALARM, iCloud adds the calendar's default alert on a create (Apple's CalendarServer: processAlarms →
  // addAlarms, only to a component with no VALARM; the iPhone does the same): so "no alert" must be Apple's marker,
  // exactly one, never an empty event (docs/integrations/icloud-caldav.md → Default alerts).
  const alarms = (ics) => { const u = unfold(ics); return [...u.matchAll(/BEGIN:VALARM\r\n([\s\S]*?)\r\nEND:VALARM/g)].map(m => m[1].split('\r\n')) }
  const isMarker = (ics) => JSON.stringify(alarms(ics)) === JSON.stringify([E.NO_ALERT.slice(1, -1)])
  eq(E.NO_ALERT, ['BEGIN:VALARM', 'ACTION:NONE', 'TRIGGER;VALUE=DATE-TIME:19760401T005545Z', 'END:VALARM'],
    "Apple's no-alert marker: ACTION:NONE at 01.04.1976 00:55:45 UTC (RFC 9074 §8's ignored trigger), no X-APPLE-DEFAULT-ALARM (that flag would mark it as the default to replace)")
  const areas = Object.keys(DEFAULT_AREAS)
  eq(areas.filter(k => DEFAULT_AREAS[k].alertMinutes !== null), [], 'no area has an alert of its own by default')
  const lookNone = { ...base, done: false, look: { notes: 'notes+link', allDayAlert: null } }
  const events = []
  for (const k of areas) {
    const area = DEFAULT_AREAS[k]
    events.push([`${k}: a timed slot`, E.slotEvent({ id: 'n1', date: '2026-11-03', start_time: '18:00', duration_minutes: 60, title: 'Match', busy: true }, { ...lookNone, area })])
    events.push([`${k}: a slot with no length`, E.slotEvent({ id: 'n2', date: '2026-11-03', start_time: '18:00', duration_minutes: null, title: 'Call', busy: false }, { ...lookNone, area })])
    events.push([`${k}: an all-day slot`, E.slotEvent({ id: 'n3', date: '2026-11-03', start_time: null, duration_minutes: null, title: 'Birthday', busy: true }, { ...lookNone, area })])
    events.push([`${k}: a slot whose alerts are "Default" (none of its own)`, E.slotEvent({ id: 'n4', date: '2026-11-03', start_time: '09:00', duration_minutes: 30, title: 'A', busy: true, alerts: null }, { ...lookNone, area })])
    events.push([`${k}: a slot whose alert is "None"`, E.slotEvent({ id: 'n5', date: '2026-11-03', start_time: '09:00', duration_minutes: 30, title: 'A', busy: true, alerts: [] }, { ...lookNone, area: { ...area, alertMinutes: 30 } })])
    events.push([`${k}: a timed repeat`, E.planEvent(weekly, { ...base, look: lookNone.look, area, today: '2026-10-30' })])
    events.push([`${k}: an all-day repeat`, E.planEvent({ ...weekly, id: 'p3', start_time: null, end_time: null, except_dates: [] }, { ...base, look: lookNone.look, area, today: '2026-10-30' })])
  }
  events.push(['a workout (even in an area with an alert)', E.workoutEvent({ key: 'a7d5c2f0-1b2c-4d3e-8f9a-0b1c2d3e4f50', title: 'Lower B', start_time: '2026-10-21T16:30:00Z', end_time: null },
    { area: training60, look: lookNone.look, appUrl: base.appUrl, now })])
  const wrong = events.filter(([, ev]) => !ev || !isMarker(ev.ics)).map(([name]) => name)
  eq(wrong, [], `every event with no alert picked carries exactly Apple's no-alert marker — never no VALARM, never a display alert (${events.length} events)`)
  eq(events.every(([, ev]) => (unfold(ev.ics).match(/^BEGIN:VEVENT$/gm) || []).length === 1), true, 'one VEVENT per object (iCloud adds a default to every component without a VALARM, an override day too)')
  eq(isMarker(E.slotEvent({ id: 'n6', date: '2026-11-03', start_time: '09:00', duration_minutes: 30, title: 'A', busy: true }, { ...lookNone, area: training60 }).ics), false,
    'an alert the owner set (the area\'s, in Settings → Calendar) is still written — only the default is none')
}

console.log('\n== Hostile text (security review, 30.10.2026) ==')
eq([E.icsEscape('Lunch\u2028ATTENDEE:mailto:ola@example.com'), E.icsEscape('Lunch\u0085X'), E.icsEscape('Lunch\u2029X')],
  ['LunchATTENDEE:mailto:ola@example.com', 'LunchX', 'LunchX'], 'U+0085 and U+2028/2029 (line ends to some parsers) are dropped too')
eq(E.icsEscape('Lunch\rATTENDEE;RSVP=TRUE:mailto:ola@example.com\u0007'), 'Lunch\\nATTENDEE\\;RSVP=TRUE:mailto:ola@example.com', 'a lone CR becomes an escaped line break; other control characters are dropped')
const sneaky = E.slotEvent({ id: 'b6', date: '2026-11-03', start_time: '09:00', duration_minutes: 30, title: 'Lunch\rATTENDEE:mailto:ola@example.com', busy: true, notes: 'a\r\nb\nc' },
  { ...base, done: false, area: { ...DEFAULT_AREAS.personal, emoji: '🏠\r' } })
eq(unfold(sneaky.ics).split('\r\n').filter(l => /^ATTENDEE/.test(l)).length, 0, 'a title, note or emoji with line breaks never adds a property')
let guarded = false
try { E.eventObject({ uid: 'x', body: { summary: 'x', start: { date: '2026-11-03' }, end: { date: '2026-11-04' }, transparency: 'transparent', recurrence: ['RRULE:FREQ=DAILY\r\nATTENDEE:mailto:ola@example.com'] }, area: DEFAULT_AREAS.personal, notes: null, link: 'https://example.com', now }) } catch { guarded = true }
eq(guarded, true, 'the last guard refuses any event line that still holds a control character')
const { seriesTimeZone, planTimeZone } = require('../src/features/calendar/calendarSeries')
eq([seriesTimeZone('America/New_York'), seriesTimeZone('Etc/GMT+1'), seriesTimeZone('Europe/Oslo:20261102T070000\r\nATTENDEE:mailto:x@example.com'), seriesTimeZone('Not/AZone'), seriesTimeZone(null)],
  ['America/New_York', 'Etc/GMT+1', 'Europe/Oslo', 'Europe/Oslo', 'Europe/Oslo'], 'a stored zone is used only when it is a real zone name (never text that lands in TZID=)')
eq(planTimeZone({ time_zone: 'Europe/Oslo\r\nX:1', google_calendar_time_zone: null }), 'Europe/Oslo', 'a plan\'s stored zone goes through the same check (Google too)')

console.log('\n== The function ==')
try { execFileSync('node', [path.join(__dirname, 'sync-icloud-shared.mjs'), '--check'], { stdio: 'pipe' }); eq(true, true, "the function's copy of the event rules is current (sync-icloud-shared)") }
catch { eq(false, true, "the function's copy of the event rules is current — run node scripts/sync-icloud-shared.mjs") }
const src = fs.readFileSync(path.join(__dirname, '../supabase/functions/icloud-calendar/index.ts'), 'utf8')
const { transform } = require('sucrase')
const pure = src.slice(src.indexOf('// <icloud-pure>'), src.indexOf('// </icloud-pure>'))
const F = new Function(`${transform(pure.replace(/^export /gm, ''), { transforms: ['typescript'] }).code}\nreturn { ownEventUrl, drainStep, validEtag, onApple, ownEventOfHref, titleFromSummary, bareTitleFromSummary, readbackChangeOf,
  drainItemOf, drainItemsOf, DRAIN_ITEM_ENTITIES, DRAIN_MAX_ITEMS, DRAIN_NAMED_MAX_MS, drainOrder, itemRowMayGo, retryDelayMs, ITEM_RETRY_GAP_MS,
  sendFailureText, APP_FAULT, GUARD_REFUSALS, stepFailureText, APP_FAULT_STEP, faultFrames, ICloudError }`)()
const cals = { work: { url: 'https://p67-caldav.icloud.com:443/123/calendars/lasci-work/' }, media: { url: 'https://evil.example/lasci-media/' } }
const id = '2c5e1b9a-4d0f-4a3b-9e7c-1f2a3b4c5d6e'
eq(F.ownEventUrl('slot', id, 'work', cals), `https://p67-caldav.icloud.com/123/calendars/lasci-work/lasci-slot-${id}.ics`, "an event's address is its own file in the area calendar the app made")
eq([F.ownEventUrl('slot', '../../work/x', 'work', cals), F.ownEventUrl('slot', id, '../work', cals), F.ownEventUrl('slot', id, 'personal', cals), F.ownEventUrl('plan', id, 'media', cals)],
  [null, null, null, null], 'never from a stored address: a forged id or area, an area with no calendar, or one outside iCloud gives no address at all')
const drainOne = src.slice(src.indexOf('async function drainOne'), src.indexOf('async function openCreds'))
const drain = src.slice(src.indexOf('async function drainAccount'), src.indexOf('const MOVE_PAGE'))
eq(!/icloud_href|\.href\b/.test(drainOne) && /ownEventUrl\(/.test(drainOne), true, 'the drain stores and trusts only the area key, never an address')
eq((drainOne.match(/if \(step === 'put'\) \{\n\s*const url = ownEventUrl\([^)]*\)\n\s*if \(!url\) throw new ICloudError\('calendars', NO_AREA_CALENDAR\)/g) || []).length, 2,
  'an event is put only when the item wants a calendar and its area is on and on Apple; a missing area calendar keeps the row waiting (never a silent skip)')
eq(/wantsCalendar\(t \? t\.google_target : null,/.test(drainOne), true, 'a slot with no task is on a calendar only where it is now (never put there by default)')
eq(/const skippedDay = !!b\.schedule_block_id && t\?\.status === 'cancelled' && !t\.closed_reason\n\s*const wanted = !skippedDay && wantsCalendar\(/.test(drainOne) && /schedule_block_id, icloud_area/.test(drainOne) && /\.select\('status, closed_reason, /.test(drainOne), true,
  'a skipped day of a repeat comes off Apple Calendar (Undo of the skip puts it back); a day marked missed stays')
eq(/function removeOwnEvent[\s\S]{0,400}if \(!url\) throw new ICloudError\('calendars', NO_AREA_CALENDAR\)/.test(src), true, 'a link is never cleared without a real DELETE')
eq((drainOne.match(/const etag = await putEvent\([^\n]*\n\s*if \(!\(await link\([^\n]*\n[\s\S]{0,500}?\}\n\s*await removeOld\(/g) || []).length, 2,
  'the new copy first, linked only while the row still is what was read, then the old copies go')
eq(/const now = await eventNow\(c, url\)\n\s*const match = now\.gone \? null : etag \?\? now\.etag\n\s*const r = await dav\(c, 'PUT', url, ics, now\.gone \? \{ 'If-None-Match': '\*' \} : match \? \{ 'If-Match': match \} : \{\}\)/.test(src), true,
  'every write reads the event first and goes only over the version read (or the one the app knew): a change on the iPhone is never written over; one deleted there is made again (If-None-Match)')
eq(/const now = await eventNow\(c, url\)\n\s*if \(now\.gone\) return\n[^\n]*\n\s*const r = await dav\(c, 'DELETE', url, undefined, now\.etag \? \{ 'If-Match': now\.etag \} : \{\}\)\n\s*if \(r\.status === 412\) throw new ICloudError\('changed'/.test(src), true,
  'a remove reads the event first and removes only the version read (a change since waits for the read-back)')
eq(/\/\^\(ATTENDEE\|ORGANIZER\)\[;:\]\/im\.test\(r\.text\)\) throw new ICloudError\('invited'/.test(src) && /new URL\(r\.url\)\.pathname !== new URL\(url\)\.pathname\) throw new ICloudError\('redirect'/.test(src)
  && !/refuseIfInvited/.test(src), true,
  'an event with invitees is never rewritten or removed (iCloud would email them in the owner\'s name), whatever version the row stores; an answer for another place is refused')
eq(/r\.status === 412\) throw new ICloudError\('changed'/.test(src), true, 'a write over a version changed on the iPhone is refused (412) and waits for the read-back')
const drainAction = drain
eq(/\.or\(`drain_until\.is\.null,drain_until\.lt\.\$\{nowIso\}`\)/.test(drainAction) && /finally \{\n[^\n]*\n\s*await db\.from\('icloud_credentials'\)\.update\(\{ drain_until: null \}\)\.eq\('user_id', userId\)\.eq\('drain_until', lease\)/.test(drainAction), true, 'one drain at a time per account (a lease; only its own is given back)')
eq(/if \(prefsError\) throw new ICloudError\('prefs'/.test(drainAction) && !/last_error: null/.test(drainAction), true, "settings that can't be read are never guessed; a drain itself never wipes the account's last problem")
eq(/function clearRunProblem[\s\S]{0,300}\.not\('last_error', 'like', `\$\{NOT_MADE\}%`\)/.test(src) && /`\$\{NOT_MADE\}: \$\{notMade/.test(src)
  && (src.match(/await clearRunProblem\(db, /g) || []).length === 2, true,
  "a run that went through (the drain action, the timer) clears a failed run's problem; setup's \"Not made…\" stays until a setup run makes it")
eq(/lt\('icloud_horizon', addDaysIso\(today, SERIES_TOPUP_DAYS\)\)/.test(drainAction), true, "a monthly series' date list is renewed before it runs out (90 days)")
const reads = [...drainOne.matchAll(/db\.from\((?:'[a-z_]+'|table)\)[^\n]*(?:\n\s+\.[^\n]*)*/g)].map(m => m[0])
eq(reads.length >= 4 && reads.every(r => /\.eq\('user_id', userId\)/.test(r)), true, `every read and write of the live rows is the caller's own (${reads.length})`)
eq(/\.delete\(\)\.eq\('id', q\.id\)\.eq\('user_id', userId\)\.eq\('requested_at', q\.requested_at\)/.test(drain), true, 'a queue row goes only while requested_at is what was read (a newer change waits)')
eq(!/console\.(log|error|warn)\([^)]*(title|summary|notes|ics)/i.test(src), true, 'no title, note or event text is ever logged')
eq(!/'PROPPATCH'|'MKCALENDAR'/.test(drainOne), true, 'the drain never makes or changes a calendar')


console.log('\n== The switch per area (2b-2, migration 175) ==')
const step = (wanted, apple, inApple, waitsForGoogleTask) => F.drainStep({ wanted, apple, inApple, waitsForGoogleTask })
eq([step(true, true, false, false), step(true, true, true, false)], ['put', 'put'], 'an item that wants a calendar in an area in use is put there')
eq([step(true, false, true, false), step(true, false, false, false)], ['keep', 'none'],
  'an area turned off: its events already in Apple Calendar stay; nothing new goes there')
eq([step(false, true, true, true), step(false, true, true, false), step(false, false, false, false)], ['keep', 'remove', 'none'],
  'moved to Google Tasks: the Apple copy waits for the Google Task; off every calendar it goes; nothing in Apple, nothing to do')
eq([F.onApple({ enabled: true }), F.onApple({ enabled: false }), F.onApple({ enabled: true, app: 'google' })], [true, false, true],
  'an area writes to Apple whenever it is in use (Apple is the only calendar since 208; an old saved `app` key is not read)')
eq([F.validEtag('"abc-1"'), F.validEtag('W/"x"'), F.validEtag('"a"\r\nX-Evil: 1'), F.validEtag('abc'), F.validEtag('""'), F.validEtag(null)],
  ['"abc-1"', 'W/"x"', null, null, null, null], 'a stored version goes into If-Match only as one quoted value (never a header break)')
eq(/validEtag\(b\.icloud_etag\)/.test(drainOne) && /validEtag\(p\.icloud_etag\)/.test(drainOne), true, 'the drain sends a stored version only through that check')
eq((drainOne.match(/await removeOld\('(slot|plan)', [bp]\.id, area, [bp]\.icloud_area, q\.area\)\n(?:\s*if \(area === 'training'[^\n]*await requeueSessionWorkouts\([^\n]*\n)?\s*return 'put'/g) || []).length, 2,
  'an item is put only after its Apple copy is in and linked')
eq(!/icloud_hand_over|google_calendar_event_id|googleCopy/.test(drainOne), true,
  'the drain never touches Google Calendar (no hand-over, no Google link read): nothing is deleted in Google (owner, 25.11.2026)')
eq((drainOne.match(/if \(step === 'keep'\) \{\n\s*await removeOld\('(slot|plan)', [bp]\.id, [bp]\.icloud_area, q\.area\)\n\s*return 'kept'/g) || []).length, 2,
  'a kept item keeps its linked Apple copy (only an unlinked one left by an Undo goes)')
const handler = src.slice(src.indexOf('Deno.serve('))
eq(/const syncHeader = req\.headers\.get\('x-sync-secret'\)\n\s*if \(syncHeader !== null\) \{\n\s*const syncSecret = Deno\.env\.get\('ICLOUD_SYNC_SECRET'\)\n\s*if \(!syncSecret \|\| !\(await sameSecret\(syncHeader, syncSecret\)\)\) return answer\(\{ error: 'forbidden' \}, 401\)/.test(handler)
   && handler.indexOf("req.headers.get('x-sync-secret')") < handler.indexOf("req.headers.get('authorization')"), true,
  'the timer is let in only with the sync secret (constant time; none set: refused) — every other call needs a signed-in app user')
const everyAccount = src.slice(src.indexOf('async function drainEveryAccount'), src.indexOf('async function sameSecret'))
eq(/if \(!\(await isAppUser\(r\.user_id\)\)\) continue/.test(everyAccount) && /const total: Record<string, number>/.test(everyAccount) && /\n  return total\n\}/.test(everyAccount), true,
  'the timer drains only accounts the app serves, and answers counts only')
eq(/\[functions\.icloud-calendar\]\nverify_jwt = false/.test(fs.readFileSync(path.join(__dirname, '../supabase/config.toml'), 'utf8')), true,
  'config.toml lets the timer reach the function (the check is in its code)')
const move = src.slice(src.indexOf("if (action === 'move')"), src.indexOf("if (!row || !row.app_password)"))
const moveFn = src.slice(src.indexOf('async function queueAreaMove'), src.indexOf('async function drainEveryAccount'))
eq(/!\(AREA_KEYS as readonly string\[\]\)\.includes\(areaKey\) \|\| !\(MOVE_FROM as readonly string\[\]\)\.includes\(from\)/.test(move), true, 'a move names one of the five areas and a known start, nothing else')
eq(/part === 'past days of a repeat'\) page = page\.lt\('date', today\)\.not\('schedule_block_id', 'is', null\)/.test(moveFn), true,
  'from today on also takes the earlier days of a repeat with a slot of their own (they go with the series)')
const disconnect = src.slice(src.indexOf("if (action === 'disconnect')"), src.indexOf("if (action === 'move')"))
eq(/\.from\('icloud_credentials'\)\.delete\(\)\.eq\('user_id', user\.id\)/.test(disconnect) && !/onApple/.test(disconnect), true,
  'disconnect deletes only the caller\'s own stored password; with Apple the only calendar, nothing waits for another one (208)')
eq(/if \(!dryRun && !onApple\(/.test(moveFn), true, "an area's items are queued only once it is turned on (the preview only counts)")
const moveReads = [...moveFn.matchAll(/db\.from\('[a-z_]+'\)[^\n]*(?:\n\s+\.[^\n]*)*/g)].map(m => m[0]).filter(r => !/\.upsert\(/.test(r))
eq(moveReads.length >= 4 && moveReads.every(r => /\.eq\('user_id', userId\)/.test(r)), true, `a move reads only the caller's own rows (${moveReads.length})`)


console.log('\n== Changes from Apple Calendar (2c, migration 176) ==')
const pid = '2c5e1b9a-4d0f-4a3b-9e7c-1f2a3b4c5d6e'
eq([F.ownEventOfHref(`/123/calendars/lasci-work/lasci-slot-${pid}.ics`), F.ownEventOfHref(`/123/calendars/lasci-work/lasci-plan-${pid.toUpperCase()}.ics`)],
  [{ entity: 'slot', id: pid }, { entity: 'plan', id: pid }], "the app's own event file names give the item")
eq([F.ownEventOfHref('/123/calendars/lasci-work/ABC-owner-made.ics'), F.ownEventOfHref(`/x/lasci-slot-${pid}.ics/../evil.ics`), F.ownEventOfHref(`/x/lasci-slot-${pid}x.ics`), F.ownEventOfHref('/x/%E0%A4%A.ics')],
  [null, null, null, null], 'any other name (an event the owner made, a trick path, a broken escape) gives nothing')
eq([F.titleFromSummary('✓ 🏋️ Lower B', '🏋️'), F.titleFromSummary('🏋️ Lower B', '🏋️'), F.titleFromSummary('Lower B', '🏋️'), F.titleFromSummary('Lunch\u0007\u0000 ok', '')],
  ['Lower B', 'Lower B', 'Lower B', 'Lunch ok'], "a title read back loses the done mark and the area's emoji the app put there, and control characters")
eq([F.titleFromSummary('🎂 Birthday', ''), F.titleFromSummary('→ Call the bank', ''), F.titleFromSummary('⚽ Derby', '🥅')], ['🎂 Birthday', '→ Call the bank', '⚽ Derby'],
  "a symbol of the owner's own title stays (an area with no emoji, or another emoji): the title read back is never cut")
eq([F.bareTitleFromSummary('⚽ Derby', '🥅'), F.bareTitleFromSummary('#1 Derby', '🥅'), F.bareTitleFromSummary('⚽', '🥅')], ['Derby', '#1 Derby', '⚽'],
  'only for comparing: an emoji from before the area\'s emoji changed comes off (a first word of symbols only — never "#1", never the whole title)')
const ev = (...lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const suid = `lasci-slot-${pid}@lasciviens.github.io`
eq(F.readbackChangeOf(ev(`UID:${suid}`, 'DTSTART;TZID=Europe/Oslo:20261113T183000', 'DTEND;TZID=Europe/Oslo:20261113T200000', 'SUMMARY:⚽ Match (moved)', 'LAST-MODIFIED:20261030T150000Z'), 'slot', suid, '⚽'),
  { allDay: false, date: '2026-11-13', time: '18:30', minutes: 90, busy: true, title: 'Match (moved)', titleBare: 'Match (moved)', lastModified: '2026-10-30T15:00:00Z' },
  'an event moved on the iPhone: its day, time, length and title on the Oslo clock, and when it was changed')
eq(F.readbackChangeOf(ev(`UID:${suid}`, 'DTSTART:20261113T173000Z', 'DURATION:PT45M', 'TRANSP:TRANSPARENT', 'SUMMARY:x'), 'slot', suid, ''),
  { allDay: false, date: '2026-11-13', time: '18:30', minutes: 45, busy: false, title: 'x', titleBare: 'x', lastModified: null },
  'a UTC time is read on the Oslo clock; a DURATION gives the length; Free is not busy; no stamp stays null (never applied)')
eq(F.readbackChangeOf(ev(`UID:${suid}`, 'DTSTART;VALUE=DATE:20261114', 'DTEND;VALUE=DATE:20261115', 'SUMMARY:Birthday'), 'slot', suid, '').allDay, true, 'an all-day event reads as all day')
eq([F.readbackChangeOf(ev(`UID:${suid}`, 'DTSTART;TZID=Mars/Olympus:20261113T183000', 'SUMMARY:x'), 'slot', suid, ''),
    F.readbackChangeOf(ev('UID:someone-else@example.com', 'DTSTART:20261113T173000Z', 'SUMMARY:x'), 'slot', suid, '')],
  [null, null], 'a time in a zone the server can\'t read, or another uid, gives nothing (never a guess)')
const puid = `lasci-plan-${pid}@lasciviens.github.io`
const series = ['BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', `UID:${puid}`, 'DTSTART;TZID=Europe/Oslo:20261103T063000', 'DTEND;TZID=Europe/Oslo:20261103T073000', 'RRULE:FREQ=WEEKLY;BYDAY=TU',
  'EXDATE;TZID=Europe/Oslo:20261110T063000,20261117T063000', 'EXDATE;VALUE=DATE:20261124', 'SUMMARY:🏋️ Swim 2 km', 'LAST-MODIFIED:20261030T150000Z', 'END:VEVENT',
  'BEGIN:VEVENT', `UID:${puid}`, 'RECURRENCE-ID;TZID=Europe/Oslo:20261103T063000', 'DTSTART;TZID=Europe/Oslo:20261104T070000', 'DTEND;TZID=Europe/Oslo:20261104T074500', 'SUMMARY:🏋️ Swim', 'LAST-MODIFIED:20261030T151000Z', 'END:VEVENT',
  'BEGIN:VEVENT', `UID:${puid}`, 'RECURRENCE-ID;TZID=Europe/Oslo:20261201T063000', 'STATUS:CANCELLED', 'DTSTART;TZID=Europe/Oslo:20261201T063000', 'END:VEVENT',
  'END:VCALENDAR'].join('\r\n')
eq(F.readbackChangeOf(series, 'plan', puid, '🏋️'), {
  title: 'Swim 2 km', titleBare: 'Swim 2 km', lastModified: '2026-10-30T15:10:00Z', days: [
    { originalDate: '2026-11-10', cancelled: true }, { originalDate: '2026-11-17', cancelled: true }, { originalDate: '2026-11-24', cancelled: true },
    { originalDate: '2026-11-03', allDay: false, date: '2026-11-04', time: '07:00', minutes: 45, busy: true, title: 'Swim' },
    { originalDate: '2026-12-01', cancelled: true },
  ] }, "a series: its title, its newest stamp, every deleted day (EXDATEs, a cancelled day) and a moved day")

const rbArea = src.slice(src.indexOf('async function readBackArea'), src.indexOf('async function readBackCalendarLook'))
eq(/return ownEventUrl\(o\.entity, o\.id, area, areaCals\) === new URL\(href, calUrl\)\.toString\(\) \? o : null/.test(rbArea)
   && /readbackChangeOf\(item\.ics, o\.entity, `lasci-\$\{o\.entity\}-\$\{o\.id\}@lasciviens\.github\.io`/.test(rbArea), true,
  "only the app's own events: the file name, the whole address the app builds itself (exact, never startsWith), and the uid inside")
eq(/if \(!counts\.failed && !stopped && todo\.length <= READBACK_MAX && newToken\)/.test(rbArea), true, 'the token moves only when every change was handled')
eq(!/removed = /.test(rbArea.slice(rbArea.indexOf('if (!token) {'))) , true, 'reading every event (no token) never infers a deletion')
const rbReads = [...rbArea.matchAll(/db\.from\((?:'[a-z_]+'|table)\)[^\n]*(?:\n\s+\.[^\n]*)*/g)].map(m => m[0]).filter(r => !/\.upsert\(/.test(r))
eq(rbReads.length >= 1 && rbReads.every(r => /\.eq\('user_id', userId\)/.test(r)), true, `the read-back reads only the account's own rows (${rbReads.length})`)
const drainFn = src.slice(src.indexOf('async function drainAccount'), src.indexOf('const MOVE_PAGE'))
eq(drainFn.indexOf('await readBackAccount(') > drainFn.indexOf("update({ drain_until: lease })") && drainFn.indexOf('await readBackAccount(') < drainFn.indexOf("from('icloud_outbox')"), true,
  'changes from the iPhone are read inside the drain\'s lease, before anything is sent')
const lookFn = src.slice(src.indexOf('async function readBackCalendarLook'), src.indexOf('async function readBackAccount'))
eq(/if \(!state\?\.written_name && !state\?\.written_color\)[\s\S]{0,300}return false/.test(lookFn) && /iName !== state\.written_name/.test(lookFn), true,
  "a calendar's name comes back only when it differs from what the app last wrote (the first look is the baseline)")
eq(/change\.foreign = !!\(mine && now && validEtag\(mine\) && mine !== now\)/.test(rbArea), true,
  "a version the app didn't write (it knew its own) is someone else's change, even with no LAST-MODIFIED stamp")
eq(/return look \|\| !state\?\.synced_at \|\| Date\.now\(\) - Date\.parse\(state\.synced_at\) > READBACK_FRESH_MS/.test(src) && /started = Date\.now\(\) \/\/ the send's own time budget/.test(src), true,
  'a save skips a calendar read in the last minute, and the send gets its own time after the read-back')
eq(/if \(action === 'status'\) \{[\s\S]{0,400}from\('icloud_sync_state'\)\.select\('area, synced_at, last_error'\)\.eq\('user_id', user\.id\)/.test(src), true,
  'the card is told when changes were last read and any problem (never silent)')
eq(/const removedOwn = await stillLinked\(db, userId, area, /.test(rbArea) && /\.eq\('icloud_area', area\)\.in\('id', ids\.slice\(at, at \+ 100\)\)/.test(src), true,
  'only removals of events still linked to that calendar count: the app\'s own deletes and moves never hold the read-back back')
eq(/if \(removedOwn\.length > READBACK_MAX_REMOVED\) \{/.test(rbArea) && /const READBACK_MAX_REMOVED = 20/.test(src), true,
  'more than 20 of the app\'s events removed at once: none is let go, the token stays and it is said')
eq(/if \(Date\.now\(\) > deadline\) \{ stopped = true; return \}/.test(rbArea) && /!counts\.failed && !stopped &&/.test(rbArea), true,
  'the read-back keeps to its share of the drain\'s time; past it nothing new starts and the token stays')
const rbAccount = src.slice(src.indexOf('async function readBackAccount'), src.indexOf("type DrainCounts"))
eq(/await Promise\.allSettled\(areas\.map/.test(rbAccount) && !/await Promise\.all\(areas/.test(rbAccount), true,
  'every area calendar finishes before the drain goes on or gives its lease back (never work left running)')
eq(/filter\(d => \(d\.originalDate \?\? ''\) >= today\)\.slice\(0, 31\)/.test(rbArea), true, "a series' days: only from today on, at most 31 (the database checks the same)")
eq(/db\.rpc\('icloud_calendar_look'/.test(lookFn) && !/from\('calendar_prefs'\)\.upsert/.test(lookFn), true,
  "a calendar renamed on the iPhone changes only its name and colour in Settings (one narrow update, never the whole document)")
const readFile = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
eq(/BLOCK_EVENT_RESET: RowOverrides = \{ time_blocks: \{ google_calendar_event_id: null, icloud_area: null, icloud_etag: null \} \}/.test(readFile('src/features/calendar/areas/restoreResets.ts'))
   && /icloud_area: null, icloud_etag: null, icloud_horizon: null/.test(readFile('src/features/calendar/areas/restoreResets.ts')), true,
  'Undo of a delete puts the item back without its old Apple link (the next read-back never takes it for deleted on the iPhone)')
eq(/res\.status === 503\) \{[^\n]*throw new ICloudError\('busy'/.test(src) && /e\.code === 'auth' \|\| e\.code === 'busy'\)\) \{\n[^]*?\n\s*throw e\n\s*\}/.test(drainFn), true,
  "iCloud's rate limit (503) stops the run instead of hammering it")

console.log('\n== A save\'s own item goes first (03.11.2026) ==')
// The owner: "the task did not come over to apple calendar" — it came minutes later: the drain sent the oldest 25 rows and
// never the one just saved. A save now names its item; the server sends that row first and says what happened to it.
{
  const sid = '2c5e1b9a-4d0f-4a3b-9e7c-1f2a3b4c5d6e'
  eq([F.drainItemOf({ entity: 'slot', id: sid }), F.drainItemOf({ entity: 'plan', id: sid.toUpperCase() }), F.drainItemOf(undefined), F.drainItemOf(null)],
    [{ entity: 'slot', id: sid }, { entity: 'plan', id: sid }, undefined, undefined],
    'a save names its slot or its repeating plan by its uuid (kept lower case); none given is a plain drain')
  eq(F.DRAIN_ITEM_ENTITIES, ['slot', 'plan'], "the kinds a save can name are the queue's own (173, 179) — a workout is never saved in the app (182)")
  const refused = [
    { entity: 'workout', id: sid }, { entity: 'time_blocks', id: sid }, { entity: 'task', id: sid }, { entity: 'SLOT', id: sid }, { entity: ['slot'], id: sid },
    { entity: 'slot', id: `${sid} ` }, { entity: 'slot', id: `${sid}\r\nX: 1` }, { entity: 'slot', id: `../${sid}` }, { entity: 'slot', id: "x' or 1=1--" },
    { entity: 'slot', id: 'b1' }, { entity: 'slot', id: 42 }, { entity: 'slot' }, { id: sid }, 'slot', 42, [sid], { entity: 'slot', id: `${sid},entity_id.neq.x` },
  ]
  eq(refused.map(F.drainItemOf), refused.map(() => null),
    'anything else is refused (a workout, a table name, another case, a padded or broken id, an injected filter, a bare string)')
  const handler = src.slice(src.indexOf("if (action === 'drain') {"), src.indexOf("if (action === 'remove') {"))
  // A save names up to 3 rows in the order they must arrive (a "This day" edit: its plan's EXDATE, then the day).
  const pid = '3d6f2cab-5e10-4b4c-8fa1-2a3b4c5d6e7f'
  eq([F.drainItemsOf([{ entity: 'plan', id: pid }, { entity: 'slot', id: sid }]), F.drainItemsOf(undefined), F.drainItemsOf(null)],
    [[{ entity: 'plan', id: pid }, { entity: 'slot', id: sid }], undefined, undefined], 'a save names its rows in their order; none given is a plain drain')
  const refusedLists = [[], [{ entity: 'slot', id: sid }, { entity: 'slot', id: sid }], [{ entity: 'slot', id: sid }, { entity: 'workout', id: pid }],
    Array.from({ length: 4 }, (_, i) => ({ entity: 'slot', id: `${sid.slice(0, -1)}${i}` })), { entity: 'slot', id: sid }, 'slot', [null], [sid]]
  eq(refusedLists.map(F.drainItemsOf), refusedLists.map(() => null),
    'refused: an empty list, a row named twice, any refused row, more than 3, a bare item, a string, a null or a bare id')
  eq(F.DRAIN_MAX_ITEMS, 3, 'at most 3 rows per save')
  eq(/const items = drainItemsOf\(body\.items\)\n\s*if \(items === null\) return answer\(\{ error: 'Bad request' \}, 400\)\n\s*const result = await drainAccount\(db, user\.id, creds, row\.area_calendars \?\? \{\}, row\.calendar_home_url, \{ look: body\.look === true, items \}\)/.test(handler), true,
    'a refused list answers 400 before the drain starts (no lease, no queue read, nothing sent)')
  const own = drain.slice(drain.indexOf('for (const it of opts.items ?? []) {'), drain.indexOf('const maxMs = '))
  // 220: the queue's columns (QUEUE_COLS) add the iPhone event's fields; a held delete is never a save's own row; the import's budget is
  // the fourth use of opts.items (a save's drain gives the import a short one).
  eq(/db\.from\('icloud_outbox'\)\.select\(`\$\{QUEUE_COLS\}, next_try_at, last_error`\)\n\s*\.eq\('user_id', userId\)\.eq\('entity', it\.entity\)\.eq\('entity_id', it\.id\)\.is\('held_at', null\)\.maybeSingle\(\)/.test(own)
    && /const QUEUE_COLS = 'id, entity, entity_id, area, requested_at, attempts, import_fields, invitees_ok_at, held_released'/.test(src)
    && (drain.match(/opts\.items/g) || []).length === 4 && !/opts\.items|\bit\.id\b/.test(drainOne), true,
    "each named row only picks a row already in the caller's own queue (user, kind and id): it never reaches the event's address, calendar or area")
  eq(drain.indexOf("eq('entity', it.entity)") > drain.indexOf('await readBackAccount(') && drain.indexOf("eq('entity', it.entity)") > drain.indexOf("update({ drain_until: lease })"), true,
    'the named rows are sent inside the lease, after the changes from the iPhone are read (one drain at a time, as every drain)')
  // The order: the save's rows first, in its order, then the queue oldest first without them — never more rows than a run sends.
  const row = n => ({ id: n })
  const queue = Array.from({ length: 25 }, (_, i) => row(i + 1))
  const first = F.drainOrder([row(98), row(99)], queue, 25)
  eq([first[0].id, first[1].id, first[2].id, first.length, first.some(q => q.id === 24)], [98, 99, 1, 25, false], "the save's rows go first, in its order, and take the run's places (never a 26th)")
  const inQueue = F.drainOrder([row(7)], queue, 25)
  eq([inQueue[0].id, inQueue.filter(q => q.id === 7).length, inQueue.length], [7, 1, 25], 'a row already in the batch is sent once, first')
  eq(F.drainOrder([], queue.slice(0, 3), 25).map(q => q.id), [1, 2, 3], 'no rows named: the queue as read (oldest first)')
  eq(/for \(const q of drainOrder\(own\.filter\(r => itemRowMayGo\(r, Date\.now\(\)\)\), \(queue \?\? \[\]\) as QueueRow\[\], DRAIN_MAX_ROWS\)\) \{\n\s*const mine = own\.find\(r => r\.id === q\.id\)\n\s*if \(!mine && Date\.now\(\) - started > maxMs\) break/.test(drain)
    && /const maxMs = opts\.items\?\.length \? DRAIN_NAMED_MAX_MS : DRAIN_MAX_MS/.test(drain) && F.DRAIN_NAMED_MAX_MS === 8000, true,
    "the drain runs that order within the same 25 rows; a save's run sends the backlog after its rows for 8 s at most (its lease goes back soon), the timer's for 20 s")
  // The gap: a row in backoff goes early only when its last try is at least 10 s old.
  const now = Date.parse('2026-11-03T12:00:00Z')
  const failedAgo = (attempts, ms) => ({ attempts, next_try_at: new Date(now - ms + F.retryDelayMs(attempts)).toISOString() })
  eq([F.itemRowMayGo({ attempts: 0, next_try_at: new Date(now).toISOString() }, now), F.itemRowMayGo({ attempts: 3, next_try_at: new Date(now - 1).toISOString() }, now)],
    [true, true], 'a due row goes (just queued, or its retry time has come)')
  eq([F.itemRowMayGo(failedAgo(1, 0), now), F.itemRowMayGo(failedAgo(1, 9_999), now), F.itemRowMayGo(failedAgo(1, 10_000), now), F.itemRowMayGo(failedAgo(4, 60_000), now)],
    [false, false, true, true], 'a row in backoff goes early only 10 s or more after its last try (it failed just now: it waits)')
  eq([F.itemRowMayGo(failedAgo(11, 9_000), now), F.itemRowMayGo(failedAgo(30, 9_000), now), F.itemRowMayGo(failedAgo(30, 10_000), now)], [false, false, true],
    'also at the longest backoff (a day)')
  eq([F.itemRowMayGo({ attempts: 0, next_try_at: new Date(now + 60_000).toISOString() }, now), F.itemRowMayGo({ attempts: 2, next_try_at: 'soon' }, now),
      F.itemRowMayGo({ attempts: Number.NaN, next_try_at: new Date(now + 60_000).toISOString() }, now)],
    [false, false, false], 'a row it cannot read the last try of waits for its own time')
  eq(F.ITEM_RETRY_GAP_MS, 10_000, 'the gap is 10 s')
  eq([F.retryDelayMs(1), F.retryDelayMs(2), F.retryDelayMs(11), F.retryDelayMs(40)], [120_000, 240_000, 86_400_000, 86_400_000], 'the backoff: 2 min, then twice as long, at most a day')
  eq(/const retryAt = \(attempts: number\) => new Date\(Date\.now\(\) \+ retryDelayMs\(attempts\)\)\.toISOString\(\)/.test(src), true,
    'a failure sets its retry time with the same delay the gap reads it back with')
  // What the answer says about the item.
  eq(/else said\.set\(keyOf\(it\.entity, it\.id\), \{ status: 'not-queued' \}\)/.test(drain)
    && /if \(mine\) said\.set\(keyOf\(mine\.entity, mine\.entity_id\), \{ status: ITEM_STATUS\[result\] \}\)/.test(drain)
    && /if \(mine\) said\.set\(keyOf\(mine\.entity, mine\.entity_id\), \{ status: 'failed', error: why, retryAt: next \}\)/.test(drain)
    && /said\.set\(keyOf\(r\.entity, r\.entity_id\), \{ status: 'waiting', error: r\.last_error, retryAt: r\.next_try_at \}\)/.test(drain)
    && /const items = opts\.items\?\.map\(it => \(\{ entity: it\.entity, id: it\.id, \.\.\.said\.get\(keyOf\(it\.entity, it\.id\)\)! \}\)\)/.test(drain)
    && /const ITEM_STATUS: Record<DrainResult, DrainItemStatus> = \{ put: 'sent', kept: 'kept', removed: 'removed', none: 'none' \}/.test(src), true,
    "the answer says each named row's own outcome, by its kind and id: sent, kept, removed, none, failed (its reason, its retry time), waiting, or not queued")
  // A fault in the app's own code is never blamed on iCloud.
  const net = new F.ICloudError('unreachable', 'iCloud did not answer')
  eq([F.sendFailureText(net), F.sendFailureText(new F.ICloudError('invited', 'Has invitees'))], ['iCloud did not answer', 'Has invitees'], "iCloud's own failures say what iCloud did")
  eq([F.sendFailureText(new TypeError("Cannot read properties of null (reading 'date')")), F.sendFailureText(new RangeError('Invalid time value')), F.sendFailureText('x'), F.sendFailureText(undefined)],
    [F.APP_FAULT, F.APP_FAULT, F.APP_FAULT, F.APP_FAULT], 'a fault in the app\'s own code says so')
  eq(F.APP_FAULT, 'The app could not build this event — a fault in the app, not in iCloud', '…in plain words')
  eq([F.sendFailureText(new Error('An event line holds a control character — not written')), F.sendFailureText(new Error('An event zone is not a zone name — not written'))],
    ['An event line holds a control character — not written', 'An event zone is not a zone name — not written'], "the event rules' own guards name what they refused")
  eq([F.sendFailureText(new Error('Anything else — not written')), F.sendFailureText(new Error('An event line holds a control character — not written (x)'))],
    [F.APP_FAULT, F.APP_FAULT], 'only the guards\' exact texts pass (an allow-list, never a pattern)')
  const eventsSrc = fs.readFileSync(path.join(__dirname, '../src/features/calendar/areas/icloudEvents.ts'), 'utf8')
  const importSrc = fs.readFileSync(path.join(__dirname, '../src/features/calendar/imports/icloudImportRules.ts'), 'utf8')
  eq(F.GUARD_REFUSALS.length === 8 && F.GUARD_REFUSALS.slice(0, 7).every(g => eventsSrc.includes(`throw new Error('${g}')`))
    && importSrc.includes(`export const IMPORT_GUARD = '${F.GUARD_REFUSALS[7]}'`), true,
    'each allowed text is one the event rules really throw, and the iPhone calendars\' last guard (IMPORT_GUARD) — a changed guard text fails here')
  eq(/if \(e instanceof ICloudError && \(e\.code === 'auth' \|\| e\.code === 'busy'\)\) \{\n[^]*?if \(mine && q\.attempts >= 1\) await db\.from\('icloud_outbox'\)\.update\(\{ next_try_at: retryAt\(q\.attempts\) \}\)[^]*?throw e\n/.test(drain), true,
    'a password refusal or iCloud\'s limit still records the save\'s own try, so the 10 s gap holds there too')
  eq(/const why = sendFailureText\(e\)/.test(drain) && !/'iCloud did not answer'/.test(drain), true, 'the drain records that text on the row (the card and the save\'s warning show it)')
  const davFn = src.slice(src.indexOf('async function dav('), src.indexOf('const READ_METHODS'))
  eq(/text: await readCapped\(res\)\.catch\(noAnswer\)/.test(davFn) && /function noAnswer\(e: unknown\): never \{\n\s*throw e instanceof ICloudError \? e : new ICloudError\('unreachable', 'iCloud did not answer'\)/.test(src)
    && /catch \{ throw new ICloudError\('redirect', /.test(davFn), true,
    'an answer cut off mid-way (or a redirect to no address) stays iCloud\'s failure: "iCloud did not answer"')
  eq(!/console\.error\([^)]*\$\{[^}]*\.message/.test(drain), true, 'an app fault is logged by its kind and code frames only (never a message that could hold item text)')
  eq([F.stepFailureText(net), F.stepFailureText(new TypeError('x')), F.stepFailureText(undefined), F.APP_FAULT_STEP],
    ['iCloud did not answer', F.APP_FAULT_STEP, F.APP_FAULT_STEP, 'Something went wrong in the app, not in iCloud'], 'any other step that fails says whose fault it is too')
  eq([(src.match(/'iCloud did not answer'/g) || []).length, /Something went wrong talking to iCloud/.test(src), (src.match(/stepFailureText\(e\)/g) || []).length], [1, false, 9],
    'only a real network failure says "iCloud did not answer" (noAnswer); the read-back, check, read, setup, the timer, a whole run, the invite test and the iPhone calendars\' import (a calendar, a run) say stepFailureText')
  const err = new Error('Padel with Ola\nat secret line')
  err.stack = 'Error: Padel with Ola\nat secret line\n    at drainOne (file:///index.ts:2391:9)\n    at async drainAccount (file:///index.ts:2800:20)'
  const odd = new Error('x'); odd.stack = 'Something else\n    at drainOne (file:///index.ts:1:1)'
  eq([F.faultFrames(err), F.faultFrames(odd), F.faultFrames('x'), F.faultFrames(undefined)], ['at drainOne (file:///index.ts:2391:9) | at async drainAccount (file:///index.ts:2800:20)', '', '', ''],
    "the log gets a fault's code frames only — never its message, even one with a line that looks like a frame")
}

console.log(`\nverify-icloud-events: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
