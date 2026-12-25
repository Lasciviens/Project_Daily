#!/usr/bin/env node
/* Verification — what a start no longer does twice (docs/platform-shell.md → "The work of a start"), on the real modules:
 * dates written by hand, "is the page settled" looked at together, a phone's layout known without measuring, the header
 * art measured only when its header changed. Run: node scripts/verify-start-work.cjs */
require('sucrase/register')
const fs = require('fs'), path = require('path')
const { format } = require('date-fns')
const { QueryClient } = require('@tanstack/react-query')
const code = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')
let passed = 0, failed = 0
const check = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) } }
const wait = ms => new Promise(r => setTimeout(r, ms))

console.log('Dates')
{
  const { formatLocalDate, shiftDateStr, localDayOf } = require('../src/shared/utils/dateUtils.ts')
  const bad = []
  for (let i = 0; i < 4000; i++) { const d = new Date(1995, 0, 1, 0, 0, 0); d.setMinutes(i * 60 * 71 + i); if (formatLocalDate(d) !== format(d, 'yyyy-MM-dd')) bad.push(d.toISOString()) }
  check('4,000 moments over 32 years get the day date-fns gives them, nights and clock changes among them', bad.length === 0, bad.slice(0, 3))
  let threw = false; try { formatLocalDate(new Date('no date')) } catch (e) { threw = e instanceof RangeError }
  check('no date is still an error, never "NaN-NaN-NaN"', threw && localDayOf('no date') === null)
  check('a day on is a day on, over a year\'s end and a leap day', shiftDateStr('2026-12-31', 1) === '2027-01-01' && shiftDateStr('2028-02-28', 1) === '2028-02-29')
}

async function settled() {
  console.log('Is the page settled?')
  const { whenQuiet } = require('../src/shared/utils/whenIdle.ts')
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  let looks = 0; const count = qc.isFetching.bind(qc); qc.isFetching = (...a) => { looks++; return count(...a) }
  const read = (k, ms) => qc.fetchQuery({ queryKey: [k], queryFn: () => wait(ms).then(() => k) })
  let ran = 0; const t0 = Date.now(); whenQuiet(qc, () => { ran = Date.now() - t0 })
  await Promise.all(Array.from({ length: 60 }, (_, i) => read(`a${i}`, 20 + i * 4)))
  const during = looks
  check('sixty reads are looked at a few times, not at each word of the cache', during <= 8, during)
  check('nothing runs while they are read', ran === 0)
  await wait(250); void read('late', 300)
  await wait(400)
  check('a read that begins meanwhile puts it off', ran === 0, ran)
  await wait(700)
  check('half a second after the last one it runs, once', ran > 1000 && ran < 1700, ran)
  let stopped = 0; const stop = whenQuiet(qc, () => { stopped++ }); stop(); await wait(700)
  check('called off, it never runs', stopped === 0)
}

console.log('A phone\'s layout')
{
  const step = code(fs.existsSync(path.join(__dirname, '../src/shared/ui/usePageStep.ts')) ? 'src/shared/ui/usePageStep.ts' : 'src/shared/ui/usePageStep.tsx')
  check('one column is known from the window alone; anything wider is measured before the first paint', /stepFor\(window\.innerWidth, layouts\) === 1 \? 1 : null/.test(step) && /useState<PageStep \| null>\(\(\) => onlyStep\(layouts\)\)/.test(step) && /if \(onlyStep\(layoutsRef\.current\) === null \|\| typeof ResizeObserver === 'undefined'\) read\(\)/.test(step))
  const { boardStepForWidth, pageStepForWidth } = require('../src/shared/ui/pageBoardRules.ts')
  const boards = [{ 1: ['a'] }, { 1: ['a'], 2: { columns: [['a'], ['b']], early: true, main: '40rem' } }]
  const ups = boards.every(l => { let last = 1; for (let w = 200; w < 3000; w += 7) { const s = boardStepForWidth(w, l, 16); if (s < last) return false; last = s } return true })
  check('a narrower board never has more columns than the window would, so one column stays one', ups && pageStepForWidth(402, 16) === 1 && pageStepForWidth(874, 16) === 1)
  check('the day\'s list is drawn at once where it can only be one column', /surelyNarrower\(54\)/.test(code('src/features/daily/components/DayAgenda.tsx')) && /loading=\{!settled \|\| !colsKnown\}/.test(code('src/features/daily/components/DayAgenda.tsx')))
}

console.log('The header art')
{
  const art = code('src/shared/ui/useHeroArt.ts')
  check('is measured again only when its header changed', /if \(w\.changes\.takeRecords\(\)\.length > 0\) measure\(\)\s+return/.test(art) && /changes\.observe\(content, \{ childList: true, characterData: true, attributes: true, subtree: true \}\)/.test(art))
  check('…or its host, its element or the font did, and the watch ends with the page', /if \(w && w\.host === host && w\.content === content\)/.test(art) && /size\.observe\(host\)/.test(art) && /fonts\?\.ready\.then\(measure\)\s+return stop/.test(art))
}

settled().then(() => { console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0) })
