#!/usr/bin/env node
/*
 * Verification — EnTur's place search, v3 (26.10.2026; v1/v2 are deprecated).
 *
 * 1. The query: v3's names (q, limit, countries) — lowercase "no", because
 *    "NOR" matches nothing (checked live) — and the layers that cover v1's
 *    venue + address.
 * 2. The parser on the live answers saved in scripts/fixtures/entur/: a stop
 *    keeps its NSR id, name, town and stop types; places that aren't stops
 *    keep their coordinates; anything odd is skipped, never thrown.
 * 3. Nothing calls the old v1 address any more (ai-proxy, which carried a
 *    verbatim copy of the block, was removed in AI phase 5).
 * 4. A stop's kinds are words, never Entur's codes (owner, 24.11.2026): the
 *    parser's list is docs/integrations/entur.md's table, row for row.
 * 6. Nearby places first (22.12.2026): with the phone's own position the query
 *    carries v3's focus point (lat + lon, cut to two decimals); without one
 *    the query is the one above. The search never asks the phone and never
 *    uses a fallback place; the position is in no log and no device copy, the
 *    service worker's included (NetworkOnly).
 *    Since 23.12.2026 (cleanup): the app's own lookup of a saved stop's map pin goes without the hint; a search
 *    someone types keeps it. And a layer that only looks like one of the parser's ("constructor") is skipped.
 *
 *   Run:  node scripts/verify-entur-geocoder.cjs
 */
require('sucrase/register')
const fs = require('fs')
const path = require('path')
const G = require('../src/features/home/api/enturGeocoder.ts')

let passed = 0
let failed = 0
const check = (name, cond, detail) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const ROOT = path.join(__dirname, '..')
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/entur', name), 'utf8'))

console.log('1 · the query')
{
  const q = new URLSearchParams(G.geocoderQuery('Jernbanetorget', 15))
  check('the v3 address', G.GEOCODER_V3 === 'https://api.entur.io/geocoder/v3/autocomplete')
  check('q, limit and lang', q.get('q') === 'Jernbanetorget' && q.get('limit') === '15' && q.get('lang') === 'no', Object.fromEntries(q))
  check('countries is lowercase "no" (NOR matches nothing)', q.get('countries') === 'no')
  check('stops, addresses, streets, places of interest and named places', q.get('layers') === 'stopPlace,address,street,poi,place', q.get('layers'))
  check('no v1 names left', !['text', 'size', 'boundary.country'].some(k => q.has(k)))
}

console.log('\n2 · the live answers (26.10.2026)')
{
  const stops = G.parseGeocoderPlaces(fixture('geocoder-v3-stop.json'))
  const stop = stops.find(p => p.id === 'NSR:StopPlace:58366')
  check('the stop is found by its NSR id', !!stop, stops.map(p => p.id))
  check('its name is names.default, its town address.locality', stop?.name === 'Jernbanetorget' && stop?.locality === 'Oslo', stop)
  check('a stop is a "venue" (the layer name the screens use)', stop?.layer === 'venue')
  check('its stop types read as words, the two most important', stop?.category === 'Metro station, Tram stop', stop?.category)
  check('it keeps its coordinates (lat, lon — GeoJSON is lon, lat)', typeof stop?.lat === 'number' && stop.lat > 59 && stop.lat < 60 && stop.lon > 10 && stop.lon < 11, stop)
  check('streets and places of interest come as "address", with coordinates', stops.filter(p => p.layer !== 'venue').every(p => p.layer === 'address' && typeof p.lat === 'number'), stops)
  check('a place that isn\'t a stop has no stop types', stops.filter(p => p.layer !== 'venue').every(p => p.category === undefined))

  const addresses = G.parseGeocoderPlaces(fixture('geocoder-v3-address.json'))
  check('an address search gives addresses, none of them stops', addresses.length > 0 && addresses.every(p => p.layer === 'address'), addresses)
  check('an address keeps its house number in the name', addresses[0]?.name === 'Karl Johans gate 1' && addresses[0]?.locality === 'Oslo', addresses[0])
}

console.log('\n3 · odd answers are skipped, never thrown')
{
  const P = G.parseGeocoderPlaces
  check('null, a string, no features', P(null).length === 0 && P('x').length === 0 && P({}).length === 0 && P({ features: 'x' }).length === 0)
  const odd = { features: [
    null,
    { properties: { names: { default: 'No id' }, layer: 'address' }, geometry: { coordinates: [10, 59] } },
    { properties: { id: 'KVE:1', names: {}, layer: 'address' }, geometry: { coordinates: [10, 59] } },
    { properties: { id: 'KVE:2', names: { default: 'No point' }, layer: 'address' } },
    { properties: { id: 'KVE:3', names: { default: 'Bad point' }, layer: 'address' }, geometry: { coordinates: ['10', 59] } },
    { properties: { id: 'KVE:4', names: { default: 'Unknown layer' }, layer: 'custom-poi' }, geometry: { coordinates: [10, 59] } },
    { properties: { id: 'NSR:StopPlace:1', names: { display: 'Stop, Town' }, layer: 'stopPlace' } },
    { properties: { id: 'KVE:5', names: { default: 'Street' }, layer: 'street', address: { county: 'Oslo' } }, geometry: { coordinates: [10.7, 59.9] } },
  ] }
  const out = P(odd)
  check('only the stop and the street with a point survive', out.map(p => p.id).join() === 'NSR:StopPlace:1,KVE:5', out)
  check('a stop without a point is still a stop (its id is what counts)', out[0]?.layer === 'venue' && out[0]?.lat === undefined && out[0]?.name === 'Stop, Town')
  check('the county stands in for a missing town', out[1]?.locality === 'Oslo' && out[1]?.layer === 'street')
  // The layer is outside text: a name every object has ("constructor", "__proto__") must not pass for one of the parser's.
  const place = (layer) => ({ properties: { id: 'KVE:9', names: { default: 'Somewhere' }, layer }, geometry: { coordinates: [10.7, 59.9] } })
  const inherited = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'prototype']
  const sneaked = inherited.map(layer => P({ features: [place(layer)] }))
  check('a layer named like something every object has is no layer: skipped', sneaked.every(list => list.length === 0), sneaked)
  check('…and a layer that is no text (a list, a number, nothing) is skipped too', [['street'], 7, null, undefined, {}, true].every(layer => P({ features: [place(layer)] }).length === 0))
  check('every place read has one of the three layers the screens know', ['street', 'address', 'poi', 'place', 'groupOfStopPlaces'].map(layer => P({ features: [place(layer)] })[0]?.layer).join() === 'street,address,address,address,address')
  check('the lookup asks for an own key', /Object\.hasOwn\(PLACE_LAYER, p\.layer\)/.test(fs.readFileSync(path.join(ROOT, 'src/features/home/api/enturGeocoder.ts'), 'utf8')))
}

console.log('\n4 · stop kinds in words (docs/integrations/entur.md is the source)')
{
  const doc = fs.readFileSync(path.join(ROOT, 'docs/integrations/entur.md'), 'utf8')
  const section = doc.split('## Stop kinds')[1]?.split('\n## ')[0] ?? ''
  const rows = [...section.matchAll(/^\| `(\w+)` \| ([^|]+?) \|/gm)].map(m => [m[1], m[2].trim()])
  check('the doc has the table', rows.length >= 13, rows.length)
  for (const [code, word] of rows) {
    const got = G.stopKinds([code])
    check(`${code} → ${word}`, word === '(dropped)' ? got === undefined : got === word, got)
  }
  const shown = rows.filter(([, w]) => w !== '(dropped)')
  const all = G.stopKinds(shown.map(([c]) => c).reverse())
  check('the two most important, in the table\'s order, whatever order Entur sends', all === shown.slice(0, 2).map(([, w]) => w).join(', '), all)
  check('an unknown code and "other" are dropped, never shown raw', G.stopKinds(['other', 'spaceport']) === undefined)
  check('a repeated code is said once', G.stopKinds(['onstreetBus', 'onstreetBus']) === 'Bus stop')
  check('Oslo S reads "Train station, Bus stop"', G.stopKinds(['onstreetBus', 'railStation']) === 'Train station, Bus stop')
  // Live answers saved 24.11.2026 (trimmed, public data): the codes as Entur sends them.
  const live = G.parseGeocoderPlaces(fixture('geocoder-v3-stop-kinds.json'))
  const byName = Object.fromEntries(live.map(p => [p.name, p]))
  check('live: Oslo S → "Oslo · Train station, Bus stop"', G.placeLine(byName['Oslo S'] ?? {}) === 'Oslo · Train station, Bus stop', byName['Oslo S'])
  check('live: Oslo lufthavn (four kinds) → "Ullensaker · Airport, Train station"', G.placeLine(byName['Oslo lufthavn'] ?? {}) === 'Ullensaker · Airport, Train station', byName['Oslo lufthavn'])
  check('live: no line holds an Entur code', live.every(p => !/[a-z][A-Z]/.test(p.category ?? '')), live.map(p => p.category))
  const odd = G.parseGeocoderPlaces({ features: [{ properties: { id: 'NSR:StopPlace:2', names: { default: 'Fjellheis' }, layer: 'stopPlace', stopPlaceTypes: ['other', 42] } }] })
  check('a stop with only unknown kinds has no kind line', odd[0]?.category === undefined, odd[0])
  check('the second line: town · kinds', G.placeLine({ locality: 'Oslo', category: 'Train station, Bus stop' }) === 'Oslo · Train station, Bus stop')
  check('the second line without a kind or a town', G.placeLine({ locality: 'Oslo' }) === 'Oslo' && G.placeLine({}) === undefined)
  const screens = ['src/features/home/components/ruter/StopSearchInput.tsx', 'src/shared/components/plan-modal/PlaceRow.tsx']
  check('both place searches show placeLine (the transit card and the Add sheet\'s Location)', screens.every(f => /placeLine\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))))
  const list = fs.readFileSync(path.join(ROOT, screens[0]), 'utf8')
  const routes = fs.readFileSync(path.join(ROOT, 'src/features/home/components/ruter/RoutesTab.tsx'), 'utf8')
  check('Routes\' three stop fields take the From/Via/To card\'s width (widthFrom)', (routes.match(/<StopSearchInput [^>]*widthFrom=\{placesCard\}/g) || []).length === 3 && /ref=\{placesCard\}/.test(routes))
  check('the list follows widthFrom when given', /style=\{listWidth \? \{ width: listWidth \} : undefined\}/.test(list))
  check('the stop list is anchored (portalled), so the card around the field never clips it', /<ComboboxOptions modal=\{false\} anchor=\{\{ to: 'bottom start'/.test(list) && !/ComboboxOptions className="[^"]*\babsolute\b/.test(list))
}

console.log('\n5 · v1 is gone')
{
  const callers = ['src/features/home/api/ruterApi.ts', 'src/features/home/api/enturGeocoder.ts']
  check('nobody calls geocoder v1 or sends v1 parameters', callers.every(f => !/geocoder\/v1|boundary\.country|'venue,address'/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))))
}

console.log('\n6 · nearby places first (the focus point)')
{
  const plain = new URLSearchParams(G.geocoderQuery('Torget', 15))
  check('without a position the query is as before: no lat, lon, radius or weight', !['lat', 'lon', 'radius', 'weight', 'focus.point.lat'].some(k => plain.has(k)), Object.fromEntries(plain))
  const focus = G.searchFocus({ lat: 59.911898, lon: 10.75038, source: 'gps' })
  check('the position is cut to two decimals (about a kilometre)', focus && focus.lat === '59.91' && focus.lon === '10.75', focus)
  const q = new URLSearchParams(G.geocoderQuery('Torget', 15, focus))
  check('with a position: v3\'s lat and lon, both (one alone answers 400)', q.get('lat') === '59.91' && q.get('lon') === '10.75', Object.fromEntries(q))
  check('radius and weight keep Entur\'s defaults (not sent); the rest of the query is unchanged', !q.has('radius') && !q.has('weight') && ['q', 'lang', 'limit', 'layers', 'countries'].every(k => q.get(k) === plain.get(k)))
  check('no v2 focus names', !['focus.point.lat', 'focus.point.lon', 'focus.weight', 'focus.scale'].some(k => q.has(k)))
  const none = [null, undefined, {}, { lat: 59.9 }, { lon: 10.7 }, { lat: '59.9', lon: '10.7' }, { lat: NaN, lon: 10.7 }, { lat: 59.9, lon: Infinity }, { lat: 91, lon: 10 }, { lat: 59, lon: 181 }]
  check('anything that isn\'t a real position is no hint (never one half of it)', none.every(h => G.searchFocus(h) === undefined), none.map(h => G.searchFocus(h)))
  check('a negative position keeps its sign', JSON.stringify(G.searchFocus({ lat: -33.8568, lon: -70.6483 })) === '{"lat":"-33.86","lon":"-70.65"}')

  // Live, 22.12.2026: "Torget" from Trondheim (63.43, 10.40) — the same shape, nearer places first.
  const near = G.parseGeocoderPlaces(fixture('geocoder-v3-focus.json'))
  check('live: the answer with a focus point has the same shape (five places read)', near.length === 5 && near.every(p => p.name === 'Torget' && typeof p.lat === 'number'), near)
  check('live: nearer places lead (Hitra first; without the focus it began Bergen, Voss, Nesodden)', near[0].locality === 'Hitra' && near.every(p => p.lat > 62), near.map(p => p.locality))
  check('live: a place that isn\'t a stop can now lead, and a stop is still a stop', near[0].layer === 'address' && near.some(p => p.layer === 'venue'), near.map(p => p.layer))

  const api = fs.readFileSync(path.join(ROOT, 'src/features/home/api/ruterApi.ts'), 'utf8')
  const hooks = fs.readFileSync(path.join(ROOT, 'src/features/home/hooks/useTransitQueries.ts'), 'utf8')
  const search = hooks.split('export function useStopSearch(')[1]?.split('\nexport ')[0] ?? ''
  check('the search passes the hint on to the one query builder', /searchStops\(query: string, focus\?: GeoFocus\)/.test(api) && /geocoderQuery\(query, 15, focus\)/.test(api))
  check('the position is read from the session\'s cache: a search never asks the phone and never takes a fallback place',
    /const here = useQueryClient\(\)\.getQueryData<[^>]+>\(qk\.external\.geolocation\(\)\)\n  const focus = near \? searchFocus\(here\) : undefined/.test(search) && !/useGeolocation\(|useAskLocation\(/.test(search))
  // A saved stop's map pin is looked up by the app, by the stop's name: where the phone is says nothing about where
  // that stop is, and nearer namesakes could push it out of the 15 results (cleanup, 23.12.2026).
  const placeRow = fs.readFileSync(path.join(ROOT, 'src/shared/components/plan-modal/PlaceRow.tsx'), 'utf8')
  const pinLookup = placeRow.split('function PinLookup(')[1] ?? ''
  const typedSearch = placeRow.split('function PlaceSearch(')[1]?.split('function PinLookup(')[0] ?? ''
  check('one search hook, with a switch: the hint is on unless a caller turns it off', /export function useStopSearch\(query: string, \{ near = true \}: \{ near\?: boolean \} = \{\}\) \{/.test(hooks) && (hooks.match(/searchStops\(/g) || []).length === 1)
  check('the automatic pin lookup of a saved stop searches without the position hint', /const found = useStopSearch\(place\.name, \{ near: false \}\)/.test(pinLookup))
  check('a search someone types keeps the hint: the Add sheet\'s Location and the transit card\'s stop fields', /const found = useStopSearch\(debounced\)/.test(typedSearch) && /useStopSearch\(debounced\)/.test(fs.readFileSync(path.join(ROOT, 'src/features/home/components/ruter/StopSearchInput.tsx'), 'utf8')))
  const users = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).filter(f => /\.tsx?$/.test(f)).flatMap(f => [...fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').matchAll(/useStopSearch\([^)]*\)/g)].map(m => m[0])).filter(call => !/query: string/.test(call)).sort()
  check('no other caller: two typed searches, one automatic lookup', users.join(' | ') === 'useStopSearch(debounced) | useStopSearch(debounced) | useStopSearch(place.name, { near: false })', users)
  check('without the hint the lookup\'s key is the plain search\'s (one cached answer, no position in it)', /qk\.external\.stopSearch\(query, focus \? `\$\{focus\.lat\},\$\{focus\.lon\}` : ''\)/.test(search) && /queryFn:\s+\(\) => searchStops\(query, focus\)/.test(search))
  check('what the cache holds is the phone\'s own position or nothing (Home and Oslo are worked out outside it)', /queryFn:\s+requestPosition/.test(fs.readFileSync(path.join(ROOT, 'src/features/home/hooks/useGeolocation.ts'), 'utf8')) && /resolve\(\{ lat: pos\.coords\.latitude, lon: pos\.coords\.longitude, source: 'gps' \}\)/.test(fs.readFileSync(path.join(ROOT, 'src/features/home/hooks/useGeolocation.ts'), 'utf8')))
  check('a search near another place is another answer (the key holds the coarse hint)', /qk\.external\.stopSearch\(query, focus \? `\$\{focus\.lat\},\$\{focus\.lon\}` : ''\)/.test(search))
  const persist = require('../src/shared/query/persistRules.ts')
  check('a search is never kept on the device', persist.NEVER_KEPT.has('stopSearch') && persist.NEVER_KEPT.has('geolocation'))
  check('the position is in no log: the search\'s errors name a status only', !/console\.|logError/.test(api) && /throw new Error\(`Geocoder \$\{res\.status\}`\)/.test(api))
  // The address of a search can carry the position hint: the service worker passes it straight to the network (security review, 22.12.2026).
  const vite = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8')
  const rules = [...vite.matchAll(/urlPattern: (\/.+\/i),\s+handler: '(\w+)'/g)].map(m => ({ pattern: new RegExp(m[1].slice(1, -2), 'i'), handler: m[2] }))
  const ruleFor = (url) => rules.find(r => r.pattern.test(url))
  const searchUrl = `${G.GEOCODER_V3}?${G.geocoderQuery('Torget', 15, focus)}`
  check('the service worker keeps no copy of a place search: the first rule that matches its address is NetworkOnly', ruleFor(searchUrl)?.handler === 'NetworkOnly' && ruleFor(`${G.GEOCODER_V3}?${G.geocoderQuery('Torget', 15)}`)?.handler === 'NetworkOnly', ruleFor(searchUrl))
  check('Entur\'s other addresses keep their rule', ruleFor('https://api.entur.io/journey-planner/v3/graphql')?.handler === 'NetworkFirst')
  check('signing out still empties the service worker\'s Entur cache (copies kept before this rule)', /'transit-api'/.test(fs.readFileSync(path.join(ROOT, 'src/security/accountState.ts'), 'utf8')))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
