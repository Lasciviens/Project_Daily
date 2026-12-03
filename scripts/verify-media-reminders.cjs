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
console.log(`verify-media-reminders: ${n} assertions passed`)
