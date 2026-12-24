#!/usr/bin/env node
// Games → Fix → Not scraped → "Fix all" in the real app on the mock harness, at 402×874, the phone sideways
// 874×402 and 1469×680: a run with sure, unsure, not-found, unmatchable and failing games; Pause; a reload (Resume
// from the same place, nothing written by opening the page); the day's allowance at its floor; a save call that
// breaks off (nothing lost, no game sent twice); the storage budget; Accept / Others / None of these; the run's Undo;
// lookups made by hand joining a run; the Old matches filter (a previous match waits for a tap); where the run lives
// (it goes on on another Games tab, pauses by itself when Games is left, the app is hidden or Scrape one game is open,
// continues by itself on return — but not after a reload — with its badge on the Fix tab and the screen kept awake);
// and every way in (the Fix tab, Data health's hand-off, Needs review, the detail's own Scrape button unchanged).
//
//   node scripts/audit-games-fix-all.mjs --harness scripts/harness [--base http://127.0.0.1:5371/Project_Daily] [--shots <dir>] [--sizes phone,laptop]
//
// The harness (scripts/harness/README.md says how to start the app). ScreenScraper is never asked: the function is
// played by scripts/harness/screenscraper.cjs.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt }
const harness = opt('harness', process.env.APP_HARNESS)
if (!harness || !fs.existsSync(path.join(harness, 'mock-server.cjs'))) {
  console.error('usage: audit-games-fix-all.mjs --harness <dir containing mock-server.cjs> [--base url] [--shots dir]')
  process.exit(2)
}
const BASE = opt('base', 'http://127.0.0.1:5371/Project_Daily')
const SHOTS = opt('shots', null)
const SIZES = opt('sizes', 'phone,phone-sideways,laptop').split(',')
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

const { chromium } = require(path.resolve('node_modules/playwright'))
const { installMocks, SESSION } = require(path.resolve(harness, 'mock-server.cjs'))
const { screenScraperMock, screenScraperMedia } = require(path.resolve(harness, 'screenscraper.cjs'))
const { buildTables } = require(path.resolve(harness, 'seed.cjs'))

function chromePath() {
  const root = '/opt/pw-browsers'
  if (!fs.existsSync(root)) return undefined
  if (fs.existsSync(`${root}/chromium`) && fs.statSync(`${root}/chromium`).isFile()) return `${root}/chromium`
  for (const d of fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d)).sort()) {
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const p = `${root}/${d}/${sub}/chrome`
      if (fs.existsSync(p)) return p
    }
  }
  return undefined
}

// ── Made-up games: 26 unscraped SNES games, each with its ROM file ───────────────────────────────────────────────
const uid = n => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NAMES = ['Aurora Quest', 'Brass Kingdom', 'Comet Runner', 'Dune Rally', 'Ember Knights', 'Frost Harbor', 'Glimmer Cave', 'Hollow Peak',
  'Iron Lantern', 'Jade Circuit', 'Kite Squadron', 'Lumen Drift', 'Mossy Ruins', 'Nova Pinball', 'Opal Tower', 'Paper Samurai', 'Quartz Mine',
  'River Raiders', 'Sky Orchard', 'Tin Soldier Tactics', 'Umbra Castle', 'Velvet Racer', 'Willow Tales', 'Xeno Garden', 'Yonder Isles', 'Zephyr Golf']
// By title order: 5 is found by file but its save is refused; 13–14 by name only; 15 a file name guess; 16 a file
// match flagged as a hack; 17–18 unknown to ScreenScraper; 19 cannot be looked up; 20 fails; 21 had no match before
// (the journal says so) — everything else is found by its exact file.
// 27 is not in "Not scraped": the old scraper matched it (entry 777) — the Old matches filter's one game.
const OLD_MATCH = uid(27)
const ENTRIES = { [OLD_MATCH]: 'previous', [uid(5)]: 'file:fail', [uid(13)]: 'name', [uid(14)]: 'name', [uid(15)]: 'guess', [uid(16)]: 'hack', [uid(17)]: 'none', [uid(18)]: 'none', [uid(19)]: 'unmatchable', [uid(20)]: 'error' }
const KNOWN_MISS = uid(21)

function fixtures(extra = 0) {
  const seed = buildTables(new Date())
  const g0 = seed.games.find(g => g.library === 'retro')
  const p0 = seed.game_platforms.find(p => p.game_id === g0.id)
  const games = NAMES.map((t, i) => ({ ...g0, id: uid(i + 1), title: `${t} (Europe)`, play_status: 'backlog', description: null, release_year: null, genres: ['Action'], primary_cover_url: null, ss_jeu_id: null, ss_scraped_at: null, esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null, finished_at: null }))
  games.push({ ...games[0], id: OLD_MATCH, title: 'Old Harbor (Europe)', external_source: 'screenscraper', external_ref: '777' })
  // A longer list for the runs that are watched from elsewhere: each found by its exact file.
  for (let i = 0; i < extra; i++) games.push({ ...games[0], id: uid(101 + i), title: `Zz Arcade Pack ${String(i + 1).padStart(2, '0')} (Europe)` })
  const file = g => `./${g.title}.sfc`
  const game_platforms = games.map((g, i) => ({ ...p0, id: uid(1000 + i), game_id: g.id, system: 'snes', esde_system: 'snes', esde_path: file(g), is_primary_variant: true, esde_playcount: null, esde_playtime_seconds: null, esde_last_played: null }))
  const scrape_decisions = [{ id: uid(9001), user_id: g0.user_id, run_id: uid(9002), game_id: KNOWN_MISS, decision: 'no_match', matched_title: null, created_at: new Date(Date.now() - 86400e3).toISOString(), written_values: null }]
  return { games, game_platforms, scrape_decisions }
}

const found = []
const note = (ok, text) => { if (ok) console.log(`  ✓ ${text}`); else { console.log(`  ✗ ${text}`); found.push(text) } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

async function open(browser, { w, h, phone }, mockOpts = {}, extra = 0) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, timezoneId: 'Europe/Oslo', locale: 'en-GB', serviceWorkers: 'block' })
  const ss = screenScraperMock({ entries: ENTRIES, ...mockOpts })
  const store = await installMocks(context, { tables: fixtures(extra), functions: { 'screenscraper-sync': ss, 'screenscraper-media': screenScraperMedia } })
  // Each lookup and save call takes a moment, so a test can press Pause while one is out.
  // `gen` goes up when the test leaves the page: a call that was out then never reaches the function.
  const hold = { ms: 0, gen: 0 }
  await context.route(url => url.pathname.endsWith('/screenscraper-sync'), async route => {
    const action = (() => { try { return JSON.parse(route.request().postData() ?? '{}').action } catch { return null } })()
    const gen = hold.gen
    if (hold.ms && (action === 'find_batch' || action === 'apply_batch')) await new Promise(r => setTimeout(r, hold.ms))
    if (gen !== hold.gen) return route.abort().catch(() => {})
    return route.fallback()
  })
  await context.addInitScript(session => localStorage.setItem('sb-mock-auth-token', JSON.stringify(session)), SESSION)
  // When anything last scrolled: `press` waits for a page that stands still.
  await context.addInitScript(() => { window.__lastScroll = 0; document.addEventListener('scroll', () => { window.__lastScroll = performance.now() }, true) })
  // The screen wake lock, counted: how often it was asked for and whether one is held now.
  await context.addInitScript(() => {
    window.__wake = { asked: 0, held: 0 }
    Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => ({ request: async () => { window.__wake.asked++; window.__wake.held++; return { release: async () => { window.__wake.held-- } } } }) })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  return { context, page, store, ss, hold, errors }
}

// On the phone a tap that arrives while the page is still moving lands on whatever has slid under the finger (the
// touch hits the button, its click a row higher): the app's header slides with the scroll direction, and at 874×402
// the list keeps settling for about a second after it gets shorter (a new filter). No finger taps a moving page:
// bring the button to a place where nothing covers it, wait until nothing has scrolled for half a second and the
// button stands still, then tap that very point.
const restless = []
async function press(phone, locator) {
  if (!phone) return locator.click()
  const page = locator.page()
  await locator.waitFor({ timeout: 30_000 })
  const where = () => locator.evaluate(el => {
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const at = document.elementFromPoint(x, y)
    return { free: !!at && (el === at || el.contains(at)) && !el.disabled, quiet: performance.now() - (window.__lastScroll ?? 0) > 500, x, y }
  })
  let last = null
  for (let i = 0; i < 40; i++) {
    const now = await where()
    if (now.free && now.quiet && last && Math.abs(now.y - last.y) < 1 && Math.abs(now.x - last.x) < 1) return page.touchscreen.tap(now.x, now.y)
    if (!now.free && now.quiet) await locator.evaluate((el, block) => el.scrollIntoView({ block }), ['center', 'end', 'start'][i % 3])
    last = now
    await page.waitForTimeout(250)
  }
  // Ten seconds and the page still moves (seen at 874×402 in One game: the header rows slide in and out without end
  // at some content heights — the page's own behaviour, noted for later): the click goes to the button itself.
  restless.push(`${(await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 30)} @ ${page.viewportSize()?.width}×${page.viewportSize()?.height}`)
  return locator.dispatchEvent('click')
}
/**
 * Starts a run with the card's own button (Fix all, Retry). At 874×402 a tap right after the list got shorter (a new
 * filter, a closed run) sometimes lands a row off — the page is still moving under the finger, as it does for the
 * page's other buttons there — so a start whose card did not react is tapped once more, as a person would.
 */
async function pressStart(phone, page, name) {
  const button = () => card(page).getByRole('button', { name })
  for (let i = 0; i < 3; i++) {
    await press(phone, button())
    if (await button().waitFor({ state: 'detached', timeout: 2500 }).then(() => true, () => false)) return
  }
  throw new Error(`pressing ${name} never started a run`)
}

const card = page => page.locator('section', { has: page.getByRole('heading', { name: 'Fix all' }) }).first()
const kept = page => page.evaluate(() => JSON.parse(localStorage.getItem('lasci.games.scrapeQueue') ?? 'null'))

const tab = (page, name) => page.getByRole('tab', { name: new RegExp(`^${name}`) }).first()
/** ⋯ → a line of the page's More menu. */
async function more(page, phone, name) {
  await press(phone, page.getByRole('button', { name: 'More', exact: true }).filter({ visible: true }).first())
  await press(phone, page.getByRole('menuitem', { name }))
}
async function toManyGames(page, phone) {
  await page.goto(`${BASE}/#/games?section=fix`)
  const list = page.getByRole('button', { name: /^Not scraped/ }).first()
  await list.waitFor({ timeout: 20_000 })
  await press(phone, list)
  await card(page).waitFor({ timeout: 10_000 })
  await page.getByText(/^\d+ games?\b/).first().waitFor({ timeout: 10_000 })
}

/** "Saved 17 To pick 4 No match 3 Failed 2" → { Saved: 17, … } plus done/total. */
async function counters(page) {
  const text = (await card(page).innerText()).replace(/\s+/g, ' ')
  const n = label => { const m = new RegExp(`${label} (\\d+)`).exec(text); return m ? Number(m[1]) : null }
  const p = /(\d+) \/ (\d+)/.exec(text)
  return { done: p ? Number(p[1]) : null, total: p ? Number(p[2]) : null, saved: n('Saved'), pick: n('To pick'), noMatch: n('No match'), failed: n('Failed'), text }
}
/** Waits for the card to say something; when it never does, the error says what the card showed instead. */
const settled = async (page, what, timeout = 30_000) => card(page).getByText(what).first().waitFor({ timeout }).catch(async e => {
  const text = (await card(page).innerText().catch(() => '(no card)')).replace(/\s+/g, ' ')
  throw new Error(`the Fix all card never said ${what} — it said: ${text.slice(0, 400)}\n${e.message.split('\n')[0]}`)
})

/** Nothing of the queue's own is cut off or pushed off the screen, and the page does not scroll sideways. */
const laidOut = page => page.evaluate(() => {
  const main = document.querySelector('[data-app-scroller]')
  const wide = document.documentElement.scrollWidth > window.innerWidth + 1 || (main && main.scrollWidth > main.clientWidth + 1)
  const cardEl = [...document.querySelectorAll('section')].find(s => s.querySelector('h2')?.textContent?.trim().toLowerCase() === 'fix all')
  const picks = document.querySelector('section[aria-label="Needs your pick"]')
  const out = []
  for (const root of [cardEl, picks]) {
    if (!root) continue
    const box = root.getBoundingClientRect()
    for (const b of root.querySelectorAll('button')) {
      const r = b.getBoundingClientRect()
      if (r.width === 0) continue
      if (r.right > Math.min(box.right, window.innerWidth) + 0.5 || r.left < box.left - 0.5) out.push(`button "${b.textContent.trim()}" leaves its card`)
      if (b.scrollWidth > b.clientWidth + 1) out.push(`button "${b.textContent.trim()}" is cut`)
    }
  }
  return { wide: !!wide, out }
})
const shot = async (page, name, locator) => {
  if (!SHOTS) return
  if (locator) await locator.evaluate(el => el.scrollIntoView({ block: 'nearest' })).catch(() => {})
  await page.waitForTimeout(450)
  await page.screenshot({ path: path.join(SHOTS, `review-${name}.png`) })
}
const layout = async (page, where) => { const l = await laidOut(page); note(!l.wide && !l.out.length, `${where}: nothing cut, nothing off the screen${l.out.length ? ` (${l.out.join('; ')})` : ''}${l.wide ? ' (the page scrolls sideways)' : ''}`) }

// ── The run: every kind of game, Pause, a reload, the allowance, a broken save, picks, Undo ───────────────────────
async function runFlow(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name} ${size.w}×${size.h}: the run`)
  const { context, page, store, ss, hold, errors } = await open(browser, size)
  await toManyGames(page, phone)
  const fix = card(page).getByRole('button', { name: /^Fix all/ })
  const first = await fix.evaluate(el => {
    const r = el.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { onScreen: r.top >= 0 && r.bottom <= window.innerHeight && !!at && (at === el || el.contains(at)), scrolled: el.closest('[data-app-scroller]')?.scrollTop ?? 0, top: Math.round(r.top) }
  })
  note(first.onScreen && first.scrolled === 0, `the quick button is first: Fix all is on screen when Not scraped opens, without scrolling (its top at ${first.top}px of ${size.h})`)
  const order = await page.evaluate(() => [...document.querySelectorAll('h2')].filter(h => h.offsetParent).map(h => h.textContent.trim().toLowerCase()).filter(t => t === 'fix all' || t === 'which games'))
  note(same(order, ['fix all', 'which games']), 'Fix all is above the by-hand Find and Save, which stay below it')
  note((await fix.innerText()).trim() === 'Fix all · 25', `one button: "${(await fix.innerText()).trim()}" (26 unscraped, 1 had no match last time)`)
  note(/1 game left out/.test(await card(page).innerText()), 'the game ScreenScraper did not know last time is left out, and the card says so')
  note(ss.calls.every(c => c.action !== 'find_batch' && c.action !== 'apply_batch') && store.rows('games').every(g => !g.ss_jeu_id), 'opening the screen looks nothing up and writes nothing')
  await layout(page, 'before the run')
  await shot(page, `${name}-1-idle`, card(page))

  // Start, and pause while the first lookup is out.
  hold.ms = 4000
  await pressStart(phone, page, /^Fix all/)
  await settled(page, 'Looking up 10…')
  note(await page.locator('button[title^="Find matches"]').first().isDisabled(), 'while Fix all has a call out, the by-hand Find waits (one line of calls)')
  await shot(page, `${name}-2-running`, card(page))
  await press(phone, card(page).getByRole('button', { name: 'Pause' }))
  await settled(page, 'Paused.')
  let c = await counters(page)
  note(ss.calls.filter(x => x.action === 'apply_batch').length === 0 && c.saved === 0, 'Pause: the lookup in flight finishes, nothing new starts — the sure matches wait, unsaved')
  note(c.total === 25 && c.done === 0 && c.pick === 0, `paused at ${c.done} / ${c.total} (the first 10 are found; none settled yet)`)
  await layout(page, 'paused')
  await shot(page, `${name}-3-paused`, card(page))

  // Resume to the end of round one's saves, then leave by reloading mid-run.
  hold.ms = 1500
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Saving \d+…/)
  await settled(page, 'Looking up 10…')
  const beforeReload = { calls: ss.calls.length, saved: store.rows('games').filter(g => g.ss_jeu_id).length }
  const keptBefore = await kept(page)
  hold.gen++ // the lookup that is out is lost with the page
  await page.reload()
  await card(page).waitFor({ timeout: 20_000 })
  await settled(page, 'Paused: the app was closed or reloaded.')
  await page.waitForTimeout(1200)
  c = await counters(page)
  const afterReload = { calls: ss.calls.filter(x => x.action === 'find_batch' || x.action === 'apply_batch').length, saved: store.rows('games').filter(g => g.ss_jeu_id).length }
  note(afterReload.saved === beforeReload.saved && afterReload.calls <= beforeReload.calls, 'after a reload the run is paused and offers Resume; coming back sends nothing and writes nothing')
  note(c.saved === beforeReload.saved && c.total === 25, `…from the same place: ${c.done} / ${c.total}, ${c.saved} saved (${keptBefore?.queue?.savedIds?.length ?? '?'} were kept on the device)`)
  note(JSON.stringify(await kept(page)).length < 20_000, `what is kept on the device is small (${JSON.stringify(await kept(page)).length} bytes for 25 games)`)
  await layout(page, 'after the reload')
  await shot(page, `${name}-4-after-reload`, card(page))

  // The day's allowance: one more round fits, then the function refuses.
  ss.state.left = 310
  hold.ms = 200
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, 'Today’s ScreenScraper allowance is used — continue tomorrow.')
  c = await counters(page)
  const atFloor = store.rows('games').filter(g => g.ss_jeu_id).length
  note(/keeping the last 300 for the handheld/.test(c.text), 'at the floor the run stops and says why (with the function\'s own count)')
  await page.waitForTimeout(400)
  note((await page.getByText(/keeping the last 300 for the handheld/).count()) === 1, '…on the card only: no toast repeats it over the card\'s buttons')
  note(c.saved === atFloor && atFloor >= beforeReload.saved, `what was saved stays (${atFloor}); the rest waits`)
  await layout(page, 'at the allowance')
  await shot(page, `${name}-5-allowance`, card(page))

  // "Tomorrow": the allowance is back, but the next save call loses its connection after doing its work.
  ss.state.left = 20000
  ss.state.breakNextSave = true
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /^Stopped: /)
  await page.waitForTimeout(1500) // the library refresh settles the save nobody heard back from
  c = await counters(page)
  const landed = store.rows('games').filter(g => g.ss_jeu_id).length
  note(c.saved === landed, `a save call that broke off: the library settles it — ${c.saved} saved on the card, ${landed} in the database`)
  await shot(page, `${name}-6-broken-save`, card(page))
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Finished/, 60_000)
  await page.waitForTimeout(800)
  c = await counters(page)
  const saves = ss.state.started
  note(new Set(saves).size === saves.length, `no game was started by a save twice (${saves.length} started in ${ss.calls.filter(x => x.action === 'apply_batch').length} calls of at most 5, one of them refused at the floor)`)
  note(ss.calls.every(x => (x.action !== 'find_batch' || x.ids.length <= 10) && (x.action !== 'apply_batch' || x.ids.length <= 5)), 'rounds of at most 10 lookups and 5 saves')
  note(!ss.calls.some(x => x.action === 'find_batch' && x.ids.includes(KNOWN_MISS)), 'the game with no match last time was not asked about again')
  // 25 in the run: 16 by file (one of them refused on save), 2 by name, 1 guess, 1 hack → 4 picks; 2 unknown + 1 unmatchable; 1 lookup error.
  note(/Finished — 4 wait for your pick, 2 failed below\./.test(c.text), 'a finished run says the next step: "Finished — 4 wait for your pick, 2 failed below."')
  note(same([c.done, c.total, c.saved, c.pick, c.noMatch, c.failed], [25, 25, 16, 4, 3, 2]), `the counters: ${c.done} / ${c.total}, saved ${c.saved}, to pick ${c.pick}, no match ${c.noMatch}, failed ${c.failed}`)
  const savedRows = store.rows('games').filter(g => g.ss_jeu_id)
  note(savedRows.length === 16 && [13, 14, 15, 16].every(n => !store.rows('games').find(g => g.id === uid(n)).ss_jeu_id), 'only matches by the exact file were saved by themselves; name, guess and hack-flagged matches were not')
  await layout(page, 'finished')
  await shot(page, `${name}-7-finished`, card(page))

  // Needs your pick.
  const picks = page.locator('section[aria-label="Needs your pick"]')
  note((await picks.locator('li').count()) === 4 && /Needs your pick · 4/i.test(await picks.innerText()), 'Needs your pick lists the four unsure matches, each with its cover, console and how it was found')
  await layout(page, 'the pick list')
  await shot(page, `${name}-8-picks`, picks)
  const row = n => picks.locator('li', { hasText: NAMES[n - 1] })
  // None says its result, with its Undo.
  await press(phone, row(16).getByRole('button', { name: /^None of these/ }))
  const left = page.getByText('Left as it is')
  await left.first().waitFor({ timeout: 5000 })
  await shot(page, `${name}-18-toast-none`)
  note((await kept(page)).rejected.includes(uid(16)), 'None says "Left as it is" with an Undo')
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await row(16).waitFor({ timeout: 5000 })
  note(!(await kept(page)).rejected.includes(uid(16)) && (await picks.locator('li').count()) === 4, '…and Undo puts the pick back and forgets the answer')
  await press(phone, row(13).getByRole('button', { name: /^Accept/ }))
  const savedToast = page.getByText(`Saved ${NAMES[12]} (Europe)`)
  await savedToast.first().waitFor({ timeout: 10_000 }).catch(() => {})
  note((await savedToast.count()) > 0, `Accept says its result: "Saved ${NAMES[12]} (Europe)"`)
  await shot(page, `${name}-19-toast-accept`)
  await row(13).waitFor({ state: 'detached', timeout: 10_000 })
  await card(page).getByText(/Saved 17/).waitFor({ timeout: 10_000 }).catch(() => {})
  c = await counters(page)
  note(c.saved === 17 && !!store.rows('games').find(g => g.id === uid(13)).ss_jeu_id, `Accept: one tap saves the pick like the others (saved ${c.saved})`)
  await press(phone, row(15).getByRole('button', { name: /^None of these/ }))
  await left.first().waitFor({ timeout: 5000 })
  await row(15).waitFor({ state: 'detached', timeout: 10_000 })
  c = await counters(page)
  note(c.noMatch === 4 && (await kept(page)).rejected.includes(uid(15)) && !store.rows('games').find(g => g.id === uid(15)).ss_jeu_id, '"None of these": nothing saved, counted under No match, remembered on the device')

  // Failed and No match, with the reason.
  const failed = page.locator('section', { has: page.getByRole('button', { name: /^Failed · 2/ }) })
  note(/the journal refused the save/.test(await failed.innerText()) && /ScreenScraper is busy/.test(await failed.innerText()), 'Failed lists each game with the reason (a refused save, a failed lookup)')
  const misses = page.getByRole('button', { name: /^No match · 4/ })
  await press(phone, misses)
  const missBox = page.locator('section', { has: misses })
  note(/does not know this game/.test(await missBox.innerText()) && /Cannot be looked up: ScreenScraper needs at least 4 letters/.test(await missBox.innerText()) && /None of these/.test(await missBox.innerText()), 'No match lists each game with the reason (unknown, cannot be looked up, your own answer)')
  await layout(page, 'the lists')
  await shot(page, `${name}-9-failed-and-no-match`, failed)

  // Others: the other candidates are one tap away, on Scrape one game.
  await press(phone, row(14).getByRole('button', { name: /^Others/ }))
  await page.getByText(`${NAMES[13]} II`).first().waitFor({ timeout: 10_000 })
  note((await page.getByText(/\(Prototype\)/).count()) > 0, 'Others: one tap opens Scrape on that game, with ScreenScraper\'s other results')
  await shot(page, `${name}-10-others`)
  await press(phone, page.getByRole('button', { name: /^Not scraped — back/ }))
  await card(page).waitFor()

  // The run's Undo.
  await press(phone, card(page).getByRole('button', { name: /^Undo run/ }))
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Undo this run of 17 games?').waitFor({ timeout: 5000 })
  await shot(page, `${name}-11-undo-question`)
  await press(phone, dialog.getByRole('button', { name: 'Undo', exact: true }))
  await card(page).getByText(/Saved 0/).waitFor({ timeout: 15_000 }).catch(() => {})
  c = await counters(page)
  note(c.saved === 0 && store.rows('games').every(g => !g.ss_jeu_id), 'Undo run asks first, then puts every game of the run back (accepted picks included)')
  note(ss.calls.filter(x => x.action === 'undo').every(x => x.ids.length > 0 && x.ids.length <= 25), 'the undo goes to the function in parts of at most 25 games')

  // Close, and a new run skips what the owner answered and what ScreenScraper did not know.
  await press(phone, card(page).getByRole('button', { name: 'Close' }))
  const end = page.getByRole('dialog')
  await end.getByText('End this Fix all run?').waitFor({ timeout: 5000 })
  await press(phone, end.getByRole('button', { name: 'End run' }))
  await end.waitFor({ state: 'detached', timeout: 5000 })
  const again = card(page).getByRole('button', { name: /^Fix all/ })
  await again.waitFor({ timeout: 5000 })
  await page.waitForTimeout(1500)
  const label = (await again.innerText()).trim()
  const text = await card(page).innerText()
  // 26 unscraped again; left out: the earlier miss (21), the two new misses (17, 18) and "None of these" (15).
  note(label === 'Fix all · 22' && /4 games left out/.test(text), `a new run would skip the 4 games without a match or answered "None of these": "${label}"`)
  await layout(page, 'closed')
  await shot(page, `${name}-12-next-run`, card(page))
  await pressStart(phone, page, /^Retry · \d+$/)
  await settled(page, /Finished/, 30_000)
  c = await counters(page)
  note(c.total === 4 && ss.calls.filter(x => x.action === 'find_batch').at(-1).ids.includes(uid(15)), 'Retry: only when the owner asks are those four looked up again')

  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

// ── The storage budget ───────────────────────────────────────────────────────────────────────────────────────────
async function storageFlow(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name}: the storage budget`)
  const { context, page, store, errors } = await open(browser, size, { copies: 3 })
  await toManyGames(page, phone)
  await pressStart(phone, page, /^Fix all/)
  await settled(page, /The storage budget is full/)
  let c = await counters(page)
  note(c.saved === 4 && store.rows('games').filter(g => g.ss_jeu_id).length === 4, `a copy the budget refuses stops the run after that save call (${c.saved} saved, the result said "shown online")`)
  await layout(page, 'at the storage budget')
  await shot(page, `${name}-13-storage`, card(page))
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Finished/, 60_000)
  c = await counters(page)
  note(c.saved === 16, 'Resume goes on without copies and is not stopped for the budget again')
  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

// ── Lookups made by hand join the run; Old matches wait for a tap ────────────────────────────────────────────────
async function byHandFlow(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name}: by hand first, and Old matches`)
  const { context, page, store, ss, errors } = await open(browser, size)
  await toManyGames(page, phone)
  await press(phone, page.locator('button[title^="Find matches"]').first())
  await page.getByText(`→ ${NAMES[0]} (ScreenScraper)`).first().waitFor({ timeout: 10_000 })
  const byHand = ss.calls.filter(x => x.action === 'find_batch')[0].ids
  await pressStart(phone, page, /^Fix all/)
  await settled(page, /Finished/, 60_000)
  const later = ss.calls.filter(x => x.action === 'find_batch').slice(1).flatMap(x => x.ids)
  let c = await counters(page)
  note(byHand.length === 10 && !later.some(id => byHand.includes(id)) && c.saved === 16, `the 10 lookups made by hand joined the run without a second request (saved ${c.saved})`)
  note(new Set(ss.state.started).size === ss.state.started.length && (await page.getByRole('button', { name: /^Save \d+ ticked/ }).innerText()).includes('Save 0 ticked'), '…and are no longer offered to "Save ticked": no game can be saved twice')
  await press(phone, card(page).getByRole('button', { name: 'Close' }))
  await press(phone, page.getByRole('dialog').getByRole('button', { name: 'End run' }))
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 })
  await press(phone, page.getByRole('button', { name: 'Old matches', exact: true }).first())
  const fix = card(page).getByRole('button', { name: 'Fix all · 1', exact: true })
  await fix.waitFor({ timeout: 10_000 })
  await pressStart(phone, page, 'Fix all · 1')
  await settled(page, /Finished/, 30_000)
  c = await counters(page)
  const old = () => store.rows('games').find(g => g.id === OLD_MATCH)
  const picks = page.locator('section[aria-label="Needs your pick"]')
  note(c.saved === 0 && c.pick === 1 && !old().ss_scraped_at && /Previous match/.test(await picks.innerText()) && !/replaces its match/.test(await picks.innerText()), 'Old matches: a previous match found by its id alone is not saved by itself — it waits for one tap')
  await shot(page, `${name}-17-old-match-pick`, picks)
  await press(phone, picks.getByRole('button', { name: /^Accept/ }))
  await card(page).getByText(/Saved 1/).waitFor({ timeout: 10_000 }).catch(() => {})
  note(old().ss_jeu_id === '777' && !!old().ss_scraped_at, '…and Accept saves it')
  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

// ── Where the run lives: the whole Games page, while the owner is there ──────────────────────────────────────────
async function awayFlow(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name}: the run goes on in Games, pauses when you leave, continues when you are back`)
  const { context, page, ss, hold, errors } = await open(browser, size, {}, 60)
  const calls = () => ss.calls.filter(x => x.action === 'find_batch' || x.action === 'apply_batch').length
  /** No call starts for two seconds (the one that was out has answered). */
  const still = async () => { await page.waitForTimeout(hold.ms + 700); const a = calls(); await page.waitForTimeout(2000); return calls() === a }
  /** A new call starts by itself within a few seconds. */
  const goesOn = async () => { const a = calls(); for (let i = 0; i < 40 && calls() === a; i++) await page.waitForTimeout(200); return calls() > a }
  const state = async () => { const q = (await kept(page))?.queue; return q ? `${q.status}/${q.reason}` : 'none' }
  const wake = () => page.evaluate(() => window.__wake)
  const setHidden = hidden => page.evaluate(h => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  const fixTab = what => page.getByRole('tab', { name: new RegExp(`^Fix · Fix all is ${what}`) }).first()

  await toManyGames(page, phone)
  hold.ms = 900
  await pressStart(phone, page, /^Fix all/)
  await settled(page, /Looking up 10…|Saving \d+…/)
  await shot(page, `${name}-20-card-first-running`, card(page))

  // Another tab of Games: the run goes on, and the Fix tab shows it.
  await press(phone, tab(page, 'Library'))
  note(await goesOn() && await goesOn(), 'on another Games tab (Library) the run goes on')
  await fixTab('running: \\d+ of 85').waitFor({ timeout: 5000 }).catch(() => {})
  const badge = await fixTab('running').innerText().catch(() => '')
  note(/\d+\/85/.test(badge), `…and the Fix tab shows it: "${badge.replace(/\s+/g, ' ').trim()}"`)
  note((await wake()).held === 1, 'the screen is kept awake while it runs')
  await shot(page, `${name}-21-badge-running`, fixTab('running'))

  // The app goes to the background (another app, the screen locks).
  await setHidden(true)
  note(await still() && (await state()) === 'paused/away', `the app hidden: the run pauses after the call in flight (${await state()})`)
  note((await wake()).held === 0, '…and lets go of the screen')
  await setHidden(false)
  note(await goesOn() && (await state()) === 'running/null', 'the app visible again: it continues by itself, no tap')
  note((await wake()).held === 1 && (await wake()).asked >= 2, '…and keeps the screen awake again')

  // Another page of the app.
  await page.evaluate(() => { window.location.hash = '#/media' })
  await page.locator('[data-games-heading]').waitFor({ state: 'detached', timeout: 10_000 })
  note(await still() && (await state()) === 'paused/away', `Games left for another page: the run pauses (${await state()})`)
  await page.evaluate(() => { window.location.hash = '#/games' })
  await page.locator('[data-games-heading]').waitFor({ state: 'attached', timeout: 10_000 })
  note(await goesOn() && (await state()) === 'running/null', 'back on Games: it continues by itself')

  // The badge is the way to the card; Scrape one game beside a run.
  await press(phone, fixTab('running'))
  await card(page).getByRole('button', { name: 'Pause' }).waitFor({ timeout: 5000 }).catch(() => {})
  note(await card(page).getByRole('button', { name: 'Pause' }).isVisible(), 'a tap on the Fix tab with its badge opens the run\'s card')
  await more(page, phone, /^Scrape one/)
  note(await still() && (await state()) === 'paused/away', `Scrape one game open: the run pauses, so its search and save have the account\'s parallel requests (${await state()})`)
  await press(phone, tab(page, 'Fix'))
  note(await goesOn() && (await state()) === 'running/null', 'Scrape one game closed: it continues by itself')

  // A press on Pause is not undone by coming back.
  await press(phone, card(page).getByRole('button', { name: 'Pause' }))
  await settled(page, 'Paused.')
  await press(phone, tab(page, 'Library'))
  await setHidden(true); await setHidden(false)
  note(await still() && (await state()) === 'paused/owner', 'paused by the owner: leaving and coming back does not start it')
  await fixTab('paused at').waitFor({ timeout: 5000 }).catch(() => {})
  const pausedBadge = await fixTab('paused at').innerText().catch(() => '')
  note(/‖ \d+\/85/.test(pausedBadge), `the badge with its paused mark: "${pausedBadge.replace(/\s+/g, ' ').trim()}"`)
  await shot(page, `${name}-22-badge-paused`, fixTab('paused at'))

  // A reload while it runs: it comes back paused and waits for Resume.
  await press(phone, fixTab('paused at'))
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Saving \d+…/)
  hold.gen++ // the save that is out never reaches the function
  await page.reload()
  await page.locator('[data-games-heading]').waitFor({ state: 'attached', timeout: 20_000 })
  await press(phone, tab(page, 'Library'))
  note(await still(), 'after a reload it does not continue by itself')
  note((await fixTab('paused at').count()) === 1, '…and the Fix tab shows it paused, also from the Library')
  await press(phone, fixTab('paused at'))
  await settled(page, 'Paused: the app was closed or reloaded.')
  hold.ms = 100
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Finished/, 90_000)
  // The save that was out at the reload: not failed, not sent again by the run — "not confirmed" until the owner asks.
  let c = await counters(page)
  const unconfirmed = Number(/Not confirmed (\d+)/.exec(c.text)?.[1] ?? 0)
  note(unconfirmed > 0 && c.failed === 2 && c.done + unconfirmed === 85 && /not confirmed below/.test(c.text), `the save cut off by the reload is no failure and was not sent again: ${unconfirmed} not confirmed, ${c.done} / ${c.total} done`)
  await press(phone, card(page).getByRole('button', { name: /^Check again/ }))
  await card(page).getByText(/85 \/ 85/).waitFor({ timeout: 60_000 }).catch(() => {})
  const started = ss.state.started
  note(new Set(started).size === started.length, `through every pause and the reload no game was started by a save twice (${started.length} saves)`)
  c = await counters(page)
  note(c.done === 85 && c.failed === 2, `Check again looks them up afresh and the run finishes: ${c.done} / ${c.total}, saved ${c.saved}, failed ${c.failed} (the two made-up failures)`)
  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

// ── The run never puts its entry over one the owner saved by hand ────────────────────────────────────────────────
async function handOverFlow(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name}: a save made by hand on Scrape one game while the run is paused`)
  const { context, page, store, ss, hold, errors } = await open(browser, size)
  await toManyGames(page, phone)
  hold.ms = 4000
  await pressStart(phone, page, /^Fix all/)
  await settled(page, 'Looking up 10…')
  await press(phone, card(page).getByRole('button', { name: 'Pause' }))
  await settled(page, 'Paused.')
  hold.ms = 100
  // Ten sure matches wait unsaved. The owner opens the first game and saves ANOTHER entry for it.
  await press(phone, page.locator('li', { hasText: `${NAMES[0]} (Europe)` }).getByRole('button', { name: 'Open' }).first())
  const other = page.getByRole('button', { name: new RegExp(`${NAMES[0]} II`) }).filter({ visible: true }).first()
  await other.waitFor({ timeout: 10_000 })
  await press(phone, other)
  const save = page.getByRole('button', { name: /^Save$/ }).filter({ visible: true }).first()
  await save.waitFor({ timeout: 10_000 })
  await press(phone, save)
  for (let i = 0; i < 50 && !store.rows('games').find(g => g.id === uid(1)).ss_jeu_id; i++) await page.waitForTimeout(200)
  const byOwner = store.rows('games').find(g => g.id === uid(1)).ss_jeu_id
  note(!!byOwner && ss.calls.some(x => x.action === 'apply'), `the owner saved another entry for ${NAMES[0]} by hand (entry ${byOwner})`)
  // Back to the card through the run's badge on the Fix tab.
  await press(phone, page.getByRole('tab', { name: /^Fix · Fix all is paused/ }).first())
  await settled(page, 'Paused.')
  await press(phone, card(page).getByRole('button', { name: 'Resume' }))
  await settled(page, /Finished/, 60_000)
  const sent = ss.calls.filter(x => x.action === 'apply_batch').flatMap(x => x.ids)
  note(store.rows('games').find(g => g.id === uid(1)).ss_jeu_id === byOwner && !sent.includes(uid(1)), 'Resume does not send the run\'s old entry for that game: the owner\'s entry stays')
  const c = await counters(page)
  note(c.saved === 16 && c.done === 25, `…and the game counts as saved, not skipped (saved ${c.saved} of ${c.done})`)
  note(/Undo run \(15\)/.test(c.text), 'the run\'s Undo covers only what the run saved (15)')
  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

// ── Every way in ─────────────────────────────────────────────────────────────────────────────────────────────────
async function waysIn(browser, size) {
  const { name, phone } = size
  console.log(`\n── ${name}: every way in`)
  const { context, page, ss, errors } = await open(browser, size)
  const active = async label => page.getByRole('button', { name: label, exact: true }).first().getAttribute('aria-pressed')

  // Analytics → Data health → the Cover art row.
  await page.goto(`${BASE}/#/games?section=analytics`) // the old address: Stats
  const health = page.getByRole('tab', { name: /Data health/ }).or(page.getByRole('button', { name: /Data health/ })).first()
  await health.waitFor({ timeout: 20_000 })
  await press(phone, health)
  const coverRow = page.getByRole('button', { name: /Find missing retro covers with ScreenScraper/ }).first()
  await coverRow.waitFor({ timeout: 10_000 })
  await shot(page, `${name}-14-data-health`, coverRow)
  await press(phone, coverRow)
  await card(page).waitFor({ timeout: 10_000 })
  note((await active('No cover')) === 'true' && (await card(page).getByRole('button', { name: /^Fix all · \d+/ }).count()) === 1, 'Data health\'s Cover art row lands on Not scraped → No cover, with Fix all on it')
  await shot(page, `${name}-15-from-data-health`, card(page))

  // The Fix tab → Needs review → Fix covers (the old address of Advanced opens the Fix tab).
  await page.goto(`${BASE}/#/games?section=advanced`)
  const review = page.getByRole('button', { name: /^Needs review/ }).first()
  await review.waitFor({ timeout: 20_000 })
  await press(phone, review)
  const fixCovers = page.getByRole('button', { name: 'Fix covers' })
  await fixCovers.waitFor({ timeout: 20_000 })
  await shot(page, `${name}-16-needs-review`, fixCovers)
  const l = await laidOut(page)
  note(!l.wide, 'Needs review: the new button does not widen the page')
  await press(phone, fixCovers)
  await card(page).waitFor({ timeout: 10_000 })
  note((await active('No cover')) === 'true' && (await card(page).getByRole('button', { name: /^Fix all · \d+/ }).count()) === 1, 'Needs review\'s "Fix covers" lands on the same screen, on No cover')
  note(ss.calls.every(c => c.action !== 'find_batch' && c.action !== 'apply_batch'), 'neither hand-off starts a run by itself: nothing is looked up until Fix all is pressed')

  // The detail's own Scrape button: Scrape one game, its search running — as before.
  await press(phone, tab(page, 'Library'))
  const first = page.locator('[data-game-id]').filter({ hasText: NAMES[0] }).first()
  await first.waitFor({ timeout: 20_000 })
  await press(phone, first)
  const scrape = page.getByRole('button', { name: `Scrape ${NAMES[0]} (Europe) on ScreenScraper` }).filter({ visible: true }).first()
  await scrape.waitFor({ timeout: 10_000 })
  await press(phone, scrape)
  await page.getByText(`${NAMES[0]} II`).first().waitFor({ timeout: 10_000 }).catch(() => {})
  note(ss.calls.some(c => c.action === 'search') && (await page.locator('section', { has: page.getByRole('heading', { name: 'Fix all' }) }).filter({ visible: true }).count()) === 0, 'the detail\'s Scrape button still opens Scrape one game with its search running (no queue there)')

  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 160)}` : ''})`)
  await context.close()
}

const browser = await chromium.launch({ executablePath: chromePath() })
try {
  for (const size of [
    { name: 'phone', w: 402, h: 874, phone: true },
    { name: 'phone-sideways', w: 874, h: 402, phone: true },
    { name: 'laptop', w: 1469, h: 680, phone: false },
  ].filter(s => SIZES.includes(s.name))) {
    await runFlow(browser, size)
    await storageFlow(browser, size)
    await byHandFlow(browser, size)
    await handOverFlow(browser, size)
    await awayFlow(browser, size)
    await waysIn(browser, size)
  }
} finally { await browser.close() }

if (restless.length) console.log(`\n(${restless.length} tap(s) went to the button itself because the page did not stand still for ten seconds: ${restless.join('; ')})`)
console.log(found.length ? `\n${found.length} finding(s)` : '\nall clear')
process.exit(found.length ? 1 : 0)
