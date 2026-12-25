#!/usr/bin/env node
/* Verification — the line over a page whose data could not be read (src/shared/query/readTrouble.ts, app/shell/ReadTrouble.tsx):
 * which failures it speaks of, on the real module and a real query cache, and that the frame holds it once for every page.
 * Run: node scripts/verify-read-trouble.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const { QueryClient, QueryObserver } = require('@tanstack/react-query')
const { PostgrestError } = require('@supabase/postgrest-js')
const { isDatabaseFailure, isTrouble, NOT_THE_PAGE } = require('../src/shared/query/readTrouble')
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
  const troubled = () => qc.getQueryCache().findAll({ type: 'active' }).filter(isTrouble).map(q => q.queryKey[0]).sort()
  watch('sleep'); watch('bell', { meta: NOT_THE_PAGE }); watch('off', { enabled: false }); const leave = watch('left')
  qc.setQueryData(['kept'], ['from yesterday']); watch('kept', { staleTime: 0 })
  await settle(); leave()
  check('one on the screen with nothing to show counts; not the frame\'s own, one that is off, one that was left, nor one that still shows its last answer', JSON.stringify(troubled()) === '["sleep"]', troubled())
  world.down = false
  await qc.refetchQueries({ type: 'active', predicate: isTrouble }); await settle()
  check('Try again reads those again, and it is over', troubled().length === 0, troubled())
  qc.clear()
}

cache().then(() => {
  console.log('In the frame')
  const shell = read('src/app/shell/AppShell.tsx'), parts = read('src/app/shell/shellParts.ts'), line = read('src/app/shell/ReadTrouble.tsx')
  check('once, over every page, and not in the first download', (shell.match(/<ReadTrouble \/>/g) ?? []).length === 1 && shell.indexOf('<ReadTrouble />') < shell.indexOf('<Outlet />') && /lazyPart\('read-trouble'/.test(parts) && /SHELL_PARTS = \[ReadTrouble,/.test(parts))
  check('it says so and offers to try again, by the one rule', /role="status"/.test(line) && /What looks empty may not be/.test(line) && /refetchQueries\(\{ type: 'active', predicate: isTrouble \}\)/.test(line))
  const own = ['src/features/notifications/hooks/useNotifications.ts', 'src/features/devRequests/hooks/useDevRequests.ts']
  check('the frame\'s own reads (the bell\'s number, the Requests drawer) are not the page\'s', own.every(f => (read(f).match(/meta: NOT_THE_PAGE/g) ?? []).length === 1))
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})
