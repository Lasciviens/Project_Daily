// ─────────────────────────────────────────────────────────────────────────────
//  Daily brief — a deterministic, rule-based summary of the day (no AI).
//
//  Pure and import-free so it is verifiable with scripts/verify-daily-brief.cjs.
//  useDailyBrief() gathers the inputs from existing hooks; this module only
//  decides what to say. The same data always produces the same brief, and a
//  section with nothing worth saying is left out rather than padded.
//
//  What it covers, in reading order: dates (a public holiday or an important
//  date, on the day and the day before) · tasks · schedule · training ·
//  weather · food · watch · money. Wishes were dropped on the owner's call (they have
//  their own page and a Daily row); EUR/USD lives in the Currency widget only.
// ─────────────────────────────────────────────────────────────────────────────

export type BriefTone = 'success' | 'warn' | 'danger' | 'info' | 'neutral'

export interface BriefMediaRef { tmdbId: number; mediaType: 'movie' | 'tv' }

export interface BriefLine {
  text: string
  tone?: BriefTone
  /** In-app route the line links to. */
  href?: string
  /** Opens this title's media popup instead of a route. */
  media?: BriefMediaRef
}

export type BriefSectionId = 'dates' | 'day' | 'tasks' | 'schedule' | 'training' | 'nutrition' | 'watch' | 'money'

/** The sections in reading order — `day` is the weather. */
export const BRIEF_SECTION_ORDER: readonly BriefSectionId[] = ['dates', 'tasks', 'schedule', 'training', 'day', 'nutrition', 'watch', 'money']

/** Each section's label (also on a section whose read failed). */
export const BRIEF_SECTION_TITLE: Record<BriefSectionId, string> = {
  dates: 'Dates', tasks: 'Tasks', schedule: 'Schedule', training: 'Training', day: 'Weather', nutrition: 'Food', watch: 'Watch', money: 'NOK → TRY',
}

export interface BriefSection {
  id: BriefSectionId
  title: string
  lines: BriefLine[]
}

export interface DailyBrief {
  greeting: string
  /** One-line headline: the single most useful thing to know right now. */
  headline: BriefLine
  sections: BriefSection[]
}

export interface BriefTask { title: string; priority: 'low' | 'medium' | 'high'; overdue: boolean; dueTime?: string | null }

export interface BriefWeatherHour { time: string; temp: number; precip: number }

export interface BriefWeather {
  tempC: number
  label: string
  /** Rain in the current hour (mm). */
  precipMm: number
  windMs: number
  windDir?: string | null
  /** Rest of today, from the hourly forecast. */
  highC?: number
  lowC?: number
  /** Hourly points still inside today, starting with the current hour ('HH:00'). */
  hours?: BriefWeatherHour[]
  /** The next ~12 hourly points from the current hour, across midnight (the temperature outlook). */
  ahead?: BriefWeatherHour[]
  tomorrow?: { label: string; minC: number; maxC: number; precipMm: number } | null
  /**
   * The radar's line for the next two hours, ready to read ("Rain from 14:20", "Snow stops 14:40" — api/rainSoon.ts);
   * none when it is dry or the radar says nothing. It stands where the sky is named.
   */
  rainSoon?: string | null
}

export interface BriefNextEpisode {
  title: string
  tmdbId: number
  season: number | null
  episode: number | null
  episodeTitle?: string | null
  /** yyyy-MM-dd; a future date means it hasn't aired yet. */
  airDate?: string | null
  caughtUp?: boolean
}

export interface BriefWishlistTitle { title: string; tmdbId: number; mediaType: 'movie' | 'tv'; releaseDate: string | null }

export interface BriefInput {
  /** How a big number is written: Home's "1 035"; without it plain digits, which the phone reads aloud right. */
  say?: (n: number) => string
  /** Home's card on a phone: the section's name stands beside its lines, so a line leaves out the words the name says and
   *  fits on one line. Never set by the iPhone's brief (phone-gateway): its words are read on their own. */
  labelled?: boolean
  /** Local wall clock, 0–23 (+ fraction for minutes). */
  hour: number
  /** Local date, yyyy-MM-dd — air dates and the daily wishlist pick read it. */
  today?: string
  /** A public holiday today or tomorrow, ready to read (norwayHolidays.holidayLine); null on an ordinary day. */
  holiday?: string | null
  /** The important dates (254) of today and tomorrow, each ready to read ("Ola Nordmann turns 40", dateRules.dateLine). */
  dates?: { today: readonly string[]; tomorrow: readonly string[] } | null
  weather?: BriefWeather | null
  tasks?: { open: BriefTask[]; doneToday: number } | null
  /** Reads that failed (not ones still on the way): the headline names them rather than "Nothing to report yet". */
  failedReads?: readonly ('tasks' | 'schedule')[]
  schedule?: {
    next?: { title: string; startLabel: string; startHour: number; inProgress: boolean } | null
    remainingCount: number
  } | null
  training?: {
    today?: { title: string; startTime: string | null } | null
    next?: { title: string; date: string; dayLabel: string } | null
    daysSinceLastWorkout?: number | null
    /** With `weekPlanned`: the planned sessions done (sessionState.weekCount, the count of every "N of M"). Without:
     *  every session of the week (Hevy and Strava), said without an "of". */
    weekSessions?: number | null
    /** The sessions planned this week, skipped ones left out. */
    weekPlanned?: number | null
  } | null
  nutrition?: { kcal: number; kcalTarget: number; proteinG: number; proteinTarget: number; waterMl?: number; waterTarget?: number } | null
  watch?: { next?: BriefNextEpisode | null; wishlist?: BriefWishlistTitle[] } | null
  /** NOK → TRY: lira per krone, and its % move since yesterday. */
  nokTry?: { rate: number; changePct: number } | null
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const round = (n: number) => Math.round(n)
const deg = (n: number) => `${round(n) === 0 ? 0 : round(n)}°`
const pad2 = (n: number) => String(n).padStart(2, '0')
/** yyyy-MM-dd → DD.MM.YYYY without a Date (no timezone drift). */
const dmy = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}.${m}.${y}` }

export function greetingFor(hour: number): string {
  if (hour < 5) return 'Up late'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  if (hour < 22) return 'Good evening'
  return 'Winding down'
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const

/** Overdue first, then priority, then earliest due time. */
export function pickFocusTask(tasks: BriefTask[]): BriefTask | null {
  if (!tasks.length) return null
  return [...tasks].sort((a, b) =>
    Number(b.overdue) - Number(a.overdue)
    || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99'),
  )[0]
}

// ── Weather ──────────────────────────────────────────────────────────────────

/**
 * Feels-like by the wind-chill formula (Environment Canada / MET Norway), only
 * where it applies: ≤ 10 °C with wind ≥ 1.4 m/s (5 km/h). Null otherwise.
 */
export function feelsLike(tempC: number, windMs: number): number | null {
  if (tempC > 10 || windMs < 1.4) return null
  const v = Math.pow(windMs * 3.6, 0.16)
  return 13.12 + 0.6215 * tempC - 11.37 * v + 0.3965 * tempC * v
}

const RAIN_MM = 0.3
const DRY_MM = 0.1

const hourOf = (time: string) => Number(time.slice(0, 2))
/** Rain that starts at or after this hour (and not within NEAR_HOURS) is evening rain: it says when, not "take a jacket". */
const EVENING_HOUR = 19
const NEAR_HOURS = 3
/** Overnight rain worth a word: after midnight, up to this hour of tomorrow morning. */
const MORNING_END = 9

/**
 * The first rain after midnight (up to 09:00), from the hourly points ahead —
 * they run past midnight, today's `hours` stop at it.
 */
function overnightRain(w: BriefWeather): BriefWeatherHour | null {
  const ahead = w.ahead ?? []
  let prev = -1
  let tomorrow = false
  for (const h of ahead) {
    const hr = hourOf(h.time)
    if (hr < prev) tomorrow = true
    prev = hr
    if (tomorrow && hr <= MORNING_END && h.precip >= RAIN_MM) return h
    if (tomorrow && hr > MORNING_END) break
  }
  return null
}

/**
 * One sentence about rain, matched to WHEN it falls (hours[0] is the current
 * hour): rain now → when it stops; rain within three hours or in the daytime →
 * take a jacket; rain that only starts in the evening (19:00+) → it stays dry
 * until then; no rain today but some overnight → a word about the morning.
 */
export function rainOutlook(w: BriefWeather): BriefLine | null {
  const hours = w.hours ?? []
  if (w.precipMm > 0.2) {
    const dry = hours.slice(1).find(h => h.precip < DRY_MM)
    return { text: dry ? `Raining now, dry from ${dry.time}.` : 'Raining now and for the rest of the day — take a jacket.', tone: 'info' }
  }
  const start = hours.findIndex(h => h.precip >= RAIN_MM)
  if (start >= 0) {
    let mm = 0
    let end = start
    while (end < hours.length && hours[end].precip >= DRY_MM) { mm += hours[end].precip; end++ }
    const from = hours[start].time
    const to = end < hours.length ? hours[end].time : null
    const amount = mm >= 1 ? ` (about ${round(mm)} mm)` : ''
    if (start <= NEAR_HOURS) return { text: `Rain from ${from}${to ? ` until ${to}` : ''}${amount} — take a jacket.`, tone: 'info' }
    if (hourOf(from) >= EVENING_HOUR) {
      return { text: `${to ? `Rain ${from}–${to}` : `Rain from ${from}`}${amount} — dry until then.`, tone: 'info' }
    }
    return { text: `Rain from ${from}${to ? ` until ${to}` : ''}${amount} — take a jacket if you're out then.`, tone: 'info' }
  }
  const night = overnightRain(w)
  if (night) {
    const text = hourOf(night.time) >= 6
      ? `Dry for the rest of today; rain tomorrow morning from ${night.time} — a jacket for the morning.`
      : `Dry for the rest of today; rain overnight from ${night.time}, so expect wet streets in the morning.`
    return { text, tone: 'info' }
  }
  if (hours.length >= 3) return { text: 'No rain expected for the rest of the day.' }
  return null
}

const span = (a: number, b: number) => (round(a) === round(b) ? deg(a) : `${round(a) === 0 ? 0 : round(a)}–${deg(b)}`)

/**
 * How the temperature goes from here, in one plain sentence: the next few
 * hours as a range, then where it is heading and by when ("13–14° for the
 * next few hours, then cooling to 9° by 23:00."). Null with fewer than four
 * points ahead.
 */
export function temperatureOutlook(w: BriefWeather): string | null {
  const ahead = w.ahead ?? []
  if (ahead.length < 4) return null
  const near = ahead.slice(1, 4)
  const later = ahead.slice(4)
  const nMin = Math.min(...near.map(h => h.temp))
  const nMax = Math.max(...near.map(h => h.temp))
  const first = `${span(nMin, nMax)} for the next few hours`
  if (later.length === 0) return `${first[0].toUpperCase()}${first.slice(1)}.`
  const low = later.reduce((a, h) => (h.temp < a.temp ? h : a), later[0])
  const high = later.reduce((a, h) => (h.temp > a.temp ? h : a), later[0])
  const end = later[later.length - 1]
  let rest: string
  if (round(low.temp) <= round(nMin) - 2) rest = `then cooling to ${deg(low.temp)} by ${low.time}`
  else if (round(high.temp) >= round(nMax) + 2) rest = `then warming to ${deg(high.temp)} by ${high.time}`
  else rest = `then about the same until ${end.time}`
  return `${first[0].toUpperCase()}${first.slice(1)}, ${rest}.`
}

function daySection(i: BriefInput): BriefSection | null {
  const w = i.weather
  if (!w) return null
  const lines: BriefLine[] = []
  // The radar knows the next two hours better than the hourly forecast: its line takes the sky's place ("5° now,
  // rain from 14:20"), and nothing below it then claims a dry afternoon.
  const parts = [`${deg(w.tempC)} now, ${(w.rainSoon || w.label).toLowerCase()}`]
  const fl = feelsLike(w.tempC, w.windMs)
  if (fl != null && round(w.tempC) - round(fl) >= 2) parts.push(`feels like ${deg(fl)}`)
  if (w.windMs >= 4) parts.push(`wind ${round(w.windMs)} m/s${w.windDir && w.windDir !== '—' ? ` ${w.windDir}` : ''}`)
  lines.push({ text: parts.join(' · ') })
  const rain = rainOutlook(w)
  const wet = rain && rain.tone === 'info' ? rain : null
  const outlook = temperatureOutlook(w)
  if (outlook) lines.push({ text: wet || w.rainSoon ? outlook : `${outlook.slice(0, -1)}, and it stays dry.` })
  else if (w.highC != null && w.lowC != null && round(w.highC) !== round(w.lowC) && i.hour < 20) {
    lines.push({ text: `Rest of today ${deg(w.lowC)} to ${deg(w.highC)}.` })
  }
  if (wet) lines.push(wet)
  else if (!outlook && rain && !w.rainSoon) lines.push(rain)
  if (w.tempC <= 0) lines.push({ text: 'Below freezing — watch for ice.', tone: 'warn' })
  if (w.windMs >= 10) lines.push({ text: `Strong wind, ${round(w.windMs)} m/s.`, tone: 'warn' })
  if (i.hour >= 18 && w.tomorrow) {
    const t = w.tomorrow
    const amount = `about ${round(t.precipMm)} mm`
    const wetT = t.precipMm < 1 ? '' : /rain|shower|sleet|drizzle|snow/i.test(t.label) ? ` (${amount})` : `, rain (${amount})`
    lines.push({ text: `Tomorrow ${deg(t.minC)} to ${deg(t.maxC)}, ${t.label.toLowerCase()}${wetT}.` })
  }
  return { id: 'day', title: BRIEF_SECTION_TITLE.day, lines }
}

// ── Dates ────────────────────────────────────────────────────────────────────

/** The most important dates named on one line; the rest is a number. */
const DATES_NAMED = 2

function datesSection(i: BriefInput): BriefSection | null {
  const lines: BriefLine[] = []
  // Today's lines before tomorrow's: a holiday that is only tomorrow's stands after today's dates.
  const holiday = i.holiday ? { text: i.holiday } : null, tomorrows = !!i.holiday?.startsWith('Tomorrow')
  if (holiday && !tomorrows) lines.push(holiday)
  for (const [when, names] of [['Today', i.dates?.today ?? []], ['Tomorrow', i.dates?.tomorrow ?? []]] as const) {
    if (when === 'Tomorrow' && holiday && tomorrows) lines.push(holiday)
    if (!names.length) continue
    const more = names.length - DATES_NAMED
    lines.push({ text: `${when}: ${names.slice(0, DATES_NAMED).join(', ')}${more > 0 ? ` +${more} more` : ''}`, tone: when === 'Today' ? 'info' : undefined, href: '/dates' })
  }
  return lines.length ? { id: 'dates', title: BRIEF_SECTION_TITLE.dates, lines } : null
}

// ── Tasks / schedule / training / food ──────────────────────────────────────

function tasksSection(i: BriefInput): BriefSection | null {
  const t = i.tasks
  if (!t) return null
  const overdue = t.open.filter(x => x.overdue).length
  const lines: BriefLine[] = []
  if (!t.open.length) {
    lines.push({ text: t.doneToday ? `All clear — ${plural(t.doneToday, 'task')} done today.` : 'Nothing on the list for today.', tone: 'success', href: '/daily' })
    return { id: 'tasks', title: BRIEF_SECTION_TITLE.tasks, lines }
  }
  const high = t.open.filter(x => x.priority === 'high').length
  const parts = [i.labelled ? `${t.open.length} open` : `${plural(t.open.length, 'open task')}`]
  if (overdue) parts.push(`${overdue} overdue`)
  if (high) parts.push(i.labelled ? `${high} high` : `${high} high priority`)
  if (t.doneToday) parts.push(`${t.doneToday} done`)
  // Neutral on purpose: the headline already carries the overdue alert.
  lines.push({ text: parts.join(' · '), href: '/daily' })
  const focus = pickFocusTask(t.open)
  const when = focus?.overdue ? 'overdue' : focus?.dueTime ? `due ${focus.dueTime.slice(0, 5)}` : null
  if (focus && i.labelled) lines.push({ text: `First: ${focus.title}${when ? ` · ${when}` : ''}`, href: '/daily' })
  else if (focus) lines.push({ text: `Start with “${focus.title}”${when ? ` (${when})` : ''}.`, href: '/daily' })
  return { id: 'tasks', title: BRIEF_SECTION_TITLE.tasks, lines }
}

/** From this hour an empty schedule is left out: the line shows only with something still to come. */
const SCHEDULE_QUIET_FROM = 22

function scheduleSection(i: BriefInput): BriefSection | null {
  const s = i.schedule
  if (!s) return null
  if (s.next) {
    const after = s.remainingCount > 1 ? ` · ${s.remainingCount - 1} more today` : ''
    const text = s.next.inProgress ? `Now: ${s.next.title}${after}` : `Next: ${s.next.startLabel} ${s.next.title}${after}`
    return { id: 'schedule', title: BRIEF_SECTION_TITLE.schedule, lines: [{ text, tone: s.next.inProgress ? 'info' : undefined, href: '/daily' }] }
  }
  if (i.hour < SCHEDULE_QUIET_FROM) return { id: 'schedule', title: BRIEF_SECTION_TITLE.schedule, lines: [{ text: 'Nothing else scheduled today.', href: '/daily' }] }
  return null
}

/**
 * The sections every account's brief shows at this hour, whatever its data — what a first visit keeps room for
 * (THEME.md §5): the tasks (an empty list says so), food (the calorie target has a default) and, until 22:00, the
 * schedule ("Nothing else scheduled today."; after that only with something still to come).
 */
export function alwaysShown(hour: number): ReadonlySet<BriefSectionId> {
  return new Set<BriefSectionId>(hour < SCHEDULE_QUIET_FROM ? ['tasks', 'schedule', 'nutrition'] : ['tasks', 'nutrition'])
}

function trainingSection(i: BriefInput): BriefSection | null {
  const t = i.training
  if (!t) return null
  const lines: BriefLine[] = []
  if (t.today) {
    lines.push({ text: `${i.labelled ? 'Today' : 'Training today'}${t.today.startTime ? ` at ${t.today.startTime.slice(0, 5)}` : ''}: ${t.today.title}`, tone: 'info', href: '/training' })
  } else if (t.daysSinceLastWorkout != null) {
    const d = t.daysSinceLastWorkout
    if (d === 0) lines.push({ text: 'Workout logged today — nice.', tone: 'success', href: '/training' })
    else if (d >= 4) lines.push({ text: `${plural(d, 'day')} since your last workout.`, tone: 'warn', href: '/training' })
    else lines.push({ text: `Rest day — last workout ${d === 1 ? 'yesterday' : `${d} days ago`}.`, href: '/training' })
    if (t.next) lines.push({ text: `Next planned: ${t.next.title}, ${t.next.dayLabel}.`, href: '/training' })
  } else if (t.next) {
    lines.push({ text: `Next planned: ${t.next.title}, ${t.next.dayLabel}.`, href: '/training' })
  }
  if (t.weekSessions != null && t.weekPlanned) {
    const left = t.weekPlanned - t.weekSessions
    lines.push({ text: left > 0 ? `${t.weekSessions} of ${t.weekPlanned} sessions this week.` : `All ${t.weekPlanned} sessions done this week.`, tone: left > 0 ? 'neutral' : 'success' })
  } else if (t.weekSessions) {
    lines.push({ text: `${plural(t.weekSessions, 'session')} this week.` })
  }
  return lines.length ? { id: 'training', title: BRIEF_SECTION_TITLE.training, lines } : null
}

function nutritionSection(i: BriefInput): BriefSection | null {
  const n = i.nutrition
  if (!n || n.kcalTarget <= 0) return null
  const say = i.say ?? ((x: number) => String(round(x)))
  const lines: BriefLine[] = []
  if (n.kcal === 0) {
    lines.push({ text: i.hour >= 11 ? 'Nothing logged yet today.' : `Target ${say(round(n.kcalTarget))} kcal · ${round(n.proteinTarget)} g protein.`, tone: i.hour >= 14 ? 'warn' : undefined, href: '/recipes' })
  } else {
    const left = n.kcalTarget - n.kcal
    const kcal = left >= 0 ? `${say(round(n.kcal))} / ${say(round(n.kcalTarget))} kcal${i.labelled ? '' : ` (${say(round(left))} left)`}` : `${say(round(n.kcal))} kcal (${say(round(-left))} over target)`
    const pLeft = n.proteinTarget - n.proteinG
    const protein = n.proteinTarget > 0 ? (pLeft > 0 ? ` · protein ${round(pLeft)} g to go` : ' · protein target hit') : ''
    lines.push({ text: `${kcal}${protein}${i.labelled ? '' : '.'}`, tone: left < 0 ? 'warn' : undefined, href: '/recipes' })
  }
  if (n.waterTarget && n.waterMl != null && i.hour >= 12 && n.waterMl < n.waterTarget * (i.hour / 24)) {
    lines.push({ text: `Water ${(n.waterMl / 1000).toFixed(1)} L of ${(n.waterTarget / 1000).toFixed(1)} L — behind pace.`, tone: 'info' })
  }
  return { id: 'nutrition', title: BRIEF_SECTION_TITLE.nutrition, lines }
}

// ── Watch ────────────────────────────────────────────────────────────────────

/** Day of the year (1–366) for a yyyy-MM-dd string, without timezone math. */
export function dayOfYear(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  const cum = [0, 31, leap ? 60 : 59, leap ? 91 : 90, leap ? 121 : 120, leap ? 152 : 151, leap ? 182 : 181, leap ? 213 : 212, leap ? 244 : 243, leap ? 274 : 273, leap ? 305 : 304, leap ? 335 : 334]
  return cum[m - 1] + d
}

/**
 * Today's wishlist pick: released titles only, in a stable order (by TMDB id),
 * rotating once a day — the same title all day, a different one tomorrow.
 */
export function pickWishlistTitle(list: BriefWishlistTitle[], today: string): BriefWishlistTitle | null {
  const out = list
    .filter(x => x.releaseDate && x.releaseDate.slice(0, 10) <= today)
    .sort((a, b) => a.tmdbId - b.tmdbId || a.mediaType.localeCompare(b.mediaType))
  if (!out.length) return null
  return out[dayOfYear(today) % out.length]
}

const epCode = (s: number, e: number) => `S${pad2(s)}E${pad2(e)}`

function airLabel(airDate: string, today: string): string {
  if (airDate === today) return 'airs today'
  // Tomorrow without a Date: today's day-of-year + 1 in the same year, else fall back to the date.
  const sameYear = airDate.slice(0, 4) === today.slice(0, 4)
  if (sameYear && dayOfYear(airDate) - dayOfYear(today) === 1) return 'airs tomorrow'
  return `airs ${dmy(airDate)}`
}

function watchSection(i: BriefInput): BriefSection | null {
  const w = i.watch
  if (!w) return null
  const today = i.today ?? ''
  const lines: BriefLine[] = []
  const n = w.next
  if (n && n.title) {
    const media: BriefMediaRef = { tmdbId: n.tmdbId, mediaType: 'tv' }
    if (n.caughtUp || n.season == null || n.episode == null) {
      lines.push({ text: `Caught up on ${n.title} — no new episode yet.`, tone: 'neutral', media })
    } else {
      const code = epCode(n.season, n.episode)
      const name = n.episodeTitle ? ` “${n.episodeTitle}”` : ''
      if (n.airDate && today && n.airDate > today) lines.push({ text: `Next episode: ${n.title} ${code} ${airLabel(n.airDate, today)}.`, media })
      else lines.push({ text: i.labelled ? `Next ${code}: ${n.title}${name}` : `Continue ${n.title}: ${code}${name}`, media })
    }
  }
  const pick = today ? pickWishlistTitle(w.wishlist ?? [], today) : null
  if (pick) {
    const year = pick.releaseDate ? `${pick.releaseDate.slice(0, 4)}, ` : ''
    lines.push({ text: `${i.labelled ? 'Wishlist' : 'From your wishlist'}: ${pick.title} (${year}${pick.mediaType === 'movie' ? 'film' : 'series'})`, media: { tmdbId: pick.tmdbId, mediaType: pick.mediaType } })
  }
  return lines.length ? { id: 'watch', title: BRIEF_SECTION_TITLE.watch, lines } : null
}

// ── Money ────────────────────────────────────────────────────────────────────

/** A daily move under this (in %) is noise and is not mentioned. */
export const NOK_TRY_NOTABLE_PCT = 1

/** A plain observation about a notable NOK→TRY move — never advice; null for an ordinary day. */
export function nokTryComment(changePct: number): BriefLine | null {
  if (!Number.isFinite(changePct)) return null
  const a = Math.abs(changePct)
  if (a < NOK_TRY_NOTABLE_PCT) return null
  const pct = `${a.toFixed(1)}%`
  if (changePct > 0) return { text: `NOK up ${pct} against TRY since yesterday — your krone buys noticeably more lira.`, tone: 'success' }
  return { text: `NOK down ${pct} against TRY since yesterday — your krone buys noticeably less lira.`, tone: 'warn' }
}

function moneySection(i: BriefInput): BriefSection | null {
  const c = i.nokTry
  if (!c || !(c.rate > 0)) return null
  const lines: BriefLine[] = [{ text: `1 NOK = ${c.rate.toFixed(2)} TRY` }]
  const move = nokTryComment(c.changePct)
  if (move) lines.push(move)
  return { id: 'money', title: BRIEF_SECTION_TITLE.money, lines }
}

// ── Headline + assembly ──────────────────────────────────────────────────────

/**
 * The single most useful sentence right now, in priority order. "A clear day" only when both the tasks and the
 * schedule were read: without one (its read failed) it claims nothing about them, and says which one failed.
 */
function headlineFor(i: BriefInput, sections: BriefSection[]): BriefLine {
  const overdue = i.tasks?.open.filter(t => t.overdue).length ?? 0
  if (overdue) return { text: `${plural(overdue, 'task')} overdue — clear ${overdue === 1 ? 'it' : 'them'} first.`, tone: 'danger', href: '/daily' }
  if (i.schedule?.next?.inProgress) return { text: `In progress: ${i.schedule.next.title}.`, tone: 'info', href: '/daily' }
  if (i.training?.today) return { text: `Training today${i.training.today.startTime ? ` at ${i.training.today.startTime.slice(0, 5)}` : ''}: ${i.training.today.title}.`, tone: 'info', href: '/training' }
  if (i.schedule?.next) return { text: `Next up at ${i.schedule.next.startLabel}: ${i.schedule.next.title}.`, href: '/daily' }
  const open = i.tasks?.open.length ?? 0
  if (open) return { text: `${plural(open, 'open task')} today.`, href: '/daily' }
  if (sections.length && i.tasks && i.schedule) return { text: 'A clear day — nothing urgent.', tone: 'success' }
  if (i.failedReads?.includes('tasks')) return { text: 'Today\'s tasks couldn\'t be read.', tone: 'neutral' }
  if (i.failedReads?.includes('schedule')) return { text: 'Today\'s schedule couldn\'t be read.', tone: 'neutral' }
  return { text: 'Nothing to report yet.', tone: 'neutral' }
}

export function buildDailyBrief(input: BriefInput): DailyBrief {
  const sections = [
    datesSection(input), tasksSection(input), scheduleSection(input), trainingSection(input), daySection(input),
    nutritionSection(input), watchSection(input), moneySection(input),
  ].filter((s): s is BriefSection => !!s && s.lines.length > 0)
  const temp = input.weather ? `, ${deg(input.weather.tempC)}` : ''
  return { greeting: `${greetingFor(input.hour)}${temp}`, headline: headlineFor(input, sections), sections }
}
