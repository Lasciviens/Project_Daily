#!/usr/bin/env node
/** verify-media-reminders.cjs — release reminders (122; since 217 a notice): the marks the owner chooses
 *  (src/features/media/reminders/reminderRules.ts), the rule in SQL (217's notifications_release_due, run on Postgres by
 *  verify-db-notification-center) and the words in the notifications registry. */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const R = require('../src/features/media/reminders/reminderRules.ts')
const K = require('../src/features/notifications/notificationKinds.ts')
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let n = 0
const ok = (a, e, label) => { const x = JSON.stringify(a), y = JSON.stringify(e); if (x !== y) { console.error(`FAIL ${label}\n  expected ${y}\n  actual   ${x}`); process.exit(1) } n++ }

ok([...R.REMINDER_OFFSETS], [30, 7, 1, 0], 'the marks: a month, a week, a day before, the day')
ok(R.REMINDER_OFFSETS.map(o => R.OFFSET_SHORT[o]), ['1m', '1w', '1d', 'day'], 'their short words')
const sql = read('supabase/migrations/217_notification_center.sql')
ok(/v_left <= o and not \(o = any \(r\.sent_offsets\)\)/.test(sql) && /release_date between v_today and v_today \+ 31/.test(sql) && /\|\| v_marks\[1\]\);/.test(sql),
  true, 'the rule is SQL\'s: the passed marks not sent yet, the nearest names the notice, nothing after release')
ok(/dueReminder|reminderText|sendReleaseReminders/.test(read('supabase/functions/push-send/index.ts')), false, 'push-send keeps no copy of the old rule')
const f = (due) => ({ kind: 'release_reminder', service: null, due_on: due, subject: 'Dune 3' })
const today = '2026-12-11'
ok(K.noticeTitle(f('2026-12-18'), today), 'Dune 3 comes out in 1 week', 'week text')
ok(K.noticeTitle(f('2026-12-12'), today), 'Dune 3 comes out tomorrow', 'day text')
ok(K.noticeTitle(f('2026-12-11'), today), 'Dune 3 is out today', 'release-day text')
ok(K.noticeTitle(f('2027-01-10'), today), 'Dune 3 comes out in about a month', 'month text')
ok(K.noticeDetail(f('2026-12-18')), 'Release date 18.12.2026', 'the release date, DD.MM.YYYY')
// One date per title (218): the bell reads the date the daily check keeps the reminder on, so the page never undoes it.
const td = '2026-12-03'
ok(R.reminderDate('movie', '2026-11-20', { no_cinema_date: '2026-12-26' }, td), { date: '2026-12-26', source: 'norway' }, 'a film: the Norwegian cinema date, even when TMDB\'s main date is past')
ok(R.reminderDate('movie', '2027-02-01', { no_cinema_date: '2027-01-15' }, td), { date: '2027-01-15', source: 'norway' }, 'a film: the Norwegian date wins over a later TMDB date too')
ok(R.reminderDate('movie', '2027-02-01', null, td), { date: '2027-02-01', source: 'tmdb' }, 'a film the daily check never saw: TMDB\'s date')
ok(R.reminderDate('movie', '2027-02-01', { no_cinema_date: 'soon' }, td), { date: '2027-02-01', source: 'tmdb' }, 'a malformed stored date is no date')
ok(R.reminderDate('tv', '2019-04-01', { next_air_date: '2027-03-14', next_episode: 1 }, td), { date: '2027-03-14', source: 'premiere' }, 'a show: the next season\'s premiere (218\'s reminder date)')
ok(R.reminderDate('tv', '2019-04-01', { next_air_date: '2026-12-10', next_episode: 5 }, td), { date: '2019-04-01', source: 'tmdb' }, 'a show mid-season: no premiere, TMDB\'s first air date (past: no bell)')
ok(R.reminderDate('tv', '2019-04-01', { next_air_date: '2026-11-01', next_episode: 1 }, td), { date: '2019-04-01', source: 'tmdb' }, 'a premiere already past is not the bell\'s date')
ok(R.reminderDate('tv', '2027-05-01', null, td), { date: '2027-05-01', source: 'tmdb' }, 'a new show: its first air date')
// No overwrite: the page writes only a date that differs, is ahead, and only after the daily check's dates answered.
const stored = { release_date: '2026-12-26' }
ok(R.reminderDateToSync(stored, R.reminderDate('movie', '2026-11-20', { no_cinema_date: '2026-12-26' }, td).date, true, td), null, 'the popup never writes TMDB\'s date over a stored Norwegian date')
ok(R.reminderDateToSync(stored, '2026-11-20', false, td), null, 'nothing is written while the daily check\'s dates are loading')
ok(R.reminderDateToSync(stored, '2026-11-20', true, td), null, 'nothing is written to a date already past')
ok(R.reminderDateToSync(stored, '2027-01-08', true, td), '2027-01-08', 'a date that really moved is written (and only then are sent marks cleared)')
ok(R.reminderDateToSync(null, '2027-01-08', true, td), null, 'no reminder, nothing to move')
const api = read('src/features/media/reminders/remindersApi.ts')
ok(/const moved = input\.prev && input\.prev\.release_date !== input\.releaseDate/.test(api) && /sent_offsets: moved \|\| !input\.prev \? \[\]/.test(api), true, 'sent marks are cleared only when the date changes')
const bell = read('src/features/media/components/ReleaseReminderButton.tsx')
ok(/reminderDate\(type, tmdbDate, states\.data\?\.\[0\], today\)/.test(bell) && /reminderDateToSync\(stored, releaseDate, statesReady, today\)/.test(bell) && !/<ReleaseReminderButton[^>]*releaseDate=/.test(read('src/features/media/components/MediaLibraryControls.tsx')),
  true, 'the bell takes its date only from reminderDate and writes only through reminderDateToSync')
ok((read('src/features/media/components/MediaLibraryControls.tsx').match(/\{bell\}/g) || []).length, 2, 'the bell is on the page in and out of the library')
console.log(`verify-media-reminders: ${n} assertions passed`)
