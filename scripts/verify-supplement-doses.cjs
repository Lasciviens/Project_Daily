#!/usr/bin/env node
/* Verification — supplement schedules (migration 160), the app's side:
 * the dose rules (src/features/supplements/supplementDoses.ts: a schedule's
 * days, each dose's state, due reminders, the last 28 days, the stock, the
 * words a dose line shows, when a Take is stamped), the schedule popup's form
 * (scheduleForm.ts), the reminder push and its link (supplementReminder.ts,
 * copied verbatim into push-send), phone-gateway's log_supplement hook and
 * the two popup kinds, and a taken dose's line staying out of dishes (Edit
 * entry's "In", a dish's move, Edit meal and Copy to — mealGroupApi against a
 * recording stand-in for Supabase). The SQL copy of the dose rules is
 * compared with supplementDoses.ts on a database by
 * verify-db-supplement-schedules.mjs.
 * Run: node scripts/verify-supplement-doses.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
// The diary api modules import the live Supabase client: hand them a stand-in
// that records each query's calls and answers from `answer`.
const Module = require('module')
const queries = []
let answer = () => ({ data: null, error: null })
const fakeSupabase = {
  from(table) {
    const ops = []
    queries.push({ table, ops })
    const q = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (res, rej) => Promise.resolve(answer(table, ops)).then(res, rej)
        return (...args) => { ops.push([k, ...args]); return q }
      },
    })
    return q
  },
}
const origLoad = Module._load
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: fakeSupabase }
  if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'u' }) }
  return origLoad.apply(this, arguments)
}
const D = require('../src/features/supplements/supplementDoses')
const F = require('../src/features/supplements/scheduleForm')
const P = require('../src/features/supplements/supplementReminder')

let passed = 0, failed = 0
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }
}
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

const base = {
  id: 'k', title: 'Kreatin', library_ingredient_id: null, recipe_id: null, dose_amount: 5, dose_unit: 'g',
  calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, times: ['08:00:00', '20:00:00'], days_of_week: [0, 1, 2, 3, 4, 5, 6],
  repeat_kind: 'weekly', repeat_interval: null, repeat_unit: null, repeat_dates: null, effective_from: '2026-10-01', except_dates: [],
  ends_on: null, remind: 'until_taken', remind_every_min: 60, remind_until: '22:00:00', paused_from: null, paused_until: null,
  notes: null, stock_amount: null, stock_set_at: null, refill_days: 7, created_at: '', updated_at: '',
}
const S = p => ({ ...base, ...p })
// The home clock at a local wall time (the device's zone: these tests read it back the same way).
const at = (date, hhmm) => {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number)
  const ms = new Date(y, m - 1, d, h, mi).getTime()
  return { date, minutes: h * 60 + mi, ms }
}
const iso = (date, hhmm) => new Date(at(date, hhmm).ms).toISOString()
const NONE = { taken: [], states: [] }

console.log('labels and times')
check('"5 g", "2.5 g", "1000 IU"', [D.doseLabel(5, 'g'), D.doseLabel(2.5, 'g'), D.doseLabel(1000, 'IU')], ['5 g', '2.5 g', '1000 IU'])
check('count units are plural above one (the diary\'s rule): "2 capsules", "1 capsule", "0.5 tablet"', [D.doseLabel(2, 'capsule'), D.doseLabel(1, 'capsule'), D.doseLabel(0.5, 'tablet')], ['2 capsules', '1 capsule', '0.5 tablet'])
check('a recipe counts portions, or its own portion word (157): "3 pieces", "2 glasses", "1.5 cups"',
  [D.doseLabel(1, 'serving'), D.doseLabel(2, 'serving'), D.doseLabel(3, 'serving', 'piece'), D.doseLabel(2, 'serving', 'glass'), D.doseLabel(1.5, 'serving', 'cup'), D.doseLabel(2, 'serving', ' ')],
  ['1 portion', '2 portions', '3 pieces', '2 glasses', '1.5 cups', '2 portions'])
check('a dose line carries the recipe\'s word', D.dosesOn([S({ dose_unit: 'serving', dose_amount: 3, portion_label: 'piece', times: ['08:00'] })], '2026-10-16', { taken: [], states: [] }, at('2026-10-16', '09:00'))[0].label, '3 pieces')
check('two decimals at most', D.doseLabel(0.3333, 'g'), '0.33 g')
const sql = read('supabase/migrations/160_supplement_schedules.sql')
const sqlUnits = (sql.match(/when p_unit in \(([^)]*)\) then public\.supplement_plural/) || [, ''])[1].split(',').map(s => s.trim().replace(/'/g, ''))
check('160\'s supplement_dose_label pluralises the same count units', sqlUnits, [...D.COUNT_UNITS])
check('hhmm reads PostgREST times and typed ones', [D.hhmm('08:00:00'), D.hhmm('8:5'), D.hhmm('20:30')], ['08:00', '08:05', '20:30'])
check('minutes since midnight', [D.minutesOf('00:00'), D.minutesOf('22:00:00')], [0, 1320])

console.log('a schedule\'s days')
const NONE_FACTS = { taken: [], states: [] }
check('every day from its start, not before', [D.scheduleOn(S({}), '2026-09-30'), D.scheduleOn(S({}), '2026-10-01')], [false, true])
check('not after its end', [D.scheduleOn(S({ ends_on: '2026-10-10' }), '2026-10-10'), D.scheduleOn(S({ ends_on: '2026-10-10' }), '2026-10-11')], [true, false])
const paused = S({ paused_from: '2026-10-20', paused_until: '2026-10-22' })
check('none while paused (from … until, both days in)', ['2026-10-19', '2026-10-20', '2026-10-22', '2026-10-23'].map(d => D.scheduleOn(paused, d)), [true, false, false, true])
check('an open pause lasts until resumed', ['2026-10-19', '2027-05-01'].map(d => D.scheduleOn(S({ paused_from: '2026-10-20' }), d)), [true, false])
check('isPaused: a pause still on (or ahead), not one that ended', [D.isPaused(paused, '2026-10-21'), D.isPaused(paused, '2026-10-23'), D.isPaused(S({}), '2026-10-21')], [true, false, false])
check('Resume: a pause from before today ends yesterday (its days stay paused, not missed); one from today goes',
  [D.resumePause({ paused_from: '2026-10-10' }, '2026-10-16'), D.resumePause({ paused_from: '2026-10-16' }, '2026-10-16')],
  [{ from: '2026-10-10', until: '2026-10-15' }, { from: null, until: null }])
const takenOn = date => [{ id: 't', supplement_schedule_id: 'k', date, dose_time: '08:00:00', created_at: '' }]
check('a pause starts today, or tomorrow once a dose of today is taken (it would drop out of the day)',
  [D.pauseStartDay('k', takenOn('2026-10-15'), '2026-10-16'), D.pauseStartDay('k', takenOn('2026-10-16'), '2026-10-16'), D.pauseStartDay('other', takenOn('2026-10-16'), '2026-10-16')],
  ['2026-10-16', '2026-10-17', '2026-10-16'])
check('"Kreatin paused", "… until", "… from" a day still to come', [
  D.pauseWords(S({ paused_from: '2026-10-16' }), '2026-10-16'), D.pauseWords(S({ paused_from: '2026-10-10', paused_until: '2026-10-20' }), '2026-10-16'),
  D.pauseWords(S({ paused_from: '2026-10-17' }), '2026-10-16')], ['Kreatin paused', 'Kreatin paused until 20.10.2026', 'Kreatin paused from 17.10.2026'])
// A second pause: the first one's days stay days without doses (29.12.2026: 14 of them turned "missed").
const ended = S({ times: ['08:00'], days_of_week: [1, 2, 3, 4, 5], except_dates: ['2026-10-02'], paused_from: '2026-10-08', paused_until: '2026-10-12' })
const again = { from: '2026-10-20', until: null }
const except = D.exceptAfterPause(ended, again, '2026-10-20')
check('a new pause keeps an ended one\'s scheduled days in except_dates, beside the ones already there', except, ['2026-10-02', '2026-10-08', '2026-10-09', '2026-10-12'])
const history = s => D.doseHistory(s, NONE_FACTS, at('2026-10-20', '09:00'), 14)
check('…so the last days\' missed doses are the same before and after it', history({ ...ended, except_dates: except, paused_from: again.from, paused_until: null }), history(ended))
check('nothing to keep: no pause before, one still on, the same one saved again, a new one that covers it', [
  D.exceptAfterPause(S({}), again, '2026-10-20'), D.exceptAfterPause(S({ paused_from: '2026-10-18' }), again, '2026-10-20'),
  D.exceptAfterPause(S({ paused_from: '2026-10-18', paused_until: '2026-10-25' }), again, '2026-10-20'),
  D.exceptAfterPause(ended, { from: '2026-10-08', until: '2026-10-12' }, '2026-10-20'), D.exceptAfterPause(ended, { from: '2026-10-05', until: null }, '2026-10-20')], [null, null, null, null, null])
check('every way to pause goes through the two rules (the card and the dose menu, the popup)', [
  /pauseStartDay\(s\.id, taken, today\)[\s\S]{0,200}exceptAfterPause\(s, next, today\)/.test(read('src/features/supplements/hooks/useSupplements.ts')),
  /exceptAfterPause\(schedule, \{ from: input\.paused_from, until: input\.paused_until \}, today\)/.test(read('src/features/supplements/components/SupplementScheduleSheet.tsx')),
  /pausedFrom: pauseStart, pausedUntil: null/.test(read('src/features/supplements/components/SupplementScheduleSheet.tsx'))], [true, true, true])
check('the repeat rule is recurrence.ts\'s (weekdays)', ['2026-10-16', '2026-10-17'].map(d => D.scheduleOn(S({ days_of_week: [1, 2, 3, 4, 5] }), d)), [true, false])

console.log('a dose\'s state')
const facts = {
  taken: [
    { id: 'e2', supplement_schedule_id: 'k', date: '2026-10-15', dose_time: '08:00:00', created_at: '2026-10-15T07:00:00Z' },
    { id: 'e1', supplement_schedule_id: 'k', date: '2026-10-15', dose_time: '08:00:00', created_at: '2026-10-15T06:15:00Z' },
  ],
  states: [{ schedule_id: 'k', dose_date: '2026-10-15', dose_time: '20:00:00', skipped_at: '2026-10-15T19:00:00Z', snoozed_until: null, last_reminded_at: null, reminders_sent: 0 }],
}
const day15 = D.dosesOn([S({})], '2026-10-15', facts, at('2026-10-16', '09:00'))
check('taken (its oldest line), skipped', day15.map(d => [d.time, d.status, d.entryId]), [['08:00', 'taken', 'e1'], ['20:00', 'skipped', null]])
check('a past day\'s open dose is missed', D.dosesOn([S({})], '2026-10-14', NONE, at('2026-10-16', '09:00')).map(d => d.status), ['missed', 'missed'])
check('today: due from its minute, upcoming before', [at('2026-10-16', '07:59'), at('2026-10-16', '08:00'), at('2026-10-16', '23:59')].map(n => D.dosesOn([S({})], '2026-10-16', NONE, n).map(d => d.status).join(',')),
  ['upcoming,upcoming', 'due,upcoming', 'due,due'])
check('a later day is upcoming', D.dosesOn([S({})], '2026-10-17', NONE, at('2026-10-16', '23:00')).map(d => d.status), ['upcoming', 'upcoming'])
check('doses sort by time, then name', D.dosesOn([S({ id: 'b', title: 'B', times: ['08:00'] }), S({ id: 'a', title: 'A', times: ['08:00', '07:00'] })], '2026-10-16', NONE, at('2026-10-16', '06:00')).map(d => `${d.time} ${d.title}`),
  ['07:00 A', '08:00 A', '08:00 B'])
check('the key names the dose', day15[0].key, 'k|2026-10-15|08:00')

console.log('times changed after a dose was taken or skipped')
const line = (time, id = time) => ({ id, supplement_schedule_id: 'k', date: '2026-10-16', dose_time: `${time}:00`, created_at: `2026-10-16T${time}:30Z` })
const rec = (lines, skips = []) => ({ lines: new Map(lines.map(l => [D.hhmm(l.dose_time), l])), skips: new Map(skips.map(t => [t, { skipped_at: 'x', dose_time: t }])) })
const pair = (times, r) => Object.fromEntries([...D.resolveDay(times, r)].map(([t, v]) => [t, v.line ? `line ${v.line.id}` : 'skip']))
check('own time first; a line at an old time goes to the first dose with nothing (08:00 → 07:30)', pair(['07:30'], rec([line('08:00')])), { '07:30': 'line 08:00' })
check('several: paired in time order; a dose with nothing left stays open', pair(['07:30', '12:00', '20:00'], rec([line('21:00'), line('08:00')])), { '07:30': 'line 08:00', '12:00': 'line 21:00' })
check('a dose\'s own line stays its own; the others share what is left', pair(['07:30', '12:00'], rec([line('07:30'), line('08:00')])), { '07:30': 'line 07:30', '12:00': 'line 08:00' })
check('a skip at an old time moves the same way; one left over goes nowhere', pair(['07:30'], rec([line('09:00')], ['08:00'])), { '07:30': 'skip' })
const moved = S({ times: ['07:30'] })
const movedFacts = { taken: [line('08:00', 'e1')], states: [{ schedule_id: 'k', dose_date: '2026-10-15', dose_time: '08:00', skipped_at: 'x', snoozed_until: null, last_reminded_at: null, reminders_sent: 0 }] }
check('moved 08:00 → 07:30 after taking it: today taken (no reminder), yesterday still skipped',
  [D.dosesOn([moved], '2026-10-16', movedFacts, at('2026-10-16', '09:00')).map(d => `${d.status} ${d.entryId}`), D.remindersDue([moved], movedFacts, at('2026-10-16', '09:00')).length,
    D.dosesOn([moved], '2026-10-15', movedFacts, at('2026-10-16', '09:00')).map(d => d.status)],
  [['taken e1'], 0, ['skipped']])

console.log('reminders')
const due = (s, f, n) => D.remindersDue([S(s)], f, n).map(d => d.time)
const st = (p) => ({ taken: [], states: [{ schedule_id: 'k', dose_date: '2026-10-16', dose_time: '08:00', skipped_at: null, snoozed_until: null, last_reminded_at: null, reminders_sent: 0, ...p }] })
check('at the dose\'s time, not before', [due({}, NONE, at('2026-10-16', '07:59')), due({}, NONE, at('2026-10-16', '08:00'))], [[], ['08:00']])
check('until taken: again 55 minutes on (the job runs every 15)', [
  due({}, st({ last_reminded_at: iso('2026-10-16', '08:00') }), at('2026-10-16', '08:54')),
  due({}, st({ last_reminded_at: iso('2026-10-16', '08:00') }), at('2026-10-16', '08:55'))], [[], ['08:00']])
check('once: never again', due({ remind: 'once' }, st({ last_reminded_at: iso('2026-10-16', '08:00') }), at('2026-10-16', '12:00')), [])
check('off: never', due({ remind: 'off' }, NONE, at('2026-10-16', '08:00')), [])
check('snoozed: nothing until it ends, then at once', [
  due({}, st({ last_reminded_at: iso('2026-10-16', '09:00'), snoozed_until: iso('2026-10-16', '09:30') }), at('2026-10-16', '09:15')),
  due({}, st({ last_reminded_at: iso('2026-10-16', '09:00'), snoozed_until: iso('2026-10-16', '09:30') }), at('2026-10-16', '09:30'))], [[], ['08:00']])
check('skipped or taken: none', [
  due({}, st({ skipped_at: iso('2026-10-16', '08:10') }), at('2026-10-16', '09:00')),
  due({}, { taken: [{ id: 'x', supplement_schedule_id: 'k', date: '2026-10-16', dose_time: '08:00', created_at: iso('2026-10-16', '08:10') }], states: [] }, at('2026-10-16', '09:00'))], [[], []])
check('the window ends at remind_until', [due({ times: ['08:00'] }, NONE, at('2026-10-16', '21:59')), due({ times: ['08:00'] }, NONE, at('2026-10-16', '22:00'))], [['08:00'], []])
check('a dose after the window still gets its quarter hour', [due({ times: ['22:30'] }, NONE, at('2026-10-16', '22:44')), due({ times: ['22:30'] }, NONE, at('2026-10-16', '22:45'))], [['22:30'], []])

console.log('the last 28 days and the stock')
const hist = D.doseHistory(S({ times: ['08:00'], effective_from: '2026-10-10' }), {
  taken: [{ id: 't', supplement_schedule_id: 'k', date: '2026-10-11', dose_time: '08:00', created_at: '' }],
  states: [{ schedule_id: 'k', dose_date: '2026-10-12', dose_time: '08:00', skipped_at: 'x', snoozed_until: null, last_reminded_at: null, reminders_sent: 0 }],
}, at('2026-10-16', '07:00'))
check('10.–15.10: 1 taken, 1 skipped, 4 missed; today\'s open dose isn\'t missed yet', hist, { taken: 1, skipped: 1, missed: 4 })
const stocked = S({ times: ['08:00'], stock_amount: 500, stock_set_at: '2026-10-01T00:00:00Z' })
const lines = (n, quantity = 5, unit = 'g') => Array.from({ length: n }, () => ({ quantity, unit }))
check('500 g, 5 g a day, 60 taken: 200 g ≈ 40 days', D.stockLeft(stocked, lines(60), '2026-10-16'), { left: 200, days: 40, refill: false })
check('within refill_days: time to buy more', D.stockLeft(stocked, lines(95), '2026-10-16'), { left: 25, days: 5, refill: true })
check('nothing left: refill, never below 0', D.stockLeft(stocked, lines(120), '2026-10-16'), { left: 0, days: 0, refill: true })
check('no stock kept: null', D.stockLeft(S({}), lines(3), '2026-10-16'), null)
check('a dose changed from 5 g to 3 g never recounts the 96 taken at 5 g (29.12.2026: 20 g left became 212)',
  D.stockLeft(S({ times: ['08:00'], stock_amount: 500, stock_set_at: 'x', dose_amount: 3 }), lines(96), '2026-10-16'), { left: 20, days: 6, refill: true })
check('a line edited in the diary counts what it says; one without an amount, or in another unit, one dose of the schedule',
  D.stockUsed({ dose_amount: 5, dose_unit: 'g' }, [...lines(1, 10), ...lines(1, null, null), ...lines(1, 1, 'scoop'), ...lines(1, 0)]), 20)
const labelled = (line, s = {}) => D.dosesOn([S({ times: ['08:00'], dose_amount: 3, ...s })], '2026-10-16',
  { taken: line ? [{ id: 't', supplement_schedule_id: 'k', date: '2026-10-16', dose_time: '08:00', created_at: '2026-10-16T06:05:00Z', ...line }] : [], states: [] }, at('2026-10-16', '09:00'))[0]
check('a taken dose says what was taken; the schedule\'s dose stays the label (160\'s too)',
  [labelled({ quantity: 5, unit: 'g' }).takenLabel, labelled({ quantity: 5, unit: 'g' }).label, labelled({}).takenLabel, labelled(null).takenLabel,
    labelled({ quantity: 2, unit: 'serving' }, { dose_unit: 'serving', portion_label: 'glass' }).takenLabel], ['5 g', '3 g', '3 g', null, '2 glasses'])
// The queries behind it: the amounts are read, and "New pack" restarts the count with the same number.
const supApi = read('src/features/supplements/api/supplementsApi.ts'), sheet = read('src/features/supplements/components/SupplementScheduleSheet.tsx')
check('the stock and the taken doses read the lines\' own amounts', [/\.select\('id, quantity, unit'\)/.test(supApi), /'id, supplement_schedule_id, date, dose_time, created_at, calories, quantity, unit'/.test(supApi)], [true, true])
check('"New pack" sends a new count clock with the same amount', /recount && input\.stock_amount != null && \{ stock_set_at: new Date\(\)\.toISOString\(\) \}/.test(sheet) && /New pack<\/button>/.test(sheet), true)
check('doses a day: two times every day = 2; weekdays ≈ 1.43', [D.dosesPerDay(S({}), '2026-10-16'), Math.round(D.dosesPerDay(S({ times: ['08:00', '20:00'], days_of_week: [1, 2, 3, 4, 5] }), '2026-10-16') * 100) / 100], [2, 1.43])

console.log('what a dose line says')
const one = (p, n) => D.doseWhen({ ...D.dosesOn([S({ times: ['08:00'] })], p.date ?? '2026-10-16', p.facts ?? NONE, n)[0] }, n)
check('"due now", "due 25m ago", "due 2h ago"', [one({}, at('2026-10-16', '08:00')), one({}, at('2026-10-16', '08:25')), one({}, at('2026-10-16', '10:59'))],
  ['due now', 'due 25m ago', 'due 2h ago'])
check('"in 40m", "in 3h"; a later day says nothing', [one({}, at('2026-10-16', '07:20')), one({}, at('2026-10-16', '04:30')), one({ date: '2026-10-17' }, at('2026-10-16', '09:00'))],
  ['in 40m', 'in 3h', ''])
check('"snoozed until 09:30"', one({ facts: st({ snoozed_until: iso('2026-10-16', '09:30') }) }, at('2026-10-16', '09:00')), 'snoozed until 09:30')
check('"taken 08:12", "missed"', [
  one({ facts: { taken: [{ id: 't', supplement_schedule_id: 'k', date: '2026-10-16', dose_time: '08:00', created_at: iso('2026-10-16', '08:12') }], states: [] } }, at('2026-10-16', '09:00')),
  one({ date: '2026-10-15' }, at('2026-10-16', '09:00'))], ['taken 08:12', 'missed'])
check('Take stamps: now today, its own time another day, `at` when given', [
  D.takenAtFor({ date: '2026-10-16', time: '08:00' }, undefined, '2026-10-16'),
  D.takenAtFor({ date: '2026-10-15', time: '08:00' }, undefined, '2026-10-16'),
  D.takenAtFor({ date: '2026-10-16', time: '08:00' }, '07:45', '2026-10-16')], [null, iso('2026-10-15', '08:00'), iso('2026-10-16', '07:45')])
check('Take all due takes only due doses', D.dueDoses(D.dosesOn([S({})], '2026-10-16', NONE, at('2026-10-16', '12:00'))).map(d => d.time), ['08:00'])

console.log('the schedule popup\'s form')
const fresh = F.newScheduleForm('2026-10-16', 'Kreatin')
check('a new one: one dose at 08:00, every day from today, reminders every hour until 22:00 (decision 10)',
  [fresh.times, fresh.repeat.recurrence, fresh.start, fresh.remind, fresh.every, fresh.until], [['08:00'], 'daily', '2026-10-16', 'until_taken', 60, '22:00'])
check('it can\'t be saved without a dose', F.scheduleProblem(fresh), null)
const row = F.scheduleRowFromForm({ ...fresh, amount: '5', unit: 'g' })
check('its row: every day (weekly, all seven), from today, no end', [row.days_of_week, row.repeat_kind, row.effective_from, row.ends_on, row.dose_amount, row.remind_until],
  [[0, 1, 2, 3, 4, 5, 6], 'weekly', '2026-10-16', null, 5, '22:00'])
check('"after N days" is the start + N − 1 (a loading phase: 7 days)', F.scheduleRowFromForm({ ...fresh, ends: 'days', endDays: '7' }).ends_on, '2026-10-22')
check('problems: no name, no dose, an end before the start, a pause end before its start', [
  F.scheduleProblem({ ...fresh, title: ' ' }), F.scheduleProblem({ ...fresh, amount: '0' }),
  F.scheduleProblem({ ...fresh, ends: 'date', endDate: '2026-10-15' }), F.scheduleProblem({ ...fresh, pausedFrom: '2026-10-20', pausedUntil: '2026-10-19' })],
  ['Give it a name', 'Give the dose (more than 0).', 'The last day is on or after the first.', 'The pause ends on or after it starts.'])
check('Weekly with no day is refused (the planner\'s own check)', F.scheduleProblem({ ...fresh, repeat: { ...fresh.repeat, recurrence: 'weekly', weeklyDays: [] } }), 'Pick at least one day.')
const saved = S({ times: ['20:00:00', '08:00:00'], days_of_week: [1, 3, 5], ends_on: '2026-12-31', notes: 'with water', stock_amount: 500, remind_until: '21:30:00' })
const back = F.scheduleRowFromForm(F.scheduleToForm(saved))
check('a saved schedule opens and saves back unchanged', [back.times, back.days_of_week, back.repeat_kind, back.ends_on, back.notes, back.stock_amount, back.remind_until, back.effective_from],
  [['08:00', '20:00'], [1, 3, 5], 'weekly', '2026-12-31', 'with water', 500, '21:30', '2026-10-01'])
check('a recipe\'s dose is in portions; a food\'s macros come from the food', [
  F.scheduleRowFromForm({ ...fresh, source: { kind: 'recipe', id: 'r' }, unit: 'g', calories: '120' }).dose_unit,
  F.scheduleRowFromForm({ ...fresh, source: { kind: 'food', id: 'f' }, calories: '120' }).calories,
  F.scheduleRowFromForm({ ...fresh, calories: '12' }).calories], ['serving', 0, 12])
check('"+ time": 08:00 → 20:00, then 21:00', [F.nextTime(['08:00']), F.nextTime(['08:00', '20:00']), F.nextTime([])], ['20:00', '21:00', '08:00'])

console.log('the reminder push and its link')
const r1 = P.supplementReminder([{ schedule_id: 's1', title: 'Kreatin', dose_label: '5 g', dose_date: '2026-10-16', dose_time: '08:00:00' }])
check('one dose: "Kreatin 5 g not taken yet (08:00)", opening its sheet; the day\'s tag (the newest reminder replaces the last and alerts again — 09.12.2026: one tag a day)', [r1.title, r1.url, r1.tag, r1.renotify],
  ['💊 Kreatin 5 g not taken yet (08:00)', '#/recipes?dose=s1&day=2026-10-16&at=08%3A00', 'supplements:2026-10-16', true])
const r2 = P.supplementReminder([
  { schedule_id: 's1', title: 'Kreatin', dose_label: '5 g', dose_date: '2026-10-16', dose_time: '08:00:00' },
  { schedule_id: 's2', title: 'Omega-3', dose_label: '2 capsules', dose_date: '2026-10-16', dose_time: '09:00:00' }])
check('several: one notification listing them, opening the day\'s doses, with the same day\'s tag (never stacked beside a single dose\'s)', [r2.title, r2.body, r2.url, r2.tag, r1.tag === r2.tag],
  ['💊 2 supplements not taken yet', 'Kreatin 5 g (08:00) · Omega-3 2 capsules (09:00)', '#/recipes?dose=due&day=2026-10-16', 'supplements:2026-10-16', true])
check('none: no push', P.supplementReminder([]), null)
// Review, 14.12.2026: the day keeps one tag (per-dose tags stacked duplicate pushes), so a newer push replaces the last —
// it lists every dose an earlier push named that is still open, never only the ones due now.
const kre = { schedule_id: 's1', title: 'Kreatin', dose_label: '5 g', dose_date: '2026-10-16', dose_time: '08:00:00' }
const om = { schedule_id: 's2', title: 'Omega-3', dose_label: '2 capsules', dose_date: '2026-10-16', dose_time: '09:00:00' }
const r3 = P.supplementReminder([om], [kre])
check('a newer push lists the earlier, still open dose too (a newer push never hides an unseen dose), in time order, opening the day\'s doses',
  [r3.title, r3.body, r3.url, r3.tag], ['💊 2 supplements not taken yet', 'Kreatin 5 g (08:00) · Omega-3 2 capsules (09:00)', '#/recipes?dose=due&day=2026-10-16', 'supplements:2026-10-16'])
check('…each dose once (a dose due now and also reminded before is named once), only the push\'s own day, and no push from earlier doses alone',
  [P.supplementReminder([om], [om, kre, { ...kre, dose_date: '2026-10-15' }]).body, P.supplementReminder([om], [{ ...kre, dose_date: '2026-10-15' }]).title,
    P.supplementReminder([], [kre])], ['Kreatin 5 g (08:00) · Omega-3 2 capsules (09:00)', '💊 Omega-3 2 capsules not taken yet (09:00)', null])
const parse = u => P.parseDoseLink(new URLSearchParams(u.split('?')[1]))
check('the card reads both links back', [parse(r1.url), parse(r2.url)], [{ date: '2026-10-16', scheduleId: 's1', time: '08:00' }, { date: '2026-10-16', scheduleId: null, time: null }])
check('not a dose link: null', [P.parseDoseLink(new URLSearchParams('tab=today')), P.parseDoseLink(new URLSearchParams('dose=s1&day=16.10.2026'))], [null, null])
const block = s => (s.match(/\/\/ <supplement-reminders>\n([\s\S]*?)\/\/ <\/supplement-reminders>/) || [])[1]
const pushSend = read('supabase/functions/push-send/index.ts')
check('push-send carries supplementReminder.ts\'s block verbatim', !!block(pushSend) && block(pushSend) === block(read('src/features/supplements/supplementReminder.ts')), true)
check('push-send: the supplements trigger claims, makes each dose a notice first (217), sends one push, and only for the cron',
  [/body\.trigger === 'supplements'/.test(pushSend), /const userId = viaCron \? Deno\.env\.get\('HEVY_USER_ID'\) \?\? null : null/.test(pushSend),
    /rpc\('supplement_reminders_claim'/.test(pushSend), /rpc\('notify_supplement_due'/.test(pushSend), /res = await sendToAll\(userId, msg, \(\) => dosesReopened\(userId, doses, stamp\)\)/.test(pushSend)], [true, true, true, true, true])
check('push-send: the push names the day\'s earlier reminded doses still open (supplement_doses: not taken, skipped or snoozed; stamped before this run)',
  [/supplementReminder\(doses, await earlierOpenDoses\(userId, doses\[0\]\.dose_date, stamp\)\)/.test(pushSend), /rpc\('supplement_doses', \{ p_user: userId, p_from: day, p_to: day, p_now: stamp \}\)/.test(pushSend),
    /d\.status !== 'taken' && d\.status !== 'skipped'/.test(pushSend), /Date\.parse\(d\.last_reminded_at\) < now/.test(pushSend), /Date\.parse\(d\.snoozed_until\) > now/.test(pushSend)],
  [true, true, true, true, true])
// Read from either shape of the push (the declarative `notification`, or the fields at the top — verify-push-format
// runs both through the worker).
check('push-sw passes the payload\'s tag and renotify on (a newer reminder replaces the last and still alerts)',
  [/const tag = typeof p\.tag === 'string' && p\.tag \? p\.tag : 'lascis'/.test(read('public/push-sw.js')) && /\n\s+tag,\n/.test(read('public/push-sw.js')),
    /renotify: d\.renotify === true/.test(read('public/push-sw.js')) && /renotify: n\.renotify === true/.test(read('public/push-sw.js')) && /\n\s+renotify: p\.renotify,\n/.test(read('public/push-sw.js')), r2.renotify], [true, true, true])

console.log('phone-gateway and the popups')
const gw = read('supabase/functions/phone-gateway/index.ts')
const logCase = (gw.match(/case 'log_supplement': \{[\s\S]*?\n {6}\}/) || [''])[0]
check('log_supplement takes today\'s matching dose first (supplement_dose_for_log → supplement_take), else the plain line',
  [/rpc\('supplement_dose_for_log'/.test(logCase), /rpc\('supplement_take'/.test(logCase), /p_user_id: userId/.test(logCase), /insertFoodLog\(userId/.test(logCase),
    logCase.indexOf("rpc('supplement_take'") < logCase.indexOf('insertFoodLog(')], [true, true, true, true, true])
const reg = read('src/shared/modals/registry.ts')
check('both popups are entity modal kinds', ['supplement-schedule', 'supplement-dose'].map(k => reg.includes(`'${k}': L('${k}'`)), [true, true])

// The REAL push-send handler (TypeScript stripped) on the cron's supplements
// trigger, with an in-memory supplement_dose_state, a claim that stamps like
// 160's supplement_reminders_claim, and a scripted web-push. Audit 28.10.2026:
// the claim stamps before the send, and a run that reached no device lost a
// 'once' reminder for good — such a run now puts its stamps back.
async function reminderRuns() {
  console.log('push-send: a reminder that reached no device is claimed again next run')
  const OWNER = 'owner', SECRET = 'cron-secret-123456'
  let state, subs, sendImpl, claims, notices, reopens, reopenError, channel = 'push_now', dayDoses = []
  // The claim hands out today's doses (Oslo), and push-send reads their state from yesterday on.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
  const due = [{ schedule_id: 's1', title: 'Kreatin', dose_label: '5 g', dose_date: today, dose_time: '08:00:00' }]
  const db = {
    from: (table) => {
      const filters = []
      let vals = null
      const q = {
        select: () => q,
        update: (v) => { vals = v; return q },
        delete: () => q,
        eq: (c, v) => (filters.push(r => String(r[c]) === String(v)), q),
        gte: (c, v) => (filters.push(r => String(r[c]) >= String(v)), q),
        maybeSingle: () => q,
        then: (res) => {
          if (table !== 'supplement_dose_state') return res({ data: [], error: null })
          const hit = state.filter(r => filters.every(f => f(r)))
          if (vals) for (const r of hit) Object.assign(r, vals)
          return res({ data: hit.map(r => ({ ...r })), error: null })
        },
      }
      return q
    },
    rpc: async (name, args) => {
      if (name === 'push_live_subscriptions') return subs === 'error' ? { data: null, error: { code: '42883', message: 'boom' } } : { data: subs, error: null }
      // 217: each claimed dose becomes a supplement_due notice; the answer is the kind's channel.
      if (name === 'notify_supplement_due') { notices.push(args); return { data: channel, error: null } }
      // 223: after a dose push a device took, each dose's notice is re-opened (unread again while the dose is open).
      if (name === 'notify_supplement_reopen') { reopens.push(args); return reopenError ? { data: null, error: reopenError } : { data: true, error: null } }
      // 160: the day's doses with their state (the push lists the earlier reminded ones still open, review 14.12.2026).
      if (name === 'supplement_doses') return { data: dayDoses.map(d => ({ ...d, dose_date: args.p_from })), error: null }
      if (name !== 'supplement_reminders_claim') return { data: null, error: { message: 'unexpected rpc' } }
      claims.push(args)
      for (const d of due) {
        const row = state.find(r => r.schedule_id === d.schedule_id && r.dose_date === d.dose_date && r.dose_time === d.dose_time)
        if (row) { row.last_reminded_at = args.p_now; row.reminders_sent++ }
        else state.push({ user_id: args.p_user, schedule_id: d.schedule_id, dose_date: d.dose_date, dose_time: d.dose_time, last_reminded_at: args.p_now, reminders_sent: 1 })
      }
      return { data: due, error: null }
    },
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  }
  const src = read('supabase/functions/push-send/index.ts').replace(/^import .*$/gm, '').replace(/^export /gm, '')
  const code = require('sucrase').transform(src, { transforms: ['typescript'] }).code
  const env = { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k', VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', PUSH_CRON_SECRET: SECRET, HEVY_USER_ID: OWNER }
  let handler
  const webpush = { setVapidDetails: () => {}, sendNotification: (...a) => sendImpl(...a) }
  new Function('Deno', 'createClient', 'webpush', code)({ env: { get: k => env[k] }, serve: f => { handler = f } }, () => db, webpush)
  const run = async (setup) => {
    state = setup.state; subs = setup.subs; sendImpl = setup.send; claims = []; pushed.length = 0; notices = []; reopens = []; reopenError = setup.reopenError ?? null; channel = setup.channel ?? 'push_now'; dayDoses = setup.dayDoses ?? []
    const res = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': SECRET }, body: JSON.stringify({ trigger: 'supplements' }) }))
    return { status: res.status, body: await res.json(), row: state.find(r => r.schedule_id === 's1'), stamp: claims[0]?.p_now, notices: [...notices], reopens: [...reopens], pushed: [...pushed] }
  }
  const phone = [{ id: 'p1', endpoint: 'https://web.push.apple.com/abc', p256dh: 'x', auth: 'y' }]
  const failing = async () => { throw Object.assign(new Error('push service 503'), { statusCode: 503 }) }
  const pushed = []
  const ok = async (_sub, payload) => { pushed.push(JSON.parse(payload)); return { statusCode: 201 } }

  // Review, 14.12.2026: one tag a day, so this push replaces the last one — the doses that one named and still open are
  // listed again; a taken, skipped or snoozed one, one not reminded yet, or this run's own (stamped now) are not.
  // An hour ago, whatever the clock says: a fixed 06:00 was still ahead from 23:00 to 06:00 UTC, and the check failed every night.
  const EARLY = new Date(Date.now() - 3_600_000).toISOString()
  const dose = (id, title, time, o = {}) => ({ schedule_id: id, title, dose_label: '1 tablet', dose_time: time, status: 'due', last_reminded_at: EARLY, snoozed_until: null, ...o })
  let r = await run({ state: [], subs: phone, send: ok, dayDoses: [
    dose('s0', 'Vitamin D', '07:00:00'), dose('s9', 'Zinc', '07:30:00', { status: 'taken' }), dose('s8', 'Iron', '07:45:00', { status: 'skipped' }),
    dose('s7', 'Magnesium', '07:50:00', { snoozed_until: '2999-01-01T00:00:00Z' }), dose('s6', 'B12', '07:55:00', { last_reminded_at: null }),
    dose('s5', 'Vitamin <b>C</b>\u202e', '06:30:00'), dose('s1', 'Kreatin', '08:00:00')] })
  check('the newer push lists the day\'s earlier reminded doses still open, in time order, cleaned — never a taken, skipped, snoozed or not yet reminded one; this run\'s own once',
    [r.pushed[0]?.title, r.pushed[0]?.body, r.pushed[0]?.tag, r.pushed[0]?.url, r.reopens.map(a => a.p_schedule)],
    ['💊 3 supplements not taken yet', 'Vitamin <b>C</b> 1 tablet (06:30) · Vitamin D 1 tablet (07:00) · Kreatin 5 g (08:00)', `supplements:${today}`, `#/recipes?dose=due&day=${today}`, ['s1']])
  r = await run({ state: [], subs: phone, send: ok })
  check('delivered: the claim\'s stamp stays (sent 1, reminders_sent 1)', [r.body.sent, r.row?.reminders_sent, r.row?.last_reminded_at === r.stamp && !!r.stamp], [1, 1, true])
  check('217: the dose became a notice first (its schedule, day and HH:MM, the run\'s stamp), and Now pushed it',
    [r.notices.length, r.notices[0]?.p_schedule, r.notices[0]?.p_date, r.notices[0]?.p_time, r.notices[0]?.p_now === r.stamp], [1, 's1', today, '08:00', true])
  let pushes = 0
  r = await run({ state: [], subs: phone, send: async () => { pushes++; return { statusCode: 201 } }, channel: 'in_app' })
  check('217: a dose whose channel is In app (or Morning, Weekly) is a notice and no push here', [r.notices.length, pushes, r.body.sent], [1, 0, 0])
  check('223: the push a device took re-opens its dose\'s notice, once, after it went (schedule, day, HH:MM, the run\'s stamp)',
    [(await run({ state: [], subs: phone, send: ok })).reopens.map(a => [a.p_user, a.p_schedule, a.p_date, a.p_time, !!a.p_now])], [[[OWNER, 's1', today, '08:00', true]]])
  r = await run({ state: [], subs: phone, send: ok, channel: 'settled' })
  check('223: a dose the database answers "settled" (taken before its notice existed) is not pushed, nor re-opened', [r.body.sent, r.reopens.length], [0, 0])
  const errors = []
  const quiet = console.error
  console.error = (...a) => errors.push(a.join(' '))
  r = await run({ state: [], subs: phone, send: ok, reopenError: { code: 'P0001', message: 'private detail' } })
  console.error = quiet
  check('…a re-open that fails is logged by its error code only; the push still counts as sent', [r.body.sent, errors.some(e => /notify_supplement_reopen failed \(P0001\)/.test(e)), errors.join(' ').includes('private detail')], [1, true, false])
  r = await run({ state: [], subs: phone, send: failing })
  check('the push service fails: a first reminder is unstamped (claimed again next run), and nothing is re-opened', [r.body.sent, r.row?.last_reminded_at, r.row?.reminders_sent, r.reopens.length], [0, null, 0, 0])
  r = await run({ state: [], subs: [], send: ok })
  check('no live device at all: the claim stays (09.12.2026: before, the same reminder could be claimed again every 15 minutes; the notice is in the bell), nothing is re-opened',
    [r.body.sent, r.row?.last_reminded_at === r.stamp && !!r.stamp, r.row?.reminders_sent, r.reopens.length, r.status], [0, true, 1, 0, 200])
  let tried = 0
  r = await run({ state: [], subs: 'error', send: async () => { tried++; return { statusCode: 201 } } })
  check('the devices can\'t be read (09.12.2026: fails closed, never silent): nothing is sent, the reminder is unstamped, and the run answers 503',
    [tried, r.row?.last_reminded_at, r.status, r.body.ok, r.reopens.length], [0, null, 503, false, 0])
  const T0 = `${today}T07:00:00.000Z`
  r = await run({ state: [{ user_id: OWNER, schedule_id: 's1', dose_date: today, dose_time: '08:00:00', last_reminded_at: T0, reminders_sent: 2 }], subs: phone, send: failing })
  check('until_taken: a failed repeat puts the previous stamp and count back', [r.row?.last_reminded_at, r.row?.reminders_sent], [T0, 2])
  const LATER = `${today}T08:15:00.000Z`
  r = await run({ state: [], subs: phone, send: async () => { state[0].last_reminded_at = LATER; state[0].reminders_sent = 2; return failing() } })
  check('a stamp written after this run\'s own is left alone', [r.row?.last_reminded_at, r.row?.reminders_sent], [LATER, 2])
}

console.log('A taken dose\'s line never joins or moves with a dish')
const N = require('../src/features/daily/api/dayNutritionApi')
const G = require('../src/features/recipes/api/mealGroupApi')
{
  const line = (id, o) => N.unifiedToMeal({ id, meal_slot: 'supplement', status: 'eaten', recipe_id: null, library_ingredient_id: null, custom_title: id,
    quantity: null, unit: null, calories: 200, protein_g: 20, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0, recipe: null, ingredient: null,
    meal_group_id: null, meal_group_title: null, supplement_schedule_id: null, ...o }, '2026-10-28')
  const meals = [line('Kreatin', { supplement_schedule_id: 's1', quantity: 5, unit: 'g', calories: 0, protein_g: 0 }), line('Protein bar'), line('Shake', { status: 'planned' }), line('Toast', { meal_slot: 'breakfast' })]
  check('Edit entry\'s "In" offers the slot\'s eaten lines, never a taken dose\'s line', N.joinableMeals(meals, 'supplement').map(m => m.id), ['Protein bar'])
}
;(async () => {
  const rows = [
    { id: 'D', date: '2026-10-28', meal_slot: 'supplement', meal_group_id: 'G', meal_group_title: null, supplement_schedule_id: 's1' },
    { id: 'P', date: '2026-10-28', meal_slot: 'supplement', meal_group_id: 'G', meal_group_title: null, supplement_schedule_id: null },
    { id: 'S', date: '2026-10-28', meal_slot: 'supplement', meal_group_id: 'G', meal_group_title: null, supplement_schedule_id: null },
  ]
  const updates = () => queries.filter(q => q.ops.some(o => o[0] === 'update'))
  const idsOf = q => (q.ops.find(o => o[0] === 'in') ?? [])[2]
  answer = (table, ops) => (ops.some(o => o[0] === 'update') ? { error: null } : { data: rows, error: null })
  queries.length = 0
  const before = await G.moveMealGroup('G', { date: '2026-10-29', slot: 'snack' })
  check('a dish\'s move moves its other rows, not the dose line', [updates().length, idsOf(updates()[0]), updates()[0].ops.find(o => o[0] === 'update')[1]],
    [1, ['P', 'S'], { date: '2026-10-29', meal_slot: 'snack' }])
  check('…and its Undo puts back only what moved', before.map(r => r.id), ['P', 'S'])
  // Before 160 the column is missing: no row is a dose, the whole dish moves.
  const pre160 = rows.map(({ supplement_schedule_id, ...r }) => r)
  answer = (table, ops) => ops.some(o => o[0] === 'update') ? { error: null }
    : String(ops.find(o => o[0] === 'select')[1]).includes('supplement_schedule_id') ? { data: null, error: { code: '42703', message: 'column food_log_entries.supplement_schedule_id does not exist' } }
    : { data: pre160, error: null }
  queries.length = 0
  await G.moveMealGroup('G', { date: '2026-10-29', slot: 'snack' })
  check('before 160 the dish moves whole (retried without the column)', idsOf(updates()[0]), ['D', 'P', 'S'])
  answer = (table, ops) => ops.some(o => o[0] === 'insert') ? { data: [{ id: 'n1' }, { id: 'n2' }], error: null } : { data: rows.map(r => ({ ...r, custom_title: r.id, ingredient: null, recipe: null })), error: null }
  const dish = await G.fetchMealGroupRows('G')
  check('Edit meal\'s basket (and Copy to) leaves the dose line out', dish.map(r => r.id), ['P', 'S'])
  queries.length = 0
  await G.copyMealGroup('G', { date: '2026-10-29', slot: 'snack' })
  const ins = queries.find(q => q.ops.some(o => o[0] === 'insert'))
  check('Copy to copies the dish without the dose line', (ins?.ops.find(o => o[0] === 'insert')[1] ?? []).map(r => r.custom_title), ['P', 'S'])


  await reminderRuns().catch((e) => { failed++; console.log(`  ✗ crashed: ${e.stack}`) })
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.log(`  ✗ threw — ${e?.stack ?? e}`); process.exit(1) })
