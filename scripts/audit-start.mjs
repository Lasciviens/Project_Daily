// How a page starts (owner, 22.12.2026: "But remember first goal is to load app and data faster!"): for each page, how many
// files and backend requests its start needs, when the first screen is drawn, and when the page's own reads go
// out. Run it before and after a change that touches loading; a PR that claims "faster" quotes its numbers.
// Not in CI: the times need a quiet machine (compare a few runs, and the same machine before and after).
//
// It measures a production build on the mock backend (scripts/harness), never the real one:
//
//   VITE_SUPABASE_URL=https://mock.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=mock-publishable \
//   VITE_TMDB_READ_TOKEN=mock.read.token VITE_GOOGLE_CLIENT_ID=mock-client.apps.googleusercontent.com \
//   npx vite build --outDir /tmp/start-dist && npx vite preview --outDir /tmp/start-dist --port 5399 --strictPort --host 127.0.0.1
//   node scripts/audit-start.mjs                                  # every page: requests, files, paint times
//   node scripts/audit-start.mjs --routes home,daily --cpu 4 --runs 5 --sw
//
//   --base <url>     the served build (default http://127.0.0.1:5399/Project_Daily/)
//   --routes a,b     pages by their address (default: every page of the shell)
//   --slow <ms>      every backend answer is held this long (default 150, a phone's round trip)
//   --cpu <n>        the processor slowed n times (4 is about a phone)
//   --runs <n>       loads per page; the median is printed (default 3)
//   --sw             served by the service worker's cache, as the installed app is: one load installs it first
//   --waves          also print when requests start, in 100 ms steps, with what is asked more than once
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(path.resolve('node_modules/playwright'))
const { installMocks, SESSION } = require(path.resolve('scripts/harness/mock-server.cjs'))

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback }
const has = (name) => process.argv.includes(`--${name}`)
const BASE = arg('base', 'http://127.0.0.1:5399/Project_Daily/')
const SLOW = Number(arg('slow', 150))
const CPU = Number(arg('cpu', 1))
const RUNS = Math.max(1, Number(arg('runs', 3)))
const ROUTES = arg('routes', 'home,daily,recipes,media,training,health,shop,wishes,goals,books,football,games,work,projects,settings,notifications').split(',')

function chromePath() {
  const root = '/opt/pw-browsers'
  if (!fs.existsSync(root)) return undefined
  for (const d of fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d)).sort()) {
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const p = `${root}/${d}/${sub}/chrome`
      if (fs.existsSync(p)) return p
    }
  }
  return undefined
}

/** A request as one short line: db:tasks [due_date,status], fn:claude, auth:token. */
function short(u) {
  const url = new URL(u)
  const p = url.pathname.replace(/^\/(rest|functions|auth|storage)\/v1\//, (_m, k) => ({ rest: 'db:', functions: 'fn:', auth: 'auth:', storage: 'st:' })[k])
  const filters = [...url.searchParams.keys()].filter(k => !['select', 'order', 'limit', 'offset'].includes(k))
  return p + (filters.length ? ` [${filters.join(',')}]` : '')
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0 }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function measure(browser, route) {
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, serviceWorkers: has('sw') ? 'allow' : 'block' })
  await installMocks(context)
  await context.addInitScript(s => { try { localStorage.setItem('sb-mock-auth-token', JSON.stringify(s)) } catch { /* */ } }, SESSION)
  let t0 = 0
  let reqs = []
  let inflight = 0
  let lastDone = 0
  await context.route(/mock\.supabase\.co/, async (r) => {
    reqs.push({ t: Date.now() - t0, u: short(r.request().url()) })
    inflight++
    await sleep(SLOW)
    await r.fallback()
    inflight--
    lastDone = Date.now()
  })
  const page = await context.newPage()
  if (CPU > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU })
  if (has('sw')) {
    await page.goto(`${BASE}#/${route}`)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await sleep(12_000) // the worker caches every file
  }
  const runs = []
  for (let i = 0; i < RUNS; i++) {
    // A first visit each time: the device copy of the last answers (IndexedDB) is cleared; the worker's cache stays.
    await page.evaluate(() => new Promise(res => { try { const d = indexedDB.deleteDatabase('lasci-board'); d.onsuccess = d.onerror = d.onblocked = () => res(null) } catch { res(null) } })).catch(() => {})
    reqs = []; lastDone = 0; t0 = Date.now()
    if (i === 0 && !has('sw')) await page.goto(`${BASE}#/${route}`, { waitUntil: 'commit' })
    else await page.reload({ waitUntil: 'commit' })
    for (let waited = 0; waited < 20_000; waited += 100) {
      await sleep(100)
      if (inflight === 0 && lastDone && Date.now() - lastDone > 900) break
    }
    const seen = await page.evaluate(() => {
      const js = performance.getEntriesByType('resource').filter(r => /\.(js|css)(\?|$)/.test(r.name) && r.startTime < 1500)
      const fcp = performance.getEntriesByType('paint').find(p => p.name === 'first-contentful-paint')?.startTime ?? 0
      return new Promise(res => {
        let lcp = 0
        new PerformanceObserver(l => { for (const e of l.getEntries()) lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
        setTimeout(() => res({ files: js.length, fcp: Math.round(fcp), lcp: Math.round(lcp) }), 100)
      })
    })
    const steps = {}
    for (const q of reqs) (steps[Math.round(q.t / 100) * 100] ||= []).push(q.u)
    const mainStep = Object.entries(steps).sort((a, b) => b[1].length - a[1].length)[0]
    runs.push({ ...seen, requests: reqs.length, firstRequest: Math.min(...reqs.map(q => q.t)), mainWave: Number(mainStep?.[0] ?? 0), steps })
  }
  await context.close()
  return runs
}

const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox'] })
console.log(`audit-start: ${BASE} · answers held ${SLOW} ms · processor ×${CPU} · ${has('sw') ? 'from the service worker' : 'from the network'} · median of ${RUNS}`)
console.log('page           requests  files  first paint  main content  first request  page reads')
for (const route of ROUTES) {
  const runs = await measure(browser, route)
  const m = (k) => median(runs.map(r => r[k]))
  console.log(`${route.padEnd(14)} ${String(m('requests')).padStart(8)} ${String(m('files')).padStart(6)} ${String(m('fcp')).padStart(9)} ms ${String(m('lcp')).padStart(10)} ms ${String(m('firstRequest')).padStart(11)} ms ${String(m('mainWave')).padStart(7)} ms`)
  if (has('waves')) {
    for (const [t, list] of Object.entries(runs[runs.length - 1].steps).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const counts = {}
      for (const u of list) counts[u] = (counts[u] || 0) + 1
      const repeats = Object.entries(counts).filter(([, n]) => n > 1).map(([u, n]) => `${n}× ${u}`)
      console.log(`    ${String(t).padStart(5)} ms  ${String(list.length).padStart(3)} requests${repeats.length ? `  — ${repeats.join(' · ')}` : ''}`)
    }
  }
}
await browser.close()
