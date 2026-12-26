#!/usr/bin/env node
/* Verification — important dates, Norwegian holidays on the days, and a subscription's next renewal (migration 254,
 * docs/features/dates.md), the app's side:
 *   1. dateRules: the next day (a 29.02 on 28.02), the years, the words, the order;
 *   2. dateDraft: what the popup refuses and what it saves, the gift idea's title;
 *   3. the holiday's line (norwayHolidays.holidayLine) and a renewal worked out from its cycle (nextRenewalDay);
 *   4. push-send run for real on a stand-in database: the morning push names a holiday the day before and on the day,
 *      not when switched off or on another day; its copies of the rules are current (sync-dates-shared --check);
 *   5. where the days show: one component on every way to a day, no task read or count touched (NEVER_HIDES).
 * The database's side, and that its day rules say the same days: verify-db-dates-deadlines.mjs.
 * Run: node scripts/verify-dates.cjs */
process.env.TZ = 'Europe/Oslo'
require('sucrase/register')
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const sucrase = require('sucrase')
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const R = require('../src/features/dates/dateRules')
const D = require('../src/features/dates/dateDraft')
const T = require('../src/features/dates/types')
const H = require('../src/features/shop/norwayHolidays')
const S = require('../src/features/settings/subscriptionRules')

let passed = 0, failed = 0
function eq(got, want, name) {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}\n      got  ${g}\n      want ${w}`) }
}

console.log('The next day')
const d = (day, month, year = null, over = {}) => ({ name: 'Ola Nordmann', kind: 'birthday', day, month, year, ...over })
eq(R.nextDay(d(31, 12), '2026-12-24'), '2026-12-31', 'later this year')
eq([R.nextDay(d(24, 12), '2026-12-24'), R.nextDay(d(23, 12), '2026-12-24')], ['2026-12-24', '2027-12-23'], 'today counts; yesterday is next year\'s')
eq(['2026-12-24', '2027-02-28', '2027-03-01', '2028-02-28', '2028-03-01'].map(x => R.nextDay(d(29, 2), x)), ['2027-02-28', '2027-02-28', '2028-02-29', '2028-02-29', '2029-02-28'], 'a 29.02 is kept on 28.02 in the other years')
eq([R.isRealDay(29, 2, null), R.isRealDay(29, 2, 2000), R.isRealDay(29, 2, 1900), R.isRealDay(31, 4, null), R.isRealDay(1, 13, null), R.isRealDay(0, 1, null)], [true, true, false, false, false, false], 'which days are real')
eq(R.comingUp([d(1, 1), d(24, 12, null, { name: 'Kari' }), d(24, 12, null, { name: 'Anne' }), d(20, 12)], '2026-12-24').map(x => [x.row.name, x.left]), [['Anne', 0], ['Kari', 0], ['Ola Nordmann', 8], ['Ola Nordmann', 361]], 'the page\'s order: what comes next first')
eq(R.datesOn([d(28, 2), d(29, 2, null, { name: 'Leap' }), d(1, 3)], '2027-02-28').map(x => x.name), ['Leap', 'Ola Nordmann'], 'a day\'s dates, the leap one with them')
eq(R.daysBetween('2027-03-27', '2027-03-29'), 2, 'days over the night the clocks change')

console.log('The years and the words')
const wed = (year) => d(5, 1, year, { kind: 'anniversary', name: 'Our wedding' })
eq([R.yearsWords(d(5, 1, 1987), '2027-01-05'), R.yearsWords(wed(2015), '2027-01-05'), R.yearsWords(wed(2026), '2027-01-05'), R.yearsWords(wed(null), '2027-01-05'), R.yearsWords(wed(2027), '2027-01-05')],
  ['Turns 40', '12 years', '1 year', null, null], 'the age or the years; none without a year or the first time')
eq([R.dateLine(d(5, 1, 1987), '2027-01-05'), R.dateLine(d(5, 1), '2027-01-05'), R.dateLine(d(5, 1, 1987, { name: 'Mum’s birthday' }), '2027-01-05'), R.dateLine(wed(2015), '2027-01-05'), R.dateLine(wed(null), '2027-01-05')],
  ['Ola Nordmann turns 40', 'Ola Nordmann’s birthday', 'Mum’s birthday', 'Our wedding · 12 years', 'Our wedding'], 'one line for a day')

console.log('The popup')
const draft = (over) => ({ ...D.draftOf(null), name: 'Ola', day: '29', month: '2', ...over })
eq(D.draftOf(null).remind, [0, 7], 'a new one reminds a week before and on the day')
eq([D.draftProblem(draft({ name: '  ' }), '2026-12-24'), D.draftProblem(draft({ day: '' }), '2026-12-24'), D.draftProblem(draft({ month: '' }), '2026-12-24')].map(p => p.field), ['name', 'day', 'month'], 'what is missing, first field first')
eq([draft({ day: '31', month: '4' }), draft({ year: '87' }), draft({ year: '2023' }), draft({ year: '2028' }), draft({ day: '1', year: '2028', kind: 'anniversary' }), draft({ year: '' }), draft({ year: '2000' })].map(x => D.draftProblem(x, '2026-12-24')?.text ?? null),
  ['Not a real day', 'Write the whole year', 'No 29.02 in 2023', 'That year is ahead', null, null, null], 'a day that is none, half a year, a 29.02 outside a leap year, a birthday ahead')
eq(D.draftInput(draft({ name: ' Ola ', year: '1992', remind: [7, 0, 7], note: ' ' })), { kind: 'birthday', name: 'Ola', day: 29, month: 2, year: 1992, remind_days: [0, 7], note: null }, 'what it saves')
eq(D.draftInput(D.draftOf({ kind: 'other', name: 'Name day', day: 1, month: 5, year: null, remind_days: [14, 3], note: 'x' })), { kind: 'other', name: 'Name day', day: 1, month: 5, year: null, remind_days: [3, 14], note: 'x' }, 'opened and saved: the same')
eq(D.giftPrefix(' Ola Nordmann '), 'Gift for Ola Nordmann: ', 'a gift idea names the person in its title')
{
  const sql = read('supabase/migrations/254_dates_and_deadlines.sql')
  eq([sql.match(/remind_days <@ array\[([\d, ]+)\]/)?.[1], Number(sql.match(/char_length\(name\) <= (\d+)/)?.[1]), Number(sql.match(/char_length\(note\) <= (\d+)/)?.[1])], [T.REMIND_DAYS.join(', '), T.NAME_MAX, T.NOTE_MAX], 'the choices and the lengths are the database\'s')
  const gift = read('src/features/dates/components/GiftIdea.tsx')
  eq([/useCreateShopItem\(\)/.test(gift), /input: \{ title: idea, list: 'wishlist' \}/.test(gift), /supabase|important_dates/.test(gift)], [true, true, false], 'a gift idea goes through the wishlist\'s own add, tied by its title only')
}

console.log('A public holiday, the day before and on the day')
eq(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-31', '2027-05-16', 'x'].map(x => H.holidayLine(x)),
  [null, 'Tomorrow is Christmas Day, most shops are closed', 'Today is Christmas Day and tomorrow is Boxing Day, most shops are closed', 'Today is Boxing Day, most shops are closed', null,
    'Tomorrow is New Year\'s Day, most shops are closed', 'Today is Whit Sunday and tomorrow is Constitution Day, most shops are closed', null], 'the brief\'s and the push\'s line; an ordinary Sunday is not named')
eq([H.holidayLine('2026-12-24', true), H.holidayLine('2026-12-25', true)], ['Tomorrow: Christmas Day · shops closed', 'Christmas Day, then Boxing Day · shops closed'], 'the short words beside a label')
eq([H.holidayShort('2027-05-17'), H.holidayShort('2027-05-18')], ['Constitution Day', null], 'its English name alone')

console.log('A subscription\'s next renewal')
eq([['2027-01-15', 'monthly'], ['2026-10-12', 'monthly'], ['2026-08-31', 'monthly'], ['2026-12-01', 'weekly'], ['2024-02-29', 'yearly'], ['2026-01-01', 'once'], [null, 'monthly']].map(([day, c]) => S.nextRenewalDay(day, c, '2027-02-01')),
  ['2027-02-15', '2027-02-12', '2027-02-28', '2027-02-02', '2027-02-28', null, null], 'worked out from the stored day and its cycle; none for one paid once')

;(async () => {
  console.log('The morning push (push-send, run on a stand-in database)')
  const code = sucrase.transform(read('supabase/functions/push-send/index.ts').replace(/^import .*$/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
  async function morning(at, lines = null) {
    const t = Date.parse(at)
    const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(t) } static now() { return t } }
    const recorded = []
    const chain = table => {
      const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? res => res({ data: [], count: 0, error: null })
        : k === 'maybeSingle' ? async () => ({ data: table === 'notification_morning_lines' ? lines : null, error: null }) : () => q) })
      return q
    }
    const db = { from: chain, rpc: async (name, args) => {
      if (name === 'notify_delivery') { recorded.push(args.p_lines); return { data: '77777777-7777-4777-8777-777777777777', error: null } }
      if (name === 'push_live_subscriptions') return { data: [{ id: 'p', endpoint: 'https://web.push.apple.com/x', p256dh: 'k', auth: 'a' }], error: null }
      return { data: [], error: null }
    } }
    const env = { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k', VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'p', PUSH_CRON_SECRET: 'cron-secret-123456', HEVY_USER_ID: 'o' }
    const sent = []
    let handler
    new Function('Deno', 'createClient', 'webpush', 'Date', 'console', code)({ env: { get: k => env[k] }, serve: f => { handler = f } }, () => db,
      { setVapidDetails: () => {}, sendNotification: async (_s, p) => { sent.push(JSON.parse(p)); return {} } }, FakeDate, { error: () => {}, log: () => {}, warn: () => {} })
    await handler(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': 'cron-secret-123456' }, body: JSON.stringify({ trigger: 'morning' }) }))
    return { body: sent[0]?.body ?? null, lines: recorded[0] ?? null }
  }
  eq((await morning('2026-12-24T07:00:00Z')).lines, ['🇳🇴 Tomorrow is Christmas Day, most shops are closed', 'no tasks planned today'], 'the day before: before the day\'s own lines, kept in its record')
  eq((await morning('2026-12-26T07:00:00Z')).body, '🇳🇴 Today is Boxing Day, most shops are closed · no tasks planned today', 'on the day')
  eq((await morning('2026-12-28T07:00:00Z')).lines, ['no tasks planned today'], 'an ordinary day has no such line')
  eq((await morning('2026-12-24T07:00:00Z', { tasks: true, training: true, supplements: true, holidays: false })).lines, ['no tasks planned today'], 'switched off in Settings: none')
  eq((await morning('2026-12-24T07:00:00Z', { tasks: false, training: true, supplements: true })).lines, ['🇳🇴 Tomorrow is Christmas Day, most shops are closed'], 'a row from before 254: the line is on, and the earlier choice still counts')
  let current = true
  try { execFileSync(process.execPath, [path.join(__dirname, 'sync-dates-shared.mjs'), '--check'], { stdio: 'ignore' }) } catch { current = false }
  eq(current, true, 'the functions\' copies of the rules are current (sync-dates-shared)')

  console.log('Where the days show')
  const agenda = read('src/features/daily/components/DayAgenda.tsx'), band = read('src/features/dates/components/DayDates.tsx')
  eq([(agenda.match(/<DayDates /g) || []).length, /useDayTasks|useTasksBy|supabase/.test(band), /DayDates|holiday|important/i.test(read('src/features/todo/taskRules.ts') + read('src/features/daily/dayItems.ts'))], [1, false, false],
    'the day\'s own list draws them once (Home, Personal and the Month\'s picked day all render it), and no task read or count knows them')
  eq(['src/features/daily/components/WeekStrip.tsx', 'src/features/home/components/HomeDayCard.tsx'].map(f => /holiday=\{holidayShort\}/.test(read(f))).concat(/const holiday\s+= holidayShort\(formatLocalDate\(day\)\)/.test(read('src/features/daily/components/MonthWidget.tsx'))),
    [true, true, true], 'a holiday\'s number is red on both week strips and in the month')
  const landing = read('src/features/notifications/hooks/useNoticeThingLanding.ts')
  eq([/isNoticeUuid\(id\)/.test(landing), /q\.has\('notice'\) \|\| q\.has\('notices'\)/.test(landing), ["useNoticeThingLanding('item'", "useNoticeThingLanding('date'", "useNoticeThingLanding('sub'"].map((c, i) => read(['src/features/shop/pages/ShopPage.tsx', 'src/features/dates/pages/DatesPage.tsx', 'src/features/settings/pages/SettingsPage.tsx'][i]).includes(c))],
    [true, true, [true, true, true]], 'a push lands on the thing\'s page, which opens it by a checked id')
  eq(/migration 254, which is not applied yet/.test(read('src/features/dates/api/datesApi.ts')) && /if \(isMissingTable\(error\)\) return \[\]/.test(read('src/features/dates/api/datesApi.ts')), true, 'a database without 254: no dates, and a save that says so')

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
