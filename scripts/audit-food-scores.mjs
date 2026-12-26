#!/usr/bin/env node
// Food's score marks in the real app on the mock harness: a scanned or searched Open Food Facts product shows its
// Nutri-Score, NOVA and Green-Score as one row of small marks on the form it is reviewed in — every way in (the logger,
// the recipe builder, Food → Ingredients; a scan and an online search pick) at 402×874, the phone sideways 874×402 and
// 1469×680. A product with three scores, with one, with none ("unknown" / "not-applicable"), with values OFF never
// documents, and one OFF does not know. Also: the lookup is one request that names the score fields, each mark says
// its label (the accessible name, and a peek on hover or tap), the row stays on one line inside its form, and saving
// the food writes no score.
//
//   node scripts/audit-food-scores.mjs --harness scripts/harness [--base http://127.0.0.1:5371/Project_Daily] [--shots <dir>]
//
// The harness (scripts/harness/README.md says how to start the app); nothing here reaches Open Food Facts.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt }
const harness = opt('harness', process.env.APP_HARNESS)
if (!harness || !fs.existsSync(path.join(harness, 'mock-server.cjs'))) {
  console.error('usage: audit-food-scores.mjs --harness <dir containing mock-server.cjs> [--base url] [--shots dir]')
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

// ── Open Food Facts' answers, in its shapes (docs/integrations/open-food-facts.md); every product is made up ─────
const nutriments = { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9, sugars_100g: 56.3, fiber_100g: 3.4 }
const base = (name, more) => ({ product_name: name, product_name_en: name, brands: 'Example Foods', nutriments, serving_size: '15 g', serving_quantity: 15, ...more })
const HOSTILE = '<img src=x onerror=alert(1)>'
const PRODUCTS = {
  // v2 names, as the barcode lookup gets them: ecoscore_grade, and no environmental_score_grade.
  '7000000000011': base('Hazelnut Spread Classic', { nutriscore_grade: 'e', nova_group: 4, ecoscore_grade: 'c', image_front_url: 'https://images.openfoodfacts.org/images/products/700/000/000/0011/front_en.3.400.jpg' }),
  '7000000000028': base('Rolled Oats', { nutriscore_grade: 'unknown', nova_group: 1, ecoscore_grade: 'not-applicable' }),
  '7000000000035': base('Table Salt', { nutriscore_grade: 'not-applicable', ecoscore_grade: 'unknown' }),
  '7000000000042': base('Mystery Bar', { nutriscore_grade: HOSTILE, nova_group: 9, ecoscore_grade: 'A++ best', environmental_score_grade: { grade: 'a' } }),
  '7000000000059': base('Garden Lentils', { nutriscore_grade: 'a', nova_group: 1, ecoscore_grade: 'a-plus' }),
}
const json = (body, status = 200) => ({ status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })

const found = []
const note = (ok, text) => { if (ok) console.log(`  ✓ ${text}`); else { console.log(`  ✗ ${text}`); found.push(text) } }

async function open(browser, { w, h, phone }) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, timezoneId: 'Europe/Oslo', locale: 'en-GB', serviceWorkers: 'block' })
  const asked = []
  const outside = url => {
    if (url.hostname !== 'world.openfoodfacts.org') return null
    asked.push(url)
    const barcode = /^\/api\/v2\/product\/(\d+)\.json$/.exec(url.pathname)
    if (barcode) return PRODUCTS[barcode[1]] ? json({ code: barcode[1], product: PRODUCTS[barcode[1]], status: 1, status_verbose: 'product found' }) : json({ code: barcode[1], status: 0, status_verbose: 'product not found' }, 404)
    if (url.pathname === '/cgi/search.pl') return json({ count: 2, products: [{ code: '7000000000011', ...PRODUCTS['7000000000011'] }, { code: '7000000000035', ...PRODUCTS['7000000000035'], product_name: 'Hazelnut Salt', product_name_en: 'Hazelnut Salt' }] })
    return null
  }
  const store = await installMocks(context, { outside })
  await context.addInitScript(session => localStorage.setItem('sb-mock-auth-token', JSON.stringify(session)), SESSION)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${BASE}/#/recipes`)
  await page.getByRole('button', { name: 'Log food' }).first().waitFor({ timeout: 20_000 })
  return { context, page, asked, store, errors }
}

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
const press = (page, locator, phone) => (phone ? locator.tap() : locator.click())
const group = page => page.getByRole('group', { name: 'Open Food Facts scores' })
/** The marks' accessible names, in order ([] when the row is not drawn). */
const marks = async page => ((await group(page).count()) ? group(page).first().getByRole('button').evaluateAll(els => els.map(e => e.getAttribute('aria-label'))) : [])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Scan through the scanner's own number box (the camera has no picture here). */
async function scan(page, phone, button, code) {
  await press(page, page.getByRole('button', { name: button }).first(), phone)
  await page.getByLabel('Barcode number').fill(code)
  await press(page, page.getByRole('button', { name: 'Look up' }), phone)
  await page.getByLabel('Barcode number').waitFor({ state: 'detached' })
  await page.waitForTimeout(500)
}

/** The row sits inside its form on one line; the page and the form don't scroll sideways. */
const laidOut = page => group(page).first().evaluate(row => {
  const r = row.getBoundingClientRect()
  const pills = [...row.querySelectorAll('button')].map(b => b.getBoundingClientRect())
  const box = row.parentElement.getBoundingClientRect()
  // A scroll container around the row (the popup's body, the page's <main>) that got wider than it shows.
  let sideways = document.documentElement.scrollWidth > window.innerWidth + 1
  for (let n = row.parentElement; n && n !== document.body; n = n.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth + 1) sideways = true
  }
  return {
    oneLine: pills.every(p => Math.abs(p.top - pills[0].top) < 1),
    inside: r.left >= box.left - 0.5 && pills.every(p => p.right <= box.right + 0.5),
    height: Math.round(r.height),
    sideways,
  }
})

/**
 * What a press lands on around the row: the pill itself a few px above and below it (its enlarged tap area), and the
 * neighbours — `above` and `below`, CSS selectors inside the row's form — at their own edge facing the row.
 */
const tapAreas = (page, above, below) => group(page).first().evaluate((row, [above, below]) => {
  const form = row.parentElement
  const pill = row.querySelector('button')
  const p = pill.getBoundingClientRect()
  const x = p.left + p.width / 2
  const at = y => document.elementFromPoint(x, y)
  const edge = (sel, side) => {
    if (!sel) return true
    const el = form.querySelector(sel)
    const r = el.getBoundingClientRect()
    const hit = at(side === 'top' ? r.top + 1 : r.bottom - 1)
    return el === hit || el.contains(hit)
  }
  return {
    pillAbove: pill.contains(at(p.top - 4)), pillBelow: pill.contains(at(p.bottom + 4)),
    tapHeight: Math.round(parseFloat(getComputedStyle(pill, '::after').height)),
    aboveOwn: edge(above, 'bottom'), belowOwn: edge(below, 'top'),
  }
}, [above, below])

async function sizeRun(browser, size) {
  const { w, h, phone, name } = size
  console.log(`\n${name} ${w}×${h}`)
  const { context, page, asked, store, errors } = await open(browser, size)
  const scanButton = 'Scan barcode'

  // ── The logger: Log food → scan ────────────────────────────────────────────────────────────────────────────────
  await press(page, page.getByRole('button', { name: 'Log food' }).first(), phone)
  await page.getByLabel('Search food').waitFor()
  await scan(page, phone, scanButton, '7000000000011')
  note(same(await marks(page), ['Nutri-Score E', 'NOVA 4 — ultra-processed', 'Green-Score C']), `logger, three scores: ${JSON.stringify(await marks(page))}`)
  const lookups = asked.filter(u => u.pathname.startsWith('/api/v2/product/'))
  const fields = (lookups[0]?.searchParams.get('fields') ?? '').split(',')
  note(lookups.length === 1 && ['nutriscore_grade', 'nova_group', 'ecoscore_grade', 'environmental_score_grade'].every(f => fields.includes(f)), `one lookup, naming the score fields (${lookups.length} request)`)
  const layout = await laidOut(page)
  note(layout.oneLine && layout.inside && !layout.sideways, `the row is one line inside the form, nothing scrolls sideways (${JSON.stringify(layout)})`)
  note((await group(page).first().innerText()).replace(/\s+/g, ' ').trim() === 'Nutri E NOVA 4 Green C', 'the row writes each letter or number and no explanation')
  await shot(page, `${name}-logger-three`)
  // The pills' enlarged tap area stays inside the gap around the row: the Name field under it keeps its own top edge.
  const areas = await tapAreas(page, null, 'input[aria-label="Name"]')
  note(areas.pillAbove && areas.pillBelow && areas.belowOwn && areas.tapHeight >= 28, `logger: a press 4px off a pill is the pill, the Name field's top edge is the field (${JSON.stringify(areas)})`)
  {
    const nameBox = await page.getByLabel('Name', { exact: true }).boundingBox()
    const pillBox = await group(page).first().getByRole('button').first().boundingBox()
    const x = pillBox.x + pillBox.width / 2, y = nameBox.y + 1.5
    if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y)
    await page.waitForTimeout(250)
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
    note(focused === 'Name' && (await page.getByText('From Open Food Facts').count()) === 0, `logger: a ${phone ? 'tap' : 'click'} just inside the Name field's top, under a pill, focuses the field and opens no label (focus: ${focused})`)
    await page.getByLabel('Name', { exact: true }).blur()
  }

  // The label: a peek on tap (phone) or hover (mouse); Escape closes it.
  const nova = group(page).first().getByRole('button', { name: 'NOVA 4 — ultra-processed' })
  if (phone) await nova.tap(); else await nova.hover()
  // The peek is a small dialog of its own (the popup around it is one too: the innermost is the peek).
  const peek = page.getByRole('dialog').filter({ hasText: 'From Open Food Facts' }).last()
  await peek.waitFor({ timeout: 3000 }).catch(() => {})
  note((await peek.count()) === 1 && (await peek.innerText()).replace(/\s+/g, ' ').trim() === 'NOVA 4 — ultra-processed From Open Food Facts', `the label opens on ${phone ? 'tap' : 'hover'}`)
  await shot(page, `${name}-logger-peek`)
  await page.keyboard.press('Escape')
  if (!phone) await page.mouse.move(2, 2)
  await page.waitForTimeout(300)
  note((await page.getByLabel('Search food').count()) === 1, 'closing the label leaves the logger open')

  // Saving the reviewed food writes no score.
  const before = store.rows('recipe_ingredient_library').length
  await press(page, page.getByRole('button', { name: 'Add to meal' }), phone)
  await page.waitForTimeout(700)
  const saved = store.rows('recipe_ingredient_library').find(r => r.source_ref === '7000000000011')
  note(store.rows('recipe_ingredient_library').length === before + 1 && saved && !Object.keys(saved).some(k => /score|nova|nutri|green|eco/i.test(k)), `the saved food has no score column (${saved ? Object.keys(saved).filter(k => /score|nova|nutri|green|eco/i.test(k)).join(',') || 'none' : 'not saved'})`)

  // One score, none, hostile values, a product OFF does not know.
  await scan(page, phone, scanButton, '7000000000028')
  note(same(await marks(page), ['NOVA 1 — unprocessed or minimally processed']), `logger, one score (the others "unknown" / "not-applicable"): ${JSON.stringify(await marks(page))}`)
  await shot(page, `${name}-logger-one`)
  await scan(page, phone, scanButton, '7000000000035')
  note((await page.getByLabel('Name', { exact: true }).inputValue()) === 'Table Salt' && same(await marks(page), []), 'logger, no score: the form shows, no row')
  await shot(page, `${name}-logger-none`)
  await scan(page, phone, scanButton, '7000000000042')
  const html = await page.content()
  note((await page.getByLabel('Name', { exact: true }).inputValue()) === 'Mystery Bar' && same(await marks(page), []) && !html.includes('onerror=alert') && !html.includes('A++ best'), 'logger, values OFF never documents: no row, and none of OFF\'s strings on the page')
  await scan(page, phone, scanButton, '7000000000059')
  note(same(await marks(page), ['Nutri-Score A', 'NOVA 1 — unprocessed or minimally processed', 'Green-Score A+']), `logger, Green-Score A+: ${JSON.stringify(await marks(page))}`)
  await press(page, page.getByRole('button', { name: 'Cancel' }).first(), phone)
  await scan(page, phone, scanButton, '7999999999990')
  await page.getByText('Product not found in Open Food Facts').first().waitFor({ timeout: 4000 }).catch(() => {})
  note((await page.getByText('Product not found in Open Food Facts').count()) > 0 && same(await marks(page), []), 'logger, a product OFF does not know: "not found", no row')

  // An online search pick lands on the same review form.
  await press(page, page.getByRole('button', { name: 'Search online' }).first(), phone)
  await page.getByLabel('Search foods online').fill('hazelnut')
  await press(page, page.getByRole('button', { name: 'Search', exact: true }), phone)
  await page.getByText('Hazelnut Salt').first().waitFor({ timeout: 8000 })
  note((await group(page).count()) === 0, 'the online results list is as before (no marks on its rows)')
  await press(page, page.getByText('Hazelnut Spread Classic').first(), phone)
  await page.waitForTimeout(400)
  note(same(await marks(page), ['Nutri-Score E', 'NOVA 4 — ultra-processed', 'Green-Score C']), `logger, an online search pick: ${JSON.stringify(await marks(page))}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)

  // ── The recipe builder: Library → New recipe → scan ────────────────────────────────────────────────────────────
  await press(page, page.getByRole('radio', { name: 'Library' }).or(page.getByRole('tab', { name: 'Library' })).or(page.getByRole('button', { name: 'Library', exact: true })).first(), phone)
  await press(page, page.getByRole('button', { name: 'New recipe' }).first(), phone)
  await page.getByLabel('Search food').waitFor()
  await scan(page, phone, scanButton, '7000000000059')
  note(same(await marks(page), ['Nutri-Score A', 'NOVA 1 — unprocessed or minimally processed', 'Green-Score A+']), `recipe builder, three scores: ${JSON.stringify(await marks(page))}`)
  const built = await laidOut(page)
  note(built.oneLine && built.inside && !built.sideways, `recipe builder: one line inside the form (${JSON.stringify(built)})`)
  await shot(page, `${name}-builder-three`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  if (await page.getByRole('button', { name: /Discard|Leave/ }).count()) await press(page, page.getByRole('button', { name: /Discard|Leave/ }).first(), phone)

  // ── Food → Ingredients: its own scan and form ──────────────────────────────────────────────────────────────────
  await press(page, page.getByRole('radio', { name: /^(Ingredients|Foods)$/ }).or(page.getByRole('tab', { name: /^(Ingredients|Foods)$/ })).or(page.getByRole('button', { name: /^(Ingredients|Foods)$/ })).first(), phone)
  await page.getByRole('button', { name: 'Scan a barcode' }).waitFor()
  await scan(page, phone, 'Scan a barcode', '7000000000011')
  note(same(await marks(page), ['Nutri-Score E', 'NOVA 4 — ultra-processed', 'Green-Score C']), `Ingredients, three scores: ${JSON.stringify(await marks(page))}`)
  const ing = await laidOut(page)
  note(ing.oneLine && ing.inside && !ing.sideways, `Ingredients: one line inside the form (${JSON.stringify(ing)})`)
  // Here the Name field is above the row and the first macro box's name ("Calories (kcal)", which focuses its box) below.
  const ingAreas = await tapAreas(page, 'input[aria-label="Name"]', 'label')
  note(ingAreas.pillAbove && ingAreas.pillBelow && ingAreas.aboveOwn && ingAreas.belowOwn, `Ingredients: a press 4px off a pill is the pill; the Name field's bottom edge and the label under the row are their own (${JSON.stringify(ingAreas)})`)
  {
    const nameBox = await page.getByLabel('Name', { exact: true }).boundingBox()
    const pillBox = await group(page).first().getByRole('button').first().boundingBox()
    const x = pillBox.x + pillBox.width / 2, y = nameBox.y + nameBox.height - 1.5
    if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y)
    await page.waitForTimeout(250)
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
    note(focused === 'Name' && (await page.getByText('From Open Food Facts').count()) === 0, `Ingredients: a ${phone ? 'tap' : 'click'} just inside the Name field's bottom, over a pill, focuses the field (focus: ${focused})`)
    await page.getByLabel('Name', { exact: true }).blur()
    const pill = group(page).first().getByRole('button', { name: 'Nutri-Score E' })
    await press(page, pill, phone)
    const peek = page.getByText('From Open Food Facts')
    await peek.waitFor({ timeout: 3000 }).catch(() => {})
    note((await peek.count()) === 1, `Ingredients: a ${phone ? 'tap' : 'click'} on a pill opens its label`)
    await page.keyboard.press('Escape')
    if (!phone) await page.mouse.move(2, 2)
    await page.waitForTimeout(300)
  }
  await page.waitForTimeout(600)
  await shot(page, `${name}-ingredients-three`)
  await scan(page, phone, 'Scan a barcode', '7000000000035')
  note((await page.getByLabel('Name', { exact: true }).inputValue()) === 'Table Salt' && same(await marks(page), []), 'Ingredients, no score: the form fills, no row')
  await shot(page, `${name}-ingredients-none`)
  await scan(page, phone, 'Scan a barcode', '7000000000028')
  const count = store.rows('recipe_ingredient_library').length
  await press(page, page.getByRole('button', { name: 'Add', exact: true }), phone)
  await page.waitForTimeout(800)
  const oats = store.rows('recipe_ingredient_library').find(r => r.source_ref === '7000000000028')
  note(store.rows('recipe_ingredient_library').length === count + 1 && oats && !Object.keys(oats).some(k => /score|nova|nutri|green|eco/i.test(k)) && same(await marks(page), []), 'Ingredients: the saved food has no score column, and the row is gone with the cleared form')

  note(errors.length === 0, `no page error (${errors.length}${errors[0] ? `: ${errors[0].slice(0, 120)}` : ''})`)
  await context.close()
}

const browser = await chromium.launch({ executablePath: chromePath() })
try {
  for (const size of [
    { name: 'phone', w: 402, h: 874, phone: true },
    { name: 'phone-sideways', w: 874, h: 402, phone: true },
    { name: 'laptop', w: 1469, h: 680, phone: false },
  ]) await sizeRun(browser, size)
} finally { await browser.close() }

console.log(found.length ? `\n${found.length} finding(s)` : '\nall clear')
process.exit(found.length ? 1 : 0)
