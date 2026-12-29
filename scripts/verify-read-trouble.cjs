#!/usr/bin/env node
/* Verification — the line over a page whose data could not be read (src/shared/query/readTrouble.ts, app/shell/ReadTrouble.tsx):
 * which failures it speaks of, on the real module and a real query cache, and that the frame holds it once for every page.
 * Run: node scripts/verify-read-trouble.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const { QueryClient, QueryObserver } = require('@tanstack/react-query')
const { PostgrestError } = require('@supabase/postgrest-js')
const { isDatabaseFailure, readsInTrouble, NOT_THE_PAGE } = require('../src/shared/query/readTrouble')
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const pg = (code, message = 'x') => new PostgrestError({ message, code, details: null, hint: null })

console.log('Which failures count')
check('the database is down, too slow, out of connections, or the sign-in ran out', ['XX000', '57014', '53300', 'PGRST000', 'PGRST301'].every(c => isDatabaseFailure(pg(c))))
check('no way to it: supabase-js\'s answer for a request that got none', isDatabaseFailure({ message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }))
check('a gateway\'s page instead of an answer (a plain object, no code)', isDatabaseFailure({ message: '<html>502 Bad Gateway</html>' }))
check('no such row, nothing migrated yet, no right to it: answers, not failures', ['PGRST116', 'PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883', '42501'].every(c => !isDatabaseFailure(pg(c))))
check('an outside service, an api module\'s own sentence, a bug in our code: said where they happen', [new Error('TMDB could not be reached'), new TypeError('x is undefined'), null, undefined, 'text', 5].every(e => !isDatabaseFailure(e)))

async function cache() {
  console.log('On a real query cache')
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const world = { down: true }
  const watch = (key, more = {}) => { const o = new QueryObserver(qc, { queryKey: [key], queryFn: async () => { if (world.down) throw pg('XX000'); return [] }, ...more }); return o.subscribe(() => {}) }
  const settle = () => new Promise(r => setTimeout(r, 20))
  let held = new Set()
  const troubled = () => { held = readsInTrouble(qc.getQueryCache().findAll({ type: 'active' }), held); return [...held].map(h => JSON.parse(h)[0]).sort() }
  const again = () => qc.refetchQueries({ type: 'active', predicate: q => held.has(q.queryHash) })
  watch('sleep'); watch('bell', { meta: NOT_THE_PAGE }); watch('off', { enabled: false }); const leave = watch('left')
  qc.setQueryData(['kept'], ['from yesterday']); watch('kept', { staleTime: 0 })
  await settle(); leave()
  check('one on the screen with nothing to show counts; not the frame\'s own, one that is off, one that was left, nor one that still shows its last answer', JSON.stringify(troubled()) === '["sleep"]', troubled())
  const reading = qc.invalidateQueries()
  check('asked again in the background (a return to the app, a save) it stays, though the cache says "pending"', qc.getQueryState(['sleep']).status === 'pending' && JSON.stringify(troubled()) === '["sleep"]', troubled())
  await reading; await settle()
  check('…and after it failed once more', JSON.stringify(troubled()) === '["sleep"]', troubled())
  watch('new'); check('one that is read for the first time is not in trouble yet', !troubled().includes('new')); await settle(); troubled()
  world.down = false
  await again(); await settle()
  check('Try again reads those again, and it is over', troubled().length === 0, troubled())
  qc.clear()
}

cache().then(() => {
  console.log('In the frame')
  const shell = read('src/app/shell/AppShell.tsx'), parts = read('src/app/shell/shellParts.ts'), line = read('src/app/shell/ReadTrouble.tsx')
  check('coming or going, it leaves the page where it is, also on an iPhone, and the phone\'s bars with it', /CSS\.supports\('overflow-anchor', 'auto'\)\) return/.test(line) && /holdChrome\(by\)\s*scroller\.scrollTop \+= by/.test(line) && /holdChrome = \(by: number\): void => \{ lastChromeY \+= by \}/.test(read('src/app/store.ts')))
  check('once, over every page, and not in the first download', (shell.match(/<ReadTrouble \/>/g) ?? []).length === 1 && shell.indexOf('<ReadTrouble />') < shell.indexOf('<Outlet />') && /lazyPart\('read-trouble'/.test(parts) && /\{pageShown && <Suspense fallback=\{null\}><ReadTrouble \/>/.test(shell))
  check('it says so and offers to try again, by the one rule', /role="status"/.test(line) && /What looks empty may not be/.test(line) && /predicate: q => failed\.current\.has\(q\.queryHash\)/.test(line))
  const own = ['src/features/notifications/hooks/useUnread.ts', 'src/features/devRequests/hooks/useDevRequests.ts']
  check('the frame\'s own reads (the bell\'s number, the Requests drawer) are not the page\'s', own.every(f => (read(f).match(/meta: NOT_THE_PAGE/g) ?? []).length === 1))
  const store = read('src/app/store.ts').match(/reportScroll: \(y, end\) => set\(s => \{[\s\S]*?\n  \}\),/)?.[0] ?? ''
  check('the phone\'s header never answers the browser\'s own move at the end of a page (it had switched 147 times in 5 s)', /if \(y <= 0\) return s\.chromeHidden \? \{ chromeHidden: false \} : s\n[\s\S]*if \(Date\.now\(\) < chromeSettles\) return s/.test(store) && /end > HIDES_FROM \+ CHROME_ROOM/.test(store) && /y < last - 6 && y < end - 1\) hidden = false/.test(store) && /chromeSettles = Date\.now\(\) \+ CHROME_SETTLES_MS/.test(store) && /reportScroll\(y, m\.scrollHeight - m\.clientHeight\)/.test(shell))
  const pending = read('src/shared/modals/EntityModalPending.tsx'), popup = read('src/shared/modals/ModalShell.tsx')
  check('a popup without a connection says so, and one whose save waits for it can be closed', /const offline = query\.fetchStatus === 'paused'/.test(pending) && /WAITS_FOR_CONNECTION/.test(pending) && /dismissible = canDismiss \|\| !online/.test(popup))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})
