#!/usr/bin/env node
/* Verification — notifications (migrations 212, 217, 218, 221, 226, 248, 254, docs/features/notifications.md), the app's side — every push is a
 * notification row first (217: only push-send signs a Web Push, and only from rows): the registry's words
 * and addresses (notificationKinds.ts, copied verbatim into push-send), the check every row passes before it shows
 * (notificationsApi.noticeFromRow), the Claude key's end day (keyExpiry.ts, the same days verify-db-notifications
 * checks in SQL), the producers in the sync functions, push-send's notifications path, and one shared list for the
 * bell's drop-down and the page. The database side: verify-db-notifications.mjs.
 * Run: node scripts/verify-notifications.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const origLoad = Module._load
// One stand-in client, so a check can answer the api's reads (fetchUnreadCount, fetchNoticePage).
const fakeSupabase = {}
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: fakeSupabase }
  if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'u' }) }
  return origLoad.apply(this, arguments)
}
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const K = require('../src/features/notifications/notificationKinds.ts')
const A = require('../src/features/notifications/api/notificationsApi.ts')
const E = require('../src/features/notifications/keyExpiry.ts')

let ok = 0, bad = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) { ok++; console.log(`  ✓ ${name}`) } else { bad++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}

console.log('the registry')
const today = '2026-11-26'
const f = (kind, extra = {}) => ({ kind, service: null, due_on: null, subject: null, ...extra })
check('a sign-in that ends: the service, and when in plain words',
  [K.noticeTitle(f('sign_in_expiring', { service: 'psn', due_on: '2026-12-10' }), today), K.noticeTitle(f('sign_in_expiring', { service: 'psn', due_on: '2026-11-27' }), today),
    K.noticeTitle(f('sign_in_expiring', { service: 'psn', due_on: '2026-11-26' }), today)],
  ['PlayStation sign-in ends in 14 days', 'PlayStation sign-in ends tomorrow', 'PlayStation sign-in ends today'])
check('a passed end day says its date (DD.MM.YYYY)', K.noticeWhen(today, '2026-11-20'), 'on 20.11.2026')
check('the key and the failures', [K.noticeTitle(f('claude_key_expiring', { service: 'anthropic', due_on: '2026-12-03' }), today),
  K.noticeTitle(f('sign_in_failed', { service: 'icloud' }), today), K.noticeTitle(f('claude_key_rejected', { service: 'anthropic' }), today)],
  ['Claude API key ends in 7 days', 'Apple Calendar needs you to sign in again', 'Anthropic rejected the Claude API key'])
check('PlayStation refusing its sign-in says what to do and where (owner, 27.11.2026)',
  [K.noticeTitle(f('sign_in_failed', { service: 'psn' }), today), K.noticeDetail(f('sign_in_failed', { service: 'psn' })), K.noticeRoute({ kind: 'sign_in_failed' }),
    /PlayStation/.test(K.NOTICE_KINDS.find(k => k.kind === 'sign_in_failed').hint)],
  ['PlayStation needs you to sign in again', 'Connect it again in Settings → Subscriptions', '/settings?tab=subscriptions', true])
check('the second line: the thing\'s name, else what to do', [K.noticeDetail(f('follow_new_title', { subject: 'Dune' })), K.noticeDetail(f('sign_in_failed', { service: 'trakt' })),
  K.noticeDetail(f('claude_key_expiring', { due_on: '2026-12-03' }))],
  ['Dune', 'Connect it again in Settings → Subscriptions', 'Ends 03.12.2026 · make a new key in the Anthropic Console'])
const REPORT = '33333333-3333-4333-8333-333333333333'
check('each kind leads to a fixed address (never one from the row)', K.NOTICE_KINDS.map(k => [k.kind, K.noticeRoute({ kind: k.kind, due_on: '2026-12-02', link_id: REPORT })]),
  [['sign_in_failed', '/settings?tab=subscriptions'], ['sign_in_expiring', '/settings?tab=subscriptions'], ['connection_stopped', '/settings?tab=subscriptions'],
    ['icloud_series_new', '/settings?tab=calendar'], ['icloud_held', '/settings?tab=calendar'], ['icloud_import_changed', '/settings?tab=calendar'], ['claude_key_rejected', '/settings?tab=subscriptions'],
    ['claude_key_expiring', '/settings?tab=subscriptions'], ['weekly_report_ready', `/home?report=${REPORT}`], ['weekly_report_failed', '/developer?tab=ai&view=learn&learn=batches'],
    ['day_story_ready', '/daily?date=2026-12-02&view=diary'], ['ai_rolled_back', '/developer?tab=ai&view=learned&mem=tuning'], ['supplement_due', '/recipes?dose=due&day=2026-12-02'], ['shop_bought_draft', '/shop'],
    ['important_date', `/dates?date=${REPORT}`], ['subscription_renews', `/settings?tab=subscriptions&sub=${REPORT}`],
    ['return_ends', `/shop?view=owned&item=${REPORT}`], ['warranty_ends', `/shop?view=owned&item=${REPORT}`],
    ['release_reminder', '/notifications'], ['follow_new_title', '/notifications'], ['follow_trailer', '/notifications'],
    ['season_announced', '/notifications'], ['season_premiere', '/notifications'], ['cinema_date', '/notifications'], ['title_trailer', '/notifications'],
    ['streaming_arrival', '/notifications'], ['digital_release', '/notifications'], ['morning_summary', '/home'],
    ['weekly_digest', '/notifications'], ['wish_period_start', '/wishes']])
check('noticeRoute reads only the kind, a day, the report\'s uuid, a repeating iPhone event\'s uuid and a watched connection\'s code (248) — each checked again: anything else falls back to the fixed page (21.12.2026: no TMDB id or type any more)',
  [/export function noticeRoute\(n: Pick<NoticeFacts, 'kind' \| 'due_on' \| 'link_id' \| 'link_kind'> & \{ service\?: NoticeService \| null \}\)/.test(read('src/features/notifications/notificationKinds.ts')),
    K.noticeRoute({ kind: 'weekly_report_ready', link_id: 'https://evil.example/x' }), K.noticeRoute({ kind: 'weekly_report_ready', link_id: `${REPORT}&next=//evil.example` }),
    K.noticeRoute({ kind: 'supplement_due', due_on: '2026-12-02&x=1' }), K.noticeRoute({ kind: 'sign_in_failed', link_id: REPORT, due_on: '2026-12-02' })],
  [true, '/home', '/home', '/recipes', '/settings?tab=subscriptions'])
const one = K.noticePush([f('sign_in_failed', { service: 'strava' })], 'now', today)
check('one notice: its own push, to its own page', one, { title: '🔔 Strava needs you to sign in again', body: 'Connect it again in Settings → Subscriptions', url: '#/settings?tab=subscriptions', tag: 'notifications' })
const many = K.noticePush([f('follow_new_title', { subject: 'A' }), f('follow_trailer', { subject: 'B' }), f('sign_in_failed', { service: 'google' }),
  f('shop_bought_draft', { subject: 'C' }), f('follow_new_title', { subject: 'D' })], 'weekly', today)
check('several: one push with the first four and a count, to the Notifications page (no ids: each stays unread until opened), the day\'s digest tag', [many.title, many.url, many.tag, /\+1 more$/.test(many.body)],
  ['🔔 This week: 5 notifications', '#/notifications', `digest:${today}`, true])
check('none: no push', K.noticePush([], 'now', today), null)
check('the morning line: two titles and a count, or nothing', [K.noticeMorningLine([], today), K.noticeMorningLine([f('sign_in_failed', { service: 'trakt' }), f('claude_key_rejected'), f('follow_trailer')], today)],
  ['', ' · 🔔 Trakt needs you to sign in again, Anthropic rejected the Claude API key +1'])
// 248 (owner, 24.12.2026: "In the app plus one push to my phone"): a connection that stopped, in the morning push's one line.
const stop = (service, due_on = '2026-11-21') => f('connection_stopped', { service, due_on, id: REPORT })
check('a stopped connection: its name, the day it last worked, what to do, its own card',
  [K.noticeTitle(stop('apple_health'), today), K.noticeDetail(stop('apple_health')), K.noticeRoute(stop('apple_health')), K.noticeTitle(stop('shop_prices'), today), K.noticeTitle(stop('google', null), today)],
  ['Apple Health has sent nothing since 21.11.2026', 'Open Health Auto Export on the iPhone', '/settings?tab=subscriptions&card=apple_health', 'Shop prices have not been read since 21.11.2026', 'Google Tasks has not fully synced for a while'])
check('a stop of anything not watched keeps plain words and the page itself (never a code from a row in the address)',
  [K.noticeTitle(stop('constructor'), today), K.noticeRoute(stop('constructor')), K.noticeRoute(stop('google&next=//evil.example')), K.noticeRoute(stop('psn'))],
  ['A connection has not worked since 21.11.2026', '/settings?tab=subscriptions', '/settings?tab=subscriptions', '/settings?tab=subscriptions'])
check('a sync of which a part can fail never says that nothing syncs: true for the whole and for a part',
  ['google', 'icloud', 'trakt'].map(s => K.noticeTitle(stop(s), today)), ['Google Tasks', 'Apple Calendar', 'Trakt'].map(n => `${n} has not fully synced since 21.11.2026`))
// 254: deadlines and important dates.
const due = (kind, due_on, extra = {}) => f(kind, { due_on, subject: 'Netflix', link_id: REPORT, ...extra })
check('a deadline: what ends and when, the thing after it (a phone cuts a line at its end); its last day under it',
  [K.noticeTitle(due('return_ends', '2026-11-29', { subject: 'Camera' }), today), K.noticeTitle(due('return_ends', today, { subject: 'Camera' }), today), K.noticeDetail(due('return_ends', today)),
    K.noticeTitle(due('warranty_ends', '2026-12-26', { subject: 'Kettle', extra: 'complaint' }), today), K.noticeTitle(due('warranty_ends', '2026-12-26', { subject: 'Kettle', extra: 'extra' }), today),
    K.noticeTitle(due('return_ends', '2026-11-20', { subject: null }), today)],
  ['Return period ends in 3 days: Camera', 'Return period ends today: Camera', 'Last day 26.11.2026', 'Complaint right ends in 30 days: Kettle', 'Extra warranty ends in 30 days: Kettle',
    'Return period ended on 20.11.2026: a thing no longer on the list'])
check('a renewal: its name and when, then the day, the plan and the price',
  [K.noticeTitle(due('subscription_renews', '2026-11-29'), today), K.noticeTitle(due('subscription_renews', '2026-11-20'), today), K.noticeDetail(due('subscription_renews', '2026-11-29', { extra: 'Standard · 129 NOK' })), K.noticeDetail(due('subscription_renews', '2026-11-29'))],
  ['Netflix renews in 3 days', 'Netflix renewed on 20.11.2026', '29.11.2026 · Standard · 129 NOK', '29.11.2026'])
const day = (subject, extra, due_on = '2026-12-03') => due('important_date', due_on, { subject, extra })
check('an important date: a birthday says so once, the years it is, no code from a row as it came',
  [K.noticeTitle(day('Ola Nordmann', 'birthday:40'), today), K.noticeDetail(day('Ola Nordmann', 'birthday:40')), K.noticeTitle(day('Mum’s birthday', 'birthday', today), today), K.noticeTitle(day('Our wedding', 'anniversary:1'), today),
    K.noticeDetail(day('Our wedding', 'anniversary:1')), K.noticeDetail(day('Name day', 'other')), K.noticeDetail(day('X', 'birthday:40<script>')), K.noticeTitle(day(null, null), today)],
  ['Ola Nordmann’s birthday in 7 days', 'Turns 40 · 03.12.2026', 'Mum’s birthday today', 'Our wedding in 7 days', '1 year · 03.12.2026', '03.12.2026', '03.12.2026', 'An important date in 7 days'])
check('their addresses carry the thing\'s uuid only', ['important_date', 'subscription_renews', 'return_ends', 'warranty_ends'].map(k => K.noticeRoute({ kind: k, link_id: `${REPORT}&next=//evil.example` })),
  ['/dates', '/settings?tab=subscriptions', '/shop?view=owned', '/shop?view=owned'])
const psnEnds = f('sign_in_expiring', { service: 'psn', due_on: today })
check('the morning push: stopped connections have a line of their own (one that says how many), the other notices keep theirs',
  [K.noticeStopLine([psnEnds, stop('trakt')], today), K.noticeStopLine([psnEnds, stop('google'), stop('trakt'), stop('apple_health'), stop('kobo'), stop('odin')], today), K.noticeStopLine([psnEnds], today),
    K.noticeMorningLine([psnEnds, stop('trakt')], today), K.noticeMorningLine([stop('trakt')], today)],
  ['🔔 Trakt has not fully synced since 21.11.2026', '🔔 5 connections need a look: Google Tasks, Trakt, Apple Health +2', '', ' · 🔔 PlayStation sign-in ends today', ''])
check('the owner chose Now: one push for several, naming how many and which; one alone opens its card; among others, one line of the push and of the digest',
  [K.noticePush([stop('google'), stop('trakt')], 'now', today), K.noticePush([stop('odin')], 'now', today).url,
    K.noticePush([f('sign_in_failed', { service: 'strava' }), stop('google'), stop('trakt')], 'now', today).body, K.noticePushLines([stop('google'), stop('trakt'), stop('kobo'), stop('odin'), stop('tmdb')], today)],
  [{ title: '🔔 2 notifications', body: '2 connections need a look: Google Tasks, Trakt', url: '#/notifications', tag: `notices:${REPORT}` }, `#/settings?tab=subscriptions&card=odin&notice=${REPORT}`,
    '2 connections need a look: Google Tasks, Trakt · Strava needs you to sign in again', ['5 connections need a look: Google Tasks, Trakt, Kobo +2']])
check('a name in a push: printable only (no control, bidi or line-break characters), spaces folded, at most 60',
  [K.noticePushSubject('Dune\u202E\u0007\nPart\u2028Two\u200F'), K.noticePushSubject('x'.repeat(80)).length, K.noticePushSubject('x'.repeat(80)).endsWith('…'),
    K.noticePushSubject('\u202E\u0000 '), K.noticePushSubject(null), K.noticePushSubject('Jernbanetorget 🎬')],
  ['Dune Part Two', 60, true, null, null, 'Jernbanetorget 🎬'])
check('every kind has a channel the database knows', K.NOTICE_KINDS.every(k => K.isNoticeChannel(k.defaultChannel)), true)

console.log('every row is checked before it shows')
const row = { id: '11111111-1111-1111-1111-111111111111', kind: 'follow_new_title', link_kind: 'media_follow_event', link_id: '22222222-2222-2222-2222-222222222222',
  service: null, due_on: null, created_at: '2026-11-26T08:00:00Z', read_at: null, acted_at: null, subject: 'Dune', subject_tmdb: 693134 }
check('a good row shows', A.noticeFromRow(row)?.subject_tmdb, 693134)
check('an unknown kind, a service outside the list, a link without an id, a wrong day: left out',
  [A.noticeFromRow({ ...row, kind: 'phishing' }), A.noticeFromRow({ ...row, service: 'https://evil.example' }), A.noticeFromRow({ ...row, link_id: 'javascript:alert(1)' }),
    A.noticeFromRow({ ...row, due_on: '10.12.2026' }), A.noticeFromRow({ ...row, link_kind: 'url' })], [null, null, null, null, null])
check('a long name is cut, a TMDB id must be a whole number', [A.noticeFromRow({ ...row, subject: 'x'.repeat(500) })?.subject.length, A.noticeFromRow({ ...row, subject_tmdb: '1;drop' })?.subject_tmdb],
  [300, null])
check('a thing\'s name and the extra are printable only (no control, bidi, format or private characters), spaces folded, cut (noticePlain; guardian, 21.12.2026)',
  [A.noticeFromRow({ ...row, subject: 'Dune\u202E\u0007\n  Part\u2028Two\u200F\uE000' })?.subject, A.noticeFromRow({ ...row, subject_extra: 'Net\u202Eflix\r\n' })?.extra,
    A.noticeFromRow({ ...row, subject: '\u202E\u0000 ' })?.subject, A.noticeFromRow({ ...row, subject_extra: 'x'.repeat(200) })?.extra.length,
    A.noticeFromRow({ ...row, subject_extra: 'The app can’t follow this repeat yet' })?.extra],
  ['Dune Part Two', 'Netflix', null, 80, 'The app can’t follow this repeat yet'])
check('217: a poster is a TMDB path only (a URL, a scheme, a parent step or a query are left out); the media type is movie or tv',
  [A.noticeFromRow({ ...row, subject_poster: '/abc_D-1.jpg', subject_media: 'tv' })?.subject_poster, A.noticeFromRow({ ...row, subject_poster: 'https://evil.example/a.jpg' })?.subject_poster,
    A.noticeFromRow({ ...row, subject_poster: '//evil.example/a.jpg' })?.subject_poster, A.noticeFromRow({ ...row, subject_poster: '/../a.jpg' })?.subject_poster,
    A.noticeFromRow({ ...row, subject_poster: '/a.jpg?x=1' })?.subject_poster, A.noticeFromRow({ ...row, subject_poster: 'javascript:alert(1)' })?.subject_poster,
    A.noticeFromRow({ ...row, subject_media: 'tv' })?.subject_media, A.noticeFromRow({ ...row, subject_media: 'game' })?.subject_media],
  ['/abc_D-1.jpg', null, null, null, null, null, 'tv', null])
check('217: the new link kinds show; an unknown one is left out',
  [A.noticeFromRow({ ...row, kind: 'release_reminder', link_kind: 'media_release_reminder', due_on: '2026-12-03' })?.link_kind, A.noticeFromRow({ ...row, kind: 'weekly_report_ready', link_kind: 'ai_report', due_on: '2026-11-16' })?.link_kind,
    A.noticeFromRow({ ...row, link_kind: 'push_url' })], ['media_release_reminder', 'ai_report', null])

console.log('the Claude key\'s end day (the same days as the SQL scenarios)')
check('31.01 + 1 month, + 90 days, a leap February', [E.keyEndDay('2026-01-31', 1, 'months'), E.keyEndDay('2026-01-31', 90, 'days'), E.keyEndDay('2028-01-31', 1, 'months'), E.keyEndDay('2026-11-01', 40, 'days')],
  ['2026-02-28', '2026-05-01', '2028-02-29', '2026-12-11'])
check('12 months across a year; out of range or not a day: none', [E.keyEndDay('2026-11-26', 12, 'months'), E.keyEndDay('2026-11-26', 121, 'months'), E.keyEndDay('2026-11-26', 0, 'days'), E.keyEndDay('2026-02-30', 1, 'days')],
  ['2027-11-26', null, null, null])
check('the last 4: 4 key characters, nothing, or refused', [E.keyHint('Ab3_'), E.keyHint('  '), E.keyHint('sk-ant-api03'), E.keyHint('a b!')], ['Ab3_', null, undefined, undefined])

console.log('the producers')
check('Strava: only a 401 refresh answer is "sign in again" (a 400\'s body is not documented — docs/integrations/strava.md)',
  /if \(res\.status === 401\) await notifySignInFailed\(supabase, userId\)/.test(read('supabase/functions/strava-activities/index.ts')) && !/res\.status === 400/.test(read('supabase/functions/strava-activities/index.ts')), true)
const psnApi = read('supabase/functions/psn-api/index.ts')
check('PlayStation: a refresh answered without an access token, that nobody else renewed, is "sign in again" (psn-api 2.18.1 returns Sony\'s answer unchecked); a failed notice never changes the answer; nothing is written then. A busy or broken Sony throws before it gets there (verify-service-answers runs both)',
  /if \(typeof refreshed\.accessToken !== 'string' \|\| !refreshed\.accessToken\) \{[\s\S]*?if \(!renewed\) \{\n\s+\/\/[^\n]*\n\s+try \{ await notifySignInFailed\(supabase, userId\) \} catch \{ console\.error\('psn-api: the sign-in notice was not written'\) \}\n\s+return json\(\{ error: 'reauth_required'/.test(psnApi)
    && /if \(answer\.status === 429 \|\| answer\.status >= 500\) throw serviceFailure\(answer\)/.test(psnApi)
    && psnApi.indexOf('await notifySignInFailed(supabase, userId)') < psnApi.indexOf("supabase.from('psn_tokens').update({"), true)
const producers = [['trakt-api', 'trakt'], ['strava-activities', 'strava'], ['google-tasks-sync', 'google'], ['calendar-token', 'google'], ['icloud-calendar', 'icloud'], ['psn-api', 'psn']]
check('each sync function tells the database which service refused its sign-in (a code, never text)',
  producers.map(([fn, svc]) => new RegExp(`rpc\\('notify_service_problem', \\{ p_user: userId, p_service: '${svc}' \\}\\)`).test(read(`supabase/functions/${fn}/index.ts`))
    && /await notifySignInFailed\(/.test(read(`supabase/functions/${fn}/index.ts`))), producers.map(() => true))

const claudeMain = read('supabase/claude-src/main.ts')
check('claude: every provider answer passes the key watch; a rejected key tells the database, an answer that went well settles it (service code only), each once per request',
  [/provider: apiKey\n\s+\? watchKey\(anthropicProvider\(apiKey, fetch\)/.test(claudeMain), /rpc\('notify_service_problem', \{ p_user: userId, p_service: 'anthropic' \}\)/.test(claudeMain),
    /rpc\('notify_service_settle', \{ p_user: userId, p_service: 'anthropic' \}\)/.test(claudeMain),
    /\(answer as \{ kind\?: unknown \}\)\.kind === 'key'/.test(claudeMain), /if \(failed && !rejectedTold\)/.test(claudeMain), /else if \(ok === true && !acceptedTold\)/.test(claudeMain)],
  [true, true, true, true, true, true])

console.log('push-send')
const block = s => (s.match(/\/\/ <notification-text>\n([\s\S]*?)\/\/ <\/notification-text>/) || [])[1]
const pushSend = read('supabase/functions/push-send/index.ts')
check('push-send carries notificationKinds.ts\'s block verbatim', !!block(pushSend) && block(pushSend) === block(read('src/features/notifications/notificationKinds.ts')), true)
check('the notifications path is the cron\'s only (the whole function is: no browser path), claims, sends one push per run (212: several Now notices are one push, as the digest is), puts the stamps back when no device took it',
  [/const userId = viaCron \? Deno\.env\.get\('HEVY_USER_ID'\) \?\? null : null\n\s+if \(!userId\) return json\(\{ ok: false, error: 'Unauthorized' \}, 401\)/.test(pushSend) && !/auth\.getUser\(/.test(pushSend), /rpc\('notifications_claim'/.test(pushSend),
    /res = await sendToAll\(userId, msg\)/.test(pushSend), /if \(noDeviceTook\(res\)\) await unclaimNotices\(userId, items, stamp\)/.test(pushSend),
    /const noDeviceTook = \(r: Delivery\) => r\.sent === 0 && \(r\.devices > 0 \|\| r\.devicesUnknown\)/.test(pushSend)], [true, true, true, true, true])
check('push-send cuts every name a push carries (the claim\'s subject goes through noticePushSubject)',
  /subject: noticePushSubject\(typeof r\.subject === 'string' \? r\.subject : null\)/.test(pushSend) && !/r\.subject\.slice\(/.test(pushSend), true)
const serveAt = pushSend.indexOf('Deno.serve(')
const morningCase = pushSend.slice(pushSend.indexOf("if (body.trigger !== 'morning')"))
check('the morning push: release reminders become notices first, carries the morning notices as one line, then sends the Now ones, then a digest no device took',
  [/const releases = await makeReleaseNotices\(userId\)/.test(pushSend), /const notices = await claimNotices\(userId, 'push_morning', stamp\)/.test(pushSend),
    /buildMorning\(userId, noticeMorningLine\(notices, today\), noticeStopLine\(notices, today\)\)/.test(pushSend), /const notices = noticeLine\.replace\(\/\^ · \/, ''\)\n\s+if \(notices\) lines\.push\(notices\)/.test(pushSend),
    morningCase.indexOf('makeReleaseNotices(userId)') < morningCase.indexOf('sendMorning(userId)') && morningCase.indexOf('sendMorning(userId)') < morningCase.indexOf("sendNotices(userId, 'now')")
      && morningCase.indexOf("sendNotices(userId, 'now')") < morningCase.indexOf('retryWeeklyDigest(userId)'), serveAt > 0],
  [true, true, true, true, true, true])

console.log('one list, every way in')
// The list and its iCloud-series parts, loaded lazily so the page's first download stays in budget (verify-bundle-budget).
const list = `${read('src/features/notifications/components/NotificationList.tsx')}\n${read('src/features/notifications/components/NoticeSeriesParts.tsx')}`
check('the bell\'s drop-down, the page and Shop → Needs a look render the one NotificationList (Shop: its kinds, unread)',
  [/<NotificationList mode="dropdown"/.test(read('src/features/notifications/components/NotificationBell.tsx')), /<NotificationList mode="page"/.test(read('src/features/notifications/pages/NotificationsPage.tsx')),
    /<NotificationList mode="shop" onDone=\{onClose\} \/>/.test(read('src/features/shop/components/NeedsALookSheet.tsx')), /export function NotificationList\(/.test(list),
    /fetchNotices\(\{ limit: SHOP_LIMIT, tab: 'unread', kinds: SHOP_NOTICE_KINDS \}\)/.test(read('src/features/notifications/hooks/useNotifications.ts')),
    JSON.stringify(K.SHOP_NOTICE_KINDS), ['src/features/shop/api/noticesApi.ts', 'src/features/shop/hooks/useShopNotices.ts'].some(p => fs.existsSync(path.join(root, p)))],
  [true, true, true, true, true, '["shop_bought_draft"]', false])
check('the bell sits next to the avatar in the top bar and the phone header (there it ends the glass group of icons)',
  ['src/app/shell/AppTopBar.tsx', 'src/app/shell/MobileHeader.tsx'].map(p => /<NotificationBell look="(bar|header)" \/>\n\s+(<\/div>\n\s+)?<SettingsMenu \/>/.test(read(p))), [true, true])
check('/notifications is a page of the registry and a lazy page', [/path: '\/notifications'/.test(read('src/app/navigation.ts')), /NotificationsPage = lazyPage\(/.test(read('src/app/pages.ts')),
  /path="\/notifications"/.test(read('src/app/router.tsx'))], [true, true, true])
check('the center (217): the tabs Unread | Archive, the type filter (the shared FieldSelect), Read all, See all and ⚙ in the drop-down\'s first line, day groups, More',
  [/options=\{\[\n\s+\{ value: 'unread', label: <>Unread/.test(list), /\{ value: 'archive', label: 'Archive'/.test(list), /<FieldSelect label="Type"/.test(list),
    /readAll\.mutate\(group === 'all' \? undefined : kindsOfGroup\(group\)\)/.test(list), /\{mode === 'dropdown' && \(\n[\s\S]*?<Link to="\/notifications"[\s\S]*?\{settings\}/.test(list),
    /groupNoticesByDay\(lines,/.test(list), /<MoreNotices /.test(list), !/<select\b|ListboxOptions|ComboboxOptions/.test(list)], [true, true, true, true, true, true, true, true])
{
  // The center by type (owner, 21.12.2026: "I need you to categorize my notifications and create a notification center
  // under settings"; chose "Center grouped + in Settings (Recommended)").
  const sheet = read('src/features/notifications/components/NoticeGroupSettingsSheet.tsx')
  const settingsTab = read('src/features/notifications/components/NotificationSettings.tsx')
  check('by type: the page lists each type with notices in the tab under its heading, in the registry\'s order (both tabs); the drop-down reads one list, the page none of its own',
    [/\{page \? \(\n\s+<NoticeTypes tab=\{tab\} only=\{group\} mode=\{mode\} onDone=\{onDone\} focus=\{focus\} \/>/.test(list),
      // A film or TV push's landed notice (21.12.2026) also shows its own type, counted out or not (part 2's merge).
      /const shown = NOTICE_GROUPS\.filter\(g => \(only === 'all' \|\| g\.group === only\) && \(\(counts\.data\?\.\[g\.group\] \?\? 0\) > 0 \|\| g\.group === landedIn\)\)/.test(list),
      /const counts = useNoticeGroupCounts\(tab, true\)/.test(list), /useNoticeFeed\(\{ tab, group, pageSize: DROPDOWN_LIMIT, enabled: mode === 'dropdown' \}\)/.test(list),
      /const feed = useNoticeFeed\(\{ tab, group, pageSize: size, enabled: open \}\)/.test(list)],
    [true, true, true, true, true])
  check('by type: each heading has its count, collapses (remembered on this device, cleared at sign-out) and ⚙ opens that type\'s settings — the same rows Settings → Notifications lists (one component)',
    [/<span className="count-badge shrink-0"><Rolling of=\{[^\n]*?\}>\{count\}<\/Rolling>/.test(list), /aria-expanded=\{open\} aria-controls=\{listId\} onClick=\{onToggle\}/.test(list),
      /<NoticeGroupSettingsSheet group=\{settingsOf\} onClose=\{\(\) => setSettingsOf\(null\)\} \/><\/Suspense>/.test(list), /<NoticeGroupChannels group=\{group\} \/>/.test(sheet),
      /<NoticeGroupChannels group=\{g\.group\} \/>/.test(settingsTab), !/SegmentedControl/.test(settingsTab),
      /COLLAPSED_NOTICE_GROUPS_KEY = 'lasci\.notifications\.collapsed'/.test(read('src/features/notifications/hooks/useCollapsedNoticeGroups.ts')),
      /const COLLAPSED_NOTICE_GROUPS_KEY = 'lasci\.notifications\.collapsed'/.test(read('src/security/accountState.ts')) && /localStorage\.removeItem\(COLLAPSED_NOTICE_GROUPS_KEY\)/.test(read('src/security/accountState.ts'))],
    [true, true, true, true, true, true, true, true])
  check('by type: the open types\' first pages come together and show at once (no type pushes the next down); the missed doses stay one row inside Supplements; the drop-down names each row\'s type in its tooltip, never on the detail line',
    [/const answered = useNoticeFeedsAnswered\(/.test(list), /void qc\.prefetchInfiniteQuery\(noticeFeedOptions\(f\)\)/.test(read('src/features/notifications/hooks/useNoticeTypes.ts')),
      /function NoticeDays\([\s\S]*?const lines = collapseDoses\(rows, tab === 'unread' \? doseCount : 0\)/.test(list), /<NoticeDays rows=\{rows\} tab=\{tab\} mode=\{mode\} onDone=\{onDone\}( focusId=\{focusId\})? \/>/.test(list),
      /const type = mode === 'dropdown' && !inGroup \? KIND_TYPE\[n\.kind\] : null/.test(list), /title=\{type \?\? undefined\}/.test(list), /\{type && <span/.test(list)],
    [true, true, true, true, true, true, false])
  check('Settings → Notifications has the "Notification center" entry to the page (the bell\'s See all goes there too)',
    [/center: <NotificationCenterEntry \/>/.test(settingsTab), /<Card as=\{Link\} to="\/notifications"/.test(settingsTab), /1: \['center', 'device', 'kinds'\]/.test(settingsTab)], [true, true, true])
}
const swipeSrc = read('src/shared/hooks/useSwipeAction.ts')
check('every row: swipe to archive (touch, useSwipeAction — Reduce Motion respected there) and the same action as a button',
  [/const swipe = useSwipeAction\(\(\) => toggle\(\), !readOnly\)/.test(list), /\{\.\.\.swipe\.rowProps\}/.test(list), /<IconButton size="sm" className=\{cx\('shrink-0', inGroup && '\[@media\(pointer:coarse\)\]:hidden'\)\} onClick=\{toggle\}\n\s+label=\{doses \? `Archive all /.test(list) && /: unread \? 'Archive: move it to the archive/.test(list),
    /const motion = useMotion\(\)/.test(swipeSrc), /e\.pointerType === 'mouse'\) return/.test(swipeSrc)], [true, true, true, true, true])
const cancelFn = (swipeSrc.match(/const cancel = useCallback\(\(\) => \{[\s\S]*?\n {2}\}, \[\]\)/) || [''])[0]
check('a cancelled touch springs back and never acts (09.12.2026: pointercancel used to commit): onPointerCancel is its own handler, which only resets',
  [/rowProps: \{ onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: cancel, onClickCapture, style \}/.test(swipeSrc), !!cancelFn, !/onCommit|setGone|swallow/.test(cancelFn), /setDx\(0\)/.test(cancelFn)],
  [true, true, true, true])
check('a poster only from a checked TMDB path on TMDB\'s fixed host (never a URL from a row), each kind its icon and tone',
  [/n\.subject_poster && NOTICE_POSTER\.test\(n\.subject_poster\)/.test(list), /posterUrl\(n\.subject_poster, 'w92'\)/.test(list), !/src=\{n\./.test(list),
    K.NOTICE_KINDS.every(k => new RegExp(`\\b${k.kind}: <`).test(list)), K.NOTICE_KINDS.every(k => ['danger', 'warn', 'success', 'info', 'upcoming', 'highlight'].includes(k.tone))],
  [true, true, true, true, true])
check('a notice opens its thing by the kind\'s fixed way (a popup by id, else noticeRoute) — never an address from the row',
  [/navigate\(noticeRoute\(n\)\)/.test(list), !/href=\{n\./.test(list), !/navigate\(n\./.test(list)], [true, true, true])

console.log('every push is a notification row first (owner, 03.12.2026)')
const fnDir = path.join(root, 'supabase/functions')
const fnSources = fs.readdirSync(fnDir).filter(d => fs.existsSync(path.join(fnDir, d, 'index.ts'))).map(d => [d, read(`supabase/functions/${d}/index.ts`)])
check('only push-send signs a Web Push (web-push, sendNotification, VAPID): no other function sends one',
  fnSources.filter(([, src]) => /web-push|sendNotification\(|setVapidDetails/.test(src)).map(([d]) => d), ['push-send'])
const callers = fnSources.filter(([d, src]) => d !== 'push-send' && /functions\/v1\/push-send/.test(src))
check('Now: several notices are one push per run (212\'s behaviour, unchanged); the weekly digest is recorded as its own notice with its words once a device took it (09.12.2026)',
  [/const msg = noticePush\(items, digest, today\)/.test(pushSend), !/items\.map\(n => \(\{ items: \[n\]/.test(pushSend),
    /if \(digest === 'weekly' && !noDeviceTook\(res\)\) \{\n\s+await recordDelivery\(userId, 'weekly_digest', msg\.title, noticePushLines\(items, today\), items\.map\(n => n\.id\), new Date\(\)\.toISOString\(\)\)/.test(pushSend),
    pushSend.indexOf("await recordDelivery(userId, 'weekly_digest'") > pushSend.indexOf('res = await sendToAll(userId, msg)')], [true, true, true, true])
const morningFn = (pushSend.match(/async function sendMorning\([\s\S]*?\n\}\n/) || [''])[0]
check('the morning push is itself a notice, recorded with its title and lines before it goes (morning_summary); a day\'s record already there means no second push (09.12.2026)',
  [morningFn.indexOf("const record = await recordDelivery(userId, 'morning_summary', morning.title, morning.lines, notices.map(n => n.id), stamp)") > 0,
    morningFn.indexOf("await recordDelivery(userId, 'morning_summary'") < morningFn.indexOf('await sendTo(devices,'),
    /if \(record === 'already'\) \{\n\s+await unclaimNotices\(userId, notices, stamp\)\n\s+return \{ sent: 0, pruned: 0, devices: 0, devicesUnknown: false, morning: 'already sent today' \}/.test(morningFn),
    /return data \? \{ id: String\(data\) \} : 'already'/.test(pushSend)], [true, true, true, true])
check('no blank morning push: with no line to say, no push and no record — the Now notices still go',
  /if \(morning\.lines\.length === 0\) return \{ sent: 0, pruned: 0, devices: 0, devicesUnknown: false, morning: 'empty' \}/.test(morningFn)
    && morningFn.indexOf('if (morning.lines.length === 0)') < morningFn.indexOf("await recordDelivery(userId, 'morning_summary'")
    && morningFn.indexOf('if (morning.lines.length === 0)') < morningFn.indexOf('await sendTo(devices,')
    && morningCase.indexOf('await sendMorning(userId)') < morningCase.indexOf("await sendNotices(userId, 'now')"), true)
check('the morning push is English and its lines are the owner\'s choice (217: notification_morning_lines)',
  [/title: '🌅 Good morning'/.test(pushSend), !/Günaydın/.test(pushSend), /from\('notification_morning_lines'\)/.test(pushSend), /if \(want\.tasks\)/.test(pushSend), /if \(want\.training\)/.test(pushSend), /if \(want\.supplements\)/.test(pushSend)],
  [true, true, true, true, true, true])
check('every text a browser wrote passes noticePlain before the lock screen: task, training and supplement titles, a dose\'s title and label (guardian G2)',
  [/noticePlain\(String\(t\.title \?\? ''\), 40\)/.test(pushSend), /noticePlain\(next\.title, 60\)/.test(pushSend), /noticePlain\(String\(d\.title \?\? ''\), 40\)/.test(pushSend),
    /title: noticePlain\(d\.title, 40\) \?\? 'A supplement', dose_label: noticePlain\(d\.dose_label, 30\) \?\? ''/.test(pushSend),
    pushSend.indexOf('noticePlain(d.title, 40)') < pushSend.indexOf('const msg = supplementReminder(doses, ')], [true, true, true, true, true])
const N2 = '55555555-5555-4555-8555-555555555555'
check('only a single notice\'s push carries its id (notice=<uuid>); a combined push and the digest carry none (09.12.2026: tapping one read notices never seen)',
  [K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT })], 'now', today).url, K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT }), f('claude_key_rejected', { id: N2 })], 'now', today).url,
    K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT })], 'weekly', today).url, K.withNoticeId('/home', null), K.withNoticeId('/home', 'x;evil'), K.withNoticeId('/home?x=1', REPORT.toUpperCase()),
    typeof K.withNoticeIds, /withNoticeIds|notices=/.test(block(pushSend))],
  [`#/settings?tab=subscriptions&notice=${REPORT}`, '#/notifications', '#/notifications', '/home', '/home', `/home?x=1&notice=${REPORT}`, 'undefined', false])
check('every push has its own tag (09.12.2026: a shared tag let a newer push replace an unseen older one): a notice\'s, a combined push\'s first notice, the day\'s digest',
  [K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT })], 'now', today).tag, K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT }), f('claude_key_rejected', { id: N2 })], 'now', today).tag,
    K.noticePush([f('sign_in_failed', { service: 'trakt', id: REPORT })], 'weekly', today).tag, K.noticePush([f('sign_in_failed', { service: 'trakt', id: 'not-a-uuid' })], 'now', today).tag],
  [`notice:${REPORT}`, `notices:${REPORT}`, `digest:${today}`, 'notifications'])
check('the morning push carries no ids, and its tag is the day\'s (morning:<day>); no push names the old shared tags',
  [/url: '#\/home', tag: `morning:\$\{today\}`/.test(morningFn), !/withNoticeId\(/.test(morningFn), !/'notifications-weekly'|tag: 'notifications'|'supplement-reminder'/.test(pushSend)], [true, true, true])
check('the morning summary and the weekly digest: no date in the title (the day heading says it), Home and the center; no channel to choose',
  [K.noticeTitle(f('morning_summary', { due_on: '2026-12-03' }), today), K.noticeTitle(f('weekly_digest', { due_on: '2026-11-30' }), today),
    K.noticeRoute({ kind: 'morning_summary' }), K.NOTICE_KINDS.filter(k => k.fixed).map(k => k.kind),
    /k\.fixed\n\s+\/\/[^\n]*\n\s+\? <p className="text-meta font-medium text-fg-2">Always: it is the push itself<\/p>/.test(read('src/features/notifications/components/NoticeGroupChannels.tsx'))],
  ['Morning summary', 'Weekly digest', '/home', ['morning_summary', 'weekly_digest'], true])
check('a summary\'s second line is its push\'s first line (the delivery record); none when it was not kept',
  [K.noticeDetail(f('morning_summary', { extra: '3 open tasks · Buy milk' })), K.noticeDetail(f('weekly_digest', {})), K.noticeDetail(f('wish_period_start', { subject: 'This winter' }))],
  ['3 open tasks · Buy milk', '', ''])
check('a function that calls push-send sends only { trigger: notifications } (the notices are rows it wrote first)',
  callers.map(([d, src]) => [d, [...src.matchAll(/functions\/v1\/push-send`, \{[\s\S]*?body: JSON\.stringify\(([^)]*)\)/g)].map(m => m[1])]),
  [['claude', ["{ trigger: 'notifications' }"]]])
const pushTriggers = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f))
  .flatMap(f => [...read(`supabase/migrations/${f}`).matchAll(/functions\/v1\/push-send'[\s\S]*?body := jsonb_build_object\(([^;]*?)\)\n/g)].map(m => m[1].replace(/\s+/g, ' ')))
check('the timers call push-send only with a trigger it delivers rows for (morning, supplements, notifications)',
  [...new Set(pushTriggers)].sort(), ["'trigger', 'morning'", "'trigger', 'notifications'", "'trigger', 'notifications', 'digest', 'weekly'", "'trigger', 'supplements'"])
check('push-send takes no title, body or address from a request; it sends only what it built from rows (three senders)',
  [!/body\.(title|body|url)\b/.test(pushSend), (pushSend.match(/await sendToAll\(|await sendTo\(devices,/g) || []).length, /if \(body\.trigger !== 'morning'\) return json\(\{ ok: false, error: 'unknown trigger' \}, 400\)/.test(pushSend),
    /const doses = await pushNowDoses\(userId, claimed, stamp\)/.test(pushSend), /rpc\('notify_supplement_due'/.test(pushSend), /rpc\('notifications_release_due'/.test(pushSend)],
  [true, 3, true, true, true, true])
const claudeParts = ['main.ts', 'batch.ts', 'learn-save.ts'].map(f => read(`supabase/claude-src/${f}`)).join('\n')
check('claude tells the owner by a notice from codes (the report\'s id, a job), never words of its own',
  [/rpc\('notify_weekly_report'/.test(claudeParts), /rpc\('notify_ai_rolled_back'/.test(claudeParts), /const message = \{ notice: 'weekly_report' as const, report: report\.id \}/.test(claudeParts),
    /ctx\.push\?\.\(\{ notice: 'ai_rolled_back', job: spec\.job \}\)/.test(claudeParts), !/ctx\.push\?*\.?\(\{ title:/.test(claudeParts)], [true, true, true, true, true])

console.log('the new kinds\' words (217)')
check('a release reminder: the title and when, as 122 said it; the release date',
  [K.noticeTitle(f('release_reminder', { subject: 'Dune', due_on: '2026-12-03' }), today), K.noticeTitle(f('release_reminder', { subject: 'Dune', due_on: '2026-11-27' }), today),
    K.noticeTitle(f('release_reminder', { subject: 'Dune', due_on: '2026-11-26' }), today), K.noticeTitle(f('release_reminder', { subject: 'Dune', due_on: '2026-12-26' }), today),
    K.noticeTitle(f('release_reminder', { subject: 'Dune', due_on: '2026-11-20' }), today), K.noticeDetail(f('release_reminder', { subject: 'Dune', due_on: '2026-12-03' }))],
  ['Dune comes out in 1 week', 'Dune comes out tomorrow', 'Dune is out today', 'Dune comes out in about a month', 'Dune came out on 20.11.2026', 'Release date 03.12.2026'])
check('a dose, a report, a rollback, a wish',
  [K.noticeTitle(f('supplement_due', { subject: 'Kreatin', due_on: '2026-11-26' }), today), K.noticeDetail(f('supplement_due', { subject: 'Kreatin', due_on: '2026-11-26', extra: '08:00 · 5 g' })),
    K.noticeTitle(f('weekly_report_ready', { due_on: '2026-11-16' }), today), K.noticeDetail(f('weekly_report_ready', { due_on: '2026-11-16' })),
    K.noticeTitle(f('weekly_report_failed', { due_on: '2026-11-16' }), today), K.noticeDetail(f('ai_rolled_back', { subject: 'quick guess' })),
    K.noticeTitle(f('wish_period_start', { subject: 'This winter', due_on: '2026-11-26', extra: '3 things on your list' }), today), K.noticeTitle(f('wish_period_start', { subject: 'This winter', due_on: '2026-11-20' }), today),
    K.noticeDetail(f('wish_period_start', { subject: 'This winter' }))],
  ['Kreatin not taken yet', '08:00 · 5 g · dose of 26.11.2026', 'Weekly report is ready', 'Week 16.11.2026 – 22.11.2026', 'The weekly report could not be made',
    'A change for quick guess made more corrections, so the earlier setup is back', 'This winter starts today — 3 things on your list', 'This winter started on 20.11.2026', ''])
const rel = K.noticePush([f('release_reminder', { subject: 'Dune', due_on: '2026-12-03' })], 'now', today)
check('one release reminder: its own push, as before (the title in the push\'s first line); it lands in the center (21.12.2026)', [rel.title, rel.body, rel.url], ['🔔 Dune comes out in 1 week', 'Release date 03.12.2026', '#/notifications'])
check('the morning line counts a title that repeats once ("… (2)")',
  K.noticeMorningLine([f('sign_in_failed', { service: 'trakt' }), f('sign_in_failed', { service: 'trakt' }), f('wish_period_start', { subject: 'This winter', due_on: today, extra: '2 things on your list' })], today),
  ' · 🔔 Trakt needs you to sign in again (2), This winter starts today — 2 things on your list')
check('a digest line names the thing once (a release title carries it already)', K.noticePush([f('release_reminder', { subject: 'Dune', due_on: '2026-12-03' }), f('follow_new_title', { subject: 'Heat' })], 'now', today).body,
  'Dune comes out in 1 week · New film from a follow: Heat')
check('every kind is in one of the type filter\'s groups, and every group has a kind',
  [K.NOTICE_KINDS.every(k => K.isNoticeGroup(k.group)), K.NOTICE_GROUPS.every(g => K.kindsOfGroup(g.group).length > 0)], [true, true])

console.log('the media alerts\' words and ways (218)')
const L = require('../src/features/notifications/noticeLanding.ts')
check('the five kinds say what the owner reads in the contract (DD.MM.YYYY dates)',
  [K.noticeTitle(f('season_announced', { subject: 'Severance', extra: 'Season 3' }), today),
    K.noticeTitle(f('season_premiere', { subject: 'Severance', extra: 'Season 3', due_on: '2027-03-14' }), today),
    K.noticeTitle(f('title_trailer', { subject: 'Dune: Part Three' }), today),
    K.noticeTitle(f('cinema_date', { subject: 'Dune: Part Three', due_on: '2026-12-18' }), today),
    K.noticeTitle(f('streaming_arrival', { subject: 'Dune: Part Two', extra: 'Netflix' }), today)],
  ['Severance: Season 3 announced', 'Severance Season 3 starts 14.03.2027', 'New trailer: Dune: Part Three',
    'Dune: Part Three in Norwegian cinemas 18.12.2026', 'Dune: Part Two is now on Netflix'])
check('…without a name or an extra they still read as English; a passed start day says "started"',
  [K.noticeTitle(f('season_announced'), today), K.noticeTitle(f('streaming_arrival', { subject: 'Heat' }), today),
    K.noticeTitle(f('season_premiere', { subject: 'Severance', extra: 'Season 3', due_on: '2026-11-20' }), today),
    K.noticeDetail(f('season_announced', { due_on: '2027-03-14' })), K.noticeDetail(f('season_announced'))],
  ['A show: New season announced', 'Heat is now on a streaming service', 'Severance Season 3 started 20.11.2026', 'Starts 14.03.2027', 'Start date not announced yet'])
const titleKinds = ['season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival', 'digital_release']
// 21.12.2026 (owner: "those should show more info when clicked (takes me to notification center) and in notification
// center it self"): every film or TV notice — 218's five, 242's digital release, the follows' two, the release reminder — lands in the center on
// its own row; the address carries no TMDB id or type, whatever the row says.
const mediaKinds = [...titleKinds, 'follow_new_title', 'follow_trailer', 'release_reminder']
check('a film or TV notice leads to the center (/notifications), never to an address built from its TMDB id or type',
  [...mediaKinds.map(kind => K.noticeRoute({ kind, subject_tmdb: 693134, subject_media: 'movie' })),
    K.noticeRoute({ kind: 'season_premiere', subject_tmdb: 1399, subject_media: 'tv' }), K.noticeRoute({ kind: 'cinema_date', subject_tmdb: '1;x', subject_media: 'movie' }),
    [...K.NOTICE_MEDIA_KINDS].sort().join(','), K.NOTICE_KINDS.filter(k => k.group === 'media').map(k => k.kind).sort().join(',')],
  [...mediaKinds.map(() => '/notifications'), '/notifications', '/notifications', [...mediaKinds].sort().join(','), [...mediaKinds].sort().join(',')])
const tp = K.noticePush([f('cinema_date', { subject: 'Dune: Part Three', due_on: '2026-12-18', subject_tmdb: 693134, subject_media: 'movie', id: REPORT })], 'now', today)
check('one title notice: its own push, to the center with its id (the center opens that row: useNoticeLanding → useNoticeFocus)',
  [tp.title, tp.url, tp.tag], ['🔔 Dune: Part Three in Norwegian cinemas 18.12.2026', `#/notifications?notice=${REPORT}`, `notice:${REPORT}`])
const sp = K.noticePush([f('streaming_arrival', { subject: 'Dune: Part Two', extra: 'Netflix', subject_tmdb: 693134, subject_media: 'movie' })], 'now', today)
const sp2 = K.noticePush([f('streaming_arrival', { subject: 'Heat', extra: 'Viaplay' }), f('sign_in_failed', { service: 'trakt' })], 'now', today)
check('a push about a streaming service credits JustWatch (the in-app detail does not: NotificationList adds it there)',
  [sp.title, sp.body, sp2.body.endsWith(' · Streaming data: JustWatch'), K.noticeDetail(f('streaming_arrival', { extra: 'Netflix' })),
    K.noticePush([f('cinema_date', { subject: 'Dune', due_on: '2026-12-18' })], 'now', today).body.includes('JustWatch')],
  ['🔔 Dune: Part Two is now on Netflix', 'Streaming in Norway · Streaming data: JustWatch', true, 'Streaming in Norway', false])
// 242 (the option the owner picked, 22.12.2026 — its description, written by the lead: "tell me when a film I'm waiting
// for becomes available to rent or buy digitally in Norway, not only when it reaches a streaming service"): one kind,
// digital_release, whose day is its due_on and whose moment is the server's extra — "out" (written once the day had
// come) or "ahead" (written before it). The words follow the moment, never the reader's day: a notice written ahead
// still names its day after that day, so it never reads like the "out" notice (the owner's review, 22.12.2026).
const dig = (over) => f('digital_release', { subject: 'The Quiet Harbour', due_on: '2026-11-26', extra: 'out', subject_tmdb: 990012, subject_media: 'movie', link_kind: 'media_title_event', ...over })
const ahead = (over) => dig({ extra: 'ahead', due_on: '2027-02-14', ...over })
check('a digital release written once its day had come: "out digitally in Norway"; the second line carries the whole fact (what, where, the day)',
  [K.noticeTitle(dig(), today), K.noticeTitle(dig({ due_on: '2026-11-20' }), today), K.noticeDetail(dig()), K.noticeDetail(dig({ due_on: '2026-11-20' }))],
  ['The Quiet Harbour: out digitally in Norway', 'The Quiet Harbour: out digitally in Norway',
    'Out digitally in Norway · 26.11.2026', 'Out digitally in Norway · 20.11.2026'])
check('…one written ahead names its day, and its second line says it is a release to come',
  [K.noticeTitle(ahead(), today), K.noticeDetail(ahead()), K.noticeTitle(ahead({ subject: null }), today)],
  ['The Quiet Harbour: digital in Norway 14.02.2027', 'Digital release in Norway · 14.02.2027', 'A film: digital in Norway 14.02.2027'])
check('…a notice\'s words never change after it was written: the same on every reader\'s day — before the day, on it, years after',
  [['2026-11-01', '2027-02-14', '2027-02-15', '2031-01-01'].map(day => K.noticeTitle(ahead(), day) + ' | ' + K.noticeDetail(ahead())).filter((x, i, a) => a.indexOf(x) === i),
    ['2026-11-01', '2026-11-26', '2031-01-01'].map(day => K.noticeTitle(dig(), day) + ' | ' + K.noticeDetail(dig())).filter((x, i, a) => a.indexOf(x) === i),
    K.noticeTitle(ahead(), '2027-03-01') === K.noticeTitle(dig({ due_on: '2027-02-14' }), '2027-03-01')],
  [['The Quiet Harbour: digital in Norway 14.02.2027 | Digital release in Norway · 14.02.2027'], ['The Quiet Harbour: out digitally in Norway | Out digitally in Norway · 26.11.2026'], false])
check('…a long film name can cut the title at two lines; the second line still says the fact and stays short (it fits a 402 px row: at most 40 characters)',
  [K.noticeDetail(dig({ subject: 'The Unbelievably Long Winter Voyage of the Last Lighthouse Keeper' })), K.noticeDetail(ahead({ subject: 'x'.repeat(300) })),
    Math.max(K.noticeDetail(dig({ due_on: '2028-08-08' })).length, K.noticeDetail(ahead({ due_on: '2028-08-08' })).length) <= 40],
  ['Out digitally in Norway · 26.11.2026', 'Digital release in Norway · 14.02.2027', true])
check('…without a name, a day or a moment it still reads as English (an unknown moment reads as "out", never as a date to come)',
  [K.noticeTitle(f('digital_release'), today), K.noticeDetail(f('digital_release')), K.noticeTitle(f('digital_release', { extra: 'ahead' }), today), K.noticeDetail(f('digital_release', { extra: 'ahead' })),
    K.noticeTitle(dig({ extra: 'AHEAD' }), today), K.noticeTitle(dig({ extra: null, due_on: '2030-01-01' }), today)],
  ['A film: out digitally in Norway', 'Out digitally in Norway', 'A film: digital in Norway soon', 'Digital release in Norway',
    'The Quiet Harbour: out digitally in Norway', 'The Quiet Harbour: out digitally in Norway'])
const dp = K.noticePush([dig({ id: REPORT })], 'now', today)
const dp2 = K.noticePush([dig(), f('sign_in_failed', { service: 'trakt' })], 'now', today)
const dpa = K.noticePush([ahead({ id: REPORT })], 'now', today)
check('…its push (when the owner sets the kind to Now): its own words, to the center on its row; no JustWatch credit (the date is TMDB\'s, not a service list)',
  [dp.title, dp.body, dp.url, dp.tag, dp2.body, K.noticeLine(dig(), today), K.noticeMorningLine([dig()], today), dpa.title, dpa.body],
  ['🔔 The Quiet Harbour: out digitally in Norway', 'Out digitally in Norway · 26.11.2026', `#/notifications?notice=${REPORT}`, `notice:${REPORT}`,
    'The Quiet Harbour: out digitally in Norway · Trakt needs you to sign in again', 'The Quiet Harbour: out digitally in Norway', ' · 🔔 The Quiet Harbour: out digitally in Norway',
    '🔔 The Quiet Harbour: digital in Norway 14.02.2027', 'Digital release in Norway · 14.02.2027'])
const digInfo = K.NOTICE_KINDS.find(k => k.kind === 'digital_release')
check('…its Settings words say which films: bookmarked, or in the library and not Completed or Dropped (never "not watched yet": a Dropped film is skipped too)',
  [/bookmarked/i.test(digInfo.hint), /not Completed or Dropped/.test(digInfo.hint), /not watched/i.test(digInfo.hint), digInfo.hint.length <= 140], [true, true, false, true])
check('…switched where the other film notices are: its own line in Films & TV, Now (a push) by default — the owner\'s answer, 22.12.2026 — after Now streaming; it opens the film panel and never waits',
  [digInfo.group, digInfo.defaultChannel, digInfo.label, K.NOTICE_KINDS.findIndex(k => k.kind === 'digital_release') - K.NOTICE_KINDS.findIndex(k => k.kind === 'streaming_arrival'),
    K.NOTICE_MEDIA_KINDS.has('digital_release'), K.NOTICE_WAITS.has('digital_release'), !!digInfo.fixed, K.NOTICE_KIND_NAMES.includes('digital_release'),
    A.noticeFromRow({ ...row, kind: 'digital_release', link_kind: 'media_title_event', due_on: '2026-11-26', subject_media: 'movie', subject_tmdb: 990012 })?.kind],
  ['media', 'push_now', 'Digital release', 1, true, false, false, true, 'digital_release'])
check('TMDB refusing the server\'s key (218): its own words, where the token is set, and Settings → Subscriptions',
  [K.noticeTitle(f('sign_in_failed', { service: 'tmdb' }), today), K.noticeDetail(f('sign_in_failed', { service: 'tmdb' })), K.noticeRoute({ kind: 'sign_in_failed' }),
    A.noticeFromRow({ ...row, kind: 'sign_in_failed', link_kind: null, link_id: null, service: 'tmdb' })?.service],
  ['TMDB needs a working key', 'Film and TV alerts are paused · put a working token in TMDB_READ_TOKEN (Supabase → Edge Functions → Secrets)',
    '/settings?tab=subscriptions', 'tmdb'])
check('the address a push opens is input: only a positive whole number and movie or tv',
  [L.noticeTitleFromSearch(new URLSearchParams('tmdb=693134&type=movie')), L.noticeTitleFromSearch(new URLSearchParams('tmdb=0&type=tv')),
    L.noticeTitleFromSearch(new URLSearchParams('tmdb=12abc&type=tv')), L.noticeTitleFromSearch(new URLSearchParams('tmdb=12&type=person')),
    L.noticeTitleFromSearch(new URLSearchParams('tmdb=99999999999&type=tv')), L.noticeTitleFromSearch(new URLSearchParams('type=tv'))],
  [{ tmdbId: 693134, mediaType: 'movie' }, null, null, null, null, null])
check('218\'s five kinds and 242\'s digital release: Films & TV in Settings and the type filter, each with its icon; a row of the new link kind shows',
  [titleKinds.every(k => K.NOTICE_KINDS.find(x => x.kind === k)?.group === 'media'), K.NOTICE_GROUPS.find(g => g.group === 'media').label,
    A.noticeFromRow({ ...row, kind: 'cinema_date', link_kind: 'media_title_event', due_on: '2026-12-18', subject_media: 'movie' })?.link_kind,
    /const media = NOTICE_MEDIA_KINDS\.has\(n\.kind\)/.test(list) && /import \{ NOTICE_MEDIA_KINDS, withFocused \} from '\.\.\/noticeMedia'/.test(list)],
  [true, 'Films & TV', 'media_title_event', true])
check('push-send reads a claimed title notice\'s TMDB id and type checked (the push no longer puts them in its address)',
  [/subject_tmdb: typeof r\.subject_tmdb === 'number' && Number\.isInteger\(r\.subject_tmdb\) && r\.subject_tmdb > 0 \? r\.subject_tmdb : null/.test(pushSend),
    /subject_media: r\.subject_media === 'movie' \|\| r\.subject_media === 'tv' \? r\.subject_media : null/.test(pushSend)], [true, true])

console.log('iPhone calendars: the repeating events and held deletes (221)')
const SERIES = '44444444-4444-4444-8444-444444444444'
const sf = (extra = {}) => f('icloud_series_new', { link_kind: 'icloud_import_series', link_id: SERIES, subject: 'Gym', ...extra })
const cf = (extra = {}) => f('icloud_series_new', { link_kind: 'icloud_import_calendar', link_id: SERIES, subject: 'Home', ...extra })
check('a new repeating event says its name and its repeat in words; the push carries both and opens its sheet',
  [K.noticeTitle(sf({ extra: 'Every week on Mon' }), today), K.noticeDetail(sf({ extra: 'Every week on Mon' })), K.noticeDetail(sf()),
    K.noticeTitle(sf({ subject: null }), today), K.noticePush([sf({ extra: 'Every week on Mon', id: REPORT })], 'now', today)],
  ['New repeating event: Gym', 'Every week on Mon', 'Accept or decline it', 'New repeating event: an iPhone event',
    { title: '🔔 New repeating event: Gym', body: 'Every week on Mon', url: `#/settings?tab=calendar&series=${SERIES}&notice=${REPORT}`, tag: `notice:${REPORT}` }])
check('a calendar\'s waiting repeats: the live count in plain English, and where to answer them',
  [K.noticeTitle(cf({ extra: '8' }), today), K.noticeTitle(cf({ extra: '1' }), today), K.noticeTitle(cf({ extra: '0' }), today), K.noticeTitle(cf({ extra: 'x' }), today),
    K.noticeDetail(cf({ extra: '8' })), K.noticeRoute(cf())],
  ['8 repeating events on Home wait for your answer', '1 repeating event on Home waits for your answer', 'No repeating events on Home wait any more',
    'Repeating events on Home wait for your answer', 'Accept or decline each one', '/settings?tab=calendar'])
check('held deletes: the count and the way they were going (from the iPhone: the calendar; from the app: none)',
  [K.noticeTitle(f('icloud_held', { link_kind: 'icloud_import_calendar', subject: 'Home', extra: '34' }), today), K.noticeTitle(f('icloud_held', { extra: '21' }), today),
    K.noticeTitle(f('icloud_held', { extra: '1' }), today), K.noticeTitle(f('icloud_held', {}), today),
    K.noticeDetail(f('icloud_held', { extra: '21' })), K.noticeDetail(f('icloud_held', { link_kind: 'icloud_import_calendar', extra: '34' })), K.noticeRoute(f('icloud_held', { link_id: SERIES }))],
  ['Held back: 34 events deleted from Home on the iPhone', 'Held back: 21 deletes to Apple Calendar', 'Held back: 1 delete to Apple Calendar', 'Held back: many deletes to Apple Calendar',
    'Send or Keep them in Settings', 'Nothing was deleted in the app', '/settings?tab=calendar'])
check('a series\' address carries only its checked uuid (lower case); anything else, or a calendar link, goes to Settings → Calendar (moved from Subscriptions, 11.12.2026)',
  [K.noticeRoute(sf({ link_id: SERIES.toUpperCase() })), K.noticeRoute(sf({ link_id: 'https://evil.example/x' })), K.noticeRoute(sf({ link_id: `${SERIES}&next=//evil.example` })),
    K.noticeRoute({ kind: 'icloud_series_new', link_id: SERIES }), K.noticeRoute({ kind: 'icloud_series_new', link_kind: 'url', link_id: SERIES })],
  [`/settings?tab=calendar&series=${SERIES}`, '/settings?tab=calendar', '/settings?tab=calendar', '/settings?tab=calendar', '/settings?tab=calendar'])
check('the import let something go (221): words from the fixed reason code (the link kind when it is missing), In app by default',
  [K.noticeTitle(f('icloud_import_changed', { link_kind: 'icloud_import_calendar', subject: 'Home', extra: 'calendar_gone' }), today),
    K.noticeDetail(f('icloud_import_changed', { link_kind: 'icloud_import_calendar', extra: 'calendar_gone' })),
    K.noticeTitle(f('icloud_import_changed', { link_kind: 'icloud_import_series', subject: 'Gym', extra: 'rule_unsupported' }), today),
    K.noticeDetail(f('icloud_import_changed', { link_kind: 'icloud_import_series', extra: 'rule_unsupported' })),
    K.noticeTitle(f('icloud_import_changed', { link_kind: 'icloud_import_calendar', subject: 'Home', extra: '<b>' }), today),
    K.noticeRoute(f('icloud_import_changed', { link_kind: 'icloud_import_series', link_id: SERIES })),
    K.NOTICE_KINDS.find(k => k.kind === 'icloud_import_changed')?.defaultChannel, /\bicloud_import_changed: <CalendarX2 \/>/.test(list)],
  ['Home is gone from your iPhone', 'Its items stay in the app, hidden', 'Repeat changed on the iPhone: Gym', 'The app can’t follow it · kept as it was',
    'Home is gone from your iPhone', '/settings?tab=calendar', 'in_app', true])
check('the app deleted iPhone events today (221, guardian review 07.12.2026): unlinked, from its reason code or the missing link, once a day',
  [K.noticeTitle(f('icloud_import_changed', { extra: 'app_deletes' }), today), K.noticeDetail(f('icloud_import_changed', { extra: 'app_deletes' })),
    K.noticeTitle(f('icloud_import_changed', {}), today), K.noticeRoute(f('icloud_import_changed', {}))],
  ['The app deleted iPhone events today', 'Said once a day · Activity lists each one', 'The app deleted iPhone events today', '/settings?tab=calendar'])
check('a name from iCloud reaches a push cut to printable text (bidi, control and line breaks out)', K.noticePushSubject('Gym\u202E\n\u0007 2'), 'Gym 2')
check('the two kinds: Now by default, in the Calendar group with their icons; the two link kinds show; an unknown one is left out',
  [['icloud_series_new', 'icloud_held'].map(k => [K.NOTICE_KINDS.find(x => x.kind === k)?.defaultChannel, K.NOTICE_KINDS.find(x => x.kind === k)?.group]),
    K.NOTICE_GROUPS.find(g => g.group === 'calendar')?.label, /\bicloud_series_new: <Repeat \/>/.test(list) && /\bicloud_held: <ShieldAlert \/>/.test(list),
    A.noticeFromRow({ ...row, kind: 'icloud_series_new', link_kind: 'icloud_import_series', subject_tmdb: null })?.link_kind,
    A.noticeFromRow({ ...row, kind: 'icloud_held', link_kind: 'icloud_import_calendar', subject_tmdb: null })?.link_kind,
    A.noticeFromRow({ ...row, kind: 'icloud_held', link_kind: null, link_id: null, subject_tmdb: null })?.link_kind,
    A.noticeFromRow({ ...row, kind: 'icloud_series_new', link_kind: 'icloud_import_href' })],
  [[['push_now', 'calendar'], ['push_now', 'calendar']], 'Calendar', true, 'icloud_import_series', 'icloud_import_calendar', null, null])
check('the row asks (owner, 07.12.2026: "comes to notifications. I accept or decline."): Accept and Decline on an unread series notice, through the one hook; Decline only when the app can\'t follow the repeat',
  [/const asks = n\.kind === 'icloud_series_new' && n\.link_kind === 'icloud_import_series' && !!n\.link_id && unread && !readOnly/.test(list),
    /\{asks && <SeriesAnswerButtons seriesId=\{n\.link_id!\} canAccept=\{n\.extra !== NOTICE_SERIES_UNSUPPORTED\} \/>\}/.test(list),
    /import \{ useSeriesAnswer \} from '\.\.\/\.\.\/calendar\/imports\/useSeriesAnswer'/.test(list) && /const SeriesAnswerButtons = lazyPart\('notice-series-answer', \(\) => import\('\.\/NoticeSeriesParts'\)/.test(list), /const answer = useSeriesAnswer\(\)/.test(list),
    /answer\.mutate\(\{ id: seriesId, answer: 'accept' \}, done\)/.test(list) && /answer\.mutate\(\{ id: seriesId, answer: 'decline' \}, done\)/.test(list),
    /tip="Accept · bring this repeating event into the app"/.test(list), /tip="Decline · never ask about it again"/.test(list),
    /useMutationWithFeedback\(/.test(read('src/features/calendar/imports/useSeriesAnswer.ts')), !/supabase/.test(list), K.NOTICE_SERIES_UNSUPPORTED],
  [true, true, true, true, true, true, true, true, true, 'The app can’t follow this repeat yet'])
check('a calendar\'s grouped notice (owner-critic #4) lists its waiting repeats when opened, each with the same Accept / Decline, at most 10, then the rest in Settings → Calendar',
  [/const asksEach = n\.kind === 'icloud_series_new' && n\.link_kind === 'icloud_import_calendar' && isNoticeUuid\(n\.link_id\) && n\.extra !== '0' && unread && !readOnly/.test(list),
    /\{asksEach && <CalendarSeriesList calendarId=\{n\.link_id!\.toLowerCase\(\)\} onDone=\{onDone\} \/>\}/.test(list),
    /const q = useImportList\(\{ enabled: open \}\)/.test(list), /seriesGroups\(q\.data\?\.series \?\? \[\]\)\.waiting\.filter\(s => s\.calendarId === calendarId/.test(list),
    /const SERIES_SHOWN = 10\b/.test(list) && /<Link to="\/settings\?tab=calendar"[^>]*>\s*\+\{more\} more in Settings\s*<\/Link>/.test(list),
    /<SeriesAnswerButtons seriesId=\{s\.id\} canAccept=\{canAccept\(s\)\}/.test(list)],
  [true, true, true, true, true, true])
check('push-send hands a claimed notice\'s link kind to the words and the address',
  /link_kind: typeof r\.link_kind === 'string' \? r\.link_kind : null/.test(pushSend), true)
// The rule in words is SQL's (221's icloud_import_rule_words, a hand-mirrored copy of icloudImportRules.ts's
// importRuleInWords: repeatSummary — a yearly one in months, as the app's own repeats — and the end): the database scenarios expect these words from it, so the
// TypeScript must give the same ones. Before Part P2's module is in the tree, repeatSummary is checked on the cases it
// covers alone.
const R = require('../src/features/daily/recurrence.ts')
const rulesPath = path.join(root, 'src/features/calendar/imports/icloudImportRules.ts')
const IR = fs.existsSync(rulesPath) ? require(rulesPath) : null
const rule = o => ({ repeat_kind: 'weekly', days_of_week: [], repeat_interval: null, repeat_unit: null, effective_from: '2026-12-07', repeat_until: null, repeat_count: null, ...o })
const WORDS = [
  [{ days_of_week: [1] }, 'Every week on Mon'], [{ days_of_week: [3, 1] }, 'Every week on Mon and Wed'], [{ days_of_week: [0, 1, 2, 3, 4, 5, 6] }, 'Every day'],
  [{ days_of_week: [1, 2, 3, 4, 5] }, 'Every weekday'], [{ days_of_week: [0, 2, 5] }, 'Every week on Tue, Fri and Sun'],
  [{ repeat_kind: 'interval', repeat_interval: 3, repeat_unit: 'day' }, 'Every 3 days'],
  [{ days_of_week: [2, 4], repeat_kind: 'interval', repeat_interval: 2, repeat_unit: 'week' }, 'Every 2 weeks on Tue and Thu'],
  [{ repeat_kind: 'interval', repeat_interval: 1, repeat_unit: 'month', effective_from: '2026-12-14' }, 'Every month on the 14th'],
  [{ repeat_kind: 'monthly', effective_from: '2026-12-22' }, 'Every month on the 22nd'],
  [{ days_of_week: [2], repeat_kind: 'monthly', effective_from: '2026-12-13' }, 'Every month, the Tuesday nearest the 13th'],
  [{ repeat_kind: 'monthly', effective_from: '2026-12-31' }, 'Every month on the 31st (or the last day)'],
  [{ repeat_kind: 'monthly', effective_from: null }, 'Every month on the start date'],
  [{ repeat_kind: 'interval', repeat_interval: 2, repeat_unit: 'week' }, 'Every 2 weeks, no day picked'],
]
const WORDS_P2 = [
  [{ repeat_kind: 'interval', repeat_interval: 12, repeat_unit: 'month', effective_from: '2026-03-01' }, 'Every 12 months on the 1st'],
  [{ repeat_kind: 'interval', repeat_interval: 24, repeat_unit: 'month', effective_from: '2026-03-14' }, 'Every 24 months on the 14th'],
  [{ days_of_week: [1], repeat_count: 10 }, 'Every week on Mon · 10 times'], [{ days_of_week: [1], repeat_count: 1 }, 'Every week on Mon · 1 time'],
  [{ repeat_kind: 'interval', repeat_interval: 3, repeat_unit: 'day', repeat_until: '2026-12-31' }, 'Every 3 days · until 31.12.2026'],
]
check(`${IR ? 'importRuleInWords' : 'repeatSummary (P2\'s importRuleInWords not in the tree yet)'} gives the words 221's icloud_import_rule_words is checked against (scripts/db-tests/icloud-import-notices)`,
  (IR ? [...WORDS, ...WORDS_P2].map(([o]) => IR.importRuleInWords(rule(o))) : WORDS.map(([o]) => R.repeatSummary(rule(o)))),
  (IR ? [...WORDS, ...WORDS_P2] : WORDS).map(([, w]) => w))
const scen = read('scripts/db-tests/icloud-import-notices/scenarios.sql')
check('…and the scenarios expect exactly those words from SQL', [...WORDS, ...WORDS_P2].every(([, w]) => scen.includes(`'${w}'`)), true)

console.log('your day\'s story (226)')
check('day_story_ready: its title, the day it tells (DD.MM.YYYY), and that day\'s Diary — the day checked again, else the Diary',
  [K.noticeTitle(f('day_story_ready', { due_on: '2026-12-12' }), today), K.noticeDetail(f('day_story_ready', { due_on: '2026-12-12' })),
    K.noticeRoute({ kind: 'day_story_ready', due_on: '2026-12-12' }), K.noticeRoute({ kind: 'day_story_ready', due_on: '2026-12-12&next=//evil.example' }),
    K.noticeRoute({ kind: 'day_story_ready', due_on: null, link_id: REPORT })],
  ['Your day’s notes are ready', '12.12.2026', '/daily?date=2026-12-12&view=diary', '/daily?view=diary', '/daily?view=diary'])
check('…In app by default (owner, 13.12.2026: "In the app only (Recommended)"), in the AI group, a success, with its icon; a row of it shows',
  [K.NOTICE_KINDS.find(k => k.kind === 'day_story_ready')?.defaultChannel, K.NOTICE_KINDS.find(k => k.kind === 'day_story_ready')?.group,
    K.NOTICE_KINDS.find(k => k.kind === 'day_story_ready')?.tone, /\bday_story_ready: <NotebookPen \/>/.test(list),
    A.noticeFromRow({ ...row, kind: 'day_story_ready', link_kind: null, link_id: null, due_on: '2026-12-12', subject_tmdb: null })?.kind],
  ['in_app', 'ai', 'success', true, 'day_story_ready'])
const storyPush = K.noticePush([f('day_story_ready', { due_on: '2026-12-12' })], 'now', today)
check('…switched to Now, its push says the fixed words and leads to that day\'s Diary (no text of the story)',
  [storyPush?.title, storyPush?.body, storyPush?.url], ['🔔 Your day’s notes are ready', '12.12.2026', '#/daily?date=2026-12-12&view=diary'])

console.log('the day groups')
const D = require('../src/features/notifications/noticeDays.ts')
check('Today, Yesterday, else the weekday and DD.MM.YYYY', [D.noticeDayLabel('2026-11-26', today), D.noticeDayLabel('2026-11-25', today), D.noticeDayLabel('2026-11-02', today)], ['Today', 'Yesterday', 'Mon 02.11.2026'])
check('rows keep their order, one group per day', D.groupNoticesByDay(['2026-11-26', '2026-11-26', '2026-11-25', '2026-11-20'], x => x, today).map(g => [g.label, g.rows.length]),
  [['Today', 2], ['Yesterday', 1], ['Fri 20.11.2026', 1]])
check('the Claude key\'s dates sit on the Anthropic card (connections live in one place)', /<ClaudeKeyDates \/>/.test(read('src/features/developer/components/ConnectionsTab.tsx')), true)

console.log('the notification center fix (owner, 09.12.2026: "It does not work properly. … it sendes duplicate notification. … Some how they disappears.")')
const L2 = require('../src/features/notifications/noticeLanding.ts')
const landing = read('src/features/notifications/hooks/useNoticeLanding.ts')
// Review, 14.12.2026: an older lock-screen push of the import's notices carries tab=subscriptions without series=.
check('7. an older import notice landing on Subscriptions moves to Calendar — only the three import kinds, only from Subscriptions',
  [L2.movedNoticeTab('subscriptions', 'icloud_held'), L2.movedNoticeTab('subscriptions', 'icloud_import_changed'), L2.movedNoticeTab('subscriptions', 'icloud_series_new'),
    L2.movedNoticeTab('subscriptions', 'sign_in_failed'), L2.movedNoticeTab('subscriptions', 'claude_key_rejected'), L2.movedNoticeTab('subscriptions', null),
    L2.movedNoticeTab('calendar', 'icloud_held'), L2.movedNoticeTab('places', 'icloud_held')],
  ['calendar', 'calendar', 'calendar', null, null, null, null, null])
{
  const settings = read('src/features/settings/pages/SettingsPage.tsx')
  const hooks = read('src/features/notifications/hooks/useNotifications.ts')
  check('7. …Settings keeps the landing\'s id (the shell takes notice= out at once), reads its kind by id, and moves once per id, after the shell is done',
    [/const landingId = params\.get\('tab'\) === 'subscriptions' \? noticeIdFromSearch\(params\) : null/.test(settings), /useNoticeKind\(landed\)\.data/.test(settings),
      /if \(!landed \|\| moved\.current === landed \|\| noticeIn \|\| movedNoticeTab\(params\.get\('tab'\), landedKind\) !== 'calendar'\) return\n\s+moved\.current = landed/.test(settings),
      /queryFn: async \(\) => \(await fetchNotices\(\{ limit: 1, tab: 'any', ids: \[id \?\? ''\] \}\)\)\[0\]\?\.kind \?\? null/.test(hooks)], [true, true, true, true])
}
check('1. only a single notice\'s push reads that notice: one uuid, else none; an older push\'s notices= list reads nothing',
  [L2.noticeIdFromSearch(new URLSearchParams(`notice=${REPORT.toUpperCase()}`)), L2.noticeIdFromSearch(new URLSearchParams(`notices=${REPORT},${N2}`)),
    L2.noticeIdFromSearch(new URLSearchParams(`notice=${REPORT}&notice=${N2}`)), L2.noticeIdFromSearch(new URLSearchParams('notice=x;evil')), typeof L2.noticeIdsFromSearch],
  [REPORT, null, null, null, 'undefined'])
check('1. …the landing marks it read and acted through the one hook (useActOnNotice, as opening its row), and takes notice= and notices= out of the address',
  [/const \{ mutate \} = useActOnNotice\(\)/.test(landing), /const id = noticeIdFromSearch\(q\)/.test(landing), /q\.delete\('notice'\)\n\s+q\.delete\('notices'\)/.test(landing),
    /if \(id\) mutate\(id\)/.test(landing), !/useReadPushedNotices|setNoticesRead/.test(landing + read('src/features/notifications/hooks/useNotifications.ts').match(/export function useActOnNotice[\s\S]*?\n\}/)[0])],
  [true, true, true, true, true])

;(async () => {
  // 2. The badge counts only the kinds this build shows; a page keeps where the next starts.
  const calls = []
  const chain = (answer) => { const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res) => res(answer) : (...a) => { calls.push([k, ...a]); return q }) }); return q }
  fakeSupabase.from = () => chain({ count: 4, error: null })
  calls.length = 0
  await A.fetchUnreadCount()
  const inKinds = calls.find(c => c[0] === 'in')
  check('2. the bell\'s count is of the kinds this build knows (a newer kind is never counted: the badge never promises a row the list leaves out)',
    [inKinds?.[1], [...inKinds?.[2] ?? []].sort(), calls.some(c => c[0] === 'is' && c[1] === 'read_at')], ['kind', K.NOTICE_KINDS.map(k => k.kind).sort(), true])
  calls.length = 0
  await A.fetchUnreadCount(['supplement_due'])
  check('2. …a type\'s count stays that type\'s', calls.find(c => c[0] === 'in')?.[2], ['supplement_due'])
  // The page's type headings (owner, 21.12.2026: "I need you to categorize my notifications"): one count per type.
  calls.length = 0
  fakeSupabase.from = () => chain({ count: 2, error: null })
  const unreadByType = await A.fetchNoticeGroupCounts('unread')
  const unreadCalls = calls.slice()
  calls.length = 0
  await A.fetchNoticeGroupCounts('archive')
  check('the type headings: one count per type of the registry, each of exactly its kinds; Unread counts read_at empty, Archive read_at set',
    [Object.keys(unreadByType), Object.values(unreadByType).every(n => n === 2), unreadCalls.filter(c => c[0] === 'in').map(c => c[2].join(',')),
      unreadCalls.filter(c => c[0] === 'is' && c[1] === 'read_at' && c[2] === null).length, calls.filter(c => c[0] === 'not' && c[1] === 'read_at' && c[2] === 'is' && c[3] === null).length],
    [K.NOTICE_GROUPS.map(g => g.group), true, K.NOTICE_GROUPS.map(g => K.kindsOfGroup(g.group).join(',')), K.NOTICE_GROUPS.length, K.NOTICE_GROUPS.length])
  const raw = (n, kind = 'follow_new_title') => ({ ...row, id: `1111111${n}-1111-1111-1111-111111111111`, kind, created_at: `2026-11-2${n}T08:00:00Z` })
  fakeSupabase.rpc = async () => ({ data: [raw(6), raw(5), raw(4, 'a_kind_from_a_newer_database')], error: null })
  const page = await A.fetchNoticePage({ limit: 3, tab: 'unread' })
  check('2. a full page knows where the next starts from what the database answered, even when a row of it can\'t show',
    [page.rows.length, page.next], [2, { at: '2026-11-24T08:00:00Z', id: '11111114-1111-1111-1111-111111111111' }])
  fakeSupabase.rpc = async () => ({ data: [raw(6)], error: null })
  check('2. …a short page is the end', (await A.fetchNoticePage({ limit: 3, tab: 'unread' })).next, null)
  const { QueryClient } = require('@tanstack/react-query')
  const C = require('../src/shared/query/cachePatch.ts')
  const qc = new QueryClient()
  const key = ['notifications', 'feed', 'list', 'unread', 'all', 3]
  qc.setQueryData(key, { pages: [{ rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], next: { at: 't', id: 'c' } }], pageParams: [null] })
  C.removeRowsFromPagedCache(qc, ['notifications', 'feed'], new Set(['b']))
  const after = qc.getQueryData(key)
  check('2. a row taken out of a full page leaves its place, but never takes More away (the page keeps its cursor)', [after.pages[0].rows.map(r => r.id), after.pages[0].next], [['a', 'c'], { at: 't', id: 'c' }])
  qc.setQueryData(['x'], { pages: [[{ id: 'a' }, { id: 'b' }]], pageParams: [null] })
  C.removeRowsFromPagedCache(qc, ['x'], new Set(['a']))
  check('2. …a plain paged list still works as before', qc.getQueryData(['x']).pages, [[{ id: 'b' }]])
  const hooks = read('src/features/notifications/hooks/useNotifications.ts') + read('src/features/notifications/hooks/useUnread.ts') + read('src/features/notifications/hooks/useNoticeMoves.ts')
  check('2. the feed\'s next page comes from its page; a changed count refreshes every list (the bell calls it; a refresh already running is kept)',
    [/getNextPageParam: \(last\): NoticeCursor \| undefined => last\?\.next \?\? undefined/.test(hooks), /queryFn: \(\{ pageParam \}\) => fetchNoticePage\(/.test(hooks),
      /if \(last\.current !== undefined && last\.current !== count\) refreshLists\(qc\)/.test(hooks)
        && /function refreshLists\(qc: QueryClient\) \{\n\s+for \(const queryKey of \[qk\.notifications\.feeds\(\), qk\.notifications\.groupCounts\(\)\]\) void qc\.invalidateQueries\(\{ queryKey \}, \{ cancelRefetch: false \}\)/.test(hooks),
      /useFeedFollowsUnread\(answer\)/.test(read('src/features/notifications/components/NotificationBell.tsx')), /feedRows\(feed\.data\?\.pages\)/.test(list)],
    [true, true, true, true, true])
  check('2. …and the lists refresh when the app comes back to the front (TanStack\'s focusManager; review, 14.12.2026)',
    /useEffect\(\(\) => focusManager\.subscribe\(focused => \{\n\s+if \(focused\) refreshLists\(qc\)\n\s+\}\), \[qc\]\)/.test(hooks), true)

  // The missed doses collapse into one row (owner, 09.12.2026: "Collapse them to one. And allow to uncollapse.").
  const CO = require('../src/features/notifications/noticeCollapse.ts')
  const dose = (id, day, read_at = null) => ({ id, kind: 'supplement_due', read_at, subject: 'Kreatin', due_on: day, extra: '08:00 · 5 g', service: null })
  const other = (id) => ({ id, kind: 'sign_in_failed', read_at: null, service: 'trakt', due_on: null, subject: null })
  const listed = [other('o1'), dose('d3', '2026-12-09'), other('o2'), dose('d2', '2026-12-08'), dose('d1', '2026-12-07'), dose('r1', '2026-12-06', '2026-12-06T10:00:00Z')]
  check('collapse: two or more unread doses are one line at the newest one\'s place, the rest keep their lines and order (a read dose too)',
    CO.collapseDoses(listed).map(l => (l.doses ? `doses:${l.n.id}:${l.doses.map(d => d.id).join('+')}` : l.n.id)), ['o1', 'doses:d3:d3+d2+d1', 'o2', 'r1'])
  check('collapse: a single dose stays a normal row, unless more are unread than loaded (the kind\'s count); none, nothing changes',
    [CO.collapseDoses([other('o1'), dose('d1', '2026-12-07')]).map(l => !!l.doses), CO.collapseDoses([other('o1'), dose('d1', '2026-12-07')], 10).map(l => l.doses?.length ?? 0),
      CO.collapseDoses([other('o1')], 10).map(l => !!l.doses), CO.collapseDoses([]).length], [[false, false], [0, 1], [false], 0])
  check('collapse: the title counts every unread dose; the second line names each supplement once, newest first, with its time — two, then how many more',
    [CO.dosesTitle(10), CO.dosesDetail([dose('d3', 'x'), { ...dose('d2', 'x'), subject: 'Omega-3', extra: '07:00 · 2 capsules' }, dose('d1', 'x'), { ...dose('d0', 'x'), subject: 'Magnesium', extra: null }]),
      CO.dosesDetail([dose('d3', 'x'), dose('d2', 'x')]), CO.dosesDetail([{ subject: null, extra: '08:00 · 5 g' }])],
    ['10 doses not taken yet', 'Kreatin 08:00 · Omega-3 07:00 +1', 'Kreatin 08:00', 'A supplement 08:00'])
  check('collapse: every mode renders the lines with the kind\'s count (the feed read is unchanged); the row opens into its loaded doses, each a normal row with its own actions, then "+N more" (a count: the list\'s own More loads them)',
    [/const doseCount = useUnreadOfKind\(DOSE_KIND, tab === 'unread' && rows\.some\(n => n\.kind === DOSE_KIND && !n\.read_at\)\)\.data \?\? 0/.test(list),
      /const lines = collapseDoses\(rows, tab === 'unread' \? doseCount : 0\)/.test(list), (list.match(/<NoticeRow key=\{l\.doses \? 'doses' : l\.n\.id\} n=\{l\.n\} doses=\{dosesOf\(l\.doses\)\}/g) || []).length,
      /if \(doses\) \{ setOpen\(o => !o\); return \}/.test(list), /aria-expanded=\{delivery \|\| doses \|\| media \? open : undefined\}/.test(list),
      /\{doses\.rows\.map\(d => <NoticeRow key=\{d\.id\} n=\{d\} today=\{today\} mode=\{mode\} onDone=\{onDone\} inGroup=\{!readOnly\} \/>\)\}/.test(list),
      /\{doses\.total > doses\.rows\.length && \(/.test(list) && /<span className="px-1\.5 text-meta text-fg-muted">\+\{doses\.total - doses\.rows\.length\} more<\/span>/.test(list) && !/doses\.onMore/.test(list),
      /queryKey: qk\.notifications\.unreadKind\(kind\),\n\s+queryFn: \(\) => fetchUnreadCount\(\[kind\]\)/.test(hooks), CO.DOSE_KIND],
    [true, true, 2, true, true, true, true, true, 'supplement_due'])
  check('collapse: its Archive and swipe archive every unread dose, loaded or not, through Read all of the kind ("N archived · Undo", Undo brings back exactly those ids); the armed swipe says "Archive all"',
    [/if \(doses\) archiveAll\.mutate\(\[DOSE_KIND\], \{ onError: \(\) => swipe\.reset\(\) \}\)/.test(list), /const archiveAll = useMarkAllNoticesRead\(\)/.test(list),
      /mutationFn: \(kinds\?: readonly NoticeKind\[\]\) => markAllNoticesRead\(kinds\)/.test(hooks), /if \(!ids\.length\) return\n[\s\S]{0,700}?\n\s+toast\.undo\(`\$\{ids\.length\} archived`, \(\) => back\.mutate\(\{ ids, rows, moves, total: ids\.length, read: false \}\)\)/.test(hooks),
      /mutationFn: \(v: Moved\) => setNoticesRead\(v\.ids, false\)/.test(hooks), /\{doses \? 'Archive all' : unread \? 'Archive' : 'Unread'\}/.test(list),
      /label=\{doses \? `Archive all \$\{doses\.total\}: /.test(list), /fetchNotices\(\{ limit: SHOP_LIMIT, tab: 'unread', kinds: SHOP_NOTICE_KINDS \}\)/.test(hooks)],
    [true, true, true, true, true, true, true, true])
  // Shown on the tap (THEME §7, 25.12.2026): the row changes tab and every count goes with it, before the write answers.
  {
    const M = require('../src/features/notifications/hooks/useNoticeMoves.ts'), { snapshotCache } = require('../src/shared/query/cachePatch.ts'), { qk } = require('../src/shared/query/keys.ts')
    const N = qk.notifications, fresh = () => new QueryClient()
    const note = (id, kind, day, read_at = null) => ({ id, kind, read_at, created_at: `2026-12-${day}T08:00:00Z` })
    const page = (rows, next = null) => ({ pages: [{ rows, next }], pageParams: [null] })
    const seed = () => {
      const c = fresh()
      c.setQueryData(N.feed('list', 'unread', 'all', 8), page([note('m2', 'title_trailer', 24), note('d1', 'supplement_due', 23), note('m1', 'title_trailer', 22)], { at: '2026-12-22T08:00:00Z', id: 'm1' }))
      c.setQueryData(N.feed('list', 'unread', 'media', 10), page([note('m2', 'title_trailer', 24), note('m1', 'title_trailer', 22)]))
      c.setQueryData(N.feed('list', 'archive', 'media', 10), page([note('m0', 'title_trailer', 20, '2026-12-21T08:00:00Z')]))
      c.setQueryData(N.unread(), 12); c.setQueryData(N.unread('media'), 9); c.setQueryData(N.unreadKind('supplement_due'), 1)
      c.setQueryData(N.groupCounts('unread'), { media: 9, food: 1, shop: 2 }); c.setQueryData(N.groupCounts('archive'), { media: 5, food: 0, shop: 0 })
      return c
    }
    const ids = (c, ...k) => c.getQueryData(N.feed(...k)).pages.flatMap(p => p.rows.map(x => x.id)).join()
    const state = c => [ids(c, 'list', 'unread', 'all', 8), ids(c, 'list', 'unread', 'media', 10), ids(c, 'list', 'archive', 'media', 10), c.getQueryData(N.unread()), c.getQueryData(N.unread('media')),
      c.getQueryData(N.groupCounts('unread')).media, c.getQueryData(N.groupCounts('archive')).media]
    const c = seed(), before = state(c)
    const move = M.moveOf(snapshotCache(c, N.all), { id: 'm2', read: true })
    M.showMoved(c, move)
    check('on the tap: an archived notice leaves every Unread list, stands in the Archive by time, and the bell, its tab and its heading count it at once (More stays)',
      [state(c), c.getQueryData(N.feed('list', 'unread', 'all', 8)).pages[0].next?.id, M.moveOf(snapshotCache(c, N.all), { id: 'm2', read: true }).moves],
      [['d1,m1', 'm1', 'm2,m0', 11, 8, 8, 6], 'm1', {}])
    M.showMoved(c, { ...move, read: false })
    check('…its Undo puts all of it back where it was', state(c), before)
    const d = seed(), cached = snapshotCache(d, N.all), rows = M.unreadOf(cached, K.kindsOfGroup('media'))
    M.showMoved(d, { ids: rows.map(n => n.id), rows, moves: M.readAllMoves(cached, rows, K.kindsOfGroup('media')), read: true })
    check('…Read all of a type takes its whole count (9, with 2 loaded) off the bell and the heading; the other types stay', state(d), ['d1', '', 'm2,m1,m0', 3, 0, 0, 14])
    check('…of every type, what each heading counts; the missed doses by their own count',
      [M.readAllMoves(cached, M.unreadOf(cached)), M.readAllMoves(cached, M.unreadOf(cached, ['supplement_due']), ['supplement_due'])], [{ media: 9, food: 1, shop: 2 }, { food: 1 }])
    check('…a count the owner\'s own tap changed never reads the lists again: they would still hold the notice (its write reads them once it has landed)',
      /if \(qc\.isMutating\(\{ predicate: m => String\(m\.options\.mutationKey\)\.startsWith\('notice_'\) \}\)\) last\.current = count\n\s+if \(last\.current !== undefined/.test(hooks)
        && (hooks.match(/instant: \{ root: ALL, patch: showMoved \}/g) || []).length === 2 && (hooks.match(/action: 'notice_(all_)?read(_undo)?'/g) || []).length === 4, true)
  }
  calls.length = 0
  fakeSupabase.from = () => chain({ data: [{ id: 'd1' }, { id: 'd2' }], error: null })
  const archived = await A.markAllNoticesRead(['supplement_due'])
  check('…markAllNoticesRead of the kind: every unread one of it, and answers the ids it archived', [archived, calls.find(c => c[0] === 'in'), calls.some(c => c[0] === 'is' && c[1] === 'read_at')],
    [['d1', 'd2'], ['in', 'kind', ['supplement_due']], true])

  // 1. The kept cache (persist.ts) may hold an older build's feed: a new page shape never crashes on it.
  const { qk } = require('../src/shared/query/keys.ts')
  check('1. the list\'s key changed with its page shape (v2), still under the prefix every list refresh uses',
    [qk.notifications.feed('list', 'unread', 'all', 8), JSON.stringify(qk.notifications.feed('list', 'unread', 'all', 8).slice(0, 2)) === JSON.stringify(qk.notifications.feeds())],
    [['notifications', 'feed', 'v2', 'list', 'unread', 'all', 8], true])
  let threw = null
  let oldRows = []
  try {
    oldRows = A.feedRows([[{ ...row }], undefined, 5, { rows: [{ ...row, id: '11111112-1111-1111-1111-111111111111' }, null, { id: 3 }], next: null }, { nope: true }])
    CO.collapseDoses(oldRows)
    CO.collapseDoses(A.feedRows(undefined))
  } catch (e) { threw = String(e) }
  check('1. an older build\'s page (a plain row list), a missing or odd page or row: the rows it has, never a crash', [threw, oldRows.map(r => r.id)],
    [null, [row.id, '11111112-1111-1111-1111-111111111111']])

  // 4. The kinds that wait for an answer or a fix.
  const WAITS = ['claude_key_rejected', 'connection_stopped', 'icloud_held', 'icloud_series_new', 'sign_in_failed', 'supplement_due']
  check('4. the kinds that wait for an answer or a fix: one list in the registry', [...K.NOTICE_WAITS].sort(), WAITS)
  const mig = (n) => read(`supabase/migrations/${fs.readdirSync(path.join(root, 'supabase/migrations')).find(f => f.startsWith(`${n}_`))}`)
  check('4. …each has a path in the database that archives it (its answer or its settle), so none sits in Unread for ever',
    [/n\.kind = 'sign_in_failed'/.test(mig(214)) && /sign_in_failed' and n\.service = 'tmdb' and n\.read_at is null/.test(mig(218)),
      /when 'anthropic' then 'claude_key_rejected'/.test(mig(218)),
      /function public\.supplement_taken_settle\(\)[\s\S]*?n\.kind = 'supplement_due' and n\.read_at is null/.test(mig(217)) && /function public\.supplement_skipped_settle\(\)[\s\S]*?n\.kind = 'supplement_due'/.test(mig(217)),
      /trg_icloud_import_series_answered/.test(mig(221)) && /n\.kind = 'icloud_series_new'/.test(mig(221)),
      /Send or Keep \(or the hold ending by itself\) archives that direction's held notice/.test(mig(221)) && /n\.kind = 'icloud_held' and n\.link_id is not distinct from p_calendar and n\.read_at is null/.test(mig(221)),
      /function public\.connections_settle_for\([\s\S]*?n\.kind = 'connection_stopped' and n\.read_at is null/.test(mig(248)),
      ['sign_in_expiring', 'claude_key_expiring', 'weekly_report_failed'].every(k => !K.NOTICE_WAITS.has(k))],
    [true, true, true, true, true, true, true])
  calls.length = 0
  const updates = []
  fakeSupabase.from = () => { const c = []; updates.push(c); const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res) => res({ error: null }) : (...a) => { c.push([k, ...a]); return q }) }); return q }
  await A.setNoticeActed(REPORT)
  const upd = (u) => u.find(x => x[0] === 'update')?.[1]
  check('4. opening one (its row or its push: setNoticeActed) marks a waiting kind acted on only, and every other kind read and acted',
    [updates.length, Object.keys(upd(updates[0])).sort(), updates[0].find(x => x[0] === 'not'), Object.keys(upd(updates[1])), updates[1].find(x => x[0] === 'in')],
    [2, ['acted_at', 'read_at'], ['not', 'kind', 'in', `(${[...K.NOTICE_WAITS].join(',')})`], ['acted_at'], ['in', 'kind', [...K.NOTICE_WAITS]]])
  const apiSrc = read('src/features/notifications/api/notificationsApi.ts')
  check('4. …the push landing and the row tap both go through that one write, which reads the one list; the row asks once',
    [/const \{ mutate \} = useActOnNotice\(\)/.test(landing), /mutationFn: \(id: string\) => setNoticeActed\(id\)/.test(hooks), /const act = useActOnNotice\(\)/.test(list),
      /if \(NOTICE_WAITS\.has\(n\.kind\) \? !n\.acted_at : !n\.acted_at \|\| unread\) act\.mutate\(n\.id\)/.test(list), /const waits = \[\.\.\.NOTICE_WAITS\]/.test(apiSrc),
      /export const NOTICE_WAITS: ReadonlySet<NoticeKind> = new Set\(NOTICE_KINDS\.filter\(k => k\.waits\)\.map\(k => k\.kind\)\)/.test(read('src/features/notifications/notificationKinds.ts'))],
    [true, true, true, true, true, true])

  // 5. Tapping a push (public/push-sw.js), run in node.
  await pushTapRuns()

  await pushSendRuns()
  await removedDeviceRuns()
  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { console.log(`  ✗ threw — ${e?.stack ?? e}`); process.exit(1) })

// public/push-sw.js's tap handler, run in node on a stand-in worker: which window it brings forward and where it goes.
async function pushTapRuns() {
  console.log('tapping a push (public/push-sw.js)')
  const SCOPE = 'https://lasciviens.github.io/Project_Daily/'
  const src = read('public/push-sw.js')
  const tap = async (wins, navigateThrows = false) => {
    const did = []
    const win = (w) => ({ url: w.url, controlled: w.controlled,
      focus: async () => { did.push(['focus', w.url]); return win(w) },
      navigate: async (u) => { did.push(['navigate', w.url, u]); if (navigateThrows) throw new TypeError('not controlled'); return null } })
    const handlers = {}
    const self = {
      addEventListener: (type, fn) => { handlers[type] = fn },
      registration: { scope: SCOPE },
      // The browser's own rule: without includeUncontrolled, only the windows this worker controls.
      clients: { matchAll: async (opts) => wins.filter(w => w.controlled || opts?.includeUncontrolled).map(win), openWindow: async (u) => { did.push(['openWindow', u]); return null } },
    }
    new Function('self', src)(self)
    let done
    handlers.notificationclick({ notification: { close: () => did.push(['close']), data: { url: '#/notifications' } }, waitUntil: (p) => { done = p } })
    await done
    return did
  }
  const app = { url: `${SCOPE}#/home`, controlled: true }
  const other = { url: 'https://lasciviens.github.io/another-project/', controlled: false }
  check('the app\'s window: focused first, then sent to the push\'s address', await tap([app]),
    [['close'], ['focus', app.url], ['navigate', app.url, `${SCOPE}#/notifications`]])
  check('a window of another project on the same github.io origin is never focused: a new app window opens', await tap([other]),
    [['close'], ['openWindow', `${SCOPE}#/notifications`]])
  check('no window: a new one opens at the address', await tap([]), [['close'], ['openWindow', `${SCOPE}#/notifications`]])
  check('navigating fails: the app stays in front as it was — never a second window', await tap([app], true),
    [['close'], ['focus', app.url], ['navigate', app.url, `${SCOPE}#/notifications`]])
  check('only the windows this worker controls are asked for', [/includeUncontrolled/.test(src.replace(/\/\/.*$/gm, '')), /matchAll\(\{ type: 'window' \}\)/.test(src)], [false, true])

  const arrive = async (payload, getNotifications) => {
    const did = []
    const handlers = {}
    const registration = { scope: SCOPE, showNotification: async (title, o) => { did.push(['show', title, o.tag, o.renotify]) } }
    if (getNotifications !== undefined) registration.getNotifications = getNotifications(did)
    new Function('self', src)({ addEventListener: (type, fn) => { handlers[type] = fn }, registration, clients: {} })
    let done
    handlers.push({ data: { json: () => payload }, waitUntil: (p) => { done = p } })
    await done
    return did
  }
  const shown = (did) => async (o) => { did.push(['ask', o.tag]); return [{ close: () => did.push(['close', 'a']) }, { close: () => did.push(['close', 'b']) }] }
  check('a push closes the shown notifications with its tag first, then shows itself (a repeat dose reminder replaces the last where the tag alone may not)',
    await arrive({ title: '💊 Kreatin 5 g not taken yet (08:00)', tag: 'supplements:2026-12-09', renotify: true }, shown),
    [['ask', 'supplements:2026-12-09'], ['close', 'a'], ['close', 'b'], ['show', '💊 Kreatin 5 g not taken yet (08:00)', 'supplements:2026-12-09', true]])
  check('…where getNotifications is missing or fails (the iPhone may lack it), it still shows, with the tag alone',
    [await arrive({ title: 'x', tag: 'notice:1' }), await arrive({ title: 'x', tag: 'notice:1' }, () => async () => { throw new Error('nope') })],
    [[['show', 'x', 'notice:1', false]], [['show', 'x', 'notice:1', false]]])
}

// The REAL push-send handler (TypeScript stripped) on a stand-in database, push service and clock: the morning push,
// the Now push and the digest as the cron calls them.
async function pushSendRuns() {
  console.log('push-send, run for real on a stand-in database')
  const SECRET = 'cron-secret-123456', OWNER = '99999999-9999-4999-8999-999999999999'
  const ENDPOINT = 'https://web.push.apple.com/PRIVATE-ENDPOINT-PATH', P256 = 'PRIVATE-P256DH-KEY', AUTH = 'PRIVATE-AUTH-SECRET'
  const phone = [{ id: 'p1', endpoint: ENDPOINT, p256dh: P256, auth: AUTH }]
  const code = require('sucrase').transform(pushSend.replace(/^import .*$/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
  const notice = (id, kind, extra = {}) => ({ id, kind, link_kind: null, link_id: null, service: kind === 'sign_in_failed' ? 'trakt' : null, due_on: null, subject: null, extra: null, ...extra })
  const [M1, N1, W1] = ['a1111111-1111-4111-8111-111111111111', 'b2222222-2222-4222-8222-222222222222', 'c3333333-3333-4333-8333-333333333333']
  async function run(o) {
    const T = Date.parse(o.at)
    const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(T) } static now() { return T } }
    const log = [], rpcs = [], sent = [], reads = []
    // Every read and write through from() is kept with its filters (eq, gte, lte, …), in order with the rpcs.
    const chain = (table) => {
      const ops = []
      // A count read (the push's `unread`, the app icon's badge: verify-app-badge) answers a number, as PostgREST does.
      const counts = () => ops.some(x => x[0] === 'select' && x[2]?.head === true)
      const answer = () => (counts() ? { count: 0, data: null, error: null }
        : table === 'notifications' ? { data: o.digestOnRecord ? [{ id: 'd' }] : [], error: null } : { data: [], error: null })
      reads.push({ table, ops })
      rpcs.push(['from', table, ops])
      const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res) => res(answer()) : k === 'maybeSingle' ? () => ({ then: (res) => res({ data: null, error: null }) }) : (...a) => { ops.push([k, ...a]); return q }) })
      return q
    }
    const db = {
      from: chain,
      rpc: async (name, args) => {
        rpcs.push([name, args])
        if (name === 'notifications_claim') return { data: (o.claims ?? {})[args.p_channel] ?? [], error: null }
        if (name === 'notifications_unclaim') return { data: args.p_ids.length, error: null }
        if (name === 'notify_delivery') return o.delivery ?? { data: '77777777-7777-4777-8777-777777777777', error: null }
        if (name === 'push_live_subscriptions') return o.live ?? { data: phone, error: null }
        if (name === 'notifications_release_due') return { data: 0, error: null }
        return { data: [], error: null }
      },
    }
    const webpush = {
      setVapidDetails: () => {},
      sendNotification: async (sub, payload) => {
        rpcs.push(['send', JSON.parse(payload)])
        if (o.send === 'fail' || o.send === 'gone') throw Object.assign(new Error(`Received unexpected response code ${sub.endpoint} ${sub.keys.p256dh}`), { statusCode: o.send === 'gone' ? 410 : 503, endpoint: sub.endpoint, body: sub.keys.auth })
        sent.push(JSON.parse(payload))
        return { statusCode: 201 }
      },
    }
    const env = { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k', VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', PUSH_CRON_SECRET: SECRET, HEVY_USER_ID: OWNER }
    let handler
    const con = { error: (...a) => log.push(a.map(String).join(' ')), log: () => {}, warn: (...a) => log.push(a.map(String).join(' ')) }
    new Function('Deno', 'createClient', 'webpush', 'Date', 'console', code)({ env: { get: k => env[k] }, serve: f => { handler = f } }, () => db, webpush, FakeDate, con)
    const res = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': SECRET }, body: JSON.stringify(o.body) }))
    const idx = (pred) => rpcs.findIndex(pred)
    return { status: res.status, body: await res.json(), rpcs, sent, log, idx, reads }
  }
  const morning = { trigger: 'morning' }
  const WED = '2026-12-09T07:00:00Z'

  let r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, digestOnRecord: true })
  const mp = r.sent.find(p => p.title === '🌅 Good morning')
  check('the morning push: no ids in its address, the day\'s tag, recorded before it goes',
    [mp?.url, mp?.tag, r.idx(x => x[0] === 'notify_delivery' && x[1].p_kind === 'morning_summary') < r.idx(x => x[0] === 'send'), /🔔 PlayStation sign-in ends in 7 days/.test(mp?.body ?? '')],
    ['#/home', 'morning:2026-12-09', true, true])
  // 248: a stopped connection leads the push, before the owner's own lines (a lock screen cuts a push at its end).
  r = await run({ at: WED, body: morning, digestOnRecord: true, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' }),
    notice(N1, 'connection_stopped', { service: 'trakt', due_on: '2026-12-07' })] } })
  const stopped = r.sent.find(p => p.title === '🌅 Good morning')
  check('the morning push with a stopped connection: it comes first, the rest as always; its record says the same',
    [stopped?.body, r.rpcs.find(x => x[0] === 'notify_delivery')?.[1].p_lines],
    ['🔔 Trakt has not fully synced since 07.12.2026 · no tasks planned today · 🔔 PlayStation sign-in ends in 7 days',
      ['🔔 Trakt has not fully synced since 07.12.2026', 'no tasks planned today', '🔔 PlayStation sign-in ends in 7 days']])
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, delivery: { data: null, error: null }, digestOnRecord: true })
  const back = r.rpcs.find(x => x[0] === 'notifications_unclaim')
  check('6. a second morning run the same day (notify_delivery answers null) sends no second morning push; the Morning notices it claimed wait for tomorrow; Now still goes',
    [r.sent.filter(p => p.title === '🌅 Good morning').length, back?.[1].p_ids, back?.[1].p_stamp === r.rpcs.find(x => x[0] === 'notifications_claim' && x[1].p_channel === 'push_morning')?.[1].p_now,
      r.rpcs.some(x => x[0] === 'notifications_claim' && x[1].p_channel === 'push_now'), r.body.morning],
    [0, [M1], true, true, 'already sent today'])
  // Review, 14.12.2026: devices exist but every one refused the morning push — the day's record is taken back (it was
  // the day's guard: kept, the morning was lost), and its Morning notices go back.
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, send: 'fail', digestOnRecord: true })
  const undo = r.rpcs.find(x => x[0] === 'notify_delivery_undo')
  check('1. devices > 0, all refused: the morning record is taken back (that id, this account, the run\'s stamp) after the send, and its Morning notices go back',
    [undo?.[1].p_notice, undo?.[1].p_user, undo?.[1].p_now === r.rpcs.find(x => x[0] === 'notify_delivery')?.[1].p_now,
      r.idx(x => x[0] === 'send') < r.idx(x => x[0] === 'notify_delivery_undo'), r.rpcs.filter(x => x[0] === 'notifications_unclaim').some(x => JSON.stringify(x[1].p_ids) === JSON.stringify([M1])), r.body.morning],
    ['77777777-7777-4777-8777-777777777777', OWNER, true, true, true, undefined])
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, send: 'gone', digestOnRecord: true })
  check('1. …the same when the only device is gone (410): no device took it', r.rpcs.some(x => x[0] === 'notify_delivery_undo'), true)
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, digestOnRecord: true })
  check('1. …a device took it: the record stays (no undo), nothing goes back', [r.rpcs.some(x => x[0] === 'notify_delivery_undo'), r.rpcs.some(x => x[0] === 'notifications_unclaim' && x[1].p_ids.includes(M1))], [false, false])
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, live: { data: [], error: null }, digestOnRecord: true })
  check('1. …no device at all: the record stays (the bell has it), nothing goes back', [r.rpcs.some(x => x[0] === 'notify_delivery'), r.rpcs.some(x => x[0] === 'notify_delivery_undo'), r.rpcs.some(x => x[0] === 'notifications_unclaim')], [true, false, false])
  r = await run({ at: WED, body: morning, delivery: { data: null, error: { code: 'XX000' } }, send: 'fail', digestOnRecord: true })
  check('1. …a record that failed (no id) is not undone, and nothing was sent', [r.rpcs.some(x => x[0] === 'notify_delivery_undo'), r.rpcs.filter(x => x[0] === 'send').length], [false, 0])
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, delivery: { data: null, error: { code: 'XX000' } }, digestOnRecord: true })
  check('6. …no record, no morning push: without the day\'s guard 258\'s catch-up would send it up to four times; its notices go back and it says so with a 503',
    [r.sent.filter(p => p.title === '🌅 Good morning').length, r.rpcs.some(x => x[0] === 'notifications_unclaim' && x[1].p_ids.includes(M1)), r.status, r.body.ok, r.body.morning], [0, true, 503, false, 'not recorded'])

  r = await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed'), notice(W1, 'claude_key_rejected', { service: 'anthropic' })] }, live: { data: null, error: { code: '42883', message: 'boom' } } })
  check('8. fails closed: when the live devices can\'t be read, nothing is sent (never to every stored row), the notices are claimed again next run, and it is logged',
    [r.rpcs.filter(x => x[0] === 'send').length, r.rpcs.find(x => x[0] === 'notifications_unclaim')?.[1].p_ids, r.log.some(l => /push_live_subscriptions failed \(42883\): no push sent/.test(l)),
      /from\('push_subscriptions'\)\s*\.select/.test(pushSend)],
    [0, [N1, W1], true, false])
  check('3. …and says so: 503 with ok false and a short reason (the cron\'s net._http_response shows it)', [r.status, r.body.ok, r.body.error], [503, false, 'the push devices could not be read: nothing sent'])
  r = await run({ at: WED, body: morning, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, live: { data: null, error: { code: '42883' } }, digestOnRecord: true })
  check('3. the morning reads the devices before its record: when they can\'t be read, no "delivered" record is written, its Morning notices go back, and it answers 503',
    [r.rpcs.some(x => x[0] === 'notify_delivery'), r.rpcs.find(x => x[0] === 'notifications_unclaim')?.[1].p_ids, r.rpcs.filter(x => x[0] === 'send').length, r.status, r.body.ok],
    [false, [M1], 0, 503, false])
  r = await run({ at: WED, body: morning, digestOnRecord: true })
  check('3. …and in a run that went, the devices are read before the record, which comes before the push; 200',
    [r.idx(x => x[0] === 'push_live_subscriptions') < r.idx(x => x[0] === 'notify_delivery'), r.idx(x => x[0] === 'notify_delivery') < r.idx(x => x[0] === 'send'), r.status], [true, true, 200])
  const newestLive = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
    .filter(f => /function public\.push_live_subscriptions\(/.test(read(`supabase/migrations/${f}`))).pop()
  const liveSig = (read(`supabase/migrations/${newestLive}`).match(/function public\.push_live_subscriptions\(([^)]*)\)\s*returns table \(([^)]*)\)/) || [])
  check('3. the stand-in answers as the newest push_live_subscriptions does (its argument and its columns), and push-send asks it that way',
    [newestLive, liveSig[1], liveSig[2], Object.keys(phone[0]), /rpc\('push_live_subscriptions', \{ p_user: userId \}\)/.test(pushSend)],
    ['223_push_devices.sql', 'p_user uuid', 'id uuid, endpoint text, p256dh text, auth text', ['id', 'endpoint', 'p256dh', 'auth'], true])
  r = await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed')] }, send: 'gone' })
  const prune = r.reads.find(x => x.table === 'push_subscriptions')
  check('7. a gone subscription (410) is removed — that row only — and logged with the status code only',
    [prune?.ops.map(x => x[0]), prune?.ops.find(x => x[0] === 'eq'), r.log.some(l => /removed a gone subscription \(410\)/.test(l)), r.log.join('\n').includes('PRIVATE'), r.body.ok],
    [['delete', 'eq'], ['eq', 'id', 'p1'], true, false, true])
  r = await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed')] }, send: 'fail' })
  const said = r.log.join('\n')
  check('7. a refused push is logged with its status code only — never the endpoint or the keys; its notice is claimed again',
    [/the push service refused a push \(503\)/.test(said), [ENDPOINT, 'PRIVATE', P256, AUTH].some(x => said.includes(x)), r.rpcs.find(x => x[0] === 'notifications_unclaim')?.[1].p_ids],
    [true, false, [N1]])
  const one = r.rpcs.find(x => x[0] === 'send')?.[1]
  check('1/5. a single Now notice\'s push: its own id in the address and its own tag', [one?.url, one?.tag], [`#/settings?tab=subscriptions&notice=${N1}`, `notice:${N1}`])

  const weekly = { trigger: 'notifications', digest: 'weekly' }
  const MON = '2026-12-07T07:00:30Z'
  r = await run({ at: MON, body: weekly, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] }, send: 'fail' })
  check('9. a digest no device took is not counted as the week\'s: no record, its notices claimed again',
    [r.rpcs.some(x => x[0] === 'notify_delivery'), r.rpcs.find(x => x[0] === 'notifications_unclaim')?.[1].p_ids, r.rpcs.find(x => x[0] === 'send')?.[1].tag], [false, [W1], 'digest:2026-12-07'])
  check('1. the digest, devices > 0, all refused: never recorded, so nothing to take back', r.rpcs.some(x => x[0] === 'notify_delivery_undo'), false)
  r = await run({ at: MON, body: weekly, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] } })
  check('9. …a digest that went is recorded after it went, with its words and what it carried',
    [r.idx(x => x[0] === 'send') < r.idx(x => x[0] === 'notify_delivery'), r.rpcs.find(x => x[0] === 'notify_delivery')?.[1].p_kind, r.rpcs.find(x => x[0] === 'notify_delivery')?.[1].p_notices, r.rpcs.some(x => x[0] === 'notifications_unclaim')],
    [true, 'weekly_digest', [W1], false])
  r = await run({ at: MON, body: weekly, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] }, live: { data: [], error: null } })
  check('9. …with no device at all it is recorded too (the bell has its notices), and nothing is claimed again', [r.rpcs.some(x => x[0] === 'notify_delivery'), r.rpcs.some(x => x[0] === 'notifications_unclaim')], [true, false])

  const weeklyClaim = (x) => x[0] === 'notifications_claim' && x[1].p_channel === 'push_weekly'
  const TUE = '2026-12-08T07:00:00Z'
  r = await run({ at: TUE, body: morning, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] } })
  check('9. Tuesday\'s morning run sends a digest no device took: the Weekly notices made before Monday 08:00 Oslo, while that week has no digest on record',
    [r.rpcs.find(weeklyClaim)?.[1].p_now, r.sent.find(p => /This week/.test(p.title))?.tag, r.rpcs.some(x => x[0] === 'notify_delivery' && x[1].p_kind === 'weekly_digest')],
    ['2026-12-07T07:00:00.000Z', 'digest:2026-12-08', true])
  // The digest's own read of the table (the pushes' unread counts read it too: select … head).
  const isOnRecord = (ops) => ops.some(x => x[0] === 'select' && x[1] === 'id' && x.length === 2)
  const onRecord = r.reads.find(x => x.table === 'notifications' && isOnRecord(x.ops))
  check('7. …"on record" reads this account\'s weekly_digest notices from Monday (Oslo) on, before the claim',
    [onRecord?.ops.filter(x => ['eq', 'gte', 'lte'].includes(x[0])), r.rpcs.findIndex(x => x[0] === 'from' && x[1] === 'notifications' && isOnRecord(x[2])) < r.rpcs.findIndex(weeklyClaim)],
    [[['eq', 'user_id', OWNER], ['eq', 'kind', 'weekly_digest'], ['gte', 'due_on', '2026-12-07']], true])
  r = await run({ at: TUE, body: morning, claims: { push_weekly: [notice(W1, 'follow_new_title')] }, digestOnRecord: true })
  check('9. …not when that week\'s digest went (it is on record)', r.rpcs.some(weeklyClaim), false)
  const runsOn = async (at) => (await run({ at, body: morning, claims: { push_weekly: [notice(W1, 'follow_new_title')] } })).rpcs.find(weeklyClaim)?.[1].p_now ?? 'none'
  check('9. …only on Tuesday: never on Monday (winter 08:00 or summer 09:00: the digest\'s own day), never mid-week (a kind switched to Weekly makes no Thursday digest), never on Sunday',
    [await runsOn(MON), await runsOn('2026-06-08T07:00:00Z'), await runsOn(WED), await runsOn('2026-12-10T07:00:00Z'), await runsOn('2026-12-13T07:00:00Z')],
    ['none', 'none', 'none', 'none', 'none'])
  check('9. …in summer time too, on Tuesday, back to Monday 08:00 Oslo (06:00 UTC)', await runsOn('2026-06-09T06:00:00Z'), '2026-06-08T06:00:00.000Z')
}

// src/security/accountState.ts's refreshThisDevicePush, run in node with its imports stood in: a device removed from
// Settings' list is told so at its next start (review, 14.12.2026: a forget that failed skipped the toast and the
// devices' refresh, so every switch still read on).
async function removedDeviceRuns() {
  console.log('a removed device, at its next start (src/security/accountState.ts)')
  const src = read('src/security/accountState.ts').replace(/^import [\s\S]*?from '[^']+'\n/gm, '').replace(/^export /gm, '')
  const code = require('sucrase').transform(src, { transforms: ['typescript'] }).code
  const start = async (o) => {
    const did = []
    const api = {
      toast: { info: (t) => did.push(['toast', t]) }, useCalendarStore: {}, forgetCalendarPrefs: () => {}, forgetLayouts: () => {}, forgetKeptAnswers: async () => {},
      fetchThisDeviceKind: async () => o.kind ?? 'mobile',
      readThisSubscription: async () => ({ endpoint: 'https://web.push.apple.com/x', unsubscribe: async () => { did.push(['unsubscribe']); return o.letGo ?? true } }),
      savePushSubscription: async () => o.saved ?? 'removed',
      forgetPushSubscription: async () => { did.push(['forget']); if (o.forgetFails) throw new Error('offline') },
    }
    const g = { navigator: { serviceWorker: {} }, window: { PushManager: function () {} } }
    const fn = new Function(...Object.keys(api), 'navigator', 'window', `${code}\nreturn refreshThisDevicePush`)(...Object.values(api), g.navigator, g.window)
    return { changed: await fn(), did }
  }
  let r = await start({ forgetFails: true })
  check('5. the browser let go but the forget failed: still told ("Removed on another device …") and the devices refresh (answers true)',
    [r.changed, r.did.map(x => x[0]), r.did.find(x => x[0] === 'toast')?.[1]], [true, ['unsubscribe', 'forget', 'toast'], 'Removed on another device — notifications are off here.'])
  r = await start({})
  check('5. …the forget went: the same', [r.changed, r.did.map(x => x[0])], [true, ['unsubscribe', 'forget', 'toast']])
  r = await start({ letGo: false })
  check('5. …the browser did not let go: no toast yet (the server keeps saying "removed" until it does)', [r.changed, r.did.map(x => x[0])], [true, ['unsubscribe']])
  r = await start({ kind: 'desktop', forgetFails: true })
  check('5. …a computer that removed itself says so in its own words', r.did.find(x => x[0] === 'toast')?.[1], 'Removed from the devices list — no pushes here.')
  const menu = read('src/shared/components/SettingsMenu.tsx'), settingsTab = read('src/features/notifications/components/NotificationSettings.tsx')
  check('the push switch is one shared component: Settings → Notifications renders its switch mode ("This device" with a Switch), the avatar menu and the More sheet its menu line; a computer keeps "Pushes go to mobile devices only"',
    [/<NotificationsControl mode="switch" \/>/.test(settingsTab), /<NotificationsControl \/>/.test(menu), /<NotificationsControl className=\{cx\(ROW, ROW_IDLE\)\} tile=\{icon => <RowIcon icon=\{icon\} tint=\{4\} \/>\} \/>/.test(read('src/app/shell/MoreSheet.tsx')),
      /if \(push\.mobile === false\) \{\n\s+return <p className=\{cx\(pad, 'text-meta text-fg-muted'\)\}>Pushes go to mobile devices only<\/p>/.test(menu),
      menu.indexOf('if (push.mobile === false)') < menu.indexOf("if (mode === 'switch')"), /<p className="text-body font-medium text-fg">This device<\/p>/.test(menu),
      /<Switch on=\{push\.enabled\} disabled=\{push\.busy\} label="Notifications on this device"/.test(menu)],
    [true, true, true, true, true, true, true])
  const listSrc = read('src/features/notifications/components/NotificationList.tsx')
  check('the opened dose group: the chevron before the time (one time column); an inner dose shows no archive icon on a touch screen (it swipes), keeps it for a mouse',
    [listSrc.indexOf('{doses && (open ? <ChevronUp') < listSrc.indexOf("{!shop && <span className=\"shrink-0 pt-px text-meta tabular-nums"),
      /className=\{cx\('shrink-0', inGroup && '\[@media\(pointer:coarse\)\]:hidden'\)\}/.test(listSrc), /inGroup=\{!readOnly\}/.test(listSrc)], [true, true, true])
  const boot = read('src/app/shell/useAppBootstrap.ts')
  check('5. the app\'s start refreshes the push devices when it answers true', /refreshThisDevicePush\(\)\.then\(changed => \{ if \(changed\) void qc\.invalidateQueries\(\{ queryKey: qk\.pushDevices\.all \}\) \}\)/.test(boot), true)
}
