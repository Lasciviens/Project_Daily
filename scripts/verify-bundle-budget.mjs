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
// Without a build it skips: the "All verify scripts" job doesn't build. The PR
// check's build job runs it with BUNDLE_BUDGET_REQUIRED=1, where a missing or
// incomplete build fails. A build older than src/ is reported, not judged.
//
// The PR check builds with no VITE_* values, so src/integrations/supabase/client.ts
// throws at load and the bundler leaves supabase-js out (~37 kB gzip on every page,
// 03.12.2026). A build made with VITE_SUPABASE_URL set (the deploy, a cloud session)
// has it: outside the PR check each row is judged without the chunks that hold
// supabase-js (an estimate of CI's number), with the command that measures exactly
// what CI measures (docs/agent-setup.md).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distArg = process.argv.indexOf('--dist')
const dist = distArg > 0 ? process.argv[distArg + 1] : join(root, 'dist')
const required = process.env.BUNDLE_BUDGET_REQUIRED === '1'

// kB of gzip. Measured 07.11.2026 (in brackets) with ~5 % room, page by page:
// one shared ceiling let a page take back what was moved out of it (Books' Kobo
// tab +67 kB, Shop's Stats +123 kB) and still pass. A new page gets its own line.
const SHELL_KB = 335                                       // [318] every page pays this first
const PAGE_KB = {                                          // the shell plus the page's own code
  'src/features/home/pages/HomePage.tsx': 555,             // [527]
  'src/features/daily/pages/DailyPage.tsx': 540,           // [512]
  'src/features/games/test-game/TestGamePage.tsx': 525,    // [499] Games
  'src/features/settings/pages/SettingsPage.tsx': 526,     // [495] main was at 520 on 23.11.2026; +3 that day: Food → a preset's Suggest options; +1 on 25.11.2026 (524 → 525): Subscriptions' Invite test slot (the card itself loads apart)
                                                           // reports its save for AI learning (the call's id and a hook; the report itself loads at the save);
                                                           // 524 on 24.11.2026 (main at 523.00): the Trakt api refuses deleting the Queue (+0.04) and Places' stop search — the anchored list and readable stop kinds (+0.3)
  'src/features/recipes/pages/RecipesPage.tsx': 505,       // [479] Food
  'src/features/training/pages/TrainingPage.tsx': 450,     // [424]
  'src/features/health/pages/HealthPage.tsx': 435,         // [413]
  'src/features/developer/pages/DeveloperPage.tsx': 400,   // [377]
  'src/features/media/pages/MediaPage.tsx': 395,           // [376]
  'src/features/shop/pages/ShopPage.tsx': 400,             // [370] +1 on 10.11.2026 (the header's "Add the suggested categories"), 400 on 11.11.2026 (owner):
                                                           // step B's stores — Stores and rules in the header, Just bought from every Bought, the
                                                           // Needs-a-look rows' hooks — are part of the Shop now; their models, writes and the
                                                           // autofill still load in their own chunks
  'src/features/projects/pages/ProjectPage.tsx': 392,      // [354]; 375 → 392 on 25.11.2026 ([377]): @dnd-kit (12 kB), phases and blocks drag to reorder (owner: "Yes, all lists") — the plan is the page itself, so not a lazy part
  'src/features/work/pages/WorkPage.tsx': 378,             // [355] at its edge on 24.11.2026 (375.0 kB): the chunk names the shell lists move it by tens of bytes per build;
                                                           // +0.06 for the Add sheet's place kinds; 378 the same day: the Focus strip is a PagedStrip (‹ › with a mouse), +1.0 for ScrollPager
  'src/features/books/pages/BooksPage.tsx': 370,           // [350]
  'src/features/wishes/pages/WishesPage.tsx': 355,         // [337]
  'src/features/football/pages/FootballPage.tsx': 350,     // [331]
  'src/features/projects/pages/ProjectsPage.tsx': 350,     // [331]
  'src/features/notifications/pages/NotificationsPage.tsx': 345, // [303] new 26.11.2026: the bell's list page; 325 → 345 on 03.12.2026 (+16 kB measured against main
                                                           // the same day): the notification center (owner: "Make it look like a professional app notification
                                                           // center") — tabs, the type field list (Headless Listbox 6 kB, FieldSelect 2), swipe, day groups.
                                                           // The list left the shell for its own chunk (the bell preloads it when idle): the shell is unchanged
}

function skip(why) {
  if (required) { console.error(`verify-bundle-budget: ${why}`); process.exit(1) }
  console.log(`verify-bundle-budget: skipped (${why}; run npm run build first)`)
  process.exit(0)
}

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

let passed = 0
const problems = []
function check(name, ok, detail) {
  if (ok) passed++
  else problems.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

// The HTML and the manifest must agree on the shell, or the sums below read the wrong files.
const entryKey = Object.keys(manifest).find(k => manifest[k].isEntry)
check('the manifest has the entry', !!entryKey)
const fromManifest = entryKey ? closure(entryKey) : new Set()
check('index.html loads exactly the entry\'s static imports',
  fromManifest.size === shell.size && [...fromManifest].every(f => shell.has(f)),
  `html ${shell.size} files, manifest ${fromManifest.size}`)

// supabase-js sends this header; a build without VITE_SUPABASE_URL drops supabase-js.
// Outside the PR check, such a build is judged without those chunks: CI's number, estimated.
const supabaseChunks = new Set(Object.values(manifest).map(e => e.file)
  .filter(f => f.endsWith('.js') && readFileSync(join(dist, f), 'utf8').includes('X-Client-Info')))
const estimate = !required && [...shell].some(f => supabaseChunks.has(f))
const ciKb = files => sumKb(files) - sumKb([...files].filter(f => supabaseChunks.has(f)))
const judge = (name, files, budget) => {
  const kb = sumKb(files), ci = estimate ? ciKb(files) : kb
  rows.push([name, kb, ci, budget])
  check(estimate ? `${name} ~${ci.toFixed(0)} kB without supabase-js ≤ ${budget} kB: would fail in CI` : `${name} ${kb.toFixed(0)} kB ≤ ${budget} kB`, ci <= budget)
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

console.log(`verify-bundle-budget: first download, kB of gzip (JS + CSS)${estimate ? ', this build → without supabase-js' : ''} / budget`)
for (const [name, kb, ci, budget] of rows) {
  const size = estimate ? `${kb.toFixed(0).padStart(4)} → ${ci.toFixed(0).padStart(4)}` : kb.toFixed(0).padStart(4)
  console.log(`  ${ci <= budget ? '✓' : '✗'} ${name.padEnd(20)} ${size} / ${budget}`)
}
for (const p of problems) console.log(`  ✗ ${p}`)
if (![...shell].some(f => supabaseChunks.has(f))) console.log('\nThis build has no Supabase client (built without VITE_SUPABASE_URL): the deployed pages are larger by supabase-js.')
if (estimate) {
  console.log([
    '',
    'This build has the Supabase client (VITE_SUPABASE_URL was set when it was built); the PR check builds without',
    'VITE_* values, which leaves supabase-js out. Each row is judged without the chunks that hold it, an estimate',
    `of CI's number (${[...supabaseChunks].join(', ')}); on 03.12.2026 it ran 3–4 kB under CI's own build.`,
    'To measure exactly what CI measures:',
    '  env -u VITE_SUPABASE_URL -u VITE_SUPABASE_PUBLISHABLE_KEY -u VITE_SUPABASE_ANON_KEY npx vite build --outDir /tmp/dist-ci --emptyOutDir',
    '  node scripts/verify-bundle-budget.mjs --dist /tmp/dist-ci',
  ].join('\n'))
}
console.log(`\n${passed} passed, ${problems.length} failed`)
process.exit(problems.length ? 1 : 0)
