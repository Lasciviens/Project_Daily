// The same made-up rows read twice: by the app's own rules (the modules Books, Media, Games, Training and Health draw
// with) and by migration 255's goals_progress. Used by scripts/verify-db-goals.mjs.
//
// The rows are drawn from a fixed series of numbers (the same on every run), around the running year and the one before:
// both edges of a year on Oslo's clock, days without anything, readings sent again, a manual night, a garbled time, a
// weight typed by hand, a platform left out of the Games stats.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
require('sucrase/register')
const { transform } = require('sucrase')

export const OWNER = '00000000-0000-0000-0000-000000000001'

/** mulberry32: a small seeded generator, so a failure is the same failure again. */
function series(seed) {
  let a = seed >>> 0
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** The app's modules, required as they are. `reviewData` (Media's rows → the year review's inputs) sits in a hook file, so its text is read out of it. */
export function appRules(root) {
  const src = f => require(join(root, 'src', f))
  const hook = readFileSync(join(root, 'src/features/media/hooks/useYearReview.ts'), 'utf8')
  const from = hook.indexOf('function reviewData('), to = hook.indexOf("/** Personal's Watching card")
  if (from < 0 || to < from) throw new Error("useYearReview.ts no longer has reviewData before Personal's Watching card")
  const text = transform(`const names = (g) => (g ?? []).map(x => x.name)\n${hook.slice(from, to)}\nreturn reviewData`, { transforms: ['typescript'] }).code
  return {
    books: src('features/books/readingAggregate.ts'), review: src('features/media/yearReview.ts'), reviewData: new Function(text)(),
    games: src('features/games/test-game/testGameModel.ts'), analytics: src('features/games/test-game/components/tgAnalyticsModel.ts'),
    prefs: src('features/games/prefs/gamesPrefs.ts'), workouts: src('features/training/workoutDates.ts'), progress: src('features/training/progressAggregate.ts'),
    health: src('features/health/healthAggregate.ts'), windows: src('features/health/healthWindowStats.ts'), weight: src('features/health/bodyweight.ts'),
    dates: src('shared/utils/dateUtils.ts'),
  }
}

const DAY = 864e5
const iso = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', '+00:00')

/** One account's rows, table by table. `year`: the running one; `now`: this moment. */
export function madeUpRows({ dates }, seed, year, now) {
  const r = series(seed)
  const pick = xs => xs[Math.floor(r() * xs.length)]
  const int = (a, b) => a + Math.floor(r() * (b - a + 1))
  let n = 0
  const id = () => `${(seed % 65536).toString(16).padStart(8, '0')}-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`
  const localDay = ms => dates.formatLocalDate(new Date(ms))
  const from = new Date(year - 1, 0, 1).getTime() - 12 * DAY
  /** Any moment from before last year to a little after now; often close to a new year's midnight. */
  const moment = () => (r() < 0.15 ? new Date(pick([year - 1, year]), 0, 1).getTime() + (r() - 0.5) * 6 * 36e5 : from + r() * (now + 2 * DAY - from))
  const past = () => Math.min(moment(), now)
  const u = { user_id: OWNER }
  const t = {}

  t.books = Array.from({ length: 60 }, () => ({ ...u, id: id(), title: 'A made-up book', kind: r() < 0.15 ? 'news' : 'book', read_status: 'finished', finished_at: r() < 0.2 ? null : iso(past()), created_at: iso(from) }))
  t.reading_page_events = Array.from({ length: 900 }, (_, i) => ({ ...u, book_id: pick(t.books).id, page: i, started_at: iso(past()), duration_seconds: int(0, 900) }))
  t.hevy_workouts = Array.from({ length: 260 }, (_, i) => ({ ...u, id: `w-${seed}-${i}`, title: 'Upper A', start_time: r() < 0.1 ? null : iso(past()), hevy_created_at: iso(past()), hevy_updated_at: iso(now) }))

  // Films and series: with watches (some twice, some unknown), without any (the entry's own date and status).
  t.movies = Array.from({ length: 70 }, (_, i) => ({ id: id(), tmdb_id: 7_000_000 + (seed % 1000) * 200 + i, title: `Film ${i}`, genres: [] }))
  t.user_movie_entries = t.movies.map(m => ({ ...u, id: id(), movie_id: m.id, status: pick(['completed', 'completed', 'watching', 'dropped', 'wishlist']), watched_at: r() < 0.3 ? null : iso(past()), repeat_count: int(0, 1) }))
  t.media_watches = t.user_movie_entries.flatMap(e => (r() < 0.35 ? [] : Array.from({ length: int(1, 3) }, () => ({ ...u, id: id(), kind: 'movie', movie_entry_id: e.id, watched_at: r() < 0.1 ? null : iso(past()) }))))
  t.tv_series = Array.from({ length: 8 }, (_, i) => ({ id: id(), tmdb_id: 8_000_000 + (seed % 1000) * 200 + i, title: `Show ${i}`, genres: [] }))
  t.user_tv_entries = t.tv_series.map(s => ({ ...u, id: id(), tv_series_id: s.id, status: 'watching' }))
  t.user_tv_episodes = t.user_tv_entries.flatMap(e => Array.from({ length: 30 }, (_, i) => ({ ...u, id: id(), tv_entry_id: e.id, tv_series_id: e.tv_series_id, season_number: 1 + Math.floor(i / 10), episode_number: 1 + (i % 10), watched_at: r() < 0.1 ? null : iso(past()), repeat_count: 0 })))
  for (const e of t.user_tv_episodes) {
    if (r() < 0.3) continue
    for (let k = int(1, 2); k > 0; k--) t.media_watches.push({ ...u, id: id(), kind: 'episode', episode_id: e.id, tv_series_id: e.tv_series_id, season_number: e.season_number, episode_number: e.episode_number, watched_at: iso(past()) })
  }

  const systems = ['ps2', 'PS 2', 'PlayStation 2', 'psx', 'PlayStation', 'GameCube', 'gc', 'SNES', 'Arcade', 'mame', 'Steam', 'All', 'PC 98', '']
  t.games = Array.from({ length: 140 }, (_, i) => ({ ...u, id: id(), title: `Game ${i}`, play_status: pick(['completed', 'completed', 'completed', 'playing', 'backlog', 'hidden']), library: pick(['retro', 'retro', 'steam', 'playstation']), finished_at: r() < 0.15 ? null : iso(moment()) }))
  t.game_platforms = t.games.filter(g => g.library === 'retro' && r() < 0.9).flatMap(g => { const main = r() < 0.8; return Array.from({ length: int(1, 2) }, (_, i) => ({ ...u, id: id(), game_id: g.id, system: pick(systems), is_primary_variant: main && i === 1 })) })
  t.games_prefs = [{ ...u, prefs: pick([{ excluded_platforms: ['ps2', 'fbneo', ' steam ', 'all', 7] }, { excludedPlatforms: ['psx', 'pc98', 'unknown', 'playstation'] }, {}, { excluded_platforms: 'ps2' }]) }]

  // Apple Health: hours sent once, again under another source, or as it grew; a day minute by minute; days without a Watch.
  const hour = (metric, at, qty, minute, source, extra = {}) => ({ ...u, id: id(), metric_name: metric, date: localDay(at), recorded_at: iso(at + minute * 6e4 + (extra.second ?? 0) * 1000), unit: 'count', source, value: 'value' in extra ? extra.value : { qty } })
  t.health_metrics = []
  for (let d = from; d < now; d += DAY) {
    if (r() < 0.25) continue
    const midnight = new Date(new Date(d).getFullYear(), new Date(d).getMonth(), new Date(d).getDate()).getTime()
    const minutely = r() < 0.05
    for (let h = 0; h < 24; h += int(1, 6)) {
      const at = midnight + h * 36e5
      if (at > now) break
      for (const [metric, size] of [['step_count', 900], ['walking_running_distance', 0.8]]) {
        const qty = Math.round(r() * size * 1000) / 1000
        if (minutely) { for (let m = 0; m < 60; m += int(3, 11)) for (let k = int(1, 2); k > 0; k--) t.health_metrics.push(hour(metric, at, Math.round(r() * size) / 12, m, `Watch${k}`, { second: k })) }
        else {
          t.health_metrics.push(hour(metric, at, qty, 0, 'Watch|Phone'))
          if (r() < 0.3) t.health_metrics.push(hour(metric, at, qty + r(), 0, 'Watch'))
          if (r() < 0.3) t.health_metrics.push(hour(metric, at, qty * 2 * r(), int(1, 59), 'Watch'))
          if (r() < 0.02) t.health_metrics.push(hour(metric, at, 0, 30, 'Odd', { value: { qty: 'many' } }))
        }
      }
    }
  }
  const clock = ms => { const x = new Date(ms), p = v => String(v).padStart(2, '0'), o = -x.getTimezoneOffset(); return `${localDay(ms)} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())} +${p(Math.floor(o / 60))}${p(o % 60)}` }
  // A night that began before midnight can be stored under the day before (the new year's first one always is, here).
  const sleep = (at, source, value) => t.health_metrics.push({ ...u, id: id(), metric_name: 'sleep_analysis', date: localDay(localDay(at).endsWith('-01-01') || r() < 0.03 ? at - DAY : at), recorded_at: iso(at + t.health_metrics.length % 50 * 1000), unit: 'hr', source, value })
  for (let d = from; d < now - DAY; d += DAY) {
    const what = r(), bed = d - (new Date(d).getHours() * 36e5) - 60 * 6e4 + r() * 90 * 6e4, wake = bed + (5 + r() * 4) * 36e5
    if (wake > now || what < 0.15) continue
    const hours = Math.round(((wake - bed) / 36e5 - r()) * 100) / 100
    const whole = { totalSleep: hours, core: hours * 0.6, rem: hours * 0.2, deep: hours * 0.2, awake: 0.3, sleepStart: clock(bed), sleepEnd: clock(wake) }
    if (what < 0.25) { for (const s of ['Core', 'REM', 'Deep', 'Awake', 'Asleep', 'Unknown']) sleep(wake, 'Watch', { value: s, qty: Math.round(r() * 200) / 100 }); continue }
    if (what < 0.28) { sleep(wake, 'Watch', { value: 'Awake', qty: 0.4 }); continue }
    sleep(wake, 'Watch', whole)
    if (r() < 0.2) sleep(wake, 'Watch|Phone', whole)                                                                 // the same again
    if (r() < 0.2) sleep(wake, 'Watch', { ...whole, totalSleep: hours / 2, sleepStart: clock(bed + (wake - bed) * r() * 0.5) }) // a part of it
    if (r() < 0.2) { const end = wake + (0.2 + r() * 3) * 36e5; if (end < now) sleep(end, 'Watch', { totalSleep: Math.round(r() * 300) / 100, sleepStart: clock(wake - r() * 20 * 6e4), sleepEnd: clock(end) }) } // back to sleep
    if (r() < 0.04) sleep(wake, 'manual', pick([{ totalSleep: 7.25 }, { value: 'Asleep', qty: 6.5 }]))
    if (r() < 0.03) sleep(wake, 'Watch', { totalSleep: 1.5, sleepStart: 'last night', sleepEnd: pick(['2026-13-45 99:99:99 +0200', 'morning', null]) })
  }
  // Weights: the scale, its report, a hand-typed one in Hevy or in Hevy's copy in Apple Health; some that can't be.
  let kg = 84
  t.body_composition_reports = []; t.hevy_body_measurements = []
  for (let d = from; d < now; d += DAY) {
    kg += (r() - 0.52) * 0.3
    const at = d - new Date(d).getHours() * 36e5 + 7 * 36e5 + int(0, 50) * 6e4
    if (at > now) break
    const row = (qty, source, plus) => t.health_metrics.push({ ...u, id: id(), metric_name: 'weight_body_mass', date: localDay(at), recorded_at: iso(at + plus * 6e4), unit: 'kg', source, value: { qty } })
    const kgOf = () => Math.round((kg + r() * 0.6) * 10) / 10
    if (r() < 0.35) row(kgOf(), 'Scale App', 0)
    if (r() < 0.1) row(kgOf(), 'Scale App|Hevy', 3)
    if (r() < 0.15) row(kgOf(), pick(['Hevy', 'Hevy | Hevy', 'My Hevy app', 'Heavyweight']), 5)
    if (r() < 0.05) row(pick([8.2, 812, 'x']), 'Scale App', 9)
    if (r() < 0.1) t.body_composition_reports.push({ ...u, id: id(), measured_at: iso(at + int(-9, 14) * 36e5), weight_kg: kgOf() })
    if (r() < 0.15) t.hevy_body_measurements.push({ ...u, id: id(), date: localDay(at), weight_kg: r() < 0.1 ? null : kgOf(), updated_at: iso(at + 36e5) })
  }
  // The table holds one row per metric, moment and source.
  const seen = new Set()
  t.health_metrics = t.health_metrics.filter(m => { const key = `${m.metric_name}|${m.recorded_at}|${m.source}`; return !seen.has(key) && seen.add(key) })
  return t
}

/** What the app shows of `year` from those rows: goals_progress's own columns, by kind. */
export function appFigures(app, t, year, today) {
  const from = `${year}-01-01`, last = `${year}-12-31`, to = last < today ? last : today
  const byAt = (a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at) || (a.id < b.id ? -1 : 1)
  const metric = (name, first) => t.health_metrics.filter(p => p.metric_name === name && p.date >= first && p.date <= to).sort(byAt)
  const mean = (kind, days, complete) => { const s = app.windows.summarizeWindow(kind, days, { from, to, today, todayComplete: complete }); return { value: s.value, days: s.daysCounted, total: s.total } }

  const watchesOf = (key, id) => { const w = t.media_watches.filter(x => x[key] === id).map(x => ({ watched_at: x.watched_at })); return w }
  const movieEntries = t.user_movie_entries.map(e => ({ ...e, movie: { ...t.movies.find(m => m.id === e.movie_id) }, watches: watchesOf('movie_entry_id', e.id) }))
  const tvEntries = t.user_tv_entries.map(e => ({ ...e, tv_series: t.tv_series.find(s => s.id === e.tv_series_id) }))
  const rows = t.user_tv_episodes.filter(e => e.watched_at).map(e => ({ ...e, watches: watchesOf('episode_id', e.id) }))
  const { movies, episodes, shows } = app.reviewData(movieEntries, tvEntries, rows)
  const review = app.review.buildYearReview(year, movies, episodes, shows)

  const at = new Date(`${today}T12:00:00`).getTime()
  const games = app.prefs.countedGames(app.games.deriveGames(t.games.map(g => ({
    ...g, platforms: t.game_platforms.filter(p => p.game_id === g.id).sort((a, b) => Number(b.is_primary_variant) - Number(a.is_primary_variant) || (a.id < b.id ? -1 : 1)),
  }))), app.prefs.normalizeGamesPrefs(t.games_prefs[0].prefs).excludedPlatforms)
  const running = year === Number(today.slice(0, 4))
  const start = running ? app.analytics.windowStart('year', at) : new Date(year, 0, 1).getTime()
  const end = running ? app.analytics.windowEnd(at) : new Date(year + 1, 0, 1).getTime()

  const steps = mean('sum', app.health.computeDailySeries('step_count', metric('step_count', from)), false)
  const km = app.health.computeDailySeries('walking_running_distance', metric('walking_running_distance', from))
  const nightRows = metric('sleep_analysis', app.windows.addDaysIso(from, -1)).filter(p => { const k = app.health.sleepNightKey(p); return k >= from && k <= to })
  const sleep = mean('average', app.health.computeSleepSummary(nightRows).map(x => ({ date: x.date, value: x.total })), true)
  const apple = app.weight.splitAppleBodyRows(metric('weight_body_mass', from).map(p => ({ metric: p.metric_name, date: p.date, at: p.recorded_at, source: p.source, qty: typeof p.value.qty === 'number' ? p.value.qty : null })))
  const reading = (date, when, kg) => ({ date, at: when, kg, fatPct: null, leanKg: null })
  const weights = app.weight.mergeBodyweight({
    scale: apple.scale,
    report: t.body_composition_reports.map(b => reading(app.dates.localDayOf(b.measured_at), b.measured_at, b.weight_kg)),
    hevy: [...t.hevy_body_measurements.map(m => reading(m.date, m.updated_at, m.weight_kg)), ...apple.hevy],
  }, { from, to })
  const workoutDays = t.hevy_workouts.map(w => ({ id: w.id, date: app.workouts.workoutLocalDay(w) })).filter(w => w.date >= from && w.date <= last)

  return {
    books: { value: app.books.finishedInYear(t.books, year).length },
    reading: { value: app.books.yearMonths(t.reading_page_events, t.books, year).reduce((s, m) => s + m.seconds, 0) / 3600 },
    // The one definition of a session (progressAggregate.ts), week by week over the year's days.
    workouts: { value: workoutDays.length ? app.progress.weeklySessionCounts(workoutDays).reduce((s, w) => s + w.sessionCount, 0) : 0 },
    films: { value: review.movies.length },
    episodes: { value: review.episodeCount },
    games: { value: app.analytics.tileGames('completed', app.analytics.libraryGames(games, 'all'), start, end).length },
    steps: { value: steps.value, days: steps.days },
    sleep: { value: sleep.value, days: sleep.days },
    distance: { value: mean('sum', km, false).total },
    weight: { value: weights.at(-1)?.kg ?? null, start_value: weights[0]?.kg ?? null, start_day: weights[0]?.date ?? null, latest_day: weights.at(-1)?.date ?? null },
  }
}
