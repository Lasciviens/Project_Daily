#!/usr/bin/env node
/* Verification — "Last worked" on Settings → Subscriptions (migration 248, docs/features/settings.md), the app's side:
 * the row check, what the shared line says (connectionWatch.ts), the card a notice lands on, and that every watched
 * connection has exactly one line on the page, all through the one component. The database side:
 * verify-db-connection-watch.mjs; the notice's words: verify-notifications.cjs.
 * Run: node scripts/verify-connection-watch.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
const W = require('../src/features/developer/connectionWatch.ts')
const K = require('../src/features/notifications/notificationKinds.ts')

let ok = 0, bad = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected)
  if (a === e) { ok++; console.log(`  ✓ ${name}`) } else { bad++; console.log(`  ✗ ${name}\n      got      ${a}\n      expected ${e}`) }
}

const T1 = '2026-12-21T13:30:00+00:00', T2 = '2026-12-24T13:30:00.123Z'
const row = (o = {}) => ({ connection: 'google', last_worked_at: T1, silent_days: 1, stopped: true, ...o })
console.log('a row of the database\'s answer')
check('a good row, and one that has never worked', [W.watchedFromRow(row()), W.watchedFromRow(row({ last_worked_at: null, stopped: false }))],
  [{ connection: 'google', lastWorkedAt: T1, silentDays: 1, stopped: true }, { connection: 'google', lastWorkedAt: null, silentDays: 1, stopped: false }])
check('anything else is left out', [row({ connection: 'strava' }), row({ connection: 'constructor' }), row({ last_worked_at: 'soon' }), row({ last_worked_at: undefined }), row({ stopped: 'yes' }), row({ silent_days: '1' }), {}].map(W.watchedFromRow),
  [null, null, null, null, null, null, null])

console.log('what the line says')
const r = W.watchedFromRow(row()), never = W.watchedFromRow(row({ last_worked_at: null, stopped: false }))
check('the database\'s time and verdict', W.lastWorked(r, undefined), { at: T1, stopped: true })
check('a time the card reads for itself, newer or older, never overrules it: it knows of the part that failed', [W.lastWorked(r, T2), W.lastWorked(r, '2026-12-01T00:00:00Z'), W.lastWorked(never, T2)],
  [{ at: T1, stopped: true }, { at: T1, stopped: true }, { at: null, stopped: false }])
check('the words: a sync of which a part can fail is "not fully synced", the others have stopped', W.WATCHED.map(c => [W.lineWords(c, true), W.lineWords(c, false)].join('/')).join(' '),
  W.WATCHED.map(c => `${['google', 'icloud', 'trakt'].includes(c) ? 'Not fully synced since' : 'Stopped · last worked'}/Last worked`).join(' '))
check('not watched (or a database before 248): the card\'s own time, never a verdict', W.lastWorked(undefined, T1), { at: T1, stopped: false })
check('not watched and nothing known: no line; set up but never worked: said so', [W.lastWorked(undefined, undefined), W.lastWorked(never, undefined), W.lastWorked(undefined, null), W.lastWorked(undefined, 'x')],
  [null, { at: null, stopped: false }, { at: null, stopped: false }, null])

console.log('the card a notice lands on')
const card = s => W.cardFromSearch(new URLSearchParams(s))
check('one of the codes only — never the check itself, never anything else', ['card=odin', 'tab=subscriptions&card=apple_health', 'card=daily_check', 'card=strava', 'card="]', 'card=toString', ''].map(card),
  ['odin', 'apple_health', null, null, null, null, null])
const routes = Object.keys(K.NOTICE_WATCHED).map(service => K.noticeRoute({ kind: 'connection_stopped', service, due_on: '2026-12-21', link_id: null, link_kind: null }))
check('every notice\'s address names a card the page finds', routes.map(a => card(a.split('?')[1])), Object.keys(K.NOTICE_WATCHED))
const PUSH_ROUTE = new RegExp(read('supabase/functions/push-send/index.ts').match(/const PUSH_ROUTE = \/(.*)\/\w*\n/)[1])
check('…and has the shape a push may carry', routes.filter(a => !PUSH_ROUTE.test(`#${K.withNoticeId(a, '33333333-3333-4333-8333-333333333333')}`)), [])

console.log('one line each, one component')
const tab = read('src/features/developer/components/ConnectionsTab.tsx'), cards = read('src/features/developer/components/ConnectionCard.tsx')
const watchedCard = read('src/features/developer/components/WatchedCard.tsx'), line = read('src/features/developer/components/LastWorked.tsx')
const trakt = read('src/features/media/trakt/TraktCard.tsx'), icloud = read('src/features/calendar/icloud/ICloudCard.tsx'), google = read('src/features/todo/components/GoogleTasksSyncButtons.tsx')
const onCards = [...[tab, trakt, icloud].join('\n').matchAll(/\bwatch="(\w+)"/g)].map(m => m[1]), own = [...watchedCard.matchAll(/connection: '(\w+)'/g)].map(m => m[1])
check('every watched connection has exactly one place on the page (the check itself: the note on top)', [...onCards, ...own].sort(), W.WATCHED.filter(c => c !== 'daily_check').sort())
check('the line is rendered by the card and the "Runs by itself" list alone, from the one read',
  [/\{watch && <LastWorked connection=\{watch\} known=\{known\} \/>\}/.test(cards), /<LastWorked connection=\{l\.connection\} \/>/.test(watchedCard), (line.match(/useConnectionWatch\(\)/g) || []).length, /data-connection=\{watch\}/.test(cards), /data-connection=\{l\.connection\}/.test(watchedCard)],
  [true, true, 2, true, true])
check('Trakt, Apple Calendar and Google Tasks no longer say it in words of their own', [/Last sync/.test(trakt), /last read \$\{/.test(icloud), /Google Tasks synced \$\{/.test(google)], [false, false, false])
check('…and keep their problems: Trakt\'s last error, each Apple calendar\'s, Google\'s failed or partial run',
  [/s\.lastError && \(/.test(trakt), /<ReadBackProblems readBack=\{s\?\.readBack\} \/>/.test(icloud), /Sync failed \$\{formatDateTime\(health\.at\)\}: \$\{health\.error\}/.test(google), /Not everything synced: \$\{health\.error\}/.test(google)], [true, true, true, true])
check('when a card\'s own time moves (Sync now, a disconnect) the database is asked again; Trakt\'s stamp counts only when its run had no problem',
  [/useWatchFollows\(known\)/.test(line), /invalidateQueries\(\{ queryKey: qk\.connections\.watch\(\) \}\)/.test(read('src/features/developer/hooks/useConnectionWatch.ts')), /known=\{s\?\.lastError \? undefined : s\?\.lastSyncAt \?\? undefined\}/.test(trakt)], [true, true, true])
check('Strava\'s card has no such line (owner, 24.12.2026: "Skip Strava")', /watch=/.test(tab.slice(tab.indexOf('function StravaCard()'), tab.indexOf('function PlayStationCard()'))), false)
check('the page says when the daily check itself has not run, or the times could not be read', [/<WatchNote \/>/.test(tab), /check\?\.stopped && check\.lastWorkedAt/.test(line), /watch\.isError \?/.test(line)], [true, true, true])
check('the answer is never kept on the device ("Stopped" is true only when read)', /'connections'/.test(read('src/shared/query/persistRules.ts').match(/NEVER_KEPT[\s\S]*?\]\)/)[0]), true)

console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
