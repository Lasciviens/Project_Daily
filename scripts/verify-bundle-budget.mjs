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

// kB of gzip, page by page: one shared ceiling let a page take back what was
// moved out of it (Books' Kobo tab +67 kB, Shop's Stats +123 kB) and still pass.
// A new page gets its own line. Reset 03.12.2026 to the size measured that day
// (in brackets) with ~5 % room, from a build with the PR check's VITE_* values:
// every row was set on 07.11.2026 against a build without supabase-js, and 15 of
// the 19 rows were already over on the deployed app.
// 25.12.2026: the shell and every page 3–12 kB down, so the gain stays: date-fns' formatter and its language file left
// the app (5 kB of every page; dateFormat.ts, dateUtils.ts and relativeTime.ts write dates), Games' old look had gone before.
// Later that day +2 on every row: the sign-in's renewal waits for the server and the frame stands meanwhile (net/renewal.ts,
// WaitingFrame.tsx) — what the very first moment of a start hours later shows, so it can't come later.
const SHELL_KB = 371                                       // [343; 364 on 22.12.2026 (352 before): +10 every shared lucide icon and date-fns helper as one file each here, not ~60 single files across the pages; +0.9 the merged reads; +1.7 the early first reads' loader] every page pays this first · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 (its own chunk, 39.8 → 41.3 kB; the shell 366.7 → 368.2) · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 369.6 → 370.1); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 369.0 · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
const PAGE_KB = {                                          // the shell plus the page's own code
  'src/features/home/pages/HomePage.tsx': 602,             // [557] · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7); this page's own first reads start early too (its reads module, +2–5 kB) · 22.12.2026: 593 → 596, the Home features PR (measured 591.4 → 594.0): the weather slots that wait for MET’s nowcast, warnings and air line (+1.4), the three fields the departures and trip requests now carry for the vehicle line plus the no-retry-on-429 rule (+1.1); the parsers, the banner and the vehicle line load on demand · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 598.7 → 599.2); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 595.5 · 25.12.2026: +2, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/daily/pages/DailyPage.tsx': 575,           // [533] · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7); this page's own first reads start early too (its reads module, +2–5 kB) · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 572.6 → 573.1); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 568.6 · 25.12.2026: +2, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/recipes/pages/RecipesPage.tsx': 538,       // [507] Food · 25.12.2026: +1, everyday taps answered on the tap (the owner: "Go for 1") · 25.12.2026: +2, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/settings/pages/SettingsPage.tsx': 579,     // [526; 555.2 on 21.12.2026] +3: Notifications' channel rows are one component with the center’s type sheet (the option the owner chose, 21.12.2026: "Its settings per category sit on the same screen"), a shared chunk of their own · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 22.12.2026: +2, the new animations — the popup-grow door, the chart draw-in hook and the scroll-rise CSS add 0.93 kB to the shell, which every page pays · 22.12.2026: +1–2, the integrations check — TMDB’s required notice and logo on its card, the two data credit lines and the corrected API list texts (+0.8) · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: +2, the connection watch (248) — Subscriptions’ “Last worked” line on every watched card, the “Runs by itself” card and the landing on a card (+1.3), the notice’s words in the shell (+0.46) · 24.12.2026: +2, Media’s library and search — the one poster component (Trakt’s match sheet had a plain box of its own for a title without a picture; +0.5) and, in the shell on every page, the history’s passed-over entry and the last searches’ sign-out (+0.5); measured 574.1 · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/games/test-game/TestGamePage.tsx': 452,    // [447] Games · 24.12.2026: 505 → 460, the old look went (498 → 487 with the frame and the Library in the app's own parts) and a game's popup loads after the page (→ 453) · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/training/pages/TrainingPage.tsx': 485,     // [457] · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 25.12.2026: +1, the shell names every part that loads on demand, and Media’s people, several titles at once and Lists add nine (0.1 kB; this page was at its limit) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/health/pages/HealthPage.tsx': 465,         // [436] · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/developer/pages/DeveloperPage.tsx': 439,   // [413] · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/shop/pages/ShopPage.tsx': 429,             // [405] the stores step (owner, 11.11.2026) is part of the page; its models, writes and autofill load apart · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: +1, room for the build's own noise (it sat 50 bytes under its limit, and two builds of one source differ by about 45) and the connection watch’s words in the shell (+0.46) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/media/pages/MediaPage.tsx': 417,           // [401] · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: 428 → 423, the library, the search results, Stats and What to watch? load after the page (427 → 420.8, the new filters and the one search included) · 25.12.2026: 423 → 415, the Lists view loads on demand like Library and Stats (8.9 kB less than before it) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/projects/pages/ProjectPage.tsx': 434,      // [399] @dnd-kit included: the plan is the page itself (owner, 25.11.2026: "Yes, all lists") · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 430.7 → 431.1); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 430.1 · 25.12.2026: +1, everyday taps answered on the tap (the owner: "Go for 1") · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/work/pages/WorkPage.tsx': 429,             // [392] · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 23.12.2026: +2, the maintenance PR — supabase-js 2.120.1 (+1.5 on every page) and react-router 7.18.8 with its security fix (a little more) · 25.12.2026: +1, everyday taps answered on the tap (the owner: "Go for 1") · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/books/pages/BooksPage.tsx': 404,           // [376] · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 400.9 → 401.3); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 400.3 · 25.12.2026: +1, everyday taps answered on the tap (the owner: \"Go for 1\") · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/wishes/pages/WishesPage.tsx': 387,         // [362] · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 24.12.2026: the connection watch (248) — the new notice’s words are in the shell with every other notice’s (+0.46 kB on every page; measured 385.5 → 386.0, and two builds of one source differ by about 0.05); joined with the Games look, which left the shell a little lighter, it fits the limit from before: 384.7 · 25.12.2026: +1, the shell names every part that loads on demand, and Media’s people, several titles at once and Lists add nine (0.1 kB; this page was at its limit) · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/notifications/pages/NotificationsPage.tsx': 393, // [362] the notification center (owner, 03.12.2026: "Make it look like a professional app notification center!!"); the bell's list is its own chunk, not the shell's · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 22.12.2026: +2, the new animations — the popup-grow door, the chart draw-in hook and the scroll-rise CSS add 0.93 kB to the shell, which every page pays · 22.12.2026: +1–2, the integrations check — TMDB’s required notice and logo on its card, the two data credit lines and the corrected API list texts (+0.8) · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 25.12.2026: +2, everyday taps answered on the tap (the owner: "Go for 1") · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/football/pages/FootballPage.tsx': 387,     // [359] · 22.12.2026: +2, the new animations — the popup-grow door, the chart draw-in hook and the scroll-rise CSS add 0.93 kB to the shell, which every page pays · 23.12.2026: +2, supabase-js 2.118.0 → 2.120.1 adds 1.5 kB to the shell (its own chunk, 39.8 → 41.3 kB), which every page pays · 23.12.2026: +1, the device copy's packing (0.9 kB in the shell; about 80 ms less rebuilding of the copy at a start, measured on a made-up 6.2 MB copy at processor ×4) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +3, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
  'src/features/projects/pages/ProjectsPage.tsx': 383,     // [357] · 22.12.2026: the shell grew 12 kB, which every page pays — every shared icon and date helper is one file there (+10: 45–57 fewer files for a start), the merged reads (+0.9) and the early first reads' loader (+1.7) · 23.12.2026: +2, the maintenance PR — supabase-js 2.120.1 (+1.5 on every page) and react-router 7.18.8 with its security fix (a little more) · 25.12.2026: +1, round 3 and the glass switch (the owner: "Go for 3" · "Do that on every single one"): day steps, the finish ✓, the switch's style; the rest loads after the page · 25.12.2026: +2, the Apple look’s shapes and glass in the one stylesheet, and the drop-down’s door and the tabs’ track (the owner: "Continue on other parts other visual things to make more apple loook all around the app")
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
