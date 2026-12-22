#!/usr/bin/env node
/*
 * Verification — how often the same position asks MET Norway for its forecast (src/features/home/api/weatherApi.ts,
 * useWeather.ts). MET's Locationforecast documentation and Terms of Service (revised 05.11.2026): "Identical requests
 * should not be repeated more often than every 30 mins for the Nordic region, or every 3rd hour for the rest of the
 * world." The real module through sucrase, with a stand-in for the request and the clock.
 *
 * Run: node scripts/verify-weather-wait.cjs
 */
require('sucrase/register')
const fs = require('node:fs')
const path = require('node:path')

const W = require('../src/features/home/api/weatherApi')

let passed = 0, failed = 0
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`) }
}
const MIN = 60_000, HOUR = 60 * MIN

console.log('\n1 · The wait: 30 minutes in the Nordic box, 3 hours anywhere else')
check('the two waits are MET\'s: 30 minutes and 3 hours', W.WEATHER_WAIT_MS.nordic === 30 * MIN && W.WEATHER_WAIT_MS.elsewhere === 3 * HOUR)
for (const [place, lat, lon] of [['Oslo', 59.913, 10.752], ['Bergen', 60.393, 5.324], ['Tromsø', 69.649, 18.955], ['Stockholm', 59.329, 18.069], ['Helsinki', 60.17, 24.938], ['Copenhagen', 55.676, 12.568], ['Nordkapp', 71.17, 25.784]]) {
  check(`${place} is inside the box: 30 minutes`, W.inNordicBox(lat, lon) && W.weatherWaitMs(lat, lon) === 30 * MIN)
}
for (const [place, lat, lon] of [['Istanbul', 41.008, 28.978], ['London', 51.507, -0.128], ['Berlin', 52.52, 13.405], ['New York', 40.713, -74.006], ['Reykjavik (outside the box on purpose)', 64.147, -21.943], ['Longyearbyen (outside the box on purpose)', 78.223, 15.647], ['Tórshavn (outside the box on purpose)', 62.01, -6.771], ['Moscow', 55.756, 37.617], ['0, 0', 0, 0], ['the same latitude as Oslo, south of the equator', -59.913, 10.752]]) {
  check(`${place} is outside the box: 3 hours`, !W.inNordicBox(lat, lon) && W.weatherWaitMs(lat, lon) === 3 * HOUR)
}
check('a position that is no number waits the longer time', [[NaN, 10], [60, NaN], [undefined, undefined], [Infinity, 10]].every(([a, b]) => W.weatherWaitMs(a, b) === 3 * HOUR))
check('the box\'s edges are inside it; a step past each is outside', W.inNordicBox(54.5, 4) && W.inNordicBox(71.5, 31.5) && !W.inNordicBox(54.499, 10) && !W.inNordicBox(71.501, 10) && !W.inNordicBox(60, 3.999) && !W.inNordicBox(60, 31.501))

async function main() {
  console.log('\n2 · A position is never asked again inside its wait')
  const world = (startAt = Date.parse('2026-12-22T10:00:00Z')) => {
    const w = { now: startAt, asked: [], fail: false }
    w.read = W.weatherReader(async (lat, lon) => {
      w.asked.push({ lat, lon, at: w.now })
      w.now += 800 // the request takes a moment: the wait counts from when it was sent
      if (w.fail) throw new Error('Weather API 503')
      return { fetchedAt: new Date(w.now).toISOString(), n: w.asked.length }
    }, () => w.now)
    return w
  }
  let w = world()
  const first = await w.read(59.913, 10.752)
  const again = await w.read(59.913, 10.752)
  check('a second read right away asks nothing and gives the last answer back (the same object, so nothing redraws)', w.asked.length === 1 && again === first)
  w.now = w.asked[0].at + 30 * MIN - 1
  check('one millisecond before 30 minutes (from when the request was sent): still the last answer', (await w.read(59.913, 10.752)) === first && w.asked.length === 1)
  w.now = w.asked[0].at + 30 * MIN
  const second = await w.read(59.913, 10.752)
  check('at 30 minutes it asks again', w.asked.length === 2 && second.n === 2 && w.asked[1].at - w.asked[0].at === 30 * MIN)
  // Many reads at once, from every way in (the timer, the front, Refresh, a second screen): one answer, no request.
  w.now += 5 * MIN
  const many = await Promise.all(Array.from({ length: 8 }, () => w.read(59.913, 10.752)))
  check('eight reads five minutes later ask nothing', w.asked.length === 2 && many.every(a => a === second))

  w = world()
  const together = await Promise.all(Array.from({ length: 6 }, () => w.read(59.913, 10.752)))
  check('six reads at the same moment, before any answer, are one request', w.asked.length === 1 && together.every(a => a === together[0]))

  w = world()
  await w.read(41.008, 28.978)
  w.now = w.asked[0].at + 3 * HOUR - 1
  await w.read(41.008, 28.978)
  check('outside the Nordic box the wait is 3 hours: 2 h 59 min 59.999 s after the request nothing is asked', w.asked.length === 1)
  w.now = w.asked[0].at + 3 * HOUR
  await w.read(41.008, 28.978)
  check('…and at 3 hours it asks again', w.asked.length === 2)
  w.now = w.asked[1].at + 31 * MIN
  await w.read(41.008, 28.978)
  check('…31 minutes later (the Nordic wait) is still too soon there', w.asked.length === 2)

  w = world()
  await w.read(59.913, 10.752)
  await w.read(59.914, 10.752)
  await w.read(59.913, 10.752)
  check('each position has its own wait: another position is asked, the first is not asked again', w.asked.length === 2 && w.asked[1].lat === 59.914)

  w = world()
  w.fail = true
  const e1 = await w.read(59.913, 10.752).then(() => null, e => e.message)
  const e2 = await w.read(59.913, 10.752).then(() => null, e => e.message)
  check('a request that failed with no answer to show is not remembered: the next read tries again, as before', e1 === 'Weather API 503' && e2 === 'Weather API 503' && w.asked.length === 2)
  w.fail = false
  const ok = await w.read(59.913, 10.752)
  w.fail = true
  w.now = w.asked[2].at + 10 * MIN
  check('…and once there is an answer, a read inside the wait shows it without a request (a failing MET is not asked either)', (await w.read(59.913, 10.752)) === ok && w.asked.length === 3)
  w.now = w.asked[2].at + 30 * MIN
  const e3 = await w.read(59.913, 10.752).then(() => null, e => e.message)
  check('after the wait a failing request is an error again (the screen keeps what the query already holds)', e3 === 'Weather API 503' && w.asked.length === 4)

  w = world()
  for (let i = 0; i < 25; i++) await w.read(60 + i / 1000, 10)
  const before = w.asked.length
  await w.read(60 + 24 / 1000, 10)
  await w.read(60, 10)
  check('only the last 20 positions are remembered (a phone on the move): the newest is still held, the oldest is asked again', before === 25 && w.asked.length === 26 && w.asked[25].lat === 60)

  console.log('\n2b · What a screen asks of the memory, and sign-out')
  w = world()
  check('before any answer there is nothing kept', w.read.kept(59.913, 10.752) === null)
  const held = await w.read(59.913, 10.752)
  check('inside the wait the position\'s answer is kept (a Refresh would ask nothing); another position has none', w.read.kept(59.913, 10.752) === held && w.read.kept(59.914, 10.752) === null && w.asked.length === 1)
  w.now = w.asked[0].at + 30 * MIN
  check('once the wait is over nothing is kept (a Refresh reads again)', w.read.kept(59.913, 10.752) === null)
  w = world()
  await w.read(59.913, 10.752)
  await w.read(41.008, 28.978)
  w.read.forget()
  check('forget (sign-out) drops every stored answer: nothing is kept for any position', w.read.kept(59.913, 10.752) === null && w.read.kept(41.008, 28.978) === null)
  await w.read(59.913, 10.752)
  check('…and the next read asks again, although the wait had not run out', w.asked.length === 3)
  {
    // A read still under way when the account signs out: its answer goes to whoever waited, but is never stored.
    let land
    const asked = []
    const read = W.weatherReader((lat, lon) => { asked.push([lat, lon]); return new Promise(resolve => { land = resolve }) }, () => 1_000_000)
    const waiting = read(59.913, 10.752)
    read.forget()
    land({ fetchedAt: '2026-12-22T10:00:00.000Z', n: 1 })
    const got = await waiting
    check('a read under way at sign-out is not stored when it lands: nothing kept, and the next read asks again instead of joining it', got.n === 1 && read.kept(59.913, 10.752) === null && (read(59.913, 10.752), asked.length === 2), asked.length)
    land({ fetchedAt: '2026-12-22T10:00:01.000Z', n: 2 })
    await new Promise(resolve => setTimeout(resolve, 0))
    check('…the read made after it is stored as usual', read.kept(59.913, 10.752)?.n === 2)
  }
  {
    const M = require('../src/features/home/api/weatherMemory')
    let calls = 0
    M.onForgetWeather(() => { calls++ })
    M.onForgetWeather(() => { calls += 10 })
    M.forgetWeather()
    check('weatherMemory: forgetWeather runs every registered forget', calls === 11)
    const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
    const account = read('src/security/accountState.ts')
    const clear = account.slice(account.indexOf('export async function clearAccountState'))
    check('sign-out forgets the weather beside the kept answers (clearAccountState), without loading the weather\'s code into the shell', /import \{ forgetWeather \} from '\.\.\/features\/home\/api\/weatherMemory'/.test(account) && clear.indexOf('forgetKeptAnswers()') > 0 && clear.indexOf('forgetWeather()') > clear.indexOf('forgetKeptAnswers()') && clear.indexOf('forgetWeather()') < clear.indexOf('useCalendarStore') && !/weatherApi|useWeather/.test(account) && !/^import /m.test(read('src/features/home/api/weatherMemory.ts')))
    const hookText = read('src/features/home/hooks/useWeather.ts')
    check('the one reader registers its forget', /^const readWeather = weatherReader\(\)\nonForgetWeather\(readWeather\.forget\)$/m.test(hookText))
    check('Refresh inside the wait says its result instead of spinning: "Forecast is current · checked HH:MM" (the app\'s toast and time format); after the wait it reads again', /const current = readWeather\.kept\(lat, lon\)\s+if \(current\) toast\.info\(`Forecast is current · checked \$\{formatTime\(current\.fetchedAt\)\}`\)\s+else void refetch\(\)/.test(hookText) && /import \{ formatTime \} from '\.\.\/\.\.\/\.\.\/shared\/utils\/dateFormat'/.test(hookText) && /import \{ toast \} from '\.\.\/\.\.\/\.\.\/app\/store'/.test(hookText))
    check('the widget\'s Refresh button is that refresh (Retry after an error still reads)', /onRefresh=\{refresh\}/.test(read('src/features/home/components/WeatherWidget.tsx')) && !/onRefresh=\{\(\) => refetch\(\)\}/.test(read('src/features/home/components/WeatherWidget.tsx')))
    const { formatTime } = require('../src/shared/utils/dateFormat')
    check('the time is HH:MM, 24 h', /^\d{2}:\d{2}$/.test(formatTime('2026-12-22T15:07:00')) && formatTime('2026-12-22T15:07:00') === '15:07')
  }

  console.log('\n3 · The hook uses it for every read')
  const hook = fs.readFileSync(path.join(__dirname, '..', 'src/features/home/hooks/useWeather.ts'), 'utf8')
  check('one reader for the whole app, and the query reads only through it (never fetchWeather directly)', /^const readWeather = weatherReader\(\)$/m.test(hook) && /queryFn:\s+\(\) => readWeather\(lat, lon\)/.test(hook) && !/fetchWeather/.test(hook))
  check('an answer stays fresh for the position\'s wait, so the front and a new screen do not ask sooner', /const wait = weatherWaitMs\(lat, lon\)/.test(hook) && /staleTime: wait,/.test(hook) && !/STALE\./.test(hook))
  check('the timer is never faster than the wait (a caller may only slow it)', /refetchInterval: Math\.max\(refetchInterval \|\| 0, wait \+ TICK_MARGIN_MS\)/.test(hook))
  const persist = fs.readFileSync(path.join(__dirname, '..', 'src/shared/query/persistRules.ts'), 'utf8')
  check('the weather is still never kept on the device (where the phone is): the last answers live in memory only', /NEVER_KEPT[\s\S]*'weather'/.test(persist) && !/localStorage|sessionStorage|indexedDB/.test(fs.readFileSync(path.join(__dirname, '..', 'src/features/home/api/weatherApi.ts'), 'utf8')))
  const used = fs.readdirSync(path.join(__dirname, '..', 'src'), { recursive: true }).filter(f => /\.(ts|tsx)$/.test(f)).filter(f => /fetchWeather\(/.test(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')))
  check('nothing else in the app calls fetchWeather', used.join() === path.join('features', 'home', 'api', 'weatherApi.ts'), used)

  console.log('\n4 · The credits the data licences ask for')
  check('MET Norway: named, with CC BY 4.0 and a link to the licence', W.MET_CREDIT.source === 'MET Norway' && W.MET_CREDIT.licence === 'CC BY 4.0' && W.MET_CREDIT.href === 'https://creativecommons.org/licenses/by/4.0/')
  const ruter = fs.readFileSync(path.join(__dirname, '..', 'src/features/home/api/ruterApi.ts'), 'utf8')
  check('Entur: named, with NLOD and a link to the licence', /ENTUR_CREDIT = \{ what: 'Transit data', source: 'Entur', licence: 'NLOD', href: 'https:\/\/data\.norge\.no\/nlod\/en\/2\.0' \}/.test(ruter))
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
  check('the weather details (the widget and the phone popup) and the transit popup each show their credit once', (read('src/features/home/components/WeatherDetails.tsx').match(/<DataCredit credit=\{MET_CREDIT\}/g) || []).length === 1 && (read('src/features/home/components/TransitPanel.tsx').match(/<DataCredit credit=\{ENTUR_CREDIT\}/g) || []).length === 1)
  check('the credit line is muted text with the licence as a link that opens outside the app', /text-micro text-fg-faint/.test(read('src/features/home/components/DataCredit.tsx')) && /target="_blank" rel="noopener noreferrer"/.test(read('src/features/home/components/DataCredit.tsx')))

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
