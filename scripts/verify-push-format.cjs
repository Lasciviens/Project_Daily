#!/usr/bin/env node
/* Verification — the push's format (docs/iphone-web-integration.md → Declarative Web Push, 22.12.2026). Every push
 * push-send sends is one message every kind of receiver reads: the declarative format (`web_push: 8030`,
 * `notification`, `mutable`) for a browser that shows it itself, and the same words at the top for a service worker
 * from before it. public/push-sw.js reads both shapes, and the notification Safari hands it (`event.notification`).
 * The badge rule holds in every shape: the message never carries `app_badge`, so only the worker — under the
 * signed-in app's mark — puts a number on the icon.
 * The real push-send (TypeScript stripped) runs on a stand-in database and push service; the real worker runs on a
 * stand-in browser. The two parsers below are written from the sources the doc names: the W3C Push API's "declarative
 * push message parser" and WebKit's NotificationJSONParser.cpp as each Safari release branch has it. No push reaches
 * a phone from here.
 * Run: node scripts/verify-push-format.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const sucrase = require('sucrase')
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const K = require('../src/features/notifications/notificationKinds.ts')
const S = require('../src/features/supplements/supplementReminder.ts')

let ok = 0, bad = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) { ok++; console.log(`  ✓ ${name}`) } else { bad++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}
const unhandled = []
process.on('unhandledRejection', e => unhandled.push(String(e)))

const pushSend = read('supabase/functions/push-send/index.ts')
const sw = read('public/push-sw.js')
const noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const APP = 'https://lasciviens.github.io/Project_Daily/'
const SCOPE = APP

// ── The two readers of the format, from their sources ────────────────────────────────────────────────────────────
/** W3C Push API, "declarative push message parser" (§3.3.2): the notification a browser shows by itself, and
 *  `mutable` — read at the top only. 'failure': not a declarative push (it goes to the service worker as data). */
function specParse(text, base) {
  let m
  try { m = JSON.parse(text) } catch { return 'failure' }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return 'failure'
  if (m.web_push !== 8030) return 'failure'
  const n = m.notification
  if (!n || typeof n !== 'object' || Array.isArray(n)) return 'failure'
  if (typeof n.title !== 'string' || typeof n.navigate !== 'string') return 'failure'
  let navigate
  try { navigate = new URL(n.navigate, base).href } catch { return 'failure' }
  const out = { title: n.title, navigate, mutable: typeof m.mutable === 'boolean' ? m.mutable : false }
  if (typeof n.body === 'string') out.body = n.body
  if (typeof n.tag === 'string') out.tag = n.tag
  if (typeof n.renotify === 'boolean') out.renotify = n.renotify
  if ('data' in n) out.data = n.data
  return out
}
/** WebKit's NotificationJSONParser::parseNotificationPayload. `branch`: the Safari release branch — 621 (Safari 18.4
 *  to 18.6) reads `mutable` and `app_badge` inside `notification`; 622 (26.0, 26.1) `mutable` inside and `app_badge`
 *  at the top; 623 on (26.2 on) `mutable` at the top, else inside, and `app_badge` at the top. `navigate` must be a
 *  whole address (no base). A member of the wrong type fails the parse. */
function webkitParse(text, branch) {
  let m
  try { m = JSON.parse(text) } catch { return 'failure' }
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.web_push !== 8030) return 'failure'
  const n = m.notification
  if (!n || typeof n !== 'object' || Array.isArray(n)) return 'failure'
  if (typeof n.navigate !== 'string') return 'failure'
  let navigate
  try { navigate = new URL(n.navigate).href } catch { return 'failure' }
  if (typeof n.title !== 'string' || !n.title) return 'failure'
  for (const k of ['dir', 'lang', 'body', 'tag', 'icon']) if (k in n && typeof n[k] !== 'string') return 'failure'
  if ('icon' in n) { try { new URL(n.icon) } catch { return 'failure' } }
  if ('silent' in n && typeof n.silent !== 'boolean') return 'failure'
  const mutableAt = branch >= 623 ? ('mutable' in m ? m : n) : n
  if ('mutable' in mutableAt && typeof mutableAt.mutable !== 'boolean') return 'failure'
  const badgeAt = branch === 621 ? n : m
  const out = { title: n.title, navigate, body: n.body ?? '', tag: n.tag ?? '', mutable: mutableAt.mutable === true }
  if ('app_badge' in badgeAt) out.appBadge = badgeAt.app_badge
  if ('data' in n) out.data = n.data
  return out
}
const BRANCHES = [621, 622, 623, 624]

// ── push-send, run for real on a stand-in database and push service ──────────────────────────────────────────────
const SECRET = 'cron-secret-123456', OWNER = '99999999-9999-4999-8999-999999999999'
const phone = [{ id: 'p1', endpoint: 'https://web.push.apple.com/PRIVATE-ENDPOINT-PATH', p256dh: 'PRIVATE-P256DH-KEY', auth: 'PRIVATE-AUTH-SECRET' }]
const code = sucrase.transform(pushSend.replace(/^import .*$/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
const notice = (id, kind, extra = {}) => ({ id, kind, link_kind: null, link_id: null, service: kind === 'sign_in_failed' ? 'trakt' : null, due_on: null, subject: null, extra: null, ...extra })
const [M1, N1, N2, W1] = ['a1111111-1111-4111-8111-111111111111', 'b2222222-2222-4222-8222-222222222222', 'f6666666-6666-4666-8666-666666666666', 'c3333333-3333-4333-8333-333333333333']
const [S1, S2] = ['d4444444-4444-4444-8444-444444444444', 'e5555555-5555-4555-8555-555555555555']
async function run(o) {
  const T = Date.parse(o.at)
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(T) } static now() { return T } }
  const sent = [], raw = [], log = []
  const chain = (table) => {
    const ops = []
    // The two count reads: the unread notices (o.unread), and the dose notices a reminder re-opens (none here).
    const answer = () => (ops.some(x => x[0] === 'select' && x[2]?.head === true)
      ? (o.unread === 'error' ? { count: null, data: null, error: { code: '57014' } } : { count: ops.some(x => x[0] === 'in' && x[1] === 'dedupe_key') ? 0 : o.unread ?? 0, data: null, error: null })
      : { data: table === 'notifications' ? [{ id: 'd' }] : [], error: null })
    const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res) => res(answer()) : k === 'maybeSingle' ? () => ({ then: (res) => res({ data: null, error: null }) }) : (...a) => { ops.push([k, ...a]); return q }) })
    return q
  }
  const db = {
    from: chain,
    rpc: async (name, args) => {
      if (name === 'notifications_claim') return { data: (o.claims ?? {})[args.p_channel] ?? [], error: null }
      if (name === 'notifications_unclaim') return { data: args.p_ids.length, error: null }
      if (name === 'notify_delivery') return { data: '77777777-7777-4777-8777-777777777777', error: null }
      if (name === 'push_live_subscriptions') return { data: phone, error: null }
      if (name === 'notifications_release_due') return { data: 0, error: null }
      if (name === 'supplement_reminders_claim') return { data: o.doses ?? [], error: null }
      if (name === 'notify_supplement_due') return { data: 'push_now', error: null }
      if (name === 'notify_supplement_reopen') return { data: true, error: null }
      return { data: [], error: null }
    },
  }
  const webpush = { setVapidDetails: () => {}, sendNotification: async (_sub, payload) => { raw.push(payload); sent.push(JSON.parse(payload)); return { statusCode: 201 } } }
  const env = { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k', VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', PUSH_CRON_SECRET: SECRET, HEVY_USER_ID: OWNER }
  let handler
  const con = { error: (...a) => log.push(a.map(String).join(' ')), log: () => {}, warn: (...a) => log.push(a.map(String).join(' ')) }
  new Function('Deno', 'createClient', 'webpush', 'Date', 'console', code)({ env: { get: k => env[k] }, serve: f => { handler = f } }, () => db, webpush, FakeDate, con)
  const res = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': SECRET }, body: JSON.stringify(o.body) }))
  return { status: res.status, body: await res.json(), sent, raw, log }
}

// ── The worker, run for real on a stand-in browser ───────────────────────────────────────────────────────────────
const MARK = 'lasci-app-badge'
/** A push arriving at the worker. `event`: what the browser hands it. `mark: false`: a signed-out device. `badgeNever`:
 *  the browser's badge calls never answer (Safari while it hands a declarative push over). */
async function arrive(event, o = {}) {
  const did = [], handlers = {}
  const never = new Promise(() => {})
  const nav = { setAppBadge: (n) => { did.push(['set', n]); return o.badgeNever ? never : Promise.resolve() }, clearAppBadge: () => { did.push(['clear']); return o.badgeNever ? never : Promise.resolve() } }
  const held = new Set(o.mark === false ? [] : [MARK])
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn }, clients: {}, navigator: nav,
    caches: { has: async (n) => held.has(n) },
    registration: {
      scope: SCOPE,
      getNotifications: async (q) => { did.push(['shown-with-tag', q.tag]); return [{ close: () => did.push(['close']) }] },
      showNotification: async (title, opts) => { did.push(['show', title, opts]) },
    },
  }
  new Function('self', sw)(self)
  let done
  handlers.push({ ...event, waitUntil: (p) => { done = p } })
  const ended = await Promise.race([done.then(() => 'ended', () => 'failed'), new Promise(r => setTimeout(() => r('never ended'), 300))])
  return { did, ended }
}
const asData = (payload) => ({ data: { json: () => payload } })
/** Safari's hand-over of a declarative push: no data; the notification it is about to show (title, body, tag, navigate
 *  and data as its parser read them — its Notification has no `renotify`). */
const asProposed = (text, branch) => {
  const p = webkitParse(text, branch)
  return { data: null, notification: { title: p.title, body: p.body, tag: p.tag, navigate: p.navigate, data: p.data ?? null } }
}
async function tap(notification) {
  const did = [], handlers = {}
  const self = { addEventListener: (type, fn) => { handlers[type] = fn }, registration: { scope: SCOPE },
    clients: { matchAll: async () => [], openWindow: async (u) => { did.push(u); return null } } }
  new Function('self', sw)(self)
  let done
  handlers.notificationclick({ notification: { close: () => {}, ...notification }, waitUntil: (p) => { done = p } })
  await done
  return did[0]
}

;(async () => {
  const WED = '2026-12-09T07:05:00Z', MON = '2026-12-07T07:00:30Z'
  const dose = (id, day, time, title = 'Kreatin') => ({ schedule_id: id, title, dose_label: '5 g', dose_date: day, dose_time: time })
  // Every kind of push push-send sends: its three triggers, each shape of each.
  const runs = {
    'a Now push of one notice': await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed')] }, unread: 3 }),
    'a Now push of several': await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed'), notice(N2, 'streaming_arrival', { subject: 'Dune: Part Two', extra: 'Netflix' })] }, unread: 4 }),
    'Monday\'s digest': await run({ at: MON, body: { trigger: 'notifications', digest: 'weekly' }, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] }, unread: 2 }),
    'the morning push (and the Now push of its run)': await run({ at: WED, body: { trigger: 'morning' }, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })], push_now: [notice(N1, 'release_reminder', { subject: 'Dune: Part Three', due_on: '2026-12-18' })] }, unread: 5 }),
    'a dose reminder of one dose': await run({ at: WED, body: { trigger: 'supplements' }, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 1 }),
    'a dose reminder of several': await run({ at: WED, body: { trigger: 'supplements' }, doses: [dose(S1, '2026-12-09', '08:00:00'), dose(S2, '2026-12-09', '07:30:00', 'Zinc')], unread: 2 }),
    'a push whose count could not be read': await run({ at: WED, body: { trigger: 'notifications' }, claims: { push_now: [notice(N1, 'sign_in_failed')] }, unread: 'error' }),
  }
  const all = Object.entries(runs).flatMap(([name, r]) => r.sent.map((p, i) => ({ name, p, text: r.raw[i] })))
  const every = (fn) => all.filter(x => !fn(x)).map(x => `${x.name}: ${x.p.title}`)

  console.log('push-send: every push goes in the declarative format')
  check('each trigger sends its pushes: Now (one, several), the digest, the morning push with its Now push, the dose reminder (one, several)',
    Object.values(runs).map(r => r.sent.length), [1, 1, 1, 2, 1, 1, 1])
  check('every push is marked declarative (`web_push: 8030`, a number) and mutable, at the top and inside `notification`',
    every(({ p }) => p.web_push === 8030 && p.mutable === true && p.notification?.mutable === true), [])
  check('`notification` says what the push said before: the same title, body and tag; a dose reminder\'s renotify',
    every(({ p }) => p.notification.title === p.title && p.notification.body === p.body && p.notification.tag === p.tag && (p.notification.renotify === true) === (p.renotify === true)), [])
  check('…title never empty (WebKit refuses an empty one), and the dose reminders — only they — ask to alert again',
    [every(({ p }) => typeof p.title === 'string' && p.title.length > 0), all.filter(x => x.p.notification.renotify === true).map(x => x.p.tag)],
    [[], ['supplements:2026-12-09', 'supplements:2026-12-09']])
  check('`navigate` is the app\'s own address plus the push\'s route — a whole address, as WebKit needs — and `data.url` keeps the route for the worker',
    every(({ p }) => p.notification.navigate === `${APP}${p.url}` && p.notification.data.url === p.url && p.url.startsWith('#/')), [])
  check('…the pages are the ones each push opened before', all.map(x => x.p.notification.navigate), [
    `${APP}#/settings?tab=subscriptions&notice=${N1}`, `${APP}#/notifications`, `${APP}#/notifications`, `${APP}#/home`, `${APP}#/notifications?notice=${N1}`,
    `${APP}#/recipes?dose=${S1}&day=2026-12-09&at=08%3A00`, `${APP}#/recipes?dose=due&day=2026-12-09`, `${APP}#/settings?tab=subscriptions&notice=${N1}`])
  check('the count goes as `unread` at the top and in `notification.data` — the same number — and is left out of both when it can\'t be read',
    [every(({ p }) => p.notification.data.unread === p.unread), all.map(x => x.p.unread ?? null), 'unread' in all.at(-1).p.notification.data],
    [[], [3, 4, 2, 5, 5, 1, 2, null], false])
  check('no push carries `app_badge` — at the top, in `notification` or in `data` — so the system never sets the icon\'s number by itself',
    [every(({ text }) => !/app_?badge/i.test(text)), /app_badge/.test(noComments(pushSend)), /app_?badge/i.test(noComments(sw).replace(/[sS]etAppBadge|[cC]learAppBadge/g, ''))], [[], false, false])
  const TOP = ['body', 'mutable', 'notification', 'renotify', 'tag', 'title', 'unread', 'url', 'web_push']
  const INSIDE = ['body', 'data', 'mutable', 'navigate', 'renotify', 'tag', 'title']
  check('nothing is added to what a push carries: only these members, and every text in the new part is one the push carried before (or the app\'s address plus its route)',
    [every(({ p }) => Object.keys(p).every(k => TOP.includes(k)) && Object.keys(p.notification).every(k => INSIDE.includes(k)) && Object.keys(p.notification.data).every(k => ['url', 'unread'].includes(k))),
      every(({ p }) => [p.notification.title, p.notification.body, p.notification.tag, p.notification.data.url].every(v => [p.title, p.body, p.tag, p.url].includes(v)))], [[], []])
  check('nothing of a device goes in the message: no endpoint, no key', every(({ text }) => !/PRIVATE|push\.apple\.com|p256dh|"auth"/.test(text)), [])

  console.log('the browsers that know the format read it')
  check('the standard\'s parser (W3C Push API) takes every push: this title, body, tag and address, mutable',
    every(({ p, text }) => { const s = specParse(text, SCOPE); return s !== 'failure' && s.title === p.title && s.body === p.body && s.tag === p.tag && s.navigate === `${APP}${p.url}` && s.mutable === true }), [])
  check('WebKit\'s parser takes every push in each Safari release branch (621 = 18.4 to 18.6, 622 = 26.0 and 26.1, 623 = 26.2 and 26.3, 624 = 26.4 on): mutable, and no badge of its own',
    BRANCHES.map(b => every(({ p, text }) => { const w = webkitParse(text, b); return w !== 'failure' && w.title === p.title && w.body === p.body && w.tag === p.tag && w.navigate === `${APP}${p.url}` && w.mutable === true && !('appBadge' in w) })), [[], [], [], []])
  check('…what it shows by itself opens the page the worker\'s own tap opens (its scope plus `data.url`)',
    every(({ p, text }) => webkitParse(text, 624).navigate === `${SCOPE}${p.notification.data.url}`), [])
  check('the parsers here refuse what the sources refuse: no marker, another number, a relative address (WebKit), an empty title (WebKit), a member of the wrong type',
    [specParse('{"title":"x"}', SCOPE), specParse('{"web_push":"8030","notification":{"title":"x","navigate":"https://a.example/"}}', SCOPE),
      webkitParse('{"web_push":8030,"notification":{"title":"x","navigate":"#/home"}}', 624), specParse('{"web_push":8030,"notification":{"title":"x","navigate":"#/home"}}', SCOPE).navigate,
      webkitParse('{"web_push":8030,"notification":{"title":"","navigate":"https://a.example/"}}', 624), webkitParse('{"web_push":8030,"notification":{"title":"x","navigate":"https://a.example/","tag":3}}', 624),
      webkitParse('{"web_push":8030,"mutable":"yes","notification":{"title":"x","navigate":"https://a.example/"}}', 624)],
    ['failure', 'failure', 'failure', `${SCOPE}#/home`, 'failure', 'failure', 'failure'])
  check('a badge the message did carry would be read — inside `notification` by Safari 18.4 to 18.6, at the top from 26.0 — which is why it never does',
    [webkitParse('{"web_push":8030,"notification":{"title":"x","navigate":"https://a.example/","app_badge":"7"}}', 621).appBadge, webkitParse('{"web_push":8030,"app_badge":7,"notification":{"title":"x","navigate":"https://a.example/"}}', 622).appBadge,
      'appBadge' in webkitParse('{"web_push":8030,"unread":7,"notification":{"title":"x","navigate":"https://a.example/","data":{"unread":7}}}', 621),
      'appBadge' in webkitParse('{"web_push":8030,"unread":7,"notification":{"title":"x","navigate":"https://a.example/","data":{"unread":7}}}', 624)], ['7', 7, false, false])

  console.log('the message is built in one place, from the push\'s own fields')
  const consts = ['APP_URL', 'DECLARATIVE_PUSH', 'PUSH_ROUTE', 'PUSH_HOME', 'PUSH_MAX_BYTES', 'BADGE_MAX'].map(n => (pushSend.match(new RegExp(`^const ${n} = .*$`, 'm')) || [''])[0]).join('\n')
  const fn = (pushSend.match(/^function pushPayload\([\s\S]*?\n\}\n/m) || [''])[0]
  const isCount = (pushSend.match(/^const isCount = .*$/m) || [''])[0]
  const built = new Function(`${sucrase.transform(`${consts}\n${isCount}\n${fn}`, { transforms: ['typescript'] }).code}\nreturn { pushPayload, APP_URL, PUSH_ROUTE, PUSH_MAX_BYTES }`)()
  const plain = { title: '🔔 x', body: 'y', url: '#/home', tag: 'notice:1' }
  check('the app\'s address is fixed in the function (never a row\'s, a subscription\'s or a request\'s), and it is the worker\'s scope',
    [built.APP_URL, /const APP_URL = 'https:\/\/lasciviens\.github\.io\/Project_Daily\/'\n/.test(pushSend), /navigate: `\$\{APP_URL\}\$\{route\}`/.test(fn)], [APP, true, true])
  check('every push leaves through the one send, which builds the message once; nothing else signs a push',
    [/const message = JSON\.stringify\(pushPayload\(payload\)\)/.test(pushSend), (pushSend.match(/webpush\.sendNotification\(/g) || []).length, (pushSend.match(/pushPayload\(/g) || []).length], [true, 1, 2])
  check('a plain push in both shapes', built.pushPayload(plain),
    { web_push: 8030, notification: { title: '🔔 x', body: 'y', navigate: `${APP}#/home`, tag: 'notice:1', data: { url: '#/home' }, mutable: true }, mutable: true, ...plain })
  // The message is made of the push's named fields only (guardian, 22.12.2026): whatever else a payload carried —
  // the format's own members, a badge for the system, a key of its own — never reaches the push service.
  const forged = { ...plain, unread: 2, web_push: 1, mutable: false, app_badge: 7, extra: 'PRIVATE', icon: 'https://evil.example/i.png',
    notification: { title: 'forged', navigate: 'https://evil.example/', app_badge: '7', mutable: false, data: { url: 'https://evil.example/', unread: 9999 } } }
  check('a payload that itself carried `notification`, `web_push`, `mutable`, `app_badge` or a key of its own: none of them is sent — the message is exactly the one built from its title, body, route, tag and count',
    [built.pushPayload(forged), /app_?badge|forged|evil|PRIVATE/i.test(JSON.stringify(built.pushPayload(forged)))],
    [{ web_push: 8030, notification: { title: '🔔 x', body: 'y', navigate: `${APP}#/home`, tag: 'notice:1', data: { url: '#/home', unread: 2 }, mutable: true }, mutable: true, ...plain, unread: 2 }, false])
  const OLD = ['body', 'renotify', 'tag', 'title', 'unread', 'url']
  const fallbacks = { 'no title': { ...forged, title: '' }, 'a route of another shape': { ...forged, url: 'https://evil.example/' }, 'too big': { ...forged, body: 'å'.repeat(3000) } }
  check('…the same in each fallback to the old shape (no title, a route of another shape, too big): only the named fields, never the caller\'s `notification`, `web_push`, `mutable` or `app_badge`',
    Object.entries(fallbacks).map(([why, p]) => { const out = built.pushPayload(p); return [why, Object.keys(out).every(k => OLD.includes(k)), /app_?badge|forged|evil|PRIVATE|web_push|"notification"|"mutable"/i.test(JSON.stringify(out))] }),
    [['no title', true, false], ['a route of another shape', true, false], ['too big', true, false]])
  check('…no spread of the payload in the function: its fields are read by name', [/\.\.\.p\b/.test(fn), /return p\b/.test(fn)], [false, false])
  const odd = ['https://evil.example/', '//evil.example/#/home', '../another-project/', '#/a b', '#/a"b', '#/a<b', 'javascript:alert(1)', '#home', '', null, 5, '#/a\nb',
    '#//evil.example/', '#//', '#/a//b', '#/../../another-project/', '#/..', '#/a/../b', '#/a..b', '#/a:b', '#/javascript:alert', '#/%', '#/%2', '#/%zz', '#/a%2Gb', '#/a#b', '#/a\\b', '#/a@b']
  check('a route of another shape — another site, a second leading slash, `..`, a colon, a broken percent-escape — is never made into an address and never sent on: that push goes in the old shape, to Home',
    odd.map(url => { const out = built.pushPayload({ ...plain, url }); return [out.web_push, out.url, 'notification' in out] }).filter(x => JSON.stringify(x) !== JSON.stringify([undefined, '#/home', false])), [])
  check('…its other fields as they were', built.pushPayload({ ...plain, url: '#//evil.example/', unread: 4, renotify: true }), { title: '🔔 x', body: 'y', url: '#/home', tag: 'notice:1', renotify: true, unread: 4 })
  check('…and so does a push with no title (a declarative push must have one): the old shape, its own route kept', [built.pushPayload({ ...plain, title: '' }), built.pushPayload({ body: 'y', url: '#/shop' })],
    [{ title: '', body: 'y', url: '#/home', tag: 'notice:1' }, { title: '', body: 'y', url: '#/shop' }])
  check('a count that is no count is not copied into `notification.data`', [-1, 2.5, '3', null, true].map(unread => 'unread' in built.pushPayload({ ...plain, unread }).notification.data), [false, false, false, false, false])
  const big = { ...plain, body: 'å'.repeat(1000) }
  const fits = { ...plain, body: 'a'.repeat(1700) }
  const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length
  check('too big in both shapes (Apple takes 4 KB): it goes in the old shape alone, as before — counted in bytes, not characters',
    [built.PUSH_MAX_BYTES, JSON.stringify(built.pushPayload(big)) === JSON.stringify(big), built.pushPayload(fits).web_push, bytes(built.pushPayload(fits)) <= built.PUSH_MAX_BYTES, every(({ text }) => new TextEncoder().encode(text).length <= built.PUSH_MAX_BYTES)],
    [3800, true, 8030, true, []])
  const many = await run({ at: WED, body: { trigger: 'supplements' }, doses: Array.from({ length: 60 }, (_x, i) => dose(S1, '2026-12-09', `${String(8 + (i % 12)).padStart(2, '0')}:${String(i).padStart(2, '0')}:00`, `Supplement with a long name ${i}`)), unread: 1 })
  check('…a dose reminder that long (60 doses) is still sent, in the old shape, with its count and its page',
    [many.sent.length, many.sent[0]?.web_push, many.sent[0]?.title, many.sent[0]?.unread, many.sent[0]?.renotify, many.sent[0]?.url, many.body.sent],
    [1, undefined, '💊 60 supplements not taken yet', 1, true, '#/recipes?dose=due&day=2026-12-09', 1])

  // Every route the app builds for a push fits the pattern — or that push would lose the declarative shape.
  const routes = [
    ...K.NOTICE_KIND_NAMES.flatMap(kind => [
      K.noticeRoute({ kind, due_on: '2026-12-09', link_id: N1, link_kind: 'icloud_import_series' }),
      K.noticeRoute({ kind, due_on: null, link_id: null, link_kind: null }),
    ]).flatMap(r => [`#${r}`, `#${K.withNoticeId(r, N1)}`]),
    S.doseLink('2026-12-09', S1, '08:00'), S.doseLink('2026-12-09'), '#/home', '#/notifications',
  ]
  check('every address the app builds for a push — each kind\'s route, with and without its notice, a dose\'s (its time as `08%3A00`), Home, the center — fits the route pattern',
    [routes.length > 90, routes.filter(r => !built.PUSH_ROUTE.test(r)), routes.includes(`#/recipes?dose=${S1}&day=2026-12-09&at=08%3A00`), routes.includes(`#/daily?date=2026-12-09&view=diary&notice=${N1}`)], [true, [], true, true])
  check('…and so does every address the real pushes above carried', all.map(x => x.p.url).filter(r => !built.PUSH_ROUTE.test(r)), [])
  check('…no route the app builds uses a colon, `//` or `..`, which the pattern refuses', routes.filter(r => /:|\/\/|\.\./.test(r)), [])
  const swRoute = (sw.match(/^const ROUTE = (.*);$/m) || [])[1]
  check('the worker and push-send keep one route pattern', [swRoute, swRoute === String(built.PUSH_ROUTE)], [String(built.PUSH_ROUTE), true])

  console.log('the worker reads every shape (public/push-sw.js)')
  const shownBy = async (event, o) => (await arrive(event, o)).did.find(x => x[0] === 'show')
  const legacyOf = ({ web_push: _w, notification: _n, mutable: _m, ...rest }) => rest
  const newOnly = (p) => ({ web_push: p.web_push, notification: p.notification, mutable: p.mutable })
  const same = []
  for (const { name, p } of all) {
    const [both, old, fresh] = [await shownBy(asData(p)), await shownBy(asData(legacyOf(p))), await shownBy(asData(newOnly(p)))]
    if (JSON.stringify(both) !== JSON.stringify(old) || JSON.stringify(both) !== JSON.stringify(fresh) || both[1] !== p.title) same.push(name)
  }
  check('a browser that hands the message over (Android, an iPhone before iOS 18.4): the worker shows the same notification from the declarative part, from the old fields alone, and from both', same, [])
  const dosePush = runs['a dose reminder of one dose'].sent[0]
  check('…with what it showed before: title, body, the tag, renotify, and the route to open — and no `navigate` of its own, so its tap still comes to the worker',
    await shownBy(asData(dosePush)),
    ['show', '💊 Kreatin 5 g not taken yet (08:00)', { body: 'Tap to take it, skip it or snooze it.', icon: `${SCOPE}logo.svg`, badge: `${SCOPE}favicon.svg`, data: { url: `#/recipes?dose=${S1}&day=2026-12-09&at=08%3A00` }, tag: 'supplements:2026-12-09', renotify: true }])
  check('…then the icon\'s number, under the mark; without the mark (signed out) the notification shows and the icon is left alone',
    [(await arrive(asData(dosePush))).did.map(x => x[0]), (await arrive(asData(dosePush), { mark: false })).did.map(x => x[0]), (await arrive(asData(dosePush))).did.at(-1)],
    [['shown-with-tag', 'close', 'show', 'set'], ['shown-with-tag', 'close', 'show'], ['set', 1]])
  check('a message that claims the format but has no usable `notification` is read by its old fields; one with nothing at all still shows a notification',
    [(await shownBy(asData({ web_push: 8030, notification: 'x', title: 'old', url: '#/shop' }))).slice(1, 2), (await shownBy(asData({ web_push: 8030, notification: { title: '' }, title: 'old' })))[1],
      (await shownBy(asData({})))[1], (await shownBy({ data: null }))[1], (await shownBy({ data: { json: () => { throw new Error('not JSON') } } }))[1], (await shownBy(asData('text')))[1]],
    [['old'], 'old', "Lasci's Board", "Lasci's Board", "Lasci's Board", "Lasci's Board"])

  console.log('Safari from iOS 18.4 hands the worker the notification it will show')
  for (const b of BRANCHES) {
    const nowPush = all[0]
    const r = await arrive(asProposed(nowPush.text, b), { badgeNever: true })
    check(`branch ${b}: the worker shows nothing itself (the browser shows the push's own notification), closes the shown ones with the tag, and sets the number under the mark — without waiting for an answer Safari never gives`,
      [r.did, r.ended], [[['shown-with-tag', `notice:${N1}`], ['close'], ['set', 3]], 'ended'])
  }
  const zero = { ...all[0].p, unread: 0, notification: { ...all[0].p.notification, data: { ...all[0].p.notification.data, unread: 0 } } }
  check('…a count of 0 takes the badge off; a push without a count, or one that is no count, leaves it',
    [(await arrive(asProposed(JSON.stringify(zero), 624), { badgeNever: true })).did.at(-1), (await arrive(asProposed(all.at(-1).text, 624), { badgeNever: true })).did.map(x => x[0]),
      (await arrive({ data: null, notification: { title: 'x', tag: 't', data: { unread: '3' } } }, { badgeNever: true })).did.map(x => x[0])],
    [['clear'], ['shown-with-tag', 'close'], ['shown-with-tag', 'close']])
  check('…signed out (no mark): nothing is shown by the worker, and no number is set or cleared — the browser\'s own notification carries none either',
    [(await arrive(asProposed(all[0].text, 624), { mark: false, badgeNever: true })).did, (await arrive(asProposed(JSON.stringify(zero), 621), { mark: false, badgeNever: true })).ended],
    [[['shown-with-tag', `notice:${N1}`], ['close']], 'ended'])
  check('…the worker never offers a replacement there: showNotification has no `navigate`, and is not called while a notification was handed over',
    [/navigate\s*:/.test(noComments(sw)), /if \(p\.proposed\) \{[\s\S]*?await showBadge\(p\.unread, false\);\n\s+return;\n\s+\}\n\s+await self\.registration\.showNotification\(/.test(sw)], [false, true])

  console.log('tapping (public/push-sw.js)')
  check('a notification the worker showed opens its route on this app\'s page', [await tap({ data: { url: '#/notifications?notice=' + N1 } }), await tap({ data: { url: '#/home' } })],
    [`${SCOPE}#/notifications?notice=${N1}`, `${SCOPE}#/home`])
  check('one that carries only `navigate` (the browser\'s own, should its tap ever come to the worker) opens that route — only when the address is exactly this app\'s page',
    [await tap({ data: null, navigate: `${SCOPE}#/shop` }), await tap({ navigate: 'https://lasciviens.github.io/another-project/#/shop' }), await tap({ navigate: 'https://evil.example/Project_Daily/#/shop' }),
      await tap({ navigate: `${SCOPE}?x=1#/shop` }), await tap({ navigate: `${SCOPE}index.html#/shop` }), await tap({ navigate: 'not an address' }), await tap({ navigate: 7 })],
    [`${SCOPE}#/shop`, `${SCOPE}#/home`, `${SCOPE}#/home`, `${SCOPE}#/home`, `${SCOPE}#/home`, `${SCOPE}#/home`, `${SCOPE}#/home`])
  check('a route of another shape — another site, another project\'s path, a script, text with a space — opens Home: the address is always this app\'s page plus a route',
    await Promise.all(odd.map(url => tap({ data: { url } }))), odd.map(() => `${SCOPE}#/home`))
  check('…with no data at all: Home', [await tap({}), await tap({ data: 'x' })], [`${SCOPE}#/home`, `${SCOPE}#/home`])

  await new Promise(r => setTimeout(r, 0))
  check('nothing was left unhandled along the way', unhandled, [])
  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { console.log(`  ✗ threw — ${e?.stack ?? e}`); process.exit(1) })
