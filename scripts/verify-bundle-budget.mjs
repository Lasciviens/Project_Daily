// The first-download budget (docs/platform-shell.md, "Code loading"). Reads the
// production build: what index.html loads before the first paint (the shell:
// its script, modulepreloads and stylesheet), and for each page what it adds
// before it can render (its static imports in dist/.vite/manifest.json). Each
// stays within its budget below, in kB of gzip (JS + CSS), so a page's default
// tab importing a chart library, or the shell a panel, fails here instead of
// quietly reaching every phone. A budget is raised on purpose, in this file,
// with the reason in the commit.
//
//   npm run build && node scripts/verify-bundle-budget.mjs
//   node scripts/verify-bundle-budget.mjs --dist <dir>   another build (built with build.manifest)
//
// Without a build it skips the sizes (the "All verify scripts" job doesn't build);
// the workflow check below runs either way. The PR check's build job runs it with
// BUNDLE_BUDGET_REQUIRED=1, where a missing or incomplete build fails. A build
// older than src/ is reported, not judged.
//
// The PR check builds with the deploy's VITE_* names and placeholder values
// (pr-check.yml, "Type-check and build"; checked below), so it measures what is
// deployed. Until 03.12.2026 it built with none: src/integrations/supabase/client.ts
// reduced to a throw and the bundler left supabase-js out (~37 kB gzip on every
// page). A build without the Supabase client fails in the PR check and is not
// judged elsewhere (docs/agent-setup.md).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distArg = process.argv.indexOf('--dist')
const dist = distArg > 0 ? process.argv[distArg + 1] : join(root, 'dist')
const required = process.env.BUNDLE_BUDGET_REQUIRED === '1'

// kB of gzip, page by page: one shared ceiling let a page take back what was moved out of it (Books' Kobo tab +67 kB,
// Shop's Stats +123 kB) and still pass. A new page gets its own line.
//
// Whole tens, with 8 kB of room or more when they are set (26.12.2026). Until then every row was set to the measured size
// plus 1 kB, with its history behind it: a kilobyte in the shell rewrote all 18 rows, so two open PRs always met here (32
// changes in 12 days; the owner: "why is there always a conflict these days?"). So: touch a row only when its page is
// over, raise it by ten, and write the reason in the PR, never here. (All were set anew once, on 29.12.2026: the shell had
// become 64 kB smaller, and a wide limit would let it come back.) What a change adds is in the numbers this prints.
const SHELL_KB = 340
const PAGE_KB = {                                          // the shell plus the page's own code
  'src/features/home/pages/HomePage.tsx': 620,
  'src/features/daily/pages/DailyPage.tsx': 600,
  'src/features/recipes/pages/RecipesPage.tsx': 510,
  'src/features/settings/pages/SettingsPage.tsx': 600,
  'src/features/games/test-game/TestGamePage.tsx': 420,
  'src/features/training/pages/TrainingPage.tsx': 500,
  'src/features/health/pages/HealthPage.tsx': 430,
  'src/features/developer/pages/DeveloperPage.tsx': 410,
  'src/features/shop/pages/ShopPage.tsx': 430,
  'src/features/media/pages/MediaPage.tsx': 400,
  'src/features/projects/pages/ProjectPage.tsx': 450,
  'src/features/work/pages/WorkPage.tsx': 450,
  'src/features/books/pages/BooksPage.tsx': 380,
  'src/features/wishes/pages/WishesPage.tsx': 360,
  'src/features/dates/pages/DatesPage.tsx': 340,
  'src/features/goals/pages/GoalsPage.tsx': 370,
  'src/features/notifications/pages/NotificationsPage.tsx': 370,
  'src/features/football/pages/FootballPage.tsx': 400,
  'src/features/projects/pages/ProjectsPage.tsx': 370,
}

let passed = 0
const problems = []
function check(name, ok, detail) {
  if (ok) passed++
  else problems.push(`${name}${detail ? ` — ${detail}` : ''}`)
}
function report() {
  for (const p of problems) console.log(`  ✗ ${p}`)
  console.log(`\n${passed} passed, ${problems.length} failed`)
  process.exit(problems.length ? 1 : 0)
}
function skip(why, hint = 'run npm run build first') {
  if (required) { check(why, false); report() }
  console.log(`verify-bundle-budget: skipped (${why}; ${hint})`)
  report()
}

// The PR check's build has the deploy build's VITE_* names, with placeholder values only:
// with fewer names it measures less than is deployed, and a secret there would reach every PR.
function stepEnv(file, step) {
  const yml = readFileSync(join(root, '.github', 'workflows', file), 'utf8')
  const at = yml.indexOf(`- name: ${step}\n`)
  if (at < 0) return new Map()
  const next = yml.indexOf('- name:', at + 1)
  return new Map([...yml.slice(at, next < 0 ? undefined : next).matchAll(/^\s+(VITE_[A-Z0-9_]+):[ \t]*(.*)$/gm)].map(m => [m[1], m[2].trim()]))
}
const ciEnv = stepEnv('pr-check.yml', 'Type-check and build'), deployEnv = stepEnv('deploy.yml', 'Build')
const missing = [...deployEnv.keys()].filter(k => !ciEnv.has(k)), extra = [...ciEnv.keys()].filter(k => !deployEnv.has(k))
check('pr-check.yml\'s "Type-check and build" sets the VITE_* names of deploy.yml\'s "Build"',
  deployEnv.size > 0 && !missing.length && !extra.length, `missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'}`)
check('pr-check.yml\'s VITE_* values are placeholders, never a secret or a variable',
  [...ciEnv.values()].every(v => v && !v.includes('${{')), [...ciEnv].filter(([, v]) => !v || v.includes('${{')).map(([k]) => k).join(', '))

const htmlPath = join(dist, 'index.html')
const manifestPath = join(dist, '.vite', 'manifest.json')
if (!existsSync(htmlPath)) skip('no dist/index.html')
if (!existsSync(manifestPath)) skip('no dist/.vite/manifest.json (vite.config.ts build.manifest)')

const newest = dir => readdirSync(dir, { withFileTypes: true }).reduce((t, e) => {
  const p = join(dir, e.name)
  return Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs)
}, 0)
if (!required && distArg < 0 && newest(join(root, 'src')) > statSync(htmlPath).mtimeMs) skip('dist/ is older than src/')

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const html = readFileSync(htmlPath, 'utf8')

const gz = new Map()
function gzipKb(file) {
  if (!gz.has(file)) gz.set(file, gzipSync(readFileSync(join(dist, file))).length / 1000)
  return gz.get(file)
}
const sumKb = files => [...files].reduce((s, f) => s + gzipKb(f), 0)

// What index.html loads before the first paint, as dist-relative paths.
const shell = new Set([...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/Project_Daily\/(assets\/[^"]+\.(?:js|css))"/g)].map(m => m[1]))

// A manifest entry's static closure: its JS and every CSS file on the way.
function closure(key, files = new Set(), seen = new Set()) {
  if (seen.has(key)) return files
  seen.add(key)
  const entry = manifest[key]
  files.add(entry.file)
  for (const css of entry.css ?? []) files.add(css)
  for (const dep of entry.imports ?? []) closure(dep, files, seen)
  return files
}

// The HTML and the manifest must agree on the shell, or the sums below read the wrong files.
const entryKey = Object.keys(manifest).find(k => manifest[k].isEntry)
check('the manifest has the entry', !!entryKey)
const fromManifest = entryKey ? closure(entryKey) : new Set()
check('index.html loads exactly the entry\'s static imports',
  fromManifest.size === shell.size && [...fromManifest].every(f => shell.has(f)),
  `html ${shell.size} files, manifest ${fromManifest.size}`)

// supabase-js sends this header. A build without VITE_SUPABASE_URL has no Supabase client.
if (![...shell].some(f => f.endsWith('.js') && readFileSync(join(dist, f), 'utf8').includes('X-Client-Info'))) {
  skip('this build has no Supabase client (built without VITE_SUPABASE_URL): it measures ~37 kB a page less than the deployed app',
    'build with VITE_SUPABASE_URL and a key set, docs/agent-setup.md')
}
const judge = (name, files, budget) => {
  const kb = sumKb(files)
  rows.push([name, kb, budget])
  check(`${name} ${kb.toFixed(0)} kB ≤ ${budget} kB`, kb <= budget)
}

const rows = []
judge('shell (every page)', shell, SHELL_KB)

const pageKeys = Object.keys(manifest).filter(k => /^src\/features\/.+\/(pages\/\w+Page|test-game\/TestGamePage)\.tsx$/.test(k))
for (const key of Object.keys(PAGE_KB)) check(`${key} is still a page of the build`, pageKeys.includes(key))
for (const key of pageKeys) {
  const files = new Set([...shell, ...closure(key)])
  const budget = PAGE_KB[key]
  const name = key.replace(/^.*\//, '').replace(/\.tsx$/, '')
  if (budget == null) { check(`${name} has its own budget in PAGE_KB (measured: ${sumKb(files).toFixed(0)} kB)`, false); continue }
  judge(name, files, budget)
}

console.log('verify-bundle-budget: first download, kB of gzip (JS + CSS) / budget')
for (const [name, kb, budget] of rows) console.log(`  ${kb <= budget ? '✓' : '✗'} ${name.padEnd(20)} ${kb.toFixed(0).padStart(4)} / ${budget}`)
report()
