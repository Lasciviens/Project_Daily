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
  check('words: every day, every week, every 3 weeks; yesterday, 17 days ago, 4 weeks ago',
    B.rhythmWords({ every: 1, since: 1 }) === 'Every day · last bought yesterday' && B.rhythmWords({ every: 7, since: 8 }) === 'Every week · last bought 8 days ago'
    && B.rhythmWords({ every: 21, since: 17 }) === 'Every 3 weeks · last bought 17 days ago' && B.rhythmWords({ every: 30, since: 28 }) === 'Every 4 weeks · last bought 4 weeks ago')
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
  check('grocery_ean exists and calls GET /products/ean/{ean}', m.length > 0 && /kassal\(`\/products\/ean\/\$\{ean\}`, key\)/.test(m))
  check('…the EAN is tested as sent (8–14 digits) before it goes into the address — never cleaned into shape',
    m.indexOf('EAN_RE.test(ean)') > 0 && m.indexOf('EAN_RE.test(ean)') < m.indexOf('/products/ean/') && !/replace\(/.test(m.slice(0, m.indexOf('/products/ean/'))))
  check('…no key: not_configured; an unknown EAN (404): no product, not a failure; every answer names the mode',
    /if \(!key\) return json\(\{ mode: 'grocery_ean', products: \[\], error: 'not_configured' \}\)/.test(m) && /status === 404\) return json\(\{ mode: 'grocery_ean', products: \[\] \}\)/.test(m))
  check('the key travels only as a Bearer header, never in the address', /Authorization: `Bearer \$\{key\}`/.test(fnSrc) && !/[?&](api_?key|token|key)=/i.test(fnSrc))
  check('Food\'s own { ean } lookup is still there, unchanged in shape', /if \(body\.ean\) \{\s*const j = await kassal\(`\/products\/ean\/\$\{encodeURIComponent\(String\(body\.ean\)\.replace\(\/\\D\/g, ''\)\)\}`, key\)/.test(serve))
  const hook = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/hooks/useGrocery.ts'), 'utf8')
  const scan = hook.slice(hook.indexOf('export function useScanLookup'))
  check('useScanLookup asks by EAN (lookUpGroceryEan), never the name search', /lookUpGroceryEan\(ean\)/.test(scan) && !/searchGroceries/.test(scan) && /scanEan\(code\)/.test(scan))
}

console.log('\n6b · food-search: Kassalapp\'s monthly quota (kassal.app/api/faq, read 22.12.2026; no live sample)')
{
  const qa = fnSrc.indexOf('// <kassal-quota>'), qz = fnSrc.indexOf('// </kassal-quota>')
  const qBlock = qa >= 0 && qz > qa ? fnSrc.slice(qa, qz) : ''
  const K = qBlock ? new Function(`${transform(qBlock, { transforms: ['typescript'] }).code}\nreturn { saysQuota, quotaAsked, quotaResetAt, quotaAskAgainAt, QUOTA_CODE, QUOTA_RECHECK_MS }`)() : null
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
  }
  const kassalFn = fnSrc.slice(fnSrc.indexOf('async function kassal('), fnSrc.indexOf('const num = '))
  check('kassal() asks nothing while a stop holds, concludes the quota only from a 429 through saysQuota with the request\'s own text, and answers with the code as its error',
    /if \(Date\.now\(\) < quotaStopUntil\) throw quotaError\(\)/.test(kassalFn) && kassalFn.indexOf('quotaStopUntil) throw') < kassalFn.indexOf('await fetch(')
    && /r\.status === 429 && saysQuota\(await r\.text\(\)\.catch\(\(\) => ''\), quotaAsked\(path, init\?\.body\)\)/.test(kassalFn) && /quotaStopUntil = quotaAskAgainAt\(r\.headers\.get\('retry-after'\), Date\.now\(\)\)/.test(kassalFn)
    && /const quotaError = \(\) => Object\.assign\(new Error\(QUOTA_CODE\)/.test(fnSrc) && (fnSrc.match(/error: String\(\(e as Error\)\.message \?\? e\)/g) || []).length === 4 && !/\.includes\(QUOTA_CODE\)/.test(fnSrc))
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
    kassalCalls(m) === 1 && /const ask = \(days: number\) => kassal\('\/products\/prices-bulk', key, \{ method: 'POST', body: JSON\.stringify\(\{ eans, days, aggregation: 'min' \}\) \}, BULK_BYTES_MAX\)/.test(m)
    && /const prices = await bulkWithFallback\(ask, osloToday\(Date\.now\(\)\)\)/.test(m) && (codeOf(m).match(/\bask\b/g) || []).length === 2 && !/days: 1,/.test(fnSrc))
  check('…and the function as a whole has the five calls it had before (search, scan, bulk, Food\'s EAN, Food\'s search): no /physical-stores, no call for the history',
    kassalCalls(serve) === 5 && calls(serve) === 4 && kassalCalls(fnSrc) === 6 /* + its own definition */ && !/physical-stores/.test(codeOf(fnSrc)) && (fnSrc.match(/\$\{KASSAL\}/g) || []).length === 1)
  check('…at most 100 EANs go in, and the phone gets the checked rows and the summary, never the answer\'s own rows',
    /\.slice\(0, 100\)\s*\n\s*if \(!eans\.length\)/.test(m) && !/price_history|r\.stores|s\.store|last_checked/.test(m) && /return json\(\{ prices \}\)/.test(m))
  check('the caller is still checked before the mode, and Food\'s own search and { ean } lookup are as they were',
    serve.indexOf('isAppUser(user.id)') > 0 && serve.indexOf('isAppUser(user.id)') < serve.indexOf("body.mode === 'grocery_prices'")
    && /const j = await kassal\(`\/products\?search=\$\{encodeURIComponent\(body\.search \?\? ''\)\}&size=20`, key\)/.test(serve)
    && /const j = await kassal\(`\/products\?search=\$\{encodeURIComponent\(q\)\}&size=12&unique=true&exclude_without_ean=true`, key\)/.test(serve))
  const kassalFn = fnSrc.slice(fnSrc.indexOf('async function kassal('), fnSrc.indexOf('const num = '))
  check('only a call that names a size is read with the cap: every other mode reads its answer as before',
    /if \(maxBytes === undefined\) return await r\.json\(\)/.test(kassalFn) && /await textUpTo\(r, maxBytes\)/.test(kassalFn) && (fnSrc.match(/BULK_BYTES_MAX\)/g) || []).length === 1)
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
    check('…in Food\'s search too: the search comes back empty and nothing is remembered', own === 0 && Q.quotaStoppedUntil() === null && invoked.length === 1, own)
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
    && ['src/features/shop/components/quick/FindPriceSheet.tsx', 'src/features/shop/components/quick/QuickBasketCard.tsx'].every(f => /\{!\((search\.)?error instanceof KassalQuotaError\) && <Button size="sm" onClick=\{[^}]*\}(\})?>Try again<\/Button>\}/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))))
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
      const kassalFn = fnSrc.slice(fnSrc.indexOf('async function kassal('), fnSrc.indexOf('const num = '))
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
      && /const today = todayStr\(\)/.test(view) && /const today = todayStr\(\)/.test(lines)
      && eq(users, ['src/features/shop/components/QuickListView.tsx', 'src/features/shop/components/quick/QuickPriceLines.tsx', 'src/features/shop/hooks/useGrocery.ts']), users.join(' '))
    check('…the sheet only reads: it never asks a failed read again by opening, and an hour\'s answer is reused by both',
      /\.\.\.\(reader \? \{ retryOnMount: false \} : \{\}\)/.test(hookSrc) && /staleTime: STALE\.hour/.test(hookSrc.slice(hookSrc.indexOf('export function useGroceryPrices'), hookSrc.indexOf('export function quickPriceEans'))))
    const rows = fs.readFileSync(path.join(__dirname, '..', 'src/features/shop/components/quick/QuickRows.tsx'), 'utf8')
    check('a row shows at most one mark, after its price chip, and nothing while the prices load or fail',
      (rows.match(/storyMark\(/g) || []).length === 1 && rows.indexOf("price.state === 'error') return null") < rows.indexOf('priceStory(price.price, price.today)')
      && /\{story && mark && \(/.test(rows))
  }
}

main().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}, e => { console.error(e); process.exit(1) })
