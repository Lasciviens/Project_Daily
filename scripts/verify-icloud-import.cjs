#!/usr/bin/env node
/*
 * Verification — iPhone calendars in the app (07.12.2026, the pure rules:
 * src/features/calendar/imports/icloudImportRules.ts, run by icloud-calendar's
 * import and write-back): reading an iCloud calendar object into the app's
 * fields, an RRULE as one of the app's repeats (and every reason one isn't),
 * the exact address of a write (importEventUrl), the patch that keeps every
 * other line byte for byte, and the last guard (importGuard). Plus a hostile
 * corpus, and the function's generated copy is current.
 *
 * The samples in scripts/golden/icloud-import/ are MADE UP — no capture of a
 * real iPhone's calendar object is in the repo (and none may be: it would be
 * personal data). Their shapes follow RFC 5545 and what Apple's clients are
 * known to write (PRODID "-//Apple Inc.//iPhone OS …//EN", upper-case UUID
 * UIDs, CREATED / LAST-MODIFIED / SEQUENCE, X-APPLE-CREATOR-IDENTITY, VALARMs
 * with UID / X-WR-ALARMUID, X-APPLE-STRUCTURED-LOCATION with X-APPLE-MAPKIT-
 * HANDLE, X-APPLE-DEFAULT-ALARM, ATTACH with MANAGED-ID, attendees with
 * SCHEDULE-STATUS) and the repo's own Apple notes (docs/integrations/
 * icloud-caldav.md). To confirm live: a real iPhone object read through
 * these rules. The hostile corpus (hostile/) is made up on purpose. The two
 * biggest cases (10 MB, 10,000 events) are built here, not stored.
 *
 *   Run:  node scripts/verify-icloud-import.cjs
 */
process.env.TZ = 'Europe/Oslo'
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
require('sucrase/register')
const R = require('../src/features/calendar/imports/icloudImportRules')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${g}, want ${w}`) }
}
const throws = (fn, name, text = R.IMPORT_GUARD) => {
  try { fn(); failed++; console.log(`  ✗ ${name} — did not throw`) } catch (e) { eq(e.message, text, name) }
}
const DIR = path.join(__dirname, 'golden', 'icloud-import')
// As fetch().text() decodes an answer: UTF-8, a bad byte becomes U+FFFD (never fatal).
const read = (file) => new TextDecoder('utf-8').decode(fs.readFileSync(path.join(DIR, file)))
const now = new Date('2026-12-07T09:00:00Z')
const today = '2026-12-07'
const obj = (file) => R.readImportObject(read(file), now)
const pick = (x, keys) => Object.fromEntries(keys.map(k => [k, x[k]]))
const physical = (ics) => ics.split('\r\n')
/** The physical lines of `after` that aren't in `before` and the ones gone — a patch's whole footprint. */
const footprint = (before, after) => {
  const b = physical(before), a = physical(after)
  return { added: a.filter(l => !b.includes(l)), gone: b.filter(l => !a.includes(l)) }
}
const TIME_KEYS = ['allDay', 'date', 'endDate', 'startTime', 'endTime', 'minutes', 'timeZone', 'usesDuration']

console.log('\n== iPhone samples, read ==')
{
  const x = obj('one-off.ics')
  eq([x.kind, x.uid, x.overrides.length, x.repeat], ['one-off', '7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D', 0, null], 'a one-off is one item, named by its UID')
  eq(pick(x.master, TIME_KEYS), { allDay: false, date: '2026-12-10', endDate: null, startTime: '14:00', endTime: '15:00', minutes: 60, timeZone: 'Europe/Oslo', usesDuration: false },
    'a timed event: its day, time, length and zone')
  eq(pick(x.master, ['title', 'notes', 'url', 'alerts', 'showAs', 'travel', 'invitees', 'hasOrganizer', 'cancelled', 'lastModified', 'sequence']), {
    title: 'Dentist', notes: 'Bring the insurance card. Ask about the crown on the lower left side, and book the next cleaning before leaving.',
    url: 'https://example.com/booking?ref=42', alerts: [60, 15], showAs: 'busy', travel: 'auto', invitees: 0, hasOrganizer: false, cancelled: false,
    lastModified: '2026-11-20T10:15:12.000Z', sequence: 0,
  }, 'its title, notes (unescaped, unfolded), link, two alerts, Busy, Time to Leave, no invitees, LAST-MODIFIED')
  eq(x.master.place, { name: 'Jernbanetorget', locality: 'Jernbanetorget 1, Oslo, Norway', lat: 59.911, lon: 10.75 }, 'its place: LOCATION\'s two lines and the map pin\'s geo: point')
}
{
  const x = obj('all-day.ics').master
  eq(pick(x, [...TIME_KEYS, 'alerts', 'showAs']), { allDay: true, date: '2026-12-24', endDate: null, startTime: null, endTime: null, minutes: null, timeZone: null,
    usesDuration: false, alerts: [1440], showAs: 'free' }, 'an all-day event: one day; Apple\'s -PT15H is the app\'s "1 day before" (09:00); Free')
  eq(pick(obj('multi-day.ics').master, ['allDay', 'date', 'endDate']), { allDay: true, date: '2026-12-28', endDate: '2026-12-30' },
    'D9 — a multi-day all-day event comes in: its last day is the day before DTEND')
  eq(pick(obj('past-midnight.ics').master, TIME_KEYS), { allDay: false, date: '2026-12-31', endDate: '2027-01-01', startTime: '22:30', endTime: '01:30', minutes: 180,
    timeZone: 'Europe/Oslo', usesDuration: false }, 'D9 — a timed event past midnight: the day it ends and the time it ends')
  eq(pick(obj('tzid-new-york.ics').master, ['startTime', 'minutes', 'timeZone']), { startTime: '09:00', minutes: 90, timeZone: 'America/New_York' },
    'a zone the runtime knows: kept with its own wall clock (183)')
  eq(pick(obj('utc.ics').master, ['date', 'startTime', 'minutes', 'timeZone']), { date: '2026-12-11', startTime: '08:00', minutes: 30, timeZone: 'Europe/Oslo' },
    'a UTC time: on the Oslo clock, stored with Oslo as its zone')
  eq(pick(obj('floating.ics').master, ['startTime', 'timeZone']), { startTime: '10:00', timeZone: 'Europe/Oslo' }, 'a floating time: read as Oslo')
  eq(obj('unknown-zone.ics'), { skip: 'unknown-zone' }, 'a zone the runtime doesn\'t know (a Windows name): skipped and counted, never guessed')
  eq(pick(obj('duration.ics').master, ['startTime', 'minutes', 'usesDuration']), { startTime: '08:00', minutes: 45, usesDuration: true }, 'DURATION instead of DTEND')
  eq(obj('alerts-off-list.ics').master.alerts, null, 'alerts the app can\'t show (three, one off the list, one at a time of day): none taken — the iPhone\'s stay')
  eq(obj('alert-default.ics').master.alerts, [], 'iCloud\'s default alert and Apple\'s no-alert marker are no alert of the owner\'s')
  eq(pick(obj('invitees.ics').master, ['invitees', 'hasOrganizer', 'sequence']), { invitees: 2, hasOrganizer: true, sequence: 1 },
    'D11 — invitees counted without the organizer\'s own ATTENDEE line')
  eq(pick(obj('shared-calendar.ics'), ['kind']), { kind: 'one-off' }, 'D10 — an event in a shared calendar reads like any other (the share is marked on the calendar)')
  eq(obj('app-own.ics'), { skip: 'app-own' }, 'D4 — the app\'s own event (lasci-slot-…) in a picked calendar is the area writer\'s: skipped')
  eq(obj('override-only.ics'), { skip: 'override-only' }, 'one changed day of someone else\'s repeat, with no series: skipped')
  const past = obj('past.ics').master
  // D1 exactly (icloud-import.md §1): the end instant against now, never the day; all day ends a second before midnight.
  const at = iso => new Date(iso)
  eq(R.arrivesDone(past, at('2026-12-07T12:00:00Z')), { done: true, completedAt: '2026-09-15T09:00:00.000Z' }, 'D1 — an event that ended before the import arrives done, completed at its end')
  eq(R.arrivesDone(obj('multi-day.ics').master, at('2026-12-29T12:00:00Z')), { done: false, completedAt: null }, 'D1 — a multi-day event still running is not done')
  eq(R.arrivesDone(obj('multi-day.ics').master, at('2026-12-30T23:00:00Z')), { done: true, completedAt: '2026-12-30T22:59:59.000Z' }, 'D1 — …done at the midnight after its last Oslo day, closed on that day')
  eq(R.arrivesDone(obj('all-day.ics').master, at('2026-12-25T12:00:00Z')), { done: true, completedAt: '2026-12-24T22:59:59.000Z' }, 'D1 — a past all-day event is completed its last second (Oslo), so it closes on its day')
  eq(R.arrivesDone(obj('all-day.ics').master, at('2026-12-24T22:00:00Z')), { done: false, completedAt: null }, 'D1 — …and is open while its day lasts')
  const morning = { allDay: false, date: '2026-12-07', endDate: null, startTime: '08:00', endTime: '09:00', minutes: 60, timeZone: 'Europe/Oslo', usesDuration: false }
  eq(R.arrivesDone(morning, at('2026-12-07T10:00:00Z')), { done: true, completedAt: '2026-12-07T08:00:00.000Z' }, 'D1 — an hour that ended this morning arrives done (the day is never the test)')
  eq(R.arrivesDone(morning, at('2026-12-07T08:00:00Z')), { done: true, completedAt: '2026-12-07T08:00:00.000Z' }, 'D1 — at its end exactly: done (end <= now)')
  eq(R.arrivesDone(morning, at('2026-12-07T07:59:00Z')), { done: false, completedAt: null }, 'D1 — a minute before its end: open')
  const night = { ...morning, date: '2026-12-06', endDate: '2026-12-07', startTime: '23:00', endTime: '02:00', minutes: 180 }
  eq(R.arrivesDone(night, at('2026-12-07T00:30:00Z')), { done: false, completedAt: null }, 'D1 — a timed event past midnight runs to its end, not its start day')
  eq(R.arrivesDone({ ...morning, timeZone: 'America/New_York' }, at('2026-12-07T13:30:00Z')), { done: false, completedAt: null }, 'D1 — a timed end is read in the event\'s own zone')
}

console.log('\n== A series and its exceptions ==')
{
  const x = obj('series-weekly.ics')
  eq([x.kind, x.repeat, x.overrides.length, x.lastModified], ['series', { rule: { repeat_kind: 'weekly', days_of_week: [1, 3], repeat_interval: null, repeat_unit: null,
    effective_from: '2026-12-07', repeat_until: null, repeat_count: null } }, 2, '2026-12-02T08:00:00.000Z'],
  'a weekly series: never an item by itself — its rule mapped, the newest LAST-MODIFIED of its events')
  eq(R.importRuleInWords(x.repeat.rule), 'Every week on Mon and Wed', 'the rule in words, built from the mapped rule (never the raw RRULE)')
  const ex = R.importExceptions(read('series-weekly.ics'), now, today)
  eq([ex.exceptDays, ex.moved.map(m => [m.recurrenceDay, m.date, m.startTime, m.title]), ex.more],
    [['2026-12-14', '2026-12-16', '2026-12-23'], [['2026-12-21', '2026-12-21', '19:00', 'Gym (late)']], 0],
    'EXDATEs and a cancelled day become taken-out days; a changed day is moved')
  const later = R.importExceptions(read('series-weekly.ics'), now, '2026-12-15')
  eq(later.exceptDays, ['2026-12-16', '2026-12-23'], 'past days are a record: only days from the given day')
}

console.log('\n== The RRULE kinds (the plan\'s table) ==')
{
  const rule = (f) => obj(f).repeat
  eq(rule('rrule-daily.ics'), { rule: { repeat_kind: 'weekly', days_of_week: [0, 1, 2, 3, 4, 5, 6], repeat_interval: null, repeat_unit: null, effective_from: '2026-12-07',
    repeat_until: null, repeat_count: null } }, 'FREQ=DAILY → every day (the planner\'s own "every day")')
  eq(rule('rrule-every-3-days.ics'), { rule: { repeat_kind: 'interval', days_of_week: [], repeat_interval: 3, repeat_unit: 'day', effective_from: '2026-12-07',
    repeat_until: null, repeat_count: 10 } }, 'FREQ=DAILY;INTERVAL=3;COUNT=10 → every 3 days, 10 times')
  eq(rule('rrule-every-2-weeks.ics'), { rule: { repeat_kind: 'interval', days_of_week: [1, 4], repeat_interval: 2, repeat_unit: 'week', effective_from: '2026-12-07',
    repeat_until: null, repeat_count: null } }, 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH → every 2 weeks on Mon and Thu')
  eq(rule('rrule-monthly.ics'), { rule: { repeat_kind: 'monthly', days_of_week: [], repeat_interval: null, repeat_unit: null, effective_from: '2026-12-07',
    repeat_until: '2027-12-06', repeat_count: null } }, 'FREQ=MONTHLY;UNTIL=… → every month on the 7th, until the day UNTIL falls on (Oslo)')
  eq(rule('rrule-yearly.ics'), { rule: { repeat_kind: 'interval', days_of_week: [], repeat_interval: 12, repeat_unit: 'month', effective_from: '2027-03-14',
    repeat_until: null, repeat_count: null } }, 'FREQ=YEARLY → every 12 months on the date')
  eq(rule('rrule-nth-weekday.ics'), { unsupported: 'nth-weekday' }, '"2nd Tuesday" is not the app\'s monthly: unsupported, with its reason')
  eq(rule('rrule-31st.ics'), { unsupported: 'day-after-28' }, 'a day after the 28th: unsupported (the iPhone skips short months, the app clamps)')
  eq([R.importRuleInWords(rule('rrule-every-3-days.ics').rule), R.importRuleInWords(rule('rrule-monthly.ics').rule), R.importRuleInWords(rule('rrule-yearly.ics').rule)],
    ['Every 3 days · 10 times', 'Every month on the 7th · until 06.12.2027', 'Every 12 months on the 14th'], 'the rule in the app\'s own words; an end day as DD.MM.YYYY')

  // Every row and every reason, on made-up objects.
  const head = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apple Inc.//iPhone OS 18.1//EN\r\nBEGIN:VEVENT\r\nUID:R-1\r\n'
  const series = (start, lines) => `${head}DTSTART;TZID=Europe/Oslo:${start}T070000\r\nDTEND;TZID=Europe/Oslo:${start}T080000\r\nSUMMARY:R\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
  const mapped = (rrule, start = '20261207', extra = []) => {
    const x = R.readImportObject(series(start, [`RRULE:${rrule}`, ...extra]), now)
    return x.repeat?.rule ?? x.repeat?.unsupported ?? x.skip
  }
  const kind = (r) => typeof r === 'string' ? r : `${r.repeat_kind}/${r.repeat_unit ?? '-'}/${r.repeat_interval ?? 1}/${r.days_of_week.join('')}/${r.repeat_until ?? ''}/${r.repeat_count ?? ''}`
  const rows = [
    ['FREQ=DAILY;INTERVAL=1', 'weekly/-/1/0123456//'],
    ['FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', 'weekly/-/1/12345//'],
    ['FREQ=WEEKLY', 'weekly/-/1/1//'],
    ['FREQ=WEEKLY;WKST=SU;BYDAY=MO', 'weekly/-/1/1//'],
    ['FREQ=WEEKLY;INTERVAL=99;BYDAY=MO', 'interval/week/99/1//'],
    ['FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO,TU', 'interval/week/2/12//'],
    ['FREQ=MONTHLY;BYMONTHDAY=7', 'monthly/-/1///'],
    ['FREQ=MONTHLY;INTERVAL=3', 'interval/month/3///'],
    ['FREQ=YEARLY;INTERVAL=2', 'interval/month/24///'],
    ['FREQ=YEARLY;BYMONTH=12', 'interval/month/12///'],
    ['FREQ=WEEKLY;COUNT=999', 'weekly/-/1/1//999'],
    ['FREQ=WEEKLY;UNTIL=20261231', 'weekly/-/1/1/2026-12-31/'],
    ['FREQ=WEEKLY;UNTIL=20261228T060000Z', 'weekly/-/1/1/2026-12-28/'],
    ['FREQ=WEEKLY;UNTIL=20261228T055959Z', 'weekly/-/1/1/2026-12-27/'],
  ]
  for (const [rrule, want] of rows) eq(kind(mapped(rrule)), want, `RRULE:${rrule} → ${want}`)
  const reasons = [
    ['not-a-rule', 'FREQ=WEEKLY;FOO=1'], ['not-a-rule', 'FREQ=WEEKLY;FREQ=DAILY'], ['not-a-rule', 'INTERVAL=2'], ['not-a-rule', 'FREQ=WEEKLY;COUNT=3;UNTIL=20261231'],
    ['not-a-rule', 'FREQ=WEEKLY;UNTIL=20261101'],
    ['frequency', 'FREQ=HOURLY'], ['by-time', 'FREQ=DAILY;BYHOUR=7,19'], ['setpos', 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=-1'],
    ['by-month-or-year', 'FREQ=YEARLY;BYWEEKNO=20'], ['by-month-or-year', 'FREQ=YEARLY;BYYEARDAY=100'], ['by-month-or-year', 'FREQ=MONTHLY;BYMONTH=1,7'],
    ['by-month-or-year', 'FREQ=WEEKLY;BYMONTH=6'], ['by-month-or-year', 'FREQ=YEARLY;BYMONTH=6'],
    ['nth-weekday', 'FREQ=MONTHLY;BYDAY=-1FR'], ['several-month-days', 'FREQ=MONTHLY;BYMONTHDAY=7,21'], ['day-after-28', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
    ['combination', 'FREQ=DAILY;BYMONTHDAY=7'], ['combination', 'FREQ=MONTHLY;BYDAY=MO'], ['combination', 'FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU'],
    ['interval', 'FREQ=WEEKLY;INTERVAL=100'], ['interval', 'FREQ=YEARLY;INTERVAL=9'], ['count', 'FREQ=WEEKLY;COUNT=1000'],
    ['start-not-in-rule', 'FREQ=WEEKLY;BYDAY=TU'], ['start-not-in-rule', 'FREQ=MONTHLY;BYMONTHDAY=8'], ['week-start', 'FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=SU,MO'],
  ]
  for (const [reason, rrule] of reasons) eq(mapped(rrule), reason, `RRULE:${rrule} → unsupported: ${reason}`)
  eq(mapped('FREQ=WEEKLY', '20261207', ['RRULE:FREQ=DAILY']), 'several-rules', 'two RRULEs → unsupported: several-rules')
  eq(mapped('FREQ=WEEKLY', '20261207', ['RDATE;TZID=Europe/Oslo:20261210T070000']), 'rdate', 'an RDATE → unsupported: rdate')
  eq(mapped('FREQ=WEEKLY', '20261207', ['EXRULE:FREQ=MONTHLY']), 'exrule', 'an EXRULE → unsupported: exrule')
  eq(mapped('FREQ=MONTHLY', '20261229'), 'day-after-28', 'a monthly repeat from the 29th → unsupported: day-after-28')
  const hit = new Set([...reasons.map(r => r[0]), 'several-rules', 'rdate', 'exrule'])
  eq(Object.keys(R.IMPORT_UNSUPPORTED).filter(k => !hit.has(k)), [], 'every unsupported reason is reached by a case above')
  eq(Object.values(R.IMPORT_UNSUPPORTED).every(t => t.length <= 120 && !/[A-Z]{4,}/.test(t.replace(/BYSETPOS/, ''))), true, 'each reason is plain words (the sheet shows it)')
}

console.log('\n== The address of a write: exact, never startsWith ==')
{
  const home = 'https://p12-caldav.icloud.com/123456789/calendars/'
  const cal = `${home}home/`
  const ev = `${cal}7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D.ics`
  const url = (href, calendar = { href: cal, picked: true }, h = home) => R.importEventUrl({ href }, calendar, h)
  eq(url(ev), ev, 'the stored address that is exactly the picked calendar plus an allow-listed file name')
  eq(R.importCalendarUrl('/123456789/calendars/home/', home), cal, 'a calendar\'s href from the listing is stored as its full address below the home')
  eq(R.importObjectUrl('/123456789/calendars/home/7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D.ics', cal), ev, 'an event\'s href is stored as its full address in its calendar')
  const refused = [
    ['../ in the event', `${cal}../work/x.ics`],
    ['an encoded ../', `${cal}%2e%2e/x.ics`],
    ['an encoded /', `${cal}a%2Fb.ics`],
    ['another host', 'https://p13-caldav.icloud.com/123456789/calendars/home/x.ics'],
    ['a look-alike host', 'https://p12-caldav.icloud.com.evil.example/123456789/calendars/home/x.ics'],
    ['another calendar', `${home}work/x.ics`],
    ['a query', `${ev}?x=1`],
    ['a fragment', `${ev}#x`],
    ['http', ev.replace('https:', 'http:')],
    ['a user name', ev.replace('https://', 'https://u:p@')],
    ['a port', ev.replace('.com/', '.com:8443/')],
    ['not a .ics', `${cal}x.txt`],
    ['a space', `${cal}a b.ics`],
    ['a deeper path', `${cal}sub/x.ics`],
    ['a path, not a full address', '/123456789/calendars/home/x.ics'],
    ['not a string', 42],
  ]
  for (const [name, href] of refused) eq(url(href), null, `refused: ${name}`)
  eq([url(ev, { href: cal, picked: false }), url(ev, { href: cal, picked: 'true' })], [null, null], 'refused: a calendar no longer picked (only `true` counts)')
  eq(url(ev, { href: `${home}a/b/`, picked: true }), null, 'refused: a calendar that isn\'t directly below the stored home')
  eq(url(ev, { href: cal, picked: true }, 'https://p12-caldav.icloud.com/999/calendars/'), null, 'refused: a calendar not below this account\'s home')
  eq(url(ev, { href: 'https://P12-caldav.icloud.com/123456789/calendars/home/', picked: true }, 'https://P12-caldav.icloud.com/123456789/calendars/'), null,
    'refused: a stored address not in its normal form (the exact compare)')
  eq([R.importCalendarUrl('../other/', home), R.importCalendarUrl('/123456789/calendars/a/b/', home), R.importCalendarUrl('https://evil.example/x/', home),
    R.importObjectUrl('../x.ics', cal), R.importObjectUrl('x.ics?y', cal)], [null, null, null, null, null], 'storing refuses the same')
  const src = fs.readFileSync(path.join(__dirname, '../src/features/calendar/imports/icloudImportRules.ts'), 'utf8')
  const bodies = ['isImportICloudUrl', 'importCalendarUrl', 'importObjectUrl', 'importEventUrl'].map(n => src.slice(src.indexOf(`export function ${n}`), src.indexOf('\n}\n', src.indexOf(`export function ${n}`))))
  eq(bodies.every(b => b.length > 50 && !b.includes('startsWith')), true, 'the four address checks use no startsWith')
}

console.log('\n== The patch keeps every other line byte for byte ==')
const target = { recurrenceDay: null }
const later = new Date('2026-12-08T10:30:00Z')
{
  const before = read('one-off.ics')
  const after = R.patchImportObject(before, ['title'], { title: 'Dentist (moved)' }, { target, now: later })
  eq(footprint(before, after), {
    added: ['DTSTAMP:20261208T103000Z', 'LAST-MODIFIED:20261208T103000Z', 'SUMMARY:Dentist (moved)'],
    gone: ['DTSTAMP:20261120T101512Z', 'LAST-MODIFIED:20261120T101512Z', 'SUMMARY:Dentist'],
  }, 'a title change: SUMMARY and the two stamps change; the attachment, pin, alerts and every other line stay as read')
  eq(physical(after).length, physical(before).length, 'no line added or lost')
  const t = R.patchImportObject(before, ['time'], { time: { allDay: false, date: '2026-12-11', startTime: '09:30', minutes: 90, timeZone: 'Europe/Oslo' } }, { target, now: later })
  eq(footprint(before, t).added.filter(l => !/^(DTSTAMP|LAST-MODIFIED)/.test(l)),
    ['SEQUENCE:1', 'DTSTART;TZID=Europe/Oslo:20261211T093000', 'DTEND;TZID=Europe/Oslo:20261211T110000'], 'a time change: DTSTART, DTEND and SEQUENCE + 1, each where it was')
  const z = R.patchImportObject(before, ['time', 'zone'], { time: { allDay: false, date: '2026-12-11', startTime: '09:30', minutes: 30, timeZone: 'America/New_York' } }, { target, now: later })
  eq([z.includes('BEGIN:VTIMEZONE\r\nTZID:America/New_York'), z.includes('DTSTART;TZID=America/New_York:20261211T093000'), (z.match(/BEGIN:VTIMEZONE/g) || []).length],
    [true, true, 2], 'a new zone: its VTIMEZONE is added beside the one already there')
  const d = R.patchImportObject(read('duration.ics'), ['time'], { time: { allDay: false, date: '2026-12-16', startTime: '07:00', minutes: 60, timeZone: 'Europe/Oslo' } }, { target, now: later })
  eq([d.includes('DURATION:PT60M'), d.includes('DTEND')], [true, false], 'an event that used DURATION keeps DURATION')
  const a = R.patchImportObject(read('multi-day.ics'), ['time'], { time: { allDay: true, date: '2026-12-27', endDate: '2027-01-02' } }, { target, now: later })
  eq(footprint(read('multi-day.ics'), a).added.filter(l => /^DT(START|END)/.test(l)), ['DTSTART;VALUE=DATE:20261227', 'DTEND;VALUE=DATE:20270103'],
    'D9 — a multi-day all-day event: DTEND is the day after its last day')
  const al = R.patchImportObject(before, ['alerts'], { alerts: [30] }, { target, now: later })
  eq([(al.match(/BEGIN:VALARM/g) || []).length, al.includes('TRIGGER:-PT30M'), al.includes('X-WR-ALARMUID')], [1, true, false], 'alerts: the event\'s VALARMs become the app\'s')
  const none = R.patchImportObject(before, ['alerts'], { alerts: [] }, { target, now: later })
  eq(none.includes('ACTION:NONE\r\nTRIGGER;VALUE=DATE-TIME:19760401T005545Z'), true, 'no alert is Apple\'s no-alert marker (iCloud adds none of its own)')
  const n = R.patchImportObject(before, ['notes'], { notes: null }, { target, now: later })
  eq([n.includes('DESCRIPTION:Bring'), n.includes('ATTACH;FILENAME=referral.pdf')], [false, true], 'notes removed: DESCRIPTION goes, the attachment stays')
  const u = R.patchImportObject(before, ['url', 'show_as'], { url: 'https://example.org/new', showAs: 'free' }, { target, now: later })
  eq(footprint(before, u).added.filter(l => !/^(DTSTAMP|LAST-MODIFIED)/.test(l)), ['URL;VALUE=URI:https://example.org/new', 'TRANSP:TRANSPARENT'], 'link and Show As')
  const p = R.patchImportObject(before, ['place', 'travel'], { place: { name: 'Oslo S', locality: 'Oslo', lat: 59.910357, lon: 10.752245 }, travel: 30 }, { target, now: later })
  eq(footprint(before, p).added.filter(l => !/^(DTSTAMP|LAST-MODIFIED)/.test(l)), ['LOCATION:Oslo S\\nOslo',
    'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS="Oslo";X-APPLE-RADIUS=70;X-',
    ' TITLE="Oslo S":geo:59.910357,10.752245', 'X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT30M'], 'place and travel: the event rules\' own lines (folded at 75 octets)')
  const inj = R.patchImportObject(before, ['title'], { title: 'Lunch\r\nATTENDEE:mailto:x@example.com\nEND:VEVENT' }, { target, now: later })
  eq([/^ATTENDEE/m.test(inj), footprint(before, inj).added.includes('SUMMARY:Lunch ATTENDEE:mailto:x@example.com END:VEVENT')], [false, true],
    'a title with line breaks stays one SUMMARY line (cleaned) — nothing is smuggled in')
  const esc = R.patchImportObject(before, ['title'], { title: 'A, B; C\\D' }, { target, now: later })
  eq(footprint(before, esc).added.includes('SUMMARY:A\\, B\\; C\\\\D'), true, 'iCalendar\'s special characters are escaped')
  throws(() => R.patchImportObject(before, ['url'], { url: 'javascript:alert(1)' }, { target, now: later }), 'refused: a link that isn\'t https')
  throws(() => R.patchImportObject(before, ['alerts'], { alerts: [7] }, { target, now: later }), 'refused: an alert off Apple\'s list')
  throws(() => R.patchImportObject(before, ['place', 'travel'], { place: null, travel: 7 }, { target, now: later }), 'refused: a travel time off the list')
  throws(() => R.patchImportObject(before, ['travel'], { travel: 30 }, { target, now: later }), 'refused: travel without its place (they are written together)')
  throws(() => R.patchImportObject(before, [], {}, { target, now: later }), 'refused: a patch that names no field')
  throws(() => R.patchImportObject(before, ['rrule'], {}, { target, now: later }), 'refused: a field that isn\'t one (the repeat is never written)')
  throws(() => R.patchImportObject(before, ['time'], { time: { allDay: false, date: '2026-12-11', startTime: '09:30', minutes: 30, timeZone: 'Mars/Olympus' } }, { target, now: later }),
    'refused: a zone the runtime doesn\'t know')
  throws(() => R.patchImportObject(before, ['title'], { title: '   ' }, { target, now: later }), 'refused: an empty title')
  // A series: only the changed day is patched.
  const s = read('series-weekly.ics')
  const day = R.patchImportObject(s, ['title'], { title: 'Gym (very late)' }, { target: { recurrenceDay: '2026-12-21' }, now: later })
  const fp = footprint(s, day)
  eq([fp.added.includes('SUMMARY:Gym (very late)'), fp.gone.includes('SUMMARY:Gym (late)'), fp.gone.includes('SUMMARY:Gym'), (day.match(/^RRULE:FREQ=WEEKLY;BYDAY=MO,WE$/m) || []).length],
    [true, true, false, 1], 'a series\' changed day: only that VEVENT changes, the master and its rule stay')
  throws(() => R.patchImportObject(s, ['title'], { title: 'X' }, { target: { recurrenceDay: '2026-12-22' }, now: later }), 'refused: a changed day the object doesn\'t have')
  // D11: invitees.
  const inv = read('invitees.ics')
  throws(() => R.patchImportObject(inv, ['title'], { title: 'Dinner at 7' }, { target, now: later }), 'D11 — an event with invitees: refused without the owner\'s confirm')
  throws(() => R.patchImportObject(inv, ['title'], { title: 'Dinner at 7' }, { target, now: later, inviteesConfirmed: 1 }), 'D11 — refused when the confirm named another number')
  const ok = R.patchImportObject(inv, ['title'], { title: 'Dinner at 7' }, { target, now: later, inviteesConfirmed: 2 })
  eq(physical(ok).filter(l => /^(ATTENDEE|ORGANIZER)/.test(l)), physical(inv).filter(l => /^(ATTENDEE|ORGANIZER)/.test(l)),
    'D11 — with the confirm of 2 invitees: written, their lines kept byte for byte')
  // Folded lines the app didn't touch stay folded as read.
  const folded = read('hostile/folded.ics')
  const fo = R.patchImportObject(folded, ['url'], { url: 'https://example.com/' }, { target, now: later })
  eq([fo.includes('SUMM\r\n ARY:Folded\r\n\t title'), fo.includes('LOCATION;X-NOTE="a:\r\n b":Oslo')], [true, true], 'folds iCloud kept (even odd ones) are kept as they were')
}

console.log('\n== The last guard ==')
{
  const before = read('one-off.ics')
  const after = R.patchImportObject(before, ['title'], { title: 'Dentist (moved)' }, { target, now: later })
  const guard = (a, fields = ['title'], extra = {}) => () => R.importGuard(before, a, { fields, target, ...extra })
  let ran = true
  try { guard(after)() } catch { ran = false }
  eq(ran, true, 'a patch the builder made passes')
  const swap = (from, to) => after.replace(from, to)
  throws(guard(swap('SUMMARY:Dentist (moved)\r\n', 'SUMMARY:Dentist (moved)\r\nATTENDEE:mailto:x@example.com\r\n')), 'refused: an ATTENDEE added')
  throws(guard(swap('SUMMARY:Dentist (moved)\r\n', 'SUMMARY:Dentist\r\nATTENDEE:mailto:x@example.com\r\n')), 'refused: an ATTENDEE in the title\'s place')
  throws(guard(swap('SUMMARY:Dentist (moved)', 'SUMMARY:Lunch\nATTENDEE:mailto:x@example.com')), 'refused: a bare line break in a title')
  throws(guard(swap('SUMMARY:Dentist (moved)', 'SUMMARY:Lunch\rATTENDEE:mailto:x@example.com')), 'refused: a lone CR in a title')
  throws(guard(swap('SUMMARY:Dentist (moved)', 'SUMMARY:Lunch;LANGUAGE=en')), 'refused: an unescaped ; (not the builder\'s shape)')
  throws(guard(swap('referral.pdf', 'evil.pdf')), 'refused: a line the patch didn\'t name changed (the attachment)')
  throws(guard(swap('UID:7C1A2B3D', 'UID:8C1A2B3D')), 'refused: a changed UID')
  throws(guard(swap('SUMMARY:Dentist (moved)\r\n', 'SUMMARY:Dentist (moved)\r\nSUMMARY:Other\r\n')), 'refused: a written property twice')
  throws(guard(swap('TRANSP:OPAQUE\r\n', 'TRANSP:OPAQUE\r\nRRULE:FREQ=DAILY\r\n')), 'refused: a repeat added')
  throws(guard(swap('TRANSP:OPAQUE\r\n', 'TRANSP:OPAQUE\r\nX-EVIL:1\r\n')), 'refused: a new X- line')
  throws(guard(swap('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:7C1A2B3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D\r\nDTSTART;VALUE=DATE:20261211\r\nEND:VEVENT\r\nEND:VCALENDAR')),
    'refused: one VEVENT more')
  throws(guard(after.replace(/\r\n/g, '\n')), 'refused: LF line endings (CRLF only)')
  throws(guard(swap('SUMMARY:Dentist (moved)', `SUMMARY:${'x'.repeat(80)}`)), 'refused: a built line not folded at 75 octets')
  throws(guard(swap('TRANSP:OPAQUE\r\n', `TRANSP:OPAQUE\r\nDESCRIPTION:${'x'.repeat(70)}\r\n${Array.from({ length: 4000 }, () => ` ${'y'.repeat(73)}`).join('\r\n')}\r\n`)),
    'refused: more than 256 KB')
  throws(guard(after, ['url']), 'refused: a changed line whose field the patch didn\'t name')
  const zoned = R.patchImportObject(before, ['time'], { time: { allDay: false, date: '2026-12-11', startTime: '09:30', minutes: 30, timeZone: 'Asia/Tokyo' } }, { target, now: later })
  throws(() => R.importGuard(before, zoned, { fields: ['title'], target }), 'refused: a VTIMEZONE added when the time didn\'t change')
  const url = R.patchImportObject(before, ['url'], { url: 'https://example.org/a' }, { target, now: later })
  throws(() => R.importGuard(before, url.replace('https://example.org/a', 'http://example.org/a'), { fields: ['url'], target }), 'refused: a link that isn\'t https')
  throws(() => R.importGuard(before, url.replace('URL;VALUE=URI:https://example.org/a', 'URL;VALUE=URI:https://example.org/a"x'), { fields: ['url'], target }),
    'refused: a quote in a link')
  const al = R.patchImportObject(before, ['alerts'], { alerts: [10] }, { target, now: later })
  throws(() => R.importGuard(before, al.replace('TRIGGER:-PT10M', 'TRIGGER:-PT11M'), { fields: ['alerts'], target }), 'refused: an alert trigger the app doesn\'t offer')
  throws(() => R.importGuard(before, al.replace('ACTION:DISPLAY', 'ACTION:EMAIL'), { fields: ['alerts'], target }), 'refused: an alert that emails')
  // A restore (Undo of a delete) writes the stored copy, patched — the guard runs on it again.
  const restored = R.patchImportObject(after, ['title'], { title: 'Dentist' }, { target, now: later })
  eq(restored.includes('ATTACH;FILENAME=referral.pdf'), true, 'a restore of the stored copy passes the same guard and keeps what the app can\'t show')
}

console.log('\n== A series\' one day: taken out or moved ==')
{
  const s = read('series-weekly.ics')
  const x = R.addImportExdate(s, '2026-12-28', { now: later })
  const fp = footprint(s, x)
  eq(fp.added.filter(l => l.startsWith('EXDATE')), ['EXDATE;TZID=Europe/Oslo:20261228T170000'], 'a day taken out: one EXDATE in the master\'s DTSTART form')
  eq([x.includes('EXDATE;TZID=Europe/Oslo:20261214T170000,20261216T170000'), fp.gone.filter(l => !/^(DTSTAMP|LAST-MODIFIED)/.test(l))], [true, []],
    '… the EXDATEs already there and every other line stay')
  eq(R.importExceptions(x, now, today).exceptDays, ['2026-12-14', '2026-12-16', '2026-12-23', '2026-12-28'], '… and it reads back as a taken-out day')
  eq(footprint(read('rrule-yearly.ics'), R.addImportExdate(read('rrule-yearly.ics'), '2028-03-14', { now: later })).added.filter(l => l.startsWith('EXDATE')),
    ['EXDATE;VALUE=DATE:20280314'], 'an all-day series: a date')
  const utc = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:U-1\r\nDTSTART:20261207T233000Z\r\nDTEND:20261208T000000Z\r\nSUMMARY:Late\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
  eq(R.readImportObject(utc, now).master.date, '2026-12-08', 'a UTC series starts on its Oslo day')
  eq(footprint(utc, R.addImportExdate(utc, '2026-12-10', { now: later })).added.filter(l => l.startsWith('EXDATE')), ['EXDATE:20261209T233000Z'],
    'a UTC series: the occurrence whose Oslo day it is')
  throws(() => R.addImportExdate(read('one-off.ics'), '2026-12-10', { now: later }), 'refused: an EXDATE on an event that doesn\'t repeat')
  throws(() => R.addImportExdate(read('invitees.ics'), '2026-12-19', { now: later }), 'refused: an EXDATE on an event that doesn\'t repeat (invitees)')
  const g = (after) => () => R.importGuard(s, after, { fields: [], target: { recurrenceDay: null }, added: 'exdate' })
  throws(g(x.replace('EXDATE;TZID=Europe/Oslo:20261228T170000', 'EXDATE;TZID=Europe/Oslo:20261228T170000,20261230T170000')), 'refused: an added EXDATE naming two days')
  throws(g(x.replace('EXDATE;TZID=Europe/Oslo:20261214T170000,20261216T170000\r\n', '')), 'refused: an EXDATE already there removed')
  throws(g(x.replace('EXDATE;TZID=Europe/Oslo:20261228T170000\r\n', 'EXDATE;TZID=Europe/Oslo:20261228T170000\r\nEXDATE;VALUE=DATE:20261230\r\n')), 'refused: two EXDATEs added')
  throws(g(s), 'refused: an "added EXDATE" that adds none')

  const moved = R.upsertImportOverride(s, '2026-12-28', { title: 'Gym (moved)', time: { allDay: false, date: '2026-12-28', startTime: '18:00', minutes: 60, timeZone: 'Europe/Oslo' } }, { now: later })
  const back = R.readImportObject(moved, now)
  const day = back.overrides.find(o => o.recurrenceDay === '2026-12-28')
  eq([back.overrides.length, day.startTime, day.title, day.alerts], [3, '18:00', 'Gym (moved)', [30]], 'a "This day" move: a new changed day with the new time and title, the master\'s alert copied')
  eq([(moved.match(/^RRULE:FREQ=WEEKLY/gm) || []).length, (moved.match(/^EXDATE/gm) || []).length, physical(moved).filter(l => !physical(s).includes(l)).filter(l => /^(RECURRENCE-ID|DTSTART|DTEND|SUMMARY)/.test(l))],
    [1, 1, ['RECURRENCE-ID;TZID=Europe/Oslo:20261228T170000', 'DTSTART;TZID=Europe/Oslo:20261228T180000', 'DTEND;TZID=Europe/Oslo:20261228T190000', 'SUMMARY:Gym (moved)']],
    '… it carries no repeat of its own; the object\'s other events are unchanged')
  const again = R.upsertImportOverride(s, '2026-12-21', { time: { allDay: false, date: '2026-12-21', startTime: '20:00', minutes: 60, timeZone: 'Europe/Oslo' } }, { now: later })
  eq([R.readImportObject(again, now).overrides.length, R.readImportObject(again, now).overrides.find(o => o.recurrenceDay === '2026-12-21').startTime], [2, '20:00'],
    'a day already changed is patched in place')
  throws(() => R.upsertImportOverride(s, '2026-12-28', { time: { allDay: true, date: '2026-12-28', endDate: null } }, { now: later }), 'refused: an all-day changed day of a timed series')
  throws(() => R.upsertImportOverride(read('one-off.ics'), '2026-12-10', { time: { allDay: false, date: '2026-12-10', startTime: '15:00', minutes: 60, timeZone: 'Europe/Oslo' } }, { now: later }),
    'refused: a changed day of an event that doesn\'t repeat')
  const og = (after) => () => R.importGuard(s, after, { fields: ['time', 'title'], target: { recurrenceDay: '2026-12-28' }, added: 'override' })
  const inNew = (from, to) => { const k = moved.lastIndexOf(from); return moved.slice(0, k) + to + moved.slice(k + from.length) }
  throws(og(inNew('SUMMARY:Gym (moved)\r\n', 'SUMMARY:Gym (moved)\r\nRRULE:FREQ=DAILY\r\n')), 'refused: a changed day with a repeat of its own')
  throws(og(inNew('SUMMARY:Gym (moved)\r\n', 'SUMMARY:Gym (moved)\r\nATTENDEE:mailto:x@example.com\r\n')), 'refused: a changed day with an ATTENDEE its master hasn\'t')
  throws(og(inNew('SUMMARY:Gym (moved)\r\n', 'SUMMARY:Gym (moved)\r\nX-EVIL:1\r\n')), 'refused: a changed day with a line that is neither built nor its master\'s')
  throws(og(inNew('RECURRENCE-ID;TZID=Europe/Oslo:20261228T170000', 'RECURRENCE-ID;TZID=Europe/Oslo:20261228T170000;X=1')), 'refused: a RECURRENCE-ID of another shape')
  throws(og(s), 'refused: an "added changed day" that adds none')
}

console.log('\n== The hostile corpus ==')
{
  const h = (f) => R.readImportObject(read(`hostile/${f}`), now)
  const skip = (f) => h(f).skip ?? (h(f).repeat?.unsupported ? `unsupported:${h(f).repeat.unsupported}` : 'read')
  eq(h('injection-escaped.ics').master.title, 'Lunch ATTENDEE:mailto:x@example.com END:VEVENT', 'an escaped line break is text: one title line, no attendee')
  eq(h('injection-escaped.ics').master.invitees, 0, '… and no invitee')
  eq(h('injection-attendee.ics').master.invitees, 1, 'a real ATTENDEE line counts as an invitee (D11 asks before any write)')
  eq(h('folded.ics').master.title, 'Folded title', 'folds: a folded property name and a TAB fold unfold (RFC 5545 §3.1)')
  eq(h('bidi-title.ics').master.title, 'Lunch with Kari', 'bidi and invisible characters are taken out of a title')
  eq(h('url-javascript.ics').master.url, null, 'a link that isn\'t https is no link')
  eq(h('future-modified.ics').master.lastModified, now.toISOString(), 'a LAST-MODIFIED in the future reads as now (D3: it never always wins)')
  const want = {
    'fold-splits-utf8.ics': 'bad-text', 'bad-utf8.ics': 'bad-text', 'nul.ics': 'bad-text', 'lone-cr.ics': 'bad-structure', 'mixed-eol.ics': 'bad-structure',
    'vtodo.ics': 'bad-structure', 'nested-alarm.ics': 'bad-structure', 'unbalanced.ics': 'bad-structure', 'two-calendars.ics': 'bad-structure',
    'trailing.ics': 'bad-structure', 'open-quote.ics': 'bad-structure', 'mixed-uids.ics': 'mixed-uids', 'too-long.ics': 'too-long',
    // 23,000 BEGIN:VEVENT lines and no DTSTART (guardian review, 07.12.2026): over 256 KB, refused before it is parsed;
    // icloud-calendar's skip count reads its start day linearly (verify-icloud-import-function times it).
    'many-vevents.ics': 'too-big',
    'rrule-secondly.ics': 'unsupported:frequency', 'rrule-count.ics': 'unsupported:count', 'rrule-long.ics': 'unsupported:not-a-rule', 'rrule-two.ics': 'unsupported:several-rules',
  }
  for (const [f, w] of Object.entries(want)) eq(skip(f), w, `${f} → ${w}`)
  eq(fs.readdirSync(path.join(DIR, 'hostile')).filter(f => !Object.keys(want).includes(f)).sort(),
    ['bidi-title.ics', 'folded.ics', 'future-modified.ics', 'injection-attendee.ics', 'injection-escaped.ics', 'url-javascript.ics'], 'every hostile file is checked')

  const t0 = Date.now()
  eq(R.readImportObject('BEGIN:VCALENDAR\r\n' + 'X'.repeat(10 * 1024 * 1024), now), { skip: 'too-big' }, '10 MB: refused before it is read')
  const ev = (i) => `BEGIN:VEVENT\r\nUID:B\r\nDTSTART;VALUE=DATE:20261210\r\nSUMMARY:${i}\r\nEND:VEVENT\r\n`
  const many = (n) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${Array.from({ length: n }, (_, i) => ev(i)).join('')}END:VCALENDAR\r\n`
  eq(R.readImportObject(many(10_000), now), { skip: 'too-big' }, '10,000 VEVENTs: more than 256 KB, refused')
  eq(R.readImportObject(many(201), now), { skip: 'too-many-events' }, '201 VEVENTs in 256 KB: refused (at most 200)')
  eq(R.readImportObject(many(200), now).skip, 'bad-structure', '200 masters of one UID: not a series and its days')
  eq(R.readImportObject(`BEGIN:VCALENDAR\r\n${'X-A:1\r\n'.repeat(20_001)}END:VCALENDAR\r\n`, now), { skip: 'too-big' }, 'more than 20,000 lines: refused')
  eq(R.readImportObject(`BEGIN:VCALENDAR\r\nX-A:${'a'.repeat(70_000)}\r\nEND:VCALENDAR\r\n`, now), { skip: 'too-big' }, 'one line of more than 65,536 characters: refused')
  eq(R.readImportObject(`BEGIN:VCALENDAR\r\nX-A:1${'\r\n a'.repeat(70_000)}\r\nEND:VCALENDAR\r\n`, now), { skip: 'too-big' }, 'a line folded 70,000 times (more than 65,536 characters unfolded): refused')
  eq(R.readImportObject(`BEGIN:VCALENDAR\r\n${'BEGIN:VEVENT\r\n'.repeat(50)}`, now), { skip: 'bad-structure' }, 'deep nesting: refused')
  eq(R.readImportObject('BEGIN:VCALENDAR\r\nX-A;' + 'P=1;'.repeat(30) + 'Q=1:x\r\nEND:VCALENDAR\r\n', now), { skip: 'bad-structure' }, 'more than 20 parameters: refused')
  eq(R.readImportObject('\uD800BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', now), { skip: 'bad-text' }, 'a lone surrogate: refused')
  eq([R.readImportObject(null, now), R.readImportObject(42, now)], [{ skip: 'bad-text' }, { skip: 'bad-text' }], 'not text: refused')
  eq(Date.now() - t0 < 5_000, true, 'the whole hostile corpus reads in well under 5 s (no blow-up)')
  eq(R.rruleParts(`FREQ=DAILY;${'BYDAY=MO;'.repeat(40)}`), null, 'an RRULE longer than 300 characters is not read at all')
}

console.log('\n== The window ==')
{
  eq(R.importWindow('2026-12-07'), { from: '2026-06-07', to: '2027-12-07' }, 'D1 + D2: 6 months back, a year ahead')
  eq(R.importWindow('2026-08-31').from, '2026-02-28', 'six months back from the 31st lands on the month\'s last day')
  eq(R.importWindow('2026-03-15').from, '2025-09-15', '… across a year')
  const slices = R.importSlices('2026-06-07', '2027-12-07')
  eq([slices.length, slices[0], slices[slices.length - 1].to, slices.every((s, i) => i === 0 || s.from === slices[i - 1].to)], [18, { from: '2026-06-07', to: '2026-07-08' }, '2027-12-07', true],
    'the first import reads in slices of 31 days, end to end')
  const q = R.importCalendarQuery('2026-12-01', '2027-01-01')
  eq([q.includes('<c:expand'), q.includes('start="20261130T230000Z" end="20261231T230000Z"'), q.includes('<c:calendar-data/>')], [false, true, true],
    'the query asks for the objects as stored (no expand), between two Oslo midnights')
  throws(() => R.importCalendarQuery('2026-12-01"/><x', '2027-01-01'), 'the query takes only days', 'Not a day — not asked')
}

console.log('\n== The function\'s copy ==')
try { const out = execFileSync('node', [path.join(__dirname, 'sync-icloud-shared.mjs'), '--check'], { stdio: 'pipe' }).toString(); eq(/up to date/.test(out), true, 'the generated regions in icloud-calendar are current (sync-icloud-shared)') }
catch { eq(false, true, 'the generated regions in icloud-calendar are current — run node scripts/sync-icloud-shared.mjs') }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
