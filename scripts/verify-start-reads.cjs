// Checks the opened page's first reads (src/app/openedPageReads.ts, startReadsRules.ts, src/features/<page>/startReads.ts):
// each tab page has a reads module wired in pages.ts, the modules ask only with the hooks' own exported query
// options, and nothing is read before the gate the hooks wait behind, or without the signed-in account.
//   node scripts/verify-start-reads.cjs
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const R = require('../src/app/startReadsRules.ts')

let n = 0
const check = (name, ok, detail = '') => { assert.ok(ok, detail ? `${name} — ${detail}` : name); n++ }
const root = path.join(__dirname, '..')
const src = p => fs.readFileSync(path.join(root, p), 'utf8')
const code = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const exists = p => fs.existsSync(path.join(root, p))

// ── Which address starts which page's reads ──────────────────────────────────
const PAGES = ['home', 'daily', 'recipes', 'media', 'training']
check('the five tab pages have first reads', JSON.stringify([...R.READS_PAGES]) === JSON.stringify(PAGES))
for (const p of PAGES) check(`#/${p} starts ${p}'s reads`, R.readsPageOf(`#/${p}`) === p)
check('the index address is Home', R.readsPageOf('') === 'home' && R.readsPageOf('#') === 'home' && R.readsPageOf('#/') === 'home')
for (const hash of ['#/daily?date=2026-11-24', '#/daily?view=diary', '#/recipes?food=abc', '#/training?tab=log', '#/media?view=library', '#/home?report=1']) {
  check(`a link into a page starts no reads: ${hash}`, R.readsPageOf(hash) === null)
}
for (const hash of ['#/login', '#/reset-password', '#/settings', '#/health', '#/projects/abc', '#/home/', '#/games']) {
  check(`no first reads for ${hash}`, R.readsPageOf(hash) === null)
}

// ── Whether they may go when the gate opens ──────────────────────────────────
const U = '00000000-0000-4000-8000-00000000a001'
const OTHER = '00000000-0000-4000-8000-00000000b002'
const facts = over => ({ startedFor: U, startedAt: '#/daily', storedUser: U, storedLive: true, answersOwner: U, hashNow: '#/daily', ...over })
check('signed in, access running, still on the page: read', R.mayStartReads(facts({})))
check('the index address that became Home: read', R.mayStartReads(facts({ startedAt: '', hashNow: '#/home' })))
check('no stored session at the start: never', !R.mayStartReads(facts({ startedFor: null, storedUser: null, answersOwner: null })))
check('signed out before the gate opened (the session is gone): never', !R.mayStartReads(facts({ storedUser: null, answersOwner: null })))
check('signed out, the stored session still in place (offline): never', !R.mayStartReads(facts({ answersOwner: null })))
check('an expired stored session not renewed (the gate opened at its cap): never', !R.mayStartReads(facts({ storedLive: false })))
check('an expired stored session, renewed: read', R.mayStartReads(facts({ storedLive: true })))
check('another account in the stored session: never', !R.mayStartReads(facts({ storedUser: OTHER })))
check('another account\'s answers in memory: never', !R.mayStartReads(facts({ answersOwner: OTHER })))
check('moved to another page meanwhile: no reads for the page left', !R.mayStartReads(facts({ hashNow: '#/home' })))
check('…or into a link of the same page', !R.mayStartReads(facts({ hashNow: '#/daily?date=2026-11-24' })))
check('…or to the login page', !R.mayStartReads(facts({ hashNow: '#/login' })))
check('an address without reads never starts any', !R.mayStartReads(facts({ startedAt: '#/settings', hashNow: '#/settings' })))

// ── Each tab page has a reads module, wired in pages.ts ──────────────────────
const pages = src('src/app/pages.ts')
for (const p of PAGES) {
  const file = `src/features/${p}/startReads.ts`
  check(`${p} has a reads module`, exists(file))
  check(`…that exports startReads(qc: QueryClient): void`, /export function startReads\(qc: QueryClient\): void \{/.test(src(file)))
  check(`…loaded on demand from pages.ts`, new RegExp(`\\b${p}:\\s+\\(\\) => import\\('\\.\\./features/${p}/startReads'\\)`).test(pages))
}
check('pages.ts loads a page\'s reads only for an address that has them', /const page = readsPageOf\(hash\)\s+return page \? READS\[page\]\(\)\.then\(m => m\.startReads\) : null/.test(pages))
check('the reads map covers exactly the pages of the rules', /const READS: Record<ReadsPage, \(\) => Promise<\{ startReads: StartReads \}>> = \{/.test(pages))

// Every source file, to see who imports a reads module.
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`
    if (e.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}
const files = walk('src')
const importsOf = file => [...code(src(file)).matchAll(/(?:import|export)\s[^'"]*?from\s+'([^']+)'|import\(\s*'([^']+)'\s*\)/g)].map(m => ({ spec: m[1] ?? m[2], dynamic: m[2] != null }))
const resolve = (from, spec) => {
  if (!spec.startsWith('.')) return null
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(exists) ?? null
}
const isReadsFile = f => /\/startReads\.ts$/.test(f) || /Reads\.ts$/.test(f)
// One read group has a caller that is no reads module: the Diary's reads of a day, started for the day before the shown
// one by its read-ahead hook once that day has landed (its own rules: verify-diary-speed). The group itself is held
// to every rule below.
const READ_AHEAD = { 'src/features/diary/diaryDayReads.ts': 'src/features/diary/hooks/useDiaryReadAhead.ts' }
// The reads modules and the read groups they share (…Reads.ts in a feature folder).
const readsFiles = files.filter(f => f.startsWith('src/features/') && isReadsFile(f))
check('the reads modules are the five pages\' and their shared groups', PAGES.every(p => readsFiles.includes(`src/features/${p}/startReads.ts`)) && readsFiles.length >= PAGES.length, readsFiles.join(', '))
for (const file of files) {
  for (const { spec, dynamic } of importsOf(file)) {
    const target = resolve(file, spec)
    if (!target || !readsFiles.includes(target)) continue
    if (/\/startReads\.ts$/.test(target)) {
      check(`a page's reads module is imported by pages.ts alone, on demand (${file})`, file === 'src/app/pages.ts' && dynamic)
    } else {
      check(`a shared read group is imported by reads modules alone (${file} → ${target})`, (readsFiles.includes(file) || READ_AHEAD[target] === file) && !dynamic)
    }
  }
}

// ── The modules ask only with the hooks' own exported query options ──────────
const hookText = new Map()
const textOf = file => { if (!hookText.has(file)) hookText.set(file, code(src(file))); return hookText.get(file) }
/** An exported options function's own text: from its `export const` to the next export. */
const segmentOf = (text, name) => {
  const start = text.indexOf(`export const ${name} =`)
  if (start < 0) return null
  const end = text.indexOf('\nexport ', start + 1)
  return text.slice(start, end < 0 ? undefined : end)
}
/** Whether `name` in `file` describes a read the way a hook does: queryOptions with a key from qk (or another such function of the file). */
function isOptionsFunction(file, name, depth = 0) {
  const text = textOf(file)
  const body = segmentOf(text, name)
  if (!body) return false
  if (/queryOptions\(/.test(body)) {
    const key = /queryKey:\s*(\w+)/.exec(body)?.[1]
    return key === 'qk' || (!!key && new RegExp(`const ${key} = qk\\.`).test(text))
  }
  const inner = /=> (\w+Query)\(/.exec(body)?.[1]
  return !!inner && depth < 2 && isOptionsFunction(file, inner, depth + 1)
}
const asked = new Set()
for (const file of readsFiles) {
  const text = code(src(file))
  check(`${file}: no query key, query function, stale time or database call of its own`,
    !/queryKey|queryFn|\bqk\b|supabase|useQuery|queryOptions|staleTime|\bSTALE\b/.test(text))
  check(`${file}: the only thing it does with the client is prefetchQuery`,
    [...text.matchAll(/\bqc\.(\w+)/g)].every(m => m[1] === 'prefetchQuery'))
  // name → the file it is imported from
  const from = new Map()
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+'([^']+)'/g)) {
    for (const name of m[1].split(',').map(s => s.trim().replace(/^type\s+/, '')).filter(Boolean)) from.set(name, resolve(file, m[2]))
  }
  const calls = [...text.matchAll(/^\s*void qc\.prefetchQuery\((\w+)\(.*\)\)\s*$/gm)].map(m => m[1])
  check(`${file}: every prefetchQuery is one statement asking with a function's options`, calls.length === (text.match(/qc\.prefetchQuery\(/g) ?? []).length)
  for (const name of calls) {
    const source = from.get(name)
    check(`${file}: ${name} is a …Query options function imported from a hooks module`, /Query$/.test(name) && !!source && /\/use\w+\.ts$/.test(source), String(source))
    asked.add(`${source}#${name}`)
  }
  // What else it calls: only shared read groups, handing the client on.
  for (const m of text.matchAll(/^\s*(start\w+)\(([^)]*)\)\s*$/gm)) {
    check(`${file}: ${m[1]} is a shared read group, called with the client`, /Reads$/.test(m[1]) && readsFiles.includes(from.get(m[1]) ?? file) && /^qc\b/.test(m[2]))
  }
}
check('the reads modules ask for something', asked.size >= 20, String(asked.size))
for (const pair of asked) {
  const [file, name] = pair.split('#')
  check(`${file}: ${name} is exported, built with queryOptions and a key from qk`, isOptionsFunction(file, name))
  // The hook asks with the same function, so the key, the function and the stale time are written once.
  const text = textOf(file)
  const outside = text.replace(segmentOf(text, name), '')
  check(`${file}: its hook reads with ${name} too`, new RegExp(`\\b${name}\\(`).test(outside))
}

// ── The reads wait for the gate ──────────────────────────────────────────────
const opened = code(src('src/app/openedPageReads.ts'))
check('the reads\' code loads only with a stored session', /const startedFor = storedSessionUserId\(\)\s+const loading = startedFor \? loadOpenedPageReads\(hash\) : null\s+if \(!loading\) return/.test(opened))
check('they run after the gate the hooks wait behind, and only when the rules allow',
  /void Promise\.all\(\[loading, answersRestored\]\)\.then\(\(\[startReads\]\) => \{\s+const may = mayStartReads\(\{[\s\S]*?\}\)\s+if \(may\) startReads\(queryClient\)/.test(opened))
check('…asked with the facts of that moment (the stored session, whose answers are in memory, the address)',
  /storedUser: storedSessionUserId\(\), storedLive: storedSessionIsLive\(\), answersOwner: answersOwner\(\),\s+hashNow: window\.location\.hash,/.test(opened)
  && /startedFor, startedAt: hash,/.test(opened))
check('startReads is called in that one place', (opened.match(/startReads\(/g) ?? []).length === 1)
check('a reads module that fails to load leaves the page to read for itself', /\.catch\(\(\) => undefined\)/.test(opened))
const client = code(src('src/app/queryClient.ts'))
check('the gate is the device copy\'s own promise', /export const answersRestored: Promise<void> = startQueryPersistence\(queryClient\)\.then\(/.test(client))
const providers = code(src('src/app/providers.tsx'))
check('the hooks wait behind the same gate, on the same client',
  /import \{ answersAreIn, answersRestored, queryClient \} from '\.\/queryClient'/.test(providers)
  && /void answersRestored\.then\(\(\) => setRestoring\(false\)\)/.test(providers) && /<QueryClientProvider client=\{queryClient\}>/.test(providers))
check('there is one query client', files.filter(f => /new QueryClient\(/.test(code(src(f)))).join() === 'src/app/queryClient.ts')
const main = code(src('src/main.tsx'))
check('the start asks for the reads only when a session is stored',
  /if \(storedSessionUserId\(\)\) \{\s+startOpenedPageReads\(window\.location\.hash\)\s+preloadOpenedPage\(window\.location\.hash\)\s+\}/.test(main))
check('nothing else starts them', files.filter(f => /startOpenedPageReads\(/.test(code(src(f)))).sort().join() === 'src/app/openedPageReads.ts,src/main.tsx')
const persist = code(src('src/shared/query/persist.ts'))
check('a sign-out names nobody as the answers\' owner before it opens the gate',
  /export function forgetKeptAnswers\(\): Promise<void> \{\s+owner = null[\s\S]*?openReads\(\)/.test(persist)
  && /export function answersOwner\(\): string \| null \{\s+return owner\s+\}/.test(persist))
check('an expired stored session still waits for the real one', /\} else if \(storedSessionIsLive\(\)\) \{\s+restoreNow\(qc, owner\)\s+\} else \{\s+restoreWaits = true/.test(persist))
// The device copy's rules are untouched by the early reads: nothing here names them.
check('the device copy\'s rules know nothing of the early reads', !/startReads|openedPageReads/.test(src('src/shared/query/persistRules.ts')))

// ── A sign-out while an early read is on its way (guardian, 22.12.2026) ──────
// forgetKeptAnswers empties the client (client.clear()). That the read's late answer then lands nowhere rests on
// the query library: this pins it with the real client, so an upgrade that changes it fails here.
;(async () => {
  const { QueryClient } = require('@tanstack/react-query')
  const qc = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })
  let answer = () => {}
  let asked = 0
  const read = qc.prefetchQuery({ queryKey: ['tasks', 'day'], queryFn: () => { asked++; return new Promise(resolve => { answer = resolve }) } })
  await new Promise(r => setTimeout(r, 0))
  check('the early read is on its way', asked === 1 && qc.getQueryCache().getAll().length === 1)
  qc.clear()
  answer([{ id: 'made-up row of the account that signed out' }])
  await read.catch(() => undefined)
  await new Promise(r => setTimeout(r, 20))
  check('after the client is emptied, the read\'s late answer lands nowhere', qc.getQueryCache().getAll().length === 0 && qc.getQueryData(['tasks', 'day']) === undefined)
  check('…and it is not asked again behind the sign-out', asked === 1)
  console.log(`verify-start-reads: ${n} checks passed`)
})().catch(err => { console.error(err); process.exit(1) })
