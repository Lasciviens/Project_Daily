#!/usr/bin/env node
/* Verification — the number on the app's icon (docs/features/notifications.md → Badge on the app icon; the owner's
 * choice of 22.12.2026). In the open app it follows the bell's unread count (useAppIconBadge → shared/push/appBadge.ts,
 * the bell's own query, the push switch's own state). With the app closed a push sets it: push-send adds `unread` —
 * the rows the bell counts, for that account — and public/push-sw.js takes only a whole number from 0 to 9999.
 * — and only while the signed-in app's mark is in Cache Storage. Signing out deletes that mark, then takes the badge
 * off. Everything runs in node on stand-ins: no browser, and no iPhone, shows a real badge here.
 * Run: node scripts/verify-app-badge.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const origLoad = Module._load
// One stand-in client, so the bell's own count read (fetchUnreadCount) can be compared with push-send's.
const fakeSupabase = {}
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: fakeSupabase }
  if (/shared\/utils\/requireUser$/.test(request)) return { requireUser: async () => ({ id: 'u' }) }
  return origLoad.apply(this, arguments)
}
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const sucrase = require('sucrase')
const K = require('../src/features/notifications/notificationKinds.ts')
const A = require('../src/features/notifications/api/notificationsApi.ts')
const B = require('../src/shared/push/appBadge.ts')
const { qk } = require('../src/shared/query/keys.ts')

let ok = 0, bad = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) { ok++; console.log(`  ✓ ${name}`) } else { bad++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}
const unhandled = []
process.on('unhandledRejection', e => unhandled.push(String(e)))
const tick = () => new Promise(r => setTimeout(r, 0))

/** A stand-in for the browser's badge: what was asked of it, in order. */
function badge(o = {}) {
  const did = []
  const nav = {}
  const end = () => (o.throws ? (() => { throw new Error('SecurityError') })() : o.rejects ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve())
  if (o.set !== false) nav.setAppBadge = (n) => { did.push(['set', n]); return end() }
  if (o.clear !== false) nav.clearAppBadge = () => { did.push(['clear']); return end() }
  return { nav, did }
}
/** A stand-in for Cache Storage: the caches it holds and what was asked of it (`log`: a list shared with a badge's). */
function cacheStore(names = [], o = {}) {
  const held = new Set(names), did = o.log ?? []
  const end = (v) => (o.throws ? (() => { throw new Error('SecurityError') })() : o.rejects ? Promise.reject(new Error('QuotaExceededError')) : Promise.resolve(v))
  const api = {
    open: (n) => { did.push(['open', n]); if (!o.throws && !o.rejects) held.add(n); return end({}) },
    delete: (n) => { did.push(['delete', n]); return end(o.throws || o.rejects ? false : held.delete(n)) },
    has: (n) => { did.push(['has', n]); return end(held.has(n)) },
  }
  return { api, did, names: () => [...held].sort() }
}
/** Runs `fn` with the page's `navigator` — and, when given, its `caches` — stood in (undefined: there is none). */
function onDevice(nav, fn, store) {
  const names = store === undefined ? ['navigator'] : ['navigator', 'caches']
  const before = names.map(n => Object.getOwnPropertyDescriptor(globalThis, n))
  const put = (n, value) => Object.defineProperty(globalThis, n, { value, configurable: true, writable: true })
  put('navigator', nav)
  if (store !== undefined) put('caches', store === null ? undefined : store)
  try { return fn() } finally { names.forEach((n, i) => { if (before[i]) Object.defineProperty(globalThis, n, before[i]); else delete globalThis[n] }) }
}

;(async () => {
  // ── 1. The page's badge (src/shared/push/appBadge.ts) ─────────────────────────────────────────────────────────
  console.log('the page sets and clears the badge')
  const page = (o, fn) => { const d = badge(o); onDevice(d.nav, fn); return d.did }
  check('a count shows as that number; 0 takes the badge off',
    [page({}, () => B.setAppIconBadge(3)), page({}, () => B.setAppIconBadge(0)), page({}, () => B.clearAppIconBadge())],
    [[['set', 3]], [['clear']], [['clear']]])
  check('never more than 9999', [page({}, () => B.setAppIconBadge(9999)), page({}, () => B.setAppIconBadge(123456)), B.APP_BADGE_MAX], [[['set', 9999]], [['set', 9999]], 9999])
  check('anything but a whole number from 0 up is ignored: the badge stays as it is',
    [-1, 2.5, NaN, Infinity, '3', null, undefined].map(v => page({}, () => B.setAppIconBadge(v))), [[], [], [], [], [], [], []])
  check('a browser with setAppBadge only clears with setAppBadge(0)',
    [page({ clear: false }, () => B.setAppIconBadge(0)), page({ clear: false }, () => B.clearAppIconBadge())], [[['set', 0]], [['set', 0]]])
  check('a browser without the Badging API, or with no navigator, does nothing and nothing throws',
    [page({ set: false, clear: false }, () => { B.setAppIconBadge(4); B.clearAppIconBadge() }), onDevice(undefined, () => { B.setAppIconBadge(4); B.clearAppIconBadge(); return 'quiet' })], [[], 'quiet'])
  const refused = [page({ rejects: true }, () => { B.setAppIconBadge(2); B.clearAppIconBadge() }), page({ throws: true }, () => { B.setAppIconBadge(2); B.clearAppIconBadge() })]
  await tick()
  check('a badge the device refuses (a rejected promise, a throw) is let go: nothing thrown, nothing left unhandled',
    [refused, unhandled], [[[['set', 2], ['clear']], [['set', 2], ['clear']]], []])

  const MARK = 'lasci-app-badge'
  const marked = async (names, o, fn) => { const s = cacheStore(names, o); await onDevice({}, fn, s.api); return [s.did, s.names()] }
  check('the mark that lets a push set the badge: an empty cache in Cache Storage, made and deleted by name',
    [B.APP_BADGE_MARK, await marked([], {}, () => B.allowPushBadge()), await marked([MARK, 'fonts'], {}, () => B.forbidPushBadge())],
    [MARK, [[['open', MARK]], [MARK]], [[['delete', MARK]], ['fonts']]])
  const quiet = [await onDevice({}, () => Promise.all([B.allowPushBadge(), B.forbidPushBadge()]), null),
    (await marked([MARK], { throws: true }, () => Promise.all([B.allowPushBadge(), B.forbidPushBadge()])))[0].map(x => x[0]),
    (await marked([MARK], { rejects: true }, () => Promise.all([B.allowPushBadge(), B.forbidPushBadge()])))[0].map(x => x[0])]
  await tick()
  check('…and neither ever throws: no Cache Storage, one that throws, one that refuses', [quiet, unhandled], [[[undefined, undefined], ['open', 'delete'], ['open', 'delete']], []])

  // ── 2. The hook (src/features/notifications/hooks/useAppIconBadge.ts), its real body on a stand-in useEffect ──
  console.log('the open app: the icon follows the bell\'s count')
  const hookSrc = read('src/features/notifications/hooks/useAppIconBadge.ts')
  const hookCode = sucrase.transform(hookSrc.replace(/^import [\s\S]*?from '[^']+'\n/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
  /** The hook as the bell renders it: each call is one render; an effect runs when one of its values changed. */
  function bell(o = {}) {
    const d = badge(o)
    // Each effect of a render in its own slot, in the order the hook declares them.
    const slots = []
    let at = 0
    const state = { pushOn: 'pushOn' in o ? o.pushOn : true }
    const useEffect = (fn, next) => { const i = at++; if (!slots[i] || next.some((v, j) => !Object.is(v, slots[i][j]))) { slots[i] = next; fn() } }
    // The mark's two calls land in the same list as the badge's, so their order shows; `marks` keeps them apart.
    const marks = []
    const mark = (word) => async () => { d.did.push([word]); marks.push(word) }
    const made = new Function('useEffect', 'useThisDeviceSubscribed', 'setAppIconBadge', 'allowPushBadge', 'forbidPushBadge', `${hookCode}\nreturn { useAppIconBadge, appIconBadgeFor, PAGE_OPENED_AT }`)(
      useEffect, () => state.pushOn, (n) => onDevice(d.nav, () => B.setAppIconBadge(n)), mark('allow'), mark('forbid'))
    const draw = (count, readAt) => { at = 0; made.useAppIconBadge(count, readAt); return d.did.splice(0) }
    return { state, marks, draw, render: (count, readAt) => draw(count, readAt).filter(x => x[0] !== 'allow' && x[0] !== 'forbid'), ...made }
  }
  const NOW = Date.now()
  let b = bell()
  check('the page knows when it opened (an answer read before that is a copy kept from an earlier visit)', [typeof b.PAGE_OPENED_AT, b.PAGE_OPENED_AT <= NOW, b.PAGE_OPENED_AT > NOW - 600_000], ['number', true, true])
  check('a count sets the badge; the same render again sets nothing; a new notice sets the new number',
    [b.render(2, NOW), b.render(2, NOW), b.render(3, NOW + 1000)], [[['set', 2]], [], [['set', 3]]])
  check('a read that answers the same count sets it again (a push may have changed the icon in between)', b.render(3, NOW + 2000), [['set', 3]])
  check('reading one counts down; reading the last takes the badge off; Undo brings it back', [b.render(2, NOW + 3000), b.render(1, NOW + 4000), b.render(0, NOW + 5000), b.render(1, NOW + 6000)],
    [[['set', 2]], [['set', 1]], [['clear']], [['set', 1]]])
  b = bell()
  check('no count yet, or only a copy kept from an earlier visit: the badge is left as it is (a push may have set a newer number)',
    [b.render(undefined, 0), b.render(5, b.PAGE_OPENED_AT - 60_000), b.render(0, b.PAGE_OPENED_AT - 60_000)], [[], [], []])
  check('…and the first read of this visit sets it', b.render(4, NOW), [['set', 4]])
  b = bell({ pushOn: false })
  check('notifications off on this device (the push switch): no badge, whatever the count — also over a kept copy', [b.render(4, NOW), b.render(7, NOW + 1000), bell({ pushOn: false }).render(5, 0)], [[['clear']], [['clear']], [['clear']]])
  b = bell({ pushOn: undefined })
  check('while the switch\'s state is still being read: a count waits, "nothing unread" still clears', [b.render(4, NOW), b.render(0, NOW + 1000)], [[], [['clear']]])
  b = bell({ pushOn: undefined })
  b.render(4, NOW)
  b.state.pushOn = true
  const turnedOn = b.render(4, NOW)
  b.state.pushOn = false
  check('the switch answers on: the waiting count shows at once; turned off: the badge goes at once', [turnedOn, b.render(4, NOW)], [[['set', 4]], [['clear']]])
  b = bell()
  const on = [b.draw(2, NOW), b.draw(3, NOW + 1000), b.draw(0, NOW + 2000)]
  b.state.pushOn = false
  check('notifications on here: the mark is made once (at this start), not at every read; turned off: the mark is deleted, then the badge cleared',
    [on, b.draw(0, NOW + 2000), b.marks], [[[['allow'], ['set', 2]], [['set', 3]], [['clear']]], [['forbid'], ['clear']], ['allow', 'forbid']])
  b = bell({ pushOn: undefined })
  const waiting = b.draw(4, NOW)
  b.state.pushOn = true
  check('while the switch\'s state is still being read the mark is left as it is; once it answers on, it is made', [waiting, b.draw(4, NOW)], [[], [['allow'], ['set', 4]]])
  check('the rule by itself (a number, 0 = off, null = leave it)',
    [b.appIconBadgeFor(3, 10, true, 5), b.appIconBadgeFor(0, 10, true, 5), b.appIconBadgeFor(3, 4, true, 5), b.appIconBadgeFor(undefined, 10, true, 5),
      b.appIconBadgeFor(3, 10, false, 5), b.appIconBadgeFor(3, 4, false, 5), b.appIconBadgeFor(3, 10, undefined, 5), b.appIconBadgeFor(0, 10, undefined, 5)],
    [3, 0, null, null, 0, 0, null, 0])

  const bellSrc = read('src/features/notifications/components/NotificationBell.tsx')
  const pushHook = read('src/shared/hooks/usePushNotifications.ts')
  const srcFiles = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(f => (f.isDirectory() ? srcFiles(`${dir}/${f.name}`) : /\.tsx?$/.test(f.name) ? [`${dir}/${f.name}`] : []))
  const callers = srcFiles('src').filter(f => /\buseAppIconBadge\(/.test(read(f).replace(/export function useAppIconBadge\(/, '')))
  check('one hook, used once, by the bell — with the bell\'s own query: its answer and when it was read (nothing is read twice)',
    [callers, (bellSrc.match(/useUnreadNotices\(/g) || []).length, /const read = useUnreadNotices\(\)\n\s+const answer = read\.data/.test(bellSrc), /useAppIconBadge\(answer, read\.dataUpdatedAt\)/.test(bellSrc)],
    [['src/features/notifications/components/NotificationBell.tsx'], 1, true, true])
  check('the hook itself reads nothing from the server: no query of its own, no client, no fetch',
    [/useQuery|useQueryClient|supabase|fetch\(/.test(hookSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), /import \{ useThisDeviceSubscribed \} from '..\/..\/..\/shared\/hooks\/usePushNotifications'/.test(hookSrc)], [false, true])
  const subscribedFn = (pushHook.match(/export function useThisDeviceSubscribed\(\)[\s\S]*?\n\}\n/) || [''])[0]
  check('"notifications on here" is the push switch\'s own state: one query for every switch and the badge (its key: that read, and the switch\'s own write), answered by the browser (no request), asked again when a switch comes on screen',
    [/queryKey: qk\.pushDevices\.subscription\(\)/.test(subscribedFn), /queryFn: \(\{ client \}\) => readSubscribedWithin\(SUBSCRIBED_WAIT_MS, \(\) => \{ void client\.invalidateQueries\(\{ queryKey: qk\.pushDevices\.subscription\(\) \}\) \}\)/.test(subscribedFn), /refetchOnMount: 'always'/.test(subscribedFn), /gcTime: 0/.test(subscribedFn),
      /const subscribed = useThisDeviceSubscribed\(\)/.test(pushHook), /enabled: subscribed === true/.test(pushHook), (pushHook.match(/qk\.pushDevices\.subscription\(\)/g) || []).length,
      /supabase/.test(read('src/shared/push/pushApi.ts').match(/export async function readThisSubscription[\s\S]*?\n\}\n/)?.[0] ?? 'supabase')],
    [true, true, true, true, true, true, 3, false])

  // ── 3. Every way the count changes reaches the bell's query ───────────────────────────────────────────────────
  console.log('every way the count changes')
  // The reads and a notice opened; Archive, Unread, Read all and their Undo (the list's own part, since 25.12.2026).
  const hooks = read('src/features/notifications/hooks/useNotifications.ts') + read('src/features/notifications/hooks/useUnread.ts') + read('src/features/notifications/hooks/useNoticeMoves.ts')
  const { QueryClient } = require('@tanstack/react-query')
  const qc = new QueryClient()
  qc.setQueryData(qk.notifications.unread('all'), 3)
  await qc.invalidateQueries({ queryKey: qk.notifications.all, refetchType: 'none' })
  check('a notice read, Read all, their Undo, a notice opened (its row or its push): each write refreshes the bell\'s count, which the badge follows',
    [qc.getQueryState(qk.notifications.unread('all'))?.isInvalidated, /const NOTICE_READS = \[qk\.notifications\.all, /.test(hooks),
      (hooks.match(/mutationFn: [^\n]*\b(setNoticesRead|markAllNoticesRead|setNoticeActed)\(/g) || []).length, (hooks.match(/invalidates: NOTICE_READS,/g) || []).length],
    [true, true, 6, 6])
  const unreadFn = (hooks.match(/export function useUnreadNotices\([\s\S]*?\n\}\n/) || [''])[0]
  check('a new notice while the app is open: the bell\'s count is read again every 5 minutes (and when the app comes back to the front, the query\'s own rule)',
    [/queryKey: qk\.notifications\.unread\(group\)/.test(unreadFn), /refetchInterval: 5 \* 60_000/.test(unreadFn), /refetchOnWindowFocus: false/.test(unreadFn)], [true, true, false])

  // ── 4. Signing out (src/security/accountState.ts's clearAccountState, run with its imports stood in) ──────────
  console.log('signing out')
  const accountSrc = read('src/security/accountState.ts')
  const accountCode = sucrase.transform(accountSrc.replace(/^import [\s\S]*?from '[^']+'\n/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
  const RUNTIME = ['weather-api', 'transit-api', 'tmdb-images', 'supabase-api']
  /** The real clearAccountState on a device: its badge, and its Cache Storage (null: none) holding the mark, the
   *  account's runtime caches and one that is nobody's (fonts). One list of what was asked, in order. */
  const signOut = async (o = {}) => {
    const d = badge(o)
    const s = o.noCaches ? null : cacheStore([MARK, 'fonts', ...RUNTIME], { log: d.did, throws: o.cachesThrow, rejects: o.cachesRefuse })
    const api = {
      toast: { info: () => {} }, useCalendarStore: { getState: () => ({ setAccessToken: () => {} }) }, forgetCalendarPrefs: () => {}, forgetLayouts: () => {}, forgetKeptAnswers: async () => {},
      fetchThisDeviceKind: async () => 'mobile', readThisSubscription: async () => null, savePushSubscription: async () => 'saved', forgetPushSubscription: async () => {},
      clearAppIconBadge: () => onDevice(d.nav, () => B.clearAppIconBadge()),
      forbidPushBadge: () => onDevice(d.nav, () => B.forbidPushBadge(), s ? s.api : null),
      caches: s ? s.api : undefined,
    }
    await new Function(...Object.keys(api), `${accountCode}\nreturn clearAccountState`)(...Object.values(api))()
    return { did: d.did, left: s ? s.names() : null }
  }
  let out = await signOut()
  check('sign-out deletes the mark first, then takes the badge off (it counted that account\'s notifications): a push that arrives afterwards finds no mark',
    [out.did.slice(0, 2), out.did.findIndex(x => x[0] === 'delete' && x[1] === MARK) < out.did.findIndex(x => x[0] === 'clear')], [[['delete', MARK], ['clear']], true])
  check('…its own cache clean-up leaves no mark behind — the mark and the account\'s runtime caches are gone, a cache that is nobody\'s stays',
    [out.left, out.did.filter(x => x[0] === 'delete').map(x => x[1]).sort()], [['fonts'], [MARK, ...RUNTIME].sort()])
  check('…where only setAppBadge exists it clears with 0; with no badge at all only the mark goes',
    [(await signOut({ clear: false })).did.slice(0, 2), (await signOut({ set: false, clear: false })).did.slice(0, 1)], [[['delete', MARK], ['set', 0]], [['delete', MARK]]])
  check('…a device that fails never stops it: no Cache Storage, one that throws or refuses, a badge that throws — the badge is still asked to clear',
    [(await signOut({ noCaches: true })).did, (await signOut({ cachesThrow: true })).did.slice(0, 2), (await signOut({ cachesRefuse: true })).did.slice(0, 2), (await signOut({ throws: true })).did.slice(0, 2)],
    [[['clear']], [['delete', MARK], ['clear']], [['delete', MARK], ['clear']], [['delete', MARK], ['clear']]])
  const accountFn = (accountSrc.match(/export async function clearAccountState\(\)[\s\S]*?\n\}\n/) || [''])[0]
  check('…from the one place every sign-out passes (the menu\'s and the More sheet\'s signOut, and a session that ended: SIGNED_OUT), awaited before the page reloads',
    [/import \{ clearAppIconBadge, forbidPushBadge \} from '..\/shared\/push\/appBadge'/.test(accountSrc), /await forbidPushBadge\(\)\n\s+try \{ clearAppIconBadge\(\) \} catch/.test(accountFn),
      /await clearAccountState\(\)[\s\S]*window\.location\.reload\(\)/.test(read('src/security/supabaseClient.ts')), /if \(event === 'SIGNED_OUT'\) \{ setLoading\(false\); void clearAccountState\(\) \}/.test(read('src/shared/hooks/useAuth.ts'))],
    [true, true, true, true])
  // Nothing else deletes the mark by accident: no sweep of Cache Storage anywhere, and every other delete names its cache.
  const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const appCode = [...srcFiles('src'), 'public/push-sw.js', 'vite.config.ts'].map(f => [f, code(f)])
  const deletes = appCode.flatMap(([f, c]) => [...c.matchAll(/caches\.delete\(([^)]*)\)/g)].map(m => `${f}: ${m[1]}`))
  check('nothing else deletes the mark: no code lists Cache Storage to sweep it, every other delete names its own cache, and no runtime cache of the worker has the mark\'s name',
    [appCode.filter(([, c]) => /caches\.keys\(/.test(c)).map(([f]) => f), deletes,
      [...code('vite.config.ts').matchAll(/cacheName: '([^']+)'/g)].map(m => m[1]).includes(MARK), /precache/.test(MARK), accountFn.includes("['weather-api', 'transit-api', 'tmdb-images', 'supabase-api'].map(name => caches.delete(name))")],
    [[], ["src/app/serviceWorkerUpdate.ts: 'supabase-api'", 'src/security/accountState.ts: name', 'src/shared/push/appBadge.ts: APP_BADGE_MARK'], false, false, true])

  // ── 5. The service worker (public/push-sw.js), run in node on a stand-in worker ───────────────────────────────
  console.log('the app closed: a push sets the badge (public/push-sw.js)')
  const sw = read('public/push-sw.js')
  const SCOPE = 'https://lasciviens.github.io/Project_Daily/'
  /** A push arriving at the worker. The device holds the signed-in app's mark unless `mark: false`; `caches: false`:
   *  no Cache Storage; `asked`: what the worker asked of it goes in the list too. */
  const arrive = async (payload, o = {}) => {
    const d = badge(o)
    const handlers = {}
    const s = cacheStore(o.mark === false ? ['fonts'] : [MARK, 'fonts'], { log: o.asked ? d.did : [], throws: o.cachesThrow, rejects: o.cachesRefuse })
    const self = { addEventListener: (type, fn) => { handlers[type] = fn }, clients: {},
      registration: { scope: SCOPE, showNotification: async (title) => { d.did.push(['show', title]); if (o.showFails) throw new Error('no permission') } } }
    if (o.navigator !== false) self.navigator = d.nav
    if (o.caches !== false) self.caches = s.api
    new Function('self', sw)(self)
    let done
    // `handed`: Safari from iOS 18.4 hands a declarative push over as the notification it will show, with no data.
    handlers.push({ ...(o.handed ? { data: null, notification: payload } : { data: { json: () => payload } }), waitUntil: (p) => { done = p } })
    await done.catch(() => { d.did.push(['failed']) })
    return d.did
  }
  const push = (unread) => ({ title: 'x', tag: 'notice:1', ...(unread === undefined ? {} : { unread }) })
  /** The same push in the declarative format, as push-send sends it (verify-push-format checks the real one). */
  const declared = (unread) => ({ web_push: 8030, mutable: true, notification: { title: 'x', body: '', navigate: `${SCOPE}#/home`, tag: 'notice:1', mutable: true, data: { url: '#/home', ...(unread === undefined ? {} : { unread }) } } })
  check('a push with a count: the notification is shown first (the iPhone needs every push to show one), then the icon says the count',
    [await arrive(push(3)), await arrive(push(1)), await arrive(push(9999))], [[['show', 'x'], ['set', 3]], [['show', 'x'], ['set', 1]], [['show', 'x'], ['set', 9999]]])
  check('a count of 0 takes the badge off (clearAppBadge; setAppBadge(0) where that is all there is)', [await arrive(push(0)), await arrive(push(0), { clear: false })], [[['show', 'x'], ['clear']], [['show', 'x'], ['set', 0]]])
  check('a push without the field leaves the badge as it is', [await arrive(push()), await arrive({ title: 'x' }), await arrive({})], [[['show', 'x']], [['show', 'x']], [['show', "Lasci's Board"]]])
  const notCounts = [-1, 10000, 2.5, 1e21, '3', '', null, true, false, [3], { n: 3 }, { valueOf: () => 3 }, '9999999999999999999999']
  check('the field is input: only a whole number from 0 to 9999 is taken — a negative, a fraction, a bigger one, text, null, true, a list or an object changes nothing, and the notification still shows',
    (await Promise.all(notCounts.map(v => arrive(push(v))))).map(did => JSON.stringify(did) === JSON.stringify([['show', 'x']])), notCounts.map(() => true))
  check('no Badging API in the worker (no setAppBadge, or no navigator at all): the push shows as before',
    [await arrive(push(3), { set: false, clear: false }), await arrive(push(3), { navigator: false }), await arrive(push(0), { navigator: false })], [[['show', 'x']], [['show', 'x']], [['show', 'x']]])
  check('a badge the device refuses never fails the push: the notification is up and the handler ends well',
    [await arrive(push(3), { rejects: true }), await arrive(push(3), { throws: true }), await arrive(push(0), { rejects: true })], [[['show', 'x'], ['set', 3]], [['show', 'x'], ['set', 3]], [['show', 'x'], ['clear']]])
  check('the mark: the notification shows first, then the worker asks Cache Storage for the app\'s mark by name, and only then sets the badge',
    [await arrive(push(3), { asked: true }), (sw.match(/const BADGE_MARK = '([^']+)';/) || [])[1], B.APP_BADGE_MARK], [[['show', 'x'], ['has', MARK], ['set', 3]], MARK, MARK])
  check('no mark (signed out: the browser keeps its subscription, so a push may still arrive): the notification shows and the badge is untouched — no number, and no clear either',
    [await arrive(push(3), { mark: false, asked: true }), await arrive(push(0), { mark: false }), await arrive(push(9999), { mark: false })], [[['show', 'x'], ['has', MARK]], [['show', 'x']], [['show', 'x']]])
  check('…the same when the mark can\'t be asked for: no Cache Storage in the worker, one that throws, one that refuses — the notification still shows',
    [await arrive(push(3), { caches: false }), await arrive(push(3), { cachesThrow: true }), await arrive(push(3), { cachesRefuse: true }), await arrive(push(0), { caches: false })], [[['show', 'x']], [['show', 'x']], [['show', 'x']], [['show', 'x']]])
  check('a push with no count, or one that is no count, never asks for the mark', [await arrive(push(), { asked: true }), await arrive(push('3'), { asked: true })], [[['show', 'x']], [['show', 'x']]])
  // The declarative format (22.12.2026): the count is in `notification.data.unread`, and the rule is the same one.
  check('a declarative push the browser hands over as a message: the notification first, then the count under the mark; 0 clears; no field or no count changes nothing',
    [await arrive(declared(3), { asked: true }), await arrive(declared(0)), await arrive(declared()), await arrive(declared('3')), await arrive(declared(10000))],
    [[['show', 'x'], ['has', MARK], ['set', 3]], [['show', 'x'], ['clear']], [['show', 'x']], [['show', 'x']], [['show', 'x']]])
  check('…no mark (signed out), or no Cache Storage: the notification shows and the badge is untouched — no number, and no clear either',
    [await arrive(declared(3), { mark: false, asked: true }), await arrive(declared(0), { mark: false }), await arrive(declared(3), { caches: false }), await arrive(declared(3), { cachesThrow: true })],
    [[['show', 'x'], ['has', MARK]], [['show', 'x']], [['show', 'x']], [['show', 'x']]])
  check('…a number the message names in another place is never taken: not `app_badge` (top or inside), not a count beside `data`',
    [await arrive({ ...declared(), app_badge: 7 }), await arrive({ ...declared(), notification: { ...declared().notification, app_badge: '7', unread: 7 } })], [[['show', 'x']], [['show', 'x']]])
  const handedOver = (unread) => declared(unread).notification
  check('a declarative push Safari hands over as the notification it will show: the worker shows none of its own, and sets the count only under the mark',
    [await arrive(handedOver(3), { handed: true, asked: true }), await arrive(handedOver(0), { handed: true }), await arrive(handedOver(), { handed: true }), await arrive(handedOver(-1), { handed: true })],
    [[['has', MARK], ['set', 3]], [['clear']], [], []])
  check('…no mark (signed out), no Cache Storage, or one that fails: nothing at all — the browser shows the push\'s own notification, which carries no number',
    [await arrive(handedOver(3), { handed: true, mark: false, asked: true }), await arrive(handedOver(0), { handed: true, mark: false }), await arrive(handedOver(3), { handed: true, caches: false }),
      await arrive(handedOver(3), { handed: true, cachesRefuse: true })], [[['has', MARK]], [], [], []])
  check('…a badge the device refuses there (a rejected promise, a throw) fails nothing', [await arrive(handedOver(3), { handed: true, rejects: true }), await arrive(handedOver(3), { handed: true, throws: true })], [[['set', 3]], [['set', 3]]])
  check('the worker, the page and push-send keep one bound',
    [(sw.match(/const BADGE_MAX = (\d+);/) || [])[1], (read('supabase/functions/push-send/index.ts').match(/const BADGE_MAX = (\d+)\n/) || [])[1], String(B.APP_BADGE_MAX)], ['9999', '9999', '9999'])

  // ── 6. push-send: the count a push carries ────────────────────────────────────────────────────────────────────
  await pushSendRuns()

  // ── 7. "Notifications on here" never waits for a service worker without a limit (22.12.2026) ─────────────────
  {
    const P = require('../src/shared/push/pushApi.ts')
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const withWorker = ready => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { ready } } })
    // No worker gets ready: not known yet, within the wait — and never an endless read.
    let makeReady = () => {}
    withWorker(new Promise(resolve => { makeReady = resolve }))
    let late = 0
    const started = Date.now()
    const unknown = await P.readSubscribedWithin(30, () => { late++ })
    check('no service worker ready in time: "not known yet" (null) after the wait, not an endless read', [unknown, Date.now() - started < 1000, late], [null, true, 0])
    makeReady({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.com/made-up' }) } })
    await tick(); await tick()
    check('…and it is read again when a worker does get ready', late, 1)
    // A worker that is ready answers at once, with the browser's own answer.
    withWorker(Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.com/made-up' }) } }))
    const on = await P.readSubscribedWithin(30)
    withWorker(Promise.resolve({ pushManager: { getSubscription: async () => null } }))
    const off = await P.readSubscribedWithin(30)
    check('a ready worker answers with the browser\'s own subscription state', [on, off, P.SUBSCRIBED_WAIT_MS], [true, false, 2000])
    if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator
    check('the hook maps "not known yet" to undefined, which the badge leaves alone', /\}\)\.data \?\? undefined\n\}/.test(read('src/shared/hooks/usePushNotifications.ts')), true)
  }

  await tick()
  check('nothing was left unhandled along the way', unhandled, [])
  console.log(`\n${ok} passed, ${bad} failed`)
  process.exit(bad ? 1 : 0)
})().catch(e => { console.log(`  ✗ threw — ${e?.stack ?? e}`); process.exit(1) })

// The REAL push-send handler (TypeScript stripped) on a stand-in database, push service and clock, as the cron calls it.
async function pushSendRuns() {
  console.log('push-send: every push carries the bell\'s unread count')
  const pushSend = read('supabase/functions/push-send/index.ts')
  const kindsSrc = read('src/features/notifications/notificationKinds.ts')
  const union = [...(kindsSrc.match(/export type NoticeKind =([\s\S]*?)\nexport /)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map(m => m[1])
  const sorted = (l) => [...l].sort()
  check('one list of kinds for the count: every kind of the type, exactly the ones the bell counts (NOTICE_KIND_SET, the registry), no kind twice',
    [sorted(K.NOTICE_KIND_NAMES), sorted(K.NOTICE_KIND_NAMES), K.NOTICE_KIND_NAMES.length, /const NOTICE_KIND_FLAGS: Record<NoticeKind, true> = \{/.test(kindsSrc)],
    [sorted(union), sorted(K.NOTICE_KIND_SET), new Set(K.NOTICE_KIND_NAMES).size, true])
  const block = s => (s.match(/\/\/ <notification-text>\n([\s\S]*?)\/\/ <\/notification-text>/) || [])[1]
  check('…and push-send carries that list in the registry\'s block, verbatim', [!!block(pushSend) && block(pushSend) === block(kindsSrc), /export const NOTICE_KIND_NAMES = /.test(block(pushSend) ?? '')], [true, true])

  const SECRET = 'cron-secret-123456', OWNER = '99999999-9999-4999-8999-999999999999'
  const phone = [{ id: 'p1', endpoint: 'https://web.push.apple.com/PRIVATE-ENDPOINT-PATH', p256dh: 'PRIVATE-P256DH-KEY', auth: 'PRIVATE-AUTH-SECRET' }]
  const code = sucrase.transform(pushSend.replace(/^import .*$/gm, '').replace(/^export /gm, ''), { transforms: ['typescript'] }).code
  const notice = (id, kind, extra = {}) => ({ id, kind, link_kind: null, link_id: null, service: kind === 'sign_in_failed' ? 'trakt' : null, due_on: null, subject: null, extra: null, ...extra })
  const [M1, N1, W1] = ['a1111111-1111-4111-8111-111111111111', 'b2222222-2222-4222-8222-222222222222', 'c3333333-3333-4333-8333-333333333333']
  const [S1, S2] = ['d4444444-4444-4444-8444-444444444444', 'e5555555-5555-4555-8555-555555555555']
  const isHead = (ops) => ops.some(x => x[0] === 'select' && x[2]?.head === true)
  const isReopen = (ops) => ops.some(x => x[0] === 'in' && x[1] === 'dedupe_key')
  async function run(o) {
    const T = Date.parse(o.at)
    const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(T) } static now() { return T } }
    const log = [], events = [], sent = [], counts = [], waits = []
    const chain = (table) => {
      const ops = []
      const answer = () => {
        if (table !== 'notifications' || !isHead(ops)) return { data: table === 'notifications' ? [{ id: 'd' }] : [], error: null }
        const reopen = isReopen(ops)
        counts.push({ reopen, ops })
        events.push(reopen ? 'count-reopened' : 'count')
        const a = reopen ? o.reopened : o.unread
        if (a === 'throws') throw new Error('PRIVATE network detail')
        // A read given up after its wait, as the pinned client answers it: an error with an empty code.
        if (a === 'timeout') return { count: null, data: null, error: { code: '', message: 'AbortError: PRIVATE detail', details: '', hint: '' } }
        if (a === 'error') return { count: null, data: null, error: { code: '57014', message: 'PRIVATE detail' } }
        return { count: a === undefined ? 0 : a, data: null, error: null }
      }
      const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res, rej) => { try { res(answer()) } catch (e) { rej(e) } }
        : k === 'maybeSingle' ? () => ({ then: (res) => res({ data: null, error: null }) }) : (...a) => { ops.push([k, ...a]); return q }) })
      return q
    }
    const db = {
      from: chain,
      rpc: async (name, args) => {
        events.push(name)
        if (name === 'notifications_claim') return { data: (o.claims ?? {})[args.p_channel] ?? [], error: null }
        if (name === 'notifications_unclaim') return { data: args.p_ids.length, error: null }
        if (name === 'notify_delivery') return { data: '77777777-7777-4777-8777-777777777777', error: null }
        if (name === 'push_live_subscriptions') return o.live ?? { data: phone, error: null }
        if (name === 'notifications_release_due') return { data: 0, error: null }
        if (name === 'supplement_reminders_claim') return { data: o.doses ?? [], error: null }
        if (name === 'notify_supplement_due') return { data: 'push_now', error: null }
        if (name === 'notify_supplement_reopen') return { data: true, error: null }
        return { data: [], error: null }
      },
    }
    const webpush = { setVapidDetails: () => {}, sendNotification: async (_sub, payload) => { events.push('send'); sent.push(JSON.parse(payload)); return { statusCode: 201 } } }
    const env = { SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'k', VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', PUSH_CRON_SECRET: SECRET, HEVY_USER_ID: OWNER }
    let handler
    const con = { error: (...a) => log.push(a.map(String).join(' ')), log: () => {}, warn: (...a) => log.push(a.map(String).join(' ')) }
    // AbortSignal.timeout as the function asks for it: the wait it names, and a real signal back.
    const Signals = { timeout: (ms) => { waits.push(ms); return AbortSignal.timeout(ms) } }
    new Function('Deno', 'createClient', 'webpush', 'Date', 'console', 'AbortSignal', code)({ env: { get: k => env[k] }, serve: f => { handler = f } }, () => db, webpush, FakeDate, con, Signals)
    const res = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': SECRET }, body: JSON.stringify(o.body) }))
    return { status: res.status, body: await res.json(), sent, log, events, counts, waits }
  }
  const WED = '2026-12-09T07:05:00Z', MON = '2026-12-07T07:00:30Z'
  const now = { trigger: 'notifications' }
  const one = { push_now: [notice(N1, 'sign_in_failed')] }

  let r = await run({ at: WED, body: now, claims: one, unread: 3 })
  check('a Now push carries `unread`: the count, read after the notices were claimed and before the push goes', [r.sent.length, r.sent[0]?.unread, r.events.indexOf('notifications_claim') < r.events.indexOf('count'), r.events.indexOf('count') < r.events.indexOf('send')], [1, 3, true, true])
  const counted = r.counts[0]?.ops
  check('the count is this account\'s unread notices of the kinds the app shows — one exact count, no rows read; the service role names the account',
    [counted?.[0], counted?.filter(x => !['select', 'in', 'abortSignal'].includes(x[0])), sorted(counted?.find(x => x[0] === 'in' && x[1] === 'kind')?.[2] ?? []), r.counts.length],
    [['select', 'id', { count: 'exact', head: true }], [['eq', 'user_id', OWNER], ['is', 'read_at', null]], sorted(K.NOTICE_KIND_NAMES), 1])
  check('the count never holds the push: the read carries a signal that gives up after 3 seconds',
    [counted?.at(-1)?.[0], counted?.at(-1)?.[1] instanceof AbortSignal, r.waits], ['abortSignal', true, [3000]])
  // The bell's own read, on the stand-in client: the same rows (its account comes from the browser's own rights).
  const bellOps = []
  fakeSupabase.from = (table) => { bellOps.push(['from', table]); const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (res) => res({ count: 3, error: null }) : (...a) => { bellOps.push([k, ...a]); return q }) }); return q }
  const bellCount = await A.fetchUnreadCount()
  check('…the rows the bell counts (fetchUnreadCount): the same table, unread, the same kinds',
    [bellCount, bellOps[0], bellOps.find(x => x[0] === 'is'), sorted(bellOps.find(x => x[0] === 'in' && x[1] === 'kind')?.[2] ?? [])],
    [3, ['from', 'notifications'], ['is', 'read_at', null], sorted(counted?.find(x => x[0] === 'in' && x[1] === 'kind')?.[2] ?? [])])
  // Since 22.12.2026 the push also carries the declarative format beside them (verify-push-format): `web_push`,
  // `notification`, `mutable`. The count is in `notification.data` too — and never as `app_badge`, at the top or inside,
  // which the system would put on the icon with none of the worker's checks.
  check('the other fields of the push are as before', [Object.keys(r.sent[0] ?? {}).filter(k => !['web_push', 'notification', 'mutable'].includes(k)).sort(), r.sent[0]?.tag], [['body', 'tag', 'title', 'unread', 'url'], `notice:${N1}`])
  check('the declarative part carries the same count for the worker (`notification.data.unread`), and no `app_badge` anywhere: only the worker, under the mark, sets the number',
    [r.sent[0]?.notification?.data?.unread, Object.keys(r.sent[0] ?? {}).sort(), Object.keys(r.sent[0]?.notification ?? {}).sort(), Object.keys(r.sent[0]?.notification?.data ?? {}).sort(), /app_?badge/i.test(JSON.stringify(r.sent[0]))],
    [3, ['body', 'mutable', 'notification', 'tag', 'title', 'unread', 'url', 'web_push'], ['body', 'data', 'mutable', 'navigate', 'tag', 'title'], ['unread', 'url'], false])

  r = await run({ at: WED, body: now, claims: one, unread: 0 })
  check('nothing unread says 0 (the worker takes the badge off)', [r.sent[0]?.unread, 'unread' in (r.sent[0] ?? {})], [0, true])
  r = await run({ at: WED, body: now, claims: one, unread: 12000 })
  check('never more than 9999', r.sent[0]?.unread, 9999)

  r = await run({ at: WED, body: { trigger: 'morning' }, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })], push_now: [notice(N1, 'sign_in_failed')] }, unread: 4 })
  check('the morning push carries it (read after its record — a morning summary is written read — and before it goes), and so does the Now push of the same run',
    [r.sent.map(p => [p.title === '🌅 Good morning', p.unread]), r.events.indexOf('notify_delivery') < r.events.indexOf('count'), r.events.indexOf('count') < r.events.indexOf('send'), r.counts.length],
    [[[true, 4], [false, 4]], true, true, 2])
  r = await run({ at: MON, body: { trigger: 'notifications', digest: 'weekly' }, claims: { push_weekly: [notice(W1, 'follow_new_title', { subject: 'Heat' })] }, unread: 2 })
  check('Monday\'s digest carries it; its own record (written read, after the push) is not in it', [r.sent[0]?.unread, r.sent[0]?.tag, r.events.indexOf('count') < r.events.indexOf('notify_delivery')], [2, 'digest:2026-12-07', true])

  const sup = { trigger: 'supplements' }
  const dose = (id, day, time, title = 'Kreatin') => ({ schedule_id: id, title, dose_label: '5 g', dose_date: day, dose_time: time })
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 2, reopened: 0 })
  check('a dose reminder carries it: its notice is written before the count (so a first reminder is in it)',
    [r.sent[0]?.unread, r.sent[0]?.tag, r.events.indexOf('notify_supplement_due') < r.events.indexOf('count'), r.events.indexOf('count-reopened') < r.events.indexOf('send'), r.events.indexOf('send') < r.events.indexOf('notify_supplement_reopen')],
    [2, 'supplements:2026-12-09', true, true, true])
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00'), dose(S2.toUpperCase(), '2026-12-09', '07:30', 'Zinc'), dose(S2, '2026-12-08', '23:45:00', 'Magnesium')], unread: 2, reopened: 1 })
  const reopen = r.counts.find(c => c.reopen)?.ops
  check('a repeat reminder re-opens its archived notice after the push went: the count already includes it',
    [r.sent[0]?.unread, r.events.filter(e => e === 'notify_supplement_reopen').length], [3, 3])
  check('…found as the database will: this account\'s read supplement_due notices with these doses\' keys, of the reminder\'s own Oslo day only (yesterday\'s late dose is not re-opened)',
    [reopen?.[0], reopen?.slice(1, -1)],
    [['select', 'id', { count: 'exact', head: true }], [['eq', 'user_id', OWNER], ['eq', 'kind', 'supplement_due'], ['not', 'read_at', 'is', null],
      ['in', 'dedupe_key', [`supplement_due:${S1}:2026-12-09:0800`, `supplement_due:${S2}:2026-12-09:0730`]]]])
  check('…both reads give up after 3 seconds', [reopen?.at(-1)?.[0], reopen?.at(-1)?.[1] instanceof AbortSignal, r.waits], ['abortSignal', true, [3000, 3000]])
  const migs = fs.readdirSync(path.join(root, 'supabase/migrations')).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  const newest = (name) => migs.filter(f => new RegExp(`create or replace function public\\.${name}\\(`).test(read(`supabase/migrations/${f}`))).pop()
  const fnSql = (name) => (read(`supabase/migrations/${newest(name)}`).match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`)) || [''])[0]
  const reopenSql = fnSql('notify_supplement_reopen'), dueSql = fnSql('notify_supplement_due')
  const keySql = "'supplement_due:' || p_schedule::text || ':' || to_char(p_date, 'YYYY-MM-DD') || ':' || to_char(p_time, 'HH24MI')"
  check('…the rule is the database\'s own (the newest notify_supplement_reopen and notify_supplement_due): that key, the Oslo day, a read or opened notice made unread',
    [reopenSql.includes(keySql), dueSql.includes(keySql), /p_date <> \(p_now at time zone 'Europe\/Oslo'\)::date/.test(reopenSql), /update public\.notifications n set read_at = null, acted_at = null/.test(reopenSql),
      /n\.user_id = p_user and n\.kind = 'supplement_due'/.test(reopenSql), /\(n\.read_at is not null or n\.acted_at is not null\)/.test(reopenSql)],
    [true, true, true, true, true, true])
  r = await run({ at: WED, body: sup, doses: [dose(S2, '2026-12-08', '23:45:00')], unread: 5, reopened: 9 })
  check('…a reminder with no dose of today re-opens none: nothing more is read', [r.sent[0]?.unread, r.counts.filter(c => c.reopen).length], [5, 0])
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 9998, reopened: 5 })
  check('…never more than 9999 together', r.sent[0]?.unread, 9999)
  for (const [why, doses] of [['an id that is not a uuid', [dose('s1', '2026-12-09', '08:00:00')]], ['a day of another shape', [dose(S1, '09.12.2026', '08:00:00')]], ['a time of another shape', [dose(S1, '2026-12-09', '8 am')]],
    ['a key that would carry a filter', [dose(`${S1}),or(kind.eq.x`, '2026-12-09', '08:00:00')]]]) {
    r = await run({ at: WED, body: sup, doses, unread: 2, reopened: 1 })
    check(`a dose of another shape (${why}): no key is built from it, the push goes without a count (the badge stays as it is)`, [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.counts.filter(c => c.reopen).length], [1, false, 0])
  }
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 2, reopened: 'error' })
  check('the re-opened notices can\'t be counted: no count in the push — never a guess; logged by its code only',
    [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.log.some(l => /the dose notices a push re-opens could not be counted \(57014\)/.test(l)), r.log.join('\n').includes('PRIVATE')], [1, false, true, false])
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 2, reopened: 'timeout' })
  check('…or is not read in time: the same, logged as "no count" (the client\'s error has an empty code)',
    [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.body.sent, r.log.some(l => /the dose notices a push re-opens could not be counted \(no count\)/.test(l)), r.log.join('\n').includes('PRIVATE')], [1, false, 1, true, false])
  r = await run({ at: WED, body: sup, doses: [dose(S1, '2026-12-09', '08:00:00')], unread: 2, reopened: 'throws' })
  check('…or that read throws: the same, and the reminder still goes', [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.body.sent], [1, false, 1])

  r = await run({ at: WED, body: now, claims: one, unread: 'error' })
  check('the count fails: the push goes as it always did, without the field (the badge stays as it is); logged by its code only',
    [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.body.sent, r.log.some(l => /the unread notices could not be counted \(57014\)/.test(l)), r.log.join('\n').includes('PRIVATE')], [1, false, 1, true, false])
  check('…and without it in the declarative part too', [r.sent[0]?.web_push, 'unread' in (r.sent[0]?.notification?.data ?? { unread: 1 }), /app_?badge/i.test(JSON.stringify(r.sent[0]))], [8030, false, false])
  r = await run({ at: WED, body: now, claims: one, unread: 'timeout' })
  check('…the count is not read within its 3 seconds: the push goes without the field; logged as "no count", never the error\'s text',
    [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.body.sent, r.status, r.log.some(l => /the unread notices could not be counted \(no count\)/.test(l)), r.log.join('\n').includes('PRIVATE')], [1, false, 1, 200, true, false])
  r = await run({ at: WED, body: now, claims: one, unread: 'throws' })
  check('…the count throws: the same — a count never stops a push', [r.sent.length, 'unread' in (r.sent[0] ?? {}), r.status, r.log.join('\n').includes('PRIVATE')], [1, false, 200, false])
  for (const odd of ['3', -1, 2.5, null]) {
    r = await run({ at: WED, body: now, claims: one, unread: odd })
    check(`…an answer that is no count (${JSON.stringify(odd)}) is left out`, [r.sent.length, 'unread' in (r.sent[0] ?? {})], [1, false])
  }
  r = await run({ at: WED, body: now, claims: one, unread: 3, live: { data: [], error: null } })
  const none = await run({ at: WED, body: now, claims: one, unread: 3, live: { data: null, error: { code: '42883' } } })
  const noMorning = await run({ at: WED, body: { trigger: 'morning' }, claims: { push_morning: [notice(M1, 'sign_in_expiring', { service: 'psn', due_on: '2026-12-16' })] }, unread: 3, live: { data: [], error: null } })
  check('no device to send to (none, or the list can\'t be read): nothing is counted', [r.counts.length, r.sent.length, none.counts.length, none.status, noMorning.counts.length], [0, 0, 0, 503, 0])

  const sendToAll = (pushSend.match(/async function sendToAll\([\s\S]*?\n\}\n/) || [''])[0]
  const morningFn = (pushSend.match(/async function sendMorning\([\s\S]*?\n\}\n/) || [''])[0]
  check('every push passes the one place that adds the count: sendToAll (Now, the digest, the dose reminder) and the morning push; one call signs a push',
    [/return sendTo\(live, live\?\.length \? await withUnread\(userId, payload, soon\) : payload\)/.test(sendToAll), /res = await sendTo\(devices, devices\.length \? await withUnread\(userId, push\) : push\)/.test(morningFn),
      (pushSend.match(/await sendToAll\(|await sendTo\(devices,/g) || []).length, (pushSend.match(/webpush\.sendNotification\(/g) || []).length, (pushSend.match(/\bsendTo\(/g) || []).length],
    [true, true, 3, 1, 3])
  check('both count reads — and there are no others — carry the wait, and an error without a code is logged as "no count"',
    [(pushSend.match(/count: 'exact', head: true/g) || []).length, (pushSend.match(/\.abortSignal\(AbortSignal\.timeout\(COUNT_WAIT_MS\)\)/g) || []).length, /const COUNT_WAIT_MS = 3000\n/.test(pushSend),
      (pushSend.match(/could not be counted \(\$\{error\?\.code \|\| 'no count'\}\)/g) || []).length, /could not be counted \(\$\{error\?\.code \?\? /.test(pushSend)],
    [2, 2, true, 2, false])
  check('the count comes from rows only: nothing of a request reaches it (the account is the cron\'s own, the kinds are the registry\'s)',
    [/\.eq\('user_id', userId\)\.is\('read_at', null\)\.in\('kind', NOTICE_KIND_NAMES\)/.test(pushSend), /body\.unread|req\.[a-z]+\([^)]*\)[^\n]*unread/.test(pushSend),
      /const userId = viaCron \? Deno\.env\.get\('HEVY_USER_ID'\) \?\? null : null/.test(pushSend)], [true, false, true])
}
