require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { resolveWatchedAt, seriesWatchedDates, middayIso, watchedWhenLabel, watchedWhenOptions, offersSpread, UNKNOWN_EPISODE_WATCHED_AT } = require('../src/features/media/watchedWhen.ts')
process.env.TZ = 'Europe/Oslo'
const now = '2026-09-30T10:00:00.000Z'
let n = 0
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++ }
eq(resolveWatchedAt({ kind: 'now' }, '2020-01-01', 'episode', now), now, 'now')
eq(resolveWatchedAt({ kind: 'other', iso: '2025-05-05T20:00:00.000Z' }, null, 'movie', now), '2025-05-05T20:00:00.000Z', 'other')
eq(resolveWatchedAt({ kind: 'unknown' }, null, 'movie', now), null, 'movie unknown = null')
eq(resolveWatchedAt({ kind: 'unknown' }, null, 'episode', now), UNKNOWN_EPISODE_WATCHED_AT, 'episode unknown = epoch')
eq(resolveWatchedAt({ kind: 'release' }, '2024-03-01', 'movie', now), middayIso('2024-03-01'), 'release date')
eq(resolveWatchedAt({ kind: 'release' }, null, 'episode', now), now, 'release unknown -> now')
eq(resolveWatchedAt({ kind: 'release' }, '2027-01-01', 'episode', now), now, 'future release -> now')
eq(middayIso('2024-03-01').slice(0, 10), '2024-03-01', 'midday keeps the day')
eq(watchedWhenLabel({ kind: 'other', iso: '2025-05-05T20:00:00.000Z' }), 'on 05.05.2025', 'label DD.MM.YYYY')
{
  const r = seriesWatchedDates({ kind: 'release' }, '2010-04-01', '2015-06-20', now)
  eq(r.started_at.slice(0, 10), '2010-04-01', 'series release: start = first air day')
  eq(r.finished_at.slice(0, 10), '2015-06-20', 'series release: finish = last air day, not today')
  eq(seriesWatchedDates({ kind: 'unknown' }, '2010-04-01', '2015-06-20', now).finished_at, null, 'series unknown -> no dates')
  eq(seriesWatchedDates({ kind: 'now' }, '2010-04-01', '2015-06-20', now).finished_at, now, 'series now -> now')
  eq(seriesWatchedDates({ kind: 'other', iso: '2025-05-05T12:00:00.000Z' }, null, null, now).finished_at, '2025-05-05T12:00:00.000Z', 'series other')
}
// The options: Spread over dates is the 5th, and only for several episodes
// (a selection, Up to here, Watched again, Change date, completing a series).
eq(watchedWhenOptions(false), ['now', 'release', 'other', 'unknown'], 'one title or episode: the four Trakt answers')
eq(watchedWhenOptions(true), ['now', 'release', 'other', 'unknown', 'spread'], 'several episodes: Spread over dates is the 5th option')
eq(offersSpread(1), false, 'one episode (or a movie): nothing to spread')
eq(offersSpread(2), true, 'two episodes: spread offered')
eq(offersSpread(0), false, 'no episodes: not offered')

// One sheet, never a copy: its labels live only in WatchedWhenSheet.tsx, and
// every screen asks through useWatchedWhenPrompt.
{
  const src = path.join(__dirname, '..', 'src')
  const files = []
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p) } }
  walk(src)
  const rel = p => path.relative(src, p).split(path.sep).join('/')
  const withLabel = files.filter(f => /['"`>]Unknown date['"`<]/.test(fs.readFileSync(f, 'utf8'))).map(rel)
  eq(withLabel, ['features/media/components/WatchedWhenSheet.tsx'], 'the when-watched options are written once')
  const renderers = files.filter(f => /<WatchedWhenSheet\b/.test(fs.readFileSync(f, 'utf8'))).map(rel)
  eq(renderers, ['features/media/hooks/useWatchedWhenPrompt.tsx'], 'only the hook renders the sheet')
}
// A tap answers for good, so half of a double tap is none (29.12.2026: "Unknown date" had been answered by the second tap on Completed).
{
  const src = f => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8')
  let listener = null, now = 1000
  const before = { document: global.document, performance: Object.getOwnPropertyDescriptor(global, 'performance') }
  global.document = { addEventListener: (type, fn, capture) => { eq([type, capture], ['click', true], 'heard before anything on the page') ; listener = fn } }
  Object.defineProperty(global, 'performance', { value: { now: () => now }, configurable: true })
  const { dropStrayTap, STRAY_TAP_MS } = require('../src/shared/ui/strayTap')
  const click = detail => { let stopped = false; listener({ detail, preventDefault() {}, stopPropagation() { stopped = true } }); return stopped }
  dropStrayTap()
  eq([click(1), click(0)], [true, false], 'a tap right after is dropped, Enter and a screen reader never are')
  now += STRAY_TAP_MS + 1
  eq(click(1), false, 'a moment later every tap counts again')
  Object.defineProperty(global, 'performance', before.performance); global.document = before.document
  const sheet = src('src/features/media/components/WatchedWhenSheet.tsx')
  eq([/useEffect\(\(\) => \{ dropStrayTap\(\) \}, \[\]\)/.test(sheet), /dropStrayTap\(\)\s*onDone\(\{ kind \}\)/.test(sheet), (sheet.match(/onDone\(\{ kind/g) ?? []).length === (sheet.match(/dropStrayTap\(\);?\s*onDone\(\{ kind/g) ?? []).length], [true, true, true], 'the sheet drops it as it comes up and as it goes')
  // The local day: in the first hours of an Oslo day the UTC one is yesterday, on New Year's night last year.
  eq([/const day = \(iso: string \| null\) => localDayOf\(iso\) \?\? ''/.test(src('src/features/books/components/BookSheet.tsx')), /toISOString\(\)\.slice\(0, 10\)/.test(src('src/features/media/hooks/useNextEpisode.ts'))], [true, false], 'a book\'s dates and "is it out yet" go by the local day')
}

console.log(`verify-watched-when: ${n} assertions passed`)
