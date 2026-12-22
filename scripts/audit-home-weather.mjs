#!/usr/bin/env node
// Audit — Home's rain line, weather warning banner and air quality line (MET Norway's Nowcast, MetAlerts and
// Airqualityforecast; docs/features/home.md → Weather, docs/integrations/met.md) in the real app on the mock harness.
// The four MET addresses are answered here, in MET's own shapes (scripts/fixtures/met/), around the browser's clock.
//
// It plays Home at a phone (402×874), the phone sideways (874×402), a laptop (1469×680) and a monitor (2450×1130)
// and checks, for each: the banner names the warning whole (one line; on a phone the time under the name) and opens
// the weather popup with the warning in full; the rain line
// stands on the weather tile (or widget) and in the brief's weather line; the air quality line has its place; nothing
// is cut by the page or overlaps. Then the cases without a screen of their own: a dry day with no warning, a
// position outside MET's area (nothing is asked), Stockholm (no air forecast), a broken answer, and the order of
// requests (the three never before Home's own data).
//
//   node scripts/audit-home-weather.mjs --harness scripts/harness [--base http://127.0.0.1:5371/Project_Daily] [--shots <dir>]
//
// The harness (scripts/harness/README.md says how to start the app); nothing here reaches MET or any real backend.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

// The browser runs in Oslo's time: the answers built here name the same clock times.
process.env.TZ = 'Europe/Oslo'
const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt }
const harness = opt('harness', process.env.APP_HARNESS)
if (!harness || !fs.existsSync(path.join(harness, 'mock-server.cjs'))) {
  console.error('usage: audit-home-weather.mjs --harness <dir containing mock-server.cjs> [--base url] [--shots dir]')
  process.exit(2)
}
const BASE = opt('base', 'http://127.0.0.1:5371/Project_Daily')
const SHOTS = opt('shots', null)
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

const { chromium } = require(path.resolve('node_modules/playwright'))
const { installMocks, SESSION } = require(path.resolve(harness, 'mock-server.cjs'))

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

const MIN = 60_000, HOUR = 60 * MIN
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')
const json = (body, status = 200) => ({ status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', expires: new Date(Date.now() + 3 * MIN).toUTCString() }, body: JSON.stringify(body) })

// ── MET's answers, in MET's shapes ────────────────────────────────────────────────────────────────────────────────
function forecast() {
  const start = Math.floor(Date.now() / HOUR) * HOUR
  const timeseries = Array.from({ length: 60 }, (_, i) => ({
    time: iso(start + i * HOUR),
    data: {
      instant: { details: { air_pressure_at_sea_level: 1012.4, air_temperature: 5.1 - (i % 12) / 4, cloud_area_fraction: 100, relative_humidity: 94.1, wind_from_direction: 158, wind_speed: 2.3 } },
      next_1_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } },
      next_6_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } },
    },
  }))
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [10.752, 59.914, 7] }, properties: { meta: { updated_at: iso(start), units: {} }, timeseries } }
}
/** A point every 5 minutes for 110 minutes; `rate(i)` is mm an hour at point i. */
function nowcast(rate, coverage = 'ok') {
  const start = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN
  return {
    type: 'Feature', geometry: { type: 'Point', coordinates: [10.752, 59.914, 7] },
    properties: {
      meta: { updated_at: iso(Date.now() - 2 * MIN), units: { precipitation_rate: 'mm/h' }, radar_coverage: coverage },
      timeseries: Array.from({ length: 23 }, (_, i) => ({
        time: iso(start + i * 5 * MIN),
        data: i === 0
          ? { instant: { details: { air_temperature: 5.1, precipitation_rate: rate(i) } }, next_1_hours: { summary: { symbol_code: 'lightrain' }, details: { precipitation_amount: 0.4 } } }
          : { instant: { details: { precipitation_rate: rate(i) } } },
      })),
    },
  }
}
function warning(color, name, startMs, endMs, n) {
  return {
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[10.5, 59.8], [11, 59.8], [11, 60.1], [10.5, 60.1], [10.5, 59.8]]] },
    properties: {
      area: 'Oslo', awareness_level: color === 'Orange' ? '3; orange; Severe' : '2; yellow; Moderate', certainty: 'Likely', event: 'blowingSnow', eventAwarenessName: name,
      description: 'Blowing snow is expected, with strong wind gusts from the north-east. Local differences in intensity; some places will see little of it.',
      instruction: 'Allow extra time for transportation and driving. Follow advice and check status from transport operators. Use tires fit for winter conditions.',
      consequences: 'Reduced visibility. Local driving conditions may become difficult due to snow accumulating on the road.',
      geographicDomain: 'land', id: `2.49.0.1.578.0.20261222100000.00${n}`, riskMatrixColor: color, severity: 'Moderate', status: 'Actual',
      title: `${name}, ${color.toLowerCase()} level, Oslo, ${iso(startMs)}, ${iso(endMs)}`, type: 'Alert',
      web: 'https://example.com/never-linked', contact: 'https://example.com/never-linked',
      resources: [{ description: 'CAP file', mimeType: 'application/xml', uri: 'https://example.com/never-fetched' }],
    },
    when: { interval: [iso(startMs), iso(endMs)] },
  }
}
const alerts = (...features) => ({ type: 'FeatureCollection', lang: 'en', lastChange: iso(Date.now()), features })
function air(aqi, reason = []) {
  const start = Math.floor(Date.now() / HOUR) * HOUR - 4 * HOUR
  const time = Array.from({ length: 48 }, (_, i) => ({ from: iso(start + i * HOUR), to: iso(start + i * HOUR), variables: { AQI: { value: aqi, units: '1' } }, reason: { variables: reason, sources: [] } }))
  return { meta: { reftime: iso(start), location: { name: 'Sentrum', areaclass: 'grunnkrets' }, superlocation: {}, sublocations: [] }, data: { time } }
}

/** The warning of every case: holds now, until 06:00 the day after tomorrow's start (a span that crosses a day). */
const tomorrowAt = h => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(h, 0, 0, 0); return d.getTime() }
const CASES = {
  // A yellow warning that holds now, rain from 20 minutes on, low air.
  wet: () => ({ nowcast: json(nowcast(i => (i >= 4 ? 0.9 : 0))), alerts: json(alerts(warning('Yellow', 'Blowing snow', Date.now() - HOUR, tomorrowAt(6), 1))), air: json(air(1.36)) }),
  // Two warnings (the orange one leads), raining until 25 minutes on, high air with PM10 named.
  severe: () => ({
    nowcast: json(nowcast(i => (i < 5 ? 1.4 : 0))),
    alerts: json(alerts(warning('Yellow', 'Blowing snow', Date.now() - HOUR, tomorrowAt(6), 1), warning('Orange', 'Very heavy rainshowers ongoing', Date.now() + 2 * HOUR, tomorrowAt(9), 2))),
    air: json(air(3.2, ['pm10_concentration'])),
  }),
  dry: () => ({ nowcast: json(nowcast(() => 0)), alerts: json(alerts()), air: json(air(1.36)) }),
  // Sweden: radar, no warnings, and MET's own refusal for the air forecast.
  stockholm: () => ({ nowcast: json(nowcast(i => (i >= 4 ? 0.9 : 0))), alerts: json(alerts()), air: json({ detail: 'unknown location: (18.069,59.329)' }, 400) }),
  // Answers that are not what MET documents: nothing may break.
  broken: () => ({ nowcast: json({ properties: { meta: { radar_coverage: 'ok', updated_at: 5 }, timeseries: 'soon' } }), alerts: json({ features: [{ properties: 'x' }, null, { properties: { status: 'Actual', riskMatrixColor: 'Red' }, when: { interval: 7 } }] }), air: { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: '<html>busy</html>' } }),
}

const found = []
const note = (ok, text) => { if (ok) console.log(`  ✓ ${text}`); else { console.log(`  ✗ ${text}`); found.push(text) } }

async function open(browser, { w, h, phone, kase, geo, glance = 0 }) {
  const context = await browser.newContext({
    viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, timezoneId: 'Europe/Oslo', locale: 'en-GB', serviceWorkers: 'block',
    ...(geo ? { geolocation: geo, permissions: ['geolocation'] } : {}),
  })
  const asked = []
  const answers = CASES[kase]()
  const outside = (url, request) => {
    if (url.hostname !== 'api.met.no') return null
    const product = ['locationforecast', 'nowcast', 'metalerts', 'airqualityforecast'].find(p => url.pathname.includes(`/${p}/`))
    asked.push({ product, url: url.href, at: Date.now(), headers: request.headers() })
    if (product === 'locationforecast') return json(forecast())
    return { nowcast: answers.nowcast, metalerts: answers.alerts, airqualityforecast: answers.air }[product] ?? null
  }
  await installMocks(context, { outside })
  await context.addInitScript(([session, screen]) => {
    localStorage.setItem('sb-mock-auth-token', JSON.stringify(session))
    localStorage.setItem('lasci.glance.weather', String(screen))
    // Every layout shift the browser reports (nothing moved by the page's own first draw is excluded here).
    window.__shifts = []
    const who = n => (n && n.tagName ? `<${n.tagName.toLowerCase()}> "${(n.getAttribute('aria-label') || n.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 36)}"` : '?')
    try { new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shifts.push({ value: e.value, at: Math.round(e.startTime), who: (e.sources || []).slice(0, 2).map(x => who(x.node)) }) }).observe({ type: 'layout-shift', buffered: true }) } catch { /* no CLS here */ }
  }, [SESSION, glance])
  const page = await context.newPage()
  const supabase = []
  page.on('requestfinished', r => { if (r.url().includes('mock.supabase.co/rest/')) supabase.push(Date.now()) })
  await page.goto(`${BASE}/#/home`)
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20_000 })
  return { context, page, asked, supabase }
}

const extrasAsked = asked => asked.filter(a => a.product !== 'locationforecast')
async function settle(page, asked, want = 3) {
  const until = Date.now() + 25_000
  while (Date.now() < until && extrasAsked(asked).length < want) await page.waitForTimeout(200)
  await page.waitForTimeout(900)
}
const banner = page => page.getByRole('button', { name: /weather warning:/ })
/** The banner's name is drawn whole (never cut), its time under it (`stacked`) or beside it, and no part overlaps another. */
const whole = (b, stacked) => b.evaluate((el, stacked) => {
  const name = el.querySelector('[data-alert-name]')
  if (!name) return false
  const cs = getComputedStyle(name)
  const cut = name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1 || cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none'
  const time = [...name.parentElement.children].find(c => c !== name && c.getBoundingClientRect().width > 0)
  const n = name.getBoundingClientRect(), t = time?.getBoundingClientRect()
  const placed = !!t && (stacked ? t.top >= n.bottom - 1 && Math.abs(t.left - n.left) < 1 : t.left >= n.right - 1 && Math.abs((t.top + t.bottom) / 2 - (n.top + n.bottom) / 2) <= 3)
  const boxes = [...el.children].map(c => c.getBoundingClientRect()).filter(r => r.width > 0)
  const apart = boxes.every((r, i) => i === 0 || r.left >= boxes[i - 1].right - 0.5)
  const inside = boxes.every(r => r.left >= el.getBoundingClientRect().left - 0.5 && r.right <= el.getBoundingClientRect().right + 0.5)
  return !cut && placed && apart && inside
}, stacked)
/** Brings a card's top just under the shell's header (the page scrolls inside <main>). */
const toTop = async (page, locator) => {
  await locator.evaluate(el => {
    const main = document.querySelector('main[data-app-scroller]')
    el.scrollIntoView({ block: 'start' })
    if (main) main.scrollTop = Math.max(0, main.scrollTop - 88)
  })
  await page.waitForTimeout(350)
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
/** Horizontal overflow of the page, and any text of `root` drawn outside it. */
const overflow = page => page.evaluate(() => {
  const main = document.querySelector('main[data-app-scroller]')
  return document.documentElement.scrollWidth > window.innerWidth + 1 || (main ? main.scrollWidth > main.clientWidth + 1 : false)
})

async function sizeRun(browser, size) {
  const { w, h, phone, name } = size
  console.log(`\n${name} ${w}×${h}`)
  // ── A warning, rain soon, air ───────────────────────────────────────────────────────────────────────────────────
  let run = await open(browser, { ...size, kase: 'wet' })
  let { page, asked } = run
  await settle(page, asked)
  const b = banner(page)
  note(await b.count() === 1, 'the banner shows on a day with a warning')
  const box = await b.boundingBox()
  // Under 36rem of its own width (the phone upright) the time sits under the name; wider, everything is one line.
  const stacked = !!box && box.width < 576
  note(!!box && box.height >= 44 && box.height <= (stacked ? 60 : 48), `the banner is ${stacked ? 'two lines' : 'one line'} (${box ? Math.round(box.height) : '?'}px tall)`)
  const text = (await b.innerText()).replace(/\s+/g, ' ')
  note(/Yellow/.test(text) && /Blowing snow/.test(text) && /until \d{2}\.\d{2}\.\d{4} 06:00|\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} – \d{2}\.\d{2}\.\d{4} 06:00/.test(text), `it names the level, the warning and when: "${text}"`)
  note(await b.getAttribute('data-tone') === 'star', 'a yellow warning wears the gold tone')
  note(await whole(b, stacked), `the warning's name is whole, ${stacked ? 'the time under it' : 'the time beside it'}, nothing over anything else`)
  note(!(await overflow(page)), 'the page does not scroll sideways')
  const briefLine = await page.locator('dl').first().innerText()
  note(/now, rain from \d{2}:\d{2}/.test(briefLine), 'the brief\'s weather line says "… now, rain from HH:MM"')
  note(!/stays dry/.test(briefLine), '…and no line beside it says it stays dry')
  await shot(page, `${name}-1-home-top`)
  // The weather tile (phones, laptop) or widget (monitor).
  const tile = page.locator('.glance-card').filter({ hasText: /^Weather/ }).first()
  const widget = page.locator('section:has(#widget-weather)').last()
  const hasTile = await tile.count() > 0
  const weather = hasTile ? tile : widget
  await toTop(page, weather)
  const weatherText = (await weather.innerText()).replace(/\s+/g, ' ')
  note(/Rain from \d{2}:\d{2}/.test(weatherText), `the weather ${hasTile ? 'tile' : 'widget'} says "Rain from HH:MM" where it names the sky`)
  if (hasTile && phone) {
    // The phone tile's first screen keeps today's range while the rain line has its one line of words: beside the
    // temperature, on that line, and neither is cut.
    const fits = await tile.evaluate(el => {
      const range = el.querySelector('[data-today-range]')
      const line = range?.closest('.truncate, [class*="truncate"]') ?? range?.parentElement?.parentElement
      const hint = [...el.querySelectorAll('span, p, div')].find(n => /^Rain from \d{2}:\d{2}$/.test(n.textContent.trim()) && n.children.length === 0)
      if (!range || !line || !hint) return null
      const r = range.getBoundingClientRect(), l = line.getBoundingClientRect(), h = hint.getBoundingClientRect()
      return { text: range.textContent, ok: /^today -?\d+–-?\d+°$/.test(range.textContent) && r.right <= l.right + 0.5 && line.scrollWidth <= line.clientWidth + 1 && hint.scrollWidth <= hint.clientWidth + 1 && h.top >= r.bottom - 2 }
    })
    note(!!fits && fits.ok, `…and today's range stays, beside the temperature, nothing cut ("${fits ? fits.text : 'not found'}")`)
  }
  if (!hasTile) note(!/Yellow warning/.test(weatherText), '…and the widget does not list the warnings a second time (the banner above the board opens them)')
  // A phone's tile names a screen only while it shows; the air screen's own words are always there.
  note(/Low/.test(weatherText) && /Little health risk/.test(weatherText), '…and has the air quality line ("Low", "Little health risk")')
  await shot(page, `${name}-2-weather-${hasTile ? 'tile' : 'widget'}`)
  // The banner opens the weather popup.
  await b.scrollIntoViewIfNeeded()
  await b.click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByText('Yellow warning').waitFor({ timeout: 8000 })
  const popup = (await dialog.innerText()).replace(/\s+/g, ' ')
  note(/Yellow warning/.test(popup) && /Blowing snow/.test(popup) && /\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} – \d{2}\.\d{2}\.\d{4} 06:00 · Oslo/.test(popup), 'a tap opens the weather popup with the warning in full: level, name, span, area')
  note(/What to do: Allow extra time/.test(popup) && /What it can do: Reduced visibility/.test(popup), '…and MET\'s advice and consequences')
  note(/Rain from \d{2}:\d{2}/.test(popup) && /Air quality Low · Little health risk/.test(popup), '…the rain line and the air quality row')
  note(/Weather and air quality data: MET Norway · CC BY 4\.0/.test(popup), '…and the credit line')
  note(await dialog.locator('a').evaluateAll(as => as.every(a => a.getAttribute('href') === 'https://creativecommons.org/licenses/by/4.0/')), '…with no link made from MET\'s answer (the licence link is the only one)')
  const cut = await dialog.evaluate(el => [...el.querySelectorAll('ul[aria-label="Weather warnings"] *')].some(n => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible'))
  note(!cut, '…nothing in the warning runs out of its box')
  await shot(page, `${name}-3-popup`)
  // What was asked, and when.
  const extras = extrasAsked(asked)
  note(extras.length === 3 && ['nowcast', 'metalerts', 'airqualityforecast'].every(p => extras.filter(a => a.product === p).length === 1), `each product was asked once (${extras.map(a => a.product).join(', ')})`)
  note(extras.every(a => /[?&]lat=59\.914&lon=10\.752(&|$)/.test(a.url)), 'with the position rounded to 3 decimals')
  note(extras.every(a => Object.keys(a.headers).every(k => !['authorization', 'apikey', 'x-client-info', 'cookie'].includes(k))), 'with no key, session or cookie')
  const firstExtra = Math.min(...extras.map(a => a.at))
  const forecastAt = asked.find(a => a.product === 'locationforecast')?.at ?? 0
  note(firstExtra > forecastAt && run.supabase.filter(t => t < firstExtra).length >= 5, 'never before Home\'s own reads and the forecast')
  await run.context.close()

  // ── Two warnings, rain that stops, bad air — and the tile's air screen ──────────────────────────────────────────
  run = await open(browser, { ...size, kase: 'severe', glance: 4 })
  ;({ page, asked } = run)
  await settle(page, asked)
  const b2 = banner(page)
  const text2 = (await b2.innerText()).replace(/\s+/g, ' ')
  note(/^Orange Very heavy rainshowers ongoing/.test(text2) && /\+1/.test(text2) && await b2.getAttribute('data-tone') === 'warn', `the most severe warning leads, in its tone, and the other is counted: "${text2}"`)
  const box2 = await b2.boundingBox()
  const stacked2 = !!box2 && box2.width < 576
  note(await whole(b2, stacked2) && !!box2 && box2.height <= (stacked2 ? 78 : 48), `a long name beside a count is whole too (${box2 ? Math.round(box2.height) : '?'}px tall)`)
  await shot(page, `${name}-4-two-warnings`)
  // The next visit: the tile opens on the screen it was left on — the air screen, which now has its place from the start.
  await page.reload()
  await page.getByRole('heading', { level: 1 }).first().waitFor()
  await settle(page, asked, 6)
  const tile2 = page.locator('.glance-card').filter({ hasText: /^Weather/ }).first()
  const weather2 = (await tile2.count()) > 0 ? tile2 : page.locator('section:has(#widget-weather)').last()
  await toTop(page, weather2)
  const w2 = (await weather2.innerText()).replace(/\s+/g, ' ')
  note(/High/.test(w2) && /PM10/.test(w2), 'bad air names the level and the pollutant MET named ("High … PM10")')
  if ((await tile2.count()) > 0 && !/Next hours/.test(w2)) note(/Air quality$/.test(w2.trim()), `the phone's tile opens on its air screen when it was left there ("${w2.trim().slice(-40)}")`)
  note(/Rain stops \d{2}:\d{2}/.test(w2) || (await page.locator('dl').first().innerText()).includes('rain stops'), 'rain that is falling says when it stops')
  await shot(page, `${name}-5-air-screen`)
  await run.context.close()
}

async function cases(browser) {
  const phone = { w: 402, h: 874, phone: true }
  console.log('\nA dry day with no warning')
  let run = await open(browser, { ...phone, kase: 'dry' })
  await settle(run.page, run.asked)
  note(await banner(run.page).count() === 0, 'no warning, no banner')
  const brief = await run.page.locator('dl').first().innerText()
  note(/now, cloudy/.test(brief) && /stays dry/.test(brief), 'the brief\'s weather line is as before ("… now, cloudy", "and it stays dry")')
  const top = await run.page.getByRole('heading', { level: 1 }).first().boundingBox()
  await shot(run.page, 'phone-6-dry-day')
  await run.context.close()

  console.log('\nThe next visit on a day with a warning (the room is kept)')
  run = await open(browser, { ...phone, kase: 'wet' })
  await settle(run.page, run.asked)
  const first = await run.page.evaluate(() => window.__shifts)
  const firstTop = await run.page.getByRole('heading', { level: 1 }).first().boundingBox()
  note(!!top && !!firstTop && firstTop.y - top.y >= 44, `the banner sits above the brief (the greeting is ${top && firstTop ? Math.round(firstTop.y - top.y) : '?'}px lower than on a day without one)`)
  await run.page.reload()
  await run.page.getByRole('heading', { level: 1 }).first().waitFor()
  const early = await run.page.getByRole('heading', { level: 1 }).first().boundingBox()
  await settle(run.page, run.asked, 0)
  await banner(run.page).waitFor({ timeout: 20_000 })
  const late = await run.page.getByRole('heading', { level: 1 }).first().boundingBox()
  const second = await run.page.evaluate(() => window.__shifts)
  note(!!early && !!late && Math.abs(early.y - late.y) < 1, `on the next visit the greeting does not move when the banner lands (${early ? Math.round(early.y) : '?'}px → ${late ? Math.round(late.y) : '?'}px)`)
  console.log(`    layout shift, the whole load: first visit ${first.reduce((s, e) => s + e.value, 0).toFixed(3)}, next visit ${second.reduce((s, e) => s + e.value, 0).toFixed(3)}`)
  for (const e of second) console.log(`      next visit: ${e.value.toFixed(4)} at ${e.at} ms — ${e.who.join(' | ')}`)
  note(extrasAsked(run.asked).length === 6, 'a reload asks again (the memory is the tab\'s own; the browser\'s cache answers inside Expires)')
  await run.context.close()

  console.log('\nOutside MET\'s area (the phone says London)')
  run = await open(browser, { ...phone, kase: 'wet', geo: { latitude: 51.507, longitude: -0.128 } })
  await run.page.waitForTimeout(9000)
  note(run.asked.some(a => a.product === 'locationforecast' && /lat=51\.507&lon=-0\.128/.test(a.url)), 'the forecast is read for London')
  note(extrasAsked(run.asked).length === 0, 'none of the three products is asked')
  note(await banner(run.page).count() === 0, 'no banner')
  await run.context.close()

  console.log('\nInside the Nordic area but not Norway (the phone says Stockholm)')
  run = await open(browser, { ...phone, kase: 'stockholm', geo: { latitude: 59.329, longitude: 18.069 } })
  await settle(run.page, run.asked)
  const tile = run.page.locator('.glance-card').filter({ hasText: /^Weather/ }).first()
  await tile.scrollIntoViewIfNeeded()
  note(/Rain from \d{2}:\d{2}/.test(await tile.innerText()), 'the rain line shows (the radar covers Sweden)')
  await tile.click()
  const dialog = run.page.getByRole('dialog').last()
  await dialog.getByText('Next hours').waitFor()
  note(!/Air quality/.test(await dialog.innerText()), 'no air quality line (MET answers "unknown location" there)')
  await run.context.close()

  console.log('\nAnswers that are not what MET documents')
  run = await open(browser, { ...phone, kase: 'broken' })
  const errors = []
  run.page.on('pageerror', e => errors.push(e.message))
  await settle(run.page, run.asked)
  note(await banner(run.page).count() === 0 && errors.length === 0, 'nothing shows and nothing breaks')
  note(/now, cloudy/.test(await run.page.locator('dl').first().innerText()), 'the brief keeps its own weather line')
  await run.context.close()
}

const browser = await chromium.launch({ executablePath: chromePath() })
try {
  for (const size of [
    { name: 'phone', w: 402, h: 874, phone: true }, { name: 'phone-sideways', w: 874, h: 402, phone: true },
    { name: 'laptop', w: 1469, h: 680, phone: false }, { name: 'monitor', w: 2450, h: 1130, phone: false },
  ]) await sizeRun(browser, size)
  await cases(browser)
} finally {
  await browser.close()
}
console.log(found.length ? `\n${found.length} finding(s)` : '\nNo findings')
process.exit(found.length ? 1 : 0)
