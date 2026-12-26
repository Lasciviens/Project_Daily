#!/usr/bin/env node
/* Verification — the quick list's step C (Shop renovation, 10.11.2026):
 *   1. Buy again from your own past ticks (src/features/shop/buyAgainModel.ts):
 *      the rhythm, when it is due, what is never suggested, the words.
 *   2. Where the whole list is cheapest (groceryModel.wholeList / wholeListWords),
 *      on current prices only (the 14-day rule).
 *   3. Product pictures: only a web link, only when the row has none
 *      (webPicture, matchPatch, unmatchPatch).
 *   4. The scan by EAN: the code's check (scanEan), every field of a hit where it
 *      enters (groceryHitOf), the app asking `food-search`'s `grocery_ean` (against
 *      a stand-in Supabase), and the function's own mapping — its <grocery-ean>
 *      block run on Kassalapp's example answer (scripts/fixtures/kassalapp/, from
 *      kassal.app/api, 10.11.2026; no live sample) and on the spec's list shape.
 *   5. The last 90 days (22.12.2026): `food-search`'s <grocery-history> block run on
 *      Kassalapp's own prices-bulk example (kassal.app/api, read 22.12.2026; no live
 *      sample), every row checked where it enters, the one bulk call and its size cap;
 *      then the app — the history where it enters (groceryHistoryOf), what a row may
 *      say (priceStory, storyMark), and that the list and a row's sheet share one call.
 *   6. `food-search` as a whole (cleanup, 23.12.2026): the real function run under Node
 *      with stand-ins for Deno, the Supabase client, fetch and the clock — every call's
 *      time limit and size, a 429's body read only as far as the quota test needs, the
 *      function's own words for every failure, every row and field of the search's hits
 *      and Food's products checked where it enters, and Kassalapp's own examples
 *      (scripts/fixtures/kassalapp/, the search example read 23.12.2026) answered exactly
 *      as before.
 * Run: node scripts/verify-shop-quick.cjs */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { transform } = require('sucrase')

// groceryApi imports the live Supabase client: a stand-in records each function call and answers from `answer`.
const invoked = []
let answer = () => ({ data: null, error: null })
const fakeSupabase = { functions: { invoke: async (name, opts) => { invoked.push({ name, body: opts.body }); return answer(name, opts.body) } } }
const origLoad = Module._load
Module._load = function (request) {
  if (/integrations\/supabase\/client$/.test(request)) return { supabase: fakeSupabase }
  return origLoad.apply(this, arguments)
}

const B = require('../src/features/shop/buyAgainModel')
const M = require('../src/features/shop/shopModel')
const G = require('../src/features/shop/groceryModel')
const API = require('../src/features/shop/api/groceryApi')
const Q = require('../src/features/shop/kassalQuota')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const TODAY = '2026-11-10'
const [ty, tm, td] = TODAY.split('-').map(Number)
const dayAgo = n => new Date(Date.UTC(ty, tm - 1, td - n)).toISOString().slice(0, 10)
// Local noon, so the phone's zone never moves a tick to another day.
const tick = n => { const d = new Date(ty, tm - 1, td - n, 12, 0, 0); return d.toISOString() }

let n = 0
function row(p) {
  n++
  return {
    id: p.id ?? `r${n}`, user_id: 'u', category_id: null, title: p.title ?? `Row ${n}`, notes: null, price: null, price_source: null,
    platform: null, url: null, priority: 'medium', region: null, planned_date: null, status: 'wishlist', source_type: 'manual',
    created_at: `2026-01-01T10:00:${String(n % 60).padStart(2, '0')}.000Z`, updated_at: '2026-01-01T10:00:00.000Z',
    list: 'quick', currency: null, bought_at: null, task_id: null, kind: 'item', kept: true, ean: null, image_url: null, ...p,
  }
}
const ticks = (title, agos, extra = {}) => agos.map(a => row({ title, status: 'bought', bought_at: tick(a), ...extra }))

console.log('\n1 · Buy again: a rhythm from your own ticks')
{
  check('three purchase days give a rhythm: the median gap', B.rhythmOf([dayAgo(17), dayAgo(11), dayAgo(5)]) === 6)
  check('…two days are one gap — a coincidence, no rhythm', B.rhythmOf([dayAgo(11), dayAgo(5)]) === null && B.rhythmOf([]) === null)
  check('an odd gap (a holiday) doesn\'t break it: 7, 7, 30 is every 7 days', B.rhythmOf([dayAgo(60), dayAgo(53), dayAgo(46), dayAgo(16)]) === 7)
  check('gaps that disagree are no rhythm: 2 and 40; 2, 3, 40, 41', B.rhythmOf([dayAgo(42), dayAgo(40), dayAgo(0)]) === null && B.rhythmOf([dayAgo(86), dayAgo(84), dayAgo(81), dayAgo(41), dayAgo(0)]) === null)
  check('two gaps agree only within 1.5 ×: 5 and 7 is every 6 days; 5 and 8 is not', B.rhythmOf([dayAgo(12), dayAgo(7), dayAgo(0)]) === 6 && B.rhythmOf([dayAgo(13), dayAgo(8), dayAgo(0)]) === null)
  check('…the critic\'s cases are no rhythm: stamps 40 / 110, a birthday card 30 / 80, bulbs 60 / 170',
    B.rhythmOf([dayAgo(220), dayAgo(180), dayAgo(70)]) === null && B.rhythmOf([dayAgo(160), dayAgo(130), dayAgo(50)]) === null && B.rhythmOf([dayAgo(330), dayAgo(270), dayAgo(100)]) === null)
  const old = Array.from({ length: 12 }, (_, i) => dayAgo(200 - i * 14))            // every 14 days, long ago …
  const recent = Array.from({ length: 9 }, (_, i) => dayAgo(40 - i * 5))             // … then every 5 days
  check('only the latest 8 gaps count: the habit of now, not last year\'s', B.rhythmOf([...old, ...recent]) === 5)
  check('due from 80 % of the gap: every 6 days is due on day 5, not day 4', B.isDue(6, 5) && !B.isDue(6, 4))
  check('…every day is due the next day; every 30 days from day 24', B.isDue(1, 1) && !B.isDue(1, 0) && B.isDue(30, 24) && !B.isDue(30, 23))
  check('…it lapses one usual gap past due, two weeks at most: every 6 days until day 12, every 30 until day 44, every day until day 2',
    B.isDue(6, 12) && !B.isDue(6, 13) && B.isDue(30, 44) && !B.isDue(30, 45) && B.isDue(1, 2) && !B.isDue(1, 3) && B.lapsesAfter(56) === 70)
  check('…a rhythm over 8 weeks never nags (Bought before has it)', B.isDue(56, 50) && !B.isDue(57, 50) && !B.isDue(90, 80))

  const items = [
    ...ticks('Milk', [17, 11, 5], { platform: 'Kiwi', category_id: 'groc', ean: '7038010000737', image_url: 'https://img.example.com/melk.jpg' }),
    ...ticks('milk ', [23]),                                               // the same thing, another spelling: one purchase day more
    ...ticks('Coffee', [29, 22, 15, 8]),                                   // every week, 8 days ago: more overdue than milk
    ...ticks('Bread', [7, 4, 1]),                                          // every 3 days, yesterday: not due yet
    ...ticks('Oats', [20, 15, 10, 5]),                                     // due — but on the list now
    row({ title: 'oats', status: 'wishlist' }),
    ...ticks('Lettmelk', [30, 20, 10], { ean: '7038010009457' }),          // due — but its product is on the list under another name
    row({ title: 'Melk 1 l', status: 'wishlist', ean: '7038010009457' }),
    ...ticks('Eggs', [12, 12, 6, 6, 0]),                                   // two ticks a day count once: 12, 6, 0 → every 6, bought today
    ...ticks('Tape', [40]),                                                // once: Bought before only
    ...ticks('Candles', [100, 93, 86]),                                    // every week, 86 days ago: lapsed
    ...ticks('Kitchen roll', [42, 35, 28, 21]),                            // every week, 21 days ago: lapsed after 14
    ...ticks('Stamps', [220, 180, 70]),                                    // 40 / 110: the old rule said "every 75 days" and nagged
    ...ticks('Birthday card', [160, 130, 50]),                             // 30 / 80
    ...ticks('Light bulbs', [330, 270, 100]),                              // 60 / 170
    ...ticks('Winter tyres', [180, 120, 60]),                              // a steady every 60 days: over 8 weeks, never nags
    row({ title: 'Plaster', status: 'bought', bought_at: tick(-3), list: 'quick' }), // a day after today is not a purchase yet
    row({ title: 'Plaster', status: 'bought', bought_at: tick(9) }), row({ title: 'Plaster', status: 'bought', bought_at: tick(6) }),
    ...ticks('Headphones', [40, 30, 20], { list: 'wishlist' }),            // wishlist purchases are things you own, never Buy again
  ]
  const due = B.dueAgain(items, TODAY)
  check('due now, most overdue first (days since ÷ the usual gap): Coffee 8/7, then Milk 5/6',
    eq(due.map(d => d.title), ['Coffee', 'Milk']), JSON.stringify(due.map(d => [d.title, d.every, d.since])))
  const milk = due.find(d => d.title === 'Milk')
  check('Milk: four purchase days (two spellings folded), every 6 days, last 5 days ago',
    milk.count === 4 && milk.every === 6 && milk.since === 5 && milk.last === dayAgo(5), JSON.stringify(milk && { ...milk, row: undefined }))
  check('…its words, plain: "Every 6 days · last bought 5 days ago"', B.rhythmWords(milk) === 'Every 6 days · last bought 5 days ago')
  check('…a tap re-adds the latest purchase: its store, category, product and picture',
    eq(M.buyAgainInput(milk), { title: 'Milk', platform: 'Kiwi', category_id: 'groc', list: 'quick', ean: '7038010000737', image_url: 'https://img.example.com/melk.jpg' }))
  check('never suggested: on the list by name (oats) or by product (Lettmelk), not due yet (bread), bought today (eggs), lapsed (candles, kitchen roll), wishlist purchases',
    !due.some(d => ['Oats', 'Lettmelk', 'Bread', 'Eggs', 'Candles', 'Kitchen roll', 'Headphones'].includes(d.title)))
  check('…and things bought now and then never nag: stamps, a birthday card, bulbs, winter tyres',
    !due.some(d => ['Stamps', 'Birthday card', 'Light bulbs', 'Winter tyres'].includes(d.title)))
  check('a tick dated after today is not a purchase yet (Plaster: two days only)', !due.some(d => d.title === 'Plaster'))
  const before = B.boughtBefore(items, due)
  check('Bought before keeps the rest, without what Buy again shows', !before.some(b => b.title === 'Coffee' || b.title === 'Milk') && ['Tape', 'Bread', 'Stamps', 'Winter tyres'].every(t => before.some(b => b.title === t)))
  check('nothing bought yet: nothing suggested', B.dueAgain([row({ title: 'Milk' })], TODAY).length === 0 && B.dueAgain([], TODAY).length === 0)
  check('words: every day, every week, every 3 weeks; yesterday, 17 days ago, 28 days ago',
    B.rhythmWords({ every: 1, since: 1 }) === 'Every day · last bought yesterday' && B.rhythmWords({ every: 7, since: 8 }) === 'Every week · last bought 8 days ago'
    && B.rhythmWords({ every: 21, since: 17 }) === 'Every 3 weeks · last bought 17 days ago' && B.rhythmWords({ every: 30, since: 28 }) === 'Every 4 weeks · last bought 28 days ago')
}

console.log('\n2 · Where the whole list is cheapest (current prices only)')
{
  const fresh = '2026-11-10T07:00:00Z'
  const stale = '2026-10-01T07:00:00Z'                                   // 40 days: left out (the 14-day rule)
  const s = (name, price, checked = fresh) => ({ code: name.toUpperCase(), name, price, checked })
  const prices = new Map([
    ['1', { ean: '1', name: 'Melk', stores: [s('Oda', 21.9), s('Meny', 23.9), s('Spar', 23.9), s('Kiwi', 15, stale)] }],
    ['2', { ean: '2', name: 'Brød', stores: [s('Oda', 39.9), s('Meny', 42.5), s('Spar', 42.5)] }],
    ['3', { ean: '3', name: 'Kaffe', stores: [s('Oda', 75.9), s('Meny', 79.9), s('Spar', 79.9), s('Kiwi', 50, stale)] }],
  ])
  const rows = [{ title: 'Milk', ean: '1' }, { title: 'Bread', ean: '2' }, { title: 'Coffee', ean: '3' }]
  const money = v => `${v.toFixed(2)} NOK`
  const w = G.wholeList(G.basketByChain(rows, prices, TODAY), rows.length)
  check('the cheapest chain with every row: Oda, 137.70 — Kiwi\'s 40-day-old prices never count',
    w.kind === 'cheapest' && eq(w.chains, ['Oda']) && w.total === 137.7 && w.covered === 3 && w.whole, JSON.stringify(w))
  check('…in the subtitle, no amount (the row has it): "Oda is cheapest"', G.wholeListWords(w) === 'Oda is cheapest')
  const tied = new Map([...prices].map(([k, p]) => [k, { ...p, stores: p.stores.filter(x => x.name !== 'Oda') }]))
  const t = G.wholeList(G.basketByChain(rows, tied, TODAY), rows.length)
  check('a tie names both, A–Z: "Meny and Spar are cheapest"', t.kind === 'cheapest' && eq(t.chains, ['Meny', 'Spar']) && G.wholeListWords(t) === 'Meny and Spar are cheapest' && t.total === 146.3, JSON.stringify(t))
  const onlyOda = new Map([['1', prices.get('1')], ['2', prices.get('2')], ['3', { ...prices.get('3'), stores: [s('Oda', 75.9)] }]])
  const o = G.wholeList(G.basketByChain(rows, onlyOda, TODAY), rows.length)
  check('one chain has everything: "only Oda has all 3"', o.kind === 'only' && G.wholeListWords(o) === 'only Oda has all 3')
  const split = new Map([['1', { ...prices.get('1'), stores: [s('Meny', 23.9)] }], ['2', { ...prices.get('2'), stores: [s('Oda', 39.9)] }], ['3', { ...prices.get('3'), stores: [s('Meny', 79.9)] }]])
  const none = G.wholeList(G.basketByChain(rows, split, TODAY), rows.length)
  check('no chain has it all: the one with the most, never a total that isn\'t comparable',
    none.kind === 'none' && eq(none.chains, ['Meny']) && G.wholeListWords(none) === 'no chain has all 3', JSON.stringify(none))
  const part = G.wholeList(G.basketByChain([...rows, { title: 'Tape', ean: null }], prices, TODAY), rows.length + 1)
  check('with a row not priced yet it says what it covers: "Oda is cheapest for these"', !part.whole && G.wholeListWords(part) === 'Oda is cheapest for these')
  const onlyStale = new Map([['1', { ...prices.get('1'), stores: [s('Kiwi', 15, stale)] }]])
  check('only old prices: no answer at all (nothing to say is cheapest)', G.wholeList(G.basketByChain([rows[0]], onlyStale, TODAY), 1) === null)
  check('two rows: "has both"; one row: "has it"', G.wholeListWords({ ...o, priced: 2 }) === 'only Oda has both' && G.wholeListWords({ ...none, priced: 1, covered: 1 }) === 'no chain has it')
}

console.log('\n3 · Product pictures: a public web link made https, only when the row has none')
{
  check('a web link is kept; http: and "//cdn…" are made https', G.webPicture('https://res.cloudinary.com/x/7039010019828.jpg') === 'https://res.cloudinary.com/x/7039010019828.jpg'
    && G.webPicture('http://bilder.ngdata.no/7039010576963/meny/large.jpg') === 'https://bilder.ngdata.no/7039010576963/meny/large.jpg' && G.webPicture('//cdn.example.com/a.png') === 'https://cdn.example.com/a.png')
  check('never a data:, javascript:, blob: or relative link, nor one with a space, a control character or over 2 048 characters',
    [
      'data:image/png;base64,AAAA', 'javascript:alert(1)', 'blob:https://x/1', '/img/a.png', 'img.png', 'https://a b/c.png', 'https://x.example/\u0000.png',
      `https://x.example/${'a'.repeat(2048)}`, 12, null, undefined, { url: 'https://x.example/a.png' }, 'ftp://files.example.com/a.png',
    ].every(v => G.webPicture(v) === null))
  check('never a private or odd host: an IP (v4, v6, in any spelling), localhost, .local, .localhost, one label, or a user and password',
    [
      'http://192.168.1.1/a.png', 'https://[::1]/a.png', 'http://localhost:8080/a', 'https://user:pw@evil.example/a.gif', 'https://user@evil.example/a.gif',
      'http://2130706433/a.png', 'http://0x7f.0.0.1/a.png', 'https://10.0.0.1/x.jpg', 'https://printer.local/a.png', 'https://app.localhost/a.png', 'https://intranet/a.png',
      'https://[2001:db8::1]/a.png', 'https://LOCALHOST./a.png',
    ].every(v => G.webPicture(v) === null))
  const was = { image: 'https://img.example.com/old.jpg' }
  const hit = { ean: '7039010019828', image: 'https://img.example.com/new.jpg' }
  check('a row without a picture takes the product\'s', eq(G.matchPatch({ image_url: null }, hit), { ean: hit.ean, image_url: hit.image }))
  check('a picture of the row\'s own stays, whatever the product', eq(G.matchPatch({ image_url: 'https://example.com/mine.jpg' }, hit, was), { ean: hit.ean }))
  check('Change product: the old product\'s picture gives way to the new one\'s (or to none)',
    eq(G.matchPatch({ image_url: was.image }, hit, was), { ean: hit.ean, image_url: hit.image }) && eq(G.matchPatch({ image_url: was.image }, { ean: '1', image: null }, was), { ean: '1', image_url: null }))
  check('…an older row\'s http: spelling of the old product\'s picture is the same picture', eq(G.matchPatch({ image_url: 'http://img.example.com/old.jpg' }, hit, was), { ean: hit.ean, image_url: hit.image }))
  check('…a picture that isn\'t a public web link is never taken', eq(G.matchPatch({}, { ean: '1', image: 'javascript:alert(1)' }), { ean: '1' }) && eq(G.matchPatch({}, { ean: '1', image: 'http://192.168.1.1/a.png' }), { ean: '1' }))
  check('Remove match: the old product\'s picture goes with it; the row\'s own stays',
    eq(G.unmatchPatch({ image_url: was.image }, was), { ean: null, image_url: null }) && eq(G.unmatchPatch({ image_url: 'https://example.com/mine.jpg' }, was), { ean: null }) && eq(G.unmatchPatch({ image_url: was.image }), { ean: null }))
}

console.log('\n4 · The scan by EAN')
{
  check('a code is looked up only as 8–14 digits', G.scanEan('7039010019828') === '7039010019828' && G.scanEan('12345678') === '12345678' && G.scanEan('12345678901234') === '12345678901234')
  check('…never shorter, longer, or with anything but digits', ['1234567', '123456789012345', '7039010019828/../x', '70390100 19828', '', 'abc12345678', '７０３９０１００１９８２８'].every(c => G.scanEan(c) === null))
  const good = { ean: '7039010019828', name: 'Grandiosa Pizza Pepperoni 500g Stabburet', brand: 'Grandiosa', image: 'https://res.cloudinary.com/norgesgruppen/image/upload/v1642055086/Product/7039010019828.jpg', price: 69.9, store: 'SPAR' }
  check('a hit as the function answers it enters whole', eq(G.groceryHitOf(good), good))
  check('…a hit without an EAN of 8–14 digits or a name is no hit',
    [{ ...good, ean: '123' }, { ...good, ean: 7039010019828 }, { ...good, ean: '7039010019828x' }, { ...good, name: '  ' }, { ...good, name: 5 }, null, 'x', []].every(h => G.groceryHitOf(h) === null))
  const odd = G.groceryHitOf({ ...good, brand: 7, image: 'javascript:alert(1)', price: -1, store: { name: 'SPAR' } })
  check('…the other fields are checked one by one: a brand and store only as text, a picture only as a web link, a price only ≥ 0',
    odd && odd.brand === null && odd.image === null && odd.price === null && odd.store === null)
  check('…long text is cut (300 characters, a store 100)', G.groceryHitOf({ ...good, name: 'x'.repeat(400), store: 'y'.repeat(200) }).name.length === 300 && G.groceryHitOf({ ...good, store: 'y'.repeat(200) }).store.length === 100)
  check('…a price from 10 000 000 up is no price', G.groceryHitOf({ ...good, price: 1e7 }).price === null && G.groceryHitOf({ ...good, price: 9999999 }).price === 9999999 && G.groceryHitOf({ ...good, price: Infinity }).price === null)
  check('…an http: picture enters as https; a private host\'s not at all', G.groceryHitOf({ ...good, image: 'http://bilder.ngdata.no/1/a.jpg' }).image === 'https://bilder.ngdata.no/1/a.jpg' && G.groceryHitOf({ ...good, image: 'http://192.168.1.1/a.png' }).image === null)
}

// The function's own mapping, run as it is in the function (TypeScript stripped).
const fnSrc = fs.readFileSync(path.join(__dirname, '..', 'supabase/functions/food-search/index.ts'), 'utf8')
const a = fnSrc.indexOf('// <grocery-ean>'), z = fnSrc.indexOf('// </grocery-ean>')
const block = a >= 0 && z > a ? fnSrc.slice(a, z) : ''
const F = block ? new Function(`${transform(block, { transforms: ['typescript'] }).code}\nreturn { eanHit, webPicture, EAN_RE }`)() : null
const example = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kassalapp/products-ean-example.json'), 'utf8'))
// kassal() itself — the one place the function asks Kassalapp — from its first line to its closing brace.
const kassalAt = fnSrc.indexOf('async function kassal(')
const kassalFn = kassalAt >= 0 ? fnSrc.slice(kassalAt, fnSrc.indexOf('\n}\n', kassalAt) + 2) : ''

console.log('\n5 · food-search grocery_ean: Kassalapp\'s own example (kassal.app/api, 10.11.2026) and its spec\'s shape')
check('the function has its <grocery-ean> block', !!F)
if (F) {
  const hit = F.eanHit(example.data, '7039010019828')
  check('the example maps to one hit: the EAN, the name, the brand, the newest-dated chain\'s price and name (Spar 69.90, 27.01.2023 over Meny\'s 26.01)',
    eq(hit, { ean: '7039010019828', name: 'Grandiosa Pizza Pepperoni 500g Stabburet', brand: 'Grandiosa', image: 'https://res.cloudinary.com/norgesgruppen/image/upload/v1642055086/Product/7039010019828.jpg', price: 69.9, store: 'SPAR' }), JSON.stringify(hit))
  check('…and the app takes that hit whole', eq(G.groceryHitOf(hit), hit))
  const spec = { ...example.data, products: example.data.products.map(p => ({ ...p, store: [p.store], current_price: [p.current_price] })) }
  check('the spec\'s shape (store and current_price as lists) maps the same', eq(F.eanHit(spec, '7039010019828'), hit))
  check('an answer about another EAN is no hit; Kassalapp\'s own spelling of the same number is kept',
    F.eanHit(example.data, '7039010019835') === null && F.eanHit({ ...example.data, ean: '07039010019828' }, '7039010019828').ean === '07039010019828')
  check('…an EAN field that isn\'t digits is no hit; none (null) is the EAN asked for',
    F.eanHit({ ...example.data, ean: 7039010019828 }, '7039010019828') === null && F.eanHit({ ...example.data, ean: null }, '7039010019828').ean === '7039010019828')
  check('no product rows, or none with a name: no hit', F.eanHit({ ean: '7039010019828', products: [] }, '7039010019828') === null
    && F.eanHit({ ean: '7039010019828', products: [{ name: '' }, null, 'x', [{ name: 'In a list' }]] }, '7039010019828') === null && F.eanHit(null, '7039010019828') === null)
  const hostile = { ean: '7039010019828', products: [
    { name: 'A', brand: { x: 1 }, image: 'javascript:alert(1)', store: { name: 42 }, current_price: { price: '1e309', date: 'yesterday' } },
    { name: 'B', image: 'https://img.example.com/b.jpg', current_price: { price: -5, date: '2026-11-09T07:00:00Z' } },
  ] }
  const h = F.eanHit(hostile, '7039010019828')
  check('every field checked where it enters: a dated row wins, a negative price is none, a bad picture gives way to another chain\'s web picture',
    h && h.name === 'B' && h.brand === null && h.price === null && h.store === null && h.image === 'https://img.example.com/b.jpg', JSON.stringify(h))
  const h2 = F.eanHit({ ean: '7039010019828', products: [{ name: 'A', brand: { x: 1 }, image: 'javascript:alert(1)', store: { name: 42 }, current_price: { price: '1e309' } }] }, '7039010019828')
  check('…an object for a brand, a number for a store, "1e309" for a price and a javascript: picture all become none',
    h2 && h2.brand === null && h2.store === null && h2.price === null && h2.image === null, JSON.stringify(h2))
  const h3 = F.eanHit({ ean: '7039010019828', products: [{ name: 'A', image: 'http://192.168.1.1/a.png', current_price: { price: 1e7 } }, { name: 'B', image: 'http://cdn.example.com/b.jpg' }] }, '7039010019828')
  check('…a price from 10 000 000 up is none; a private host\'s picture gives way to another chain\'s, made https',
    h3 && h3.name === 'A' && h3.price === null && h3.image === 'https://cdn.example.com/b.jpg', JSON.stringify(h3))
  check('its picture and EAN rules are the app\'s', [
    'https://x.example/a.jpg', 'http://bilder.ngdata.no/1/a.jpg', '//cdn.example.com/a.png', 'javascript:alert(1)', 'data:,x', `https://x.example/${'a'.repeat(2048)}`,
    'http://192.168.1.1/a.png', 'https://[::1]/a.png', 'http://localhost:8080/a', 'https://user:pw@evil.example/a.gif', 'http://2130706433/a.png', 'https://printer.local/a.png', 'https://intranet/a.png',
  ].every(v => F.webPicture(v) === G.webPicture(v))
    && ['7039010019828', '1234567', '123456789012345', '7039010019828/x'].every(c => F.EAN_RE.test(c) === (G.scanEan(c) != null)))
}

console.log('\n6 · food-search: the mode, its guard, and what stays as it was')
{
  const serve = fnSrc.slice(fnSrc.indexOf('Deno.serve('))
  const firstMode = serve.indexOf("body.mode ===")
  check('the caller is checked first: auth.getUser, then isAppUser, before any mode', /auth\.getUser\(/.test(serve.slice(0, firstMode)) && /isAppUser\(user\.id\)/.test(serve.slice(0, firstMode)))
  const m = serve.slice(serve.indexOf("body.mode === 'grocery_ean'"), serve.indexOf("body.mode === 'grocery_prices'"))
  check('grocery_ean exists and calls GET /products/ean/{ean}', m.length > 0 && /kassal\(`\/products\/ean\/\$\{ean\}`, key, KASSAL_LIMITS\.ean\)/.test(m))
  check('…the EAN is tested as sent (8–14 digits) before it goes into the address — never cleaned into shape',
    m.indexOf('EAN_RE.test(ean)') > 0 && m.indexOf('EAN_RE.test(ean)') < m.indexOf('/products/ean/') && !/replace\(/.test(m.slice(0, m.indexOf('/products/ean/'))))
  check('…no key: not_configured; an unknown EAN (404): no product, not a failure; every answer names the mode',
    /if \(!key\) return json\(\{ mode: 'grocery_ean', products: \[\], error: 'not_configured' \}\)/.test(m) && /status === 404\) return json\(\{ mode: 'grocery_ean', products: \[\] \}\)/.test(m))
  check('the key travels only as a Bearer header, never in the address', /Authorization: `Bearer \$\{key\}`/.test(fnSrc) && !/[?&](api_?key|token|key)=/i.test(fnSrc))
  check('Food\'s own { ean } lookup is still there, unchanged in shape', /if \(body\.ean\) \{\s*const j = await kassal\(`\/products\/ean\/\$\{encodeURIComponent\(String\(body\.ean\)\.replace\(\/\\D\/g, ''\)\)\}`, key, KASSAL_LIMITS\.ean\)/.test(serve))
  const hook = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/hooks/useGrocery.ts'), 'utf8')
  const scan = hook.slice(hook.indexOf('export function useScanLookup'))
  check('useScanLookup asks by EAN (lookUpGroceryEan), never the name search', /lookUpGroceryEan\(ean\)/.test(scan) && !/searchGroceries/.test(scan) && /scanEan\(code\)/.test(scan))
}

console.log('\n6b · food-search: Kassalapp\'s monthly quota (kassal.app/api/faq, read 22.12.2026; no live sample)')
{
  const qa = fnSrc.indexOf('// <kassal-quota>'), qz = fnSrc.indexOf('// </kassal-quota>')
  const qBlock = qa >= 0 && qz > qa ? fnSrc.slice(qa, qz) : ''
  const K = qBlock ? new Function(`${transform(qBlock, { transforms: ['typescript'] }).code}\nreturn { saysQuota, quotaAsked, quotaResetAt, quotaAskAgainAt, QUOTA_CODE, QUOTA_RECHECK_MS, QUOTA_BODY_MAX, QUOTA_BODY_BYTES }`)() : null
  check('the function has its <kassal-quota> block', !!K)
  if (K) {
    const CODE = 'monthly_quota_exceeded'
    const asked = K.quotaAsked('/products?search=melk&size=12', undefined)
    check('the code is Kassalapp\'s: monthly_quota_exceeded, the same word the app waits for', K.QUOTA_CODE === CODE && Q.KASSAL_QUOTA_ERROR === K.QUOTA_CODE)
    check('a 429 whose JSON has the code as a text VALUE is the quota, wherever that value sits (the shape is not documented)',
      [{ error: CODE }, { code: CODE, message: 'Monthly quota exceeded' }, { error: { code: CODE } }, { errors: [{ code: CODE }] }, { message: 'x', data: { error: { type: CODE } } }, [CODE]].every(b => K.saysQuota(JSON.stringify(b), asked) === true))
    // The guardian's finding (22.12.2026): the stop must not be settable by the request's own text coming back in the answer.
    check('…the code merely somewhere in the text is NOT: inside a longer value (a repeated search), as a key, in another case, or in a body that is not JSON',
      [{ message: `No results for "${CODE}"` }, { query: `melk ${CODE}` }, { error: `${CODE}.` }, { error: ` ${CODE}` }, { [CODE]: true }, { error: CODE.toUpperCase() }, { error: 'monthly quota exceeded' }]
        .every(b => K.saysQuota(JSON.stringify(b), asked) === false)
      && [`<html>429 ${CODE}</html>`, `{"error":"${CODE}"`, CODE, `"${CODE}" trailing`, ''].every(b => K.saysQuota(b, asked) === false))
    check('…nor a value nested deeper than four levels, a body over 4 000 characters, or a body that is not text',
      K.saysQuota(JSON.stringify({ a: { b: { c: { d: { e: CODE } } } } }), asked) === false && K.saysQuota(JSON.stringify({ a: { b: { c: { d: CODE } } } }), asked) === true
      && K.saysQuota(JSON.stringify({ error: CODE, pad: 'x'.repeat(4000) }), asked) === false && [null, undefined, 5, { error: CODE }, [CODE]].every(b => K.saysQuota(b, asked) === false))
    const exact = JSON.stringify({ error: CODE })
    check('a request whose own text holds the code never sets the stop, even when the answer has the code as a value: the search words as typed, in another case, with spaces or hyphens for the underscores, URL-encoded, or in a POST body',
      ['/products?search=monthly_quota_exceeded&size=12', '/products?search=MONTHLY_QUOTA_EXCEEDED', '/products?search=monthly%20quota%20exceeded', '/products?search=Monthly-Quota-Exceeded&size=20',
        '/products?search=melk%20monthly_quota_exceeded%20ost', '/products?search=monthly%5Fquota%5Fexceeded', '/products/ean/monthly_quota_exceeded'].every(path => K.saysQuota(exact, K.quotaAsked(path, undefined)) === false)
      && K.saysQuota(exact, K.quotaAsked('/products/prices-bulk', JSON.stringify({ eans: ['monthly_quota_exceeded'], days: 90 }))) === false
      && K.saysQuota(exact, K.quotaAsked('/products/prices-bulk', JSON.stringify({ eans: ['7039010019828'], days: 90, aggregation: 'min' }))) === true
      && K.saysQuota(exact, K.quotaAsked('/products/ean/7039010019828', undefined)) === true)
    check('…and what was asked must be known: without it nothing is concluded; a path that cannot be decoded is read as it is', [undefined, null, 5, {}].every(a => K.saysQuota(exact, a) === false)
      && K.quotaAsked('/products?search=%E0%A4%A', undefined) === '/products?search=%E0%A4%A ' && K.quotaAsked(5, {}) === ' ')
    const at = iso => Date.parse(iso)
    check('the quota starts again at midnight on the 1st of the next month on Oslo\'s clock: winter (UTC+1), summer (UTC+2), across a year, and late on the last evening',
      K.quotaResetAt(at('2026-12-22T10:00:00Z')) === at('2026-12-31T23:00:00Z') && K.quotaResetAt(at('2027-06-15T10:00:00Z')) === at('2027-06-30T22:00:00Z')
      && K.quotaResetAt(at('2026-12-31T22:59:00Z')) === at('2026-12-31T23:00:00Z') && K.quotaResetAt(at('2026-12-31T23:30:00Z')) === at('2027-01-31T23:00:00Z')
      && K.quotaResetAt(at('2027-03-10T10:00:00Z')) === at('2027-03-31T22:00:00Z') && K.quotaResetAt(at('2027-10-10T10:00:00Z')) === at('2027-10-31T23:00:00Z'),
      [new Date(K.quotaResetAt(at('2026-12-22T10:00:00Z'))).toISOString(), new Date(K.quotaResetAt(at('2027-06-15T10:00:00Z'))).toISOString()].join(' '))
    const now = at('2026-12-22T10:00:00Z'), SIX_H = 6 * 3_600_000
    check('a stop never lasts longer than six hours: Kassalapp is asked again then, so a wrong stop cannot hold until the month\'s end', K.QUOTA_RECHECK_MS === SIX_H
      && [null, undefined, '', 'soon', '-5', '0', '1e3', '12.5', '99999999', '21601', 5, {}, 'Mon, 21 Dec 2026 08:00:00 GMT', 'Fri, 01 Jan 2027 12:00:00 GMT', 'Wed, 23 Dec 2026 08:00:00 GMT'].every(v => K.quotaAskAgainAt(v, now) === now + SIX_H))
    check('…sooner when Retry-After names a readable time inside those six hours (seconds, or an HTTP date)', K.quotaAskAgainAt('3600', now) === now + 3_600_000 && K.quotaAskAgainAt(' 60 ', now) === now + 60_000 && K.quotaAskAgainAt('21600', now) === now + SIX_H && K.quotaAskAgainAt('Tue, 22 Dec 2026 12:00:00 GMT', now) === at('2026-12-22T12:00:00Z'))
    const lastEvening = at('2026-12-31T20:00:00Z')
    check('…and never past the reset: at 21:00 Oslo time on the last day it is midnight, three hours on', K.quotaAskAgainAt(null, lastEvening) === at('2026-12-31T23:00:00Z') && K.quotaAskAgainAt('18000', lastEvening) === at('2026-12-31T23:00:00Z'))
    // A 429's body is read only as far as the test can use it (cleanup, 23.12.2026). The bytes read are enough for every
    // text the test could pass: the longest one (4 000 characters, three bytes each) still fits.
    const longest = '\u20ac'.repeat(K.QUOTA_BODY_MAX)
    check('a 429\'s body is read up to 12 000 bytes: 4 000 characters are never more bytes than that, so no body the test could pass is cut',
      K.QUOTA_BODY_MAX === 4000 && K.QUOTA_BODY_BYTES === 12000 && longest.length === K.QUOTA_BODY_MAX && new TextEncoder().encode(longest).byteLength === K.QUOTA_BODY_BYTES
      && new TextEncoder().encode('\u{1F600}'.repeat(K.QUOTA_BODY_MAX / 2)).byteLength <= K.QUOTA_BODY_BYTES)
  }
  check('kassal() asks nothing while a stop holds, concludes the quota only from a 429 through saysQuota with the request\'s own text, and answers with the code as its error',
    /if \(Date\.now\(\) < quotaStopUntil\) throw quotaError\(\)/.test(kassalFn) && kassalFn.indexOf('quotaStopUntil) throw') < kassalFn.indexOf('await fetch(')
    && /r\.status === 429 && saysQuota\(await textUpTo\(r, QUOTA_BODY_BYTES\)\.catch\(\(\) => ''\), quotaAsked\(path, init\?\.body\)\)/.test(kassalFn) && /quotaStopUntil = quotaAskAgainAt\(r\.headers\.get\('retry-after'\), Date\.now\(\)\)/.test(kassalFn)
    && /const quotaError = \(\) => Object\.assign\(new Error\(QUOTA_CODE\)/.test(fnSrc) && (fnSrc.match(/error: errorWords\(e\)/g) || []).length === 4 && !/\.includes\(QUOTA_CODE\)/.test(fnSrc))
  check('…any other failure keeps its words (kassalapp <status>)', /if \(!r\.ok\) throw Object\.assign\(new Error\(`kassalapp \$\{r\.status\}`\), \{ status: r\.status \}\)/.test(kassalFn))
}

console.log('\n6c · food-search: 90 days of price history — Kassalapp\'s own prices-bulk example (kassal.app/api, read 22.12.2026; no live sample)')
{
  const ha = fnSrc.indexOf('// <grocery-history>'), hz = fnSrc.indexOf('// </grocery-history>')
  const hBlock = ha >= 0 && hz > ha ? fnSrc.slice(ha, hz) : ''
  // The history block uses the EAN block's `asObject` and `amount`: both run together, as in the function.
  const H = block && hBlock ? new Function(`${transform(block + hBlock, { transforms: ['typescript'] }).code}\nreturn { historySummary, osloToday, historyDay, bulkStore, bulkPrices, bulkWithFallback, checkedAt, HISTORY_DAYS, HISTORY_ROWS_MAX, HISTORY_PRODUCTS_MAX, BULK_BYTES_MAX, STORES_MAX }`)() : null
  check('the function has its <grocery-history> block', !!H)
  if (H) {
    const bulk = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kassalapp/prices-bulk-example.json'), 'utf8'))
    const DAY = '2026-10-23' // the example's newest day
    const [pizza, pepsi] = bulk.data
    check('the example has the documented shape: price_history rows of { price: number, date: YYYY-MM-DD, store: code }',
      bulk.data.length === 2 && bulk.data.every(p => Array.isArray(p.price_history) && p.price_history.length === 4
        && p.price_history.every(r => typeof r.price === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && /^[A-Z0-9_]+$/.test(r.store) && eq(Object.keys(r).sort(), ['date', 'price', 'store']))))
    const sum = H.historySummary(pizza.price_history, DAY)
    check('the pizza\'s four rows (Joker 89.90, Spar 79.90, two days) sum up to each day\'s cheapest chain: Spar 79.90, from 22.10, 2 days',
      eq(sum, { from: '2026-10-22', days: 2, low: { price: 79.9, day: '2026-10-23', store: 'SPAR_NO' }, high: 79.9, usual: 79.9 }), JSON.stringify(sum))
    const sum2 = H.historySummary(pepsi.price_history, DAY)
    check('…and the Pepsi\'s to Joker 41.90, whatever order the rows come in',
      eq(sum2, { from: '2026-10-22', days: 2, low: { price: 41.9, day: '2026-10-23', store: 'JOKER_NO' }, high: 41.9, usual: 41.9 })
      && eq(H.historySummary([...pepsi.price_history].reverse(), DAY), sum2), JSON.stringify(sum2))
    check('…and the app takes that summary whole', eq(G.groceryHistoryOf(sum), sum) && eq(G.groceryHistoryOf(sum2), sum2))
    check('the window is the function\'s and the app\'s alike: 90 days, the most the free plan gives', H.HISTORY_DAYS === 90 && G.HISTORY_DAYS === H.HISTORY_DAYS)

    const row = (price, date, store = 'MENY_NO') => ({ price, date, store })
    const one = rows => H.historySummary(rows, DAY)
    check('a row counts only with an amount above 0 and below 10 000 000 — a number, or digits as text',
      one([row(39.9, DAY)]).low.price === 39.9 && one([row('39.90', DAY)]).low.price === 39.9 && one([row('39,90', DAY)]).low.price === 39.9
      && [0, -5, 1e7, Infinity, NaN, '1e309', '39.90 kr', '', null, undefined, {}, [39.9], true].every(v => one([row(v, DAY)]) === null))
    check('…a real calendar day written YYYY-MM-DD, nothing else',
      ['23.10.2026', '2026-10-23T07:00:40.000000Z', '2026-13-01', '2026-02-31', '2026-10-32', '20261023', ' 2026-10-23', 20261023, null, undefined, {}].every(d => one([row(39.9, d)]) === null)
      && H.historyDay('2028-02-29') === '2028-02-29' && H.historyDay('2026-02-29') === null)
    check('…and a chain code: capitals, digits and _, 1–40 characters',
      ['JOKER_NO', 'KIWI', 'REMA_1000', 'A'.repeat(40)].every(c => one([row(39.9, DAY, c)]).low.store === c)
      && ['joker_no', 'Joker', 'MENY NO', 'MENY-NO', '', 'A'.repeat(41), '<b>MENY</b>', 42, null, undefined, { code: 'MENY_NO' }, ['MENY_NO']].every(c => one([{ price: 39.9, date: DAY, store: c }]) === null)
      && one([{ price: 39.9, date: DAY }]) === null)
    check('…rows that are no objects are skipped; a history that is no list, or a day that cannot be read, is none',
      eq(one([null, 'x', 5, [row(1, DAY)], row(39.9, DAY)]), { from: DAY, days: 1, low: { price: 39.9, day: DAY, store: 'MENY_NO' }, high: 39.9, usual: 39.9 })
      && [null, undefined, 'rows', 5, {}, { 0: row(39.9, DAY) }].every(v => one(v) === null) && one([]) === null
      && ['', '23.10.2026', '2026-02-31', null, undefined].every(t => H.historySummary([row(39.9, DAY)], t) === null))
    check('only the 90 days up to today count: today and the day 90 days back do, tomorrow and the day 91 days back do not',
      one([row(39.9, '2026-10-23')]) !== null && one([row(39.9, '2026-07-25')]) !== null && one([row(39.9, '2026-10-24')]) === null && one([row(39.9, '2026-07-24')]) === null
      && eq(one([row(10, '2024-03-01'), row(5, '2027-01-01'), row(39.9, '2026-09-01')]), { from: '2026-09-01', days: 1, low: { price: 39.9, day: '2026-09-01', store: 'MENY_NO' }, high: 39.9, usual: 39.9 }))
    const story = one([
      row(42.9, '2026-10-23', 'MENY_NO'), row(44.9, '2026-10-23', 'SPAR_NO'),   // today: Meny 42.90
      row(34.9, '2026-10-20', 'SPAR_NO'), row(34.9, '2026-10-20', 'JOKER_NO'),  // a tie: Joker is first A–Z
      row(34.9, '2026-10-10', 'ODA_NO'),                                        // the same low, earlier
      row(45.9, '2026-09-30', 'MENY_NO'), row(49.9, '2026-09-30', 'ODA_NO'),
      row(39.9, '2026-08-15', 'MENY_NO'),
    ])
    check('the lowest is the latest day at the lowest price, a tie goes to the chain first in A–Z; the highest and the usual are over each day\'s cheapest chain (the median: 34.90, 34.90, 39.90, 42.90, 45.90)',
      eq(story, { from: '2026-08-15', days: 5, low: { price: 34.9, day: '2026-10-20', store: 'JOKER_NO' }, high: 45.9, usual: 39.9 }), JSON.stringify(story))
    check('…an even number of days takes the middle of the two middle prices, to the øre',
      one([row(10, '2026-10-20'), row(20.33, '2026-10-21'), row(30.34, '2026-10-22'), row(40, '2026-10-23')]).usual === 25.34
      && one([row(19.999, '2026-10-22'), row(20.001, '2026-10-23')]).low.price === 20)
    const many = Array.from({ length: H.HISTORY_ROWS_MAX + 50 }, (_, i) => row(i < H.HISTORY_ROWS_MAX ? 50 : 1, DAY))
    check('at most 4 000 rows a product are read: a lower price past them is not seen', H.HISTORY_ROWS_MAX === 4000 && one(many).low.price === 50)
    check('today is Oslo\'s day, whatever zone the function runs in (23:30 UTC on 31.12 is already 01.01 there)',
      H.osloToday(Date.parse('2026-12-31T23:30:00Z')) === '2027-01-01' && H.osloToday(Date.parse('2026-12-22T10:00:00Z')) === '2026-12-22' && H.osloToday(NaN) === '')

    // The chain rows (`stores[]`) are checked where they enter too (the review of 22.12.2026: they went to the browser as given).
    const whole = H.bulkPrices(bulk.data, DAY)
    check('the example\'s chain rows come through as they did before the check: code, display name, price (text "89.90" → 89.9) and check time, with each product\'s history',
      eq(whole, [
        { ean: '7039010019828', name: 'Grandiosa Pizza Pepperoni 500g', stores: [{ code: 'JOKER_NO', name: 'Joker', price: 89.9, checked: '2026-10-23T07:00:40.000000Z' }, { code: 'SPAR_NO', name: 'SPAR', price: 79.9, checked: '2026-10-23T07:01:21.000000Z' }], history: sum },
        { ean: '7044610874685', name: 'Pepsi Max 1,5l flaske', stores: [{ code: 'JOKER_NO', name: 'Joker', price: 41.9, checked: '2026-10-23T07:00:20.000000Z' }, { code: 'SPAR_NO', name: 'SPAR', price: 43.9, checked: '2026-10-23T07:00:58.000000Z' }], history: sum2 },
      ]), JSON.stringify(whole))
    {
      // …and they are exactly what the function answered before: the old mapping, kept here to compare with.
      const numOld = v => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(n) ? n : null }
      const before = bulk.data.map(r => ({ ean: String(r.ean ?? ''), name: String(r.name ?? '').trim(),
        stores: r.stores.map(st => ({ code: String(st.store ?? ''), name: String(st.name ?? st.store ?? ''), price: numOld(st.current_price), checked: st.last_checked ?? null })).filter(st => st.code && st.price != null) }))
      check('…for a well-formed answer the app gets what it got before (the old mapping, run on the same example)', eq(whole.map(({ history: _h, ...rest }) => rest), before))
    }
    const st = (p = {}) => ({ store: 'MENY_NO', name: 'Meny', current_price: 24.9, last_checked: '2026-10-23T07:00:40.000000Z', ...p })
    check('a chain row needs a code (capitals, digits and _) and a price; a row that is no object is skipped, never an error',
      eq(H.bulkStore(st()), { code: 'MENY_NO', name: 'Meny', price: 24.9, checked: '2026-10-23T07:00:40.000000Z' })
      && [null, undefined, 'MENY_NO', 5, [st()], st({ store: 'meny' }), st({ store: '<img src=x>' }), st({ store: 42 }), st({ store: '' }), st({ store: 'A'.repeat(41) }),
        st({ current_price: null }), st({ current_price: -1 }), st({ current_price: '1e309' }), st({ current_price: 1e7 }), st({ current_price: { price: 5 } })].every(v => H.bulkStore(v) === null))
    check('…its name is short text (100 characters at most), the code when it has none or it is no text',
      H.bulkStore(st({ name: 'x'.repeat(500) })).name.length === 100 && H.bulkStore(st({ name: '  Spar  ' })).name === 'Spar'
      && [null, undefined, '', '   ', 7, { html: '<b>' }, ['Meny']].every(n => H.bulkStore(st({ name: n })).name === 'MENY_NO'))
    check('…its check time only in the shape of a time: anything else is none (and the app then leaves the price out — no date, no trust)',
      ['2026-10-23T07:00:40.000000Z', '2026-10-23T07:00:40Z', '2026-10-23T09:00:40+02:00', '2026-10-23T07:00'].every(t => H.checkedAt(t) === t)
      && [null, undefined, '', 'yesterday', '23.10.2026', '2026-10-23', '2026-10-23 07:00:40', '2026-13-45T07:00:40Z', '2026-10-23T07:00:40Z<script>', `2026-10-23T07:00:40.${'0'.repeat(40)}Z`, 1761203000, { date: 'x' }, ['2026-10-23T07:00:40Z']].every(t => H.checkedAt(t) === null)
      && H.bulkStore(st({ last_checked: '<b>now</b>' })).checked === null && G.isCurrent({ checked: H.bulkStore(st({ last_checked: 'now' })).checked }, DAY) === false)
    const product = (p = {}) => ({ ean: '7039010019828', name: 'Pizza', stores: [st()], price_history: [], ...p })
    check('at most 60 chain rows a product and 100 products are read; a product needs an EAN of 8–14 digits as text, its name is short text',
      H.STORES_MAX === 60 && H.bulkPrices([product({ stores: Array.from({ length: 200 }, () => st()) })], DAY)[0].stores.length === 60
      && H.bulkPrices(Array.from({ length: 150 }, () => product()), DAY).length === 100
      && [product({ ean: 7039010019828 }), product({ ean: '123' }), product({ ean: '7039010019828<' }), product({ ean: null }), null, 'x', 5, [product()]].every(v => H.bulkPrices([v], DAY).length === 0)
      && H.bulkPrices([product({ name: 'n'.repeat(900) })], DAY)[0].name.length === 300 && H.bulkPrices([product({ name: { a: 1 } })], DAY)[0].name === '')
    check('…hostile rows among good ones cost only themselves; stores or data that are no lists are none',
      eq(H.bulkPrices([product({ stores: [null, 'x', st({ store: 'bad code' }), st({ name: 9 }), [st()], st({ store: 'ODA_NO', name: 'Oda', last_checked: 7 })] })], DAY)[0].stores,
        [{ code: 'MENY_NO', name: 'MENY_NO', price: 24.9, checked: '2026-10-23T07:00:40.000000Z' }, { code: 'ODA_NO', name: 'Oda', price: 24.9, checked: null }])
      && eq(H.bulkPrices([product({ stores: { 0: st() } })], DAY)[0].stores, []) && [null, undefined, 'x', {}, 5].every(d => eq(H.bulkPrices(d, DAY), [])))
  }

  const serve = fnSrc.slice(fnSrc.indexOf('Deno.serve('))
  const m = serve.slice(serve.indexOf("body.mode === 'grocery_prices'"), serve.indexOf("if (!key) return json({ products: [], note:"))
  const calls = src => (src.match(/await kassal\(/g) || []).length
  // Calls in code only: a comment may name kassal() too.
  const codeOf = src => src.replace(/\/\/.*$/gm, '')
  const kassalCalls = src => (codeOf(src).match(/\bkassal\(/g) || []).length
  check('grocery_prices has ONE Kassalapp call in it — the bulk call, its days decided by bulkWithFallback (90, and 1 only for an answer too big to read): never a call per product or per day',
    kassalCalls(m) === 1 && /const ask = \(days: number\) => kassal\('\/products\/prices-bulk', key, KASSAL_LIMITS\.bulk, \{ method: 'POST', body: JSON\.stringify\(\{ eans, days, aggregation: 'min' \}\) \}\)/.test(m)
    && /const prices = await bulkWithFallback\(ask, osloToday\(Date\.now\(\)\)\)/.test(m) && (codeOf(m).match(/\bask\b/g) || []).length === 2 && !/days: 1,/.test(fnSrc))
  check('…and the function as a whole has the five calls it had before (search, scan, bulk, Food\'s EAN, Food\'s search): no /physical-stores, no call for the history',
    kassalCalls(serve) === 5 && calls(serve) === 4 && kassalCalls(fnSrc) === 6 /* + its own definition */ && !/physical-stores/.test(codeOf(fnSrc)) && (fnSrc.match(/\$\{KASSAL\}/g) || []).length === 1)
  check('…at most 100 EANs go in, and the phone gets the checked rows and the summary, never the answer\'s own rows',
    /\.slice\(0, 100\)\s*\n\s*if \(!eans\.length\)/.test(m) && !/price_history|r\.stores|s\.store|last_checked/.test(m) && /return json\(\{ prices \}\)/.test(m))
  check('the caller is still checked before the mode, and Food\'s own search and { ean } lookup are as they were',
    serve.indexOf('isAppUser(user.id)') > 0 && serve.indexOf('isAppUser(user.id)') < serve.indexOf("body.mode === 'grocery_prices'")
    && /const j = await kassal\(`\/products\?search=\$\{encodeURIComponent\(body\.search \?\? ''\)\}&size=20`, key, KASSAL_LIMITS\.search\)/.test(serve)
    && /const j = await kassal\(`\/products\?search=\$\{encodeURIComponent\(q\)\}&size=12&unique=true&exclude_without_ean=true`, key, KASSAL_LIMITS\.search\)/.test(serve))
  // Until 23.12.2026 only the bulk call named a size and the other modes read their answers whole (`r.json()`).
  check('every call names its mode\'s limits and every answer is read with its cap: nothing of Kassalapp\'s is read whole (no r.json(), no r.text())',
    /text = await textUpTo\(r, limits\.bytes\)/.test(kassalFn) && !/\.json\(\)|\.text\(\)/.test(kassalFn) && (codeOf(serve).match(/\bkassal\([^\n]*KASSAL_LIMITS\.(search|ean|bulk)\b/g) || []).length === 5
    && /bulk: \{ bytes: BULK_BYTES_MAX, ms: 30_000 \}/.test(fnSrc) && /search: \{ bytes: 1_000_000, ms: 8_000 \}/.test(fnSrc) && /ean: \{ bytes: 2_000_000, ms: 8_000 \}/.test(fnSrc))
  check('…and has a time limit that covers the whole call, beside any signal the caller passes',
    /const limit = AbortSignal\.timeout\(limits\.ms\)/.test(kassalFn) && /const signal = init\?\.signal \? AbortSignal\.any\(\[init\.signal, limit\]\) : limit/.test(kassalFn)
    && /\.\.\.init,\s*signal,/.test(kassalFn) && kassalFn.indexOf('AbortSignal.timeout(') < kassalFn.indexOf('await fetch('))
  check('…an answer that is no JSON object gets our own words, never the parser\'s (which can quote the answer)',
    /try \{ parsed = JSON\.parse\(text\) \} catch \{ throw new Error\('kassalapp bad_answer'\) \}/.test(kassalFn))
}

async function main() {
  console.log('\n7 · The app asks grocery_ean (a stand-in Supabase)')
  const example7 = { ean: '7039010019828', name: 'Grandiosa Pizza Pepperoni 500g Stabburet', brand: 'Grandiosa', image: null, price: 69.9, store: 'SPAR' }
  answer = () => ({ data: { mode: 'grocery_ean', products: [example7] }, error: null })
  invoked.length = 0
  const hit = await API.lookUpGroceryEan('7039010019828')
  check('one call: food-search, mode grocery_ean, the EAN', invoked.length === 1 && invoked[0].name === 'food-search' && eq(invoked[0].body, { mode: 'grocery_ean', ean: '7039010019828' }) && hit && hit.name === example7.name)
  invoked.length = 0
  check('a code that isn\'t an EAN is never sent', (await API.lookUpGroceryEan('12345')) === null && (await API.lookUpGroceryEan('https://example.com/x')) === null && invoked.length === 0)
  answer = () => ({ data: { mode: 'grocery_ean', products: [] }, error: null })
  check('Kassalapp doesn\'t know it: null ("No product found")', (await API.lookUpGroceryEan('7039010019828')) === null)
  answer = () => ({ data: { products: [{ code: '7039010019828', name: 'Food\'s shape' }] }, error: null })
  const old = await API.lookUpGroceryEan('7039010019828').then(() => null, e => e.message)
  check('a function deployed before the mode (Food\'s answer) says to redeploy, never "no product"', /Redeploy the food-search function/.test(old ?? ''), old)
  answer = () => ({ data: { mode: 'grocery_ean', products: [], error: 'not_configured' }, error: null })
  const nk = await API.lookUpGroceryEan('7039010019828').then(() => null, e => e.message)
  check('no key on the server: says which', /KASSALAPP_API_KEY/.test(nk ?? ''), nk)
  answer = () => ({ data: { products: [example7, { ...example7, ean: 'x' }, { ...example7, image: 'javascript:alert(1)', ean: '7039010019835' }] }, error: null })
  const found = await API.searchGroceries('grandiosa')
  check('Find a price\'s hits are checked too: a bad EAN is dropped, a bad picture becomes none', found.length === 2 && found[1].image === null)

  console.log('\n8 · Kassalapp\'s monthly quota in the app (kassalQuota.ts, groceryApi, Food\'s search)')
  check('the day the quota starts again is the 1st of the next month, also across a year; an unreadable day is none',
    Q.quotaResetDay('2026-12-22') === '2027-01-01' && Q.quotaResetDay('2027-01-31') === '2027-02-01' && Q.quotaResetDay('2027-09-01') === '2027-10-01' && Q.quotaResetDay('') === null && Q.quotaResetDay('2026-13-01') === null && Q.quotaResetDay('22.12.2026') === null)
  check('today is Oslo\'s day, whatever zone the phone is in (23:30 UTC on the 31st is already the 1st there)', Q.quotaToday(new Date('2026-12-31T23:30:00Z')) === '2027-01-01' && Q.quotaToday(new Date('2026-12-22T10:00:00Z')) === '2026-12-22')
  check('the sentence says plainly what happened and the day it starts again, as DD.MM.YYYY', Q.quotaMessage('2027-01-01') === 'Kassalapp’s quota for this month is used up. It starts again on 01.01.2027.')
  const KEPT = 'Kassalapp did not answer — try again in a moment.'
  const QUOTA = { products: [], prices: [], error: 'monthly_quota_exceeded' }
  const said = p => p.then(() => null, e => e.message)
  const SIX_H = 6 * 3_600_000
  const later = ms => new Date(Date.now() + ms)
  const forget = () => Q.quotaStoppedUntil(later(SIX_H + 1000)) // past the six hours: the memory clears itself
  for (const [label, data] of [['kassalapp 429 (a busy minute)', { products: [], error: 'kassalapp 429' }], ['kassalapp 500', { products: [], error: 'kassalapp 500' }], ['the code in another case', { products: [], error: 'MONTHLY_QUOTA_EXCEEDED' }], ['the code inside an object', { products: [], error: { code: 'monthly_quota_exceeded' } }], ['the code inside a longer text', { products: [], error: 'kassalapp 429 monthly_quota_exceeded' }], ['the code in another field', { products: [], error: 'kassalapp 429', note: 'monthly_quota_exceeded' }]]) {
    answer = () => ({ data, error: null })
    invoked.length = 0
    const first = await said(API.searchGroceries('melk')), second = await said(API.searchGroceries('brød'))
    check(`an error that is not the quota (${label}) keeps today's words, and the next search asks again`, first === KEPT && second === KEPT && invoked.length === 2, first)
  }
  check('nothing is remembered before a quota answer', Q.quotaStoppedUntil() === null)

  // The request's own text can never set the stop (guardian, 22.12.2026).
  answer = () => ({ data: QUOTA, error: null })
  for (const words of ['monthly_quota_exceeded', 'Monthly Quota Exceeded', 'melk monthly-quota-exceeded ost']) {
    invoked.length = 0
    const own = await said(API.searchGroceries(words)), next = await said(API.searchGroceries('melk'))
    check(`a search for the code's own words ("${words}") never sets the stop, whatever comes back: today's words, and the next search asks`, own === KEPT && invoked.length === 2 && invoked[1].body.search === 'melk' && /quota for this month/.test(next ?? ''), own)
    forget()
  }
  {
    const Food0 = require('../src/features/recipes/api/kassalappApi')
    invoked.length = 0
    const own = await Food0.searchBrandedFoods('monthly quota exceeded').then(r => r.length, e => e.message)
    check('…in Food\'s search too: nothing is remembered, and the failed answer is said, not shown as "no results" (owner-critic, 23.12.2026)', own === 'Kassalapp did not answer — try again in a moment.' && Q.quotaStoppedUntil() === null && invoked.length === 1, own)
  }
  check('…and what was asked must be known: without it nothing is remembered', [undefined, null, 5, {}].every(a => Q.noteQuotaAnswer(QUOTA, a) === null) && Q.quotaStoppedUntil() === null)

  const reset = Q.quotaResetDay(Q.quotaToday())
  const [ry, rm, rd] = reset.split('-')
  const QUOTA_SAID = `Kassalapp’s quota for this month is used up. It starts again on ${rd}.${rm}.${ry}.`
  invoked.length = 0
  const q1 = await said(API.searchGroceries('melk'))
  check('the quota answer: the search says the quota is used up and the day it starts again', q1 === QUOTA_SAID && rd === '01' && invoked.length === 1, q1)
  const thrown = await API.searchGroceries('ost').then(() => null, e => e)
  check('…as its own kind of error, so a screen can leave out "Try again" (FindPriceSheet, QuickBasketCard)', thrown instanceof Q.KassalQuotaError && thrown instanceof Error && thrown.name === 'KassalQuotaError'
    // The quota's own words stand alone; every other failure is the shared line with Try again (FailedRead).
    && ['src/features/shop/components/quick/FindPriceSheet.tsx', 'src/features/shop/components/quick/QuickBasketCard.tsx', 'src/features/shop/components/quick/QuickPriceLines.tsx'].every(f => /error instanceof KassalQuotaError \? <p [^\n]*\n\s*: <FailedRead /.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))))
  answer = () => ({ data: { mode: 'grocery_ean', products: [example7], prices: [] }, error: null })
  const q2 = await said(API.searchGroceries('brød')), q3 = await said(API.lookUpGroceryEan('7039010019828')), q4 = await said(API.fetchGroceryPrices(['7039010019828']))
  check('…and nothing more is asked while the stop holds: the next search, a scan and the bulk prices say the same without a call', q2 === QUOTA_SAID && q3 === QUOTA_SAID && q4 === QUOTA_SAID && invoked.length === 1, [q2, q3, q4, invoked.length].join(' | '))
  const Food = require('../src/features/recipes/api/kassalappApi')
  const f1 = await said(Food.searchBrandedFoods('melk'))
  check('…Food\'s online search shares the memory: it throws the same sentence without a call (its caller goes on with Open Food Facts)', f1 === QUOTA_SAID && invoked.length === 1, f1)
  check('the stop holds for six hours, never to the month\'s end: 5 h 59 min later it still holds, six hours later it is gone', Q.QUOTA_RECHECK_MS === SIX_H && Q.quotaStoppedUntil(later(SIX_H - 60_000)) === reset && Q.quotaStoppedUntil(later(SIX_H)) === null && Q.quotaStoppedUntil() === null)
  invoked.length = 0
  const after = await API.searchGroceries('grandiosa')
  check('…after it the app asks again by itself', invoked.length === 1 && after.length === 1)
  {
    // The reset day ends a stop too: set at 21:00 Oslo time on the last day of a month, it is gone at midnight (three hours on).
    const lastEvening = new Date('2026-12-31T20:00:00Z')
    check('a stop set on a month\'s last evening names the 1st and ends at midnight in Oslo, before its six hours', Q.noteQuotaAnswer(QUOTA, 'melk', lastEvening) === '2027-01-01' && Q.quotaStoppedUntil(new Date('2026-12-31T22:59:00Z')) === '2027-01-01' && Q.quotaStoppedUntil(new Date('2026-12-31T23:00:00Z')) === null)
  }
  answer = () => ({ data: QUOTA, error: null })
  invoked.length = 0
  const f2 = await said(Food.searchBrandedFoods('melk')), f3 = await said(Food.searchBrandedFoods('ost'))
  check('Food\'s own search learns the quota from its answer too (one call), then stops asking', f2 === QUOTA_SAID && f3 === QUOTA_SAID && invoked.length === 1 && eq(invoked[0].body, { search: 'melk' }), f2)
  forget()
  check('a quota answer at a time that cannot be read remembers nothing and falls back (null)', Q.noteQuotaAnswer(QUOTA, 'melk', new Date(NaN)) === null && Q.quotaStoppedUntil() === null)
  check('an answer that is not an object, or has no error, is not the quota', [null, undefined, 'monthly_quota_exceeded', 5, [], { products: [] }, { error: null }].every(d => Q.noteQuotaAnswer(d, 'melk') === null) && Q.quotaStoppedUntil() === null)

  console.log('\n9 · food-search: the bulk answer is read up to 8 MB, then given up')
  {
    const ta = fnSrc.indexOf('async function textUpTo('), tz = fnSrc.indexOf('\n}\n', ta)
    const textUpTo = ta >= 0 && tz > ta ? new Function(`${transform(fnSrc.slice(ta, tz + 2), { transforms: ['typescript'] }).code}\nreturn textUpTo`)() : null
    check('the function has textUpTo', !!textUpTo)
    if (textUpTo) {
      const answerOf = (chunks) => {
        let i = 0, cancelled = false
        return { cancelled: () => cancelled, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined }), cancel: async () => { cancelled = true } }) } }
      }
      const enc = new TextEncoder()
      const whole = answerOf([enc.encode('{"data":['), enc.encode('{"ean":"7039010019828","name":"Brød"}'), enc.encode(']}')])
      check('an answer within the size comes back whole, its chunks joined (and its letters intact)', (await textUpTo(whole, 1000)) === '{"data":[{"ean":"7039010019828","name":"Brød"}]}')
      const big = answerOf([new Uint8Array(600), new Uint8Array(600), new Uint8Array(600)])
      const said = await textUpTo(big, 1000).then(() => null, e => e.message)
      check('past the size it stops reading, cancels the rest and says so in our own words', said === 'kassalapp too_large' && big.cancelled() === true, said)
      const marked = await textUpTo(answerOf([new Uint8Array(600), new Uint8Array(600)]), 1000).then(() => null, e => e)
      check('…as an error marked tooLarge: the one failure the bulk prices answer with a one-day call', marked instanceof Error && marked.tooLarge === true)
      check('exactly the size is still read; an answer with no body is empty', (await textUpTo(answerOf([new Uint8Array(1000)]), 1000)).length === 1000 && (await textUpTo({ body: null }, 1000)) === '')
    }
  }

  console.log('\n9b · food-search: a 90-day answer too big to read still gives the prices (one more call, in that case only)')
  {
    const fa = fnSrc.indexOf('// <grocery-history>'), fz = fnSrc.indexOf('// </grocery-history>')
    const B = block && fa >= 0 ? new Function(`${transform(block + fnSrc.slice(fa, fz), { transforms: ['typescript'] }).code}\nreturn { bulkWithFallback }`)() : null
    check('the function has bulkWithFallback', !!B)
    if (B) {
      const DAY = '2026-10-23'
      const bulk = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kassalapp/prices-bulk-example.json'), 'utf8'))
      const tooLarge = () => Object.assign(new Error('kassalapp too_large'), { tooLarge: true })
      const quota = () => Object.assign(new Error('monthly_quota_exceeded'), { status: 429, quota: true })
      const run = async (answers) => { const asked = []; const out = await B.bulkWithFallback(async days => { asked.push(days); const a = answers[asked.length - 1]; if (a !== bulk) throw a; return a }, DAY).then(v => ({ prices: v }), e => ({ error: e.message })); return { asked, ...out } }
      const ok = await run([bulk])
      check('an answer that can be read: ONE call, with 90 days, prices and their history', eq(ok.asked, [90]) && ok.prices.length === 2 && ok.prices.every(p => p.history && p.stores.length === 2))
      const big = await run([tooLarge(), bulk])
      check('an answer too big to read: one more call with one day, and the same prices without a history — the row shows its price and no mark',
        eq(big.asked, [90, 1]) && big.prices.length === 2 && big.prices.every(p => p.history === null) && eq(big.prices.map(p => p.stores), ok.prices.map(p => p.stores)))
      check('…the app takes those prices as before the history: a current price, no story', (() => { const p = { ...big.prices[0], history: G.groceryHistoryOf(big.prices[0].history) }; return G.cheapestStore(p, DAY).price === 79.9 && G.priceStory(p, DAY) === null })())
      for (const [label, err] of [['the month\'s quota', quota()], ['a busy minute (429)', Object.assign(new Error('kassalapp 429'), { status: 429 })], ['a server error', Object.assign(new Error('kassalapp 500'), { status: 500 })], ['an answer that is no JSON', new Error('kassalapp bad_answer')], ['a thrown text', 'x']]) {
        const r = await run([err, bulk]).catch(e => ({ asked: [90], error: String(e) }))
        check(`any other failure (${label}) is passed on as it is — never a second call`, r.asked.length === 1 && r.prices === undefined)
      }
      const twice = await run([tooLarge(), tooLarge(), bulk])
      check('the one-day call\'s own failure is final: too big again, or the quota used up by then — two calls at most, and the quota\'s own word comes through',
        eq(twice.asked, [90, 1]) && twice.error === 'kassalapp too_large' && eq(await run([tooLarge(), quota()]), { asked: [90, 1], error: 'monthly_quota_exceeded' }))
      check('both asks go through kassal(), which refuses before any fetch while the quota stop holds — so the one-day call is never made in a stopped month',
        /if \(Date\.now\(\) < quotaStopUntil\) throw quotaError\(\)/.test(kassalFn) && kassalFn.indexOf('quotaStopUntil) throw') < kassalFn.indexOf('await fetch(')
        && /const ask = \(days: number\) => kassal\(/.test(fnSrc) && !/fetch\(/.test(fnSrc.slice(fa, fz)))
    }
  }

  console.log('\n10 · The last 90 days in the app: the history where it enters, and what a row may say')
  {
    const NOW = '2026-12-22'
    const checked = `${NOW}T08:00:00.000000Z`
    const hist = (p = {}) => ({ from: '2026-09-24', days: 90, low: { price: 22.9, day: NOW, store: 'ODA_NO' }, high: 26.9, usual: 24.9, ...p })
    const product = (now, history, stores) => ({ ean: '7038010000737', name: 'Milk', stores: stores ?? [{ code: 'ODA_NO', name: 'Oda', price: now, checked }, { code: 'MENY_NO', name: 'Meny', price: now + 2, checked }], history })
    const good = hist()
    check('a history as the function answers it enters whole', eq(G.groceryHistoryOf(good), good))
    check('…anything else is no history: not an object, days that are no real days or out of order, amounts that are none or out of order, a count that fits no window, a chain that is no code',
      [null, undefined, 'x', 5, [], {}, hist({ from: '24.09.2026' }), hist({ from: '2026-02-31' }), hist({ from: '2026-12-23' }), hist({ low: null }), hist({ low: { ...good.low, day: '2026-09-01' } }),
        hist({ low: { ...good.low, price: 0 } }), hist({ low: { ...good.low, price: '22.90' } }), hist({ low: { ...good.low, price: 1e7 } }), hist({ high: 20 }), hist({ usual: 30 }), hist({ usual: 20 }), hist({ high: Infinity }),
        hist({ days: 0 }), hist({ days: 92 }), hist({ days: 3.5 }), hist({ days: '90' }), hist({ low: { ...good.low, store: 'oda' } }), hist({ low: { ...good.low, store: '<img>' } }), hist({ low: { ...good.low, store: 7 } })]
        .every(h => G.groceryHistoryOf(h) === null))
    check('…and nothing but the checked fields comes through', eq(Object.keys(G.groceryHistoryOf({ ...good, html: '<b>x</b>', low: { ...good.low, note: 'x' } })).sort(), ['days', 'from', 'high', 'low', 'usual'])
      && eq(Object.keys(G.groceryHistoryOf({ ...good, low: { ...good.low, note: 'x' } }).low).sort(), ['day', 'price', 'store']))

    const lowest = G.priceStory(product(22.9, good), NOW)
    check('the cheapest chain\'s price now at the window\'s lowest, in a window where the price moved: the lowest in 90 days',
      lowest && lowest.trend === 'lowest' && lowest.days === 90 && lowest.now === 22.9 && lowest.chain === 'Oda' && eq(lowest.low, { price: 22.9, day: NOW, chain: 'Oda' }) && lowest.usual === 24.9 && lowest.high === 26.9, JSON.stringify(lowest))
    check('…its mark: two words, the full meaning for the tooltip, the good-news tone', eq(G.storyMark(lowest), { label: '90-day low', tip: 'The lowest price in 90 days', tone: 'success' }))
    check('…a price now under every day of the history is the lowest too (the history can be a day behind)', G.priceStory(product(21.9, good), NOW).trend === 'lowest')
    check('a price that never moved is no "low": steady, and no mark', (() => { const st = G.priceStory(product(24.9, hist({ low: { price: 24.9, day: NOW, store: 'ODA_NO' }, high: 24.9, usual: 24.9 })), NOW); return st && st.trend === 'steady' && G.storyMark(st) === null })())
    check('…but a flat history with a lower price now is the lowest', G.priceStory(product(23.9, hist({ low: { price: 24.9, day: NOW, store: 'ODA_NO' }, high: 24.9, usual: 24.9 })), NOW).trend === 'lowest')
    const usualH = hist({ low: { price: 80, day: '2026-11-01', store: 'MENY_NO' }, high: 130, usual: 100 })
    const trendAt = now => G.priceStory(product(now, usualH), NOW).trend
    check('cheaper or dearer than usual from 5 %: 95.00 is below and 95.01 is not; 105.00 is above and 104.99 is not', G.TREND_SHARE === 0.05
      && trendAt(95) === 'below' && trendAt(95.01) === 'usual' && trendAt(105) === 'above' && trendAt(104.99) === 'usual' && trendAt(100) === 'usual' && trendAt(80) === 'lowest' && trendAt(140) === 'above')
    check('…their marks: two words each, never the accent — below is good news, above a warning; the usual price has no mark',
      eq(G.storyMark(G.priceStory(product(90, usualH), NOW)), { label: 'Below usual', tip: 'Cheaper than usual over 90 days', tone: 'success' })
      && eq(G.storyMark(G.priceStory(product(110, usualH), NOW)), { label: 'Above usual', tip: 'Dearer than usual over 90 days', tone: 'warn' })
      && G.storyMark(G.priceStory(product(100, usualH), NOW)) === null
      && ['90-day low', 'Below usual', 'Above usual', '14-day low'].every(l => l.split(' ').length <= 2))
    check('the lowest day names its chain only when one of the product\'s chains has that code (Kassalapp\'s name, tidied); otherwise none',
      G.priceStory(product(90, usualH), NOW).low.chain === 'Meny' && G.priceStory(product(90, hist({ ...usualH, low: { ...usualH.low, store: 'KIWI' } })), NOW).low.chain === null)

    check('the mark says how far back the history really goes: from its first day to today, 90 at most', G.priceStory(product(22.9, hist({ from: '2026-11-19', days: 30 })), NOW).days === 34
      && G.storyMark(G.priceStory(product(22.9, hist({ from: '2026-11-19', days: 30 })), NOW)).label === '34-day low'
      && G.priceStory(product(22.9, hist({ from: '2026-09-23' })), NOW).days === 90 && G.priceStory(product(22.9, hist({ from: '2026-09-24' })), NOW).days === 90 && G.priceStory(product(22.9, hist({ from: '2026-09-25' })), NOW).days === 89)
    check('fewer than 14 days with a price say nothing (Kassalapp may have known the product for a week): 13 is none, 14 is a story', G.HISTORY_MIN_DAYS === 14
      && G.priceStory(product(22.9, hist({ from: '2026-12-10', days: 13 })), NOW) === null && G.priceStory(product(22.9, hist({ from: '2026-12-09', days: 14 })), NOW).days === 14)
    check('no story without a history (a product new to Kassalapp, a function deployed before this), or without a current price',
      G.priceStory(product(22.9, null), NOW) === null && G.priceStory(product(22.9, undefined), NOW) === null && G.priceStory(undefined, NOW) === null
      && G.priceStory(product(22.9, good, []), NOW) === null
      && G.priceStory(product(22.9, good, [{ code: 'KIWI', name: 'KIWI', price: 19.9, checked: '2024-03-01T08:00:00Z' }]), NOW) === null)
    check('…the price now is the cheapest CURRENT chain\'s (the 14-day rule): an old cheaper price never makes a low',
      G.priceStory(product(0, good, [{ code: 'KIWI', name: 'KIWI', price: 9.9, checked: '2024-03-01T08:00:00Z' }, { code: 'ODA_NO', name: 'Oda', price: 25.9, checked }]), NOW).now === 25.9)
    check('a history that is not this window\'s is not used: an answer kept past its day, or days after today',
      G.priceStory(product(22.9, hist({ from: '2026-09-22' })), NOW) === null && G.priceStory(product(22.9, good), '2026-12-21') === null
      && G.priceStory(product(22.9, hist({ from: '2026-12-23', low: { ...good.low, day: '2026-12-23' } })), NOW) === null && G.priceStory(product(22.9, good), '') === null)
  }

  console.log('\n11 · One bulk call for the list and for a row\'s sheet')
  {
    const sum = { from: '2026-10-22', days: 2, low: { price: 79.9, day: '2026-10-23', store: 'SPAR_NO' }, high: 79.9, usual: 79.9 }
    const priceRow = (ean, history) => ({ ean, name: `P ${ean}`, stores: [{ code: 'SPAR_NO', name: 'SPAR', price: 79.9, checked: '2026-10-23T07:01:21.000000Z' }], ...(history === undefined ? {} : { history }) })
    answer = (_name, body) => ({ data: { prices: body.eans.map((e, i) => priceRow(e, i === 0 ? sum : i === 1 ? { ...sum, usual: 'x' } : undefined)) }, error: null })
    invoked.length = 0
    const eans = ['7039010019828', '7044610874685', '7038010000737']
    const got = await API.fetchGroceryPrices(eans)
    check('three products are priced, with their 90 days, in ONE call to food-search: mode grocery_prices and the EANs — nothing about days or stores is sent from the app',
      invoked.length === 1 && invoked[0].name === 'food-search' && eq(invoked[0].body, { mode: 'grocery_prices', eans }) && got.length === 3)
    check('…each history is checked where it enters: a good one stays, a bad one is none, and a function deployed before the history gives none (the row shows its price as before)',
      eq(got[0].history, sum) && got[1].history === null && got[2].history === null && got[2].stores.length === 1 && G.priceStory(got[2], '2026-10-23') === null)
    invoked.length = 0
    await API.fetchGroceryPrices(Array.from({ length: 130 }, (_, i) => String(7000000000000 + i)))
    check('…a hundred EANs at most, still one call', invoked.length === 1 && invoked[0].body.eans.length === 100)

    const hookSrc = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/hooks/useGrocery.ts'), 'utf8')
    const eansOf = new Function('quickOpen', 'pickedUpOn', `${transform(hookSrc.slice(hookSrc.indexOf('export function quickPriceEans'), hookSrc.indexOf('/**', hookSrc.indexOf('export function quickPriceEans'))).replace('export ', ''), { transforms: ['typescript'] }).code}\nreturn quickPriceEans`)(M.quickOpen, M.pickedUpOn)
    const list = [
      row({ title: 'Milk', ean: '7038010000737' }), row({ title: 'Stamps' }), row({ title: 'Oats', ean: '7039010019828' }),
      row({ title: 'Bread', ean: '7035620004681', status: 'bought', bought_at: tick(0) }),            // picked up today: still priced
      row({ title: 'Coffee', ean: '7044610874685', status: 'bought', bought_at: tick(3) }),           // picked up earlier: not priced
      row({ title: 'Headphones', ean: '4548736132566', list: 'wishlist' }),                           // a wish: never on the quick list's call
    ]
    const localToday = (() => { const d = new Date(ty, tm - 1, td, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
    check('the products the list prices: every open row\'s, and the rows picked up today — a tick in the shop asks for no new call',
      eq(eansOf(list, localToday).sort(), ['7035620004681', '7038010000737', '7039010019828']), JSON.stringify(eansOf(list, localToday)))
    const view = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/components/QuickListView.tsx'), 'utf8')
    const lines = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/components/quick/QuickPriceLines.tsx'), 'utf8')
    const users = ['src/features/shop/components', 'src/features/shop/hooks', 'src/features/shop/modals', 'src/features/shop/pages', 'src/features/daily', 'src/features/home']
      .flatMap(d => fs.readdirSync(path.join(__dirname, '..', d), { recursive: true }).filter(f => /\.tsx?$/.test(String(f))).map(f => path.join(d, String(f))))
      .filter(f => /useGroceryPrices\(|useQuickPrices\(|fetchGroceryPrices\(/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')))
      .map(f => f.split(path.sep).join('/')).sort()
    check('the list and a row\'s sheet read the same rows through the one hook (the same cache entry, so a sheet opened from the list asks nothing); no other screen prices groceries',
      /const pricesQuery = useQuickPrices\(items, today\)/.test(view) && /const prices = useQuickPrices\(items, today, \{ reader: true \}\)/.test(lines)
      && /const today = useTodayStr\(\)/.test(view) && /const today = useTodayStr\(\)/.test(lines)
      && eq(users, ['src/features/shop/components/QuickListView.tsx', 'src/features/shop/components/quick/QuickPriceLines.tsx', 'src/features/shop/hooks/useGrocery.ts']), users.join(' '))
    check('…the sheet only reads: it never asks a failed read again by opening, and an hour\'s answer is reused by both',
      /\.\.\.\(reader \? \{ retryOnMount: false \} : \{\}\)/.test(hookSrc) && /staleTime: STALE\.hour/.test(hookSrc.slice(hookSrc.indexOf('export function useGroceryPrices'), hookSrc.indexOf('export function quickPriceEans'))))
    const rows = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/components/quick/QuickRows.tsx'), 'utf8')
    check('a row shows at most one mark, after its price chip, and nothing while the prices load or fail',
      (rows.match(/storyMark\(/g) || []).length === 1 && rows.indexOf("price.state === 'error') return null") < rows.indexOf('priceStory(price.price, price.today)')
      && /\{story && mark && \(/.test(rows))
  }

  await wholeFunction()
}

// ── 12 · food-search as a whole ───────────────────────────────────────────────
// The real function (TypeScript stripped, its one import taken out) with stand-ins for Deno, the Supabase client,
// fetch, the clock and the console — the way verify-secret-errors runs the other functions. A stand-in time limit
// fires after a thousandth of its time (30 s → 30 ms), so a call that never answers ends at once; `limits` lists
// what each call asked for. Kassalapp is never called: no test here leaves the machine.
const KASSAL_KEY = 'kassal_TESTKEY_0123456789'
const enc = new TextEncoder()

function loadFunction(fetchImpl, { key = KASSAL_KEY, now = '2026-10-23T12:00:00Z', limit = fetchImpl === hung || fetchImpl === stalled ? 'fires' : 'holds' } = {}) {
  const clock = { at: Date.parse(now) }
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.at) } static now() { return clock.at } }
  const limits = [], logged = [], seen = []
  // A real timer (AbortSignal.timeout's own does not keep Node running while nothing else is pending). It fires
  // early (8 s as 8 ms) only for a stand-in that never answers: for one that does answer it keeps its real length,
  // or a busy machine lets the 8 ms pass before the answer and a check fails by chance (it did, in the PR check).
  const Signal = {
    timeout: ms => {
      limits.push(ms)
      const c = new AbortController()
      const t = setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), limit === 'fires' ? ms / 1000 : ms)
      if (limit !== 'fires') t.unref()
      return c.signal
    },
    any: list => AbortSignal.any(list),
  }
  const said = (...a) => { logged.push(a.join(' ')) }
  const quiet = { log: said, error: said, warn: said, info: said, debug: said }
  const env = { HEVY_USER_ID: 'owner', SUPABASE_URL: 'u', SUPABASE_SERVICE_ROLE_KEY: 'service', KASSALAPP_API_KEY: key }
  const users = { 'owner-jwt': 'owner', 'guest-jwt': 'guest' }
  const createClient = () => ({
    auth: { getUser: async tok => ({ data: { user: users[tok] ? { id: users[tok] } : null }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  })
  const spy = async (url, init = {}) => { seen.push({ url: String(url), init, body: typeof init.body === 'string' ? JSON.parse(init.body) : null }); return fetchImpl(String(url), init, seen.length) }
  let handler
  const Deno = { env: { get: k => env[k] }, serve: f => { handler = f } }
  const code = transform(fnSrc.replace(/^import .*createClient.*$/m, ''), { transforms: ['typescript'] }).code
  const inner = new Function('Deno', 'createClient', 'fetch', 'AbortSignal', 'Date', 'console', `${code}\nreturn { kassal, KASSAL_LIMITS }`)(Deno, createClient, spy, Signal, Clock, quiet)
  const texts = []
  /** One request to the function: its status, its answer as text and as JSON. */
  const ask = async (body, token = 'owner-jwt') => {
    const res = await handler(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }))
    const text = await res.text()
    texts.push(text)
    return { status: res.status, text, json: JSON.parse(text) }
  }
  return { ask, seen, limits, logged, texts, clock, ...inner }
}

/** An answer whose body is handed out piece by piece, only when asked for: `read` counts what was really read. `parts` is a list, or a function of the piece's number (undefined ends the body). */
function streamed(status, parts, headers = {}) {
  const read = { bytes: 0, pieces: 0, cancelled: false, ended: false }
  const body = new ReadableStream({
    pull(c) {
      const part = typeof parts === 'function' ? parts(read.pieces) : parts[read.pieces]
      if (part === undefined) { read.ended = true; c.close(); return }
      const bytes = typeof part === 'string' ? enc.encode(part) : part
      read.pieces++; read.bytes += bytes.byteLength
      c.enqueue(bytes)
    },
    cancel() { read.cancelled = true },
  }, { highWaterMark: 0 })
  return { res: new Response(body, { status, headers }), read }
}
const answered = (status, body, headers) => streamed(status, [typeof body === 'string' ? body : JSON.stringify(body)], headers).res
/** A request that never answers: it ends only when its signal does, the way a real fetch then rejects. */
const hung = (_url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
/** An answer that begins (status and headers) and whose body then stalls; ending the request ends the reading, as a real fetch does. */
const stalled = (_url, init) => {
  const body = new ReadableStream({ start(c) { c.enqueue(enc.encode('{"data":[')); init.signal.addEventListener('abort', () => c.error(init.signal.reason), { once: true }) } })
  return new Response(body, { status: 200 })
}

// What the function answered before 23.12.2026 for a search (Shop's and Food's) and for Food's { ean } — the old
// mapping, kept here to compare with.
const before = (() => {
  const num = v => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(n) ? n : null }
  const groceryHit = item => {
    const store = item.store ?? {}
    const price = typeof item.current_price === 'object' && item.current_price !== null ? num(item.current_price.price) : num(item.current_price)
    return { ean: String(item.ean ?? '').replace(/\D/g, ''), name: String(item.name ?? '').trim(), brand: item.brand ?? null, image: item.image ?? null, price, store: store.name ?? null }
  }
  const toNum = v => {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10) / 10 : null
    if (typeof v === 'string') { const n = Number(v.replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 10) / 10 : null }
    return null
  }
  const pick = (nutrition, codes, subs, exclude = []) => {
    if (!Array.isArray(nutrition)) return null
    let row = nutrition.find(n => codes.includes(String(n?.code ?? '').toLowerCase()))
    if (!row) row = nutrition.find(n => { const label = String(n?.display_name ?? n?.code ?? '').toLowerCase(); return subs.some(x => label.includes(x)) && !exclude.some(x => label.includes(x)) })
    return row ? toNum(row.amount) : null
  }
  const energyKcal = nutrition => {
    if (!Array.isArray(nutrition)) return null
    const kcal = nutrition.find(n => String(n?.code ?? '').toLowerCase() === 'energi_kcal' || /kcal/i.test(String(n?.unit ?? '')))
    if (kcal) return toNum(kcal.amount)
    const kj = nutrition.find(n => String(n?.code ?? '').toLowerCase() === 'energi_kj' || /kj/i.test(String(n?.unit ?? '')))
    const v = kj ? toNum(kj.amount) : null
    return v == null ? null : Math.round((v / 4.184) * 10) / 10
  }
  const normalize = item => {
    const nutr = item.nutrition
    return {
      code: String(item.ean ?? item.gtin ?? '') || '', name: String(item.name ?? '').trim(), brand: item.brand ?? item.vendor ?? null,
      calories: energyKcal(nutr), protein_g: pick(nutr, ['protein'], ['protein']), carbs_g: pick(nutr, ['karbohydrater'], ['karbohydr', 'carbohydr']),
      fat_g: pick(nutr, ['fett_totalt'], ['fett', 'fat'], ['mettet', 'umettet', 'saturat']), sugar_g: pick(nutr, ['sukkerarter'], ['sukker', 'sugar']),
      fiber_g: pick(nutr, ['kostfiber', 'fiber'], ['fiber', 'kostfiber']), serving_label: null, serving_grams: null, image_url: item.image ?? null, source: 'kassalapp',
    }
  }
  return {
    grocerySearch: j => ({ products: (Array.isArray(j.data) ? j.data : []).map(groceryHit).filter(p => p.name && p.ean) }),
    foodSearch: j => ({ products: (Array.isArray(j.data) ? j.data : (j.data ? [j.data] : [])).map(normalize).filter(p => p.name) }),
    foodEan: j => {
      const data = j.data ?? {}
      const first = (Array.isArray(data.products) ? data.products : [])[0] ?? data
      const product = normalize({ ...first, ean: data.ean ?? first.ean, nutrition: data.nutrition ?? first.nutrition })
      return { products: product.name ? [product] : [] }
    },
  }
})()

async function wholeFunction() {
  const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kassalapp', name), 'utf8'))
  const searchExample = fixture('products-search-example.json'), bulkExample = fixture('prices-bulk-example.json')
  /** Kassalapp's own example for whatever is asked: the search's, the barcode's, the bulk prices'. */
  const kassalapp = url => answered(200, url.includes('prices-bulk') ? bulkExample : url.includes('/products/ean/') ? example : searchExample)
  const EAN = '7039010019828'
  // Every way into the function, with the list its answer carries and the limits its call must name.
  const WAYS = [
    { name: 'grocery_search', body: { mode: 'grocery_search', search: 'pepsi max' }, list: 'products', ms: 8000, bytes: 1_000_000 },
    { name: 'grocery_ean', body: { mode: 'grocery_ean', ean: EAN }, list: 'products', ms: 8000, bytes: 2_000_000 },
    { name: 'grocery_prices', body: { mode: 'grocery_prices', eans: [EAN, '7044610874685'] }, list: 'prices', ms: 30000, bytes: 8_000_000 },
    { name: 'Food\'s search', body: { search: 'pepsi max' }, list: 'products', ms: 8000, bytes: 1_000_000 },
    { name: 'Food\'s { ean }', body: { ean: EAN }, list: 'products', ms: 8000, bytes: 2_000_000 },
  ]
  const way = name => WAYS.find(w => w.name === name)
  const everyText = [], everyLog = [], everyCall = []
  const load = (fetchImpl, opts) => { const f = loadFunction(fetchImpl, opts); everyText.push(f.texts); everyLog.push(f.logged); everyCall.push(f.seen); return f }
  const failedAs = (r, w, words) => r.status === 200 && r.json.error === words && eq(r.json[w.list], [])

  console.log('\n12 · food-search as a whole: Kassalapp\'s own examples are answered exactly as before (kassal.app/api — the search example read 23.12.2026; no live sample)')
  {
    check('the search example has the documented shape: ten rows with a name, an EAN as text or null, a number for a price, a store object, nutrition rows of { code, display_name, amount, unit }',
      searchExample.data.length === 10 && searchExample.data.every(r => typeof r.name === 'string' && (r.ean === null || /^\d{8,14}$/.test(r.ean)) && typeof r.current_price === 'number' && typeof r.store?.name === 'string'
        && Array.isArray(r.nutrition) && r.nutrition.every(n => eq(Object.keys(n).sort(), ['amount', 'code', 'display_name', 'unit']) && typeof n.amount === 'number'))
      && searchExample.data.some(r => r.ean === null) && searchExample.data.some(r => r.nutrition.length === 0))
    const f = load(kassalapp)
    const got = {}
    for (const w of WAYS) got[w.name] = await f.ask(w.body)
    check('grocery_search: the answer is byte for byte the old mapping\'s (nine hits — the row without an EAN left out, as before)',
      got.grocery_search.text === JSON.stringify(before.grocerySearch(searchExample)) && got.grocery_search.json.products.length === 9, got.grocery_search.text.slice(0, 300))
    check('…and the app takes every hit whole: the function sends exactly what the app keeps', got.grocery_search.json.products.every(p => eq(G.groceryHitOf(p), p)))
    check('Food\'s search: byte for byte the old mapping\'s (ten products, per 100 g; the one without an EAN keeps an empty code, the one without nutrition has no figures)',
      got['Food\'s search'].text === JSON.stringify(before.foodSearch(searchExample)) && got['Food\'s search'].json.products.length === 10
      && got['Food\'s search'].json.products[1].code === '' && got['Food\'s search'].json.products[3].calories === null, got['Food\'s search'].text.slice(0, 300))
    check('Food\'s { ean }: byte for byte the old mapping\'s (the first chain row\'s product, the EAN and the nutrition of the answer: 233 kcal, 11 g protein)',
      got['Food\'s { ean }'].text === JSON.stringify(before.foodEan(example)) && got['Food\'s { ean }'].json.products[0].calories === 233 && got['Food\'s { ean }'].json.products[0].protein_g === 11, got['Food\'s { ean }'].text)
    check('grocery_ean: the one hit it answered before (its mapping is the <grocery-ean> block of §5)',
      got.grocery_ean.text === JSON.stringify({ mode: 'grocery_ean', products: [{ ean: EAN, name: 'Grandiosa Pizza Pepperoni 500g Stabburet', brand: 'Grandiosa', image: 'https://res.cloudinary.com/norgesgruppen/image/upload/v1642055086/Product/7039010019828.jpg', price: 69.9, store: 'SPAR' }] }), got.grocery_ean.text)
    const pizzaHistory = { from: '2026-10-22', days: 2, low: { price: 79.9, day: '2026-10-23', store: 'SPAR_NO' }, high: 79.9, usual: 79.9 }
    const pepsiHistory = { from: '2026-10-22', days: 2, low: { price: 41.9, day: '2026-10-23', store: 'JOKER_NO' }, high: 41.9, usual: 41.9 }
    check('grocery_prices: the prices and the history it answered before (§6c\'s rows), in one call with 90 days',
      got.grocery_prices.text === JSON.stringify({ prices: [
        { ean: EAN, name: 'Grandiosa Pizza Pepperoni 500g', stores: [{ code: 'JOKER_NO', name: 'Joker', price: 89.9, checked: '2026-10-23T07:00:40.000000Z' }, { code: 'SPAR_NO', name: 'SPAR', price: 79.9, checked: '2026-10-23T07:01:21.000000Z' }], history: pizzaHistory },
        { ean: '7044610874685', name: 'Pepsi Max 1,5l flaske', stores: [{ code: 'JOKER_NO', name: 'Joker', price: 41.9, checked: '2026-10-23T07:00:20.000000Z' }, { code: 'SPAR_NO', name: 'SPAR', price: 43.9, checked: '2026-10-23T07:00:58.000000Z' }], history: pepsiHistory },
      ] }) && eq(f.seen[2].body, { eans: [EAN, '7044610874685'], days: 90, aggregation: 'min' }), got.grocery_prices.text.slice(0, 300))
    check('one call to Kassalapp per request, at the addresses it asked before',
      eq(f.seen.map(c => `${c.init.method ?? 'GET'} ${c.url}`), [
        'GET https://kassal.app/api/v1/products?search=pepsi%20max&size=12&unique=true&exclude_without_ean=true', `GET https://kassal.app/api/v1/products/ean/${EAN}`,
        'POST https://kassal.app/api/v1/products/prices-bulk', 'GET https://kassal.app/api/v1/products?search=pepsi%20max&size=20', `GET https://kassal.app/api/v1/products/ean/${EAN}`]), f.seen.map(c => c.url).join(' '))
    check('…each within its mode\'s limits: 8 s for a search or a barcode, 30 s for the bulk prices; 1 MB for a search, 2 MB for a barcode, 8 MB for the bulk prices',
      eq(f.limits, WAYS.map(w => w.ms)) && eq(f.KASSAL_LIMITS, { search: { bytes: 1_000_000, ms: 8000 }, ean: { bytes: 2_000_000, ms: 8000 }, bulk: { bytes: 8_000_000, ms: 30000 } }), JSON.stringify(f.limits))
    check('…the key only as a Bearer header, never in an address, and every request carries the time limit\'s signal',
      f.seen.every(c => c.init.headers.Authorization === `Bearer ${KASSAL_KEY}` && !c.url.includes(KASSAL_KEY) && c.init.signal instanceof AbortSignal))

    // A well-formed answer in the other shapes Kassalapp documents: a price as text or null, no brand, no picture, no store, the spec's list for `store`.
    const [first] = searchExample.data
    const shapes = { data: [
      { ...first, current_price: '89.90' }, { ...first, ean: '7044618874688', current_price: null, brand: null, image: null, store: null },
      { ...first, ean: '7044618874689', current_price: { price: 89.9, unit_price: 14.98, date: '2023-09-06T00:56:48.000000Z' }, store: [first.store] }, { ...first, ean: '7044618874690', vendor: null, brand: null, nutrition: [] },
    ] }
    const fs2 = load(url => answered(200, url.includes('/products/ean/') ? { data: { ean: EAN, products: [{ ...example.data.products[0], brand: null }], nutrition: [{ code: 'energi_kj', display_name: 'Energi', amount: 975, unit: 'kj' }, { code: 'fett_totalt', display_name: 'Fett', amount: '8,3', unit: 'g' }] } } : shapes))
    const s1 = await fs2.ask(way('grocery_search').body), s2 = await fs2.ask(way('Food\'s search').body), s3 = await fs2.ask(way('Food\'s { ean }').body)
    check('…and so are the other documented shapes: a price as text ("89.90"), as null or as an object, no brand, picture or store, the spec\'s list for a store, no nutrition, a kJ-only energy row, a figure written "8,3"',
      s1.text === JSON.stringify(before.grocerySearch(shapes)) && s2.text === JSON.stringify(before.foodSearch(shapes)) && s3.json.products[0].calories === 233 && s3.json.products[0].fat_g === 8.3 && s3.json.products[0].brand === 'Orkla foods norge as'
      && s3.text === JSON.stringify(before.foodEan({ data: { ean: EAN, products: [{ ...example.data.products[0], brand: null }], nutrition: [{ code: 'energi_kj', display_name: 'Energi', amount: 975, unit: 'kj' }, { code: 'fett_totalt', display_name: 'Fett', amount: '8,3', unit: 'g' }] } })), [s1.text.slice(0, 200), s3.text].join(' | '))
    check('an answer with nothing in it is an empty list, not a failure, in every mode', await (async () => {
      const fe = load(() => answered(200, {}))
      for (const w of WAYS) { const r = await fe.ask(w.body); if (r.status !== 200 || r.json.error !== undefined || !eq(r.json[w.list], [])) return false }
      return true
    })())
  }

  console.log('\n12b · food-search: a call that does not answer ends at its time limit, in the function\'s own words')
  {
    for (const [label, impl] of [['never answers', hung], ['begins to answer and then stalls', stalled]]) {
      const f = load(impl)
      const out = []
      for (const w of WAYS) out.push(await f.ask(w.body))
      check(`a request that ${label}: every mode answers its empty list with "kassalapp timeout" — never the runtime's error`,
        WAYS.every((w, i) => failedAs(out[i], w, 'kassalapp timeout')) && out.every(r => !/timed out|TimeoutError|abort/i.test(r.text)), out.map(r => r.text).join(' '))
      check(`…after its own limit (8 s, 8 s, 30 s, 8 s, 8 s), and a 90-day call that ran out of time is NOT asked again with one day: one call each (${label})`,
        eq(f.limits, WAYS.map(w => w.ms)) && f.seen.length === WAYS.length && f.seen.every(c => c.init.signal.aborted) && eq(f.seen[2].body.days, 90), `${JSON.stringify(f.limits)} ${f.seen.length}`)
    }
    {
      // The app's own words, end to end: groceryApi and Food's kassalappApi against the real function.
      const f = load(hung)
      answer = async (_name, body) => ({ data: (await f.ask(body)).json, error: null })
      const said = p => p.then(v => ({ value: v }), e => ({ error: e.message }))
      const a1 = await said(API.searchGroceries('pepsi max')), a2 = await said(API.lookUpGroceryEan(EAN)), a3 = await said(API.fetchGroceryPrices([EAN]))
      const a4 = await said(require('../src/features/recipes/api/kassalappApi').searchBrandedFoods('pepsi max'))
      const NO_ANSWER = 'Kassalapp did not answer — try again in a moment.'
      check('the owner reads "Kassalapp did not answer — try again in a moment." in Find a price, at a scan, for the chain prices and in Food\'s search (which still goes on with Open Food Facts; never a silent empty list)',
        a1.error === NO_ANSWER && a2.error === NO_ANSWER && a3.error === NO_ANSWER && a4.error === NO_ANSWER && f.seen.length === 4 && Q.quotaStoppedUntil() === null, JSON.stringify([a1, a2, a3, a4]))
      answer = () => ({ data: null, error: null })
    }
    {
      // A signal a caller passes is kept, beside the limit (no caller passes one today). The limit holds here, so
      // it is the caller's signal that ends the call, whatever the machine's pace.
      const f = load(hung, { limit: 'holds' })
      const mine = new AbortController()
      const pending = f.kassal('/products?search=melk', KASSAL_KEY, { bytes: 1000, ms: 8000 }, { signal: mine.signal }).then(() => null, e => e.message)
      await new Promise(r => setTimeout(r, 2))
      const sent = f.seen[0].init.signal
      mine.abort()
      const cancelled = await pending
      const late = await load(hung).kassal('/products?search=melk', KASSAL_KEY, { bytes: 1000, ms: 8000 }, { signal: new AbortController().signal }).then(() => null, e => e.message)
      check('kassal() keeps a signal the caller passes beside its own limit: the caller\'s ends the call at once ("kassalapp unreachable"), and the limit still holds ("kassalapp timeout")',
        sent !== mine.signal && sent.aborted && cancelled === 'kassalapp unreachable' && late === 'kassalapp timeout', [cancelled, late].join(' '))
    }
    for (const [label, impl] of [
      ['a failed request, whose error quotes the address and the key as Deno\'s does', async (url, init) => { throw new TypeError(`error sending request for url (${url}): client error (Connect) ${init.headers.Authorization}`) }],
      ['a connection lost while the answer is read', () => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('{"data":[')); c.error(new TypeError(`connection reset by kassal.app ${KASSAL_KEY}`)) } }), { status: 200 })],
      ['something thrown that is no error', async () => { throw 'boom' }],
    ]) {
      const f = load(impl)
      const out = []
      for (const w of WAYS) out.push(await f.ask(w.body))
      check(`${label}: "kassalapp unreachable" in every mode — nothing of the error's own text, the address or the key`,
        WAYS.every((w, i) => failedAs(out[i], w, 'kassalapp unreachable')) && out.every(r => !/kassal\.app|sending request|reset|boom|Bearer/.test(r.text) && !r.text.includes(KASSAL_KEY)) && f.seen.length === WAYS.length, out[0].text)
    }
    {
      const f = load(url => answered(url.includes('/products/ean/') ? 404 : 500, '<html>Server Error SECRET-MARKER</html>'))
      const out = []
      for (const w of WAYS) out.push(await f.ask(w.body))
      check('another status keeps its words (kassalapp 500); an unknown barcode (404) is still "no product" for a scan and "kassalapp 404" for Food — the answer\'s own text is never passed on',
        failedAs(out[0], WAYS[0], 'kassalapp 500') && eq(out[1].json, { mode: 'grocery_ean', products: [] }) && failedAs(out[2], WAYS[2], 'kassalapp 500') && failedAs(out[3], WAYS[3], 'kassalapp 500') && failedAs(out[4], WAYS[4], 'kassalapp 404')
        && out.every(r => !/SECRET-MARKER|html/.test(r.text)), out.map(r => r.text).join(' '))
    }
  }

  console.log('\n12c · food-search: every answer is read up to its mode\'s size, then given up')
  {
    const PIECE = 65536
    /** A body of exactly `size` bytes that is JSON when `valid`: an empty data list, padded with spaces. */
    const sized = (size, valid = true) => {
      const head = enc.encode(valid ? '{"data":[]}' : '{"data":[')
      return streamed(200, i => { const from = i * PIECE; if (from >= size) return undefined; const piece = new Uint8Array(Math.min(PIECE, size - from)).fill(32); if (i === 0) piece.set(head); return piece })
    }
    for (const w of WAYS.filter(x => x.name !== 'grocery_prices')) {
      let big
      const f = load(() => (big = sized(w.bytes + 1, false)).res)
      const r = await f.ask(w.body)
      check(`${w.name}: an answer one byte over its ${w.bytes / 1_000_000} MB is "kassalapp too_large" — the reading stops there and the rest is dropped`,
        failedAs(r, w, 'kassalapp too_large') && big.read.cancelled && !big.read.ended && big.read.bytes <= w.bytes + PIECE && f.seen.length === 1, `${r.text} read ${big.read.bytes}`)
      let fits
      const r2 = await load(() => (fits = sized(w.bytes)).res).ask(w.body)
      check(`…and one of exactly that size is still read whole (${w.name})`, r2.status === 200 && r2.json.error === undefined && eq(r2.json[w.list], []) && fits.read.bytes === w.bytes && fits.read.ended, r2.text)
    }
    {
      // The bulk prices, end to end: the 90-day answer over 8 MB, then the one-day call (§9b has the rule itself).
      const w = way('grocery_prices')
      let big
      const f = load((_url, _init, n) => (n === 1 ? (big = sized(w.bytes + 1, false)).res : answered(200, bulkExample)))
      const r = await f.ask(w.body)
      check('grocery_prices: a 90-day answer over 8 MB is given up and asked once more with one day — the prices come without a history, each ask with its own 30 s',
        r.status === 200 && r.json.error === undefined && r.json.prices.length === 2 && r.json.prices.every(p => p.history === null && p.stores.length === 2) && big.read.cancelled
        && eq(f.seen.map(c => c.body.days), [90, 1]) && eq(f.limits, [30000, 30000]), r.text.slice(0, 200))
      const twice = await load(() => sized(w.bytes + 1, false).res).ask(w.body)
      check('…and a one-day answer that is too big as well is final: "kassalapp too_large"', failedAs(twice, w, 'kassalapp too_large'))
    }
    for (const [label, body] of [['a web page', '<html><body>Maintenance SECRET-MARKER</body></html>'], ['JSON cut short', '{"data":[{"name":"SECRET-MARKER"'], ['a list', '[{"name":"SECRET-MARKER"}]'], ['null', 'null'], ['a text', '"SECRET-MARKER"'], ['a number', '5'], ['nothing', '']]) {
      const f = load(() => answered(200, body))
      const out = []
      for (const w of WAYS) out.push(await f.ask(w.body))
      check(`an answer that is no JSON object (${label}) is "kassalapp bad_answer" in every mode — never the parser's words, which can quote the answer`,
        WAYS.every((w, i) => failedAs(out[i], w, 'kassalapp bad_answer')) && out.every(r => !/SECRET-MARKER|Unexpected|JSON|html/.test(r.text)) && f.seen.length === WAYS.length, out[0].text)
    }
  }

  console.log('\n12d · food-search: a 429\'s body is read only as far as the quota test can use it')
  {
    const CODE = 'monthly_quota_exceeded'
    for (const w of WAYS) {
      // A body of 40 MB, in 4 kB pieces: before 23.12.2026 it was read whole before its length was looked at.
      let huge
      const f = load((_url, _init, n) => (n === 1 ? (huge = streamed(429, i => (i < 10000 ? enc.encode(`{"error":"${CODE}",`.padEnd(4096, ' ')) : undefined), { 'retry-after': '30' })).res : kassalapp(_url)))
      const r = await f.ask(w.body)
      const next = await f.ask(w.body)
      check(`${w.name}: a 429 with a body of 40 MB is read for 12 000 bytes at the most, then dropped — "kassalapp 429" (busy), no stop, and the next call asks again`,
        failedAs(r, w, 'kassalapp 429') && huge.read.cancelled && !huge.read.ended && huge.read.bytes > 12000 && huge.read.bytes <= 12000 + 4096 && next.json.error === undefined && f.seen.length === 2, `${r.text} read ${huge.read.bytes}`)
    }
    {
      // The decision itself is what it was: the same bodies count, and do not count, as before the read was bounded.
      const euro = '\u20ac'
      const cases = [
        ['the code as a value', { error: CODE }, true], ['the code beside 3 900 three-byte characters (11.7 kB, under 4 000 characters)', { error: CODE, pad: euro.repeat(3900) }, true],
        ['the code in a body over 4 000 characters', { error: CODE, pad: 'x'.repeat(4000) }, false], ['the code in a body over 12 000 bytes', { error: CODE, pad: euro.repeat(4000) }, false],
        ['no code (a busy minute)', { message: 'Too Many Attempts.' }, false], ['the code inside a longer text', { message: `No results for "${CODE}"` }, false],
      ]
      const results = []
      for (const [, body, quota] of cases) {
        const f = load((_url, _init, n) => (n === 1 ? answered(429, body, { 'retry-after': '30' }) : kassalapp(_url)))
        const r = await f.ask(way('grocery_search').body), next = await f.ask(way('grocery_search').body)
        results.push(quota ? r.json.error === CODE && next.json.error === CODE && f.seen.length === 1 : r.json.error === 'kassalapp 429' && next.json.error === undefined && f.seen.length === 2)
      }
      check(`the quota is concluded exactly as before: ${cases.map(c => `${c[0]} ${c[2] ? 'counts' : 'does not'}`).join('; ')}`, results.every(Boolean), JSON.stringify(results))
    }
    {
      // A month whose quota is used up: one refused call, then every way in answers the code without asking — for six hours.
      const f = load((_url, _init, n) => (n === 1 || n === 2 ? answered(429, { error: CODE }) : kassalapp(_url)))
      const first = await f.ask(way('grocery_ean').body)
      const out = []
      for (const w of WAYS) out.push(await f.ask(w.body))
      check('a quota-stopped month: after the one refused call every mode answers "monthly_quota_exceeded" with its empty list and asks Kassalapp nothing',
        first.json.error === CODE && WAYS.every((w, i) => failedAs(out[i], w, CODE)) && f.seen.length === 1 && f.limits.length === 1, out.map(r => r.text).join(' '))
      f.clock.at += 6 * 3_600_000
      const again = await f.ask(way('grocery_prices').body)
      check('…the bulk prices included, with no one-day call while it holds; six hours on Kassalapp is asked once more, and a second refusal is again the code and one call',
        again.json.error === CODE && f.seen.length === 2 && eq(f.seen[1].body.days, 90), again.text)
    }
  }

  console.log('\n12e · food-search: every row and field of the search\'s hits and Food\'s products is checked where it enters')
  {
    const [good] = searchExample.data
    const hitOf = p => ({ ean: '7044618874687', name: 'Pepsi Max 1,5lx4 flaske', brand: 'Pepsi', image: 'https://bilder.ngdata.no/7044618874687/kmh/large.jpg', price: 89.9, store: 'SPAR', ...p })
    const hostile = { data: [
      null, 'x', 5, [good], good,
      { ...good, ean: '7044618874688', name: 'n'.repeat(900), brand: { x: 1 }, image: 'javascript:alert(1)', current_price: -5, store: { name: 42 } },
      { ...good, ean: '7044618874689', brand: `  ${'b'.repeat(900)}`, image: 'http://192.168.1.1/a.png', current_price: '1e309', store: { name: 's'.repeat(500) } },
      { ...good, ean: '7044618874690', image: 'http://bilder.ngdata.no/1/a.jpg', current_price: 1e7, store: 'SPAR' },
      { ...good, ean: '7044618874691', image: `https://x.example/${'a'.repeat(2048)}`, current_price: { price: '72,90' }, store: [{ name: 'Meny' }] },
      { ...good, ean: 7044618874692 }, { ...good, ean: '70446 18874-693' },
      { ...good, ean: '123' }, { ...good, ean: '1'.repeat(15) }, { ...good, ean: { a: 1 } }, { ...good, ean: ['7044618874694'] }, { ...good, ean: true }, { ...good, name: 7 }, { ...good, name: '   ' }, { ...good, name: { text: 'x' } },
    ] }
    const f = load(() => answered(200, hostile))
    const r = await f.ask(way('grocery_search').body)
    check('grocery_search: a row that is no object (null, a text, a number, a list) is skipped, never an error; the good row beside them comes through',
      r.status === 200 && r.json.error === undefined && eq(r.json.products[0], hitOf({})) && r.json.products.length === 7, r.text.slice(0, 400))
    check('…its text is capped (a name and a brand 300 characters, a store 100) and only text counts; a price only from 0 up to below 10 000 000 (a number, or digits as text); a picture only as a web link on a public host, made https',
      eq(r.json.products.slice(1, 5), [
        hitOf({ ean: '7044618874688', name: 'n'.repeat(300), brand: null, image: null, price: null, store: null }),
        hitOf({ ean: '7044618874689', brand: 'b'.repeat(300), image: null, price: null, store: 's'.repeat(100) }),
        hitOf({ ean: '7044618874690', image: 'https://bilder.ngdata.no/1/a.jpg', price: null, store: null }),
        hitOf({ ean: '7044618874691', image: null, price: 72.9, store: null }),
      ]), JSON.stringify(r.json.products.slice(1, 5)).slice(0, 600))
    check('…an EAN is read as its digits, as before (a number, or text with spaces), and a hit is passed on only with 8–14 of them and a name — what the app keeps (groceryHitOf) is exactly what it gets',
      eq(r.json.products.slice(5).map(p => p.ean), ['7044618874692', '7044618874693']) && r.json.products.every(p => eq(G.groceryHitOf(p), p)))
    const many = await load(() => answered(200, { data: Array.from({ length: 150 }, () => good) })).ask(way('grocery_search').body)
    check('…and at most 100 rows of a search are read (a page of Kassalapp\'s search holds no more)', many.json.products.length === 100)

    const nutrition = rows => ({ ...good, nutrition: rows })
    const foodOf = p => ({ code: '7044618874687', name: 'Pepsi Max 1,5lx4 flaske', brand: 'Pepsi', calories: 0.3, protein_g: 0, carbs_g: 0, fat_g: 0, sugar_g: 0, fiber_g: null, serving_label: null, serving_grams: null, image_url: 'https://bilder.ngdata.no/7044618874687/kmh/large.jpg', source: 'kassalapp', ...p })
    const none = { calories: null, protein_g: null, carbs_g: null, fat_g: null, sugar_g: null, fiber_g: null }
    const hostileFood = { data: [
      null, 'x', 5, [good], good,
      { ...good, ean: 'ABC<script>', name: 'n'.repeat(900), brand: 7, image: 'data:image/png;base64,AAAA' },
      { ...good, ean: 7044618874687, brand: null, vendor: `  ${'v'.repeat(900)}`, image: 'http://192.168.1.1/a.png' },
      nutrition([null, 'x', 7, [{ code: 'protein', amount: 5 }], { code: 'energi_kcal', amount: 2000 }, { code: 'protein', amount: -1 }, { code: 'karbohydrater', amount: '1e3' }, { code: 'fett_totalt', amount: 100 }, { code: 'sukkerarter', amount: '12,56' }, { code: 'kostfiber', amount: 1e308 }]),
      nutrition([{ code: 'energi_kcal', amount: 950 }, { code: 'protein', amount: 100.01 }, { code: 'karbohydrater', amount: { x: 1 } }, { code: 'fett_totalt', amount: '' }, { code: 'sukkerarter', amount: ' 3.14 ' }, { code: 'kostfiber', amount: 0 }]),
      nutrition([{ code: 'energi_kj', amount: 975, unit: 'kj' }]), nutrition([{ code: 'energi_kj', amount: 5000, unit: 'kj' }]), nutrition([{ code: 'x'.repeat(5000), display_name: { a: 1 }, amount: 5, unit: ['kcal'] }]),
      nutrition([...Array.from({ length: 60 }, () => ({ code: 'salt', amount: 1 })), { code: 'protein', amount: 20 }]), nutrition('rows'), nutrition({ 0: { code: 'protein', amount: 20 } }),
      { ...good, name: 7 }, { ...good, name: '  ' },
    ] }
    const rf = await load(() => answered(200, hostileFood)).ask(way('Food\'s search').body)
    check('Food\'s search: a row that is no object is skipped, never an error; the good row comes through as before',
      rf.status === 200 && rf.json.error === undefined && eq(rf.json.products[0], foodOf({})) && rf.json.products.length === 11, rf.text.slice(0, 400))
    check('…the code only as an EAN of 8–14 digits of text (else empty — Food saves it with the food), the name and brand as short text (the vendor when there is no brand), the picture only as a web link on a public host',
      eq(rf.json.products.slice(1, 3), [foodOf({ code: '', name: 'n'.repeat(300), brand: null, image_url: null }), foodOf({ code: '', brand: 'v'.repeat(300), image_url: null })]), JSON.stringify(rf.json.products.slice(1, 3)).slice(0, 500))
    check('…each per-100 g figure only as an amount a food can hold — 0 to 950 kcal, 0 to 100 g, a number or digits as text — else none (the owner fills it in); a nutrition row that is no object is skipped',
      eq(rf.json.products.slice(3, 5), [foodOf({ ...none, fat_g: 100, sugar_g: 12.6 }), foodOf({ ...none, calories: 950, sugar_g: 3.1, fiber_g: 0 })]), JSON.stringify(rf.json.products.slice(3, 5)))
    check('…a kJ-only row is turned into kcal as before (975 kJ → 233), not when it is more than a food can hold; a row whose code, name or unit is no text matches nothing',
      eq(rf.json.products.slice(5, 8), [foodOf({ ...none, calories: 233 }), foodOf(none), foodOf(none)]), JSON.stringify(rf.json.products.slice(5, 8)))
    check('…and at most 60 nutrition rows a product and 100 products are read; nutrition that is no list is none',
      eq(rf.json.products.slice(8, 11), [foodOf(none), foodOf(none), foodOf(none)])
      && (await load(() => answered(200, { data: Array.from({ length: 150 }, () => good) })).ask(way('Food\'s search').body)).json.products.length === 100)

    const eanAnswer = data => load(() => answered(200, { data }))
    const odd = []
    for (const data of [null, 'x', 5, [], { products: 'x' }, { products: [null, 'x'] }, { products: [{ name: 7 }] }, { ean: EAN, products: [] }]) {
      const fo = eanAnswer(data)
      odd.push(await fo.ask(way('Food\'s { ean }').body), await fo.ask(way('grocery_ean').body))
    }
    check('a barcode\'s answer that holds no product row (no object, no list, rows that are no objects, a name that is no text) is "no product" for Food and for a scan — never an error',
      odd.every(o => o.status === 200 && o.json.error === undefined && eq(o.json.products, [])), odd.map(o => o.text).join(' '))
    const fe = await eanAnswer({ ean: `${EAN}<script>`, products: [{ name: 'Pizza', brand: ['x'], vendor: 'Orkla', image: 'javascript:alert(1)' }], nutrition: [{ code: 'energi_kcal', amount: 233 }, { code: 'protein', amount: 1e9 }] }).ask(way('Food\'s { ean }').body)
    check('Food\'s { ean }: the same checks — an EAN that is not 8–14 digits is an empty code, a brand that is no text is none, a javascript: picture is none, a figure out of range is none',
      eq(fe.json.products, [foodOf({ ...none, code: '', name: 'Pizza', brand: null, calories: 233, image_url: null })]), fe.text)
    const listed = Array.from({ length: 150 }, (_, i) => ({ name: i < 100 ? 'Old listing' : 'Newest listing', current_price: { price: 10, date: i < 100 ? '2026-01-01T00:00:00Z' : '2026-12-01T00:00:00Z' } }))
    const fl = await eanAnswer({ ean: EAN, products: listed }).ask(way('grocery_ean').body)
    check('grocery_ean: at most 100 product rows of a barcode\'s answer are read (one per chain listing): a newer price past them is not seen', fl.json.products.length === 1 && fl.json.products[0].name === 'Old listing', fl.text)
  }

  console.log('\n12f · food-search: who may ask, the key, and nothing written to the log')
  {
    const f = load(kassalapp)
    const none = await f.ask(way('grocery_search').body, null), stranger = await f.ask(way('grocery_search').body, 'nobody-jwt'), guest = await f.ask(way('grocery_search').body, 'guest-jwt')
    check('the caller is checked before anything else, as before: no sign-in or an unknown one is 401, a signed-in account that is not the app\'s is 403 — and Kassalapp is not asked',
      none.status === 401 && stranger.status === 401 && guest.status === 403 && eq(guest.json, { error: 'forbidden' }) && f.seen.length === 0)
    const fk = load(kassalapp, { key: '' })
    const out = []
    for (const w of WAYS) out.push(await fk.ask(w.body))
    check('without the key nothing is asked: the Shop modes say not_configured, Food\'s an empty list with its note (as before)',
      fk.seen.length === 0 && [0, 1, 2].every(i => out[i].json.error === 'not_configured') && eq(out[3].json, { products: [], note: 'KASSALAPP_API_KEY not set' }) && eq(out[4].json, { products: [], note: 'KASSALAPP_API_KEY not set' }))
    const bad = await f.ask({ mode: 'grocery_ean', ean: '7039010019828/../x' })
    check('…and a barcode that is not 8–14 digits is still refused (400 bad_ean) before any call', bad.status === 400 && bad.json.error === 'bad_ean' && f.seen.length === 0)
    const calls = everyCall.flat()
    check(`in all of §12 (${calls.length} stand-in calls): the key went out only as the Bearer header, no answer of the function holds it, and the function wrote nothing to the log`,
      calls.length > 100 && calls.every(c => c.url.startsWith('https://kassal.app/api/v1/products') && c.init.headers.Authorization === `Bearer ${KASSAL_KEY}` && !c.url.includes(KASSAL_KEY))
      && everyText.flat().every(t => !t.includes(KASSAL_KEY)) && everyLog.flat().length === 0 && !/\bconsole\./.test(fnSrc), everyLog.flat().slice(0, 3).join(' | '))
    check('every failure the function can answer is one of its own words: errorWords lets through "kassalapp <word>" and the quota\'s code, and makes anything else "kassalapp failed"',
      /const errorWords = \(e: unknown\): string => ownWords\(e\) \?\? 'kassalapp failed'/.test(fnSrc) && /return said === QUOTA_CODE \|\| \/\^kassalapp \[a-z0-9_\]\{1,20\}\$\/\.test\(said\) \? said : null/.test(fnSrc)
      && !/String\(\(e as Error\)\.message/.test(fnSrc) && everyText.flat().map(t => JSON.parse(t).error).filter(e => e !== undefined).every(e => /^(kassalapp ([0-9]{3}|too_large|bad_answer|timeout|unreachable)|monthly_quota_exceeded|not_configured|bad_ean|forbidden|Unauthorized)$/.test(e)))
  }
}

// An await that never settles empties the event loop, and Node would end the script with 0 (a call that should
// have hit its time limit and never did): a run that stops before the last line fails.
let finished = false
process.on('exit', () => {
  if (!finished) { console.log('  ✗ the script ended before every check ran (an await never settled)'); process.exitCode = 1 }
})

main().then(() => {
  finished = true
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}, e => { finished = true; console.error(e); process.exit(1) })
