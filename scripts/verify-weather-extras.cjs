#!/usr/bin/env node
/*
 * Verification — MET Norway's three smaller products on Home (owner, 22.12.2026: "Also do a check for api and
 * integrations if there some sort of updates or New features we can use add them and update the files"; the owner
 * picked rain soon, weather warnings and air quality): the rain line's rules, the warnings' parsing and level tones,
 * the air quality line, each product's wait, and how the screens reach them. The real modules through sucrase, with a
 * stand-in for the request and the clock; MET's own answers are in scripts/fixtures/met/ (docs/integrations/met.md).
 *
 * 8 (23.12.2026, the cleanup of the Home features PR): MET's 203 — a product version being retired, which its terms
 * say "should be logged and/or shown as a warning" — is made known for the forecast and the three products: the
 * answer is still used, one line a product goes to the app's error log (a stand-in here), never one a read, and the
 * weather details say so.
 *
 * Run: node scripts/verify-weather-extras.cjs
 */
process.env.TZ = 'Europe/Oslo' // the lines name local times
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')

const R = require('../src/features/home/api/rainSoon')
const A = require('../src/features/home/api/weatherAlerts')
const Q = require('../src/features/home/api/airQuality')
const M = require('../src/features/home/api/metExtras')
const { buildDailyBrief } = require('../src/features/home/briefRules')
const { keepsQuery } = require('../src/shared/query/persistRules')
const { qk } = require('../src/shared/query/keys')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const root = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')
const fixture = f => JSON.parse(read(`scripts/fixtures/met/${f}`))
const MIN = 60_000, HOUR = 60 * MIN
const T = iso => Date.parse(iso)
const safe = fn => { try { return fn() } catch (e) { return `threw: ${e.message}` } }

// A nowcast as MET sends it: a point every 5 minutes from `start`, the first one with the weather now.
function nowcast(start, rates, { coverage = 'ok', symbol = 'cloudy', temp = 5, updated = start } = {}) {
  return {
    type: 'Feature',
    properties: {
      meta: { updated_at: new Date(T(updated)).toISOString(), radar_coverage: coverage },
      timeseries: rates.map((rate, i) => ({
        time: new Date(T(start) + i * 5 * MIN).toISOString(),
        data: i === 0
          ? { instant: { details: { air_temperature: temp, precipitation_rate: rate } }, next_1_hours: { summary: { symbol_code: symbol }, details: { precipitation_amount: 0 } } }
          : { instant: { details: { precipitation_rate: rate } } },
      })),
    },
  }
}
const dry = n => Array(n).fill(0)
const wet = n => Array(n).fill(0.8)
const START = '2026-12-22T13:00:00Z' // 14:00 in Oslo
const line = (json, now = T(START) + 2 * MIN) => { const n = R.parseNowcast(json); return n ? R.rainSoonLine(n, now) : null }

console.log('\n1 · Rain soon: one line from the radar, by fixed rules')
{
  const live = R.parseNowcast(fixture('nowcast-oslo.json'))
  check('MET\'s own answer for Oslo (22.12.2026) is read: 23 points five minutes apart, radar coverage ok', live && live.points.length === 23 && live.points[1].at - live.points[0].at === 5 * MIN && live.falling === 'Rain', live && live.points.length)
  check('…it was dry on the radar: no line', R.rainSoonLine(live, live.points[0].at + MIN) === null)
  check('dry for two hours: nothing', line(nowcast(START, dry(23))) === null)
  const from = line(nowcast(START, [...dry(4), ...wet(19)]))
  check('dry now, rain later: "Rain from 14:20" — and the line holds until that time', from && from.line === 'Rain from 14:20' && from.until === T(START) + 20 * MIN, from)
  check('one wet point alone is a blip, not rain', line(nowcast(START, [...dry(4), 0.6, ...dry(18)])) === null)
  check('a blip, then real rain: the line names the rain', line(nowcast(START, [...dry(2), 0.6, ...dry(3), ...wet(17)])).line === 'Rain from 14:30')
  check('a trace under 0.1 mm an hour is not rain', line(nowcast(START, [...dry(4), ...Array(19).fill(0.05)])) === null && R.WET_MM_H === 0.1)
  const stops = line(nowcast(START, [...wet(8), ...dry(15)], { symbol: 'rain' }))
  check('raining now, dry later: "Rain stops 14:40"', stops && stops.line === 'Rain stops 14:40' && stops.until === T(START) + 40 * MIN, stops)
  check('one dry point in the rain is not the end of it', line(nowcast(START, [...wet(4), 0, ...wet(6), ...dry(12)], { symbol: 'rain' })).line === 'Rain stops 14:55')
  const through = line(nowcast(START, wet(23), { symbol: 'heavyrain' }))
  check('raining now and to the end of the radar: "Rain for the next 2 hours"', through && through.line === 'Rain for the next 2 hours' && through.until === T(START) + 32 * MIN, through)
  const passing = nowcast(START, [...wet(5), ...dry(18)], { symbol: 'rain', updated: '2026-12-22T13:10:00Z' })
  check('"now" is the last point at or before the clock: at 14:22 the 14:20 point (still raining), at 14:26 the 14:25 one (dry: no line)', line(passing, T(START) + 22 * MIN).line === 'Rain stops 14:25' && line(passing, T(START) + 26 * MIN) === null)
  check('snow is called snow (the nowcast\'s own symbol)', line(nowcast(START, [...dry(4), ...wet(19)], { symbol: 'lightsnow', temp: -3 })).line === 'Snow from 14:20')
  check('…sleet too', line(nowcast(START, [...wet(8), ...dry(15)], { symbol: 'sleet', temp: 1 })).line === 'Sleet stops 14:40')
  check('…and with a symbol that names nothing falling, a frost says snow', line(nowcast(START, [...dry(4), ...wet(19)], { symbol: 'cloudy', temp: -2 })).line === 'Snow from 14:20' && line(nowcast(START, [...dry(4), ...wet(19)], { symbol: 'cloudy', temp: 3 })).line === 'Rain from 14:20')
  check('every time is HH:MM, 24 h', [from, stops].every(l => /^\w+ (from|stops) \d{2}:\d{2}$/.test(l.line)) && line(nowcast('2026-12-22T22:40:00Z', [...dry(6), ...wet(17)]), T('2026-12-22T22:41:00Z')).line === 'Rain from 00:10')
  for (const coverage of ['no coverage', 'temporarily unavailable', null, 'OK', 1]) {
    check(`radar coverage ${JSON.stringify(coverage)}: nothing is said`, R.parseNowcast(nowcast(START, wet(23), { coverage })) === null)
  }
  check('a nowcast made more than 20 minutes ago says nothing (a copy that waited somewhere)', line(nowcast(START, [...dry(8), ...wet(15)], { updated: '2026-12-22T12:35:00Z' }), T(START) + 2 * MIN) === null && R.NOWCAST_MAX_AGE_MS === 20 * MIN)
  check('fewer than six points ahead is too little to say anything', line(nowcast(START, [...dry(2), ...wet(3)])) === null && line(nowcast(START, [...dry(4), ...wet(19)]), T(START) + 100 * MIN) === null)
  check('every point behind the clock: nothing', R.rainSoonLine({ ...R.parseNowcast(nowcast(START, wet(23))), updatedAt: T(START) + 3 * HOUR }, T(START) + 3 * HOUR) === null)
  // The answer is input: any shape is read without a throw, and a wrong field is left out.
  const odd = [null, undefined, 7, 'x', [], {}, { properties: null }, { properties: { meta: { radar_coverage: 'ok' } } }, { properties: { meta: { radar_coverage: 'ok', updated_at: 'never' }, timeseries: [] } },
    { properties: { meta: { radar_coverage: 'ok', updated_at: START }, timeseries: 'x' } }, { properties: { meta: { radar_coverage: 'ok', updated_at: START }, timeseries: [null, 3, { time: 'x' }, { time: START, data: { instant: { details: { precipitation_rate: '9' } } } }] } }]
  check('another shape is "nothing", never a throw', odd.every(j => safe(() => R.parseNowcast(j)) === null), odd.map(j => safe(() => R.parseNowcast(j))))
  const messy = nowcast(START, [...dry(4), ...wet(19)])
  messy.properties.timeseries[6].data.instant.details.precipitation_rate = -4
  messy.properties.timeseries[7].data.instant.details.precipitation_rate = NaN
  messy.properties.timeseries[8].data.instant.details.precipitation_rate = 1e9
  const read = R.parseNowcast(messy)
  check('a rate that is no number or below zero is dropped, an absurd one capped', read.points.length === 21 && read.points.every(p => p.rate >= 0 && p.rate <= 500))
  check('at most 48 points are read', R.parseNowcast(nowcast(START, dry(500))).points.length === 48)
}

console.log('\n2 · Weather warnings: MET\'s levels, names and times')
{
  const example = fixture('metalerts-example-en.json')
  check('MET\'s own example warnings are tests: none is shown', A.parseAlerts(example).length === 0 && example.features.length === 5 && example.features.every(f => f.properties.status === 'Test'))
  const actual = { ...example, features: example.features.map(f => ({ ...f, properties: { ...f.properties, status: 'Actual' } })) }
  const alerts = A.parseAlerts(actual)
  check('…as real ones they are read: four yellow, one orange, each with MET\'s own short name', alerts.length === 5 && alerts.filter(a => a.level === 'yellow').length === 4 && alerts[4].level === 'orange' && alerts[1].title === 'TEST TEST TEST Blowing snow' && alerts[4].title === 'TEST TEST TEST Very heavy rainshowers ongoing', alerts.map(a => [a.level, a.title]))
  check('…with when it holds, where, and MET\'s text', alerts[1].start === T('2024-03-19T11:05:00+00:00') && alerts[1].end === T('2034-03-19T14:05:00+00:00') && alerts[1].area === 'Rogaland' && /^TEST TEST TEST Allow extra time/.test(alerts[1].instruction) && /Reduced visibility/.test(alerts[1].consequences) && alerts[2].description.startsWith('TEST TEST TEST Heavy rain showers'))
  check('the live answer for Oslo that day had no warning', A.parseAlerts(fixture('metalerts-current-oslo.json')).length === 0)
  const one = (props = {}, when = ['2026-12-22T13:00:00+00:00', '2026-12-23T05:00:00+00:00']) => ({ type: 'Feature', properties: { status: 'Actual', riskMatrixColor: 'Yellow', eventAwarenessName: 'Blowing snow', area: 'Oslo', id: '2.49.0.1.578.0.20261222100000.001', ...props }, when: { interval: when } })
  const parse = (...features) => A.parseAlerts({ type: 'FeatureCollection', features })
  check('the level is MET\'s colour: Yellow, Orange, Red', ['Yellow', 'Orange', 'Red'].map(c => parse(one({ riskMatrixColor: c }))[0].level).join() === 'yellow,orange,red')
  check('…or, without it, the colour in awareness_level ("3; orange; Severe")', parse(one({ riskMatrixColor: undefined, awareness_level: '3; orange; Severe' }))[0].level === 'orange')
  check('green, an unknown colour or none is no warning', parse(one({ riskMatrixColor: 'Green' }), one({ riskMatrixColor: 'Purple' }), one({ riskMatrixColor: undefined }), one({ riskMatrixColor: 7 })).length === 0)
  check('each level has its tone — gold, amber, red — and its word; never the accent', A.ALERT_TONE.yellow === 'star' && A.ALERT_TONE.orange === 'warn' && A.ALERT_TONE.red === 'danger' && !Object.values(A.ALERT_TONE).includes('accent') && A.ALERT_WORD.yellow === 'Yellow' && A.ALERT_WORD.orange === 'Orange' && A.ALERT_WORD.red === 'Red')
  check('a test, a warning with no time span, or one that ends before it starts is left out', parse(one({ status: 'Test' }), one({}, []), one({}, ['x', 'y']), one({}, ['2026-12-23T05:00:00Z', '2026-12-22T05:00:00Z']), { type: 'Feature', properties: { status: 'Actual', riskMatrixColor: 'Red' } }).length === 0)
  check('the short name is eventAwarenessName; without it the long headline\'s first part; without both "Weather warning"', parse(one({ eventAwarenessName: undefined, title: 'Gale, yellow level, Oslofjorden, 2026-12-22T13:00:00+00:00, 2026-12-23T05:00:00+00:00' }))[0].title === 'Gale' && parse(one({ eventAwarenessName: 7, title: null }))[0].title === 'Weather warning')
  const hostile = parse(one({ eventAwarenessName: `<img src=x onerror=alert(1)>\u0000\u202e ${'A'.repeat(300)}`, description: 'x'.repeat(5000), area: 'Oslo\n\n\tøst', id: 'javascript:alert(1) <b>', instruction: ['no'], consequences: { a: 1 } }))[0]
  check('outside text is cut to a length and cleaned of control characters; markup stays plain text', hostile.title.length === 80 && hostile.title.startsWith('<img src=x onerror=alert(1)>') && !/[\u0000-\u001f\u202e]/.test(hostile.title) && hostile.description.length === 600 && hostile.area === 'Oslo øst' && hostile.instruction === '' && hostile.consequences === '' && hostile.id === 'alert-0', hostile)
  const same = parse(...Array.from({ length: 10 }, () => one()))
  check('ten warnings with one id get ten different keys (the first keeps MET\'s id, the others their place)', same.length === 10 && new Set(same.map(a => a.id)).size === 10 && same[0].id === '2.49.0.1.578.0.20261222100000.001' && same[1].id === 'alert-1', same.map(a => a.id))
  const clash = parse(one({ id: 'alert-1' }), one({ id: undefined }), one({ id: 'alert-1' }), one({ id: 'alert-2' }))
  check('…also when an id looks like a place-based key', new Set(clash.map(a => a.id)).size === 4, clash.map(a => a.id))
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const emoji = [A.cleanText(`${'a'.repeat(78)}🌧️ rain`, 80), A.cleanText(`${'a'.repeat(77)}🌧️ rain`, 80), A.cleanText(`${'🌨'.repeat(400)}`, 600), A.cleanText('Snow 🌨', 80)]
  check('a cut never goes through an emoji: no half of a surrogate pair is left', emoji.every(t => !lone.test(t)) && emoji[0] === `${'a'.repeat(78)}…` && emoji[1].length <= 80 && emoji[2].length <= 600 && emoji[2].endsWith('…') && emoji[3] === 'Snow 🌨', emoji.map(t => [t.length, lone.test(t)]))
  check('at most 10 warnings of one answer are read', parse(...Array.from({ length: 40 }, () => one())).length === 10)
  check('another shape is an empty list, never a throw', [null, undefined, 3, 'x', [], {}, { features: 'x' }, { features: [null, 1, 'a', {}, { properties: 4 }] }].every(j => { const r = safe(() => A.parseAlerts(j)); return Array.isArray(r) && r.length === 0 }))

  const now = T('2026-12-22T15:00:00Z') // 16:00 in Oslo
  const mk = (level, start, end) => ({ id: `${level}-${start}`, level, title: level, start: T(start), end: T(end), area: '', description: '', consequences: '', instruction: '' })
  const shown = A.alertsToShow([
    mk('yellow', '2026-12-22T10:00:00Z', '2026-12-22T20:00:00Z'), mk('red', '2026-12-23T08:00:00Z', '2026-12-23T20:00:00Z'), mk('orange', '2026-12-22T18:00:00Z', '2026-12-23T02:00:00Z'),
    mk('yellow', '2026-12-21T10:00:00Z', '2026-12-22T14:59:00Z'), mk('red', '2026-12-23T15:01:00Z', '2026-12-24T10:00:00Z'), mk('yellow', '2026-12-22T09:00:00Z', '2026-12-22T21:00:00Z'),
  ], now)
  check('shown: a warning that holds now or starts within a day — not one that has ended, not one further off', shown.length === 4 && A.ALERT_AHEAD_MS === 24 * HOUR, shown.map(a => a.id))
  check('…the most severe first, then the earliest', shown.map(a => a.level).join() === 'red,orange,yellow,yellow' && shown[2].start < shown[3].start)
  check('the whole span: dates DD.MM.YYYY, times HH:MM; the date once when it starts and ends on one day', A.alertSpan(mk('yellow', '2026-12-22T13:00:00Z', '2026-12-23T05:00:00Z')) === '22.12.2026 14:00 – 23.12.2026 06:00' && A.alertSpan(mk('yellow', '2026-12-22T13:00:00Z', '2026-12-22T17:00:00Z')) === '22.12.2026 14:00 – 18:00')
  check('the phone\'s short form: today\'s times alone', A.alertWhen(mk('yellow', '2026-12-22T13:00:00Z', '2026-12-22T17:00:00Z'), now) === '14:00 – 18:00')
  check('…"until" with the date while it holds past today', A.alertWhen(mk('yellow', '2026-12-22T13:00:00Z', '2026-12-23T05:00:00Z'), now) === 'until 23.12.2026 06:00')
  check('…"from" before it starts: the time alone today, the date too tomorrow', A.alertWhen(mk('yellow', '2026-12-22T17:00:00Z', '2026-12-23T05:00:00Z'), now) === 'from 18:00' && A.alertWhen(mk('yellow', '2026-12-23T01:00:00Z', '2026-12-23T05:00:00Z'), now) === 'from 23.12.2026 02:00')
  check('a screen reader hears the level, the name and the whole span', A.alertLabel({ ...mk('orange', '2026-12-22T13:00:00Z', '2026-12-23T05:00:00Z'), title: 'Very heavy rain' }) === 'Orange weather warning: Very heavy rain, 22.12.2026 14:00 – 23.12.2026 06:00')
  const ui = read('src/features/home/components/WeatherAlertBanner.tsx')
  check('MET\'s text is only ever drawn as text: no HTML is set, and no link is made from the answer', !/dangerouslySetInnerHTML|innerHTML/.test(ui) && !/<a\b|href=|window\.open|location\./.test(ui))
  check('one door for both shapes: the banner, or with `list` every warning in full', /export function WeatherAlerts\(\{ list, \.\.\.banner \}[^\n]+\n  return list \? <WeatherWarnings alerts=\{banner\.alerts\} \/> : <WeatherAlertBanner \{\.\.\.banner\} \/>/.test(ui))
  check('the warning\'s name is never cut: no Truncate and no clamp on it; under 36rem of the banner the time goes under the name', /<span data-alert-name className="min-w-0 flex-1 text-body font-medium text-fg \[overflow-wrap:anywhere\]">\{first\.title\}<\/span>/.test(ui) && /flex min-w-0 flex-1 flex-col @\[36rem\]:flex-row @\[36rem\]:items-center/.test(ui) && /@\[36rem\]:hidden">\{alertWhen\(first, now\)\}/.test(ui) && /hidden shrink-0 [^"]*@\[36rem\]:inline">\{alertSpan\(first\)\}/.test(ui))
  const slotText = read('src/features/home/components/WeatherAlertSlot.tsx')
  check('the banner is one button that opens the weather popup — the tile\'s own (one popup)', /onClick=\{onOpen\}/.test(ui) && /<WeatherAlerts onOpen=\{\(\) => setOpen\(true\)\} onShown=\{measure\} \/>/.test(slotText) && /<WeatherPopup open=\{open\} onClose=\{\(\) => setOpen\(false\)\} \/>/.test(slotText) && /import \{ WeatherPopup \} from '\.\/WeatherWidget'/.test(slotText) && (read('src/features/home/components/WeatherWidget.tsx').match(/<ModalShell\b/g) || []).length === 1)
  check('the warnings\' own file imports none of the weather screens (it stays a small file, and the shell\'s files stay as they are)', !/from '\.\/Weather|from '\.\.\/hooks\/useWeather/.test(ui))
  check('the level is a tone on the banner and in the list, with its word beside it', (ui.match(/data-tone=\{ALERT_TONE\[/g) || []).length === 2 && (ui.match(/\{ALERT_WORD\[/g) || []).length === 2)
}

console.log('\n3 · Air quality: MET\'s index in MET\'s words')
{
  const hours = Q.parseAirQuality(fixture('airquality-oslo-aqi.json'))
  check('MET\'s own answer for Oslo is read: its hourly points, without the whole-day summary at the end', hours.length === 55 && hours[1].at - hours[0].at === HOUR && fixture('airquality-oslo-aqi.json').data.time.length === 56, hours.length)
  const live = Q.airNow(hours, T('2026-12-22T16:30:00Z'))
  check('…16:30 that day: index 1.3 is "Low", little health risk, a good tone, and no pollutant named', live && live.text === 'Low' && live.risk === 'Little health risk' && live.tone === 'success' && live.main === null, live)
  const at = (aqi, reason) => Q.airNow(Q.parseAirQuality({ data: { time: [{ from: '2026-12-22T16:00:00Z', to: '2026-12-22T16:00:00Z', variables: { AQI: { value: aqi, units: '1' } }, reason }] } }), T('2026-12-22T16:30:00Z'))
  check('MET\'s classes: under 2 low, from 2 medium, from 3 high, from 4 very high', [1, 1.99, 2, 2.99, 3, 3.99, 4, 4.999].map(v => at(v).text).join() === 'Low,Low,Medium,Medium,High,High,Very high,Very high')
  check('…each with MET\'s words for the risk and a tone', at(2.5).risk === 'Moderate health risk' && at(2.5).tone === 'warn' && at(3.5).risk === 'High health risk' && at(3.5).tone === 'danger' && at(4.5).risk === 'Serious health risk' && at(4.5).tone === 'danger')
  check('the main pollutant only when the answer names one', at(3.2, { variables: ['pm10_concentration', 'o3_concentration'], sources: ['x'] }).main === 'PM10' && at(3.2, { variables: [], sources: [] }).main === null && at(3.2).main === null && at(2.2, { variables: ['pm25_concentration'] }).main === 'PM2.5' && at(2.2, { variables: ['no2_concentration'] }).main === 'NO₂')
  check('…and only one of MET\'s own five: another name is not shown', at(3.2, { variables: ['<b>lead</b>', 'toString', 'o3_concentration'] }).main === 'O₃' && at(3.2, { variables: ['constructor', 7, null] }).main === null && at(3.2, { variables: 'pm10_concentration' }).main === null)
  check('an index outside 1 to 5, or no number, is not an index', [0, 0.5, 5.5, -1, NaN, '2', null].every(v => at(v) === null))
  check('the hour that holds now is the last point at or before it; a forecast that ended 90 minutes ago says nothing', Q.airNow(hours, hours[3].at + 59 * MIN).text === 'Low' && Q.airNow(hours, hours[0].at - 1) === null && Q.airNow(hours, hours[54].at + 91 * MIN) === null && Q.airNow(hours, hours[54].at + 89 * MIN) !== null)
  check('another shape is an empty list, never a throw', [null, undefined, 3, 'x', [], {}, { data: 1 }, { data: { time: 'x' } }, { data: { time: [null, 4, {}, { from: 'x', to: 'y' }, { from: '2026-12-22T16:00:00Z', to: '2026-12-22T16:00:00Z', variables: null }] } }].every(j => { const r = safe(() => Q.parseAirQuality(j)); return Array.isArray(r) && r.length === 0 }))
}

async function main() {
  console.log('\n4 · Each product has its own wait')
  check('the waits: the nowcast 5 minutes, the warnings 10, the air forecast an hour', M.MET_WAIT_MS.nowcast === 5 * MIN && M.MET_WAIT_MS.alerts === 10 * MIN && M.MET_WAIT_MS.air === HOUR)
  const world = (minWait, answer = () => ({ value: { n: 0 } })) => {
    const w = { now: T('2026-12-22T10:00:00Z'), asked: [] }
    w.read = M.metReader(async (lat, lon) => {
      w.asked.push({ lat, lon, at: w.now })
      w.now += 400 // the request takes a moment: the wait counts from when it was sent
      return answer(w)
    }, minWait, () => w.now)
    return w
  }
  for (const [name, wait] of [['the nowcast', 5 * MIN], ['the warnings', 10 * MIN], ['the air forecast', HOUR]]) {
    const w = world(wait, x => ({ value: { n: x.asked.length } }))
    const first = await w.read(59.914, 10.752)
    const again = await w.read(59.914, 10.752)
    w.now = w.asked[0].at + wait - 1
    const late = await w.read(59.914, 10.752)
    check(`${name}: a second read, and one a millisecond before the wait is over, ask nothing and give the last answer back`, w.asked.length === 1 && again === first && late === first)
    w.now = w.asked[0].at + wait
    const second = await w.read(59.914, 10.752)
    check(`…at the wait it asks again`, w.asked.length === 2 && second.n === 2)
  }
  let w = world(5 * MIN)
  const together = await Promise.all(Array.from({ length: 6 }, () => w.read(59.914, 10.752)))
  check('six reads at the same moment are one request', w.asked.length === 1 && together.every(a => a === together[0]))
  w = world(5 * MIN, x => ({ value: { n: 1 }, expires: x.asked[0].at + 12 * MIN }))
  await w.read(59.914, 10.752)
  w.now = w.asked[0].at + 11 * MIN
  await w.read(59.914, 10.752)
  check('an answer whose Expires is later than the wait is not asked again before it ("Never repeat requests until … Expires")', w.asked.length === 1)
  w.now = w.asked[0].at + 12 * MIN
  await w.read(59.914, 10.752)
  check('…and is at that time', w.asked.length === 2)
  w = world(5 * MIN, x => ({ value: { n: 1 }, expires: x.asked[0].at + 1 * MIN }))
  await w.read(59.914, 10.752)
  w.now = w.asked[0].at + 4 * MIN
  await w.read(59.914, 10.752)
  check('an Expires sooner than the wait does not shorten it', w.asked.length === 1)
  w = world(5 * MIN, x => ({ value: { n: 1 }, expires: x.asked[0].at + 400 * 24 * HOUR }))
  await w.read(59.914, 10.752)
  w.now = w.asked[0].at + 6 * HOUR - 1
  await w.read(59.914, 10.752)
  const before = w.asked.length
  w.now = w.asked[0].at + 6 * HOUR
  await w.read(59.914, 10.752)
  check('an absurd Expires (a year ahead) is believed for 6 hours at most', before === 1 && w.asked.length === 2)
  for (const expires of [NaN, Infinity, null, undefined, 'soon']) {
    w = world(5 * MIN, () => ({ value: { n: 1 }, expires }))
    await w.read(59.914, 10.752)
    w.now = w.asked[0].at + 5 * MIN
    await w.read(59.914, 10.752)
    if (w.asked.length !== 2) check(`an Expires of ${expires} leaves the plain wait`, false, w.asked.length)
  }
  check('an Expires that is no time leaves the plain wait', true)
  w = world(5 * MIN, () => ({ value: null }))
  check('"nothing usable" is an answer too', (await w.read(59.914, 10.752)) === null)
  w.now = w.asked[0].at + 4 * MIN
  await w.read(59.914, 10.752)
  check('…so a product that fails is left alone for its wait, not asked on every tick', w.asked.length === 1)
  w = world(5 * MIN, () => { throw new Error('boom') })
  const threw = await w.read(59.914, 10.752).then(v => v, e => `threw ${e.message}`)
  await w.read(59.914, 10.752)
  check('a request that throws is "nothing" and waits the same — a read never throws', threw === null && w.asked.length === 1)
  w = world(HOUR, () => ({ value: null, hold: M.NOT_COVERED_WAIT_MS }))
  await w.read(59.329, 18.069)
  w.now = w.asked[0].at + 23 * HOUR
  await w.read(59.329, 18.069)
  check('a position a product does not cover (the air forecast in Stockholm) is not asked again for a day', w.asked.length === 1 && M.NOT_COVERED_WAIT_MS === 24 * HOUR)
  w.now = w.asked[0].at + 24 * HOUR
  await w.read(59.329, 18.069)
  check('…and is after it', w.asked.length === 2)
  w = world(5 * MIN, x => ({ value: { n: x.asked.length } }))
  await w.read(59.914, 10.752)
  await w.read(59.915, 10.752)
  await w.read(59.914, 10.752)
  check('each position has its own wait', w.asked.length === 2 && w.asked[1].lat === 59.915)
  for (let i = 0; i < 25; i++) await w.read(60 + i / 1000, 10)
  const held = w.asked.length
  await w.read(60 + 24 / 1000, 10)
  await w.read(60, 10)
  check('only the last 20 positions are remembered', w.asked.length === held + 1)
  w = world(5 * MIN)
  await w.read(59.914, 10.752)
  w.read.forget()
  await w.read(59.914, 10.752)
  check('forget (sign-out) drops every stored answer: the next read asks again', w.asked.length === 2)
  {
    let land
    const asked = []
    const reader = M.metReader(() => { asked.push(1); return new Promise(resolve => { land = resolve }) }, 5 * MIN, () => 1_000_000)
    const waiting = reader(59.914, 10.752)
    reader.forget()
    land({ value: { n: 1 } })
    const got = await waiting
    void reader(59.914, 10.752)
    check('a read under way at sign-out is not stored when it lands', got.n === 1 && asked.length === 2)
    land({ value: { n: 2 } })
  }

  console.log('\n5 · What is sent to MET, and what an answer may do')
  const calls = []
  const reply = (status, body, headers = {}) => async (url, init) => { calls.push({ url, init }); return { status, headers: { get: h => headers[h] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) } }
  let got = await M.askMet('https://api.met.no/weatherapi/nowcast/2.0/complete', '', 59.91391234, 10.75224567, R.parseNowcast, reply(200, fixture('nowcast-oslo.json'), { Expires: 'Tue, 22 Dec 2026 16:23:01 GMT' }))
  check('the request is one GET of a fixed address with the position rounded to 3 decimals (MET allows 4)', calls.length === 1 && calls[0].url === 'https://api.met.no/weatherapi/nowcast/2.0/complete?lat=59.914&lon=10.752', calls[0] && calls[0].url)
  check('…with no header and no method of its own — MET answers no preflight, and a browser cannot set User-Agent', calls[0].init && Object.keys(calls[0].init).join() === 'signal' && typeof calls[0].init.signal === 'object')
  check('a 200 is parsed, and its Expires read', got.value && got.value.points.length === 23 && got.expires === T('2026-12-22T16:23:01Z'))
  got = await M.askMet('https://api.met.no/weatherapi/metalerts/2.0/current.json', '&lang=en', 59.914, 10.752, A.parseAlerts, reply(203, fixture('metalerts-current-oslo.json')))
  check('a 203 (MET: this version is deprecated) is still an answer', Array.isArray(got.value) && got.value.length === 0 && got.expires === null && calls[1].url.endsWith('current.json?lat=59.914&lon=10.752&lang=en'))
  got = await M.askMet('https://api.met.no/weatherapi/airqualityforecast/0.1/', '&areaclass=grunnkrets&filter_vars=AQI', 59.329, 18.069, Q.parseAirQuality, reply(400, { detail: 'unknown location: (18.069,59.329)' }))
  check('the air forecast\'s 400 for a position outside Norway is "not covered": nothing, and a day\'s wait', got.value === null && got.hold === M.NOT_COVERED_WAIT_MS && calls[2].url === 'https://api.met.no/weatherapi/airqualityforecast/0.1/?lat=59.329&lon=18.069&areaclass=grunnkrets&filter_vars=AQI')
  check('…a 422 (Nowcast outside the Nordic area) and a 404 too', (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(422, 'outside'))).hold === M.NOT_COVERED_WAIT_MS && (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(404, ''))).hold === M.NOT_COVERED_WAIT_MS)
  check('refused or throttled (403, 429): nothing more for an hour', (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(429, ''))).hold === HOUR && (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(403, ''))).hold === HOUR && M.REFUSED_WAIT_MS === HOUR)
  const down = await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(503, ''))
  check('a server error, an answer that is no JSON and a request that never lands are "nothing"', down.value === null && down.hold === undefined
    && (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(200, '<html>'))).value === null
    && (await M.askMet('https://x/', '', 1, 2, R.parseNowcast, async () => { throw new TypeError('Failed to fetch') })).value === null)
  check('an answer longer than 2 million characters is not read', (await M.askMet('https://x/', '', 1, 2, () => 'parsed', reply(200, `"${'a'.repeat(2_000_001)}"`))).value === null && (await M.askMet('https://x/', '', 1, 2, () => 'parsed', reply(200, '"short"'))).value === 'parsed')
  const api = read('src/features/home/api/metExtras.ts')
  check('the three addresses are constants on api.met.no; the warnings are asked for in English, the air forecast for its index alone', /const NOWCAST = 'https:\/\/api\.met\.no\/weatherapi\/nowcast\/2\.0\/complete'/.test(api) && /const ALERTS = 'https:\/\/api\.met\.no\/weatherapi\/metalerts\/2\.0\/current\.json'/.test(api) && /const AIR = 'https:\/\/api\.met\.no\/weatherapi\/airqualityforecast\/0\.1\/'/.test(api) && /askMet\(ALERTS, '&lang=en'/.test(api) && /askMet\(AIR, '&areaclass=grunnkrets&filter_vars=AQI'/.test(api))
  check('each product reads through its own reader with its own wait', /metReader<Nowcast>\(.*MET_WAIT_MS\.nowcast\)/.test(api) && /metReader<WeatherAlert\[\]>\(.*MET_WAIT_MS\.alerts\)/.test(api) && /metReader<AirHour\[\]>\(.*MET_WAIT_MS\.air\)/.test(api))
  const lazyFiles = ['src/features/home/api/metExtras.ts', 'src/features/home/api/rainSoon.ts', 'src/features/home/api/weatherAlerts.ts', 'src/features/home/api/airQuality.ts', 'src/features/home/components/WeatherAlertBanner.tsx']
  check('the position is never logged and nothing is kept on the device: no log call, no storage', lazyFiles.every(f => !/console\.|logError|localStorage|sessionStorage|indexedDB|document\.cookie/.test(read(f))))
  const hookText = read('src/features/home/hooks/useWeatherExtras.ts')
  check('sign-out empties the three memories with the forecast\'s: the hook registers the forget once their code has loaded', /export function forgetWeatherExtras\(\): void \{\s+readNowcast\.forget\(\)\s+readAlerts\.forget\(\)\s+readAir\.forget\(\)\s+\}/.test(api) && /^onForgetWeather\(\(\) => forgetExtras\?\.\(\)\)$/m.test(hookText) && /forgetExtras = m\.forgetWeatherExtras/.test(hookText) && !/^import [^\n]*weatherMemory/m.test(api))

  console.log('\n6 · Home never waits for them')
  const hook = read('src/features/home/hooks/useWeatherExtras.ts')
  check('one read for every screen, and its code is loaded only when it is asked', /return import\('\.\.\/api\/metExtras'\)\.then\(m => \{\s+forgetExtras = m\.forgetWeatherExtras\s+return m\.readWeatherExtras\(lat, lon, logError\)\s+\}\)\.catch\(\(\) => null\)/.test(hook) && /queryFn: \(\) => readExtras\(lat, lon\),/.test(hook) && !/^import (?!type )[^\n]*metExtras/m.test(hook))
  check('nothing is asked before Home has drawn with its own data (whenSettled), nor outside the Nordic box, nor without a position', /whenSettled\(qc, /.test(hook) && /const covered = !!geo && inNordicBox\(lat, lon\)/.test(hook) && /enabled: ready && covered,/.test(hook))
  check('it is looked at every 5 minutes while a screen shows it; never retried, never an error', /const TICK_MS = 5 \* 60_000/.test(hook) && /staleTime: TICK_MS,/.test(hook) && /refetchInterval: TICK_MS \+ 15_000,/.test(hook) && /retry: false,/.test(hook) && !/refetchIntervalInBackground/.test(hook))
  check('a rain line whose time has passed is dropped', /select: extras => extras && \{ \.\.\.extras, rain: extras\.rain && Date\.now\(\) < extras\.rain\.until \? extras\.rain\.line : null \},/.test(hook))
  const key = qk.external.weatherExtras(59.914, 10.752)
  check('its answers never go to the device: the key\'s root is "weather", on the never-kept list', key[0] === 'weather' && keepsQuery({ queryKey: key, status: 'success', dataUpdatedAt: Date.now() }, Date.now()) === false && keepsQuery({ queryKey: ['tasks'], status: 'success', dataUpdatedAt: Date.now() }, Date.now()) === true)
  // What Home downloads before it can draw holds none of the new code: only type imports and on-demand imports reach it.
  const srcFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f)).map(f => path.join('src', f).split(path.sep).join('/'))
  const eager = []
  for (const f of srcFiles) {
    if (lazyFiles.includes(f)) continue
    for (const m of read(f).matchAll(/^import (?!type )[^\n]*from '[^']*\/(metExtras|rainSoon|weatherAlerts|airQuality|WeatherAlertBanner)'/gm)) eager.push(`${f}: ${m[1]}`)
  }
  check('no screen imports the new code outright (Home\'s first download): type imports and on-demand imports only', eager.length === 0, eager)
  const slot = read('src/features/home/components/WeatherAlertSlot.tsx')
  const door = read('src/features/home/components/WeatherAlerts.tsx')
  const bannerText = read('src/features/home/components/WeatherAlertBanner.tsx'), bannerSlot = read('src/features/home/components/WeatherAlertSlot.tsx')
  check('the warnings\' screens load on demand, in an ErrorBoundary, only when there is a warning', /lazyPart\('weather-alerts', \(\) => import\('\.\/WeatherAlertBanner'\)\.then\(m => m\.WeatherAlerts\)\)/.test(door) && /if \(!alerts \|\| alerts\.length === 0\) return null\s+return \(\s+<ErrorBoundary label="Weather warnings" action="weather_alerts">\s+<Suspense fallback=\{<AlertRoom \/>\}><Alerts alerts=\{alerts\} list=\{list\} onOpen=\{onOpen\} onShown=\{onShown\} \/><\/Suspense>/.test(door))
  check('the banner\'s room is the real banner\'s: its loading copy is as tall as it was last time, and the slot measures it once its code has landed', /const last = rememberedLayout\('home:weather-alert'\)/.test(door) && /style=\{typeof last === 'number' && last > 0 \? \{ height: `\$\{last\}rem` \} : undefined\}/.test(door) && /useLayoutEffect\(\(\) => \{ onShown\?\.\(\) \}, \[onShown, first\?\.title, more\]\)/.test(bannerText) && /const \[, measure\] = useReducer\(\(n: number\) => n \+ 1, 0\)/.test(bannerSlot))
  check('the banner keeps the room it took last time (none on a first visit), and its gap goes with it', /<KeepRoom ids="home:weather-alert" loading=\{pending\} first="none" remember=\{alerts !== undefined\} skeleton=\{<AlertRoom \/>\} className="mb-3 sm:mb-4">\s+<WeatherAlerts onOpen=/.test(slot))
  const details = read('src/features/home/components/WeatherDetails.tsx')
  check('the popup lists every warning in full, above the forecast — also when the forecast failed', /\{mode === 'popup' && <WeatherAlerts list \/>\}\s+<WeatherNow/.test(details) && /<><WeatherAlerts list \/><WeatherError/.test(read('src/features/home/components/WeatherWidget.tsx')))
  check('…the widget is the same component in another mode, which hides the list (it stood twice on a monitor): never a copy', /mode = 'popup' \}: \{ data: WeatherData; fallbackLocation\?: boolean; mode\?: 'popup' \| 'widget' \}/.test(details) && (read('src/features/home/components/WeatherWidget.tsx').match(/<WeatherDetails /g) || []).length === 2 && /<WeatherDetails mode="widget" data=\{data\}/.test(read('src/features/home/components/WeatherWidget.tsx')) && (details.match(/<WeatherAlerts /g) || []).length === 1)
  const home = read('src/features/home/pages/HomePage.tsx')
  check('Home shows the banner above the board, as wide as the board — no card changes its row', /<WeatherAlertSlot maxWidthRem=\{homeBoardWidthRem\(width\)\} \/>\s+<PageBoard sections=\{sections\} layout=\{homeBoardFor\(width\)\}/.test(home) && /brief: <DailyBrief \/>,/.test(home) )
  const H = require('../src/features/home/pages/homeBoard')
  check('…the board\'s own width: none on a phone\'s one stack, main + one side track on a laptop, the cap of 72rem + three on a monitor', H.homeBoardWidthRem(null) === null && H.homeBoardWidthRem(23) === null && H.homeBoardWidthRem(73.5) === 72 + 25 && H.homeBoardWidthRem(101.5) === 72 + 50 && H.homeBoardWidthRem(134.6) === 72 + 75, [H.homeBoardWidthRem(73.5), H.homeBoardWidthRem(101.5), H.homeBoardWidthRem(134.6)])
  const vite = read('vite.config.ts')
  const only = vite.indexOf("urlPattern: /^https:\\/\\/api\\.met\\.no\\/weatherapi\\/(?:nowcast|metalerts|airqualityforecast)\\//i,\n            handler: 'NetworkOnly',")
  check('the service worker never keeps the three (NetworkOnly), and that rule comes before the forecast\'s', only > 0 && only < vite.indexOf('urlPattern: /^https:\\/\\/api\\.met\\.no\\/.*/i'))

  console.log('\n7 · Where the lines show')
  const widget = read('src/features/home/components/WeatherWidget.tsx')
  check('the rain line stands where a weather screen names the sky: the tile, the large tile, the popup and the widget', /hint: extras\.rain \?\? `\$\{weatherLabel\(c\.symbol\)\}/.test(widget) && /\{extras\.rain && data\.today && <span data-today-range [^>]+><span className="sr-only">today <\/span>\{data\.today\.min\}–\{data\.today\.max\}°<\/span>\}/.test(widget) && /\{extras\.rain \?\? weatherLabel\(c\.symbol\)\}\{feels != null/.test(widget) && /\{rain \?\? weatherLabel\(c\.symbol\)\}/.test(details) && /<WeatherNow data=\{data\} rain=\{rain\} \/>/.test(details))
  check('the air quality line: a screen of the tile, a line of the large tile, a row of the popup and the widget — each only with its place', /if \(extras\.airPlace\) \{/.test(widget) && /\{extras\.airPlace && \(/.test(widget) && /\{airPlace && \(/.test(details) && /useRememberedFlag\('weather:air', !!air, !pending && !failed\)/.test(hook) && /const failed = data === null/.test(hook))
  const W = require('../src/features/home/api/weatherApi')
  check('the one credit line covers the new data: MET Norway, CC BY 4.0', W.MET_CREDIT.what === 'Weather and air quality data' && W.MET_CREDIT.source === 'MET Norway' && (details.match(/<DataCredit credit=\{MET_CREDIT\}/g) || []).length === 1)
  const day = brief => brief.sections.find(s => s.id === 'day').lines.map(l => l.text)
  const pts = rows => rows.map(([time, temp, precip = 0]) => ({ time, temp, precip }))
  const ahead = pts([['14:00', 5], ['15:00', 5], ['16:00', 5], ['17:00', 4], ['18:00', 4], ['19:00', 3]])
  const base = { tempC: 5.2, label: 'Cloudy', precipMm: 0, windMs: 2, hours: ahead, ahead }
  const without = day(buildDailyBrief({ hour: 14, weather: base }))
  const withRain = day(buildDailyBrief({ hour: 14, weather: { ...base, rainSoon: 'Rain from 14:20' } }))
  check('the brief\'s weather line: the radar\'s line takes the sky\'s place — "5° now, rain from 14:20"', without[0] === '5° now, cloudy' && withRain[0] === '5° now, rain from 14:20', [without[0], withRain[0]])
  check('…and the brief then no longer says it stays dry', /and it stays dry\.$/.test(without[1]) && !/stays dry/.test(withRain.join(' ')) && withRain.length === without.length, withRain)
  const few = pts([['21:00', 5], ['22:00', 5], ['23:00', 4]])
  const lateDay = { tempC: 5.2, label: 'Cloudy', precipMm: 0, windMs: 2, hours: few, ahead: few }
  check('…nor "No rain expected for the rest of the day." late in the evening', day(buildDailyBrief({ hour: 21, weather: lateDay })).includes('No rain expected for the rest of the day.') && !/No rain/.test(day(buildDailyBrief({ hour: 21, weather: { ...lateDay, rainSoon: 'Rain from 21:20' } })).join(' ')))
  check('…nothing else changes, and no line changes without one', JSON.stringify(day(buildDailyBrief({ hour: 14, weather: { ...base, rainSoon: null } }))) === JSON.stringify(without) && JSON.stringify(day(buildDailyBrief({ hour: 14, weather: { ...base, rainSoon: '' } }))) === JSON.stringify(without))
  const briefHook = read('src/features/home/hooks/useDailyBrief.ts'), briefCard = read('src/features/home/components/DailyBrief.tsx')
  check('the brief hook hands the line to the rules', /const \{ rain: rainSoon, pending: radarPending \} = useWeatherExtras\(\)/.test(briefHook) && /weather: weatherInput\(weather, rainSoon\),/.test(briefHook))
  check('the weather line shows at once and keeps the room it took last time while the radar\'s line is on its way (a longer line moves nothing)', /new Set<BriefSectionId>\(radarPending && weather \? \['day'\] : \[\]\)/.test(briefHook) && /const holds = late\.has\(id\) && typeof rememberedLayout\(`brief:\$\{id\}`\) === 'number'/.test(briefCard) && /loading=\{pending\.has\(id\) \|\| holds\}/.test(briefCard) && /skeleton=\{pending\.has\(id\) \? <SectionSkeleton \/> : undefined\}/.test(briefCard))

  console.log('\n8 · MET\'s 203 — a product version being retired — is made known, once a product')
  {
    const noticePath = require.resolve('../src/features/home/api/metNotice')
    const extrasPath = require.resolve('../src/features/home/api/metExtras')
    /** A page load: the notice's memory and the three readers start empty; what the device keeps stays. */
    const reload = () => { delete require.cache[noticePath]; delete require.cache[extrasPath]; return { N: require(noticePath), X: require(extrasPath) } }
    const device = (start = {}) => { const kept = { ...start }; global.localStorage = { getItem: k => (k in kept ? kept[k] : null), setItem: (k, v) => { kept[k] = String(v) } }; return kept }
    /** The app's error log, as a stand-in that keeps what would be written. */
    const logged = []
    const log = (message, context) => { logged.push({ message, context }) }
    const realFetch = global.fetch
    const t0 = T('2026-12-23T08:00:00Z')

    let got = await M.askMet('https://api.met.no/weatherapi/nowcast/2.0/complete', '', 59.914, 10.752, R.parseNowcast, reply(203, fixture('nowcast-oslo.json')))
    check('a 203 is still read as the answer it is, and is marked: this version is being retired', got.retiring === true && got.value && got.value.points.length === 23)
    got = await M.askMet('https://api.met.no/weatherapi/nowcast/2.0/complete', '', 59.914, 10.752, R.parseNowcast, reply(200, fixture('nowcast-oslo.json')))
    check('a 200 is not', got.retiring === false && got.value.points.length === 23)
    const unmarked = []
    for (const status of [400, 403, 429, 503]) unmarked.push((await M.askMet('https://x/', '', 1, 2, R.parseNowcast, reply(status, ''))).retiring)
    check('…nor a refusal or a failure', unmarked.every(mark => mark === undefined), unmarked)

    // The notice itself: one line a product a page, at most one a day on a device.
    let kept = device()
    let { N } = reload()
    /** One read that came back 203 for `product` at `now`: remembered, then the log is looked at (as the hooks do). */
    const read203 = (product, now) => { N.noteMetRetiring(product); N.logMetRetiring(log, now) }
    check('the four products the app reads, by name and version', N.MET_PRODUCTS.join() === 'locationforecast/2.0,nowcast/2.0,metalerts/2.0,airqualityforecast/0.1')
    N.logMetRetiring(log, t0)
    check('nothing is retiring until MET says so: nothing logged, nothing said', N.metRetiring() === false && logged.length === 0)
    read203('nowcast/2.0', t0)
    check('the first 203 of a product writes one line to the app\'s error log, naming the product', logged.length === 1 && logged[0].message === 'MET is retiring nowcast/2.0: its answer came with status 203 (deprecated)', logged)
    check('…with its action and product, and nothing else (no address, no position)', JSON.stringify(logged[0].context) === '{"action":"met_retiring","product":"nowcast/2.0"}', logged[0].context)
    check('…and the weather details are told', N.metRetiring() === true)
    for (let i = 1; i <= 50; i++) read203('nowcast/2.0', t0 + i * 5 * MIN)
    check('fifty more reads of the same product: no more lines — once a product, never once a read', logged.length === 1, logged.length)
    read203('airqualityforecast/0.1', t0)
    check('another product has its own line', logged.length === 2 && logged[1].context.product === 'airqualityforecast/0.1', logged)
    ;({ N } = reload())
    read203('nowcast/2.0', t0 + 3 * HOUR)
    check('the app opened again three hours later: this device has logged it today, so no new line — the details still say it', logged.length === 2 && N.metRetiring() === true, logged.length)
    ;({ N } = reload())
    read203('nowcast/2.0', t0 + N.MET_NOTICE_EVERY_MS - 1)
    const before = logged.length
    ;({ N } = reload())
    read203('nowcast/2.0', t0 + N.MET_NOTICE_EVERY_MS)
    check('a day after the last line it is logged again (the log keeps two days): at most one line a product a day on a device', N.MET_NOTICE_EVERY_MS === 24 * HOUR && before === 2 && logged.length === 3, [before, logged.length])
    check('what the device keeps: a time under each product\'s name, nothing else', N.MET_NOTICE_KEY === 'lasci.met.retiring' && JSON.stringify(Object.keys(JSON.parse(kept[N.MET_NOTICE_KEY])).sort()) === '["airqualityforecast/0.1","nowcast/2.0"]' && Object.keys(kept).length === 1, kept)

    // Whatever else is passed is dropped: nothing but one of four constant names can reach the log.
    kept = device()
    ;({ N } = reload())
    logged.length = 0
    for (const odd of ['https://api.met.no/weatherapi/nowcast/2.0/complete?lat=59.914&lon=10.752', 'nowcast/2.0?lat=59.914', '', 'constructor', '__proto__', null, undefined, 59.914, { product: 'nowcast/2.0' }]) read203(odd, t0)
    check('an address, a position, another name or no name is not a product: nothing logged, nothing kept, nothing marked', logged.length === 0 && Object.keys(kept).length === 0 && N.metRetiring() === false, logged)
    const noticeText = read('src/features/home/api/metNotice.ts')
    const noticeCode = noticeText.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    check('the notice is pure — no import, no request — and sees a product\'s name only: never an answer or a position', !/^import /m.test(noticeText) && !/fetch|https?:|\blat\b|\blon\b|geolocation|console\./.test(noticeCode) && /export function noteMetRetiring\(product: MetProduct\): void \{\s+if \(MET_PRODUCTS\.includes\(product\)\) seen\.add\(product\)\s+\}/.test(noticeCode) && (noticeCode.match(/\blog\(/g) || []).length === 1)

    // The device's note is input too, and may be missing.
    for (const [name, start] of [['broken text', '{'], ['a list', '[1,2]'], ['a word', '"x"'], ['null', 'null'], ['a time that is no number', '{"nowcast/2.0":"today"}'], ['a time from the future', `{"nowcast/2.0":${t0 + 400 * 24 * HOUR}}`], ['only inherited names', '{"__proto__":{"nowcast/2.0":1}}']]) {
      device({ 'lasci.met.retiring': start })
      ;({ N } = reload())
      logged.length = 0
      const threw = safe(() => read203('nowcast/2.0', t0))
      if (threw !== undefined || logged.length !== 1) check(`the device's note holds ${name}: logged once, nothing thrown`, false, [threw, logged.length])
    }
    check('a device note in another form (broken, a list, a time from the future) is not believed: logged once, nothing thrown', true)
    delete global.localStorage
    ;({ N } = reload())
    logged.length = 0
    read203('metalerts/2.0', t0)
    read203('metalerts/2.0', t0 + 1)
    check('storage blocked (a private window): still one line a product a page', logged.length === 1, logged.length)

    // End to end, the three smaller products: a 203 from each.
    kept = device()
    let { X } = reload()
    logged.length = 0
    const asked = []
    const body = { nowcast: fixture('nowcast-oslo.json'), metalerts: fixture('metalerts-current-oslo.json'), airqualityforecast: fixture('airquality-oslo-aqi.json') }
    const met = status => async url => { asked.push(url); const name = /weatherapi\/(\w+)\//.exec(url)[1]; return { status, headers: { get: () => null }, text: async () => JSON.stringify(body[name]) } }
    global.fetch = met(203)
    let extras = await X.readWeatherExtras(59.914, 10.752, log)
    check('each of the three answers 203: three requests, the answers are used, and three lines — one a product', asked.length === 3 && Array.isArray(extras.alerts) && logged.map(l => l.context.product).sort().join() === 'airqualityforecast/0.1,metalerts/2.0,nowcast/2.0', logged)
    check('…and the read tells the screens', extras.retiring === true)
    extras = await X.readWeatherExtras(59.914, 10.752, log)
    extras = await X.readWeatherExtras(59.915, 10.752, log)
    check('more reads — the same position inside its waits (no request), then another position (three more): no line more', asked.length === 6 && logged.length === 3 && extras.retiring === true, [asked.length, logged.length])
    check('no line holds an address or a position', logged.every(l => !/lat|lon|59\.9|10\.7|https?:/.test(JSON.stringify(l))), logged)
    ;({ X } = reload())
    device()
    logged.length = 0
    asked.length = 0
    global.fetch = met(200)
    extras = await X.readWeatherExtras(59.914, 10.752, log)
    check('answers of 200: nothing logged, nothing said', asked.length === 3 && logged.length === 0 && extras.retiring === false, [asked.length, logged.length, extras.retiring])
    const api = read('src/features/home/api/metExtras.ts')
    check('each product\'s reader names its own product', /askMet\(NOWCAST, '', lat, lon, parseNowcast\)\.then\(known\('nowcast\/2\.0'\)\)/.test(api) && /askMet\(ALERTS, '&lang=en', lat, lon, parseAlerts\)\.then\(known\('metalerts\/2\.0'\)\)/.test(api) && /askMet\(AIR, '&areaclass=grunnkrets&filter_vars=AQI', lat, lon, parseAirQuality\)\.then\(known\('airqualityforecast\/0\.1'\)\)/.test(api))
    check('the logger reaches one place in the products\' file: the notice, after the three reads', (api.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').match(/\blog\b/g) || []).length === 3 && /if \(log\) logMetRetiring\(log\)/.test(api))

    // The forecast: the fact comes with the answer; the one reader's hook makes it known with the same notice.
    const W = require('../src/features/home/api/weatherApi')
    const forecast = status => async () => ({ ok: status >= 200 && status < 300, status, json: async () => fixture('locationforecast-oslo.json') })
    global.fetch = forecast(203)
    let data = await W.fetchWeather(59.914, 10.752)
    check('the forecast answers 203: it is used (the hours and the temperature are read) and marked', data.retiring === true && data.hours.length > 0 && typeof data.current.temp === 'number', data.retiring)
    global.fetch = forecast(200)
    data = await W.fetchWeather(59.914, 10.752)
    check('a forecast of 200 is not marked', data.retiring === false)
    global.fetch = realFetch
    delete global.localStorage

    const weatherHook = read('src/features/home/hooks/useWeather.ts'), hookText = read('src/features/home/hooks/useWeatherExtras.ts')
    check('the one forecast reader hands a 203 to the notice — its code loaded only then (Home\'s first download holds none of it)',
      /function knownRetiring\(answer: WeatherData\): WeatherData \{\s+if \(answer\.retiring\) void import\('\.\.\/api\/metNotice'\)\.then\(m => \{ m\.noteMetRetiring\('locationforecast\/2\.0'\); m\.logMetRetiring\(logError\) \}, \(\) => undefined\)\s+return answer\s+\}/.test(weatherHook) && /queryFn:\s+\(\) => readWeather\(lat, lon\)\.then\(knownRetiring\),/.test(weatherHook))
    check('the three products\' read is handed the app\'s error log by its hook', /return m\.readWeatherExtras\(lat, lon, logError\)/.test(hookText))
    check('both hooks log through the app\'s own logError (Developer → Errors)', [weatherHook, hookText].every(text => /^import \{ logError \} from '\.\.\/\.\.\/\.\.\/shared\/utils\/logError'$/m.test(text)))
    const importers = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f)).map(f => path.join('src', f).split(path.sep).join('/'))
      .filter(f => /^import (?!type )[^\n]*from '[^']*\/metNotice'/m.test(read(f)))
    check('only the on-demand products\' file imports the notice outright', importers.join() === 'src/features/home/api/metExtras.ts', importers)
    const details = read('src/features/home/components/WeatherDetails.tsx')
    check('the weather details say it in one quiet line above the credit — the popup and the widget are the one component — whichever product it was',
      /const \{ rain, air, airPlace, retiring \} = useWeatherExtras\(\)/.test(details) && /\{\(retiring \|\| data\.retiring\) && <p data-met-retiring className="text-micro text-fg-muted">MET is retiring this data version<\/p>\}\s+<DataCredit credit=\{MET_CREDIT\} \/>/.test(details) && /retiring: data\?\.retiring \?\? false,/.test(hookText) && /retiring: metRetiring\(\),/.test(api))
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
