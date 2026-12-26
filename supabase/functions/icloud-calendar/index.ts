import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1'

// iCloud Calendar over CalDAV — Phase 1, the "Apple check" (owner, 29.10.2026:
// "I have to be sure that iCloud Calendar would work as good as Google
// Calendar"). Connect with an app-specific password, write one test event per
// feature into a "Lasci · Test" calendar, read back what iCloud kept, show
// what changed since (the iPhone → app direction), remove the test calendar.
// Everything about iCloud: docs/integrations/icloud-caldav.md.
//
// Callers: the browser (getUser + this function's own isAppUser), or the
// timer (175: pg_cron with x-sync-secret = ICLOUD_SYNC_SECRET, compared in
// constant time — it drains each account the app serves; supabase/config.toml
// turns platform JWT checks off for it). The password lives only in
// icloud_credentials (171, service role); it is sent only to iCloud's own
// hosts and never logged or returned.

// <supabase-keys>
// Supabase's new API keys (sb_secret_… / sb_publishable_…) arrive as JSON
// dictionaries keyed by name; the legacy JWT keys are the fallback until the
// owner switches them off (docs/backend/environment.md). Same in every
// function (scripts/verify-supabase-keys.cjs).
function supabaseKey(newVar: string, legacyVar: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(newVar) ?? '{}') as Record<string, unknown>
    const key = keys.default ?? Object.values(keys)[0]
    if (typeof key === 'string' && key) return key
  } catch { /* not set or not JSON: the legacy key */ }
  return Deno.env.get(legacyVar) ?? ''
}
const serviceKey = () => supabaseKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const publishableKey = () => supabaseKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
// </supabase-keys>

// Owner lock (security audit 10.10.2026, migration 139): this function serves
// only the owner (HEVY_USER_ID) and accounts listed in app_allowed_users (for
// example a test account). The owner never needs the table, so the check also
// works before migration 139 is applied.
async function isAppUser(userId: string): Promise<boolean> {
  if (userId === Deno.env.get('HEVY_USER_ID')) return true
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  const { data, error } = await admin.from('app_allowed_users').select('user_id').eq('user_id', userId).maybeSingle()
  return !error && !!data
}

const ALLOWED_ORIGINS = ['https://lasciviens.github.io', 'http://localhost:5173']
const APP_URL = 'https://lasciviens.github.io/Project_Daily/#/daily'
const ICLOUD_ROOT = 'https://caldav.icloud.com/'
const TEST_NAME = 'Lasci · Test'
const TEST_SLUG = 'lasci-test/'
// The read test's limits: a few requests to Apple, and an answer a phone can show.
const MAX_READ_CALENDARS = 20
const MAX_READ_PER_DAY = 40

// <icloud-pure>
// Pure: no network, no Deno — scripts/verify-icloud-caldav.cjs runs this block.

// <icloud-shared>
// GENERATED from src/ by scripts/sync-icloud-shared.mjs. Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */

// ── src/features/daily/recurrence.ts ──
// ─────────────────────────────────────────────────────────────────────────────
//  THE repeat rule of a recurring plan (schedule_blocks) — the one answer to
//  "does this template occur on day D?" and "which days in a range?". Every
//  projection (Daily's agenda, Home, the Training calendar, next session,
//  plan twins…) asks occursOn; nothing else reads days_of_week to decide a
//  day (.claude/rules/planning.md). Pure and import-free (sucrase verify:
//  scripts/verify-recurrence.cjs).
//
//  Day math runs on 'yyyy-MM-dd' strings turned into whole day numbers
//  (Date.UTC / 86 400 000), never on local Date objects — so a time zone or a
//  daylight-saving change can never shift a day.
//
//  The kinds (migration 146; a row without repeat_kind is 'weekly'):
//    weekly   — every week on days_of_week (covers "every day" and "weekdays")
//    monthly  — every month: the chosen weekday (days_of_week[0]) nearest the
//               start date's day of the month, or that same date (clamped to
//               the month's last day) when no weekday is chosen
//    interval — every repeat_interval days / weeks / months from the start:
//               'day' ignores weekdays, 'week' counts Monday-first weeks from
//               the start's week and uses days_of_week, 'month' uses the
//               monthly rule every N months
//    dates    — exactly the hand-picked repeat_dates
//  The start (anchor) is effective_from (081): nothing occurs before it, and
//  except_dates (142) are left out of every kind.
//
//  End Repeat (193): `repeat_until` is the last day it may occur (included);
//  "after N times" is `repeat_count`, and the database keeps `repeat_until`
//  at its Nth day — counted on the kind's own pattern from effective_from,
//  days taken out included (RFC 5545 counts before EXDATE). A rule with a
//  count and no end day yet (the sheet before a save) gets the same day from
//  countEndDay — the SQL copy, repeat_count_end, searches the same 20 years.
//
//  "Nearest" never ties: the seven days from 3 before to 3 after a date hold
//  each weekday exactly once, so the nearest one is at most 3 days away and
//  unique. It may fall in the neighbouring month (the Saturday nearest the
//  1st can be the 30th before it); it is still that month's occurrence.
//
//  A calendar (147; Apple Calendar since 208): a plan is ONE repeating event —
//  calendar/calendarSeries.ts maps weekly / interval-day / interval-week to
//  an RRULE, monthly / interval-month / dates to an RDATE list
//  (occurrencesBetween) and except_dates to EXDATEs, starting on the first
//  day this rule has on or after effective_from.
// ─────────────────────────────────────────────────────────────────────────────

type RepeatKind = 'weekly' | 'monthly' | 'interval' | 'dates'
type RepeatUnit = 'day' | 'week' | 'month'

const REPEAT_KINDS: readonly RepeatKind[] = ['weekly', 'monthly', 'interval', 'dates']
const REPEAT_UNITS: readonly RepeatUnit[] = ['day', 'week', 'month']
/** The largest "every N" the planner offers (the database allows the same). */
const MAX_REPEAT_INTERVAL = 99
/** The most picked dates one plan holds (146's CHECK allows the same). */
const MAX_REPEAT_DATES = 366

/** The repeat columns of a schedule_blocks row (all but days_of_week optional:
 *  before migration 146 a row has none of them and is weekly). */
interface RepeatRule {
  days_of_week:     readonly number[]
  repeat_kind?:     RepeatKind | null
  repeat_interval?: number | null
  repeat_unit?:     RepeatUnit | null
  repeat_dates?:    readonly string[] | null
  /** First day it may occur on, and the anchor of monthly / interval kinds. */
  effective_from?:  string | null
  /** Days it was taken out of (each became a one-off plan, 142). */
  except_dates?:    readonly string[] | null
  /** End Repeat (193): the last day it may occur, included; null = never. With a count, its Nth day. */
  repeat_until?:    string | null
  /** End Repeat "after N times" (193): 1–999; null = no count. */
  repeat_count?:    number | null
}

/** "After N times" is 1 to this (193's CHECK allows the same). */
const MAX_REPEAT_COUNT = 999
/** How far the Nth day is looked for (193: repeat_count_end searches the same): 20 years. */
const REPEAT_COUNT_SEARCH_DAYS = 7305

const DAY_MS = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function isIsoDay(s: unknown): s is string {
  return typeof s === 'string' && ISO_DAY.test(s)
}

/** Whole days since 01.01.1970 for 'yyyy-MM-dd'. */
function dayNumber(iso: string): number {
  return Math.round(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS)
}

function isoOfDayNumber(n: number): string {
  const d = new Date(n * DAY_MS)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function addDaysIso(iso: string, days: number): string {
  return isoOfDayNumber(dayNumber(iso) + days)
}

/** 0 = Sunday … 6 = Saturday (the days_of_week numbering). 01.01.1970 was a Thursday. */
function weekdayOfIso(iso: string): number {
  return (((dayNumber(iso) + 4) % 7) + 7) % 7
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate()
}

/** The day a monthly rule lands on in `month0` of `year`: the `anchorDay` (clamped
 *  to the month's last day), or the `weekday` nearest it when one is chosen. */
function monthlyOccurrence(anchorDay: number, year: number, month0: number, weekday: number | null): string {
  const target = Math.round(Date.UTC(year, month0, Math.min(anchorDay, daysInMonth(year, month0))) / DAY_MS)
  if (weekday == null) return isoOfDayNumber(target)
  const ahead = (weekday - weekdayOfIso(isoOfDayNumber(target)) + 7) % 7
  return isoOfDayNumber(ahead <= 3 ? target + ahead : target + ahead - 7)
}

const validDays = (days: readonly number[] | null | undefined): number[] =>
  [...new Set((days ?? []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)

/** The rule's kind; a row without one (before 146) or with an unknown one is weekly. */
function repeatKindOf(rule: Pick<RepeatRule, 'repeat_kind'>): RepeatKind {
  return rule.repeat_kind && REPEAT_KINDS.includes(rule.repeat_kind) ? rule.repeat_kind : 'weekly'
}

function intervalOf(rule: RepeatRule): number {
  const n = Math.floor(Number(rule.repeat_interval))
  return Number.isFinite(n) && n >= 1 ? n : 1
}

/** The monthly rule every `every` months from the anchor month. */
function monthlyHits(rule: RepeatRule, day: string, every: number): boolean {
  const anchor = rule.effective_from
  if (!isIsoDay(anchor)) return false // no start, no "same date as the start"
  const weekday = validDays(rule.days_of_week)[0] ?? null
  const anchorDay = Number(anchor.slice(8, 10))
  const startMonth = Number(anchor.slice(0, 4)) * 12 + Number(anchor.slice(5, 7)) - 1
  const month = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
  // The nearest weekday may sit in the month before or after.
  for (const m of [month - 1, month, month + 1]) {
    const k = m - startMonth
    if (k < 0 || k % every !== 0) continue
    if (monthlyOccurrence(anchorDay, Math.floor(m / 12), m % 12, weekday) === day) return true
  }
  return false
}

/** The kind's own pattern, before the start and the left-out days. */
function patternHits(rule: RepeatRule, day: string): boolean {
  const days = validDays(rule.days_of_week)
  switch (repeatKindOf(rule)) {
    case 'weekly':  return days.includes(weekdayOfIso(day))
    case 'dates':   return (rule.repeat_dates ?? []).includes(day)
    case 'monthly': return monthlyHits(rule, day, 1)
    case 'interval': {
      const every = intervalOf(rule)
      const start = rule.effective_from
      if (rule.repeat_unit === 'month') return monthlyHits(rule, day, every)
      if (!isIsoDay(start)) return false
      if (rule.repeat_unit === 'day') return (dayNumber(day) - dayNumber(start)) % every === 0
      if (rule.repeat_unit === 'week') {
        const monday = (iso: string) => dayNumber(iso) - ((weekdayOfIso(iso) + 6) % 7)
        return days.includes(weekdayOfIso(day)) && ((monday(day) - monday(start)) / 7) % every === 0
      }
      return false
    }
  }
}

/** A whole number of times in 1–999, else null. */
function repeatCountOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_REPEAT_COUNT ? v : null
}

const countEnds = new Map<string, string | null>()
/** The day of the Nth time ("after N times", 193): the kind's pattern from effective_from, taken-out days counted.
 *  null when there is no start, no valid count, or no Nth day within 20 years. */
function countEndDay(rule: RepeatRule): string | null {
  const count = repeatCountOf(rule.repeat_count)
  const from = rule.effective_from
  if (count === null || !isIsoDay(from)) return null
  const key = [repeatKindOf(rule), validDays(rule.days_of_week).join(','), rule.repeat_interval ?? '', rule.repeat_unit ?? '',
    [...(rule.repeat_dates ?? [])].sort().join(','), from, count].join('|')
  if (countEnds.has(key)) return countEnds.get(key) ?? null
  let seen = 0
  let found: string | null = null
  for (let n = dayNumber(from), end = n + REPEAT_COUNT_SEARCH_DAYS; n <= end; n++) {
    const iso = isoOfDayNumber(n)
    if (patternHits(rule, iso) && ++seen === count) { found = iso; break }
  }
  // Bounded: a long session meets few rules, but never grows without end.
  if (countEnds.size >= 500) countEnds.clear()
  countEnds.set(key, found)
  return found
}

/** The last day the rule may occur on (193), or null for never: its end day — with a count the database stores the
 *  Nth day there; a count with no stored day yet (the sheet's form) is counted here. */
function repeatLastDay(rule: RepeatRule): string | null {
  if (isIsoDay(rule.repeat_until)) return rule.repeat_until
  return repeatCountOf(rule.repeat_count) !== null ? countEndDay(rule) : null
}

/** Does the template have an occurrence that STARTS on `day` ('yyyy-MM-dd')?
 *  Never before effective_from, never after its end (193), never on an except_dates day. */
function occursOn(rule: RepeatRule, day: string): boolean {
  if (!isIsoDay(day)) return false
  if (rule.effective_from && day < rule.effective_from) return false
  if ((rule.except_dates ?? []).includes(day)) return false
  if (rule.repeat_until != null || rule.repeat_count != null) {
    const last = repeatLastDay(rule)
    if (last && day > last) return false
  }
  return patternHits(rule, day)
}

/** Every day from `from` to `to` (both included) the template occurs on. */
function occurrencesBetween(rule: RepeatRule, from: string, to: string): string[] {
  if (!isIsoDay(from) || !isIsoDay(to)) return []
  const out: string[] = []
  for (let n = dayNumber(from), end = dayNumber(to); n <= end; n++) {
    const iso = isoOfDayNumber(n)
    if (occursOn(rule, iso)) out.push(iso)
  }
  return out
}

/** The next `count` days from `from` (included) it occurs on, looking at most
 *  `horizonDays` ahead (a rule that never occurs again returns fewer). */
function nextOccurrences(rule: RepeatRule, from: string, count: number, horizonDays = 3 * 366): string[] {
  if (!isIsoDay(from)) return []
  const out: string[] = []
  for (let n = dayNumber(from), end = n + horizonDays; n <= end && out.length < count; n++) {
    const iso = isoOfDayNumber(n)
    if (occursOn(rule, iso)) out.push(iso)
  }
  return out
}

/** The weekdays it occurs on in a typical week — only for the week-shaped
 *  kinds (weekly, every N weeks); [] for monthly / every N days or months /
 *  picked dates, which have no fixed weekday. */
function weeklyDaysOf(rule: RepeatRule): number[] {
  const kind = repeatKindOf(rule)
  if (kind === 'weekly' || (kind === 'interval' && rule.repeat_unit === 'week')) return validDays(rule.days_of_week)
  return []
}

/** Training days a week the plans hold on average, weekday by weekday: one a
 *  plan covers every week counts 1, one covered only every N weeks counts 1/N
 *  (the most frequent plan on a weekday wins — two plans on one Monday are
 *  still one day). Monthly, every N days / months and picked dates have no
 *  fixed weekday and add nothing. Rounded to two decimals. */
function weeklyDaysPerWeek(rules: readonly RepeatRule[]): number {
  const share = new Map<number, number>()
  for (const r of rules) {
    const each = repeatKindOf(r) === 'interval' ? 1 / intervalOf(r) : 1
    for (const d of weeklyDaysOf(r)) share.set(d, Math.max(share.get(d) ?? 0, each))
  }
  return Math.round([...share.values()].reduce((a, b) => a + b, 0) * 100) / 100
}

// ── One-line summary ─────────────────────────────────────────────────────────

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]

/** "Tue and Thu", "Mon, Wed and Fri" — Monday first. */
function dayList(days: readonly number[]): string {
  const names = MONDAY_FIRST.filter(d => days.includes(d)).map(d => SHORT[d])
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd, 31st. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${suffix}`
}

function monthlyPart(rule: RepeatRule): string {
  const anchor = rule.effective_from
  if (!isIsoDay(anchor)) return ' on the start date'
  const anchorDay = Number(anchor.slice(8, 10))
  const weekday = validDays(rule.days_of_week)[0]
  if (weekday != null) return `, the ${LONG[weekday]} nearest the ${ordinal(anchorDay)}`
  return ` on the ${ordinal(anchorDay)}${anchorDay > 28 ? ' (or the last day)' : ''}`
}

/** What the rule says, in one plain line: "Every week on Tue and Thu",
 *  "Every month, the Saturday nearest the 13th", "Every 3 days". */
function repeatSummary(rule: RepeatRule): string {
  const days = validDays(rule.days_of_week)
  const kind = repeatKindOf(rule)
  if (kind === 'weekly') {
    if (days.length === 7) return 'Every day'
    if (days.length === 5 && [1, 2, 3, 4, 5].every(d => days.includes(d))) return 'Every weekday'
    return days.length === 0 ? 'No day picked' : `Every week on ${dayList(days)}`
  }
  if (kind === 'monthly') return `Every month${monthlyPart(rule)}`
  if (kind === 'dates') {
    const n = new Set(rule.repeat_dates ?? []).size
    return n === 0 ? 'No date picked' : `On ${n} picked ${n === 1 ? 'date' : 'dates'}`
  }
  const every = intervalOf(rule)
  if (rule.repeat_unit === 'day') return every === 1 ? 'Every day' : `Every ${every} days`
  if (rule.repeat_unit === 'month') return `${every === 1 ? 'Every month' : `Every ${every} months`}${monthlyPart(rule)}`
  const weeks = every === 1 ? 'Every week' : `Every ${every} weeks`
  return days.length === 0 ? `${weeks}, no day picked` : `${weeks} on ${dayList(days)}`
}

// ── src/features/calendar/calendarEventRules.ts ──
// ─────────────────────────────────────────────────────────────────────────────
//  One item's calendar event (migration 155) — the PURE rules of the event a
//  slot (time_blocks) becomes: timed or all-day, Busy or Free, "✓ " in front
//  once its task is done, and an item's calendar fields (193). Apple
//  Calendar's events are built from it (areas/icloudEvents.ts; generated into
//  icloud-calendar by scripts/sync-icloud-shared.mjs). Its Google Calendar
//  half (the PATCH bodies, reminders, the read-back) went with Google Calendar
//  on 25.11.2026 (docs/integrations/google-calendar.md, retired).
//
//  Import-free on purpose.
// ─────────────────────────────────────────────────────────────────────────────

/** "Do it at 14:00" has no length: the calendar gets a short Free event. Also the slot's stored length. */
const NOMINAL_EVENT_MINUTES = 15
/** In front of a done item's event title (owner, 15.10.2026); Undo takes it off. */
const DONE_MARK = '✓ '
/** The home zone: the zone of an item that names none (made before 183, or by a server writer). The owner's. */
const SERVER_EVENT_TIME_ZONE = 'Europe/Oslo'
/** An IANA zone name's shape ("Europe/Oslo", "America/Argentina/Buenos_Aires", "Etc/GMT+1") — 183's CHECK. */
const IANA_ZONE = /^[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*$/

/**
 * The zone an item's times are in (183): its own when it is a zone this runtime knows, else the home zone. A
 * stored or device value is data — it lands in iCalendar TZID lines (the warning in
 * AGENTS.md) — so anything but a real zone name is never used.
 */
function itemTimeZone(zone: string | null | undefined): string {
  const z = typeof zone === 'string' ? zone.trim() : ''
  if (z && z.length <= 64 && IANA_ZONE.test(z)) {
    try { new Intl.DateTimeFormat('en', { timeZone: z }); return z } catch { /* not a zone this runtime knows */ }
  }
  return SERVER_EVENT_TIME_ZONE
}

/** The event title: "✓ " in front once the item is done (never twice). */
function calendarTitle(title: string | null | undefined, done: boolean): string {
  const clean = stripDoneMark(title ?? '')
  return done ? `${DONE_MARK}${clean}` : clean
}

/** A title as the app keeps it: without the done mark a calendar shows. */
function stripDoneMark(summary: string | null | undefined): string {
  let s = (summary ?? '').trim()
  while (s.startsWith('✓')) s = s.slice(1).trim()
  return s
}

const CLOCK = /^(\d{2}):(\d{2})(?::(\d{2}))?/

/** 'yyyy-MM-dd' + n days (calendar arithmetic, no time zone involved). */
function addDaysToIso(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

/** 'HH:MM[:SS]' → minutes after midnight, or null. */
function clockMinutes(t: string | null | undefined): number | null {
  const m = CLOCK.exec(t ?? '')
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return Number(m[1]) * 60 + Number(m[2])
}


/** A wall-clock date-time `minutes` after `day` 00:00 (may roll into later days). */
function wallClockAt(day: string, minutes: number): string {
  const days = Math.floor(minutes / 1440)
  const rest = minutes - days * 1440
  return `${addDaysToIso(day, days)}T${pad(Math.floor(rest / 60))}:${pad(rest % 60)}:00`
}

/** The columns of a slot (time_blocks) its event is made from. */
interface EventBlock {
  date: string
  start_time: string | null
  duration_minutes: number
  title: string | null
  /** false: no length — Free (155). Missing before 155 = busy. */
  busy?: boolean | null
  /** Where it happens (186): the row's jsonb, read through eventPlace. */
  place?: unknown
  /** Show As (193): 'busy' | 'free', read through eventShowAs; none = by its length, as before. */
  show_as?: unknown
  /** Alert and Second Alert (193), read through eventAlerts; none = the area's own alert. */
  alerts?: unknown
}

// ── An item's calendar fields (193): Alert + Second Alert, Show As, URL, Travel Time ──
//  Every value is input (the warning in AGENTS.md): the browser, the assistant and the read-backs write these columns,
//  and the writers put them into iCalendar lines. The database CHECKs the same allow-lists
//  (item_alerts_ok, item_url_ok, the travel and show_as CHECKs); the writers read a row through the event* readers
//  below again, and Apple's lines have a last guard of their own (icloudEvents).

/** The alerts an item may have (Apple's own list): minutes before a timed item's start — 0 is "at the time"; on an
 *  all-day item a day offset at 09:00 (allDayAlertDays: 0–120 on the day, 1440 the day before, 2880, 10080 a week). */
const ALERT_MINUTES: readonly number[] = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080]
/** Alert and Second Alert: at most two, never the same twice. */
const MAX_ITEM_ALERTS = 2
/** An all-day item's alert rings at this time of its day (minutes after midnight: 09:00, Apple's own default). */
const ALL_DAY_ALERT_MINUTE = 540
/** Travel Time (193): 0 = none, or minutes before; no value = automatic (Time to Leave, from the place's map pin). */
const TRAVEL_MINUTES: readonly number[] = [0, 5, 15, 30, 60, 90, 120]
/** A link is at most this long (193's CHECK). */
const ITEM_URL_MAX = 2048
/** A link an item may hold (193's CHECK, item_url_ok): https, a host name (no user name, no IP literal in brackets), an
 *  optional port, then only URL characters with % followed by two hex digits — no space, quote, angle bracket,
 *  backslash or control character, so nothing in it can end an iCalendar line or a quoted value. */
const ITEM_URL = /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::[0-9]{1,5})?(?:[/?#](?:%[0-9A-Fa-f]{2}|[A-Za-z0-9._~!$&'()*+,;=:@/?#-])*)?$/

type ShowAs = 'busy' | 'free'

/** A row's alerts as the writers may use them: null = not set (the area's own alert, as before 193); [] = none; else
 *  one or two allow-listed, distinct minutes, in their order (Alert, then Second Alert). Anything else reads as not set. */
function eventAlerts(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ITEM_ALERTS) return null
  if (!raw.every(m => typeof m === 'number' && ALERT_MINUTES.includes(m))) return null
  return new Set(raw).size === raw.length ? [...raw] as number[] : null
}

/** A row's Show As: 'busy' or 'free'; anything else (none, before 193) reads as not set — the length decides. */
function eventShowAs(raw: unknown): ShowAs | null {
  return raw === 'busy' || raw === 'free' ? raw : null
}

/** A row's link: only one ITEM_URL takes, at most ITEM_URL_MAX long; anything else is no link. */
function eventUrl(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length <= ITEM_URL_MAX && ITEM_URL.test(raw) ? raw : null
}

/** A row's travel time: 0 (none) or allow-listed minutes; anything else (none, before 193) reads as automatic (null). */
function eventTravel(raw: unknown): number | null {
  return typeof raw === 'number' && TRAVEL_MINUTES.includes(raw) ? raw : null
}

/** The day offset an all-day item's alert means: on the day (0–120), 1, 2 or 7 days before — each at 09:00. */
function allDayAlertDays(minutes: number): number {
  return minutes >= 10080 ? 7 : minutes >= 2880 ? 2 : minutes >= 1440 ? 1 : 0
}

/** Busy or Free on a calendar: Show As when set, else as before 193 — Busy with a length, Free without one and all day. */
function eventTransparency(showAs: unknown, timedWithLength: boolean): 'opaque' | 'transparent' {
  const set = eventShowAs(showAs)
  return (set ? set === 'busy' : timedWithLength) ? 'opaque' : 'transparent'
}

/** An item's place as the calendars get it (186): a name, maybe a town, maybe a map pin. */
interface EventPlace { name: string; locality?: string; lat?: number; lon?: number }

// eslint-disable-next-line no-control-regex -- control characters are exactly what is dropped
const PLACE_CONTROL = /[\x00-\x1F\x7F-\x9F\u2028\u2029]/g
const placeLine = (t: unknown, max: number) => typeof t !== 'string' ? ''
  : Array.from(t.replace(PLACE_CONTROL, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('').trim()
const placeCoord = (n: unknown, limit: number): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= limit

/**
 * A row's place as the writers may use it (186). The column is checked by the database, but a stored value is still
 * input (the warning in AGENTS.md — it lands in iCalendar lines): only a name of up to 120
 * characters, a town of up to 80, and coordinates in range are taken; anything else is no place, or no pin.
 */
function eventPlace(raw: unknown): EventPlace | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const name = placeLine(o.name, 120)
  if (!name) return null
  const out: EventPlace = { name }
  const locality = placeLine(o.locality, 80)
  if (locality && locality.toLowerCase() !== name.toLowerCase()) out.locality = locality
  if (placeCoord(o.lat, 90) && placeCoord(o.lon, 180)) { out.lat = o.lat; out.lon = o.lon }
  return out
}

/** "Jernbanetorget, Oslo": a place as one line. */
function placeText(p: EventPlace): string {
  return p.locality ? `${p.name}, ${p.locality}` : p.name
}

type EventTime = { date: string } | { dateTime: string; timeZone: string }

/** A slot's event: its title, start and end, Busy or Free. Apple's lines are built from it (icloudEvents.slotEvent). */
interface BlockEventBody {
  summary: string
  start: EventTime
  end: EventTime
  transparency: 'opaque' | 'transparent'
}

/**
 * The event of a slot: a day with no time is an all-day event (end = the next
 * day — DTEND is exclusive) and Free; a time is a wall-clock dateTime in
 * `timeZone` (DST-safe), Busy when the slot has a length, Free with a nominal
 * end when it doesn't — unless Show As says (193). null when the slot has no
 * usable day.
 */
function blockEventBody(b: EventBlock, opts: { done: boolean; timeZone: string }): BlockEventBody | null {
  if (!ISO_DAY.test(b.date ?? '')) return null
  const summary = calendarTitle(b.title, opts.done)
  const start = clockMinutes(b.start_time)
  if (start === null) {
    return { summary, start: { date: b.date }, end: { date: addDaysToIso(b.date, 1) }, transparency: eventTransparency(b.show_as, false) }
  }
  const busy = b.busy !== false
  const length = Math.min(1440, Math.max(1, Math.round(Number(b.duration_minutes) || (busy ? 60 : NOMINAL_EVENT_MINUTES))))
  const timeZone = itemTimeZone(opts.timeZone)
  return {
    summary,
    start: { dateTime: wallClockAt(b.date, start), timeZone },
    end: { dateTime: wallClockAt(b.date, start + length), timeZone },
    transparency: eventTransparency(b.show_as, busy),
  }
}

/** An RFC 3339 instant as the wall clock in `timeZone` ({ date, time 'HH:MM:SS' }). */
function wallClockIn(instant: string, timeZone: string): { date: string; time: string } | null {
  const ms = Date.parse(instant)
  if (!Number.isFinite(ms)) return null
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms))
  } catch {
    return null
  }
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}:${get('second')}` }
}

// ── src/features/calendar/calendarSeries.ts ──
// ─────────────────────────────────────────────────────────────────────────────
//  A repeating plan (schedule_blocks) as ONE repeating calendar event — the
//  pure mapping (written for Google Calendar in 147; since Google Calendar
//  went, 25.11.2026, Apple Calendar's series is built from it:
//  areas/icloudEvents.planEvent). Pure and import-free apart from the repeat
//  rule itself (daily/recurrence.ts) and the zone rule every event shares
//  (calendarEventRules.itemTimeZone, 183), so scripts/verify-calendar-
//  recurrence.cjs runs it as is.
//
//  The event (RFC 5545):
//    start / end  the FIRST occurrence: a wall-clock date-time plus its zone
//                 (TZID) — the zone the repeat is expanded in, so every
//                 occurrence keeps its clock time across a daylight-saving change.
//    recurrence   RRULE, RDATE, EXDATE lines. The occurrences are the RRULE's
//                 and the RDATEs', plus start itself, minus EXDATEs.
//
//  The kinds (recurrence.ts):
//    weekly            RRULE:FREQ=WEEKLY;WKST=MO;BYDAY=… (all seven days:
//                      FREQ=DAILY)
//    every N days      RRULE:FREQ=DAILY;INTERVAL=N
//    every N weeks     RRULE:FREQ=WEEKLY;INTERVAL=N;WKST=MO;BYDAY=… — WKST=MO
//                      because recurrence.ts counts Monday-first weeks
//    monthly, every N months, picked dates
//                      no RRULE can say "the Saturday nearest the 13th", so an
//                      RDATE list from occurrencesBetween: picked dates all of
//                      them; the monthly kinds up to a horizon a year ahead
//                      (`horizon`, kept on the row as icloud_horizon), written
//                      again when less than 90 days of it remain.
//    except_dates      EXDATE (only days the rule really has — an EXDATE must
//                      name a real occurrence).
//
//  Start = the rule's FIRST day on or after the later of effective_from and
//  the day the series starts from (`series_from`: the day the plan reached
//  Apple Calendar, icloud_from — owner, 14.10.2026: a plan added today must
//  not fill the calendar with its past weeks; the app's own projection still
//  starts at effective_from). Never the day itself: RFC 5545 counts the start
//  as an occurrence and leaves a start that doesn't fit the rule undefined. A
//  first day that was taken out stays the start and gets an EXDATE, so
//  skipping a day never moves the series.
//
//  A plan that crosses midnight (end before start, or equal = 24 h) ends on
//  the next day — the same reading as dayAgendaProjection.ts.
//
//  Since 155 (one item): a repeat with no time (start_time and end_time NULL)
//  is an ALL-DAY series — start/end are dates (the first day, the day after:
//  DTEND is exclusive) and every RDATE / EXDATE is a date
//  (`RDATE;VALUE=DATE:20261018,…`). Every series says whether it blocks time
//  (`transparency`): Busy for a time with a length, Free for a time without
//  one (busy false) and for all-day.
//
//  Since 193: End Repeat ends the RRULE — `COUNT=N` when the series starts on
//  the plan's own first day, else `UNTIL` its last day (recurrence.repeatLastDay):
//  a date for an all-day series, the last day's 23:59:59 in the plan's zone as
//  UTC for a timed one (RFC 5545: with a TZID start, UNTIL is UTC). The RDATE
//  kinds simply list no day after it (the horizon stops there). Show As sets
//  Busy / Free when the owner picked it (calendarEventRules.eventTransparency).
// ─────────────────────────────────────────────────────────────────────────────


/** The RDATE list of a monthly kind covers this many days past today. */
const SERIES_HORIZON_DAYS = 365
/** …and is written again once fewer than this many days of it remain. */
const SERIES_TOPUP_DAYS = 90
/** The zone of a plan that names none — the home zone (the owner lives in Oslo). */
const SERIES_FALLBACK_TIME_ZONE = SERVER_EVENT_TIME_ZONE
/** How far the first day is looked for: every 99 months, with a nearest
 *  weekday that fell before the start, is 100 months away. */
const FIRST_DAY_SEARCH_DAYS = 9 * 366

/** The columns of a schedule_blocks row the mapping reads. */
interface SeriesTemplate extends RepeatRule {
  title:        string
  /** 'HH:MM' or 'HH:MM:SS'; null (with end_time) = a repeat with no time — an all-day series (155). */
  start_time:   string | null
  end_time:     string | null
  /** false: a time with no length — Free (155). Missing = busy. */
  busy?:        boolean | null
  /** The zone its Google series was made in (147, before Google Calendar went) — the plan's zone when it names none
   *  of its own (a plan saved before 183). */
  google_calendar_time_zone?: string | null
  /** The zone the plan's times are in (183): the phone's when it was made. */
  time_zone?: string | null
  /** Where the plan happens (186): the row's jsonb, read through calendarEventRules.eventPlace. */
  place?: unknown
  /** Show As (193): 'busy' | 'free'; none = by its length, as before. */
  show_as?: unknown
  /** Alert and Second Alert (193), read through calendarEventRules.eventAlerts; none = the area's own. */
  alerts?: unknown
  /** The day its series starts from (the day it reached Apple Calendar): its first real day on or after this. */
  series_from?: string | null
}

/** The series event. A timed series: wall-clock dateTime + zone; an all-day one (155): dates. */
interface SeriesEventBody {
  summary:    string
  start:      { dateTime: string; timeZone: string } | { date: string }
  end:        { dateTime: string; timeZone: string } | { date: string }
  recurrence: string[]
  /** opaque = Busy, transparent = Free (155). */
  transparency: 'opaque' | 'transparent'
}

interface SeriesPushOptions { today: string; timeZone: string }

interface SeriesPlan {
  body:    SeriesEventBody
  /** The first occurrence ('yyyy-MM-dd') — the event's start. */
  first:   string
  /** Store on the row: the RDATE list's last day, or null when the event
   *  carries every occurrence (an RRULE, or all picked dates). */
  horizon: string | null
  /** Store on the row: the day the series starts from, or null when it
   *  starts at effective_from (no series_from given). */
  from:    string | null
}

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const TIME = /^(\d{2}):(\d{2})(?::(\d{2}))?/

/** The zone a series' times mean: a real zone name, else the home zone (calendarEventRules.itemTimeZone — a stored
 *  or device value is data: it lands in TZID= lines, security review 30.10.2026). */
function seriesTimeZone(tz: string | null | undefined): string {
  return itemTimeZone(tz)
}

/** The zone a plan's series is expanded in (183): the plan's own (`time_zone` — the phone's when it was made, changed
 *  only by the owner in the sheet), else the zone its Google series was made in (before 183), else the home zone.
 *  Never the device's at write time: a write from abroad never re-zones a plan. */
function planTimeZone(plan: Pick<SeriesTemplate, 'time_zone' | 'google_calendar_time_zone'>): string {
  const own = typeof plan.time_zone === 'string' ? plan.time_zone.trim() : ''
  return itemTimeZone(own || plan.google_calendar_time_zone)
}

/** 'HH:MM[:SS]' → 'HH:MM:SS', or null when it isn't a time. */
function clock(t: string): string | null {
  const m = TIME.exec(t ?? '')
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1]}:${m[2]}:${m[3] ?? '00'}`
}
const minutesOf = (hhmmss: string) => Number(hhmmss.slice(0, 2)) * 60 + Number(hhmmss.slice(3, 5))

/** '2026-10-13' + '16:30:00' → '20261013T163000' (an RFC 5545 local date-time). */
function icalStamp(day: string, hhmmss: string): string {
  return `${day.replace(/-/g, '')}T${hhmmss.replace(/:/g, '')}`
}

const everyOf = (rule: RepeatRule) => {
  const n = Math.floor(Number(rule.repeat_interval))
  return Number.isFinite(n) && n >= 1 ? n : 1
}

/** True for the kinds written as an RDATE list kept up to a horizon. */
function isHorizonKind(rule: RepeatRule): boolean {
  const kind = repeatKindOf(rule)
  return kind === 'monthly' || (kind === 'interval' && rule.repeat_unit === 'month')
}

/** The one RRULE line of the week- and day-shaped kinds; null for the others
 *  (monthly, every N months, picked dates) and for a week with no day. */
function seriesRrule(rule: RepeatRule): string | null {
  const kind = repeatKindOf(rule)
  if (kind === 'interval' && rule.repeat_unit === 'day') {
    const n = everyOf(rule)
    return n === 1 ? 'RRULE:FREQ=DAILY' : `RRULE:FREQ=DAILY;INTERVAL=${n}`
  }
  const weekShaped = kind === 'weekly' || (kind === 'interval' && rule.repeat_unit === 'week')
  if (!weekShaped) return null
  const days = weeklyDaysOf(rule)
  if (!days.length) return null
  const n = kind === 'interval' ? everyOf(rule) : 1
  if (n === 1 && days.length === 7) return 'RRULE:FREQ=DAILY'
  const byday = MONDAY_FIRST.filter(d => days.includes(d)).map(d => BYDAY[d]).join(',')
  return `RRULE:FREQ=WEEKLY${n > 1 ? `;INTERVAL=${n}` : ''};WKST=MO;BYDAY=${byday}`
}

/** The rule's own pattern, with no day taken out. */
const patternOf = (rule: RepeatRule): RepeatRule => ({ ...rule, except_dates: [] })

/** The UTC offset of `zone` at instant `ms`, in minutes (Oslo in summer: 120). */
function seriesZoneOffset(ms: number, zone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms) / 60_000)
}

/** The end of `day` (23:59:59) on `zone`'s clock as an RFC 5545 UTC stamp ('20261231T225959Z'). */
function endOfDayUtcStamp(day: string, zone: string): string {
  const wall = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 23, 59, 59)
  let at = wall - seriesZoneOffset(wall, zone) * 60_000
  at = wall - seriesZoneOffset(at, zone) * 60_000
  return new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/**
 * End Repeat's part of the RRULE (193), '' for a repeat that never ends: `;COUNT=N` when the series starts on the
 * plan's own first day — the calendar then counts the same N times — else `;UNTIL=` its last day (a date for an
 * all-day series; the day's end in `tz` as UTC for a timed one).
 */
function rruleEndPart(t: RepeatRule, first: string, allDay: boolean, tz: string): string {
  const count = repeatCountOf(t.repeat_count)
  if (count !== null && isIsoDay(t.effective_from)
      && nextOccurrences(patternOf(t), t.effective_from, 1, FIRST_DAY_SEARCH_DAYS)[0] === first) return `;COUNT=${count}`
  const last = repeatLastDay(t)
  if (!last) return ''
  return `;UNTIL=${allDay ? last.replace(/-/g, '') : endOfDayUtcStamp(last, tz)}`
}

/** The first day the rule's pattern has on or after its start — the later of
 *  effective_from and the day its series starts from (taken-out days count). */
function firstSeriesDay(rule: RepeatRule & Pick<SeriesTemplate, 'series_from'>, today: string): string | null {
  const start = isIsoDay(rule.effective_from) ? rule.effective_from : today
  const added = rule.series_from
  const from = isIsoDay(added) && added > start ? added : start
  return nextOccurrences(patternOf(rule), from, 1, FIRST_DAY_SEARCH_DAYS)[0] ?? null
}

/**
 * The series event for a repeating plan, or null when it has no occurrence
 * left to show (no day picked, every day taken out). `today` sets the
 * horizon of the monthly kinds; `timeZone` is the zone the times mean.
 */
function seriesEventFor(t: SeriesTemplate, opts: SeriesPushOptions): SeriesPlan | null {
  const allDay = t.start_time == null && t.end_time == null
  const startClock = allDay ? null : clock(t.start_time ?? '')
  const endClock = allDay ? null : clock(t.end_time ?? '')
  if ((!allDay && (!startClock || !endClock)) || !isIsoDay(opts.today)) return null
  const first = firstSeriesDay(t, opts.today)
  if (!first) return null

  const tz = seriesTimeZone(opts.timeZone)
  const except = new Set((t.except_dates ?? []).filter(isIsoDay))
  const pattern = patternOf(t)
  // All-day: dates (VALUE=DATE, no zone); timed: local date-times with TZID.
  const stamps = (days: readonly string[]) =>
    days.map(d => (startClock ? icalStamp(d, startClock) : d.replace(/-/g, ''))).join(',')
  const prefix = (name: 'RDATE' | 'EXDATE') => (allDay ? `${name};VALUE=DATE:` : `${name};TZID=${tz}:`)
  const recurrence: string[] = []
  let horizon: string | null = null
  let exdates: string[]

  const rrule = seriesRrule(t)
  if (rrule) {
    recurrence.push(`${rrule}${rruleEndPart(t, first, allDay, tz)}`)
    // Only days the rule really has, from its first one on.
    exdates = [...except].filter(d => d >= first && occursOn(pattern, d)).sort()
  } else {
    const reach = repeatKindOf(t) === 'dates'
      ? [...(t.repeat_dates ?? [])].filter(isIsoDay).sort().pop() ?? first
      : addDaysIso(first > opts.today ? first : opts.today, SERIES_HORIZON_DAYS)
    // A repeat that ends (193) lists no day after its last; its horizon is that day, so it is never topped up again.
    const end = repeatLastDay(t)
    const last = end && end < reach ? end : reach
    if (repeatKindOf(t) !== 'dates') horizon = last
    const days = occurrencesBetween(pattern, first, last)
    const extra = days.filter(d => d !== first && !except.has(d))
    if (!extra.length && except.has(first)) return null // nothing left to show
    if (extra.length) recurrence.push(`${prefix('RDATE')}${stamps(extra)}`)
    exdates = except.has(first) ? [first] : []
  }
  if (exdates.length) recurrence.push(`${prefix('EXDATE')}${stamps(exdates)}`)

  const from = isIsoDay(t.series_from) ? t.series_from : null
  if (!startClock || !endClock) {
    return {
      first, horizon, from,
      body: {
        summary: t.title,
        start: { date: first },
        end: { date: addDaysIso(first, 1) },
        recurrence,
        transparency: eventTransparency(t.show_as, false),
      },
    }
  }
  const endDay = minutesOf(endClock) <= minutesOf(startClock) ? addDaysIso(first, 1) : first
  return {
    first,
    horizon,
    from,
    body: {
      summary: t.title,
      start: { dateTime: `${first}T${startClock}`, timeZone: tz },
      end:   { dateTime: `${endDay}T${endClock}`, timeZone: tz },
      recurrence,
      transparency: eventTransparency(t.show_as, t.busy !== false),
    },
  }
}

// ── src/features/calendar/areas/icloudEvents.ts ──
// The app's events in Apple Calendar (Phase 2b, docs/features/calendar-plan.md):
// which area an item belongs to, and the iCalendar object iCloud keeps for it —
// built from the event rules (calendarEventRules.blockEventBody for a slot,
// calendarSeries.seriesEventFor for a repeating plan), plus the
// area's emoji, alert and a link back to the app. Pure; copied into
// supabase/functions/icloud-calendar by scripts/sync-icloud-shared.mjs, which
// is where it runs (verify-icloud-events checks the copy is current).


/** What an item's area is read from: its slot's or plan's category and source, its task's. */
interface AreaInput {
  category?:         string | null
  source_type?:      string | null
  task_source_type?: string | null
  domain?:           string | null
  project_id?:       string | null
  hevy_routine_id?:  string | null
}

const MEDIA_SOURCES = new Set(['movie', 'tv_series', 'tv_episode', 'media'])

/** The area an item goes to: football → training → games → media → work (with projects) → personal. */
function itemArea(x: AreaInput): AreaKey {
  const sources = [x.source_type, x.task_source_type].filter((s): s is string => !!s)
  if (x.category === 'football') return 'football'
  if (x.category === 'training' || sources.includes('training_session') || !!x.hevy_routine_id) return 'training'
  if (x.category === 'games' || sources.includes('game')) return 'games'
  if (x.category === 'media' || x.domain === 'media' || sources.some(s => MEDIA_SOURCES.has(s))) return 'media'
  if (x.category === 'work' || x.category === 'projects' || x.domain === 'work' || !!x.project_id || sources.includes('project_item')) return 'work'
  return 'personal'
}

/** An item wants a calendar when its choice is Calendar or Both; an old row (no choice saved) where it is now. */
function wantsCalendar(target: string | null | undefined, onACalendar: boolean): boolean {
  if (target === 'calendar' || target === 'both') return true
  if (target == null) return onACalendar
  return false
}

/** iCalendar text: backslash, semicolon, comma and every line break escaped; other control characters dropped
 *  (a lone CR, U+0085 or U+2028/2029 could end a line for some parsers — security reviews, 30.10.2026). */
function icsEscape(t: string): string {
  return t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')
    // eslint-disable-next-line no-control-regex -- matching control characters is the point: they are dropped
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u2028\u2029]/g, '')
}

/** A content line folded at 75 octets (UTF-8), never inside a character. */
function foldLine(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0 }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

/** The home zone as a VTIMEZONE (Europe/Oslo: CET/CEST) — written as is since Phase 1's live check. */
const VTIMEZONE_OSLO = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Oslo',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE',
]

const ics8 = (day: string) => day.replace(/-/g, '')
const icsStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

const MINUTE = 60_000

const zoneClocks = new Map<string, Intl.DateTimeFormat>()
/** `zone`'s UTC offset at instant `t`, in minutes (Oslo in summer: 120). One formatter per zone (making one is the slow part). */
function zoneOffsetAt(t: number, zone: string): number {
  let clock = zoneClocks.get(zone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    zoneClocks.set(zone, clock)
  }
  const p = Object.fromEntries(clock.formatToParts(new Date(t)).map(x => [x.type, x.value]))
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t) / MINUTE)
}

/** Every change of `zone`'s offset in [from, to): its instant (to the minute) and the offsets on each side. */
function zoneTransitions(zone: string, from: number, to: number): { at: number; before: number; after: number }[] {
  const out: { at: number; before: number; after: number }[] = []
  const DAY = 1440 * MINUTE
  let prev = zoneOffsetAt(from, zone)
  for (let t = from + DAY; t <= to; t += DAY) {
    const cur = zoneOffsetAt(t, zone)
    if (cur === prev) continue
    let lo = t - DAY
    let hi = t
    while (hi - lo > MINUTE) {
      const mid = lo + Math.max(1, Math.floor((hi - lo) / MINUTE / 2)) * MINUTE
      if (zoneOffsetAt(mid, zone) === prev) lo = mid
      else hi = mid
    }
    out.push({ at: hi, before: prev, after: cur })
    prev = cur
  }
  return out
}

const icsOffset = (m: number) => `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}${pad(Math.abs(m) % 60)}`

/**
 * Any real zone as a VTIMEZONE (183: an item's own zone — RFC 5545 wants one for every TZID an object names), from
 * the runtime's own zone data in the five years around `year` (two before, so even a southern summer that began the
 * year before has its onset). A zone with no change there is one STANDARD; a change that falls on the same weekday
 * of the same month at the same local time in every one of those years is a yearly rule (BYMONTH + BYDAY, as Oslo's);
 * anything else — a zone that changed its rules — lists its changes, so nothing is promised past what is known. The
 * home zone keeps VTIMEZONE_OSLO. Only a zone name the runtime knows gets here (itemTimeZone): anything else throws.
 */
const zoneDefinitions = new Map<string, string[]>()
function vtimezoneLines(zone: string, year: number): string[] {
  if (zone === 'Europe/Oslo') return VTIMEZONE_OSLO
  if (!IANA_ZONE.test(zone) || itemTimeZone(zone) !== zone) throw new Error('Not a zone this runtime knows — not written')
  const y = Number.isInteger(year) && year > 1970 && year < 3000 ? year : new Date().getUTCFullYear()
  const key = `${zone}|${y}`
  const known = zoneDefinitions.get(key)
  if (known) return known
  const lines = zoneDefinition(zone, y)
  // Bounded (security review, 02.11.2026): a run that meets many zones and years never grows it without end.
  if (zoneDefinitions.size >= 200) zoneDefinitions.clear()
  zoneDefinitions.set(key, lines)
  return lines
}

function zoneDefinition(zone: string, y: number): string[] {
  const YEARS = 5
  const changes = zoneTransitions(zone, Date.UTC(y - 2, 0, 1), Date.UTC(y - 2 + YEARS, 0, 1))
  const wall = (t: number, offset: number) => new Date(t + offset * MINUTE)
  const stamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`
  const part = (kind: 'STANDARD' | 'DAYLIGHT', before: number, after: number, start: string, rule?: string) =>
    [`BEGIN:${kind}`, `TZOFFSETFROM:${icsOffset(before)}`, `TZOFFSETTO:${icsOffset(after)}`, `DTSTART:${start}`, ...(rule ? [rule] : []), `END:${kind}`]
  if (!changes.length) {
    const offset = zoneOffsetAt(Date.UTC(y, 0, 1), zone)
    return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...part('STANDARD', offset, offset, '19700101T000000'), 'END:VTIMEZONE']
  }
  const parts: string[] = []
  for (const kind of ['DAYLIGHT', 'STANDARD'] as const) {
    const mine = changes.filter(c => (c.after > c.before) === (kind === 'DAYLIGHT'))
    if (!mine.length) continue
    const shape = mine.map(c => {
      const d = wall(c.at, c.before)
      const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
      return { d, month: d.getUTCMonth() + 1, weekday: d.getUTCDay(), nth: Math.ceil(d.getUTCDate() / 7), last: d.getUTCDate() + 7 > lastDay,
        clock: `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`, before: c.before, after: c.after }
    })
    const first = shape[0]
    const same = shape.every(x => x.month === first.month && x.weekday === first.weekday && x.clock === first.clock
      && x.before === first.before && x.after === first.after)
    const nth = shape.every(x => x.nth === first.nth) ? String(first.nth) : shape.every(x => x.last) ? '-1' : null
    const everyYear = shape.length === YEARS && new Set(shape.map(x => x.d.getUTCFullYear())).size === YEARS
    if (same && nth && everyYear) {
      parts.push(...part(kind, first.before, first.after, stamp(first.d), `RRULE:FREQ=YEARLY;BYMONTH=${first.month};BYDAY=${nth}${BYDAY[first.weekday]}`))
    } else {
      for (const x of shape) parts.push(...part(kind, x.before, x.after, stamp(x.d)))
    }
  }
  return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...parts, 'END:VTIMEZONE']
}

/** DTSTART / DTEND from the event rules' form: a date (all day) or a wall-clock time in a zone. The last guard: a TZID is a
 *  zone name's shape or the line is not written (183 — the zone is the item's, i.e. input). */
function timeLine(name: 'DTSTART' | 'DTEND', t: EventTime): string {
  if ('date' in t) return `${name};VALUE=DATE:${ics8(t.date)}`
  if (!IANA_ZONE.test(t.timeZone) || t.timeZone.length > 64) throw new Error('An event zone is not a zone name — not written')
  return `${name};TZID=${t.timeZone}:${t.dateTime.replace(/[-:]/g, '').slice(0, 15)}`
}

/** "✓ 🏋️ Lower B": the done mark first, then the area's emoji. */
function areaTitle(summary: string, area: CalendarArea): string {
  const done = summary.startsWith('✓ ')
  const rest = done ? summary.slice(2) : summary
  const titled = area.emoji ? `${area.emoji} ${rest}` : rest
  return done ? `✓ ${titled}` : titled
}

/** Apple's own "no alert" (2b-3): without any VALARM the iPhone may add the owner's default alert, so "None" is written
 *  as this marker — an alert of 01.04.1976 that never fires (to confirm live). */
const NO_ALERT = ['BEGIN:VALARM', 'ACTION:NONE', 'TRIGGER;VALUE=DATE-TIME:19760401T005545Z', 'END:VALARM']

/** The event's alert. Timed: the area's, before its start ("-PT60M"; at the start "PT0S"). All day: the owner's
 *  all-day alert, at a time on its day ("PT540M" = 09:00) or the day before ("-PT900M" = 09:00 the day before).
 *  None: Apple's no-alert marker. */
function alarmLines(minutes: number | null, timed: boolean, title: string, allDay: AllDayAlert | null): string[] {
  const at = (trigger: string) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(title)}`, `TRIGGER:${trigger}`, 'END:VALARM']
  if (timed) return minutes === null ? NO_ALERT : at(minutes === 0 ? 'PT0S' : `-PT${minutes}M`)
  const m = allDay && /^([01]\d|2[0-3]):([0-5]\d)$/.exec(allDay.time)
  if (!allDay || !m) return NO_ALERT
  const ofDay = Number(m[1]) * 60 + Number(m[2])
  if (allDay.dayBefore) return at(`-PT${1440 - ofDay}M`)
  return at(ofDay === 0 ? 'PT0S' : `PT${ofDay}M`)
}

/** An alert's TRIGGER (193): a timed item's minutes before its start ("-PT30M", at the start "PT0S"); an all-day item's
 *  day offset at 09:00, counted from the day's midnight ("PT540M" on the day, "-PT900M" the day before). */
function alertTrigger(minutes: number, timed: boolean): string {
  if (timed) return minutes === 0 ? 'PT0S' : `-PT${minutes}M`
  const days = allDayAlertDays(minutes)
  return days === 0 ? `PT${ALL_DAY_ALERT_MINUTE}M` : `-PT${days * 1440 - ALL_DAY_ALERT_MINUTE}M`
}

/** Every TRIGGER an item's own alert can be (the last guard compares with these, exactly). */
const ITEM_TRIGGERS: readonly string[] = [...new Set(ALERT_MINUTES.flatMap(m => [alertTrigger(m, true), alertTrigger(m, false)]))]

/**
 * The event's alerts (193). An item with alerts of its own (Alert and Second Alert) gets those — none is Apple's
 * no-alert marker; an item with none of its own gets the area's, as before 193 (alarmLines). The last guard: each
 * TRIGGER is one ITEM_TRIGGERS names, or nothing is written.
 */
function itemAlarmLines(raw: unknown, timed: boolean, title: string, area: Pick<CalendarArea, 'alertMinutes'>, allDay: AllDayAlert | null): string[] {
  const alerts = eventAlerts(raw)
  if (alerts === null) return alarmLines(area.alertMinutes, timed, title, allDay)
  if (!alerts.length) return NO_ALERT
  const triggers = [...new Set(alerts.map(m => alertTrigger(m, timed)))]
  if (!triggers.every(t => ITEM_TRIGGERS.includes(t))) throw new Error('An event alert is not one the app offers — not written')
  return triggers.flatMap(t => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(title)}`, `TRIGGER:${t}`, 'END:VALARM'])
}

/** Apple's Time to Leave line (186): written with a map pin, so the iPhone works out the travel time itself. */
const TRAVEL_ADVISORY = 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'
const TRAVEL_LINE = new RegExp(`^X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT(?:${TRAVEL_MINUTES.filter(m => m > 0).join('|')})M$`)

/**
 * The place and its travel time (193). Automatic (no value, every item before 193): the place's lines as 186 writes
 * them — with a map pin, Apple's Time to Leave. None (0): the place without Time to Leave. Minutes: the place without
 * Time to Leave, plus Apple's own travel time (`X-APPLE-TRAVEL-DURATION`, the property the iPhone writes for a travel
 * time picked by hand — to confirm live that it honours one a server wrote). The last guard: the travel line has the
 * exact shape built, or nothing is written.
 */
function placeAndTravelLines(place: EventPlace | null | undefined, rawTravel: unknown): string[] {
  const lines = locationLines(place)
  const travel = eventTravel(rawTravel)
  if (travel === null) return lines
  const kept = lines.filter(l => l !== TRAVEL_ADVISORY)
  if (travel === 0) return kept
  const line = `X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT${travel}M`
  if (!TRAVEL_LINE.test(line)) throw new Error('An event travel time is not one the app offers — not written')
  return [...kept, line]
}

/** The event's URL field (193): the item's own link when it has one (https, checked again — a stored value is input),
 *  else the link to its day in the app, as before. The last guard: the value is one ITEM_URL takes, or nothing is
 *  written — a URI value isn't escaped in iCalendar, so only an allow-list keeps a line or a parameter out of it. */
function urlLine(raw: unknown, link: string): string {
  const value = eventUrl(raw) ?? link
  if (value.length > ITEM_URL_MAX || !ITEM_URL.test(value)) throw new Error('An event link is not a web address the app takes — not written')
  return `URL;VALUE=URI:${value}`
}

/** A repeat's RRULE exactly as calendarSeries builds it (with 193's COUNT or UNTIL) — the last guard refuses any other. */
const RRULE_LINE = /^RRULE:FREQ=(?:DAILY|WEEKLY)(?:;INTERVAL=[1-9][0-9]?)?(?:;WKST=MO;BYDAY=(?:SU|MO|TU|WE|TH|FR|SA)(?:,(?:SU|MO|TU|WE|TH|FR|SA)){0,6})?(?:;COUNT=[1-9][0-9]{0,2}|;UNTIL=[0-9]{8}(?:T[0-9]{6}Z)?)?$/

/** What an event's notes carry (the owner's choice, 2b-3): the item's own notes and/or the link back to the app. */
function eventNotes(mode: NotesMode, notes: string | null | undefined, link: string): string {
  const own = mode === 'notes+link' || mode === 'notes' ? notes?.trim() : ''
  const back = mode === 'notes+link' || mode === 'link' ? `Open in Lasci's Board: ${link}` : ''
  return [own, back].filter(Boolean).join('\n\n')
}

/** A link to the day in the app: tappable in Apple Calendar's URL field and its notes. */
function dayLink(appUrl: string, day: string): string {
  return `${appUrl.replace(/#.*$/, '')}#/daily?date=${day}`
}

/** The owner's settings for every event (Settings → Calendar, 2b-3). */
interface EventLook { notes: NotesMode; allDayAlert: AllDayAlert | null }

interface EventParts {
  uid:        string
  body:       Pick<BlockEventBody, 'summary' | 'start' | 'end' | 'transparency'> & { recurrence?: string[] }
  area:       CalendarArea
  look:       EventLook
  notes:      string | null | undefined
  link:       string
  now:        Date
  /** Where it happens (186): LOCATION, and with coordinates Apple's map pin. */
  place?:     EventPlace | null
  /** The item's own alerts (193), as stored — read through eventAlerts; none = the area's. */
  alerts?:    unknown
  /** The item's own link (193), as stored — read through eventUrl; none = the link to its day. */
  url?:       unknown
  /** The item's travel time (193), as stored — read through eventTravel; none = automatic. */
  travel?:    unknown
}

/** A value inside Apple's quoted parameters (X-TITLE="…"): letters, digits, spaces and plain punctuation only — a quote,
 *  iCalendar's own : and ;, a control character or anything else becomes a space (an allow-list, not escaping: the place
 *  is input). */
function pinText(t: string, max: number): string {
  return Array.from(t.replace(/[^\p{L}\p{M}\p{N} .,'&()/+#@!?\u2013\u2014-]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('').trim()
    // A combining mark first would join the opening quote into one character (security review, 03.11.2026).
    .replace(/^\p{M}+/u, '').trim()
}
/** Every quote in the pin line stands alone: a mark or a "prepend" letter beside it would join it into one character,
 *  and a parser that reads characters, not code points, would miss the quote. */
const pinQuotes = (line: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(line)].filter(s => s.segment === '"').length
/** The pin line exactly as locationLines builds it — the last guard refuses anything else. */
const PIN_LINE = /^X-APPLE-STRUCTURED-LOCATION;VALUE=URI;(?:X-ADDRESS="[^"\p{Cc}]{1,80}";)?X-APPLE-RADIUS=70;X-TITLE="[^"\p{Cc}]{1,120}":geo:-?\d{1,2}\.\d{6},-?\d{1,3}\.\d{6}$/u

/**
 * An event's place (186), in the form the owner's Apple check kept (29.10.2026, which sent a full street address in
 * X-ADDRESS; here it is the town): LOCATION as two lines (the name, then the town), and with coordinates Apple's map pin (X-APPLE-STRUCTURED-LOCATION, a geo: point) plus the travel advisory
 * that lets the iPhone's Time to Leave work. No coordinates: the name alone, no pin.
 */
function locationLines(place: EventPlace | null | undefined): string[] {
  if (!place) return []
  const lines = [`LOCATION:${icsEscape(place.locality ? `${place.name}\n${place.locality}` : place.name)}`]
  if (typeof place.lat !== 'number' || typeof place.lon !== 'number' || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)
      || Math.abs(place.lat) > 90 || Math.abs(place.lon) > 180) return lines
  const title = pinText(place.name, 120)
  const address = place.locality ? pinText(place.locality, 80) : ''
  if (!title) return lines
  const pin = `X-APPLE-STRUCTURED-LOCATION;VALUE=URI;${address ? `X-ADDRESS="${address}";` : ''}X-APPLE-RADIUS=70;`
    + `X-TITLE="${title}":geo:${place.lat.toFixed(6)},${place.lon.toFixed(6)}`
  if (!PIN_LINE.test(pin) || pinQuotes(pin) !== (address ? 4 : 2)) return lines
  return [...lines, pin, 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC']
}

/** One VCALENDAR with one VEVENT, lines folded, CRLF throughout. */
function eventObject(p: EventParts): string {
  const timed = !('date' in p.body.start)
  const title = areaTitle(p.body.summary, p.area)
  const notes = eventNotes(p.look.notes, p.notes, p.link)
  const zones = timed && 'timeZone' in p.body.start ? vtimezoneLines(p.body.start.timeZone, Number(p.body.start.dateTime.slice(0, 4))) : []
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Lasci's Board//Calendar//EN", 'CALSCALE:GREGORIAN', ...zones,
    'BEGIN:VEVENT',
    `UID:${p.uid}`,
    `DTSTAMP:${icsStamp(p.now)}`,
    timeLine('DTSTART', p.body.start),
    timeLine('DTEND', p.body.end),
    ...(p.body.recurrence ?? []),
    `SUMMARY:${icsEscape(title)}`,
    ...(notes ? [`DESCRIPTION:${icsEscape(notes)}`] : []),
    ...placeAndTravelLines(p.place, p.travel),
    urlLine(p.url, p.link),
    `TRANSP:${p.body.transparency === 'transparent' ? 'TRANSPARENT' : 'OPAQUE'}`,
    ...itemAlarmLines(p.alerts, timed, title, p.area, p.look.allDayAlert),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  // A repeat's rule only as the app builds it (193's End Repeat included); a VTIMEZONE's yearly rule is the zone's.
  if ((p.body.recurrence ?? []).some(l => l.startsWith('RRULE') && !RRULE_LINE.test(l))) throw new Error('A repeat rule is not one the app builds — not written')
  // The last guard: no line may carry a control character (a property smuggled in through any field).
  // eslint-disable-next-line no-control-regex -- matching control characters is the point: such a line is refused
  if (lines.some(l => /[\x00-\x08\x0A-\x1F\x7F-\x9F\u2028\u2029]/.test(l))) throw new Error('An event line holds a control character — not written')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}

/** A slot's event (time_blocks): its id names it in iCloud, so a move or rename replaces it in place. */
function slotEvent(
  block: EventBlock & { id: string; notes?: string | null; url?: unknown; travel_minutes?: unknown },
  o: { done: boolean; taskNotes?: string | null; area: CalendarArea; look: EventLook; timeZone: string; appUrl: string; now: Date },
): { uid: string; ics: string } | null {
  const body = blockEventBody(block, { done: o.done, timeZone: o.timeZone })
  if (!body) return null
  const uid = `lasci-slot-${block.id}@lasciviens.github.io`
  const notes = [block.notes?.trim(), o.taskNotes?.trim()].filter(Boolean).join('\n\n') || null
  return { uid, ics: eventObject({ uid, body, area: o.area, look: o.look, notes, link: dayLink(o.appUrl, block.date), now: o.now, place: eventPlace(block.place),
    alerts: block.alerts, url: block.url, travel: block.travel_minutes }) }
}

/** A repeating plan's ONE series event (schedule_blocks), from the day it reached Apple Calendar (`icloud_from`). */
function planEvent(
  plan: SeriesTemplate & { id: string; notes?: string | null; icloud_from?: string | null; url?: unknown; travel_minutes?: unknown },
  o: { area: CalendarArea; look: EventLook; today: string; timeZone: string; appUrl: string; now: Date },
): { uid: string; ics: string; plan: SeriesPlan } | null {
  // A series starts where it reached this calendar.
  const series = seriesEventFor({ ...plan, series_from: plan.icloud_from ?? o.today }, { today: o.today, timeZone: o.timeZone })
  if (!series) return null
  const uid = `lasci-plan-${plan.id}@lasciviens.github.io`
  return { uid, plan: series, ics: eventObject({ uid, body: series.body, area: o.area, look: o.look, notes: plan.notes, link: dayLink(o.appUrl, series.first), now: o.now, place: eventPlace(plan.place),
    alerts: plan.alerts, url: plan.url, travel: plan.travel_minutes }) }
}

/** A moment as Oslo's wall clock ("2026-10-28T17:30:00"), or null for no real moment. */
function osloWallClock(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(t)).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}

/** A Hevy workout's event in the Training calendar (owner, 31.10.2026: "Workouts and calendar items"): its real start
 *  and end, its Hevy notes, never an alert — it is done. Named by its key (`hevy_workouts.icloud_key`, a uuid the
 *  database makes from Hevy's id), so nothing from outside is in its address. An hour when Hevy gave no real end. */
function workoutEvent(
  w: { key: string; title: string | null; description?: string | null; start_time: string | null; end_time: string | null },
  o: { area: CalendarArea; look: EventLook; appUrl: string; now: Date },
): { uid: string; ics: string } | null {
  const start = osloWallClock(w.start_time)
  if (!start || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(w.key)) return null
  const began = Date.parse(w.start_time as string)
  const ended = w.end_time ? Date.parse(w.end_time) : NaN
  const end = osloWallClock(new Date(Number.isFinite(ended) && ended > began ? ended : began + 3_600_000).toISOString()) as string
  const uid = `lasci-workout-${w.key}@lasciviens.github.io`
  const body = {
    summary: w.title?.trim() || 'Workout',
    start: { dateTime: start, timeZone: 'Europe/Oslo' }, end: { dateTime: end, timeZone: 'Europe/Oslo' },
    transparency: 'opaque' as const,
  }
  return { uid, ics: eventObject({ uid, body, area: { ...o.area, alertMinutes: null }, look: o.look, notes: w.description, link: dayLink(o.appUrl, start.slice(0, 10)), now: o.now }) }
}

/** Where an item's event lives in its area's calendar. */
const eventFileName = (uid: string) => `${uid.replace(/@.*$/, '').replace(/[^a-z0-9-]/gi, '-')}.ics`

/* eslint-enable @typescript-eslint/no-unused-vars */
// </icloud-shared>
// <icloud-import-shared>
// GENERATED from src/ by scripts/sync-icloud-shared.mjs. Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */

// ── src/features/calendar/imports/icloudImportRules.ts ──
// ─────────────────────────────────────────────────────────────────────────────
//  iPhone calendars in the app (07.12.2026, docs/features/calendar-plan.md):
//  the PURE rules of an event read in from a calendar the owner picked, and of
//  the change the app writes back to it. Copied into the icloud-calendar edge
//  function by scripts/sync-icloud-shared.mjs (the `<icloud-import-shared>`
//  block, after the `<icloud-shared>` block whose names it uses), where it runs;
//  verified by scripts/verify-icloud-import.cjs against the samples in
//  scripts/golden/icloud-import/.
//
//  Everything an iCloud calendar holds is INPUT — someone else's invitation, a
//  shared calendar, a file another client wrote (the warning in AGENTS.md):
//    - one allow-list parser reads an object: caps first (size, lines, events,
//      depth), well-formed text, CRLF or LF only, known components only;
//    - a value goes to the database only as cleaned text (control and bidi
//      characters out, length caps) and is checked again by the database;
//    - an RRULE is never expanded here: it maps to a capped app repeat or is
//      refused with a reason from a fixed list;
//    - the address of a write is built from server-only rows and compared
//      exactly (importEventUrl) — never startsWith;
//    - a write changes only the properties of the fields the app changed and
//      keeps every other line byte for byte (patchImportObject); the last guard
//      (importGuard) parses the result again and refuses any line it didn't build.
// ─────────────────────────────────────────────────────────────────────────────


// ── Caps ─────────────────────────────────────────────────────────────────────

/** One calendar object (a .ics file) the app reads or writes: at most this many bytes (UTF-8). */
const IMPORT_OBJECT_MAX_BYTES = 256 * 1024
/** At most this many VEVENTs in one object (a series and its changed days). */
const IMPORT_MAX_VEVENTS = 200
/** At most this many content lines in one object. */
const IMPORT_MAX_LINES = 20_000
/** One unfolded content line: at most this many characters. */
const IMPORT_LINE_MAX = 65_536
/** At most this many parameters on one line. */
const IMPORT_MAX_PARAMS = 20
/** An RRULE value: at most this many characters. */
const IMPORT_RRULE_MAX = 300
/** A title as the app keeps it (apply_icloud_import checks the same). */
const IMPORT_TITLE_MAX = 500
/** Notes as the app keeps them. */
const IMPORT_NOTES_MAX = 10_000
/** An event's UID: at most this many printable characters. */
const IMPORT_UID_MAX = 255
/** The longest event brought in: an all-day event of 366 days, or a timed one of 366 × 24 hours (owner, 07.12.2026: D9). */
const IMPORT_SPAN_MAX_DAYS = 366
/** A series' days taken out or moved, read in one change (EXDATE, RECURRENCE-ID). */
const IMPORT_EXCEPTIONS_MAX = 31
/** How far back the first import goes (owner, 07.12.2026: "go back for 6 months"). */
const IMPORT_BACK_MONTHS = 6
/** How far ahead (D2: 1 year, the reach of the app's repeats). */
const IMPORT_AHEAD_DAYS = 365

/** The refusal of the last guard (importGuard) — the queue row waits with this text. */
const IMPORT_GUARD = 'An iPhone event change is not one the app builds — not written'

// ── Why an object is not brought in (a fixed list; the card counts them) ─────

const IMPORT_SKIPS = {
  'too-big':         'Bigger than 256 KB',
  'too-many-events': 'More than 200 events in one file',
  'bad-text':        'Not readable text (bad characters)',
  'bad-structure':   'Not a calendar file the app can read',
  'no-event':        'Holds no event',
  'mixed-uids':      'Holds events of more than one kind',
  'override-only':   'Only one day of a repeat that is not in this calendar',
  'bad-uid':         'An event name the app can\'t read',
  'app-own':         'The app\'s own event',
  'cancelled':       'Cancelled',
  'bad-time':        'A start or end the app can\'t read',
  'unknown-zone':    'A time zone the app doesn\'t know',
  'too-long':        'Longer than 366 days',
} as const
type ImportSkip = keyof typeof IMPORT_SKIPS

// ── The parser ───────────────────────────────────────────────────────────────

/** One content line: its name (upper case), parameters, value, the line unfolded, and the physical lines as read. */
interface IcsLine {
  name:   string
  params: [string, string[]][]
  value:  string
  /** The line unfolded (name, parameters, ':' and value). */
  text:   string
  /** The physical lines it was read from — kept byte for byte by a patch. */
  raw:    string[]
  /** The components it sits in, outermost first (['VCALENDAR', 'VEVENT', 'VALARM']). */
  path:   string[]
  /** The VEVENT it belongs to (its index in IcsObject.events), else -1. */
  event:  number
}

interface IcsEvent {
  /** Index of its BEGIN:VEVENT and END:VEVENT lines in IcsObject.lines. */
  begin:  number
  end:    number
  /** Its own properties (not those of a VALARM inside it): name → line indexes. */
  props:  Map<string, number[]>
  /** Its VALARMs: the index of each BEGIN:VALARM and END:VALARM. */
  alarms: { begin: number; end: number }[]
}

interface IcsObject {
  lines:  IcsLine[]
  events: IcsEvent[]
  /** The TZIDs of its VTIMEZONEs. */
  zones:  string[]
}

/** Components the app reads, and where each may sit. Anything else is refused. */
const IMPORT_CHILDREN: Record<string, readonly string[]> = {
  '':         ['VCALENDAR'],
  VCALENDAR:  ['VEVENT', 'VTIMEZONE'],
  VEVENT:     ['VALARM'],
  VTIMEZONE:  ['STANDARD', 'DAYLIGHT'],
  VALARM:     [],
  STANDARD:   [],
  DAYLIGHT:   [],
}

const IMPORT_NAME = /^[A-Za-z0-9-]{1,64}$/
// A character the text may not hold: C0 controls but TAB, CR and LF; DEL; C1; a replacement character (bad UTF-8 decoded).
// eslint-disable-next-line no-control-regex -- matching control characters is the point: such an object is refused
const IMPORT_BAD_CHAR = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/
const IMPORT_LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

const importUtf8 = new TextEncoder()
const importBytes = (s: string) => importUtf8.encode(s).length

/** "name;p=v;q=\"a:b\":value" → its parts, or null when it isn't one (a quoted value runs to its closing quote). */
function importContentLine(text: string): { name: string; params: [string, string[]][]; value: string } | null {
  const head = /^[A-Za-z0-9-]+/.exec(text)
  if (!head || head[0].length > 64) return null
  let i = head[0].length
  const params: [string, string[]][] = []
  while (text[i] === ';') {
    const pn = /^[A-Za-z0-9-]+=/.exec(text.slice(i + 1, i + 70))
    if (!pn || params.length >= IMPORT_MAX_PARAMS) return null
    i += 1 + pn[0].length
    const values: string[] = []
    for (;;) {
      if (text[i] === '"') {
        const close = text.indexOf('"', i + 1)
        if (close < 0) return null
        values.push(text.slice(i + 1, close))
        i = close + 1
      } else {
        const m = /^[^";:,]*/.exec(text.slice(i)) as RegExpExecArray
        values.push(m[0])
        i += m[0].length
      }
      if (text[i] !== ',') break
      i++
    }
    params.push([pn[0].slice(0, -1).toUpperCase(), values])
  }
  if (text[i] !== ':') return null
  return { name: head[0].toUpperCase(), params, value: text.slice(i + 1) }
}

/**
 * One calendar object, read by the allow-list parser; a reason from IMPORT_SKIPS when it isn't one the app reads.
 * Caps first, then the text (well-formed, no control character but TAB/CR/LF, CRLF or LF throughout — a lone CR is a
 * line break to some readers and not to others), then the structure (one VCALENDAR holding VEVENTs and VTIMEZONEs,
 * a VEVENT holding VALARMs — nothing else, every BEGIN with its END).
 */
function parseIcsObject(ics: unknown): IcsObject | { skip: ImportSkip } {
  if (typeof ics !== 'string') return { skip: 'bad-text' }
  if (ics.length > IMPORT_OBJECT_MAX_BYTES || importBytes(ics) > IMPORT_OBJECT_MAX_BYTES) return { skip: 'too-big' }
  if (IMPORT_BAD_CHAR.test(ics) || IMPORT_LONE_SURROGATE.test(ics)) return { skip: 'bad-text' }
  const crlf = ics.includes('\r')
  if (crlf && (/\r(?!\n)/.test(ics) || /(?<!\r)\n/.test(ics))) return { skip: 'bad-structure' }
  const physical = ics.split(crlf ? '\r\n' : '\n')
  while (physical.length && physical[physical.length - 1] === '') physical.pop()
  const bad = { skip: 'bad-structure' as const }

  const grouped: string[][] = []
  for (const p of physical) {
    if (p === '') return bad
    if (p[0] === ' ' || p[0] === '\t') {
      if (!grouped.length) return bad
      grouped[grouped.length - 1].push(p)
    } else {
      if (grouped.length >= IMPORT_MAX_LINES) return { skip: 'too-big' }
      grouped.push([p])
    }
  }

  const lines: IcsLine[] = []
  const events: IcsEvent[] = []
  const zones: string[] = []
  const stack: string[] = []
  let calendars = 0
  let closed = false
  let event: IcsEvent | null = null
  let alarm = -1
  for (const raw of grouped) {
    const text = raw[0] + raw.slice(1).map(p => p.slice(1)).join('')
    if (text.length > IMPORT_LINE_MAX) return { skip: 'too-big' }
    const parsed = importContentLine(text)
    if (!parsed || closed) return bad
    const at = lines.length
    const parent = stack[stack.length - 1] ?? ''
    if (parsed.name === 'BEGIN' || parsed.name === 'END') {
      const comp = parsed.value.toUpperCase()
      if (parsed.params.length || !IMPORT_NAME.test(parsed.value)) return bad
      if (parsed.name === 'BEGIN') {
        if (!(IMPORT_CHILDREN[parent] ?? []).includes(comp)) return bad
        if (comp === 'VCALENDAR' && ++calendars > 1) return bad
        if (comp === 'VEVENT') {
          if (events.length >= IMPORT_MAX_VEVENTS) return { skip: 'too-many-events' }
          event = { begin: at, end: -1, props: new Map(), alarms: [] }
        }
        if (comp === 'VALARM') alarm = at
        lines.push({ ...parsed, text, raw, path: [...stack], event: event ? events.length : -1 })
        stack.push(comp)
      } else {
        if (parent !== comp) return bad
        stack.pop()
        lines.push({ ...parsed, text, raw, path: [...stack], event: event ? events.length : -1 })
        if (comp === 'VALARM' && event) { event.alarms.push({ begin: alarm, end: at }); alarm = -1 }
        if (comp === 'VEVENT' && event) { event.end = at; events.push(event); event = null }
        if (comp === 'VCALENDAR') closed = true
      }
      continue
    }
    if (!stack.length) return bad
    lines.push({ ...parsed, text, raw, path: [...stack], event: event ? events.length : -1 })
    if (event && parent === 'VEVENT') event.props.set(parsed.name, [...(event.props.get(parsed.name) ?? []), at])
    if (parent === 'VTIMEZONE' && parsed.name === 'TZID') zones.push(parsed.value)
  }
  if (!closed || stack.length) return bad
  return { lines, events, zones }
}

// ── Values ───────────────────────────────────────────────────────────────────

/** A TEXT value unescaped (RFC 5545 §3.3.11): \n → line break, \, \; \\ → the character. */
function icsTextValue(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

// Bidi and invisible format characters: a title with one can read differently than it is (a push, a list).
const IMPORT_BIDI = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF]/g
// eslint-disable-next-line no-control-regex -- control characters are what is taken out
const IMPORT_CONTROL = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g

/** Text as the app stores it: control and bidi characters out, at most `max` characters (whole code points). A title is
 *  one line; notes keep their line breaks (at most two in a row). */
function importCleanText(t: string, max: number, multiline: boolean): string {
  let s = t.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029\u0085]/g, '\n').replace(IMPORT_BIDI, '').replace(IMPORT_CONTROL, '')
  s = multiline
    ? s.split('\n').map(l => l.replace(/[ \t]+/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    : s.replace(/[\s]+/g, ' ').trim()
  return Array.from(s).slice(0, max).join('').trim()
}

const importParam = (l: IcsLine, name: string): string | null => l.params.find(([n]) => n === name)?.[1][0] ?? null

/** A time as an iCalendar line names it: a date (all day), a UTC time, a time in a named zone, or floating. */
type IcsTime =
  | { kind: 'date'; date: string }
  | { kind: 'utc' | 'floating'; date: string; time: string }
  | { kind: 'zoned'; date: string; time: string; zone: string }

const importDay = (y: string, m: string, d: string): string | null => {
  const day = `${y}-${m}-${d}`
  return isIsoDay(day) && addDaysIso(day, 0) === day ? day : null
}

/** One DATE or DATE-TIME value with its line's VALUE and TZID; null when it isn't one the app reads. */
function icsTimeOf(value: string, params: { value?: string | null; tzid?: string | null }): IcsTime | null {
  const v = value.trim()
  const asDate = (params.value ?? '').toUpperCase() === 'DATE'
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (d) { const date = importDay(d[1], d[2], d[3]); return date ? { kind: 'date', date } : null }
  if (asDate) return null
  const t = /^(\d{4})(\d{2})(\d{2})T([01]\d|2[0-3])([0-5]\d)([0-5]\d|60)(Z?)$/.exec(v)
  if (!t) return null
  const date = importDay(t[1], t[2], t[3])
  if (!date) return null
  const time = `${t[4]}:${t[5]}:${t[6] === '60' ? '59' : t[6]}`
  if (t[7]) return params.tzid ? null : { kind: 'utc', date, time }
  if (params.tzid) return { kind: 'zoned', date, time, zone: params.tzid }
  return { kind: 'floating', date, time }
}

const icsTimeOfLine = (l: IcsLine): IcsTime | null => icsTimeOf(l.value, { value: importParam(l, 'VALUE'), tzid: importParam(l, 'TZID') })

/** The instant a wall-clock time in `zone` names (ms); the later reading on a clock change, as the iPhone does. */
function importInstant(date: string, time: string, zone: string): number {
  const want = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5), +(time.slice(6, 8) || 0))
  const offsetAt = (t: number) => {
    const w = wallClockIn(new Date(t).toISOString(), zone)
    if (!w) return 0
    return Date.UTC(+w.date.slice(0, 4), +w.date.slice(5, 7) - 1, +w.date.slice(8, 10), +w.time.slice(0, 2), +w.time.slice(3, 5), +w.time.slice(6, 8)) - t
  }
  return want - offsetAt(want - offsetAt(want))
}

/** A time on the clock the app keeps it in: an all-day date; a zone the runtime knows as written; UTC and floating on
 *  the home zone's clock (floating means "wherever you are": the owner is in Oslo). null for a zone the runtime doesn't
 *  know (a Windows name from an Exchange invitation) — never guessed. */
function importClock(t: IcsTime): { date: string; time: string | null; zone: string | null; at: number | null } | null {
  if (t.kind === 'date') return { date: t.date, time: null, zone: null, at: null }
  if (t.kind === 'utc') {
    const at = Date.parse(`${t.date}T${t.time}Z`)
    const w = wallClockIn(new Date(at).toISOString(), SERVER_EVENT_TIME_ZONE)
    return w ? { date: w.date, time: w.time, zone: SERVER_EVENT_TIME_ZONE, at } : null
  }
  const zone = t.kind === 'zoned' ? t.zone : SERVER_EVENT_TIME_ZONE
  if (zone.length > 64 || !IANA_ZONE.test(zone) || itemTimeZone(zone) !== zone) return null
  return { date: t.date, time: t.time, zone, at: importInstant(t.date, t.time, zone) }
}

/** A time's day on `zone`'s clock (a series' EXDATE or RECURRENCE-ID on its master's clock); null when unreadable. */
function importDayOn(t: IcsTime, zone: string | null): string | null {
  if (t.kind === 'date') return t.date
  const c = importClock(t)
  if (!c || c.at === null) return null
  if (!zone || zone === c.zone) return c.date
  return wallClockIn(new Date(c.at).toISOString(), zone)?.date ?? null
}

/** RFC 5545 DURATION in minutes (P1D, PT1H30M, P1W, -PT5M → -5); null when it isn't one. Seconds round down. */
function icsDurationMinutes(value: string): number | null {
  const m = /^([+-])?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,7})M)?(?:(\d{1,9})S)?)?$/.exec(value.trim())
  if (!m || /^[+-]?PT?$/.test(value.trim()) || /T$/.test(value.trim())) return null
  const n = Number(m[2] ?? 0) * 10080 + Number(m[3] ?? 0) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) + Math.floor(Number(m[6] ?? 0) / 60)
  return m[1] === '-' ? -n : n
}

// ── One event as the app's fields ────────────────────────────────────────────

/** When an event is, as an item keeps it (D9: a span of several days is kept — `endDate`). */
interface ImportedTime {
  allDay:       boolean
  /** Its first day (yyyy-MM-dd), on its zone's clock. */
  date:         string
  /** All day: its last day, included; timed: the day it ends on. null = the same day as `date`. */
  endDate:      string | null
  /** Timed: HH:MM on its zone's clock; null all day. */
  startTime:    string | null
  /** Timed: HH:MM it ends on `endDate ?? date`; null all day. */
  endTime:      string | null
  /** Timed: its length in minutes (0 = a moment, no length); null all day. */
  minutes:      number | null
  /** Timed: the zone its times are in (a zone the runtime knows; UTC and floating read as Europe/Oslo); null all day. */
  timeZone:     string | null
  /** The event gave its end as a DURATION (a write-back keeps that form). */
  usesDuration: boolean
}

/** One VEVENT as the app's fields — cleaned, capped; apply_icloud_import checks each again. */
interface ImportedEvent extends ImportedTime {
  uid:          string
  /** A series' changed day: the day it was (on the master's clock); null for the event itself. */
  recurrenceDay: string | null
  title:        string
  notes:        string | null
  place:        EventPlace | null
  /** https only (ITEM_URL); anything else is no link. */
  url:          string | null
  /** The event's own alerts as the app's minutes ([] = none); null when the app can't show them (an alert off Apple's
   *  list, more than two, an absolute time) — the iPhone's are then kept as they are. Default alerts are left out. */
  alerts:       number[] | null
  /** TRANSP: busy (OPAQUE) or free; null when the event says neither. */
  showAs:       'busy' | 'free' | null
  /** Travel time: listed minutes, 'auto' (Time to Leave), 'none', or null when off the app's list. */
  travel:       number | 'auto' | 'none' | null
  /** People invited (ATTENDEE lines but the organizer's own); D11: a change asks first. */
  invitees:     number
  hasOrganizer: boolean
  cancelled:    boolean
  /** LAST-MODIFIED as an ISO instant (a future one reads as `now`); null when none. */
  lastModified: string | null
  sequence:     number
}

const importText = (o: IcsObject, e: IcsEvent, name: string): string | null => {
  const i = e.props.get(name)?.[0]
  return i === undefined ? null : icsTextValue(o.lines[i].value)
}
const importLineOf = (o: IcsObject, e: IcsEvent, name: string): IcsLine | null => {
  const i = e.props.get(name)?.[0]
  return i === undefined ? null : o.lines[i]
}

const IMPORT_HHMM = (t: string) => t.slice(0, 5)

/** The event's time (DTSTART with DTEND or DURATION); a reason when it can't be read or is too long. */
function importTimeOf(o: IcsObject, e: IcsEvent): ImportedTime | { skip: ImportSkip } {
  const startLine = importLineOf(o, e, 'DTSTART')
  const start = startLine && icsTimeOfLine(startLine)
  if (!start) return { skip: 'bad-time' }
  const endLine = importLineOf(o, e, 'DTEND')
  const durLine = importLineOf(o, e, 'DURATION')
  if (endLine && durLine) return { skip: 'bad-time' }
  const duration = durLine ? icsDurationMinutes(durLine.value) : null
  if (durLine && (duration === null || duration < 0)) return { skip: 'bad-time' }

  if (start.kind === 'date') {
    let last = start.date
    if (endLine) {
      const end = icsTimeOfLine(endLine)
      if (!end || end.kind !== 'date' || end.date < start.date) return { skip: 'bad-time' }
      last = end.date === start.date ? start.date : addDaysIso(end.date, -1)
    } else if (duration !== null) {
      const days = Math.ceil(duration / 1440)
      last = addDaysIso(start.date, Math.max(1, days) - 1)
    }
    if (dayNumber(last) - dayNumber(start.date) + 1 > IMPORT_SPAN_MAX_DAYS) return { skip: 'too-long' }
    return { allDay: true, date: start.date, endDate: last === start.date ? null : last, startTime: null, endTime: null, minutes: null, timeZone: null, usesDuration: !!durLine }
  }

  const from = importClock(start)
  if (!from) return { skip: 'unknown-zone' }
  const zone = from.zone as string
  const begin = from.at as number
  let endAt = begin
  if (endLine) {
    const end = icsTimeOfLine(endLine)
    if (!end || end.kind === 'date') return { skip: 'bad-time' }
    const c = importClock(end)
    if (!c) return { skip: 'unknown-zone' }
    endAt = c.at as number
  } else if (duration !== null) {
    endAt = begin + duration * 60_000
  }
  if (endAt < begin) return { skip: 'bad-time' }
  const minutes = Math.floor((endAt - begin) / 60_000)
  if (minutes > IMPORT_SPAN_MAX_DAYS * 1440) return { skip: 'too-long' }
  const end = wallClockIn(new Date(endAt).toISOString(), zone)
  if (!end) return { skip: 'bad-time' }
  return {
    allDay: false, date: from.date, endDate: end.date === from.date ? null : end.date,
    startTime: IMPORT_HHMM(from.time as string), endTime: IMPORT_HHMM(end.time), minutes, timeZone: zone, usesDuration: !!durLine,
  }
}

/** A VALARM's trigger as signed minutes from the start; 'none' for Apple's no-alert marker or ACTION:NONE; 'default'
 *  for an alarm iCloud added from the account's default; null when the app can't read it. */
function importAlarmToken(o: IcsObject, a: { begin: number; end: number }): number | 'none' | 'default' | null {
  const inner = o.lines.slice(a.begin + 1, a.end).filter(l => l.path.length === 3)
  const action = inner.find(l => l.name === 'ACTION')?.value.trim().toUpperCase()
  if (action === 'NONE') return 'none'
  if (inner.some(l => l.name === 'X-APPLE-DEFAULT-ALARM' && l.value.trim().toUpperCase() === 'TRUE')) return 'default'
  const trigger = inner.filter(l => l.name === 'TRIGGER')
  if (trigger.length !== 1) return null
  const t = trigger[0]
  if ((importParam(t, 'VALUE') ?? '').toUpperCase() === 'DATE-TIME') return t.value.trim() === '19760401T005545Z' ? 'none' : null
  if ((importParam(t, 'RELATED') ?? 'START').toUpperCase() !== 'START') return null
  return icsDurationMinutes(t.value)
}

/** The event's alerts as the app's minutes, or null when one isn't on the app's list (D: the iPhone's are kept). */
function importAlertsOf(o: IcsObject, e: IcsEvent, timed: boolean): number[] | null {
  const out: number[] = []
  for (const a of e.alarms) {
    const token = importAlarmToken(o, a)
    if (token === 'none' || token === 'default') continue
    if (token === null) return null
    const minutes = ALERT_MINUTES.find(m => icsDurationMinutes(alertTrigger(m, timed)) === token)
    if (minutes === undefined) return null
    if (!out.includes(minutes)) out.push(minutes)
  }
  return out.length <= 2 ? out : null
}

/** The place: LOCATION's first line as the name, its second as the town; Apple's map pin's geo: point when in range. */
function importPlaceOf(o: IcsObject, e: IcsEvent): EventPlace | null {
  const text = importText(o, e, 'LOCATION')
  if (text === null) return null
  const [first, ...rest] = importCleanText(text, 400, true).split('\n')
  const raw: Record<string, unknown> = { name: importCleanText(first ?? '', 120, false), locality: importCleanText(rest.join(' '), 80, false) }
  const pin = importLineOf(o, e, 'X-APPLE-STRUCTURED-LOCATION')
  const geo = pin && /^geo:(-?\d{1,2}(?:\.\d{1,12})?),(-?\d{1,3}(?:\.\d{1,12})?)$/.exec(pin.value.trim())
  if (geo) { raw.lat = Number(geo[1]); raw.lon = Number(geo[2]) }
  return eventPlace(raw)
}

function importTravelOf(o: IcsObject, e: IcsEvent): number | 'auto' | 'none' | null {
  const duration = importLineOf(o, e, 'X-APPLE-TRAVEL-DURATION')
  if (duration) {
    const m = icsDurationMinutes(duration.value)
    return m !== null && m > 0 && TRAVEL_MINUTES.includes(m) ? m : null
  }
  const advisory = importLineOf(o, e, 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR')
  return advisory && advisory.value.trim().toUpperCase() === 'AUTOMATIC' ? 'auto' : 'none'
}

const IMPORT_MAILTO = (v: string) => v.trim().toLowerCase().replace(/^mailto:/, '')

/** Invitees: ATTENDEE lines but the organizer's own (Apple lists the organizer as an attendee too). */
function importInvitees(o: IcsObject, e: IcsEvent): { invitees: number; hasOrganizer: boolean } {
  const organizer = importLineOf(o, e, 'ORGANIZER')
  const own = organizer ? IMPORT_MAILTO(organizer.value) : null
  const attendees = (e.props.get('ATTENDEE') ?? []).map(i => IMPORT_MAILTO(o.lines[i].value))
  return { invitees: attendees.filter(a => a !== own).length, hasOrganizer: !!organizer }
}

/** A UTC LAST-MODIFIED as an ISO instant; one in the future reads as `now` (D3: never a stamp that always wins). */
function importModified(o: IcsObject, e: IcsEvent, now: Date): string | null {
  const l = importLineOf(o, e, 'LAST-MODIFIED')
  const t = l && icsTimeOfLine(l)
  if (!t || t.kind !== 'utc') return null
  const at = Date.parse(`${t.date}T${t.time}Z`)
  return new Date(Math.min(at, now.getTime())).toISOString()
}

const IMPORT_UID_OK = /^[\x21-\x7E](?:[\x20-\x7E]*[\x21-\x7E])?$/
/** The app's own events (lasci-slot-…, lasci-plan-…, lasci-workout-…): the area writer handles them (D4). */
const isAppOwnUid = (uid: string) => /^lasci-[a-z]+-[0-9a-z-]{1,40}@lasciviens\.github\.io$/i.test(uid)

/** One VEVENT as the app's fields. `masterZone` is the clock a changed day's RECURRENCE-ID is read on. */
function importEventOf(o: IcsObject, e: IcsEvent, now: Date, masterZone: string | null): ImportedEvent | { skip: ImportSkip } {
  const time = importTimeOf(o, e)
  if ('skip' in time) return time
  const uid = importText(o, e, 'UID') ?? ''
  const recurrence = importLineOf(o, e, 'RECURRENCE-ID')
  let recurrenceDay: string | null = null
  if (recurrence) {
    const t = icsTimeOfLine(recurrence)
    recurrenceDay = t && importDayOn(t, masterZone)
    if (!recurrenceDay) return { skip: 'bad-time' }
  }
  const status = (importText(o, e, 'STATUS') ?? '').trim().toUpperCase()
  const transp = (importText(o, e, 'TRANSP') ?? '').trim().toUpperCase()
  const notes = importText(o, e, 'DESCRIPTION')
  const cleanNotes = notes === null ? '' : importCleanText(notes, IMPORT_NOTES_MAX, true)
  const sequence = Number(/^\d{1,9}$/.exec((importText(o, e, 'SEQUENCE') ?? '').trim())?.[0] ?? 0)
  return {
    ...time,
    uid,
    recurrenceDay,
    title: importCleanText(importText(o, e, 'SUMMARY') ?? '', IMPORT_TITLE_MAX, false) || 'No title',
    notes: cleanNotes || null,
    place: importPlaceOf(o, e),
    url: eventUrl((importText(o, e, 'URL') ?? '').trim()),
    alerts: importAlertsOf(o, e, !time.allDay),
    showAs: transp === 'TRANSPARENT' ? 'free' : transp === 'OPAQUE' ? 'busy' : null,
    travel: importTravelOf(o, e),
    ...importInvitees(o, e),
    cancelled: status === 'CANCELLED',
    lastModified: importModified(o, e, now),
    sequence,
  }
}

// ── Repeats: an RRULE as one of the app's repeats (146) ──────────────────────

/** Why a repeat isn't one the app can follow yet (a fixed list; icloud_import_series.unsupported holds the key). */
const IMPORT_UNSUPPORTED = {
  'not-a-rule':        'a repeat rule the app can\'t read',
  'several-rules':     'more than one repeat rule',
  'rdate':             'extra dates added by hand',
  'exrule':            'an exception rule',
  'frequency':         'it repeats more often than daily',
  'by-time':           'it repeats at several times of the day',
  'setpos':            'it picks a position in a set (BYSETPOS)',
  'by-month-or-year':  'it picks months, weeks or days of the year',
  'nth-weekday':       'a weekday by its position in the month (like the 2nd Tuesday)',
  'several-month-days': 'several days of the month',
  'day-after-28':      'a day after the 28th (the iPhone skips short months, the app moves to their last day)',
  'combination':       'a combination of repeat parts the app has no repeat for',
  'interval':          'every more than 99 days, weeks or months',
  'count':             'more than 999 times',
  'start-not-in-rule': 'its first day is not one of its repeat days',
  'week-start':        'every few weeks with weeks starting on Sunday',
} as const
type ImportUnsupported = keyof typeof IMPORT_UNSUPPORTED

/** The repeat columns of a schedule_blocks row the accepted series becomes (146, 193). */
interface ImportRule {
  repeat_kind:     'weekly' | 'monthly' | 'interval'
  days_of_week:    number[]
  repeat_interval: number | null
  repeat_unit:     'day' | 'week' | 'month' | null
  effective_from:  string
  repeat_until:    string | null
  repeat_count:    number | null
}

const IMPORT_RRULE_KEYS = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'BYWEEKNO', 'BYYEARDAY',
  'BYHOUR', 'BYMINUTE', 'BYSECOND', 'WKST'] as const
const IMPORT_WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const IMPORT_RRULE_VALUE: Record<string, RegExp> = {
  FREQ:       /^(?:SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)$/,
  INTERVAL:   /^[1-9]\d{0,5}$/,
  COUNT:      /^[1-9]\d{0,8}$/,
  UNTIL:      /^\d{8}(?:T\d{6}Z?)?$/,
  BYDAY:      /^[+-]?\d{0,2}(?:SU|MO|TU|WE|TH|FR|SA)(?:,[+-]?\d{0,2}(?:SU|MO|TU|WE|TH|FR|SA)){0,52}$/,
  BYMONTHDAY: /^[+-]?\d{1,2}(?:,[+-]?\d{1,2}){0,30}$/,
  BYMONTH:    /^\d{1,2}(?:,\d{1,2}){0,11}$/,
  BYSETPOS:   /^[+-]?\d{1,3}(?:,[+-]?\d{1,3}){0,30}$/,
  BYWEEKNO:   /^[+-]?\d{1,2}(?:,[+-]?\d{1,2}){0,52}$/,
  BYYEARDAY:  /^[+-]?\d{1,3}(?:,[+-]?\d{1,3}){0,30}$/,
  BYHOUR:     /^\d{1,2}(?:,\d{1,2}){0,23}$/,
  BYMINUTE:   /^\d{1,2}(?:,\d{1,2}){0,59}$/,
  BYSECOND:   /^\d{1,2}(?:,\d{1,2}){0,60}$/,
  WKST:       /^(?:SU|MO|TU|WE|TH|FR|SA)$/,
}

/** An RRULE value as its parts, or null when it isn't one (an unknown or repeated part, a value of the wrong shape). */
function rruleParts(value: string): Map<string, string> | null {
  if (typeof value !== 'string' || !value || value.length > IMPORT_RRULE_MAX) return null
  const parts = new Map<string, string>()
  for (const part of value.split(';')) {
    const m = /^([A-Z]+)=(.+)$/.exec(part.trim().toUpperCase())
    if (!m || !(IMPORT_RRULE_KEYS as readonly string[]).includes(m[1]) || parts.has(m[1]) || !IMPORT_RRULE_VALUE[m[1]].test(m[2])) return null
    parts.set(m[1], m[2])
  }
  return parts.has('FREQ') ? parts : null
}

/** The last day a rule may occur from its UNTIL, on the series' clock: a date as is; a time — the day it falls on, or
 *  the day before when that day's start comes after it (RFC 5545: UNTIL bounds the starts). */
function importUntilDay(until: string, start: { date: string; time: string | null; zone: string | null }): string | null {
  const t = icsTimeOf(until, {})
  if (!t) return null
  if (t.kind === 'date' || !start.time || !start.zone) return t.date
  const c = importClock(t)
  if (!c || c.at === null) return null
  const w = wallClockIn(new Date(c.at).toISOString(), start.zone)
  if (!w) return null
  return w.time < start.time ? addDaysIso(w.date, -1) : w.date
}

/**
 * A series master's repeat as the app's rule (the allow-list in the plan, §3), or the reason it isn't one. Only these
 * shapes map: DAILY (every n days; or on picked weekdays every day), WEEKLY (every n weeks on weekdays, no position),
 * MONTHLY (every n months on the start's date, a day up to the 28th), YEARLY (every 12·n months, the same) — plus COUNT
 * (≤ 999) or UNTIL. Never expanded: the app's repeat makes its days (156).
 */
function mapImportRrule(o: IcsObject, e: IcsEvent): { rule: ImportRule } | { unsupported: ImportUnsupported } {
  const lines = (name: string) => (e.props.get(name) ?? []).map(i => o.lines[i])
  const rrules = lines('RRULE')
  if (rrules.length > 1) return { unsupported: 'several-rules' }
  if (lines('RDATE').length) return { unsupported: 'rdate' }
  if (lines('EXRULE').length) return { unsupported: 'exrule' }
  if (rrules.length !== 1 || rrules[0].params.length) return { unsupported: 'not-a-rule' }
  const p = rruleParts(rrules[0].value)
  if (!p) return { unsupported: 'not-a-rule' }
  const startLine = importLineOf(o, e, 'DTSTART')
  const start = startLine && icsTimeOfLine(startLine)
  const clock = start && importClock(start)
  if (!clock) return { unsupported: 'not-a-rule' }
  const freq = p.get('FREQ') as string
  if (['SECONDLY', 'MINUTELY', 'HOURLY'].includes(freq)) return { unsupported: 'frequency' }
  if (p.has('BYHOUR') || p.has('BYMINUTE') || p.has('BYSECOND')) return { unsupported: 'by-time' }
  if (p.has('BYSETPOS')) return { unsupported: 'setpos' }
  if (p.has('BYWEEKNO') || p.has('BYYEARDAY')) return { unsupported: 'by-month-or-year' }
  const byday = p.get('BYDAY')?.split(',') ?? null
  if (byday?.some(d => !/^(?:SU|MO|TU|WE|TH|FR|SA)$/.test(d))) return { unsupported: 'nth-weekday' }
  if (p.has('COUNT') && p.has('UNTIL')) return { unsupported: 'not-a-rule' }
  const interval = Number(p.get('INTERVAL') ?? 1)
  const count = p.has('COUNT') ? Number(p.get('COUNT')) : null
  if (count !== null && count > MAX_REPEAT_COUNT) return { unsupported: 'count' }
  const until = p.has('UNTIL') ? importUntilDay(p.get('UNTIL') as string, clock) : null
  if (p.has('UNTIL') && (!until || until < clock.date)) return { unsupported: 'not-a-rule' }

  const startDay = clock.date
  const weekday = weekdayOfIso(startDay)
  const days = byday ? [...new Set(byday.map(d => IMPORT_WEEKDAYS.indexOf(d)))].sort((a, b) => a - b) : [weekday]
  const ends = { effective_from: startDay, repeat_until: until, repeat_count: count }
  const monthDay = Number(startDay.slice(8, 10))

  if (freq === 'DAILY' || freq === 'WEEKLY') {
    if (p.has('BYMONTHDAY') || p.has('BYMONTH')) return { unsupported: freq === 'DAILY' ? 'combination' : 'by-month-or-year' }
    if (interval > MAX_REPEAT_INTERVAL) return { unsupported: 'interval' }
    if (!days.includes(weekday)) return { unsupported: 'start-not-in-rule' }
    if (freq === 'DAILY') {
      if (byday && interval > 1) return { unsupported: 'combination' }
      if (byday) return { rule: { repeat_kind: 'weekly', days_of_week: days, repeat_interval: null, repeat_unit: null, ...ends } }
      return { rule: interval === 1
        ? { repeat_kind: 'weekly', days_of_week: [0, 1, 2, 3, 4, 5, 6], repeat_interval: null, repeat_unit: null, ...ends }
        : { repeat_kind: 'interval', days_of_week: [], repeat_interval: interval, repeat_unit: 'day', ...ends } }
    }
    // The app counts Monday-first weeks: a week starting on Sunday groups a Sunday with the days after it instead.
    if (interval > 1 && (p.get('WKST') ?? 'MO') !== 'MO' && days.includes(0) && days.length > 1) return { unsupported: 'week-start' }
    return { rule: interval === 1
      ? { repeat_kind: 'weekly', days_of_week: days, repeat_interval: null, repeat_unit: null, ...ends }
      : { repeat_kind: 'interval', days_of_week: days, repeat_interval: interval, repeat_unit: 'week', ...ends } }
  }

  if (byday) return { unsupported: 'combination' }
  const monthDays = p.get('BYMONTHDAY')?.split(',') ?? null
  if (monthDays && monthDays.length > 1) return { unsupported: 'several-month-days' }
  if (monthDays && (Number(monthDays[0]) < 1 || Number(monthDays[0]) > 28)) return { unsupported: 'day-after-28' }
  if (monthDay > 28) return { unsupported: 'day-after-28' }
  if (monthDays && Number(monthDays[0]) !== monthDay) return { unsupported: 'start-not-in-rule' }
  if (freq === 'MONTHLY') {
    if (p.has('BYMONTH')) return { unsupported: 'by-month-or-year' }
    if (interval > MAX_REPEAT_INTERVAL) return { unsupported: 'interval' }
    return { rule: interval === 1
      ? { repeat_kind: 'monthly', days_of_week: [], repeat_interval: null, repeat_unit: null, ...ends }
      : { repeat_kind: 'interval', days_of_week: [], repeat_interval: interval, repeat_unit: 'month', ...ends } }
  }
  // YEARLY: every 12·n months on the start's date; a BYMONTH that names the start's own month says nothing more.
  const months = p.get('BYMONTH')?.split(',') ?? null
  if (months && (months.length > 1 || Number(months[0]) !== Number(startDay.slice(5, 7)))) return { unsupported: 'by-month-or-year' }
  if (interval * 12 > MAX_REPEAT_INTERVAL) return { unsupported: 'interval' }
  return { rule: { repeat_kind: 'interval', days_of_week: [], repeat_interval: interval * 12, repeat_unit: 'month', ...ends } }
}

const importDmy = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`

/** The rule in words for the question (built from the mapped rule, never the raw RRULE), as the app says its own repeats:
 *  "Every week on Mon · until 31.12.2026", "Every 12 months on the 14th". */
function importRuleInWords(rule: ImportRule): string {
  const base = repeatSummary(rule)
  if (rule.repeat_count !== null) return `${base} · ${rule.repeat_count} ${rule.repeat_count === 1 ? 'time' : 'times'}`
  if (rule.repeat_until) return `${base} · until ${importDmy(rule.repeat_until)}`
  return base
}

// ── One object, read ─────────────────────────────────────────────────────────

interface ImportedObject {
  uid:       string
  /** A one-off becomes an item; a series is asked about first (owner, 07.12.2026: "it should ask me first"). */
  kind:      'one-off' | 'series'
  master:    ImportedEvent
  /** A series' changed days (RECURRENCE-ID), each read on the master's clock. */
  overrides: ImportedEvent[]
  /** A series: its mapped rule, or why the app can't follow it. */
  repeat:    { rule: ImportRule } | { unsupported: ImportUnsupported } | null
  /** The newest LAST-MODIFIED of its events (D3). */
  lastModified: string | null
}

/**
 * One calendar object from a picked calendar, read: the reason it is skipped, or its event(s) as the app's fields.
 * One UID in the object; a master (an object with only changed days is someone else's series the owner was invited to
 * one day of); the app's own events are skipped (D4: the area writer has them); a cancelled master is skipped.
 */
function readImportObject(ics: unknown, now: Date): ImportedObject | { skip: ImportSkip } {
  const o = parseIcsObject(ics)
  if ('skip' in o) return o
  if (!o.events.length) return { skip: 'no-event' }
  const uids = new Set(o.events.map(e => importText(o, e, 'UID') ?? ''))
  if (uids.size !== 1) return { skip: 'mixed-uids' }
  const uid = [...uids][0]
  if (!uid || uid.length > IMPORT_UID_MAX || !IMPORT_UID_OK.test(uid)) return { skip: 'bad-uid' }
  if (isAppOwnUid(uid)) return { skip: 'app-own' }
  const masters = o.events.filter(e => !e.props.has('RECURRENCE-ID'))
  if (masters.length > 1) return { skip: 'bad-structure' }
  if (!masters.length) return { skip: 'override-only' }
  const masterEvent = masters[0]
  const master = importEventOf(o, masterEvent, now, null)
  if ('skip' in master) return master
  if (master.cancelled) return { skip: 'cancelled' }
  const series = masterEvent.props.has('RRULE') || masterEvent.props.has('RDATE') || masterEvent.props.has('EXRULE')
  const overrides: ImportedEvent[] = []
  for (const e of o.events) {
    if (e === masterEvent) continue
    const x = importEventOf(o, e, now, master.timeZone)
    if ('skip' in x) return x.skip === 'unknown-zone' || x.skip === 'too-long' ? x : { skip: 'bad-time' }
    overrides.push(x)
  }
  if (!series && overrides.length) return { skip: 'bad-structure' }
  const stamps = [master, ...overrides].map(x => x.lastModified).filter((x): x is string => !!x).sort()
  return {
    uid, kind: series ? 'series' : 'one-off', master, overrides,
    repeat: series ? mapImportRrule(o, masterEvent) : null,
    lastModified: stamps.length ? stamps[stamps.length - 1] : null,
  }
}

/** A series' days taken out (EXDATE, a cancelled changed day) and moved (a changed day), from `fromDay` on — past days
 *  are a record. At most IMPORT_EXCEPTIONS_MAX of each; `more` counts what didn't fit (the next run takes it). */
function importExceptions(ics: unknown, now: Date, fromDay: string): { exceptDays: string[]; moved: ImportedEvent[]; more: number } | { skip: ImportSkip } {
  const read = readImportObject(ics, now)
  if ('skip' in read) return read
  const o = parseIcsObject(ics) as IcsObject
  const master = o.events.find(e => !e.props.has('RECURRENCE-ID')) as IcsEvent
  const days = new Set<string>()
  for (const i of master.props.get('EXDATE') ?? []) {
    const l = o.lines[i]
    for (const v of l.value.split(',')) {
      const t = icsTimeOf(v, { value: importParam(l, 'VALUE'), tzid: importParam(l, 'TZID') })
      const day = t && importDayOn(t, read.master.timeZone)
      if (day && day >= fromDay) days.add(day)
    }
  }
  const moved: ImportedEvent[] = []
  for (const x of read.overrides) {
    if (!x.recurrenceDay || x.recurrenceDay < fromDay) continue
    if (x.cancelled) days.add(x.recurrenceDay)
    else moved.push(x)
  }
  const exceptDays = [...days].sort()
  moved.sort((a, b) => ((a.recurrenceDay as string) < (b.recurrenceDay as string) ? -1 : 1))
  const more = Math.max(0, exceptDays.length - IMPORT_EXCEPTIONS_MAX) + Math.max(0, moved.length - IMPORT_EXCEPTIONS_MAX)
  return { exceptDays: exceptDays.slice(0, IMPORT_EXCEPTIONS_MAX), moved: moved.slice(0, IMPORT_EXCEPTIONS_MAX), more }
}

// ── The window, and what an event in the past is at import ───────────────────

/** The first import's days: 6 months back (owner, 07.12.2026), a year ahead (D2). */
function importWindow(today: string): { from: string; to: string } {
  const y = +today.slice(0, 4)
  const m0 = +today.slice(5, 7) - 1 - IMPORT_BACK_MONTHS
  const year = y + Math.floor(m0 / 12)
  const month = ((m0 % 12) + 12) % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const from = `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(+today.slice(8, 10), last)).padStart(2, '0')}`
  return { from, to: addDaysIso(today, IMPORT_AHEAD_DAYS) }
}

/** [from, to) in slices of about a month (the first import's calendar-query, so no answer nears the 10 MB cap). */
function importSlices(from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  for (let a = from; a < to && out.length < 40; a = addDaysIso(a, 31)) out.push({ from: a, to: addDaysIso(a, 31) < to ? addDaysIso(a, 31) : to })
  return out
}

/** A day's edge as a CalDAV time-range stamp (UTC): midnight starting `day` on the home zone's clock. */
function importRangeStamp(day: string): string {
  return new Date(importInstant(day, '00:00:00', SERVER_EVENT_TIME_ZONE)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** The calendar-query of the first import: the objects as stored (no expand — a series stays one object) that touch the
 *  days. The two stamps are built here from days, so nothing else reaches the XML. */
function importCalendarQuery(from: string, to: string): string {
  if (!isIsoDay(from) || !isIsoDay(to)) throw new Error('Not a day — not asked')
  const start = importRangeStamp(from)
  const end = importRangeStamp(to)
  return '<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
    + '<d:prop><d:getetag/><c:calendar-data/></d:prop>'
    + `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>`
    + '</c:calendar-query>'
}

/**
 * D1 (owner, 07.12.2026; owner-critic: "D1 exactly", icloud-import.md §1 — 220's icloud_import_make_item says the
 * same): an event arrives done when its END INSTANT is at or before `now`, never by its day. Timed: its start in its
 * own zone plus its minutes; all day: the midnight after its last day in Europe/Oslo. `completedAt` is that end — an
 * all-day event's minus one second (its last Oslo day's last second, so "closed on a day" counts that day).
 */
function arrivesDone(t: ImportedTime, now: Date | number): { done: boolean; completedAt: string | null } {
  const timed = !t.allDay && !!t.timeZone && !!t.startTime
  const end = timed
    ? importInstant(t.date, `${t.startTime}:00`, t.timeZone!) + (t.minutes ?? 0) * 60_000
    : importInstant(addDaysIso(t.endDate ?? t.date, 1), '00:00:00', SERVER_EVENT_TIME_ZONE)
  if (end > +now) return { done: false, completedAt: null }
  return { done: true, completedAt: new Date(timed ? end : end - 1000).toISOString() }
}

// ── The address of an imported event (exact, never startsWith) ──────────────

/** iCloud's CalDAV hosts only, over HTTPS, no user name, password or port, in its normal form. */
function isImportICloudUrl(u: unknown): u is string {
  if (typeof u !== 'string' || u.length > 1000) return false
  try {
    const x = new URL(u)
    return x.toString() === u && x.protocol === 'https:' && !x.username && !x.password && !x.port && !x.search && !x.hash
      && (x.hostname === 'caldav.icloud.com' || /^p\d{1,3}-caldav\.icloud\.com$/.test(x.hostname))
  } catch {
    return false
  }
}

/** A path segment iCloud names a calendar by (a uuid, "home", "work"…), decoded: plain characters only. */
const IMPORT_CALENDAR_SEGMENT = /^[A-Za-z0-9._~@+-]{1,200}$/
/** An event's file name, decoded: plain characters only, ending .ics (no '/', no '%', no space). */
const IMPORT_FILE_NAME = /^[A-Za-z0-9._~@+-]{1,200}\.ics$/

const importDecoded = (segment: string): string | null => {
  if (!/^[A-Za-z0-9._~@+%-]{1,600}$/.test(segment)) return null
  try { return decodeURIComponent(segment) } catch { return null }
}

/** A calendar's address as stored (icloud_import_calendars.href): iCloud's href resolved against the stored calendar
 *  home, in its normal form, exactly one segment below the home and ending '/'; null for anything else. */
function importCalendarUrl(href: unknown, home: unknown): string | null {
  if (typeof href !== 'string' || !isImportICloudUrl(home) || !home.endsWith('/')) return null
  if (/[?#\\\s]/.test(href)) return null
  let url: string
  try { url = new URL(href, home).toString() } catch { return null }
  if (!isImportICloudUrl(url) || !url.endsWith('/')) return null
  const segment = url.slice(home.length, -1)
  const decoded = importDecoded(segment)
  if (!decoded || !IMPORT_CALENDAR_SEGMENT.test(decoded) || decoded === '.' || decoded === '..') return null
  return new URL(`${segment}/`, home).toString() === url ? url : null
}

/** An event's address as stored (icloud_import_events.href): iCloud's href resolved against its calendar, exactly one
 *  allow-listed file name below it; null for anything else. */
function importObjectUrl(href: unknown, calendar: unknown): string | null {
  if (typeof href !== 'string' || !isImportICloudUrl(calendar) || !calendar.endsWith('/')) return null
  if (/[?#\\\s]/.test(href)) return null
  let url: string
  try { url = new URL(href, calendar).toString() } catch { return null }
  if (!isImportICloudUrl(url)) return null
  const segment = url.slice(calendar.length)
  const decoded = importDecoded(segment)
  if (!decoded || !IMPORT_FILE_NAME.test(decoded)) return null
  return new URL(segment, calendar).toString() === url ? url : null
}

/**
 * Where a write or delete of an imported event goes — built at the moment of use from server-only rows and compared
 * exactly (the 30.10.2026 warning): the calendar is still picked, its stored address is a direct child of the stored
 * calendar home, and the event's stored address is exactly that calendar plus one allow-listed file name. null =
 * refused (the row waits with a reason).
 */
function importEventUrl(event: { href: unknown }, calendar: { href: unknown; picked: unknown }, home: unknown): string | null {
  if (calendar.picked !== true || typeof calendar.href !== 'string' || typeof event.href !== 'string') return null
  if (importCalendarUrl(calendar.href, home) !== calendar.href) return null
  const stored = event.href
  if (!isImportICloudUrl(stored)) return null
  const segment = stored.slice(stored.lastIndexOf('/') + 1)
  const decoded = importDecoded(segment)
  if (!decoded || !IMPORT_FILE_NAME.test(decoded)) return null
  const built = new URL(segment, calendar.href).toString()
  return built === stored ? built : null
}

// ── The write-back: patch only the fields the app changed ───────────────────

/** The fields an imported item's change names (icloud_outbox.import_fields; 'delete' is a DELETE, not a patch). */
const IMPORT_FIELDS = ['title', 'time', 'zone', 'notes', 'place', 'travel', 'alerts', 'url', 'show_as'] as const
type ImportField = typeof IMPORT_FIELDS[number]

/** A time as the app writes it back: all day (first and last day) or timed (start, length, zone). */
type ImportTimeInput =
  | { allDay: true; date: string; endDate: string | null }
  | { allDay: false; date: string; startTime: string; minutes: number; timeZone: string }

/** The item's values for the fields that changed. Place and travel go together (Time to Leave needs the pin). */
interface ImportPatch {
  title?:   string
  time?:    ImportTimeInput
  notes?:   string | null
  place?:   EventPlace | null
  /** null = automatic (Time to Leave with a pin), 0 = none, else listed minutes. */
  travel?:  number | null
  /** [] = none; one or two of ALERT_MINUTES. */
  alerts?:  number[]
  url?:     string | null
  showAs?:  'busy' | 'free'
}

/** Which properties each field owns on the event it patches (the guard compares every other line byte for byte). */
const IMPORT_FIELD_PROPS: Record<ImportField, readonly string[]> = {
  title:   ['SUMMARY'],
  time:    ['DTSTART', 'DTEND', 'DURATION', 'SEQUENCE'],
  zone:    ['DTSTART', 'DTEND', 'DURATION', 'SEQUENCE'],
  notes:   ['DESCRIPTION', 'X-ALT-DESC'],
  place:   ['LOCATION', 'X-APPLE-STRUCTURED-LOCATION', 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR', 'X-APPLE-TRAVEL-DURATION', 'X-APPLE-TRAVEL-START'],
  travel:  ['LOCATION', 'X-APPLE-STRUCTURED-LOCATION', 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR', 'X-APPLE-TRAVEL-DURATION', 'X-APPLE-TRAVEL-START'],
  alerts:  [],
  url:     ['URL'],
  show_as: ['TRANSP'],
}
/** Stamped on every patch. */
const IMPORT_STAMPS = ['DTSTAMP', 'LAST-MODIFIED']

/** Where the patch goes: the event itself, or one changed day of a series (its day on the master's clock). */
interface ImportTarget { recurrenceDay: string | null }

const importStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const importIcs8 = (day: string) => day.replace(/-/g, '')

/** DTSTART / DTEND as the app writes them back: a date, or a wall-clock time in a zone the runtime knows. */
function importTimeLine(name: 'DTSTART' | 'DTEND', t: { date: string } | { date: string; time: string; zone: string }): string {
  if (!('time' in t)) return `${name};VALUE=DATE:${importIcs8(t.date)}`
  if (t.zone.length > 64 || !IANA_ZONE.test(t.zone) || itemTimeZone(t.zone) !== t.zone) throw new Error(IMPORT_GUARD)
  return `${name};TZID=${t.zone}:${importIcs8(t.date)}T${t.time.replace(/:/g, '').slice(0, 6).padEnd(6, '0')}`
}

/** The time lines for a patch, keeping the event's own form (DTEND, or DURATION when it used one). */
function importTimeLines(t: ImportTimeInput, usesDuration: boolean): string[] {
  if (!isIsoDay(t.date)) throw new Error(IMPORT_GUARD)
  if (t.allDay) {
    const last = t.endDate ?? t.date
    const days = dayNumber(last) - dayNumber(t.date) + 1
    if (!isIsoDay(last) || days < 1 || days > IMPORT_SPAN_MAX_DAYS) throw new Error(IMPORT_GUARD)
    return [importTimeLine('DTSTART', { date: t.date }), usesDuration ? `DURATION:P${days}D` : importTimeLine('DTEND', { date: addDaysIso(last, 1) })]
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.startTime) || !Number.isInteger(t.minutes) || t.minutes < 0 || t.minutes > IMPORT_SPAN_MAX_DAYS * 1440) throw new Error(IMPORT_GUARD)
  const zone = t.timeZone
  const startLine = importTimeLine('DTSTART', { date: t.date, time: `${t.startTime}:00`, zone })
  if (usesDuration) return [startLine, t.minutes ? `DURATION:PT${t.minutes}M` : 'DURATION:PT0S']
  const end = wallClockIn(new Date(importInstant(t.date, `${t.startTime}:00`, zone) + t.minutes * 60_000).toISOString(), zone)
  if (!end) throw new Error(IMPORT_GUARD)
  return [startLine, importTimeLine('DTEND', { date: end.date, time: end.time, zone })]
}

/** The target VEVENT's index: the master, or the changed day whose RECURRENCE-ID falls on the day (master's clock). */
function importTargetOf(o: IcsObject, target: ImportTarget): number {
  const masterIndex = o.events.findIndex(e => !e.props.has('RECURRENCE-ID'))
  if (target.recurrenceDay === null) return masterIndex
  const master = o.events[masterIndex]
  const zone = master ? (() => { const l = importLineOf(o, master, 'DTSTART'); const t = l && icsTimeOfLine(l); return t ? importClock(t)?.zone ?? null : null })() : null
  return o.events.findIndex(e => {
    const l = importLineOf(o, e, 'RECURRENCE-ID')
    const t = l && icsTimeOfLine(l)
    return !!t && importDayOn(t, zone) === target.recurrenceDay
  })
}

/** The props a set of fields owns, plus the stamps. */
function importTouched(fields: readonly ImportField[]): Set<string> {
  const out = new Set<string>(IMPORT_STAMPS)
  for (const f of fields) for (const p of IMPORT_FIELD_PROPS[f]) out.add(p)
  return out
}

/**
 * The object with only the named fields changed on its target event, every other line kept byte for byte (D: what the
 * app can't show — an attachment, a third alert, the invitees — stays on the iPhone). New lines come only from the
 * event rules' builders (icsEscape, the time lines, placeAndTravelLines, itemAlarmLines, the https URL check), plus
 * DTSTAMP and LAST-MODIFIED now, and SEQUENCE + 1 when the time changed. Ends with the last guard: throws IMPORT_GUARD
 * for anything it wouldn't write. `inviteesConfirmed`: the number of invitees the owner's confirm named (D11).
 */
function patchImportObject(ics: string, fields: readonly ImportField[], patch: ImportPatch,
  o: { target: ImportTarget; now: Date; inviteesConfirmed?: number }): string {
  const obj = parseIcsObject(ics)
  if ('skip' in obj) throw new Error(IMPORT_GUARD)
  if (!fields.length || fields.some(f => !(IMPORT_FIELDS as readonly string[]).includes(f))) throw new Error(IMPORT_GUARD)
  const ti = importTargetOf(obj, o.target)
  if (ti < 0) throw new Error(IMPORT_GUARD)
  const ev = obj.events[ti]
  const has = (f: ImportField) => fields.includes(f)
  const touched = importTouched(fields)

  // What the event is now (for the alarms' timing and title, the DURATION form, the sequence).
  const startLine = importLineOf(obj, ev, 'DTSTART')
  const startNow = startLine && icsTimeOfLine(startLine)
  const timedNow = !!startNow && startNow.kind !== 'date'
  const timed = patch.time ? !patch.time.allDay : timedNow
  const titleNow = icsTextValue(importLineOf(obj, ev, 'SUMMARY')?.value ?? '')
  const title = patch.title !== undefined ? patch.title : titleNow

  const groups = new Map<string, string[]>()
  const put = (key: string, lines: string[]) => groups.set(key, lines)
  if (has('title')) {
    const t = importCleanText(patch.title ?? '', IMPORT_TITLE_MAX, false)
    if (!t) throw new Error(IMPORT_GUARD)
    put('SUMMARY', [`SUMMARY:${icsEscape(t)}`])
  }
  if (has('time') || has('zone')) {
    if (!patch.time) throw new Error(IMPORT_GUARD)
    const lines = importTimeLines(patch.time, ev.props.has('DURATION'))
    put('DTSTART', [lines[0]])
    put(lines[1].startsWith('DURATION') ? 'DURATION' : 'DTEND', [lines[1]])
    const seq = Number(/^\d{1,9}$/.exec(importLineOf(obj, ev, 'SEQUENCE')?.value.trim() ?? '')?.[0] ?? 0)
    put('SEQUENCE', [`SEQUENCE:${Math.min(seq + 1, 999_999_999)}`])
  }
  if (has('notes')) {
    const n = patch.notes == null ? '' : importCleanText(patch.notes, IMPORT_NOTES_MAX, true)
    put('DESCRIPTION', n ? [`DESCRIPTION:${icsEscape(n)}`] : [])
  }
  if (has('place') || has('travel')) {
    if (!('place' in patch) || !('travel' in patch)) throw new Error(IMPORT_GUARD)
    const place = patch.place === null ? null : eventPlace(patch.place)
    if (patch.place && !place) throw new Error(IMPORT_GUARD)
    if (patch.travel !== null && !(typeof patch.travel === 'number' && TRAVEL_MINUTES.includes(patch.travel))) throw new Error(IMPORT_GUARD)
    put('LOCATION', placeAndTravelLines(place, patch.travel))
  }
  if (has('url')) {
    if (patch.url != null && eventUrl(patch.url) === null) throw new Error(IMPORT_GUARD)
    put('URL', patch.url ? [`URL;VALUE=URI:${patch.url}`] : [])
  }
  if (has('show_as')) {
    if (patch.showAs !== 'busy' && patch.showAs !== 'free') throw new Error(IMPORT_GUARD)
    put('TRANSP', [`TRANSP:${patch.showAs === 'free' ? 'TRANSPARENT' : 'OPAQUE'}`])
  }
  let alarms: string[] | null = null
  if (has('alerts')) {
    if (eventAlerts(patch.alerts) === null) throw new Error(IMPORT_GUARD)
    alarms = itemAlarmLines(patch.alerts, timed, title, { alertMinutes: null }, null)
  }
  put('DTSTAMP', [`DTSTAMP:${importStamp(o.now)}`])
  put('LAST-MODIFIED', [`LAST-MODIFIED:${importStamp(o.now)}`])

  // The group each touched prop is written with (place and travel are one group, written where LOCATION was).
  const groupOf = (name: string): string => {
    if (IMPORT_FIELD_PROPS.place.includes(name)) return 'LOCATION'
    if (name === 'X-ALT-DESC') return 'DESCRIPTION'
    if (name === 'DTEND' || name === 'DURATION') return groups.has('DURATION') ? 'DURATION' : 'DTEND'
    return name
  }
  // Kept lines go out as read (their physical lines, byte for byte); built lines are folded at 75 octets.
  const out: ({ kept: string[] } | { built: string })[] = []
  const built = (lines: readonly string[]) => lines.map(built => ({ built }))
  const written = new Set<string>()
  const added: { built: string }[] = []
  let alarmsWritten = false
  let firstAlarmOut = -1
  let endOut = -1

  // A new zone needs its VTIMEZONE (RFC 5545), before the first VEVENT; a zone the object already defines is kept.
  const newZone = patch.time && !patch.time.allDay && (has('time') || has('zone')) && !obj.zones.includes(patch.time.timeZone)
    ? vtimezoneLines(patch.time.timeZone, +patch.time.date.slice(0, 4)) : null
  let zoneWritten = false

  for (let i = 0; i < obj.lines.length; i++) {
    const l = obj.lines[i]
    if (newZone && !zoneWritten && l.name === 'BEGIN' && l.value.toUpperCase() === 'VEVENT') { out.push(...built(newZone)); zoneWritten = true }
    if (i === ev.end) endOut = out.length
    const inTarget = l.event === ti && i > ev.begin && i < ev.end
    if (!inTarget) { out.push({ kept: l.raw }); continue }
    if (ev.alarms.some(a => i >= a.begin && i <= a.end)) {
      if (firstAlarmOut < 0) firstAlarmOut = out.length
      if (!alarms) { out.push({ kept: l.raw }); continue }
      if (!alarmsWritten) { out.push(...built(alarms)); alarmsWritten = true }
      continue
    }
    const g = groupOf(l.name)
    if (l.path.length !== 2 || !touched.has(l.name) || !groups.has(g)) { out.push({ kept: l.raw }); continue }
    if (!written.has(g)) { out.push(...built(groups.get(g) as string[])); written.add(g) }
  }
  for (const [g, lines] of groups) if (!written.has(g)) added.push(...built(lines))
  if (alarms && !alarmsWritten) added.push(...built(alarms))
  // New properties go before the event's first VALARM, else before its END:VEVENT.
  out.splice(firstAlarmOut >= 0 ? firstAlarmOut : endOut, 0, ...added)

  const after = out.map(x => ('kept' in x ? x.kept.join('\r\n') : foldLine(x.built))).join('\r\n') + '\r\n'
  importGuard(ics, after, { fields, target: o.target, inviteesConfirmed: o.inviteesConfirmed })
  return after
}

// ── The last guard ───────────────────────────────────────────────────────────

const IMPORT_ZONE_RE = '[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*'
// eslint-disable-next-line no-control-regex -- a control character is what the shape refuses
const IMPORT_TEXT_VALUE = /^(?:[^\\;,\x00-\x1F\x7F-\x9F\u2028\u2029]|\\[\\;,n])*$/
/** The exact shape of each line a patch builds (the event rules' builders), by property. */
const IMPORT_SHAPES: Record<string, (line: string) => boolean> = {
  SUMMARY:     l => l.startsWith('SUMMARY:') && l.length <= 4_000 && IMPORT_TEXT_VALUE.test(l.slice(8)),
  DESCRIPTION: l => l.startsWith('DESCRIPTION:') && l.length <= 40_000 && IMPORT_TEXT_VALUE.test(l.slice(12)),
  LOCATION:    l => l.startsWith('LOCATION:') && l.length <= 2_000 && IMPORT_TEXT_VALUE.test(l.slice(9)),
  DTSTART:     l => new RegExp(`^DTSTART(?:;VALUE=DATE:\\d{8}|;TZID=${IMPORT_ZONE_RE}:\\d{8}T\\d{6})$`).test(l),
  DTEND:       l => new RegExp(`^DTEND(?:;VALUE=DATE:\\d{8}|;TZID=${IMPORT_ZONE_RE}:\\d{8}T\\d{6})$`).test(l),
  DURATION:    l => /^DURATION:(?:P[1-9]\d{0,2}D|PT[1-9]\d{0,5}M|PT0S)$/.test(l),
  SEQUENCE:    l => /^SEQUENCE:\d{1,9}$/.test(l),
  DTSTAMP:     l => /^DTSTAMP:\d{8}T\d{6}Z$/.test(l),
  'LAST-MODIFIED': l => /^LAST-MODIFIED:\d{8}T\d{6}Z$/.test(l),
  URL:         l => l.startsWith('URL;VALUE=URI:') && l.length - 14 <= ITEM_URL_MAX && ITEM_URL.test(l.slice(14)),
  TRANSP:      l => l === 'TRANSP:OPAQUE' || l === 'TRANSP:TRANSPARENT',
  'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR': l => l === 'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC',
  'X-APPLE-TRAVEL-DURATION': l => new RegExp(`^X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT(?:${TRAVEL_MINUTES.filter(m => m > 0).join('|')})M$`).test(l),
  'X-APPLE-STRUCTURED-LOCATION': l => /^X-APPLE-STRUCTURED-LOCATION;VALUE=URI;(?:X-ADDRESS="[^"\p{Cc}]{1,80}";)?X-APPLE-RADIUS=70;X-TITLE="[^"\p{Cc}]{1,120}":geo:-?\d{1,2}\.\d{6},-?\d{1,3}\.\d{6}$/u.test(l),
}
/** A VALARM's lines as itemAlarmLines builds them. */
const IMPORT_ALARM_SHAPES: ((line: string) => boolean)[] = [
  l => l === 'BEGIN:VALARM' || l === 'END:VALARM',
  l => l === 'ACTION:DISPLAY' || l === 'ACTION:NONE',
  l => l.startsWith('DESCRIPTION:') && l.length <= 4_000 && IMPORT_TEXT_VALUE.test(l.slice(12)),
  l => l.startsWith('TRIGGER:') && ITEM_TRIGGERS.includes(l.slice(8)),
  l => l === 'TRIGGER;VALUE=DATE-TIME:19760401T005545Z',
]
/** A VTIMEZONE's lines as vtimezoneLines builds them. */
const IMPORT_ZONE_SHAPES: RegExp[] = [
  /^(?:BEGIN|END):(?:VTIMEZONE|STANDARD|DAYLIGHT)$/,
  new RegExp(`^TZID:${IMPORT_ZONE_RE}$`),
  /^TZOFFSET(?:FROM|TO):[+-]\d{4}$/,
  /^TZNAME:[A-Za-z0-9+-]{1,12}$/,
  /^DTSTART:\d{8}T\d{6}$/,
  /^RRULE:FREQ=YEARLY;BYMONTH=\d{1,2};BYDAY=-?[1-5](?:SU|MO|TU|WE|TH|FR|SA)$/,
]

/** A series' day as its master names it (RECURRENCE-ID and EXDATE use the master's DTSTART form, RFC 5545 §3.8.4.4). */
const IMPORT_OCCURRENCE = (name: string) => new RegExp(`^${name}(?:;VALUE=DATE:\\d{8}|;TZID=${IMPORT_ZONE_RE}:\\d{8}T\\d{6}|:\\d{8}T\\d{6}Z?)$`)
const IMPORT_SERIES_ONLY = ['RRULE', 'RDATE', 'EXDATE', 'EXRULE']
/** The lines a new changed day is built with; every other line of it is a copy of one of its master's. */
const IMPORT_OVERRIDE_BUILT = ['RECURRENCE-ID', 'DTSTART', 'DTEND', 'DURATION', 'SUMMARY', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE']

/** How a guarded change may differ from the object as read: fields patched on one event, plus one added EXDATE on the
 *  master (a day deleted from a series) or one added changed day (a "This day" move). */
interface ImportGuardOptions {
  fields:             readonly ImportField[]
  target:             ImportTarget
  inviteesConfirmed?: number
  added?:             'exdate' | 'override'
}

/**
 * The last guard before a patched object is written (also before a restore): `after` parses with the same parser; it
 * holds the same UIDs and the same VEVENTs (one more for an added changed day); every line outside the named fields'
 * properties on the target event (and outside a VTIMEZONE it added) is byte-identical, in the same order, to `before`;
 * every other line has its builder's exact shape, or — on an added changed day — is a byte copy of one of its master's
 * lines — so no ATTENDEE, ORGANIZER, ATTACH, RRULE or X- line can be added or changed; it is at most 256 KB; and an
 * event with invitees is written only when the owner's confirm named exactly that many (D11). Throws IMPORT_GUARD.
 */
function importGuard(before: string, after: string, x: ImportGuardOptions): void {
  const refuse = (): never => { throw new Error(IMPORT_GUARD) }
  const b = parseIcsObject(before)
  const a = parseIcsObject(after)
  if ('skip' in b || 'skip' in a) refuse()
  const B = b as IcsObject
  const A = a as IcsObject
  if (importBytes(after) > IMPORT_OBJECT_MAX_BYTES || !after.endsWith('\r\n') || /\r(?!\n)|(?<!\r)\n/.test(after)) refuse()
  if (x.added !== undefined && x.added !== 'exdate' && x.added !== 'override') refuse()
  if (A.events.length !== B.events.length + (x.added === 'override' ? 1 : 0)) refuse()
  const uids = (o: IcsObject) => [...new Set(o.events.map(e => importText(o, e, 'UID') ?? ''))].sort().join('\n')
  if (uids(A) !== uids(B)) refuse()
  if ((!x.fields.length && !x.added) || x.fields.some(f => !(IMPORT_FIELDS as readonly string[]).includes(f))) refuse()

  // D11: invitees are written to only with the owner's confirm of that many.
  const invited = B.events.reduce((n, e) => n + importInvitees(B, e).invitees + (e.props.has('ORGANIZER') ? 1 : 0), 0)
  if (invited > 0) {
    const named = B.events.reduce((n, e) => n + importInvitees(B, e).invitees, 0)
    if (x.inviteesConfirmed !== named) refuse()
  }

  const masterB = B.events.findIndex(e => !e.props.has('RECURRENCE-ID'))
  const tb = x.added === 'override' ? -1 : x.added === 'exdate' ? masterB : importTargetOf(B, x.target)
  const ta = x.added === 'exdate' ? A.events.findIndex(e => !e.props.has('RECURRENCE-ID')) : importTargetOf(A, x.target)
  if (x.added === 'override' ? importTargetOf(B, x.target) >= 0 || ta < 0 || masterB < 0 : tb < 0 || ta !== tb) refuse()
  if (x.added === 'exdate' && (x.target.recurrenceDay !== null || !B.events[masterB].props.has('RRULE'))) refuse()
  const touched = importTouched(x.fields)
  const alarmsTouched = x.fields.includes('alerts')
  const newZones = new Set(A.zones.filter(z => !B.zones.includes(z)))
  if (newZones.size && !(x.fields.includes('time') || x.fields.includes('zone'))) refuse()

  const inEvent = (o: IcsObject, t: number, i: number) => t >= 0 && i > o.events[t].begin && i < o.events[t].end
  const isTouched = (o: IcsObject, t: number, i: number, l: IcsLine): 'prop' | 'alarm' | null => {
    if (!inEvent(o, t, i)) return null
    if (o.events[t].alarms.some(al => i >= al.begin && i <= al.end)) return alarmsTouched ? 'alarm' : null
    return l.path.length === 2 && touched.has(l.name) ? 'prop' : null
  }
  // The TZID of the VTIMEZONE each of A's lines sits in (its BEGIN and END included).
  const zoneLine = new Map<number, string>()
  for (let i = 0; i < A.lines.length; i++) {
    const l = A.lines[i]
    if (!(l.name === 'BEGIN' && l.path.length === 1 && l.value.toUpperCase() === 'VTIMEZONE')) continue
    let j = i + 1
    while (j < A.lines.length && A.lines[j].path.length >= 2) j++
    const tzid = A.lines.slice(i + 1, j).find(z => z.name === 'TZID' && z.path.length === 2)?.value ?? ''
    for (let k = i; k <= j; k++) zoneLine.set(k, tzid)
    i = j
  }
  // An added EXDATE: the master's EXDATE lines as read are kept; exactly one other, of the occurrence shape, is new.
  const exdatesB = x.added === 'exdate' ? (B.events[masterB].props.get('EXDATE') ?? []).map(i => B.lines[i].raw.join('\r\n')) : []
  let newExdates = 0
  // An added changed day: each line is built (its shape) or a byte copy of one of the master's lines.
  const masterRaws = new Set(masterB >= 0 ? B.lines.slice(B.events[masterB].begin + 1, B.events[masterB].end).map(l => l.raw.join('\r\n')) : [])
  let recurrenceIds = 0
  const built = (l: IcsLine) => {
    if (l.raw.some(p => importBytes(p) > 75)) refuse()
  }

  const keptB: string[] = []
  B.lines.forEach((l, i) => { if (!isTouched(B, tb, i, l)) keptB.push(l.raw.join('\r\n')) })
  const keptA: string[] = []
  for (let i = 0; i < A.lines.length; i++) {
    const l = A.lines[i]
    const raw = l.raw.join('\r\n')
    if (zoneLine.has(i) && newZones.has(zoneLine.get(i) as string)) {
      if (!IMPORT_ZONE_SHAPES.some(re => re.test(l.text))) refuse()
      continue
    }
    if (x.added === 'override' && i >= A.events[ta].begin && i <= A.events[ta].end) {
      if (i === A.events[ta].begin || i === A.events[ta].end) continue
      if (l.path.length === 2 && IMPORT_SERIES_ONLY.includes(l.name)) refuse()
      if (l.path.length === 2 && l.name === 'RECURRENCE-ID') recurrenceIds++
      if (masterRaws.has(raw) && l.name !== 'RECURRENCE-ID') continue
      built(l)
      if (l.path.length !== 2 || !IMPORT_OVERRIDE_BUILT.includes(l.name)) refuse()
      const shape = l.name === 'RECURRENCE-ID' ? (t: string) => IMPORT_OCCURRENCE('RECURRENCE-ID').test(t) : IMPORT_SHAPES[l.name]
      if (!shape || !shape(l.text)) refuse()
      continue
    }
    if (x.added === 'exdate' && inEvent(A, ta, i) && l.path.length === 2 && l.name === 'EXDATE') {
      const k = exdatesB.indexOf(raw)
      if (k >= 0) { exdatesB.splice(k, 1); keptA.push(raw); continue }
      built(l)
      if (!IMPORT_OCCURRENCE('EXDATE').test(l.text) || ++newExdates > 1) refuse()
      continue
    }
    const kind = isTouched(A, ta, i, l)
    if (!kind) { keptA.push(raw); continue }
    // A line the patch built: its builder's exact shape, folded at 75 octets (never inside a character).
    built(l)
    if (kind === 'alarm') { if (!IMPORT_ALARM_SHAPES.some(f => f(l.text))) refuse(); continue }
    const shape = IMPORT_SHAPES[l.name]
    if (!shape || !shape(l.text)) refuse()
  }
  if (keptA.length !== keptB.length || keptA.some((l, i) => l !== keptB[i])) refuse()
  if (x.added === 'exdate' && newExdates !== 1) refuse()
  if (x.added === 'override' && recurrenceIds !== 1) refuse()
  // Each property the patch writes is there once at most; an end is DTEND or DURATION, never both.
  const ev = A.events[ta]
  for (const name of x.added === 'override' ? IMPORT_OVERRIDE_BUILT : touched) if ((ev.props.get(name)?.length ?? 0) > 1) refuse()
  if (ev.props.has('DTEND') && ev.props.has('DURATION')) refuse()
}

// ── A series' one day: taken out (EXDATE) or moved (a new changed day) ──────

/** A series' day in its master's DTSTART form (RECURRENCE-ID, EXDATE): its date, at the master's time of day. */
function importOccurrenceLine(name: 'RECURRENCE-ID' | 'EXDATE', o: IcsObject, master: IcsEvent, day: string): string {
  const line = importLineOf(o, master, 'DTSTART')
  const t = line && icsTimeOfLine(line)
  if (!t || !isIsoDay(day)) throw new Error(IMPORT_GUARD)
  if (t.kind === 'date') return `${name};VALUE=DATE:${importIcs8(day)}`
  const hms = t.time.replace(/:/g, '')
  if (t.kind === 'floating') return `${name}:${importIcs8(day)}T${hms}`
  if (t.kind === 'zoned') {
    if (t.zone.length > 64 || !IANA_ZONE.test(t.zone) || itemTimeZone(t.zone) !== t.zone) throw new Error(IMPORT_GUARD)
    return `${name};TZID=${t.zone}:${importIcs8(day)}T${hms}`
  }
  // UTC: the occurrence at the master's UTC time whose day on the home zone's clock is `day`.
  for (const d of [addDaysIso(day, -1), day, addDaysIso(day, 1)]) {
    if (wallClockIn(`${d}T${t.time}Z`, SERVER_EVENT_TIME_ZONE)?.date === day) return `${name}:${importIcs8(d)}T${hms}Z`
  }
  throw new Error(IMPORT_GUARD)
}

/** A day taken out of an accepted series (156: a day's task deleted): one EXDATE line added to the master, the stamps
 *  renewed, every other line kept. A day already taken out, or one the rule never had, is the app's business: the
 *  caller checks with importExceptions first. Throws IMPORT_GUARD. */
function addImportExdate(ics: string, day: string, o: { now: Date; inviteesConfirmed?: number }): string {
  const obj = parseIcsObject(ics)
  if ('skip' in obj) throw new Error(IMPORT_GUARD)
  const mi = obj.events.findIndex(e => !e.props.has('RECURRENCE-ID'))
  const master = obj.events[mi]
  if (!master || !master.props.has('RRULE')) throw new Error(IMPORT_GUARD)
  const exdate = importOccurrenceLine('EXDATE', obj, master, day)
  const stamps: Record<string, string> = { DTSTAMP: `DTSTAMP:${importStamp(o.now)}`, 'LAST-MODIFIED': `LAST-MODIFIED:${importStamp(o.now)}` }
  const out: string[] = []
  const done = new Set<string>()
  for (let i = 0; i < obj.lines.length; i++) {
    const l = obj.lines[i]
    const own = l.event === mi && i > master.begin && i < master.end && l.path.length === 2
    if (own && stamps[l.name]) { if (!done.has(l.name)) out.push(foldLine(stamps[l.name])); done.add(l.name); continue }
    if (i === (master.alarms[0]?.begin ?? master.end)) {
      for (const [k, v] of Object.entries(stamps)) if (!done.has(k)) out.push(foldLine(v))
      out.push(foldLine(exdate))
    }
    out.push(l.raw.join('\r\n'))
  }
  const after = out.join('\r\n') + '\r\n'
  importGuard(ics, after, { fields: [], target: { recurrenceDay: null }, inviteesConfirmed: o.inviteesConfirmed, added: 'exdate' })
  return after
}

/**
 * A "This day" move or rename of one day of an accepted series: the changed day is patched when the object has it;
 * otherwise a new one is added after the last VEVENT — a copy of its master's lines (the alerts, place, notes and
 * invitees as they are) without the repeat, with RECURRENCE-ID naming the day and the new time and title. Throws
 * IMPORT_GUARD.
 */
function upsertImportOverride(ics: string, day: string, patch: { title?: string; time: ImportTimeInput },
  o: { now: Date; inviteesConfirmed?: number }): string {
  const obj = parseIcsObject(ics)
  if ('skip' in obj) throw new Error(IMPORT_GUARD)
  const target = { recurrenceDay: day }
  const fields: ImportField[] = patch.title !== undefined ? ['time', 'title'] : ['time']
  if (importTargetOf(obj, target) >= 0) return patchImportObject(ics, fields, patch, { target, now: o.now, inviteesConfirmed: o.inviteesConfirmed })
  const mi = obj.events.findIndex(e => !e.props.has('RECURRENCE-ID'))
  const master = obj.events[mi]
  if (!master || !master.props.has('RRULE')) throw new Error(IMPORT_GUARD)
  const masterStart = importLineOf(obj, master, 'DTSTART')
  const masterAllDay = !!masterStart && icsTimeOfLine(masterStart)?.kind === 'date'
  if (patch.time.allDay !== masterAllDay) throw new Error(IMPORT_GUARD)
  const times = importTimeLines(patch.time, master.props.has('DURATION'))
  const skip = new Set([...IMPORT_OVERRIDE_BUILT, ...IMPORT_SERIES_ONLY])
  if (patch.title === undefined) skip.delete('SUMMARY')
  const title = patch.title === undefined ? null : importCleanText(patch.title, IMPORT_TITLE_MAX, false)
  if (title === '') throw new Error(IMPORT_GUARD)
  const seq = /^\d{1,9}$/.exec(importLineOf(obj, master, 'SEQUENCE')?.value.trim() ?? '')?.[0]
  const day0: string[] = [
    importOccurrenceLine('RECURRENCE-ID', obj, master, day), ...times,
    ...(title === null ? [] : [`SUMMARY:${icsEscape(title)}`]),
    `DTSTAMP:${importStamp(o.now)}`, `LAST-MODIFIED:${importStamp(o.now)}`, ...(seq ? [`SEQUENCE:${seq}`] : []),
  ]
  const copied: string[] = []
  for (let i = master.begin + 1; i < master.end; i++) {
    const l = obj.lines[i]
    if (l.path.length === 2 && skip.has(l.name)) continue
    copied.push(l.raw.join('\r\n'))
  }
  // The copies go before the master's first VALARM's copy, so the new lines sit with the event's own properties.
  const firstAlarm = master.alarms.length ? copied.indexOf(obj.lines[master.alarms[0].begin].raw.join('\r\n')) : -1
  const block = ['BEGIN:VEVENT', ...(firstAlarm >= 0 ? copied.slice(0, firstAlarm) : copied), ...day0.map(foldLine),
    ...(firstAlarm >= 0 ? copied.slice(firstAlarm) : []), 'END:VEVENT']
  const lastEnd = obj.events[obj.events.length - 1].end
  const out = obj.lines.map(l => l.raw.join('\r\n'))
  out.splice(lastEnd + 1, 0, ...block)
  const after = out.join('\r\n') + '\r\n'
  importGuard(ics, after, { fields, target, inviteesConfirmed: o.inviteesConfirmed, added: 'override' })
  return after
}

/* eslint-enable @typescript-eslint/no-unused-vars */
// </icloud-import-shared>

/** Credentials go only to iCloud's CalDAV hosts, over HTTPS: caldav.icloud.com and the account's pNN-caldav partition. */
export function isICloudUrl(u: string): boolean {
  try {
    const x = new URL(u)
    return x.protocol === 'https:' && !x.username && !x.password
      && (x.hostname === 'caldav.icloud.com' || /^p\d+-caldav\.icloud\.com$/.test(x.hostname))
  } catch {
    return false
  }
}

/** "Lasci · Test", "lasci test", "Lasci-Test": the owner may type the test calendar's name on the iPhone. */
export function isTestCalendarName(name: string | null | undefined): boolean {
  return (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === 'lascitest'
}

/** Apple's app-specific passwords are four groups of four letters (abcd-efgh-ijkl-mnop). */
export function isAppSpecificPassword(p: string): boolean {
  return /^[a-z]{4}-[a-z]{4}-[a-z]{4}-[a-z]{4}$/.test(p.trim().toLowerCase())
}

/** "o…@example.com": enough to recognise the account, not to read it. */
export function maskAppleId(email: string): string {
  const [name, domain] = email.split('@')
  return domain ? `${name.slice(0, 1)}…@${domain}` : '…'
}

/** Text going into an XML body (a sync token, an href iCloud gave). */
export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** XML text as written: a CDATA section is literal, the rest has its entities decoded (&amp; last). */
const unescapeXml = (s: string) => s.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map(part => (part.startsWith('<![CDATA[')
  ? part.slice(9, -3)
  : part.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#13;|&#xD;/gi, '\r').replace(/&#10;|&#xA;/gi, '\n').replace(/&amp;/g, '&'))).join('')

const P = '(?:[A-Za-z][\\w-]*:)?'
/** The inner text of the first <name> element (any namespace prefix); '' for <name/>; null when absent. */
export function xmlText(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${P}${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}${name}>)`))
  return m ? unescapeXml((m[1] ?? '').trim()) : null
}

export interface DavResponse { href: string; status: number | null; props: string }

/** A 207 multistatus: each response's href, its own status (a deleted item in a sync report) and its 200 props. */
export function parseMultistatus(xml: string): { responses: DavResponse[]; syncToken: string | null } {
  const responses: DavResponse[] = []
  const re = new RegExp(`<${P}response\\b[^>]*>([\\s\\S]*?)</${P}response>`, 'g')
  for (const m of xml.matchAll(re)) {
    const block = m[1]
    const ok: string[] = []
    for (const ps of block.matchAll(new RegExp(`<${P}propstat\\b[^>]*>([\\s\\S]*?)</${P}propstat>`, 'g'))) {
      if (/\b200\b/.test(xmlText(ps[1], 'status') ?? '')) ok.push(ps[1])
    }
    const outside = block.replace(new RegExp(`<${P}propstat\\b[^>]*>[\\s\\S]*?</${P}propstat>`, 'g'), '')
    const status = xmlText(outside, 'status')
    responses.push({ href: xmlText(block, 'href') ?? '', status: status ? Number(status.match(/\b(\d{3})\b/)?.[1] ?? NaN) || null : null, props: ok.join('\n') })
  }
  const rest = xml.replace(re, '')
  return { responses, syncToken: xmlText(rest, 'sync-token') }
}




const compact = (day: string) => day.replace(/-/g, '')
const nextDay = (day: string) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }
const stamp = (now: Date) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** What the read-back looks for. */
export type Kept = 'alarm' | 'description' | 'url' | 'location' | 'pin' | 'travel' | 'tentative' | 'private' | 'free' | 'allDay' | 'rrule' | 'exdate' | 'summary'

export interface CheckEvent { key: string; label: string; uid: string; ics: string; expect: Kept[] }

/** One VEVENT in its own VCALENDAR, CRLF lines, folded. */
function calendarObject(lines: string[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Lasci's Board//Apple check//EN", 'CALSCALE:GREGORIAN', ...VTIMEZONE_OSLO, ...lines, 'END:VCALENDAR']
    .map(foldLine).join('\r\n') + '\r\n'
}

/** The Apple check's events, on `day` (yyyy-MM-dd, Oslo): one per feature. */
export function checkEvents(day: string, now: Date, appUrl: string): CheckEvent[] {
  const d = compact(day)
  const at = (hhmm: string) => `${d}T${hhmm.replace(':', '')}00`
  const timed = (start: string, end: string) => [`DTSTART;TZID=Europe/Oslo:${at(start)}`, `DTEND;TZID=Europe/Oslo:${at(end)}`]
  const make = (key: string, label: string, body: string[], expect: Kept[]): CheckEvent => {
    const uid = `lasci-check-${key}@lasciviens.github.io`
    return {
      key, label, uid, expect: ['summary', ...expect],
      ics: calendarObject(['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(now)}`, `SUMMARY:${icsEscape(`Lasci check · ${label}`)}`, ...body, 'END:VEVENT']),
    }
  }
  return [
    make('alarm', 'Alert 10 min before', [...timed('10:00', '10:30'),
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape('Lasci check · Alert')}`, 'TRIGGER:-PT10M', 'END:VALARM'], ['alarm']),
    make('notes', 'Notes and a link', [...timed('10:45', '11:15'),
      `DESCRIPTION:${icsEscape('Line one: plain text notes.\nLine two: the link below opens the app.\nLine three — æøå 🏋️')}`, `URL;VALUE=URI:${appUrl}`], ['description', 'url']),
    make('place', 'Map pin: Oslo S', [...timed('12:00', '12:30'),
      `LOCATION:${icsEscape('Oslo S\nJernbanetorget, Oslo, Norway')}`,
      'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS="Jernbanetorget, Oslo, Norway";X-APPLE-RADIUS=70;X-TITLE="Oslo S":geo:59.910357,10.752245',
      'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'], ['location', 'pin', 'travel']),
    make('maybe', 'Maybe', [...timed('13:00', '13:30'), 'STATUS:TENTATIVE'], ['tentative']),
    make('private', 'Private', [...timed('14:00', '14:30'), 'CLASS:PRIVATE'], ['private']),
    make('free', 'Free (does not block time)', [...timed('15:00', '15:30'), 'TRANSP:TRANSPARENT'], ['free']),
    make('allday', 'All day', [`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${compact(nextDay(day))}`, 'TRANSP:TRANSPARENT'], ['allDay', 'free']),
    make('repeat', 'Every day ×4, the 2nd day left out', [...timed('18:00', '18:30'),
      'RRULE:FREQ=DAILY;COUNT=4', `EXDATE;TZID=Europe/Oslo:${compact(nextDay(day))}T180000`], ['rrule', 'exdate']),
    make('emoji', 'Emoji 🏋️ and æøå in a title', [...timed('19:00', '19:15')], []),
  ]
}

/** Every VEVENT in a calendar object (a series and its moved days, or the days iCloud expanded):
 *  name → raw lines (params included); an alarm inside one counts as its VALARM. */
export function allEventProps(ics: string): Map<string, string[]>[] {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const events: Map<string, string[]>[] = []
  let out: Map<string, string[]> | null = null
  let depth = 0
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { out = new Map(); depth = 0; continue }
    if (line === 'END:VEVENT') { if (out) events.push(out); out = null; continue }
    if (!out) continue
    if (/^BEGIN:/.test(line)) { depth++; if (line === 'BEGIN:VALARM') out.set('VALARM', [...(out.get('VALARM') ?? []), line]); continue }
    if (/^END:/.test(line)) { depth--; continue }
    if (depth > 0) continue
    const name = line.match(/^([A-Z0-9-]+)[;:]/)?.[1]
    if (name) out.set(name, [...(out.get(name) ?? []), line])
  }
  return events
}

/** The first VEVENT's properties as iCloud stored them. */
export function eventProps(ics: string): Map<string, string[]> {
  return allEventProps(ics)[0] ?? new Map()
}

/** Which of the check's features iCloud kept on an event. */
export function keptOf(props: Map<string, string[]>): Record<Kept, boolean> {
  const has = (n: string) => (props.get(n)?.length ?? 0) > 0
  const value = (n: string) => props.get(n)?.[0]?.replace(/^[^:]*:/, '') ?? ''
  return {
    summary: has('SUMMARY'),
    alarm: has('VALARM'),
    description: has('DESCRIPTION'),
    url: has('URL'),
    location: has('LOCATION'),
    pin: has('X-APPLE-STRUCTURED-LOCATION'),
    travel: has('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR'),
    tentative: value('STATUS') === 'TENTATIVE',
    private: value('CLASS') === 'PRIVATE',
    free: value('TRANSP') === 'TRANSPARENT',
    allDay: /VALUE=DATE[;:]/.test(props.get('DTSTART')?.[0] ?? ''),
    rrule: has('RRULE'),
    exdate: has('EXDATE'),
  }
}

/** A text property's value, unescaped (SUMMARY;LANGUAGE=en:A\, B → "A, B"). */
const textOf = (line: string | undefined) => (line ?? '').replace(/^[^:]*:/, '').replace(/\\n/gi, ' ').replace(/\\([\\;,])/g, '$1')
const dmy = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`

/** A changed event, for "Check changes": its title and when it starts now ("29.10.2026 10:00", or the day for all-day). */
export function changeOf(props: Map<string, string[]>): { title: string; starts: string } {
  const at = startOf(props.get('DTSTART')?.[0])
  return { title: textOf(props.get('SUMMARY')?.[0]), starts: at ? `${dmy(at.day)}${at.time ? ` ${at.time}` : ''}` : '–' }
}

const OSLO = 'Europe/Oslo'
const pad2 = (n: number) => String(n).padStart(2, '0')

function wallClock(t: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]))
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second }
}

/** The instant a wall-clock time in an IANA zone names; null for a zone this runtime doesn't know. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz: string): Date | null {
  try {
    const want = Date.UTC(y, mo - 1, d, h, mi)
    const offsetAt = (t: number) => { const w = wallClock(t, tz); return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - t }
    return new Date(want - offsetAt(want - offsetAt(want)))
  } catch {
    return null
  }
}

/** An instant on the Oslo clock: its day (yyyy-MM-dd) and HH:MM. */
export function osloClock(at: Date): { day: string; time: string } {
  return zoneClock(at, OSLO)
}

/** An instant on `zone`'s clock (an item's own, 183): its day (yyyy-MM-dd) and HH:MM. */
export function zoneClock(at: Date, zone: string): { day: string; time: string } {
  const w = wallClock(at.getTime(), zone)
  return { day: `${w.y}-${pad2(w.mo)}-${pad2(w.d)}`, time: `${pad2(w.h)}:${pad2(w.mi)}` }
}

/**
 * When an event starts, on the Oslo clock — or on `clock`'s, an item's own zone (183). All-day (VALUE=DATE): its
 * date, no time. UTC (…Z) and a known TZID: converted. Floating, or a zone this runtime doesn't know: as written,
 * with the zone named.
 */
export function startOf(line: string | undefined, clock: string = OSLO): { day: string; time: string | null; zone: string | null } | null {
  // Only a zone name counts (it is passed to .map() as is, where the second argument is an index).
  if (typeof clock !== 'string' || !clock) clock = OSLO
  const m = line?.match(/:(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?\s*$/)
  if (!line || !m) return null
  const day = `${m[1]}-${m[2]}-${m[3]}`
  if (!m[4]) return { day, time: null, zone: null }
  const tz = line.match(/;TZID="?([^";:]+)"?/)?.[1] ?? null
  const at = m[7] ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))
    : tz ? zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz)
    : null
  return at ? { ...zoneClock(at, clock), zone: null } : { day, time: `${m[4]}:${m[5]}`, zone: tz }
}

/** The read test's days: today and the next 6 on the Oslo clock, and their edges as CalDAV UTC stamps. */
export function readWindow(now: Date): { fromDay: string; toDay: string; start: string; end: string } {
  const plus = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  const midnight = (day: string) => zonedToUtc(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8, 10), 0, 0, OSLO)!
  const fromDay = osloClock(now).day
  return { fromDay, toDay: plus(fromDay, 6), start: stamp(midnight(fromDay)), end: stamp(midnight(plus(fromDay, 7))) }
}

/** The CalDAV query for the window: events that touch it, repeating ones split into their days (expand). */
export function calendarQuery(start: string, end: string): string {
  return '<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
    + `<d:prop><d:getetag/><c:calendar-data><c:expand start="${start}" end="${end}"/></c:calendar-data></d:prop>`
    + `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>`
    + '</c:calendar-query>'
}

export interface ICloudCalendar { href: string; name: string; color: string | null }

/** The component names a calendar takes (VEVENT, VTODO), whichever quotes the XML uses. */
const compsOf = (set: string | null) => [...(set ?? '').matchAll(/name\s*=\s*["']?([A-Za-z]+)/g)].map(m => m[1].toUpperCase())

/** The event calendars in the calendar home (not the inbox, outbox, notifications or a tasks-only list). */
export function calendarsOf(responses: DavResponse[]): ICloudCalendar[] {
  return responses
    .filter(r => /<(?:[\w-]+:)?calendar[\s/>]/.test(xmlText(r.props, 'resourcetype') ?? ''))
    .filter(r => { const comps = compsOf(xmlText(r.props, 'supported-calendar-component-set')); return !comps.length || comps.includes('VEVENT') })
    .map(r => {
      const color = xmlText(r.props, 'calendar-color') ?? ''
      return { href: r.href, name: xmlText(r.props, 'displayname') || 'Untitled', color: /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) : null }
    })
}

/**
 * What the calendar home listed, by kind only ("collection calendar [VEVENT] ×5") — element names,
 * never a calendar's name or address — so a read that found no calendar can say why.
 */
export function listingKinds(responses: DavResponse[]): string[] {
  const counts = new Map<string, number>()
  for (const r of responses) {
    const types = [...(xmlText(r.props, 'resourcetype') ?? '').matchAll(/<(?:[\w-]+:)?([\w-]+)/g)].map(m => m[1])
    const comps = compsOf(xmlText(r.props, 'supported-calendar-component-set'))
    const kind = `${types.join(' ') || 'no type'}${comps.length ? ` [${comps.join(' ')}]` : ''}`
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts].map(([kind, n]) => (n > 1 ? `${kind} ×${n}` : kind))
}

export interface ReadEvent {
  /** yyyy-MM-dd on the Oslo clock */
  day:        string
  /** HH:MM on the Oslo clock; null = all day */
  time:       string | null
  title:      string
  /** A repeating event: a series (RRULE) or one of its days (RECURRENCE-ID). */
  repeats:    boolean
  /** The whole series in one piece (iCloud didn't split it into days); its day is where it began. */
  series:     boolean
  /** Someone else's event you were invited to, or one you invited people to. */
  invitation: boolean
  /** A zone this runtime doesn't know: the time is as written there. */
  zone:       string | null
}

/** One calendar object as rows (cancelled ones left out, as Apple Calendar leaves them out). */
export function readEventsOf(ics: string): ReadEvent[] {
  return allEventProps(ics).flatMap(p => {
    const at = startOf(p.get('DTSTART')?.[0])
    if (!at || textOf(p.get('STATUS')?.[0]) === 'CANCELLED') return []
    const series = (p.get('RRULE')?.length ?? 0) > 0
    return [{
      day: at.day, time: at.time, zone: at.zone, title: textOf(p.get('SUMMARY')?.[0]) || '(no title)',
      repeats: series || (p.get('RECURRENCE-ID')?.length ?? 0) > 0, series,
      invitation: (p.get('ORGANIZER')?.length ?? 0) > 0 || (p.get('ATTENDEE')?.length ?? 0) > 0,
    }]
  })
}

export interface ReadRow extends Omit<ReadEvent, 'day' | 'series'> { calendar: string; color: string | null; since: string | null }

/**
 * The window's events by day, all-day first, then by time. One that began before the window
 * (a trip, a multi-day event) shows on its first day with "since". A series iCloud didn't split
 * goes in `series`: its days aren't known without working out the repeat rule.
 */
export function byDay(calendars: { name: string; color: string | null; events: ReadEvent[] }[], fromDay: string, toDay: string):
  { days: { day: string; events: ReadRow[] }[]; series: ReadRow[] } {
  const days = new Map<string, ReadRow[]>()
  const series: ReadRow[] = []
  for (const cal of calendars) {
    for (const e of cal.events) {
      const row: ReadRow = { calendar: cal.name, color: cal.color, time: e.time, title: e.title, repeats: e.repeats, invitation: e.invitation, zone: e.zone, since: null }
      if (e.series && (e.day < fromDay || e.day > toDay)) { series.push({ ...row, since: e.day }); continue }
      if (e.day > toDay) continue
      const day = e.day < fromDay ? fromDay : e.day
      days.set(day, [...(days.get(day) ?? []), e.day < fromDay ? { ...row, since: e.day } : row])
    }
  }
  const order = (a: ReadRow, b: ReadRow) => (a.time ?? '') < (b.time ?? '') ? -1 : (a.time ?? '') > (b.time ?? '') ? 1 : a.title.localeCompare(b.title)
  return {
    days: [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, events]) => ({ day, events: events.sort(order) })),
    series: series.sort((a, b) => a.title.localeCompare(b.title)),
  }
}
// The app's calendars per area — hand-mirrored from src/features/calendar/areas/calendarAreas.ts
// (verify-calendar-areas compares the two blocks).
// <calendar-areas>
export const AREA_KEYS = ['training', 'work', 'personal', 'media', 'football', 'games'] as const
export type AreaKey = typeof AREA_KEYS[number]

export interface CalendarArea {
  /** The calendar's name in Apple Calendar. */
  name:         string
  /** In front of each event's title ("🏋️ Lower B"); '' for none. */
  emoji:        string
  /** The calendar's colour, #RRGGBB. */
  color:        string
  /** The alert every event of the area gets, in minutes before it; null for none. */
  alertMinutes: number | null
  /** Off: the area gets no calendar of its own and its items are only in the app (events made earlier stay in iCloud). */
  enabled:      boolean
}

/** What an event's notes carry in Apple Calendar: the item's own notes and/or a link back to the app. */
export const NOTES_MODES = ['notes+link', 'notes', 'link', 'none'] as const
export type NotesMode = typeof NOTES_MODES[number]

/** An all-day event's alert: at a time on its day, or the day before (Apple's own "On day of event (9:00)"). */
export interface AllDayAlert { dayBefore: boolean; time: string }

export interface CalendarPrefs {
  areas:       Record<AreaKey, CalendarArea>
  /** For every app event (2b-3). */
  notes:       NotesMode
  /** null: an all-day event gets no alert (as before 2b-3). */
  allDayAlert: AllDayAlert | null
}

/** Quick picks for the default alert (minutes before; null = none); any whole number of minutes up to ALERT_MAX is a choice too. */
export const ALERT_CHOICES: readonly (number | null)[] = [null, 0, 5, 10, 15, 30, 60, 120, 1440]
/** Four weeks: the longest alert the app sets. */
export const ALERT_MAX = 40320

/** A real alert choice: none, or whole minutes from 0 (at the start) to four weeks. */
export const isAlertMinutes = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= ALERT_MAX)

// No alert unless the owner turns one on (owner, 31.10.2026: "It should be off by default").
export const DEFAULT_AREAS: Record<AreaKey, CalendarArea> = {
  training: { name: 'Lasci · Training', emoji: '🏋️', color: '#FF9500', alertMinutes: null, enabled: true },
  work:     { name: 'Lasci · Work', emoji: '💼', color: '#007AFF', alertMinutes: null, enabled: true },
  personal: { name: 'Lasci · Personal', emoji: '🏠', color: '#34C759', alertMinutes: null, enabled: true },
  media:    { name: 'Lasci · Media', emoji: '📺', color: '#AF52DE', alertMinutes: null, enabled: true },
  football: { name: 'Lasci · Football', emoji: '⚽', color: '#FF3B30', alertMinutes: null, enabled: true },
  games:    { name: 'Lasci · Games', emoji: '🎮', color: '#5856D6', alertMinutes: null, enabled: true },
}

const NAME_MAX = 60
/** Code points: a flag is 2, a family emoji up to about 10. */
const EMOJI_MAX = 12

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The saved settings, checked where they enter: a missing or wrong value falls back to its default. */
export function readCalendarPrefs(raw: unknown): CalendarPrefs {
  const saved = isRecord(raw) && isRecord(raw.areas) ? raw.areas : {}
  const areas = {} as Record<AreaKey, CalendarArea>
  for (const key of AREA_KEYS) {
    const d = DEFAULT_AREAS[key]
    const a = isRecord(saved[key]) ? saved[key] : {}
    const name = typeof a.name === 'string' ? a.name.trim() : ''
    const emoji = typeof a.emoji === 'string' ? a.emoji.trim() : null
    const color = typeof a.color === 'string' && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color.toUpperCase() : d.color
    const alert = 'alertMinutes' in a ? a.alertMinutes : undefined
    areas[key] = {
      name: name && name.length <= NAME_MAX ? name : d.name,
      emoji: emoji !== null && [...emoji].length <= EMOJI_MAX ? emoji : d.emoji,
      color,
      alertMinutes: alert !== undefined && isAlertMinutes(alert) ? alert : d.alertMinutes,
      enabled: typeof a.enabled === 'boolean' ? a.enabled : d.enabled,
    }
  }
  const top = isRecord(raw) ? raw : {}
  const notes = (NOTES_MODES as readonly unknown[]).includes(top.notes) ? top.notes as NotesMode : 'notes+link'
  const ada = isRecord(top.allDayAlert) ? top.allDayAlert : null
  const allDayAlert = ada && typeof ada.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(ada.time)
    ? { dayBefore: ada.dayBefore === true, time: ada.time } : null
  return { areas, notes, allDayAlert }
}

/** An area whose events go to Apple Calendar: one in use (Apple is the only calendar since 208; the saved `app` key
 *  it had before is not read). */
export const onApple = (area: Pick<CalendarArea, 'enabled'>) => area.enabled

/** Where an area's calendar lives under the calendar home: fixed per area, so a rename never makes a second calendar. */
export const areaSlug = (key: AreaKey) => `lasci-${key}/`

/** Apple's calendar colour form, #RRGGBBAA. */
export const appleColor = (hex: string) => `${hex.toUpperCase()}FF`
// </calendar-areas>

/** A PROPPATCH (and MKCALENDAR) property set: the calendar's name and Apple colour. */
export function calendarProps(name: string, color: string): string {
  return `<d:displayname>${escapeXml(name)}</d:displayname><a:calendar-color>${appleColor(color)}</a:calendar-color>`
}

// The stored app-specific password, sealed with AES-GCM (Phase 2a): `enc:v1:<iv>:<ciphertext>`, both base64,
// the account's id as additional data so a sealed value can't be moved to another row. A row from before
// sealing is plain text and is sealed the next time the function reads it with a key.
const SEAL = 'enc:v1:'
export const isSealed = (stored: string) => stored.startsWith(SEAL)
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0))

/** The key from its secret (32 bytes, base64); null when it is missing or not 32 bytes. */
export async function sealKey(secret: string | null | undefined): Promise<CryptoKey | null> {
  if (!secret) return null
  const raw = (() => { try { return unb64(secret.trim()) } catch { return null } })()
  if (!raw || raw.length !== 32) return null
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function sealSecret(plain: string, key: CryptoKey, userId: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(userId) }, key, new TextEncoder().encode(plain))
  return `${SEAL}${b64(iv)}:${b64(new Uint8Array(ct))}`
}

/** The password as stored: sealed → opened with the key (null when it can't be), plain → as it is. */
export async function openSecret(stored: string, key: CryptoKey | null, userId: string): Promise<string | null> {
  if (!isSealed(stored)) return stored
  if (!key) return null
  const [iv, ct] = stored.slice(SEAL.length).split(':')
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(userId) }, key, unb64(ct))
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}
/**
 * Where an item's event lives: its file (named by the item's own id) in an area calendar the app made. Derived
 * every time from the service-role record of the area calendars — never from anything the browser or the assistant
 * can write — so a put or a delete can only ever reach the app's own event (security review, 30.10.2026).
 */
export function ownEventUrl(entity: 'slot' | 'plan' | 'workout', id: string, area: string | null, areaCals: Record<string, { url?: string }>): string | null {
  const cal = area && (AREA_KEYS as readonly string[]).includes(area) ? areaCals[area]?.url : undefined
  if (!cal || !isICloudUrl(cal) || !/^[0-9a-f-]{36}$/i.test(id)) return null
  return new URL(eventFileName(`lasci-${entity}-${id}@lasciviens.github.io`), cal).toString()
}

/** iCloud's version tag as it may go back in If-Match: one quoted value of printable characters, nothing more. */
export function validEtag(etag: string | null | undefined): string | null {
  return typeof etag === 'string' && /^(W\/)?"[\x21\x23-\x7E]{1,200}"$/.test(etag) ? etag : null
}

export type DrainStep = 'put' | 'keep' | 'remove' | 'none'

/**
 * What the drain does with one item — the owner's rule: the new copy first, then the old one goes.
 *   put    — it wants a calendar and its area is in use: its Apple copy is written;
 *   keep   — its Apple copy stays: its area was turned off (an event made earlier stays, Settings → Calendar), or it
 *            moved to Google Tasks and its Google Task isn't there yet (that appearing queues the item again);
 *   remove — its Apple copy goes;
 *   none   — it has no Apple copy and wants none.
 * (Until Google Calendar went, 25.11.2026, an item could also wait for — or hand over to — a Google Calendar copy.)
 */
export function drainStep(x: { wanted: boolean; apple: boolean; inApple: boolean; waitsForGoogleTask: boolean }): DrainStep {
  if (x.wanted && x.apple) return 'put'
  if (!x.inApple) return 'none'
  if (x.wanted) return 'keep'
  return x.waitsForGoogleTask ? 'keep' : 'remove'
}

// ── The read-back (2c): what an event in an area calendar says now ────────────

/** The app's own event a stored file name names (lasci-slot-<id>.ics / lasci-plan-<id>.ics); null for any other. The
 *  caller also compares the whole address with the one it builds itself (ownEventUrl) — never this alone. */
export function ownEventOfHref(href: string): { entity: 'slot' | 'plan'; id: string } | null {
  let name: string
  try { name = decodeURIComponent(href.split('/').filter(Boolean).pop() ?? '') } catch { return null }
  const m = name.match(/^lasci-(slot|plan)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.ics$/i)
  return m ? { entity: m[1] as 'slot' | 'plan', id: m[2].toLowerCase() } : null
}

/** "✓ 🏋️ Lower B" → "Lower B": the done mark and the area's emoji the app put in front come off; no control characters.
 *  A symbol of the owner's own title stays ("🎂 Birthday" in an area with no emoji). */
export function titleFromSummary(summary: string, emoji: string): string {
  let t = summary.trim()
  if (t.startsWith('✓ ')) t = t.slice(2).trimStart()
  if (emoji && t.startsWith(`${emoji} `)) t = t.slice(emoji.length + 1)
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  return t.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 500)
}

/** The same without a first word of symbols only: an emoji from before the area's emoji changed (its events are
 *  rewritten soon after). Only compared with the item's title (the same title is no rename) — never stored. */
export function bareTitleFromSummary(summary: string, emoji: string): string {
  const t = titleFromSummary(summary, emoji)
  const first = t.match(/^(\S+)\s+(?=\S)/)?.[1]
  return first && [...first].length <= 12 && !/[\p{L}\p{N}]/u.test(first) ? t.slice(first.length).trimStart() : t
}

/** The instant a timed DTSTART/DTEND/RECURRENCE-ID line names (UTC, a known zone, or floating read on `clock`). */
function instantOf(line: string | undefined, clock: string = OSLO): number | null {
  const m = line?.match(/:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?\s*$/)
  if (!line || !m) return null
  if (m[7]) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  const tz = line.match(/;TZID="?([^";:]+)"?/)?.[1] ?? clock
  return zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz)?.getTime() ?? null
}

/** RFC 5545 DURATION (P1D, PT1H30M, P1DT2H) in minutes; null when it isn't one. */
function durationMinutes(value: string | undefined): number | null {
  const m = value?.match(/^[+]?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!value || !m || value === 'P' || value === 'PT') return null
  return (+(m[1] ?? 0)) * 10080 + (+(m[2] ?? 0)) * 1440 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0))
}

/** When an event (or one day of a series) is, on `clock` (the item's zone, 183); null when it can't be read safely
 *  (an unknown zone). */
function timesOf(e: Map<string, string[]>, clock: string = OSLO): { allDay: boolean; date: string; time: string | null; minutes: number; busy: boolean } | null {
  const line = e.get('DTSTART')?.[0]
  const at = startOf(line, clock)
  if (!line || !at || at.zone) return null
  const busy = !/^TRANSP[^:]*:TRANSPARENT\s*$/i.test(e.get('TRANSP')?.[0] ?? '')
  if (!at.time) return { allDay: true, date: at.day, time: null, minutes: 60, busy: false }
  const start = instantOf(line, clock)
  const end = instantOf(e.get('DTEND')?.[0], clock)
  const dur = durationMinutes(e.get('DURATION')?.[0]?.replace(/^[^:]*:/, '').trim())
  const minutes = start !== null && end !== null ? Math.round((end - start) / 60_000) : dur ?? 60
  return { allDay: false, date: at.day, time: at.time, minutes: Math.min(1440, Math.max(1, minutes)), busy }
}

/** LAST-MODIFIED (a UTC stamp) as an ISO instant; null when absent or not one. */
function modifiedOf(e: Map<string, string[]>): string | null {
  const m = e.get('LAST-MODIFIED')?.[0]?.match(/:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\s*$/)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null
}

/** Every day an EXDATE line names, on `clock` (the plan's zone, 183). */
function exdateDays(line: string, clock: string = OSLO): string[] {
  const at = line.indexOf(':')
  if (at < 0) return []
  const params = line.slice(0, at)
  return line.slice(at + 1).split(',').map(v => startOf(`${params}:${v.trim()}`, clock)?.day).filter((d): d is string => !!d)
}

/**
 * One of the app's events as iCloud has it now, in apply_icloud_readback's shape: a slot's day, time, length,
 * Free/Busy and title; a series' title and the days moved or deleted there (overrides, EXDATEs — the app's own
 * EXDATEs are skipped by the database). lastModified is the newest LAST-MODIFIED (a change without one is never
 * applied). null when the object holds no event of this uid or can't be read safely.
 */
export function readbackChangeOf(ics: string, entity: 'slot' | 'plan', uid: string, emoji: string, clock: string = OSLO): Record<string, unknown> | null {
  const events = allEventProps(ics).filter(e => textOf(e.get('UID')?.[0]).trim() === uid)
  const master = events.find(e => !e.has('RECURRENCE-ID'))
  if (!master) return null
  const stamps = events.map(modifiedOf).filter((x): x is string => !!x).sort()
  const lastModified = stamps.length ? stamps[stamps.length - 1] : null
  const summary = textOf(master.get('SUMMARY')?.[0])
  const title = titleFromSummary(summary, emoji)
  const titleBare = bareTitleFromSummary(summary, emoji)
  if (entity === 'slot') {
    const t = timesOf(master, clock)
    return t ? { ...t, title, titleBare, lastModified } : null
  }
  const days: Record<string, unknown>[] = []
  for (const line of master.get('EXDATE') ?? []) for (const day of exdateDays(line, clock)) days.push({ originalDate: day, cancelled: true })
  for (const o of events.filter(e => e.has('RECURRENCE-ID'))) {
    const orig = startOf(o.get('RECURRENCE-ID')?.[0], clock)?.day
    if (!orig) continue
    if (/^STATUS[^:]*:CANCELLED\s*$/i.test(o.get('STATUS')?.[0] ?? '')) { days.push({ originalDate: orig, cancelled: true }); continue }
    const t = timesOf(o, clock)
    if (t) days.push({ originalDate: orig, ...t, title: titleFromSummary(textOf(o.get('SUMMARY')?.[0]), emoji) || null })
  }
  return { title, titleBare, lastModified, days }
}

// ── The read-back of an item's calendar fields (193) ─────────────────────────
//  Alert + Second Alert, Show As, URL and Travel Time as iCloud has them on the series or slot event (the master, never
//  a moved day). Each is compared with what the app itself writes for the item now — built by the same event rules
//  (itemAlarmLines, urlLine, placeAndTravelLines) and read by the same parser — so only a field the iPhone changed is
//  sent, never the area's default alert, the day link or Time to Leave the app put there. A value the app can't take
//  (an alert off Apple's list, a third alert, an absolute time, a link that isn't https, a travel time off the list)
//  is left out: never applied, never guessed. apply_icloud_readback checks every value again (193).

/** One VALARM as a signed minute count from the start ("-60" = an hour before, "540" = 09:00 on an all-day event's
 *  day), "NONE" for Apple's no-alert marker, "DEFAULT" for a default alert, or null when the app can't read it. A default
 *  alert is one iCloud or a device added from the account's default (`X-APPLE-DEFAULT-ALARM:TRUE` — Apple's
 *  CalendarServer addAlarms): nobody's choice for this item, so the read-back never makes it the item's own alert
 *  (owner, 24.11.2026: "Default alert on apple calendar should be none on everything"; icloud-caldav.md → Default
 *  alerts). */
export function alarmToken(block: readonly string[]): string | null {
  const action = block.find(l => /^ACTION[;:]/i.test(l))?.replace(/^[^:]*:/, '').trim().toUpperCase()
  const trigger = block.find(l => /^TRIGGER[;:]/i.test(l))
  if (action === 'NONE') return 'NONE'
  if (block.some(l => /^X-APPLE-DEFAULT-ALARM[;:]/i.test(l) && /^\s*TRUE\s*$/i.test(l.slice(l.lastIndexOf(':') + 1)))) return 'DEFAULT'
  if (!trigger || trigger.indexOf(':') < 0) return null
  const params = trigger.slice(0, trigger.indexOf(':'))
  const value = trigger.slice(trigger.indexOf(':') + 1).trim()
  if (/VALUE=DATE-TIME/i.test(params)) return value === '19760401T005545Z' ? 'NONE' : null
  if (/RELATED=END/i.test(params)) return null
  const m = value.match(/^([+-])?P(?:(\d{1,4})W)?(?:(\d{1,4})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:(\d{1,6})S)?)?$/)
  if (!m || /^[+-]?PT?$/.test(value) || /T$/.test(value) || (m[6] && Number(m[6]) % 60 !== 0)) return null
  const minutes = Number(m[2] ?? 0) * 10080 + Number(m[3] ?? 0) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) + Number(m[6] ?? 0) / 60
  return String(m[1] === '-' && minutes ? -minutes : minutes)
}

/** The VALARM blocks of `uid`'s master VEVENT (lines unfolded, nested blocks skipped); null when there is no such event. */
export function masterAlarms(ics: string, uid: string): string[][] | null {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const events: { uid: string; recur: boolean; alarms: string[][] }[] = []
  let cur: { uid: string; recur: boolean; alarms: string[][] } | null = null
  let alarm: string[] = []
  let depth = 0
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { uid: '', recur: false, alarms: [] }; depth = 0; continue }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue }
    if (!cur) continue
    if (/^BEGIN:/.test(line)) { if (depth === 0 && line === 'BEGIN:VALARM') alarm = []; depth++; continue }
    // A stray END inside an event: the object isn't one the app can read safely (never a guess at its alarms).
    if (/^END:/.test(line)) { depth--; if (depth < 0) return null; if (depth === 0 && line === 'END:VALARM') cur.alarms.push(alarm); continue }
    if (depth === 1) { alarm.push(line); continue }
    if (depth > 1) continue
    if (/^UID[;:]/.test(line)) cur.uid = textOf(line).trim()
    if (/^RECURRENCE-ID[;:]/.test(line)) cur.recur = true
  }
  return events.find(e => e.uid === uid && !e.recur)?.alarms ?? null
}

/** Lines the app builds (an event's alarm part) as VALARM blocks, for the same parser. */
function linesAsAlarms(lines: readonly string[]): string[][] {
  const out: string[][] = []
  let cur: string[] | null = null
  for (const l of lines) {
    if (l === 'BEGIN:VALARM') cur = []
    else if (l === 'END:VALARM') { if (cur) out.push(cur); cur = null }
    else cur?.push(l)
  }
  return out
}

/** Travel as an event says it: Apple's duration in minutes (null when unreadable), 'auto' (Time to Leave), or 'none'. */
export function travelOf(props: Map<string, string[]>): number | null | 'auto' | 'none' {
  const duration = props.get('X-APPLE-TRAVEL-DURATION')?.[0]
  if (duration) return durationMinutes(duration.replace(/^[^:]*:/, '').trim())
  return /^X-APPLE-TRAVEL-ADVISORY-BEHAVIOR[^:]*:AUTOMATIC\s*$/i.test(props.get('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR')?.[0] ?? '') ? 'auto' : 'none'
}

/** The item's own fields, as the read-back compares them (193): its row's alerts, link, travel time and place. */
export interface FieldsRow { alerts?: unknown; url?: unknown; travel_minutes?: unknown; place?: unknown }

/** The app's link to a day, exactly as dayLink builds it — any day (never startsWith). */
export function isDayLink(url: string, appUrl: string): boolean {
  const day = url.match(/#\/daily\?date=(\d{4}-\d{2}-\d{2})$/)?.[1]
  return !!day && dayLink(appUrl, day) === url
}

/**
 * What the iPhone changed of an item's calendar fields (193), in apply_icloud_readback's keys: `showAs` always (the
 * database takes it only for an item whose Show As is set); `alerts`, `url`, `travelMinutes` only when the event's
 * differs from what the app writes for `row` now — null meaning "none of its own" (the area's alert, the day link,
 * automatic) — and only a value the app can take. `timed`: the event as read (an all-day event's alerts are day
 * offsets at 09:00).
 */
export function fieldsChangeOf(ics: string, uid: string, row: FieldsRow, area: Pick<CalendarArea, 'alertMinutes'>, look: Pick<EventLook, 'allDayAlert'>,
  timed: boolean, appUrl: string): Record<string, unknown> {
  const master = allEventProps(ics).find(e => textOf(e.get('UID')?.[0]).trim() === uid && !e.has('RECURRENCE-ID'))
  const alarms = masterAlarms(ics, uid)
  if (!master || !alarms) return {}
  const out: Record<string, unknown> = { showAs: /^TRANSP[^:]*:TRANSPARENT\s*$/i.test(master.get('TRANSP')?.[0] ?? '') ? 'free' : 'busy' }
  // Alerts: the same tokens as the app's own (Apple's no-alert marker is no alert), as a set. A default alert is left
  // out (never the item's own), so an alert set on the iPhone beside a leftover default still comes back; an event
  // whose only alerts are defaults says nothing about the item's own; an unreadable alert stops the read of them all.
  const tokens = (blocks: string[][]) => blocks.map(alarmToken)
  const read = tokens(alarms)
  const seen = read.filter(t => t !== 'DEFAULT')
  const mine = tokens(linesAsAlarms(itemAlarmLines(row.alerts, timed, '', area, look.allDayAlert)))
  const key = (t: (string | null)[]) => JSON.stringify(t.filter(x => x !== 'NONE').sort())
  const onlyDefaults = read.length > 0 && seen.length === 0
  if (key(seen) !== key(mine) && !seen.includes(null) && !onlyDefaults) {
    const byToken = new Map<string, number>()
    for (const m of ALERT_MINUTES) { const t = alarmToken([`TRIGGER:${alertTrigger(m, timed)}`]); if (t && !byToken.has(t)) byToken.set(t, m) }
    const minutes = seen.filter((t): t is string => t !== null && t !== 'NONE').map(t => byToken.get(t))
    if (minutes.length <= 2 && minutes.every((m): m is number => m !== undefined) && new Set(minutes).size === minutes.length) out.alerts = minutes
  }
  // The link: the event's URL field (a URI value is not escaped); none, or the app's own day link, is none of its own.
  const urlProp = master.get('URL')?.[0]
  const url = urlProp ? urlProp.slice(urlProp.indexOf(':') + 1).trim() : null
  if (url !== (eventUrl(row.url) ?? '\u0000')) {
    if (url === null || isDayLink(url, appUrl)) { if (eventUrl(row.url) !== null) out.url = null }
    else if (eventUrl(url)) out.url = url
  }
  // Travel: what the event says against what the app writes for the row (its place's pin included).
  const travel = travelOf(master)
  const minePlace = new Map<string, string[]>()
  for (const l of placeAndTravelLines(eventPlace(row.place), row.travel_minutes)) {
    const name = l.match(/^([A-Z0-9-]+)[;:]/)?.[1]
    if (name) minePlace.set(name, [...(minePlace.get(name) ?? []), l])
  }
  if (travel !== travelOf(minePlace)) {
    if (travel === 'auto') out.travelMinutes = null
    else if (travel === 'none') out.travelMinutes = 0
    else if (typeof travel === 'number' && TRAVEL_MINUTES.includes(travel) && travel > 0) out.travelMinutes = travel
  }
  return out
}

/** Where an item is moved from: today on (the default), or every day it has. */
export const MOVE_FROM = ['today', 'all'] as const
export type MoveFrom = typeof MOVE_FROM[number]

// 212: the service refused the stored sign-in — a notice under the bell (and a push, as the owner chose). The database
// builds it from the service code alone (no text, no URL) and writes at most one a day while an unread one is there.
// Best effort: a failure here never changes the answer.
async function notifySignInFailed(db: SupabaseClient, userId: string): Promise<void> {
  const { error } = await db.rpc('notify_service_problem', { p_user: userId, p_service: 'icloud' })
  if (error) console.error(`icloud-calendar: the sign-in notice was not written (${error.code ?? 'error'})`)
}

class ICloudError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

// ── A save's own item goes first (03.11.2026) ─────────────────────────────────

/** The queue's kinds a save can name: the outbox holds 'slot', 'plan' and (179) 'workout', but a workout is never
 *  saved in the app (182), so a save names only its slot or its repeating plan. */
export const DRAIN_ITEM_ENTITIES = ['slot', 'plan'] as const
export interface DrainItem { entity: typeof DRAIN_ITEM_ENTITIES[number]; id: string }
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The item a save names for the drain (`item` in the body — browser input): a slot or a repeating plan by its uuid;
 * none given → undefined, anything else → null (refused). It only picks which of the caller's own queued rows goes
 * first — never a calendar, an area or an address (those come from the server's own records, ownEventUrl).
 */
export function drainItemOf(raw: unknown): DrainItem | null | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const { entity, id } = raw as Record<string, unknown>
  if (typeof entity !== 'string' || !(DRAIN_ITEM_ENTITIES as readonly string[]).includes(entity)) return null
  if (typeof id !== 'string' || !UUID_SHAPE.test(id)) return null
  return { entity: entity as DrainItem['entity'], id: id.toLowerCase() }
}

/** How long a failed row waits: 2 min after its first failure, twice as long after each next one, at most a day. */
export const retryDelayMs = (attempts: number) => Math.min(86_400_000, 60_000 * 2 ** Math.min(attempts, 11))

/** A save's own row may go before its retry time (the owner just saved it), never within this long of its last
 *  try: a script holding the session can't make one row reach iCloud more often than this. */
export const ITEM_RETRY_GAP_MS = 10_000

/**
 * Whether the save's own queued row goes now: it is due, or its last try was at least ITEM_RETRY_GAP_MS ago. A
 * failed try sets next_try_at to then + retryDelayMs(attempts), and every queue write resets both (attempts 0, due
 * now), so the last try is next_try_at − retryDelayMs(attempts). A row it can't read waits for its own time.
 */
export function itemRowMayGo(row: { attempts: number; next_try_at: string }, nowMs: number): boolean {
  const next = Date.parse(row.next_try_at)
  if (!Number.isFinite(next)) return false
  if (next <= nowMs) return true
  if (!Number.isInteger(row.attempts) || row.attempts < 1) return false
  return nowMs - (next - retryDelayMs(row.attempts)) >= ITEM_RETRY_GAP_MS
}

/** The most rows a save names: a "This day" edit's plan and its day, or a replaced row and the new one. */
export const DRAIN_MAX_ITEMS = 3

/**
 * The rows a save names for the drain (`items` in the body — browser input), in the order they must arrive: 1 to
 * DRAIN_MAX_ITEMS distinct ones, each checked as drainItemOf; none given → undefined, anything else → null (refused).
 */
export function drainItemsOf(raw: unknown): DrainItem[] | null | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > DRAIN_MAX_ITEMS) return null
  const items: DrainItem[] = []
  for (const r of raw) {
    const item = drainItemOf(r)
    if (!item || items.some(x => x.entity === item.entity && x.id === item.id)) return null
    items.push(item)
  }
  return items
}

/** A run's order: the save's own rows first (in the save's order), then the queue as read (oldest first) without
 *  them — at most `max` rows, so they take a run's places, never extra ones. */
export function drainOrder<T extends { id: number }>(first: readonly T[], queue: readonly T[], max: number): T[] {
  return [...first, ...queue.filter(q => !first.some(f => f.id === q.id))].slice(0, max)
}

/** A run a save asked for sends the backlog after its own rows for this long at most, so it gives its lease back
 *  soon and the next save's rows go at once (the timer and the app's opening keep the full DRAIN_MAX_MS). */
export const DRAIN_NAMED_MAX_MS = 8_000

/** A send that failed in the app's own code: said as the app's fault, never as iCloud's. */
export const APP_FAULT = 'The app could not build this event — a fault in the app, not in iCloud'

/** The event rules' own guards (icloudEvents.ts, generated above): each names what it refused. Compared exactly — an
 *  allow-list, never a pattern — so no other error's text ever reaches the row, the card or the browser. */
export const GUARD_REFUSALS: readonly string[] = [
  'Not a zone this runtime knows — not written',
  'An event zone is not a zone name — not written',
  'An event line holds a control character — not written',
  'An event alert is not one the app offers — not written',
  'An event travel time is not one the app offers — not written',
  'An event link is not a web address the app takes — not written',
  'A repeat rule is not one the app builds — not written',
  // The iPhone calendars' last guard (icloudImportRules.ts → importGuard, and the restore's own check, importRestoreGuard).
  IMPORT_GUARD,
]

/**
 * Why a queued item wasn't sent, for its row, the card and the save's warning. iCloud's own failures (no answer, a
 * refusal) are ICloudErrors with their own text (`dav` turns an answer cut off mid-way into one too); a guard of the
 * event rules names what it refused ("… — not written"); anything else is a fault in the app's own code and says so —
 * until 03.11.2026 every such fault read "iCloud did not answer".
 */
export function sendFailureText(e: unknown): string {
  if (e instanceof ICloudError) return e.message
  if (e instanceof Error && GUARD_REFUSALS.includes(e.message)) return e.message
  return APP_FAULT
}

/** Any other step that failed (a read-back, the check, a whole run): said as the app's fault, never as iCloud's. */
export const APP_FAULT_STEP = 'Something went wrong in the app, not in iCloud'

/** Why a step failed: iCloud's own failures keep iCloud's words; anything else is a fault in the app's own code (or
 *  its database) and says so — until 03.11.2026 these read "iCloud did not answer" or "…talking to iCloud". */
export function stepFailureText(e: unknown): string {
  return e instanceof ICloudError ? e.message : APP_FAULT_STEP
}

/** Where a fault happened, for the function's log: the stack's own frames ("at drainOne (…index.ts:2391:9)") and
 *  nothing else — never the message, which could hold an item's text (even a line of it that looks like a frame:
 *  the message is cut off first; a stack that doesn't start with it gives nothing). */
export function faultFrames(e: unknown): string {
  if (!(e instanceof Error) || typeof e.stack !== 'string') return ''
  const head = e.message ? `${e.name}: ${e.message}` : e.name
  if (!e.stack.startsWith(head)) return ''
  return e.stack.slice(head.length).split('\n').map(l => l.trim()).filter(l => /^at /.test(l)).slice(0, 6).join(' | ')
}

// <invite-test>
// ── The invite test (25.11.2026): a one-off live test of Apple Calendar invitations ──────────────────────────
// One event, tomorrow 12:00–12:30 on Oslo's clock in the Personal area calendar, called "Invite test", with the
// owner's own iCloud address as ORGANIZER and 1–2 addresses the owner typed as ATTENDEEs, so iCloud's server-side
// scheduling (RFC 6638) emails the invitations. Everything here is pure; the requests are in the handler below.
// Its place and UID are fixed constants the server builds; the calendar comes only from the server-only record of
// the area calendars; the organizer only from iCloud's own answer for the account (calendar-user-address-set); the
// guests pass an allow-list, and every line passes a last guard of exact shapes. docs/integrations/icloud-caldav.md
// → The invite test.

/** The test event's UID and file name: fixed, never input. Neither is an item's (`ownEventOfHref` reads only
 *  lasci-slot-/lasci-plan-<uuid>.ics), so the drain and the read-back never take it for an item's event. */
export const INVITE_UID = 'lasci-invite-test@lasciviens.github.io'
export const INVITE_FILE = 'lasci-invite-test.ics'
export const INVITE_TITLE = 'Invite test'
/** What the guests read in the invitation (constant text, no item data). */
export const INVITE_NOTE = "A one-off test invitation from Lasci's Board. Answer it or ignore it. It will be deleted."
/** The area calendar the test event lives in (the owner's everyday calendar). */
export const INVITE_AREA: AreaKey = 'personal'
export const INVITE_MAX_GUESTS = 2
/** Send, Rewrite and Remove guest each count; at most this many a day (Oslo's day), counted by the database (209). */
export const INVITE_DAY_CAP = 5
/** The test's last day (Oslo): after it every action but Delete is refused, and a removal PR takes the test out once
 *  the owner has sent the results (guardian review, 25.11.2026). */
export const INVITE_TEST_LAST_DAY = '2026-12-31'
export const INVITE_TEST_OVER = 'The invite test ended on 31.12.2026 — only Delete still works'
/** Whether an action may still run on Oslo's `today` (yyyy-MM-dd): Delete always, so the test can be cleaned up. */
export const inviteTestOpen = (action: string, today: string) => action === 'inviteDelete' || today <= INVITE_TEST_LAST_DAY
/** The actions that can email someone (Delete sends cancellations only for an event a Send made): each needs a
 *  password sign-in in the last 10 minutes, as `connect` does (guardian review, 25.11.2026). */
export const INVITE_FRESH_ACTIONS: readonly string[] = ['inviteSend', 'inviteRewrite', 'inviteRemoveGuest']
export const INVITE_SIGN_IN_TEXT = 'Confirm your password first: Send, Rewrite and Remove guest need a password sign-in in the last 10 minutes (the card asks for it, then try again)'

/** A yyyy-MM-dd that is a real calendar day (no 31.02). */
export function isRealDay(day: string): boolean {
  if (!ISO_DAY.test(day)) return false
  const d = new Date(`${day}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day
}
export const INVITE_PARTSTATS = ['NEEDS-ACTION', 'ACCEPTED', 'DECLINED', 'TENTATIVE'] as const
export type InvitePartstat = typeof INVITE_PARTSTATS[number]

/** The allow-list of an address (the owner's brief, 25.11.2026): lower-case ASCII, no display name, no parameters. */
const INVITE_EMAIL_BODY = '[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\\.[a-z0-9-]+)+'
const INVITE_EMAIL = new RegExp(`^${INVITE_EMAIL_BODY}$`)
const INVITE_EMAIL_MAX = 254

/** An address as the test takes it — trimmed and lower-cased plain ASCII matching the allow-list, ≤ 254 characters —
 *  else null. ASCII is checked before lower-casing (a Kelvin sign would otherwise turn into a k). */
export function inviteEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t || t.length > INVITE_EMAIL_MAX || !/^[\x21-\x7E]+$/.test(t)) return null
  const e = t.toLowerCase()
  return INVITE_EMAIL.test(e) ? e : null
}

/** The guests a Send names (browser input): 1–2 distinct allowed addresses, else the reason in the app's own words. */
export function inviteGuestsOf(raw: unknown): { guests: string[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > INVITE_MAX_GUESTS) return { error: 'Write one or two email addresses' }
  const guests = raw.map(inviteEmail)
  if (guests.some(g => g === null)) return { error: 'An address is not one the test takes: a plain name@domain, with letters, digits and . _ % + - only' }
  if (new Set(guests).size !== guests.length) return { error: 'The same address is there twice' }
  return { guests: guests as string[] }
}

/** A guest that is one of the account's own addresses: the organizer can't invite themselves. */
export const inviteOwnGuest = (guests: readonly string[], own: readonly string[]) => guests.some(g => own.includes(g))

/**
 * The organizer, from iCloud's answer for the account's principal (`calendar-user-address-set`): the `mailto:` entry
 * iCloud marks preferred, else the first, that passes the allow-list; `own` = every `mailto:` address of the account
 * (lower-cased), so no guest is one of them. Never input: the browser sends no organizer.
 */
export function calendarUserAddresses(props: string): { organizer: string | null; own: string[] } {
  const set = new RegExp(`<${P}calendar-user-address-set\\b[^>]*>([\\s\\S]*?)</${P}calendar-user-address-set>`).exec(props)?.[1] ?? ''
  const mail = [...set.matchAll(new RegExp(`<${P}href\\b([^>]*)>([^<]*)</${P}href>`, 'g'))]
    .map(m => ({ preferred: /\bpreferred\s*=\s*["']1["']/.test(m[1]), value: unescapeXml(m[2]).trim() }))
    .filter(h => /^mailto:/i.test(h.value))
    .map(h => ({ preferred: h.preferred, raw: h.value.slice(7), email: inviteEmail(h.value.slice(7)) }))
  const own = [...new Set(mail.map(h => h.raw.trim().toLowerCase()))]
  const pick = mail.find(h => h.preferred && h.email) ?? mail.find(h => h.email)
  return { organizer: pick?.email ?? null, own }
}

/** Where the test event lives: the fixed file in the Personal area calendar, from the server-only record of the area
 *  calendars (icloud_credentials.area_calendars, service role) — null when that calendar isn't made. */
export function inviteEventUrl(areaCals: Record<string, { url?: string }> | null | undefined): string | null {
  const stored = areaCals?.[INVITE_AREA]?.url
  if (typeof stored !== 'string' || !isICloudUrl(stored)) return null
  const cal = new URL(stored).toString()
  // Exactly as stored: a stored value that only becomes the calendar once normalised is not taken.
  if (cal !== stored) return null
  if (!cal.endsWith('/') || /[?#]/.test(cal)) return null
  const url = new URL(INVITE_FILE, cal).toString()
  // The exact address built: the calendar's own path plus the fixed file name, nothing else.
  return url === `${cal}${INVITE_FILE}` && isICloudUrl(url) ? url : null
}

export interface InviteGuest { email: string; partstat: InvitePartstat }
export interface InviteEventInput {
  /** yyyy-MM-dd, Oslo's day of the event. */
  day: string
  now: Date
  organizer: string
  guests: InviteGuest[]
  /** As read (Rewrite, Remove guest) or 0 (Send); null = the event read back had none, so none is written. */
  sequence: number | null
}

export const INVITE_GUARD = 'An invite test line is not one the app builds — not written'

const ORGANIZER_PREFIX = 'ORGANIZER:mailto:'
const CHAIR_PREFIX = 'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=CHAIR;PARTSTAT=ACCEPTED:mailto:'
const GUEST_LINE = new RegExp(`^ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=(?:NEEDS-ACTION;RSVP=TRUE|ACCEPTED|DECLINED|TENTATIVE):mailto:(${INVITE_EMAIL_BODY})$`)

/** Every line the builder writes as a constant. */
const INVITE_FIXED_LINES: ReadonlySet<string> = new Set([
  'BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Lasci's Board//Invite test//EN", 'CALSCALE:GREGORIAN', ...VTIMEZONE_OSLO,
  'BEGIN:VEVENT', `UID:${INVITE_UID}`, `SUMMARY:${INVITE_TITLE}`, `DESCRIPTION:${icsEscape(INVITE_NOTE)}`, 'TRANSP:OPAQUE',
  ...NO_ALERT, 'END:VEVENT', 'END:VCALENDAR',
])
/** The lines built from checked values, each in its one exact shape. */
const INVITE_VALUE_LINES: readonly RegExp[] = [
  /^DTSTAMP:\d{8}T\d{6}Z$/,
  /^DTSTART;TZID=Europe\/Oslo:\d{8}T120000$/,
  /^DTEND;TZID=Europe\/Oslo:\d{8}T123000$/,
  /^SEQUENCE:\d{1,6}$/,
  new RegExp(`^ORGANIZER:mailto:${INVITE_EMAIL_BODY}$`),
  new RegExp(`^ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=CHAIR;PARTSTAT=ACCEPTED:mailto:${INVITE_EMAIL_BODY}$`),
  GUEST_LINE,
]

/**
 * The last guard: every line is one of the builder's constants or matches its one exact shape (an allow-list, never
 * escaping alone); every address ≤ 254 characters; one event; an organizer (with its own CHAIR line) exactly when
 * there are 1–2 guests, none of them the organizer, none twice. Throws INVITE_GUARD otherwise.
 */
export function inviteGuard(lines: readonly string[]): void {
  const refuse = () => { throw new Error(INVITE_GUARD) }
  for (const l of lines) {
    if (l.length > 400) refuse()
    if (!INVITE_FIXED_LINES.has(l) && !INVITE_VALUE_LINES.some(re => re.test(l))) refuse()
  }
  const count = (pred: (l: string) => boolean) => lines.filter(pred).length
  if (count(l => l === 'BEGIN:VEVENT') !== 1 || count(l => l === 'END:VEVENT') !== 1 || count(l => l.startsWith('UID:')) !== 1) refuse()
  for (const name of ['DTSTAMP:', 'DTSTART;', 'DTEND;']) if (count(l => l.startsWith(name)) !== 1) refuse()
  if (count(l => l.startsWith('SEQUENCE:')) > 1) refuse()
  const start = lines.find(l => l.startsWith('DTSTART;'))!.slice(-15, -7)
  const end = lines.find(l => l.startsWith('DTEND;'))!.slice(-15, -7)
  if (start !== end) refuse()
  const organizers = lines.filter(l => l.startsWith(ORGANIZER_PREFIX)).map(l => l.slice(ORGANIZER_PREFIX.length))
  const chairs = lines.filter(l => l.startsWith(CHAIR_PREFIX)).map(l => l.slice(CHAIR_PREFIX.length))
  const guests = lines.map(l => GUEST_LINE.exec(l)?.[1]).filter((g): g is string => !!g)
  if (count(l => l.startsWith('ATTENDEE')) !== chairs.length + guests.length) refuse()
  if (organizers.length > 1 || guests.length > INVITE_MAX_GUESTS) refuse()
  if (organizers.length === 0 ? chairs.length > 0 || guests.length > 0 : chairs.length !== 1 || chairs[0] !== organizers[0] || guests.length < 1) refuse()
  if ([...organizers, ...guests].some(e => e.length > INVITE_EMAIL_MAX || inviteEmail(e) !== e)) refuse()
  if (new Set(guests).size !== guests.length || guests.some(g => organizers.includes(g))) refuse()
}

/** The test event's lines, unfolded: constants plus the checked day, stamp, sequence and addresses. With no guest
 *  left (the last one removed) it is a plain event: no ORGANIZER, no ATTENDEE. */
export function inviteLines(x: InviteEventInput): string[] {
  const d = compact(x.day)
  const people = x.guests.length
    ? [
        `${ORGANIZER_PREFIX}${x.organizer}`,
        `${CHAIR_PREFIX}${x.organizer}`,
        ...x.guests.map(g => `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${g.partstat === 'NEEDS-ACTION' ? 'NEEDS-ACTION;RSVP=TRUE' : g.partstat}:mailto:${g.email}`),
      ]
    : []
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Lasci's Board//Invite test//EN", 'CALSCALE:GREGORIAN', ...VTIMEZONE_OSLO,
    'BEGIN:VEVENT',
    `UID:${INVITE_UID}`,
    `DTSTAMP:${stamp(x.now)}`,
    `DTSTART;TZID=Europe/Oslo:${d}T120000`,
    `DTEND;TZID=Europe/Oslo:${d}T123000`,
    ...(x.sequence === null ? [] : [`SEQUENCE:${x.sequence}`]),
    `SUMMARY:${INVITE_TITLE}`,
    `DESCRIPTION:${icsEscape(INVITE_NOTE)}`,
    'TRANSP:OPAQUE',
    ...people,
    ...NO_ALERT,
    'END:VEVENT', 'END:VCALENDAR',
  ]
}

/** The object as it is PUT: guarded line by line, then folded at 75 octets, CRLF. */
export function inviteObject(x: InviteEventInput): string {
  if (!isRealDay(x.day)) throw new Error(INVITE_GUARD)
  const lines = inviteLines(x)
  inviteGuard(lines)
  return lines.map(foldLine).join('\r\n') + '\r\n'
}

/** One content line: its name, parameters (quotes taken off) and value; null when it has no value part. */
function contentLine(line: string): { name: string; params: Map<string, string>; value: string } | null {
  const parts: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') quoted = !quoted
    if (!quoted && (ch === ';' || ch === ':')) {
      parts.push(cur)
      cur = ''
      if (ch === ':') {
        const params = new Map<string, string>()
        for (const p of parts.slice(1)) {
          const at = p.indexOf('=')
          if (at > 0) params.set(p.slice(0, at).toUpperCase(), p.slice(at + 1).replace(/^"|"$/g, ''))
        }
        return { name: parts[0].toUpperCase(), params, value: line.slice(i + 1) }
      }
      continue
    }
    cur += ch
  }
  return null
}

export interface InviteReadGuest {
  /** The address as the allow-list takes it; null = one the test doesn't take (added on the iPhone, say). */
  email: string | null
  partstat: InvitePartstat | 'OTHER'
  /** iCloud's delivery code for this guest (RFC 6638 SCHEDULE-STATUS: 1.2 delivered, 3.7 unknown address, 5.x not
   *  delivered…), when it is one of that shape. */
  scheduleStatus: string | null
}
export interface InviteRead {
  /** The event at the test's place is the app's own test event (its UID). */
  ours: boolean
  /** yyyy-MM-dd when it is still 12:00–12:30 on Oslo's clock; null when it was changed (moved) since. */
  day: string | null
  /** SEQUENCE as read; null = none; 'bad' = not a number the app takes. */
  sequence: number | null | 'bad'
  organizer: string | null
  guests: InviteReadGuest[]
}

/** What the test event says now (iCloud's copy, input): read through the same allow-lists, nothing taken as is.
 *  Null when it isn't one event. */
export function inviteEventOf(ics: string): InviteRead | null {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const at = lines.indexOf('BEGIN:VEVENT')
  if (at < 0 || lines.filter(l => l === 'BEGIN:VEVENT').length !== 1) return null
  const out: InviteRead = { ours: false, day: null, sequence: null, organizer: null, guests: [] }
  let start: string | null = null
  let end: string | null = null
  let depth = 0
  const people: { email: string | null; partstat: string | null; status: string | null }[] = []
  for (const raw of lines.slice(at + 1)) {
    if (raw === 'END:VEVENT' && depth === 0) break
    if (/^BEGIN:/.test(raw)) { depth++; continue }
    if (/^END:/.test(raw)) { depth--; continue }
    if (depth) continue
    const c = contentLine(raw)
    if (!c) continue
    const clock = (re: RegExp) => {
      const zone = c.params.get('TZID')
      const others = [...c.params.keys()].filter(k => k !== 'TZID' && !(k === 'VALUE' && c.params.get(k) === 'DATE-TIME'))
      return zone === 'Europe/Oslo' && !others.length ? re.exec(c.value)?.[1] ?? null : null
    }
    switch (c.name) {
      case 'UID': out.ours = c.value === INVITE_UID; break
      case 'DTSTART': start = clock(/^(\d{8})T120000$/); break
      case 'DTEND': end = clock(/^(\d{8})T123000$/); break
      case 'SEQUENCE': out.sequence = /^\d{1,6}$/.test(c.value) ? Number(c.value) : 'bad'; break
      case 'ORGANIZER': out.organizer = /^mailto:/i.test(c.value) ? inviteEmail(c.value.slice(7)) : null; break
      case 'ATTENDEE': people.push({
        email: /^mailto:/i.test(c.value) ? inviteEmail(c.value.slice(7)) : null,
        partstat: c.params.get('PARTSTAT')?.toUpperCase() ?? null,
        status: c.params.get('SCHEDULE-STATUS') ?? null,
      }); break
    }
  }
  const day = start && start === end ? `${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}` : null
  out.day = day && isRealDay(day) ? day : null
  // The organizer's own line (ROLE=CHAIR) is not a guest.
  out.guests = people.filter(p => !(p.email && p.email === out.organizer)).map(p => ({
    email: p.email,
    partstat: p.partstat === null ? 'NEEDS-ACTION' : (INVITE_PARTSTATS as readonly string[]).includes(p.partstat) ? p.partstat as InvitePartstat : 'OTHER',
    scheduleStatus: p.status && /^\d\.\d{1,2}(?:,\d\.\d{1,2})*$/.test(p.status) ? p.status : null,
  }))
  return out
}

/**
 * Rewrite and Remove guest: the event as read, carried over exactly — each guest's PARTSTAT, the SEQUENCE, the day —
 * minus the one guest removed. Refused (the reason in the app's own words) for anything the app wouldn't write itself:
 * not its test event, moved, an organizer that isn't the account's, a guest the allow-list doesn't take, an answer
 * the app doesn't know, more than two guests.
 */
export function inviteRewriteOf(read: InviteRead, organizer: string, now: Date, without: string | null = null): InviteEventInput | { error: string } {
  if (!read.ours) return { error: "The event at the test's place is not the app's test event — left alone" }
  if (!read.day) return { error: 'The test event was moved or changed in Apple Calendar — Delete test, then Send again' }
  if (read.sequence === 'bad') return { error: "The test event's sequence is not one the app takes — not written" }
  if (read.guests.length && read.organizer !== organizer) return { error: 'The test event is organized by another address — not written' }
  if (read.guests.some(g => !g.email)) return { error: 'The test event has a guest the test does not take (added on the iPhone?) — not written' }
  if (read.guests.some(g => g.partstat === 'OTHER')) return { error: 'A guest answered in a way the test does not know — not written' }
  if (read.guests.length > INVITE_MAX_GUESTS) return { error: 'The test event has more than two guests — not written' }
  if (without !== null && !read.guests.some(g => g.email === without)) return { error: 'That address is not a guest of the test event' }
  return {
    day: read.day,
    now,
    organizer,
    guests: read.guests.filter(g => g.email !== without).map(g => ({ email: g.email!, partstat: g.partstat as InvitePartstat })),
    // Unchanged on purpose, also for Remove guest: the test asks whether an identical write re-sends.
    sequence: read.sequence,
  }
}

/** A Schedule-Tag header as the card may show it: one quoted (or bare) value of printable characters. */
export function scheduleTagOf(raw: string | null | undefined): string | null {
  return typeof raw === 'string' && /^"?[\x21\x23-\x7E]{1,200}"?$/.test(raw) ? raw : null
}
// </invite-test>

// <icloud-import-pure>
// ── iPhone calendars in the app (07.12.2026, P3): the function's own pure part ──────────────────────────────
// What the requests below build and read, without network: the calendars of the home as importList shows them, a
// read object as apply_icloud_import's change, the item as the patch the write-back sends, the restore's check.
// Everything iCloud answers is input (the warning in AGENTS.md); docs/features/icloud-import.md is the contract and
// docs/integrations/icloud-caldav.md → "iPhone calendars in the app" lists the requests.

/** How long the import may take in one drain (§2): the first import's slices stop here and go on next run. A request
 *  started just before the end may run its own 15 s on top. */
export const IMPORT_BUDGET_MS = 30_000
/** A save's drain (it names its rows): the import gets this much, so the save's own rows are not held up by it. */
export const IMPORT_NAMED_BUDGET_MS = 8_000
/** A save's drain skips a calendar read this recently (the timer and the app's opening always read). */
export const IMPORT_FRESH_MS = 60_000
/** The most calendars read in one run (the picker allows 10, guarded by the database). */
export const IMPORT_MAX_CALENDARS = 10
/** Changed objects read in one run per calendar (the rest wait; the token moves only when all are in). */
export const IMPORT_SYNC_MAX = 120
/** Objects per calendar-multiget. */
export const IMPORT_MULTIGET_BATCH = 40
/** More linked removals than this from one calendar in one run are held (none applied, the token kept). */
export const IMPORT_MAX_REMOVED = 20
/** The first import brings in at most this many objects per calendar. */
export const IMPORT_FIRST_MAX_OBJECTS = 2000
/** A picked calendar not in the home's listing any more (§2). */
export const IMPORT_GONE = 'Gone from the iPhone'
/** A whole import run failed before any calendar was read (the home's listing, the picked calendars' read, an app
 *  fault, a refused password, iCloud's "wait"): kept on the account (228's icloud_credentials.import_run_problem) with
 *  this start, shown once on the card (`runProblem`), and cleared by the next run that gets that far (owner,
 *  12.12.2026: "the apple calendar is not syncing" — never silent). Before 228 it was on every picked calendar's
 *  `last_error` that had no problem of its own, so a run where each had one said nothing (review, 14.12.2026). */
export const IMPORT_RUN_FAILED = 'Last read failed'
/** "Last read failed 12.12.2026 01:20 — <reason>" on Oslo's clock; the reason is the app's own text (importProblemText). */
export function importRunFailedText(at: Date, why: string): string {
  const { day, time } = osloClock(at)
  const [y, m, d] = day.split('-')
  return `${IMPORT_RUN_FAILED} ${d}.${m}.${y} ${time} — ${importProblemText(why)}`.slice(0, 500)
}
export const isImportRunFailed = (text: string | null | undefined): text is string =>
  typeof text === 'string' && text.startsWith(`${IMPORT_RUN_FAILED} `)
/** A refused Apple password and iCloud's "wait" stop the whole run before or while the calendars are read: the import's
 *  card says so in the app's own words (review, 14.12.2026: before, only the Subscriptions card did). */
export const IMPORT_RUN_AUTH_TEXT = 'Apple did not accept the app-specific password — enter a new one in Settings → Subscriptions → Apple Calendar'
export const IMPORT_RUN_BUSY_TEXT = 'iCloud asked the app to wait (too many requests) — the next run tries again'
/** Why a whole run failed, as its line says it: the sign-in and the wait in the import's own words, else the step's. */
export function importRunReason(e: unknown): string {
  if (e instanceof ICloudError && e.code === 'auth') return IMPORT_RUN_AUTH_TEXT
  if (e instanceof ICloudError && e.code === 'busy') return IMPORT_RUN_BUSY_TEXT
  return importProblemText(stepFailureText(e))
}
/** D11: a change of an event with invitees waits for the owner's Send. */
export const IMPORT_WAITING_FOR_SEND = 'Waiting for your Send'
/** The 21st app delete in an hour (or the 61st in an Oslo day) and later ones: held until Send or Keep. */
export const IMPORT_HELD = 'Held back: more than 20 deletes in an hour or 60 in a day — Send or Keep in Settings → Calendar'
export const IMPORT_PICK_SIGN_IN_TEXT = 'For safety, picking an iPhone calendar needs a password sign-in in the last 10 minutes: confirm your password in the card, then pick it again'
export const IMPORT_SEND_SIGN_IN_TEXT = 'For safety, sending held deletes needs a password sign-in in the last 10 minutes: confirm your password in the card, then send them again'
/** A calendar's category (220's check) and the one an area calendar keeps (D4). */
export const IMPORT_CATEGORIES = ['daily', 'training', 'media', 'games', 'work', 'projects', 'football', 'other'] as const
export const AREA_IMPORT_CATEGORY: Record<AreaKey, typeof IMPORT_CATEGORIES[number]> = {
  training: 'training', work: 'work', personal: 'daily', media: 'media', football: 'football', games: 'games',
}

/** A problem as a calendar row keeps it (220's check: no address, no icloud.com, no file name; ≤ 500). */
export function importProblemText(text: string): string {
  return /https?:|icloud\.com|\.ics/i.test(text) ? 'iCloud answered in a way the app does not take — stopped' : text.slice(0, 500)
}

/** One calendar of the home as the picker lists it (PROPFIND Depth 1); `href` exactly as importCalendarUrl builds it. */
export interface ImportListed { href: string; name: string; color: string | null; shared: boolean; readOnly: boolean; sharedBy: string | null }

/**
 * The event calendars directly below the calendar home, from its PROPFIND (iCloud's answer: input). `shared` is a
 * calendar someone else shares with the account (CalendarServer's resourcetype `shared`; one the owner shares out is
 * `shared-owner` and counts as the owner's own). Any calendar is read-only unless its privileges name a write
 * (no privilege set = read-only: never guessed writable). `sharedBy`: the sharer's name (or address) from `invite`.
 */
export function importCalendarsOf(responses: DavResponse[], base: string, home: string): ImportListed[] {
  const out: ImportListed[] = []
  for (const r of responses) {
    const type = xmlText(r.props, 'resourcetype') ?? ''
    if (!/<(?:[\w-]+:)?calendar[\s/>]/.test(type)) continue
    const comps = compsOf(xmlText(r.props, 'supported-calendar-component-set'))
    if (comps.length && !comps.includes('VEVENT')) continue
    // The path iCloud named, on the stored home's own host (an answer from another iCloud server names the same path).
    let resolved: string
    try { resolved = new URL(new URL(r.href, base).pathname, home).toString() } catch { continue }
    const href = importCalendarUrl(resolved, home)
    if (!href || href !== resolved) continue
    const color = xmlText(r.props, 'calendar-color') ?? ''
    const shared = /<(?:[\w-]+:)?shared[\s/>]/.test(type)
    const privileges = xmlText(r.props, 'current-user-privilege-set')
    const writable = privileges !== null && /<(?:[\w-]+:)?(?:write|write-content|all)[\s/>]/.test(privileges)
    const organizer = xmlText(xmlText(r.props, 'invite') ?? '', 'organizer') ?? ''
    const sharer = importCleanText(xmlText(organizer, 'common-name') ?? '', 100, false)
      || importCleanText((xmlText(organizer, 'href') ?? '').replace(/^mailto:/i, ''), 100, false)
    out.push({
      href,
      name: importCleanText(xmlText(r.props, 'displayname') ?? '', 100, false) || 'Untitled',
      color: /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7).toUpperCase() : null,
      shared,
      // Any calendar the account can't write is read-only — a share, or one the account only subscribes to (guardian, 07.12.2026).
      readOnly: !writable,
      sharedBy: shared && sharer ? sharer : null,
    })
  }
  return out
}

/** Does the home's listing hold the home itself? Only then does a calendar missing from it count as gone. */
export function importListingNamesHome(responses: DavResponse[], base: string, home: string): boolean {
  const own = new URL(home).pathname
  return responses.some(r => { try { return new URL(r.href, base).pathname === own } catch { return false } })
}

/** An event's fields in apply_icloud_import's keys (§2): alerts left out when the app can't show them (the iPhone's
 *  stay), travel 'auto' or unknown left out (null reads as automatic), 'none' as 0. */
export function importFieldsOf(m: ImportedEvent): Record<string, unknown> {
  const out: Record<string, unknown> = {
    uid: m.uid, title: m.title, notes: m.notes, allDay: m.allDay, date: m.date, time: m.startTime, minutes: m.minutes,
    endDate: m.allDay ? m.endDate : null, timeZone: m.timeZone, showAs: m.showAs, place: m.place, url: m.url,
    invitees: m.invitees, lastModified: m.lastModified,
  }
  if (m.alerts !== null) out.alerts = m.alerts
  if (typeof m.travel === 'number') out.travel = m.travel
  else if (m.travel === 'none') out.travel = 0
  return out
}

/** A series' day lasts more than a day: the app's repeat can't hold it (220: 'several-days'). */
const importSeveralDays = (m: ImportedEvent) => (m.allDay ? !!m.endDate : (m.minutes ?? 0) > 1440)

/** The rule a series maps to, or why not (a mapped rule over several days is 'several-days'). */
export function importRuleOf(read: ImportedObject): { rule: ImportRule } | { unsupported: string } {
  if (!read.repeat) return { unsupported: 'other' }
  if ('unsupported' in read.repeat) return { unsupported: read.repeat.unsupported }
  return importSeveralDays(read.master) ? { unsupported: 'several-days' } : { rule: read.repeat.rule }
}

/** `op: 'series'` (§3): a repeating object seen — asked about, never an item by itself. */
export function importSeriesChange(read: ImportedObject, calendarId: string, href: string): Record<string, unknown> {
  return { op: 'series', calendarId, href, uid: read.uid, summary: read.master.title, ...importRuleOf(read) }
}

/** A series' days from `today` on: EXDATEs and cancelled days taken out, moved days as their own (§2, `days`). */
export function importDaysOf(ics: string, now: Date, today: string): { exdates: string[]; days: Record<string, unknown>[] } {
  const x = importExceptions(ics, now, today)
  if ('skip' in x) return { exdates: [], days: [] }
  return {
    exdates: x.exceptDays,
    days: x.moved.map(d => ({ recurrenceId: d.recurrenceDay, date: d.date, time: d.startTime, minutes: d.minutes, allDay: d.allDay, title: d.title, cancelled: false })),
  }
}

/** `op: 'plan'` (an accepted series changed) or the Accept answer: the master's fields, the rule (null when it no
 *  longer maps, with why), the days from today on, the object as read. */
export function importPlanChange(read: ImportedObject, ics: string, now: Date, today: string, op: { op: 'plan' } | { op: 'answer'; answer: 'accept' }): Record<string, unknown> {
  const r = importRuleOf(read)
  return { ...op, ...importFieldsOf(read.master), rule: 'rule' in r ? r.rule : null, ...('unsupported' in r ? { unsupported: r.unsupported } : {}), ...importDaysOf(ics, now, today), ics }
}

/** Is a NEW object one the import brings in (§2): it touches [from, to] — a one-off by its days, a series by its start
 *  and end. A linked one is always followed. */
export function importTouchesWindow(read: ImportedObject, from: string, to: string): boolean {
  const m = read.master
  if (m.date > to) return false
  if (read.kind === 'one-off') return (m.endDate ?? m.date) >= from
  const rule = read.repeat && 'rule' in read.repeat ? read.repeat.rule : null
  return !rule?.repeat_until || rule.repeat_until >= from
}

/** The rows an item's write-back reads (time_blocks / tasks / schedule_blocks columns). */
export interface ImportItemRow {
  title?: string | null; description?: string | null; notes?: string | null
  date?: string | null; start_time?: string | null; duration_minutes?: number | null; end_date?: string | null; time_zone?: string | null
  busy?: boolean | null; show_as?: string | null; place?: unknown; alerts?: unknown; url?: string | null; travel_minutes?: number | null
}

/** The item's time as the write-back sends it (§4): all day with its last day, or timed with its length and zone. */
export function importItemTime(row: ImportItemRow): ImportTimeInput | null {
  if (!row.date || !isIsoDay(row.date)) return null
  if (!row.start_time) return { allDay: true, date: row.date, endDate: row.end_date && isIsoDay(row.end_date) ? row.end_date : null }
  const minutes = Number(row.duration_minutes)
  return { allDay: false, date: row.date, startTime: row.start_time.slice(0, 5), minutes: Number.isInteger(minutes) && minutes > 0 ? minutes : 0, timeZone: itemTimeZone(row.time_zone) }
}

/**
 * The patch of the fields that changed, built from the item now (§4). `title` and `notes` come from the task (a
 * one-off) or the plan; place and travel always go together. A value the app can't write is left to the last guard.
 */
export function importPatchOf(fields: readonly ImportField[], row: ImportItemRow, title: string | null, notes: string | null): ImportPatch {
  const p: ImportPatch = {}
  const has = (f: ImportField) => fields.includes(f)
  if (has('title')) p.title = title ?? ''
  if (has('notes')) p.notes = notes
  if (has('time') || has('zone')) { const t = importItemTime(row); if (t) p.time = t }
  if (has('place') || has('travel')) {
    p.place = eventPlace(row.place)
    p.travel = row.travel_minutes == null ? null : row.travel_minutes
  }
  if (has('alerts')) p.alerts = Array.isArray(row.alerts) ? row.alerts as number[] : []
  if (has('url')) p.url = row.url ?? null
  if (has('show_as')) p.showAs = row.show_as === 'free' || row.show_as === 'busy' ? row.show_as : row.busy === false ? 'free' : 'busy'
  return p
}

/** The patch fields a queue row names, in IMPORT_FIELDS (delete, restore and except are handled on their own);
 *  place and travel always together. */
export function importPatchFields(names: readonly string[] | null | undefined): ImportField[] {
  const set = new Set((names ?? []).filter((f): f is ImportField => (IMPORT_FIELDS as readonly string[]).includes(f)))
  if (set.has('place') || set.has('travel')) { set.add('place'); set.add('travel') }
  return IMPORT_FIELDS.filter(f => set.has(f))
}

/**
 * Undo's restore (§4) PUTs the object as last read, unchanged. P2's importGuard needs a field or an added line, so the
 * restore has its own last check: the object parses with the import's allow-list parser (caps, structure, text), it
 * holds one UID — the event row's own, never the app's — and D11's rule as importGuard counts it — an object with an organizer or
 * invitees goes only with the owner's Send for exactly that many invitees. Throws IMPORT_GUARD.
 */
export function importRestoreGuard(ics: string, inviteesConfirmed: number, expectedUid: string): void {
  const o = parseIcsObject(ics)
  if ('skip' in o || !o.events.length) throw new Error(IMPORT_GUARD)
  const uids = new Set(o.events.map(e => importText(o, e, 'UID') ?? ''))
  const uid = [...uids][0]
  if (uids.size !== 1 || !uid || !IMPORT_UID_OK.test(uid) || isAppOwnUid(uid) || uid !== expectedUid) throw new Error(IMPORT_GUARD)
  const invited = o.events.reduce((n, e) => n + importInvitees(o, e).invitees + (e.props.has('ORGANIZER') ? 1 : 0), 0)
  const named = o.events.reduce((n, e) => n + importInvitees(o, e).invitees, 0)
  if (invited > 0 && inviteesConfirmed !== named) throw new Error(IMPORT_GUARD)
}

/** D11: the owner's Send names exactly the change waiting (invitees_ok_at = requested_at, as stored). */
export const importSendGiven = (row: { invitees_ok_at?: string | null; requested_at: string }) =>
  typeof row.invitees_ok_at === 'string' && row.invitees_ok_at === row.requested_at
// </icloud-import-pure>

// </icloud-pure>

interface Creds { email: string; password: string }

function basic(c: Creds): string {
  const bytes = new TextEncoder().encode(`${c.email}:${c.password}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `Basic ${btoa(bin)}`
}

/** One CalDAV request to iCloud. Redirects are followed by hand, iCloud hosts only (fetch drops the
 *  Authorization header across hosts, and an unchecked Location could carry it elsewhere). */
async function dav(c: Creds, method: string, url: string, body?: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string; url: string; etag: string | null; scheduleTag: string | null }> {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    if (!isICloudUrl(current)) throw new ICloudError('not_icloud', 'iCloud pointed to a place outside icloud.com — stopped')
    let res: Response
    try {
      res = await fetch(current, {
        method,
        redirect: 'manual',
        headers: {
          Authorization: basic(c),
          ...(body ? { 'Content-Type': method === 'PUT' ? 'text/calendar; charset=utf-8' : 'application/xml; charset=utf-8' } : {}),
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new ICloudError('unreachable', 'iCloud could not be reached')
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!loc) throw new ICloudError('redirect', `iCloud answered ${res.status} with nowhere to go`)
      let next: URL
      try { next = new URL(loc, current) } catch { throw new ICloudError('redirect', `iCloud answered ${res.status} with a place that is no address`) }
      // A write goes only to the exact place the app built: a redirect may move it to another iCloud server, never
      // to another path (security check, 30.10.2026). Reads may follow iCloud wherever it points.
      if (!READ_METHODS.has(method) && res.status !== 303 && next.pathname !== new URL(current).pathname) {
        throw new ICloudError('redirect', 'iCloud sent a write somewhere else — stopped')
      }
      current = next.toString()
      // A 303 means "read it with GET" — never re-send a write there.
      if (res.status === 303) { method = 'GET'; body = undefined }
      continue
    }
    if (res.status === 401) { await res.body?.cancel().catch(() => {}); throw new ICloudError('auth', 'Apple did not accept the Apple ID or app-specific password') }
    // iCloud's rate limit (503, Retry-After): this run stops; the timer tries again.
    if (res.status === 503) { await res.body?.cancel().catch(() => {}); throw new ICloudError('busy', 'iCloud asked the app to wait (too many requests) — tried again in a few minutes') }
    return { status: res.status, text: await readCapped(res).catch(noAnswer), url: current, etag: res.headers.get('etag'), scheduleTag: res.headers.get('schedule-tag') }
  }
  throw new ICloudError('redirect', 'iCloud redirected too many times')
}

/** An answer that fails after the request went out (cut off mid-way, the time limit) is iCloud not answering —
 *  never a fault in the app's own code (sendFailureText tells the two apart). */
function noAnswer(e: unknown): never {
  throw e instanceof ICloudError ? e : new ICloudError('unreachable', 'iCloud did not answer')
}

const READ_METHODS = new Set(['GET', 'PROPFIND', 'REPORT'])
/** The most of an answer the app reads (a whole calendar's change list fits many times over). */
const MAX_ANSWER_BYTES = 10 * 1024 * 1024

async function readCapped(res: Response): Promise<string> {
  const tooBig = () => new ICloudError('too_big', 'iCloud\'s answer was too large — stopped')
  if (Number(res.headers.get('content-length') ?? '0') > MAX_ANSWER_BYTES) { await res.body?.cancel(); throw tooBig() }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_ANSWER_BYTES) { await reader.cancel(); throw tooBig() }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return new TextDecoder().decode(all)
}

const XML = '<?xml version="1.0" encoding="utf-8"?>'
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"'

async function propfind(c: Creds, url: string, props: string, depth: '0' | '1') {
  const r = await dav(c, 'PROPFIND', url, `${XML}<d:propfind ${NS}><d:prop>${props}</d:prop></d:propfind>`, { Depth: depth })
  if (r.status !== 207) throw new ICloudError('propfind', `iCloud answered ${r.status} when asked for the calendars`)
  return { ...parseMultistatus(r.text), url: r.url }
}

/** Connect: the principal, then its calendar home (on the account's own pNN-caldav host). */
async function discover(c: Creds): Promise<{ principal: string; home: string }> {
  const a = await propfind(c, ICLOUD_ROOT, '<d:current-user-principal/>', '0')
  const href = xmlText(a.responses[0]?.props ?? '', 'href')
  if (!href) throw new ICloudError('discovery', 'iCloud did not say where the calendars are')
  const principal = new URL(href, a.url).toString()
  const b = await propfind(c, principal, '<c:calendar-home-set/>', '0')
  const homeHref = xmlText(b.responses[0]?.props ?? '', 'href')
  if (!homeHref) throw new ICloudError('discovery', 'iCloud did not give a calendar home')
  const home = new URL(homeHref, b.url).toString()
  if (!isICloudUrl(principal) || !isICloudUrl(home)) throw new ICloudError('not_icloud', 'iCloud pointed outside icloud.com — stopped')
  return { principal, home: home.endsWith('/') ? home : `${home}/` }
}

interface Step { step: string; ok: boolean; detail: string }

/** The test calendar: made by the app (MKCALENDAR), else one called "Lasci · Test" the owner made. */
async function ensureTestCalendar(c: Creds, home: string, stored: string | null, steps: Step[]): Promise<{ url: string; name: string } | null> {
  if (stored) {
    const r = await dav(c, 'PROPFIND', stored, `${XML}<d:propfind ${NS}><d:prop><d:displayname/></d:prop></d:propfind>`, { Depth: '0' })
    if (r.status === 207) {
      steps.push({ step: 'Test calendar', ok: true, detail: 'found from the last check' })
      return { url: stored, name: xmlText(parseMultistatus(r.text).responses[0]?.props ?? '', 'displayname') ?? TEST_NAME }
    }
  }
  const url = new URL(TEST_SLUG, home).toString()
  const mk = await dav(c, 'MKCALENDAR', url,
    `${XML}<c:mkcalendar ${NS}><d:set><d:prop><d:displayname>${TEST_NAME}</d:displayname><a:calendar-color>#7C3AEDFF</a:calendar-color>`
    + '<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>')
  if (mk.status === 201) {
    steps.push({ step: 'Make a calendar', ok: true, detail: `"${TEST_NAME}" made by the app, in purple` })
    return { url, name: TEST_NAME }
  }
  // 405 may mean "already there" — only when it really is our test calendar.
  if (mk.status === 405) {
    const there = await dav(c, 'PROPFIND', url, `${XML}<d:propfind ${NS}><d:prop><d:displayname/><d:resourcetype/></d:prop></d:propfind>`, { Depth: '0' })
    const props = there.status === 207 ? parseMultistatus(there.text).responses[0]?.props ?? '' : ''
    if (isTestCalendarName(xmlText(props, 'displayname')) && /calendar/.test(xmlText(props, 'resourcetype') ?? '')) {
      steps.push({ step: 'Make a calendar', ok: true, detail: `"${TEST_NAME}" was already there` })
      return { url, name: TEST_NAME }
    }
  }
  // iCloud's own refusal at the test calendar's fixed place (the same request made it, 201, on 29.10.2026): only this
  // test's calendar — the area calendars and the sync never use it, so the line says so (owner, 12.12.2026).
  steps.push({ step: 'Make a calendar', ok: false, detail: `iCloud refused it (${mk.status}). Only the check uses it.` })
  const list = await propfind(c, home, '<d:displayname/><d:resourcetype/>', '1')
  const found = list.responses.find(r => isTestCalendarName(xmlText(r.props, 'displayname')) && /calendar/.test(xmlText(r.props, 'resourcetype') ?? ''))
  if (!found) return null
  steps.push({ step: 'Test calendar', ok: true, detail: `found "${xmlText(found.props, 'displayname')}"` })
  return { url: new URL(found.href, list.url).toString(), name: xmlText(found.props, 'displayname') ?? TEST_NAME }
}

/** What iCloud has for these hrefs (calendar-multiget): href → the stored iCalendar. */
async function multiget(c: Creds, calendar: string, hrefs: string[]): Promise<Map<string, string>> {
  if (!hrefs.length) return new Map()
  const r = await dav(c, 'REPORT', calendar,
    `${XML}<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs.map(h => `<d:href>${escapeXml(h)}</d:href>`).join('')}</c:calendar-multiget>`,
    { Depth: '1' })
  if (r.status !== 207) throw new ICloudError('read', `iCloud answered ${r.status} when the events were read back`)
  const out = new Map<string, string>()
  for (const resp of parseMultistatus(r.text).responses) {
    const data = xmlText(resp.props, 'calendar-data')
    if (data) out.set(new URL(resp.href, r.url).pathname, data)
  }
  return out
}

async function syncToken(c: Creds, calendar: string): Promise<string | null> {
  try {
    const r = await propfind(c, calendar, '<d:sync-token/>', '0')
    return xmlText(r.responses[0]?.props ?? '', 'sync-token')
  } catch (e) {
    if (e instanceof ICloudError && e.code === 'auth') throw e
    return null
  }
}

/** Why there is no key: not set at all, or set to something that isn't 32 bytes in base64 (both read as no key). */
function keyProblem(): string {
  return Deno.env.get('ICLOUD_ENC_KEY')?.trim()
    ? 'ICLOUD_ENC_KEY is set, but it isn\'t a key the app can use — make one with "openssl rand -base64 32" and paste the whole line it prints (44 characters, ending in =) as the secret\'s value'
    : 'The key that seals the stored password (ICLOUD_ENC_KEY) is not set yet — make one with "openssl rand -base64 32" and set it in Supabase → Edge Functions → Secrets'
}

/** One area's calendar: the stored one gets its name and colour, else it is made at its fixed place (or found there). */
async function placeAreaCalendar(c: Creds, home: string, stored: string | null, key: AreaKey, area: CalendarArea): Promise<{ url: string; state: 'created' | 'updated' | 'found' }> {
  const props = calendarProps(area.name, area.color)
  const patch = async (url: string) => {
    const r = await dav(c, 'PROPPATCH', url, `${XML}<d:propertyupdate ${NS}><d:set><d:prop>${props}</d:prop></d:set></d:propertyupdate>`)
    if (r.status === 404) return 'gone' as const
    // 207 with each property's own status: the name must be among the accepted ones.
    if (r.status === 207 && /displayname/.test(parseMultistatus(r.text).responses[0]?.props ?? '')) return 'ok' as const
    throw new ICloudError('patch', `iCloud answered ${r.status} when "${area.name}" was updated`)
  }
  // Deleted on the iPhone: made again at its place below.
  if (stored && isICloudUrl(stored) && await patch(stored) === 'ok') return { url: stored, state: 'updated' }
  const url = new URL(areaSlug(key), home).toString()
  const mk = await dav(c, 'MKCALENDAR', url,
    `${XML}<c:mkcalendar ${NS}><d:set><d:prop>${props}<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`)
  if (mk.status === 201) return { url, state: 'created' }
  // Refused (405 is the standard answer for "already there"; iCloud's own answer is not confirmed): something may be
  // at the area's place already — taken only when it is a calendar (made by this app before, e.g. before a re-connect).
  const there = await dav(c, 'PROPFIND', url, `${XML}<d:propfind ${NS}><d:prop><d:resourcetype/></d:prop></d:propfind>`, { Depth: '0' })
  const type = there.status === 207 ? xmlText(parseMultistatus(there.text).responses[0]?.props ?? '', 'resourcetype') ?? '' : ''
  if (/<(?:[\w-]+:)?calendar[\s/>]/.test(type) && await patch(url) === 'ok') return { url, state: 'found' }
  throw new ICloudError('mkcalendar', `iCloud answered ${mk.status} when "${area.name}" was made`)
}

// ── Phase 2b: the app's events in Apple Calendar (the queue, icloud_outbox, 173) ──
const DRAIN_MAX_ROWS = 25
const DRAIN_MAX_MS = 20_000
/** A drain's lease: longer than a run, short enough that a crashed one never blocks for long. */
// As long as the function may run (150 s): a slow iCloud answer never lets a second drain start beside this one.
const DRAIN_LEASE_MS = 150_000

interface QueueRow {
  id: number; entity: 'slot' | 'plan' | 'workout'; entity_id: string; area: AreaKey | null; requested_at: string; attempts: number
  /** 220: an iPhone calendar's event — what the app changed on it (drainImport), the owner's Send (D11), a released hold. */
  import_fields?: string[] | null; invitees_ok_at?: string | null; held_released?: boolean | null
}
const QUEUE_COLS = 'id, entity, entity_id, area, requested_at, attempts, import_fields, invitees_ok_at, held_released'
type Db = SupabaseClient

/** When a row that failed `attempts` times is tried again (retryDelayMs). */
const retryAt = (attempts: number) => new Date(Date.now() + retryDelayMs(attempts)).toISOString()

/**
 * Puts one event at its own address; iCloud's new version (etag) when it gives one. With the version the app
 * last wrote, If-Match: a change made on the iPhone since (412) is never written over — it waits for step 2c.
 */
/** An event the owner shared on the iPhone (invitees): iCloud mails them in the owner's name when it is rewritten
 *  without them or removed, so the app never rewrites or removes one (security check, 30.10.2026). */
const INVITED = 'Has invitees in Apple Calendar — the app leaves it as it is there (a change would email them); change it on the iPhone'

/** The event as iCloud has it now, read before every write and remove (whatever the row stores — a stored version
 *  can be missing or stale): gone, or there with its version. Refused when it holds invitees, or when iCloud
 *  answered for another place than the one the app built. */
async function eventNow(c: Creds, url: string): Promise<{ gone: true } | { gone: false; etag: string | null }> {
  const r = await dav(c, 'GET', url)
  if (new URL(r.url).pathname !== new URL(url).pathname) throw new ICloudError('redirect', 'iCloud answered for another place — stopped')
  if (r.status === 404 || r.status === 410) return { gone: true }
  if (r.status !== 200) throw new ICloudError('read', `iCloud answered ${r.status} when an event was checked`)
  if (/^(ATTENDEE|ORGANIZER)[;:]/im.test(r.text)) throw new ICloudError('invited', INVITED)
  return { gone: false, etag: validEtag(r.etag) }
}

async function putEvent(c: Creds, url: string, ics: string, etag: string | null): Promise<string | null> {
  // The write goes only over the version just read (or the one the app knew, when it has one: a change on the iPhone
  // since is then refused, 412). One deleted in iCloud meanwhile (a calendar made anew, a removal the read-back held
  // back) is made again — never over anything (If-None-Match): its old version would be refused for ever.
  const now = await eventNow(c, url)
  const match = now.gone ? null : etag ?? now.etag
  const r = await dav(c, 'PUT', url, ics, now.gone ? { 'If-None-Match': '*' } : match ? { 'If-Match': match } : {})
  if (r.status === 412) throw new ICloudError('changed', 'Changed in Apple Calendar since the app wrote it — kept as it is there until changes from the iPhone come back (step 2c)')
  if (r.status !== 201 && r.status !== 204) throw new ICloudError('put', `iCloud answered ${r.status} when an event was written`)
  if (r.etag) return r.etag
  // No version in the answer: asked for, so the read-back can tell the app's own write from a change on the iPhone.
  try {
    return xmlText((await propfind(c, url, '<d:getetag/>', '0')).responses[0]?.props ?? '', 'getetag')
  } catch (e) {
    if (e instanceof ICloudError && e.code === 'auth') throw e
    return null
  }
}

/** The calendar an area's event must go to is missing (never made, or the account was connected again). */
const NO_AREA_CALENDAR = 'Make the area calendars first: Settings → Calendar → Create'

/** Removes the item's own event in an area calendar; gone already is fine. */
async function removeOwnEvent(c: Creds, entity: 'slot' | 'plan' | 'workout', id: string, area: string | null, areaCals: Record<string, { url?: string }>): Promise<void> {
  if (!area) return
  // A link is never cleared without a real DELETE: no calendar to delete from means the row waits.
  const url = ownEventUrl(entity, id, area, areaCals)
  if (!url) throw new ICloudError('calendars', NO_AREA_CALENDAR)
  const now = await eventNow(c, url)
  if (now.gone) return
  // Only the version just read goes: one changed since (412) waits for the read-back.
  const r = await dav(c, 'DELETE', url, undefined, now.etag ? { 'If-Match': now.etag } : {})
  if (r.status === 412) throw new ICloudError('changed', 'Changed in Apple Calendar just now — removed after the change comes back')
  if (r.status >= 300 && r.status !== 404 && r.status !== 410) throw new ICloudError('delete', `iCloud answered ${r.status} when an event was removed`)
}

type DrainResult = 'put' | 'kept' | 'removed' | 'none'

/** What the drain did with the save's own item, for its answer (the save's warning gives the item's own reason, and
 *  a retry only when one comes): in Apple Calendar, its copy kept for its replacement, removed, none (it doesn't go
 *  there), failed now, waiting (tried moments ago — its retry time), or not queued at all. */
type DrainItemStatus = 'sent' | 'kept' | 'removed' | 'none' | 'failed' | 'waiting' | 'not-queued'
interface DrainItemOutcome { status: DrainItemStatus; error?: string | null; retryAt?: string | null }
/** One named row's answer: which row (kind and id, as the save named it) and what happened to it. */
type DrainItemAnswer = DrainItemOutcome & DrainItem
/** A named row as read from the queue (its retry state, for itemRowMayGo and a "waiting" answer). */
type OwnRow = QueueRow & { next_try_at: string; last_error: string | null }
const ITEM_STATUS: Record<DrainResult, DrainItemStatus> = { put: 'sent', kept: 'kept', removed: 'removed', none: 'none' }

/**
 * One queued slot or plan, read live, through drainStep: its Apple copy is put (the new copy first, then an old
 * one in another area's calendar goes), kept
 * while the copy that replaces it doesn't exist yet, or removed. Returns what happened, for the count.
 */
async function drainOne(db: Db, c: Creds, userId: string, q: QueueRow, prefs: CalendarPrefs, areaCals: Record<string, { url?: string }>, today: string): Promise<DrainResult> {
  // Old copies to take away after the new one is in: the row's own, and the queue's (an Undo can bring a row back unlinked).
  const removeOld = async (entity: 'slot' | 'plan' | 'workout', id: string, keep: string | null, ...olds: (string | null)[]) => {
    for (const old of new Set(olds.filter((a): a is string => !!a && a !== keep))) await removeOwnEvent(c, entity, id, old, areaCals)
  }
  /** The link is written only while it still is what was read (another drain or a delete since: nothing is overwritten). */
  const link = async (table: 'time_blocks' | 'schedule_blocks', id: string, was: string | null, values: Record<string, unknown>) => {
    let u = db.from(table).update(values).eq('id', id).eq('user_id', userId)
    u = was === null ? u.is('icloud_area', null) : u.eq('icloud_area', was)
    const { data, error } = await u.select('id')
    if (error) throw new ICloudError('store', 'An event was written, but the app could not save where')
    return (data ?? []).length > 0
  }
  /** The area a row is linked to now (null when the row is gone). */
  const linkedArea = async (table: 'time_blocks' | 'schedule_blocks', id: string): Promise<string | null> => {
    const { data } = await db.from(table).select('icloud_area').eq('id', id).eq('user_id', userId).maybeSingle()
    return data?.icloud_area ?? null
  }
  if (q.entity === 'slot') {
    const { data: b, error } = await db.from('time_blocks')
      .select('id, date, start_time, duration_minutes, title, busy, notes, category, source_type, task_id, schedule_block_id, icloud_area, icloud_etag, time_zone, place, alerts, show_as, url, travel_minutes')
      .eq('id', q.entity_id).eq('user_id', userId).maybeSingle()
    if (error) throw new ICloudError('read', 'A slot could not be read')
    // An iPhone calendar's event (220) is never copied into an area calendar: its own write-back is drainImport.
    if (await isImportedItem(db, userId, 'slot', q.entity_id, b?.schedule_block_id ?? null)) return 'none'
    if (!b) {
      await removeOld('slot', q.entity_id, null, q.area)
      return q.area ? 'removed' : 'none'
    }
    let t: {
      status: string; closed_reason: string | null; description: string | null; google_target: string | null; domain: string | null
      source_type: string | null; project_id: string | null; hevy_routine_id: string | null; google_sync_enabled: boolean | null
      google_task_id: string | null
    } | null = null
    if (b.task_id) {
      const { data, error: te } = await db.from('tasks')
        .select('status, closed_reason, description, google_target, domain, source_type, project_id, hevy_routine_id, google_sync_enabled, google_task_id')
        .eq('id', b.task_id).eq('user_id', userId).maybeSingle()
      if (te) throw new ICloudError('read', 'A slot\'s task could not be read')
      t = data
    }
    const area = itemArea({ category: b.category, source_type: b.source_type, task_source_type: t?.source_type, domain: t?.domain, project_id: t?.project_id, hevy_routine_id: t?.hevy_routine_id })
    const conf = prefs.areas[area]
    // A slot with no task is on a calendar only where it is now (itemRules.presentGoogleTarget). A skipped day of a
    // repeat stays off it; Undo of the skip puts it back. A day marked missed (156: closed_reason 'missed') stays.
    const skippedDay = !!b.schedule_block_id && t?.status === 'cancelled' && !t.closed_reason
    const wanted = !skippedDay && wantsCalendar(t ? t.google_target : null, !!b.icloud_area)
    const step = drainStep({
      wanted, apple: onApple(conf), inApple: !!b.icloud_area,
      waitsForGoogleTask: !!t?.google_sync_enabled && !t.google_task_id,
    })
    if (step === 'put') {
      const url = ownEventUrl('slot', b.id, area, areaCals)
      if (!url) throw new ICloudError('calendars', NO_AREA_CALENDAR)
      // In the slot's own zone (183): itemTimeZone takes only a real zone name, else the home zone.
      const ev = slotEvent(b, { done: t?.status === 'done', taskNotes: t?.description, area: conf, look: prefs, timeZone: itemTimeZone(b.time_zone), appUrl: APP_URL, now: new Date() })
      if (ev) {
        const etag = await putEvent(c, url, ev.ics, b.icloud_area === area ? validEtag(b.icloud_etag) : null)
        if (!(await link('time_blocks', b.id, b.icloud_area, { icloud_area: area, icloud_etag: validEtag(etag) }))) {
          // Deleted while it was being written: the copy just made goes again — unless another run linked this very copy.
          if ((await linkedArea('time_blocks', b.id)) === area) return 'put'
          await removeOwnEvent(c, 'slot', b.id, area, areaCals)
          return 'removed'
        }
        await removeOld('slot', b.id, area, b.icloud_area, q.area)
        if (area === 'training' && !b.icloud_area && b.task_id) await requeueSessionWorkouts(db, userId, { taskId: b.task_id })
        return 'put'
      }
    }
    if (step === 'keep') {
      await removeOld('slot', b.id, b.icloud_area, q.area)
      return 'kept'
    }
    if (!b.icloud_area && !q.area) return 'none'
    await removeOld('slot', b.id, null, b.icloud_area, q.area)
    if (b.icloud_area) await link('time_blocks', b.id, b.icloud_area, { icloud_area: null, icloud_etag: null })
    if (b.icloud_area === 'training' && b.task_id) await requeueSessionWorkouts(db, userId, { taskId: b.task_id })
    return 'removed'
  }

  if (q.entity === 'workout') return drainWorkout(db, c, userId, q, prefs, areaCals, removeOld)
  if (await isImportedItem(db, userId, 'plan', q.entity_id, null)) return 'none'

  const { data: p, error } = await db.from('schedule_blocks')
    .select('id, title, start_time, end_time, busy, days_of_week, repeat_kind, repeat_interval, repeat_unit, repeat_dates, effective_from, except_dates, category, domain, google_target, notes, google_calendar_time_zone, icloud_area, icloud_etag, icloud_from, icloud_horizon, time_zone, place, alerts, show_as, url, travel_minutes, repeat_until, repeat_count')
    .eq('id', q.entity_id).eq('user_id', userId).maybeSingle()
  if (error) throw new ICloudError('read', 'A repeating plan could not be read')
  if (!p) {
    await removeOld('plan', q.entity_id, null, q.area)
    return q.area ? 'removed' : 'none'
  }
  const area = itemArea({ category: p.category, domain: p.domain })
  const conf = prefs.areas[area]
  const wanted = wantsCalendar(p.google_target, !!p.icloud_area)
  // A repeat moved to Google Tasks keeps its Apple series until today's day task is a Google Task (156: one per day).
  let waitsForGoogleTask = false
  if (!wanted && p.icloud_area) {
    const { data: day, error: de } = await db.from('tasks').select('google_sync_enabled, google_task_id')
      .eq('user_id', userId).eq('schedule_block_id', p.id).eq('occurrence_date', today).maybeSingle()
    if (de) throw new ICloudError('read', 'A repeat\'s day could not be read')
    waitsForGoogleTask = !!day?.google_sync_enabled && !day.google_task_id
  }
  const step = drainStep({ wanted, apple: onApple(conf), inApple: !!p.icloud_area, waitsForGoogleTask })
  if (step === 'put') {
    const url = ownEventUrl('plan', p.id, area, areaCals)
    if (!url) throw new ICloudError('calendars', NO_AREA_CALENDAR)
    // A series keeps its start once written (its past days stay on the calendar).
    const from = p.icloud_from ?? null
    const ev = planEvent({ ...p, icloud_from: from }, { area: conf, look: prefs, today, timeZone: planTimeZone(p), appUrl: APP_URL, now: new Date() })
    if (ev) {
      const etag = await putEvent(c, url, ev.ics, p.icloud_area === area ? validEtag(p.icloud_etag) : null)
      if (!(await link('schedule_blocks', p.id, p.icloud_area, { icloud_area: area, icloud_etag: validEtag(etag), icloud_from: from ?? ev.plan.from ?? today, icloud_horizon: ev.plan.horizon }))) {
        if ((await linkedArea('schedule_blocks', p.id)) === area) return 'put'
        await removeOwnEvent(c, 'plan', p.id, area, areaCals)
        return 'removed'
      }
      await removeOld('plan', p.id, area, p.icloud_area, q.area)
      if (area === 'training' && !p.icloud_area) await requeueSessionWorkouts(db, userId, { planId: p.id })
      return 'put'
    }
  }
  if (step === 'keep') {
    await removeOld('plan', p.id, p.icloud_area, q.area)
    return 'kept'
  }
  if (!p.icloud_area && !q.area) return 'none'
  await removeOld('plan', p.id, null, p.icloud_area, q.area)
  if (p.icloud_area) await link('schedule_blocks', p.id, p.icloud_area, { icloud_area: null, icloud_etag: null, icloud_from: null, icloud_horizon: null })
  if (p.icloud_area === 'training') await requeueSessionWorkouts(db, userId, { planId: p.id })
  return 'removed'
}

/** The account's Apple password, opened — and sealed now if it was stored before sealing (tried again next time if that fails). */
async function openCreds(db: Db, userId: string, row: { apple_id: string; app_password?: string | null }): Promise<Creds> {
  if (!row.app_password) throw new ICloudError('connect', 'Connect iCloud first')
  const key = await sealKey(Deno.env.get('ICLOUD_ENC_KEY'))
  const password = await openSecret(row.app_password, key, userId)
  if (password === null) {
    throw new ICloudError('sealed', key ? 'The stored password can\'t be opened with the current key — disconnect, then connect with a new app-specific password from account.apple.com' : keyProblem())
  }
  if (key && !isSealed(row.app_password)) {
    const { error } = await db.from('icloud_credentials').update({ app_password: await sealSecret(password, key, userId) }).eq('user_id', userId)
    if (error) console.error('icloud-calendar: reseal')
  }
  return { email: row.apple_id, password }
}

/** What iCloud has for these hrefs, with each event's version: path → { ics, etag }. */
async function multigetWithEtag(c: Creds, calendar: string, hrefs: string[]): Promise<Map<string, { ics: string; etag: string | null }>> {
  const out = new Map<string, { ics: string; etag: string | null }>()
  for (let i = 0; i < hrefs.length; i += READBACK_BATCH) {
    const part = hrefs.slice(i, i + READBACK_BATCH)
    const r = await dav(c, 'REPORT', calendar,
      `${XML}<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${part.map(h => `<d:href>${escapeXml(h)}</d:href>`).join('')}</c:calendar-multiget>`,
      { Depth: '1' })
    if (r.status !== 207) throw new ICloudError('read', `iCloud answered ${r.status} when changed events were read`)
    for (const resp of parseMultistatus(r.text).responses) {
      const data = xmlText(resp.props, 'calendar-data')
      if (data) out.set(new URL(resp.href, r.url).pathname, { ics: data, etag: xmlText(resp.props, 'getetag') })
    }
  }
  return out
}

/** Events read back in one run at most (the rest wait for the next run; the token moves only when all are in). */
const READBACK_MAX = 120
const READBACK_BATCH = 40
/** More of the app's own events removed in one report than this: none is applied (a mass delete, a slip on Apple's
 *  side or a stolen session) — the token stays and the next run says so again. */
const READBACK_MAX_REMOVED = 20
/** The read-back's share of a drain's time; past it nothing new starts and the token stays (the lease is 60 s). */
const READBACK_BUDGET_MS = 25_000
/** A save's drain skips a calendar read this recent (the app's opening and the timer always read). */
const READBACK_FRESH_MS = 60_000

type ReadBackCounts = { applied: number; ignored: number; failed: number; calendars: number }
interface SyncStateRow { area: AreaKey; sync_token: string | null; written_name: string | null; written_color: string | null; synced_at: string | null }

/**
 * Changes made in Apple Calendar since the last read, for one area calendar (2c): only the app's own events (the
 * file name the app makes AND the whole address it builds itself AND the uid inside), each applied by
 * apply_icloud_readback (which checks every value again). With no token yet, every event is read once: a change made
 * before 2c comes back too (a deletion is noticed only from a token on). The token moves only when every change was
 * handled. Runs inside the drain's lease, so nothing is written to iCloud meanwhile.
 */
async function readBackArea(db: Db, c: Creds, userId: string, area: AreaKey, calUrl: string, areaCals: Record<string, { url?: string }>,
  emoji: string, state: SyncStateRow | undefined, deadline: number, conf: CalendarArea, look: EventLook): Promise<ReadBackCounts & { problem: string | null }> {
  const counts: ReadBackCounts & { problem: string | null } = { applied: 0, ignored: 0, failed: 0, calendars: 1, problem: null }
  let stopped = false
  const own = (href: string) => {
    const o = ownEventOfHref(href)
    if (!o) return null
    return ownEventUrl(o.entity, o.id, area, areaCals) === new URL(href, calUrl).toString() ? o : null
  }
  let token = state?.sync_token ?? null
  let newToken: string | null = null
  let changed: { href: string; etag: string | null }[] = []
  let removed: string[] = []
  if (token) {
    const r = await dav(c, 'REPORT', calUrl,
      `${XML}<d:sync-collection ${NS}><d:sync-token>${escapeXml(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
      { Depth: '0' })
    if (r.status === 207) {
      const parsed = parseMultistatus(r.text)
      newToken = parsed.syncToken
      changed = parsed.responses.filter(x => x.status !== 404 && x.href.endsWith('.ics')).map(x => ({ href: x.href, etag: xmlText(x.props, 'getetag') }))
      removed = parsed.responses.filter(x => x.status === 404).map(x => x.href)
    } else if ([403, 409, 410, 412].includes(r.status)) {
      token = null // the token is no longer valid: every event is read again (no deletion inferred)
    } else {
      throw new ICloudError('read', `iCloud answered ${r.status} when changes were read`)
    }
  }
  if (!token) {
    // The token first, so nothing that changes while the events are listed is missed.
    newToken = await syncToken(c, calUrl)
    const list = await propfind(c, calUrl, '<d:getetag/>', '1')
    changed = list.responses.filter(x => x.href.endsWith('.ics')).map(x => ({ href: x.href, etag: xmlText(x.props, 'getetag') }))
  }

  // The app's own events whose version isn't the one the app wrote (or last read).
  const mine = changed.map(x => ({ ...x, own: own(x.href) })).filter(x => x.own)
  counts.ignored += changed.length - mine.length
  const known = new Map<string, string | null>()
  // Each item's zone (183): a change from the iPhone is read on the item's own clock, the zone its times are in.
  const zones = new Map<string, string>()
  // Each item's calendar fields (193), to tell what the iPhone changed from what the app wrote.
  const fieldRows = new Map<string, FieldsRow>()
  for (const [table, entity] of [['time_blocks', 'slot'], ['schedule_blocks', 'plan']] as const) {
    const ids = mine.filter(x => x.own!.entity === entity).map(x => x.own!.id)
    const cols = entity === 'plan' ? 'id, icloud_etag, time_zone, google_calendar_time_zone, alerts, url, travel_minutes, place'
      : 'id, icloud_etag, time_zone, alerts, url, travel_minutes, place'
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db.from(table).select(cols).eq('user_id', userId).eq('icloud_area', area).in('id', ids.slice(i, i + 200))
      if (error) throw new ICloudError('read', 'The items could not be read for the read-back')
      for (const row of (data ?? []) as unknown as ({ id: string; icloud_etag: string | null; time_zone?: string | null; google_calendar_time_zone?: string | null } & FieldsRow)[]) {
        known.set(`${entity}:${row.id}`, row.icloud_etag)
        zones.set(`${entity}:${row.id}`, entity === 'plan' ? planTimeZone(row) : itemTimeZone(row.time_zone))
        fieldRows.set(`${entity}:${row.id}`, { alerts: row.alerts, url: row.url, travel_minutes: row.travel_minutes, place: row.place })
      }
    }
  }
  const keyOf = (x: { own: { entity: string; id: string } | null }) => `${x.own!.entity}:${x.own!.id}`
  // Not linked to this calendar (another area now, or gone): not the app's to follow.
  counts.ignored += mine.filter(x => !known.has(keyOf(x))).length
  // The version the app wrote or last read: nothing new.
  const todo = mine.filter(x => known.has(keyOf(x)) && !(x.etag && known.get(keyOf(x)) === x.etag))
  const batch = todo.slice(0, READBACK_MAX)
  const today = osloClock(new Date()).day
  const apply = async (entity: 'slot' | 'plan', id: string, change: Record<string, unknown>, etag: string | null) => {
    if (Date.now() > deadline) { stopped = true; return }
    const { data, error } = await db.rpc('apply_icloud_readback', { p_user: userId, p_entity: entity, p_id: id, p_area: area, p_change: change, p_etag: etag })
    if (error) { counts.failed++; counts.problem ??= 'A change from Apple Calendar could not be saved in the app — tried again on the next read'; return }
    if (['unlinked', 'moved', 'renamed', 'days', 'changed'].includes(String(data))) counts.applied++
    // A session's event deleted on the iPhone: its workout gets its own event again (never none, never two).
    if (data === 'unlinked' && area === 'training') await requeueSessionWorkouts(db, userId, entity === 'plan' ? { planId: id } : { taskId: await slotTask(db, userId, id) })
    else if (data === 'ignored' || data === 'not_ours') counts.ignored++
  }
  if (batch.length) {
    const got = await multigetWithEtag(c, calUrl, batch.map(x => new URL(x.href, calUrl).pathname))
    for (const x of batch) {
      const o = x.own!
      const item = got.get(new URL(x.href, calUrl).pathname)
      const change = item ? readbackChangeOf(item.ics, o.entity, `lasci-${o.entity}-${o.id}@lasciviens.github.io`, emoji, zones.get(keyOf(x)) ?? OSLO) : null
      if (!item || !change) { counts.ignored++; continue }
      // Its calendar fields the iPhone changed (193): an all-day event's alerts are day offsets, a timed one's minutes.
      const uid = `lasci-${o.entity}-${o.id}@lasciviens.github.io`
      const timed = o.entity === 'slot' ? change.allDay !== true
        : !/VALUE=DATE[;:]/.test(allEventProps(item.ics).find(e => textOf(e.get('UID')?.[0]).trim() === uid && !e.has('RECURRENCE-ID'))?.get('DTSTART')?.[0] ?? '')
      Object.assign(change, fieldsChangeOf(item.ics, uid, fieldRows.get(keyOf(x)) ?? {}, conf, look, timed, APP_URL))
      // A series' days: only from today on, at most 31 (the database checks the same).
      if (Array.isArray(change.days)) change.days = (change.days as { originalDate?: string }[]).filter(d => (d.originalDate ?? '') >= today).slice(0, 31)
      // The app knew its own version and this isn't it: someone else's change, even with no LAST-MODIFIED stamp.
      const mine = known.get(keyOf(x))
      const now = item.etag ?? x.etag
      change.foreign = !!(mine && now && validEtag(mine) && mine !== now)
      await apply(o.entity, o.id, change, now)
    }
  }
  // Only events still linked to this calendar count: one the app removed itself (a delete, a move to another area)
  // is not the iPhone's, and counting it would hold every later run back.
  const removedOwn = await stillLinked(db, userId, area, removed.map(own).filter((o): o is { entity: 'slot' | 'plan'; id: string } => !!o))
  counts.ignored += removed.length - removedOwn.length
  if (removedOwn.length > READBACK_MAX_REMOVED) {
    // Never many at once: the token stays, nothing is let go, and it is said.
    counts.failed++
    counts.problem = `${removedOwn.length} of the app's events were removed from this calendar at once — none was applied; check Apple Calendar`
  } else {
    for (const o of removedOwn) await apply(o.entity, o.id, { deleted: true }, null)
  }
  // The token moves only when every change was handled (a later run takes the rest).
  if (!counts.failed && !stopped && todo.length <= READBACK_MAX && newToken) {
    await db.from('icloud_sync_state').upsert({ user_id: userId, area, sync_token: newToken, synced_at: new Date().toISOString(), last_error: null }, { onConflict: 'user_id,area' })
  }
  return counts
}

/** The removed events whose item still names this area calendar (in pages: an id list in the URL stays short). */
async function stillLinked(db: Db, userId: string, area: AreaKey, items: { entity: 'slot' | 'plan'; id: string }[]): Promise<{ entity: 'slot' | 'plan'; id: string }[]> {
  const out: { entity: 'slot' | 'plan'; id: string }[] = []
  for (const [entity, table] of [['slot', 'time_blocks'], ['plan', 'schedule_blocks']] as const) {
    const ids = items.filter(o => o.entity === entity).map(o => o.id)
    for (let at = 0; at < ids.length; at += 100) {
      const { data, error } = await db.from(table).select('id').eq('user_id', userId).eq('icloud_area', area).in('id', ids.slice(at, at + 100))
      if (error) throw new ICloudError('read', 'The app\'s events could not be checked')
      for (const r of data ?? []) out.push({ entity, id: r.id })
    }
  }
  return out
}

/** A calendar renamed or recoloured on the iPhone comes back into Settings → Calendar (only when it differs from what
 *  the app last wrote: a change made in the app, not yet written, is never undone). */
async function readBackCalendarLook(db: Db, c: Creds, userId: string, area: AreaKey, calUrl: string, state: SyncStateRow | undefined): Promise<boolean> {
  const look = await propfind(c, calUrl, '<d:displayname/><a:calendar-color/>', '0')
  const props = look.responses[0]?.props ?? ''
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  const name = (xmlText(props, 'displayname') ?? '').replace(/[\x00-\x1F\x7F]/g, '').trim()
  const color = (xmlText(props, 'calendar-color') ?? '').match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i)?.[1]
  const iName = name && name.length <= 60 ? name : null
  const iColor = color ? `#${color.toUpperCase()}` : null
  if (!state?.written_name && !state?.written_color) {
    // First look: what iCloud has now is the baseline (nothing in Settings changes).
    await db.from('icloud_sync_state').upsert({ user_id: userId, area, written_name: iName, written_color: iColor }, { onConflict: 'user_id,area' })
    return false
  }
  const newName = iName && iName !== state.written_name ? iName : null
  const newColor = iColor && iColor !== state.written_color ? iColor : null
  if (!newName && !newColor) return false
  // Only those two paths change (one update in the database): a save made in Settings meanwhile keeps everything else.
  const { data: changed, error } = await db.rpc('icloud_calendar_look', { p_user: userId, p_area: area, p_name: newName, p_color: newColor })
  if (error || changed !== true) return false
  await db.from('icloud_sync_state').upsert({ user_id: userId, area, written_name: iName, written_color: iColor }, { onConflict: 'user_id,area' })
  return true
}

/** The read-back for every area calendar that can hold the app's events, side by side; a calendar that fails is said
 *  once and the others go on. */
async function readBackAccount(db: Db, c: Creds, userId: string, prefs: CalendarPrefs, areaCals: Record<string, { url?: string }>,
  look: boolean): Promise<ReadBackCounts & { calendarsRenamed: number; problem: string | null }> {
  const total = { applied: 0, ignored: 0, failed: 0, calendars: 0, calendarsRenamed: 0, problem: null as string | null }
  const { data: states, error } = await db.from('icloud_sync_state').select('area, sync_token, written_name, written_color, synced_at').eq('user_id', userId)
  if (error) throw new ICloudError('read', /icloud_sync_state/.test(error.message) ? 'Changes from Apple Calendar need migration 176 — it runs with the next deploy' : 'The read-back state could not be read')
  const byArea = new Map((states ?? []).map(s => [s.area as AreaKey, s as SyncStateRow]))
  // An area in use, or one read before (an area turned off still holds the Apple copies made earlier). A plain drain
  // (a save) skips a calendar read in the last minute — it can't change the saved item.
  const areas = AREA_KEYS.filter(k => {
    const url = areaCals[k]?.url
    if (!url || !isICloudUrl(url)) return false
    const state = byArea.get(k)
    if (!onApple(prefs.areas[k]) && !state?.sync_token) return false
    return look || !state?.synced_at || Date.now() - Date.parse(state.synced_at) > READBACK_FRESH_MS
  })
  const deadline = Date.now() + READBACK_BUDGET_MS
  // Every area finishes (or fails) before the drain goes on or gives its lease back — never work left running.
  const settled = await Promise.allSettled(areas.map(async k => {
    const url = areaCals[k]!.url!
    try {
      const counts = await readBackArea(db, c, userId, k, url, areaCals, prefs.areas[k].emoji, byArea.get(k), deadline, prefs.areas[k], prefs)
      const renamed = look && Date.now() < deadline ? await readBackCalendarLook(db, c, userId, k, url, byArea.get(k)).catch(() => false) : false
      if (counts.problem) await db.from('icloud_sync_state').upsert({ user_id: userId, area: k, last_error: counts.problem }, { onConflict: 'user_id,area' })
      return { ...counts, renamed, problem: counts.problem ? `${prefs.areas[k].name}: ${counts.problem}` : null }
    } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
      const why = stepFailureText(e)
      await db.from('icloud_sync_state').upsert({ user_id: userId, area: k, last_error: why }, { onConflict: 'user_id,area' })
      return { applied: 0, ignored: 0, failed: 1, calendars: 1, renamed: false, problem: `${prefs.areas[k].name}: ${why}` }
    }
  }))
  const stop = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected')
  if (stop) throw stop.reason
  const results = settled.map(s => (s as PromiseFulfilledResult<ReadBackCounts & { renamed: boolean; problem: string | null }>).value)
  for (const r of results) {
    total.applied += r.applied; total.ignored += r.ignored; total.failed += r.failed; total.calendars += r.calendars
    if (r.renamed) total.calendarsRenamed++
    total.problem ??= r.problem
  }
  return total
}

// ── iPhone calendars in the app (07.12.2026, P3): the read-in, the write-back and the actions ───────────────────
// docs/features/icloud-import.md §2–§5; the requests: docs/integrations/icloud-caldav.md → "iPhone calendars in the
// app". Every address comes from the server-only import tables (220) and is built and compared exactly at the moment
// of use (importCalendarUrl, importObjectUrl, importEventUrl — never startsWith); nothing the browser or the assistant
// can write ever names one. Answers, notices, logs and row problems carry no address, UID or ETag.

interface ImportCalendarRow {
  id: string; href: string; name: string; color: string | null; category: string; picked: boolean; shared: boolean
  read_only: boolean; shared_by: string | null; sync_token: string | null; first_token: string | null; window_to: string | null
  last_read_at: string | null; skipped: Record<string, unknown> | null; held_removals: number | null; last_error: string | null
}
const IMPORT_CALENDAR_COLS = 'id, href, name, color, category, picked, shared, read_only, shared_by, sync_token, first_token, window_to, last_read_at, skipped, held_removals, last_error'

interface ImportEventRow {
  id: string; calendar_id: string; href: string; uid: string; etag: string | null; entity: 'slot' | 'plan'; entity_id: string
  task_id: string | null; invitees: number; state: string; last_ics: string | null; refresh: boolean
}
const IMPORT_EVENT_COLS = 'id, calendar_id, href, uid, etag, entity, entity_id, task_id, invitees, state, last_ics, refresh'

/** One calendar object as read: its address (importObjectUrl: exactly the calendar + one allowed file name), version and text. */
interface ImportRead { url: string; etag: string | null; ics: string }

export interface ImportTotals { calendars: number; applied: number; skipped: number; failed: number; held: number; problem: string | null }

/** One run of the import: the account, its home, the day and the window, the budget. */
interface ImportRun {
  db: Db; c: Creds; userId: string; home: string; now: Date; today: string; from: string; to: string; deadline: number
  stopped: boolean; totals: ImportTotals
  /** Objects already read in this run (calendar id + address): a series or a long event overlaps many slices. */
  seen: Set<string>
}

const UUID_TEXT = (v: unknown): string | null => (typeof v === 'string' && UUID_SHAPE.test(v) ? v.toLowerCase() : null)
const plusMs = (ms: number) => new Date(Date.now() + ms).toISOString()

/** One change into the app (apply_icloud_import re-checks every value); null when the database refused it (the token
 *  then stays, so the next run tries again). */
async function importApply(run: ImportRun, eventId: string | null, change: Record<string, unknown>, etag: string | null): Promise<Record<string, unknown> | null> {
  const { data, error } = await run.db.rpc('apply_icloud_import', { p_user: run.userId, p_event: eventId, p_change: change, p_etag: validEtag(etag) })
  if (error || !data || typeof data !== 'object') { run.totals.failed++; return null }
  return data as Record<string, unknown>
}

async function importCalendarUpdate(run: { db: Db; userId: string }, id: string, values: Record<string, unknown>): Promise<void> {
  const { error } = await run.db.from('icloud_import_calendars').update(values).eq('id', id).eq('user_id', run.userId)
  if (error) throw new ICloudError('store', 'An iPhone calendar\'s progress could not be saved — tried again next run')
}

/** The objects a calendar's answer holds (calendar-query or multiget): each address resolved against the calendar and
 *  kept only when it is exactly the calendar plus one allowed file name. */
function importObjectsOf(responses: DavResponse[], calUrl: string): ImportRead[] {
  const out: ImportRead[] = []
  for (const r of responses) {
    const ics = xmlText(r.props, 'calendar-data')
    if (!ics) continue
    let path: string
    try { path = new URL(r.href, calUrl).pathname } catch { continue }
    const url = importObjectUrl(path, calUrl)
    if (url) out.push({ url, etag: xmlText(r.props, 'getetag'), ics })
  }
  return out
}

/** The first import's (and the window move's) read: the objects as stored that touch [from, to) (no expand). */
async function importQuery(c: Creds, calUrl: string, from: string, to: string): Promise<ImportRead[]> {
  const r = await dav(c, 'REPORT', calUrl, importCalendarQuery(from, to), { Depth: '1' })
  if (r.status !== 207) throw new ICloudError('read', `iCloud answered ${r.status} when an iPhone calendar was read`)
  return importObjectsOf(parseMultistatus(r.text).responses, calUrl)
}

/** Objects by their addresses (calendar-multiget, 40 at a time). */
async function importMultiget(c: Creds, calUrl: string, urls: string[]): Promise<ImportRead[]> {
  const out: ImportRead[] = []
  for (let i = 0; i < urls.length; i += IMPORT_MULTIGET_BATCH) {
    const part = urls.slice(i, i + IMPORT_MULTIGET_BATCH).map(u => new URL(u).pathname)
    const r = await dav(c, 'REPORT', calUrl,
      `${XML}<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${part.map(h => `<d:href>${escapeXml(h)}</d:href>`).join('')}</c:calendar-multiget>`,
      { Depth: '1' })
    if (r.status !== 207) throw new ICloudError('read', `iCloud answered ${r.status} when changed iPhone events were read`)
    out.push(...importObjectsOf(parseMultistatus(r.text).responses, calUrl))
  }
  return out
}

/** What changed since the token (sync-collection): changed addresses with their versions, removed ones, the new token;
 *  'invalid' when iCloud no longer knows the token (never read as deletions). */
async function importSyncReport(c: Creds, calUrl: string, token: string):
  Promise<'invalid' | { changed: { url: string; etag: string | null }[]; removed: string[]; token: string | null }> {
  const r = await dav(c, 'REPORT', calUrl,
    `${XML}<d:sync-collection ${NS}><d:sync-token>${escapeXml(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
    { Depth: '0' })
  if ([403, 409, 410, 412].includes(r.status)) return 'invalid'
  if (r.status !== 207) throw new ICloudError('read', `iCloud answered ${r.status} when changes on the iPhone were read`)
  const parsed = parseMultistatus(r.text)
  const at = (href: string) => { try { return importObjectUrl(new URL(href, calUrl).pathname, calUrl) } catch { return null } }
  const changed: { url: string; etag: string | null }[] = []
  const removed: string[] = []
  for (const x of parsed.responses) {
    const url = at(x.href)
    if (!url) continue
    if (x.status === 404) removed.push(url)
    else changed.push({ url, etag: xmlText(x.props, 'getetag') })
  }
  const next = parsed.syncToken && /^[\x21-\x7E]{1,2048}$/.test(parsed.syncToken) ? parsed.syncToken : null
  return { changed, removed, token: next }
}

/** The linked event rows and the series rows at these addresses (in pages: an address list in the URL stays short). */
async function importRowsAt(run: ImportRun, urls: string[]): Promise<{ linked: Map<string, ImportEventRow>; series: Map<string, { id: string; state: string; calendar_id: string }> }> {
  const linked = new Map<string, ImportEventRow>()
  const series = new Map<string, { id: string; state: string; calendar_id: string }>()
  const all = [...new Set(urls)]
  for (let i = 0; i < all.length; i += 50) {
    const part = all.slice(i, i + 50)
    const { data: ev, error } = await run.db.from('icloud_import_events').select(IMPORT_EVENT_COLS)
      .eq('user_id', run.userId).eq('state', 'linked').in('href', part)
    if (error) throw new ICloudError('read', 'The iPhone events could not be read')
    for (const e of (ev ?? []) as ImportEventRow[]) linked.set(e.href, e)
    const { data: se, error: sError } = await run.db.from('icloud_import_series').select('id, href, state, calendar_id')
      .eq('user_id', run.userId).in('href', part)
    if (sError) throw new ICloudError('read', 'The repeating iPhone events could not be read')
    for (const s of se ?? []) series.set(s.href as string, { id: s.id as string, state: s.state as string, calendar_id: s.calendar_id as string })
  }
  return { linked, series }
}

/** What one run knows while it applies: the rows at the addresses read, the moves, the skip counts per calendar. */
interface ImportApplyCtx {
  linked: Map<string, ImportEventRow>
  series: Map<string, { id: string; state: string; calendar_id: string }>
  /** Linked rows removed in this run (any calendar), by UID: the same UID new elsewhere is a move. */
  moves: Map<string, ImportEventRow>
  movedIds: Set<string>
  skips: Map<string, Record<string, number>>
  /** A calendar-query's slice: a skip is counted only in the slice its event starts in (a series, a long event or a
   *  slice read again next run would count it again); null = count every skip (the incremental read). */
  countIn?: { from: string; to: string; first: boolean } | null
}

/** The day (yyyymmdd) the first VEVENT of a raw object starts on; null when none can be seen. Runs on objects the parser
 *  skipped (too big, hostile): only the capped head is looked at, with indexOf and one anchored match — never a regex that
 *  scans the whole object from every BEGIN:VEVENT (guardian review, 07.12.2026: 0.96 MB took 3.9 s). */
export function importStartDay(ics: string): string | null {
  const head = ics.slice(0, IMPORT_OBJECT_MAX_BYTES)
  const at = head.indexOf('BEGIN:VEVENT')
  if (at < 0) return null
  const d = head.indexOf('\nDTSTART', at)
  if (d < 0) return null
  return /^\nDTSTART[^:\r\n]{0,200}:(\d{8})/.exec(head.slice(d, d + 260))?.[1] ?? null
}

const countSkip = (ctx: ImportApplyCtx, calId: string, skip: string) => {
  const m = ctx.skips.get(calId) ?? {}
  m[skip] = (m[skip] ?? 0) + 1
  ctx.skips.set(calId, m)
}

/** A skip count as stored: the calendar's counts plus this run's (IMPORT_SKIPS keys only). */
function mergedSkips(stored: Record<string, unknown> | null, add: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of Object.keys(IMPORT_SKIPS)) {
    const n = (typeof stored?.[k] === 'number' ? stored[k] as number : 0) + (add?.[k] ?? 0)
    if (n > 0) out[k] = Math.min(n, 99_999)
  }
  return out
}

/**
 * One object read from a picked calendar into the app (§2): a skip is counted; a one-off is upserted; a series is asked
 * about, or — once accepted — followed (`plan`); the same UID removed elsewhere in this run is a move. A new object
 * outside the window is left out. Answers what happened ('stopped' when the budget ran out first).
 */
async function importObject(run: ImportRun, cal: ImportCalendarRow, obj: ImportRead, ctx: ImportApplyCtx): Promise<'applied' | 'skipped' | 'out' | 'failed' | 'stopped'> {
  if (Date.now() > run.deadline) { run.stopped = true; return 'stopped' }
  const read = readImportObject(obj.ics, run.now)
  if ('skip' in read) {
    const day = ctx.countIn ? importStartDay(obj.ics) : null
    const counted = !ctx.countIn || (day ? (day >= ctx.countIn.from && day < ctx.countIn.to) || (ctx.countIn.first && day < ctx.countIn.from) : ctx.countIn.first)
    if (counted) { countSkip(ctx, cal.id, read.skip); run.totals.skipped++ }
    return 'skipped'
  }
  const here = ctx.linked.get(obj.url)
  const mine = here && here.calendar_id === cal.id && here.uid === read.uid ? here : null
  if (!mine && !importTouchesWindow(read, run.from, run.to)) return 'out'
  let event: ImportEventRow | null = mine
  const moved = mine ? undefined : ctx.moves.get(read.uid)
  if (moved && !ctx.movedIds.has(moved.id)) {
    // The same UID removed from another calendar (or another address) in this run: the item follows it there.
    const r = await importApply(run, moved.id, { op: 'move', calendarId: cal.id, href: obj.url }, obj.etag)
    if (!r) return 'failed'
    if (r.result === 'moved') { ctx.movedIds.add(moved.id); event = { ...moved, calendar_id: cal.id, href: obj.url } }
  }
  if (read.kind === 'one-off') {
    const r = await importApply(run, event?.id ?? null, { op: 'upsert', calendarId: cal.id, href: obj.url, ...importFieldsOf(read.master), ics: obj.ics }, obj.etag)
    if (!r) return 'failed'
    // Found by its UID at another address of this calendar (iCloud renamed the file): followed at the new one.
    if (!event && typeof r.eventId === 'string' && ['changed', 'same', 'pending_delete'].includes(String(r.result))) {
      await importApply(run, r.eventId, { op: 'move', calendarId: cal.id, href: obj.url }, obj.etag)
    }
    if (r.result !== 'ignored' && r.result !== 'own' && r.result !== 'not_picked') run.totals.applied++
    return 'applied'
  }
  if (event?.entity === 'plan') return importPlanApplied(run, cal, event.id, read, obj)
  const r = await importApply(run, null, importSeriesChange(read, cal.id, obj.url), null)
  if (!r) return 'failed'
  if (r.result === 'accepted') {
    // Accepted already at another address of this calendar: followed at the new one.
    const { data } = await run.db.from('icloud_import_events').select('id').eq('user_id', run.userId).eq('calendar_id', cal.id)
      .eq('uid', read.uid).eq('entity', 'plan').eq('state', 'linked').maybeSingle()
    if (data?.id) {
      await importApply(run, data.id as string, { op: 'move', calendarId: cal.id, href: obj.url }, obj.etag)
      return importPlanApplied(run, cal, data.id as string, read, obj)
    }
  }
  if (r.result === 'new' || r.result === 'known') run.totals.applied++
  return 'applied'
}

/** An accepted series changed on the iPhone: followed (`plan`); a rule the app can no longer follow lets go with a notice. */
async function importPlanApplied(run: ImportRun, cal: ImportCalendarRow, eventId: string, read: ImportedObject, obj: ImportRead): Promise<'applied' | 'failed'> {
  const r = await importApply(run, eventId, { ...importPlanChange(read, obj.ics, run.now, run.today, { op: 'plan' }), calendarId: cal.id, href: obj.url }, obj.etag)
  if (!r) return 'failed'
  run.totals.applied++
  if (r.result === 'released' && r.why === 'rule_unsupported' && UUID_TEXT(r.seriesId)) {
    const { error } = await run.db.rpc('notify_icloud_import_changed', { p_user: run.userId, p_change: 'rule_unsupported', p_calendar: cal.id, p_series: r.seriesId })
    if (error) console.error(`icloud-calendar import: the let-go notice was not written (${error.code ?? 'error'})`)
  }
  return 'applied'
}

/** A picked calendar gone from the home (§2): un-picked (its items stay, hidden — D8), said, and a notice. */
async function importMarkGone(run: { db: Db; userId: string }, cal: ImportCalendarRow): Promise<void> {
  await importCalendarUpdate(run, cal.id, { picked: false, last_error: IMPORT_GONE })
  const { error } = await run.db.rpc('notify_icloud_import_changed', { p_user: run.userId, p_change: 'calendar_gone', p_calendar: cal.id, p_series: null })
  if (error) console.error(`icloud-calendar import: the calendar-gone notice was not written (${error.code ?? 'error'})`)
}

/** The props importList and the gone check ask the home for (CalendarServer's sharing props in their own namespace). */
const IMPORT_LIST_BODY = `${XML}<d:propfind ${NS} xmlns:cs="http://calendarserver.org/ns/"><d:prop><d:displayname/><a:calendar-color/><d:resourcetype/>`
  + '<c:supported-calendar-component-set/><d:current-user-privilege-set/><cs:invite/></d:prop></d:propfind>'

/** The home's calendars now; `trusted` only when the answer named the home itself and at least one calendar (then a
 *  picked calendar missing from it is gone — never inferred from an empty or partial answer). */
async function importHomeListing(c: Creds, home: string): Promise<{ listed: ImportListed[]; trusted: boolean }> {
  const r = await dav(c, 'PROPFIND', home, IMPORT_LIST_BODY, { Depth: '1' })
  if (r.status !== 207) throw new ICloudError('propfind', `iCloud answered ${r.status} when asked for the calendars`)
  const responses = parseMultistatus(r.text).responses
  const listed = importCalendarsOf(responses, home, home)
  return { listed, trusted: importListingNamesHome(responses, home, home) && listed.length > 0 }
}

/**
 * The incremental read of these calendars (§2): sync-collection from each one's token (at most 120 objects to read),
 * calendar-multiget, then — all calendars' changes collected first — moves and new objects before removals. More than
 * 20 linked removals from one calendar are held (none applied, the token kept) unless the owner answered: 'send'
 * applies them, 'keep' lets each item go and stay. The token moves only when everything in the answer was handled.
 * Answers the calendars whose token iCloud no longer knows (their first import starts again), the removals handled and
 * the app rows exactly those removals deleted (each event's slot or plan and its task: heldRelease's Undo takes back
 * only these — guardian review, 08.12.2026).
 */
async function importIncremental(run: ImportRun, cals: ImportCalendarRow[], mode: 'normal' | 'send' | 'keep'): Promise<{ restart: ImportCalendarRow[]; removals: number; deleted: string[] }> {
  const restart: ImportCalendarRow[] = []
  const reports: { cal: ImportCalendarRow; changed: { url: string; etag: string | null }[]; removed: string[]; token: string | null; failed: boolean }[] = []
  for (const cal of cals) {
    if (Date.now() > run.deadline) { run.stopped = true; break }
    try {
      const rep = await importSyncReport(run.c, cal.href, cal.sync_token as string)
      if (rep === 'invalid') {
        // iCloud forgot the token: the first import goes again over the window (no deletion is inferred).
        await importCalendarUpdate(run, cal.id, { sync_token: null, first_token: null, window_to: null })
        restart.push({ ...cal, sync_token: null, first_token: null, window_to: null })
        continue
      }
      reports.push({ cal, ...rep, failed: false })
    } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
      await importCalendarProblem(run, cal, e)
    }
  }
  if (!reports.length) return { restart, removals: 0, deleted: [] }

  // Events the owner's Don't send or Keep asked to read again (refresh), with this run's changes.
  const { data: fresh, error: freshError } = await run.db.from('icloud_import_events').select('href, calendar_id')
    .eq('user_id', run.userId).eq('state', 'linked').eq('refresh', true).in('calendar_id', reports.map(r => r.cal.id)).limit(200)
  if (freshError) throw new ICloudError('read', 'The iPhone events could not be read')
  const refreshOf = (cal: ImportCalendarRow) => (fresh ?? []).filter(f => f.calendar_id === cal.id).map(f => f.href as string).filter(h => importObjectUrl(h, cal.href) === h)
  const ctxRows = await importRowsAt(run, reports.flatMap(r => [...r.changed.map(x => x.url), ...r.removed, ...refreshOf(r.cal)]))
  const ctx: ImportApplyCtx = { ...ctxRows, moves: new Map(), movedIds: new Set(), skips: new Map() }
  for (const r of reports) {
    for (const url of r.removed) {
      const row = ctx.linked.get(url)
      if (row && row.calendar_id === r.cal.id) ctx.moves.set(row.uid, row)
    }
  }

  // Read: what isn't the version the app already has (the app's own write, an earlier run), at most 120 a calendar.
  const toApply: { cal: ImportCalendarRow; objects: ImportRead[] }[] = []
  for (const r of reports) {
    const known = (x: { url: string; etag: string | null }) => { const row = ctx.linked.get(x.url); return !!row && !!x.etag && row.etag === x.etag && !row.refresh }
    const want = [...new Set([...r.changed.filter(x => !known(x)).map(x => x.url), ...refreshOf(r.cal)])]
    if (want.length > IMPORT_SYNC_MAX) r.failed = true // the rest next run; the token stays
    try {
      toApply.push({ cal: r.cal, objects: want.length ? await importMultiget(run.c, r.cal.href, want.slice(0, IMPORT_SYNC_MAX)) : [] })
    } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
      r.failed = true
      await importCalendarProblem(run, r.cal, e)
      toApply.push({ cal: r.cal, objects: [] })
    }
  }
  // Moves and new objects first, then removals.
  for (const { cal, objects } of toApply) {
    const r = reports.find(x => x.cal.id === cal.id)!
    for (const obj of objects) {
      const out = await importObject(run, cal, obj, ctx)
      if (out === 'failed') r.failed = true
      if (out === 'stopped') break
    }
  }
  let removals = 0
  const deleted: string[] = []
  for (const r of reports) {
    const linkedGone = r.removed.map(u => ctx.linked.get(u)).filter((row): row is ImportEventRow => !!row && row.calendar_id === r.cal.id && !ctx.movedIds.has(row.id))
    let held = false
    if (linkedGone.length > IMPORT_MAX_REMOVED && mode === 'normal') {
      // Never many at once (176's rule): none applied, the token kept, the owner asked (Send / Keep).
      held = true
      run.totals.held += linkedGone.length
      if (r.cal.held_removals !== linkedGone.length) await importCalendarUpdate(run, r.cal.id, { held_removals: Math.min(linkedGone.length, 99_999) })
      const { error } = await run.db.rpc('notify_icloud_held', { p_user: run.userId, p_calendar: r.cal.id, p_count: Math.min(linkedGone.length, 99_999) })
      if (error) console.error(`icloud-calendar import: the held notice was not written (${error.code ?? 'error'})`)
    } else {
      for (const row of linkedGone) {
        if (Date.now() > run.deadline) { run.stopped = true; break }
        if (mode === 'keep') {
          // Keep: the item stays as it is and no longer follows the event.
          const { error } = await run.db.from('icloud_import_events').update({ state: 'released', deleted_at: new Date().toISOString(), deleted_by: 'iphone' })
            .eq('id', row.id).eq('user_id', run.userId).eq('state', 'linked')
          if (error) { r.failed = true; run.totals.failed++; continue }
          removals++
          continue
        }
        const out = await importApply(run, row.id, { op: 'deleted' }, null)
        if (!out) { r.failed = true; continue }
        // 'released' (a past event) keeps its item: only a real delete is named.
        if (out.result === 'deleted') deleted.push(row.entity_id, ...(row.task_id ? [row.task_id] : []))
        removals++
        run.totals.applied++
      }
    }
    // A repeating object never accepted, gone from the iPhone: its question goes (221 archives the notice).
    for (const url of r.removed) {
      const s = ctx.series.get(url)
      if (s && s.calendar_id === r.cal.id && s.state !== 'accepted') await run.db.from('icloud_import_series').delete().eq('id', s.id).eq('user_id', run.userId)
    }
    const done = !r.failed && !run.stopped && !held && !!r.token
    const values: Record<string, unknown> = { last_read_at: new Date().toISOString(), skipped: mergedSkips(r.cal.skipped, ctx.skips.get(r.cal.id)) }
    if (done) {
      values.sync_token = r.token
      values.last_error = null
      if (r.cal.held_removals !== null) values.held_removals = null
    }
    await importCalendarUpdate(run, r.cal.id, values)
    if (done && r.cal.held_removals !== null && mode === 'normal') {
      // The hold ended by itself (the removals came back): its notice is settled.
      await run.db.rpc('notify_icloud_held_settle', { p_user: run.userId, p_calendar: r.cal.id })
    }
  }
  return { restart, removals, deleted }
}

/** A calendar's read failed (not the sign-in, not iCloud's rate limit): said on its row, the others go on. */
async function importCalendarProblem(run: ImportRun, cal: ImportCalendarRow, e: unknown): Promise<void> {
  run.totals.failed++
  const why = importProblemText(stepFailureText(e))
  run.totals.problem ??= `${cal.name}: ${why}`
  if (!(e instanceof ICloudError)) console.error(`icloud-calendar import: app fault ${faultFrames(e)}`)
  await run.db.from('icloud_import_calendars').update({ last_error: why, last_read_at: new Date().toISOString() }).eq('id', cal.id).eq('user_id', run.userId)
}

/** How many objects a calendar already brought in (items and repeating questions) — the first import's cap. */
async function importSeenCount(run: ImportRun, calId: string): Promise<number> {
  const [a, b] = await Promise.all([
    run.db.from('icloud_import_events').select('id', { count: 'exact', head: true }).eq('user_id', run.userId).eq('calendar_id', calId),
    run.db.from('icloud_import_series').select('id', { count: 'exact', head: true }).eq('user_id', run.userId).eq('calendar_id', calId),
  ])
  if (a.error || b.error) throw new ICloudError('read', 'The iPhone events could not be counted')
  return (a.count ?? 0) + (b.count ?? 0)
}

/**
 * Objects of a calendar-query (a first import's slice, the daily window move) into the app: each address once; one the
 * app already has in this version, or a repeating object already asked about, is not applied again. Answers whether
 * every object was handled (false: a failure, the budget, or the cap — the slice is read again next run).
 */
async function importQueried(run: ImportRun, cal: ImportCalendarRow, objects: ImportRead[], seen: { n: number; capped: boolean },
  slice: { from: string; to: string; first: boolean }): Promise<boolean> {
  const rows = await importRowsAt(run, objects.map(o => o.url))
  const ctx: ImportApplyCtx = { ...rows, moves: new Map(), movedIds: new Set(), skips: new Map(),
    countIn: { from: slice.from.replace(/-/g, ''), to: slice.to.replace(/-/g, ''), first: slice.first } }
  let ok = true
  const done = new Set<string>()
  for (const obj of objects) {
    if (done.has(obj.url) || run.seen.has(`${cal.id} ${obj.url}`)) continue
    done.add(obj.url)
    run.seen.add(`${cal.id} ${obj.url}`)
    const row = rows.linked.get(obj.url)
    if (row && obj.etag && row.etag === obj.etag && !row.refresh) continue
    const s = rows.series.get(obj.url)
    if (!row && s && s.calendar_id === cal.id) continue
    if (!row && seen.n >= IMPORT_FIRST_MAX_OBJECTS) { seen.capped = true; continue }
    const out = await importObject(run, cal, obj, ctx)
    if (out === 'stopped') return false
    if (out === 'failed') ok = false
    if (out === 'applied' && !row) seen.n++
  }
  cal.skipped = mergedSkips(cal.skipped, ctx.skips.get(cal.id))
  return ok
}

/**
 * The first import of a calendar (§2): the token first (first_token, so nothing changed meanwhile is missed), then
 * calendar-query one month slice at a time over 6 months back to a year ahead, window_to = each finished slice's end
 * (a run out of budget goes on from there). After the last slice: sync_token = first_token, window_to = today + 365.
 * At most 2,000 objects (the rest is said on the calendar's row).
 */
async function importFirst(run: ImportRun, cal: ImportCalendarRow): Promise<void> {
  let firstToken = cal.first_token
  let windowTo = cal.window_to
  if (!firstToken) {
    firstToken = await syncToken(run.c, cal.href)
    if (!firstToken || !/^[\x21-\x7E]{1,2048}$/.test(firstToken)) throw new ICloudError('token', 'iCloud gave no sync token for this calendar — tried again next run')
    windowTo = null
    cal.skipped = {}
    await importCalendarUpdate(run, cal.id, { first_token: firstToken, window_to: null, skipped: {}, last_error: null })
  }
  const slices = importSlices(windowTo && windowTo > run.from ? windowTo : run.from, addDaysIso(run.today, IMPORT_AHEAD_DAYS))
  const seen = { n: await importSeenCount(run, cal.id), capped: false }
  for (const slice of slices) {
    if (Date.now() > run.deadline) { run.stopped = true; return }
    const objects = await importQuery(run.c, cal.href, slice.from, slice.to)
    const ok = await importQueried(run, cal, objects, seen, { ...slice, first: slice.from <= run.from })
    if (!ok || run.stopped) {
      await importCalendarUpdate(run, cal.id, { skipped: cal.skipped ?? {}, last_read_at: new Date().toISOString() })
      return
    }
    await importCalendarUpdate(run, cal.id, { window_to: slice.to, skipped: cal.skipped ?? {}, last_read_at: new Date().toISOString() })
    if (seen.capped) break
  }
  await importCalendarUpdate(run, cal.id, {
    sync_token: firstToken, first_token: null, window_to: addDaysIso(run.today, IMPORT_AHEAD_DAYS), last_read_at: new Date().toISOString(),
    last_error: seen.capped ? `More than ${IMPORT_FIRST_MAX_OBJECTS} events: the first ${IMPORT_FIRST_MAX_OBJECTS} came in` : null,
  })
}

/** The window moves daily (D2): the days that came into reach (window_to up to today + 365) are read once. */
async function importWindowMove(run: ImportRun, cal: ImportCalendarRow): Promise<void> {
  const to = addDaysIso(run.today, IMPORT_AHEAD_DAYS)
  if (cal.window_to && cal.window_to >= to) return
  if (Date.now() > run.deadline) { run.stopped = true; return }
  const from = cal.window_to && cal.window_to > run.from ? cal.window_to : run.today
  const objects = from < to ? await importQuery(run.c, cal.href, from, to) : []
  const ok = await importQueried(run, cal, objects, { n: 0, capped: false }, { from, to, first: false })
  if (ok && !run.stopped) await importCalendarUpdate(run, cal.id, { window_to: to, skipped: cal.skipped ?? {} })
}

/**
 * The account's picked calendars into the app (§2) — inside the drain's lease, after the read-back of the app's own
 * events, with its own budget. The timer and the app's opening (`look`) read every picked calendar and check the home
 * for calendars gone; a save's drain reads only those last read over a minute ago. Incremental reads first, then
 * first imports (6 months back, a year ahead, a slice at a time), then the daily window move.
 */
async function importAccount(db: Db, c: Creds, userId: string, home: string | null, opts: { look: boolean; budgetMs: number }): Promise<ImportTotals> {
  const totals: ImportTotals = { calendars: 0, applied: 0, skipped: 0, failed: 0, held: 0, problem: null }
  if (!isImportICloudUrl(home) || !home.endsWith('/')) return totals
  const { data, error } = await db.from('icloud_import_calendars').select(IMPORT_CALENDAR_COLS)
    .eq('user_id', userId).eq('picked', true).order('created_at').limit(IMPORT_MAX_CALENDARS)
  if (error) {
    if (/icloud_import_calendars/.test(error.message)) return totals // before migration 220: nothing to read
    throw new ICloudError('read', 'The iPhone calendars could not be read')
  }
  let cals = (data ?? []) as ImportCalendarRow[]
  // Nothing picked: no run to fail, so no run's problem stays.
  if (!cals.length) { await setImportRunProblem(db, userId, null); return totals }
  const now = new Date()
  const today = osloClock(now).day
  const run: ImportRun = { db, c, userId, home, now, today, from: importWindow(today).from, to: addDaysIso(today, IMPORT_AHEAD_DAYS),
    deadline: Date.now() + opts.budgetMs, stopped: false, totals, seen: new Set() }
  if (opts.look) {
    const { listed, trusted } = await importHomeListing(c, home)
    if (trusted) {
      const present = new Set(listed.map(l => l.href))
      for (const cal of cals.filter(x => !present.has(x.href))) await importMarkGone(run, cal)
      cals = cals.filter(x => present.has(x.href))
    }
  }
  // This run got as far as the calendars: an earlier run's whole failure is over (a calendar's own problem stays). The
  // calendars' own "Last read failed" lines are a run's from before 228, cleared the same way.
  await setImportRunProblem(db, userId, null)
  if (cals.some(x => isImportRunFailed(x.last_error))) {
    await db.from('icloud_import_calendars').update({ last_error: null }).eq('user_id', userId).eq('picked', true).like('last_error', `${IMPORT_RUN_FAILED} %`)
    for (const x of cals) if (isImportRunFailed(x.last_error)) x.last_error = null
  }
  // Each calendar's address, checked again at the moment of use: exactly the stored home plus one segment.
  const usable: ImportCalendarRow[] = []
  for (const cal of cals) {
    if (importCalendarUrl(cal.href, home) === cal.href) usable.push(cal)
    else await importCalendarProblem(run, cal, new ICloudError('address', 'This calendar\'s place is not one the app takes — not read'))
  }
  const due = usable.filter(cal => opts.look || !cal.last_read_at || Date.now() - Date.parse(cal.last_read_at) > IMPORT_FRESH_MS)
  totals.calendars = due.length
  const { restart } = await importIncremental(run, due.filter(x => x.sync_token), 'normal')
  for (const cal of [...restart, ...due.filter(x => !x.sync_token)]) {
    if (run.stopped || Date.now() > run.deadline) break
    try { await importFirst(run, cal) } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
      await importCalendarProblem(run, cal, e)
    }
  }
  for (const cal of due.filter(x => x.sync_token && !restart.some(r => r.id === x.id))) {
    if (run.stopped || Date.now() > run.deadline) break
    try { await importWindowMove(run, cal) } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
      await importCalendarProblem(run, cal, e)
    }
  }
  return totals
}

// ── The write-back of an iPhone event (§4: drainImport) ─────────────────────────────────────────────────────

type ImportQueueRow = QueueRow & { import_fields?: string[] | null; invitees_ok_at?: string | null; held_released?: boolean | null }
type ImportDrainOutcome = { result: DrainResult } | { wait: string; nextTryAt: string } | { held: true }

/** Which iPhone event a queue row is: a one-off's own row, a plan's, or a day of an accepted series (the day split off
 *  by an iPhone override, or a slot of the series' plan) with its day. Server-only rows, the account's own. */
async function importTargetOfRow(db: Db, userId: string, q: ImportQueueRow, restore: boolean):
  Promise<{ event: ImportEventRow; calendar: ImportCalendarRow; day: string | null } | null> {
  const fail = () => new ICloudError('read', 'An iPhone event could not be read')
  const byEntity = async (entity: 'slot' | 'plan', id: string) => {
    let qq = db.from('icloud_import_events').select(IMPORT_EVENT_COLS).eq('user_id', userId).eq('entity', entity).eq('entity_id', id)
    qq = restore ? qq.eq('state', 'deleted') : qq.eq('state', 'linked')
    const { data, error } = await qq.maybeSingle()
    if (error) throw fail()
    return data as ImportEventRow | null
  }
  let event = await byEntity(q.entity === 'plan' ? 'plan' : 'slot', q.entity_id)
  let day: string | null = null
  if (!event && q.entity === 'slot' && !restore) {
    const { data: d, error } = await db.from('icloud_import_days').select('event_id, recurrence_id').eq('user_id', userId).eq('slot_id', q.entity_id).limit(1)
    if (error) throw fail()
    if (d?.length) {
      const { data: e, error: ee } = await db.from('icloud_import_events').select(IMPORT_EVENT_COLS).eq('user_id', userId).eq('id', d[0].event_id).eq('state', 'linked').maybeSingle()
      if (ee) throw fail()
      event = e as ImportEventRow | null
      day = d[0].recurrence_id as string
    } else {
      const { data: b, error: be } = await db.from('time_blocks').select('schedule_block_id, occurrence_date').eq('user_id', userId).eq('id', q.entity_id).maybeSingle()
      if (be) throw fail()
      if (b?.schedule_block_id && isIsoDay(b.occurrence_date)) {
        event = await byEntity('plan', b.schedule_block_id as string)
        day = b.occurrence_date as string
        // The slot's plan and day are browser-writable: the override goes only on a day the accepted series' rule has
        // (its except_dates aside — 142 puts a split-off day there), never on a day a row merely names (guardian, 07.12.2026).
        if (event) {
          const { data: p, error: pe } = await db.from('schedule_blocks')
            .select('days_of_week, repeat_kind, repeat_interval, repeat_unit, repeat_dates, effective_from, repeat_until, repeat_count')
            .eq('user_id', userId).eq('id', event.entity_id).maybeSingle()
          if (pe) throw fail()
          if (!p || !occursOn({ ...(p as unknown as RepeatRule), except_dates: [] }, day)) return null
        }
      }
    }
  }
  if (!event || (day !== null && event.entity !== 'plan')) return null
  const { data: cal, error } = await db.from('icloud_import_calendars').select(IMPORT_CALENDAR_COLS).eq('user_id', userId).eq('id', event.calendar_id).maybeSingle()
  if (error) throw fail()
  return cal ? { event, calendar: cal as ImportCalendarRow, day } : null
}

/**
 * D11, read again right before a write goes out: the queue row as it is NOW must still be the change the owner's Send
 * named (same requested_at, same invitees_ok_at). A change merged into the row after the drain read it (requested_at
 * moved on) is never sent under the earlier change's Send (guardian review, 07.12.2026).
 */
async function importSendStill(db: Db, userId: string, q: ImportQueueRow): Promise<boolean> {
  const { data, error } = await db.from('icloud_outbox').select('requested_at, invitees_ok_at')
    .eq('id', q.id).eq('user_id', userId).maybeSingle()
  if (error) throw new ICloudError('queue', 'The queue could not be read')
  return !!data && data.requested_at === q.requested_at && data.invitees_ok_at === q.invitees_ok_at && importSendGiven(data as { requested_at: string; invitees_ok_at: string | null })
}

/** The event as iCloud has it now, read before every write: gone, or its text and version. Refused when iCloud answered
 *  for another place than the one built. */
async function importObjectNow(c: Creds, url: string): Promise<{ gone: true } | { gone: false; ics: string; etag: string | null }> {
  const r = await dav(c, 'GET', url)
  if (new URL(r.url).pathname !== new URL(url).pathname) throw new ICloudError('redirect', 'iCloud answered for another place — stopped')
  if (r.status === 404 || r.status === 410) return { gone: true }
  if (r.status !== 200) throw new ICloudError('read', `iCloud answered ${r.status} when an iPhone event was checked`)
  return { gone: false, ics: r.text, etag: validEtag(r.etag) }
}

/** A PUT over exactly the version just read (If-Match); 412 = changed on the iPhone since: the row waits and the next
 *  read brings the newer side (D3). Answers iCloud's new version (null: read again next run). */
async function importPut(db: Db, c: Creds, userId: string, url: string, ics: string, eventId: string, headers: Record<string, string>): Promise<string | null> {
  const r = await dav(c, 'PUT', url, ics, headers)
  if (r.status === 412) {
    await db.from('icloud_import_events').update({ refresh: true }).eq('id', eventId).eq('user_id', userId)
    throw new ICloudError('changed', 'Changed on the iPhone since — the newer side comes back with the next read')
  }
  if (r.status !== 201 && r.status !== 204) throw new ICloudError('put', `iCloud answered ${r.status} when an iPhone event was written`)
  return validEtag(r.etag)
}

/** After a write: the version, the object written (for Undo and the next patch) and when. */
async function importWritten(db: Db, userId: string, eventId: string, ics: string, etag: string | null, extra: Record<string, unknown> = {}): Promise<void> {
  const { error } = await db.from('icloud_import_events').update({
    etag, last_ics: new TextEncoder().encode(ics).length <= IMPORT_OBJECT_MAX_BYTES ? ics : null, last_modified: new Date().toISOString(),
    refresh: etag === null, ...extra,
  }).eq('id', eventId).eq('user_id', userId)
  if (error) throw new ICloudError('store', 'An iPhone event was written, but the app could not save its version')
}

/**
 * One queued change of an iPhone event (§4), the app → the iPhone: the address built from the server-only rows and
 * checked now (importEventUrl), never from anything the browser or the assistant can write; a read-only share never
 * written; D11 — an event with invitees only with the owner's Send for exactly this change; the object read now and
 * only the named fields patched (patchImportObject / upsertImportOverride / addImportExdate, each ending in the last
 * guard), PUT over the version just read; a delete at most 20 an hour (the rest held for Send or Keep); Undo puts the
 * object as last read back only where nothing is (If-None-Match: *).
 */
async function drainImport(db: Db, c: Creds, userId: string, q: ImportQueueRow, home: string | null, today: string): Promise<ImportDrainOutcome> {
  const fields = q.import_fields ?? []
  const restore = fields.includes('restore')
  const target = await importTargetOfRow(db, userId, q, restore)
  if (!target) return { result: 'none' } // nothing of the iPhone's to change (let go, or gone already)
  const { event, calendar, day } = target
  // The database's guards (IT021) make a change here unreachable; never written all the same.
  if (calendar.read_only) return { result: 'none' }
  if (!calendar.picked) throw new ICloudError('paused', 'Its iPhone calendar is not ticked in Settings — sent once it is ticked again')
  const url = importEventUrl(event, calendar, home)
  if (!url) throw new ICloudError('address', 'This iPhone event\'s place is not one the app takes — not written')
  // D11: never an invited event without the owner's Send for exactly this change (a later change needs a new one).
  if (event.invitees > 0 && !importSendGiven(q)) return { wait: IMPORT_WAITING_FOR_SEND, nextTryAt: plusMs(7 * 86_400_000) }
  const inviteesConfirmed = event.invitees > 0 ? event.invitees : 0
  const now = new Date()
  const waitForSend: ImportDrainOutcome = { wait: IMPORT_WAITING_FOR_SEND, nextTryAt: plusMs(7 * 86_400_000) }
  /** Right before each write: D11's Send still names this very change (importSendStill). */
  const sendStill = async () => event.invitees === 0 || await importSendStill(db, userId, q)

  if (restore) {
    if (!event.last_ics) return { result: 'none' } // its 30 days are over
    importRestoreGuard(event.last_ics, inviteesConfirmed, event.uid)
    if (!(await sendStill())) return waitForSend
    const r = await dav(c, 'PUT', url, event.last_ics, { 'If-None-Match': '*' })
    const back = { state: 'linked', deleted_at: null, deleted_by: null }
    if (r.status === 412) {
      // Something is at its place again (made on the iPhone meanwhile): followed as it is there, never overwritten.
      await importWritten(db, userId, event.id, event.last_ics, null, back)
      return { result: 'kept' }
    }
    if (r.status !== 201 && r.status !== 204) throw new ICloudError('put', `iCloud answered ${r.status} when an iPhone event was put back`)
    await importWritten(db, userId, event.id, event.last_ics, validEtag(r.etag), back)
    return { result: 'put' }
  }

  const current = await importObjectNow(c, url)
  if (fields.includes('delete')) {
    if (day) {
      // One day of an accepted series (a day the iPhone had moved): taken out of the series (an EXDATE).
      if (current.gone) return { result: 'none' }
      if (!current.etag) throw new ICloudError('read', 'iCloud gave no version for this event — not written, tried again later')
      const x = importExceptions(current.ics, now, today)
      const ics = 'skip' in x || x.exceptDays.includes(day) ? current.ics : addImportExdate(current.ics, day, { now, inviteesConfirmed })
      if (ics !== current.ics && !(await sendStill())) return waitForSend
      if (ics !== current.ics) await importWritten(db, userId, event.id, ics, await importPut(db, c, userId, url, ics, event.id, { 'If-Match': current.etag }))
      await db.from('icloud_import_days').delete().eq('user_id', userId).eq('event_id', event.id).eq('recurrence_id', day)
      return { result: ics !== current.ics ? 'put' : 'none' }
    }
    const gone = { state: 'deleted', deleted_by: 'app', deleted_at: new Date().toISOString(), refresh: false }
    if (current.gone) {
      await db.from('icloud_import_events').update(gone).eq('id', event.id).eq('user_id', userId)
      return { result: 'removed' }
    }
    if (!q.held_released) {
      const { data: room, error } = await db.rpc('icloud_import_delete_room', { p_user: userId })
      if (error || typeof room !== 'number') throw new ICloudError('store', 'The app could not count this hour\'s deletes — tried again later')
      if (room <= 0) return { held: true }
    }
    if (!current.etag) throw new ICloudError('read', 'iCloud gave no version for this event — not deleted, tried again later')
    if (!(await sendStill())) return waitForSend
    const r = await dav(c, 'DELETE', url, undefined, { 'If-Match': current.etag })
    if (r.status === 412) {
      await db.from('icloud_import_events').update({ refresh: true }).eq('id', event.id).eq('user_id', userId)
      throw new ICloudError('changed', 'Changed on the iPhone just now — deleted after the change comes back')
    }
    if (r.status >= 300 && r.status !== 404 && r.status !== 410) throw new ICloudError('delete', `iCloud answered ${r.status} when an iPhone event was deleted`)
    // Kept 30 days for Undo: the object as it was just before the delete.
    const { error } = await db.from('icloud_import_events').update({
      ...gone, last_ics: new TextEncoder().encode(current.ics).length <= IMPORT_OBJECT_MAX_BYTES ? current.ics : event.last_ics,
    }).eq('id', event.id).eq('user_id', userId)
    if (error) throw new ICloudError('store', 'An iPhone event was deleted, but the app could not note it')
    // The first app delete of an Oslo day tells the owner (221 keeps one a day): a stolen session deleting under the
    // hour's and the day's caps is never silent (guardian review, 07.12.2026).
    const { error: ne } = await db.rpc('notify_icloud_import_changed', { p_user: userId, p_change: 'app_deletes', p_calendar: null, p_series: null })
    if (ne) console.error(`icloud-calendar drain: the delete notice was not written (${ne.code ?? 'error'})`)
    return { result: 'removed' }
  }

  if (current.gone) return { result: 'none' } // the next read applies the deletion
  if (!current.etag) throw new ICloudError('read', 'iCloud gave no version for this event — not written, tried again later')
  const patchFields = importPatchFields(fields)
  let ics = current.ics
  if (event.entity === 'slot') {
    if (!patchFields.length) return { result: 'none' }
    const { data: b, error } = await db.from('time_blocks')
      .select('title, date, start_time, duration_minutes, end_date, time_zone, busy, show_as, place, alerts, url, travel_minutes, task_id')
      .eq('user_id', userId).eq('id', event.entity_id).maybeSingle()
    if (error) throw new ICloudError('read', 'An iPhone event\'s item could not be read')
    if (!b) return { result: 'none' } // deleted meanwhile: its delete is queued
    const t = b.task_id ? (await db.from('tasks').select('title, description').eq('user_id', userId).eq('id', b.task_id).maybeSingle()).data : null
    ics = patchImportObject(ics, patchFields, importPatchOf(patchFields, b as ImportItemRow, (t?.title as string | undefined) ?? b.title, (t?.description as string | null | undefined) ?? null),
      { target: { recurrenceDay: null }, now, inviteesConfirmed })
  } else if (day) {
    // "This day" of an accepted series: its time and title as the day's own override.
    const f = patchFields.filter(x => x === 'time' || x === 'title' || x === 'zone')
    if (!f.length) return { result: 'none' } // a day's other fields stay in the app
    const { data: b, error } = await db.from('time_blocks').select('title, date, start_time, duration_minutes, end_date, time_zone, task_id')
      .eq('user_id', userId).eq('id', q.entity_id).maybeSingle()
    if (error) throw new ICloudError('read', 'An iPhone event\'s day could not be read')
    if (!b) return { result: 'none' }
    const t = b.task_id ? (await db.from('tasks').select('title').eq('user_id', userId).eq('id', b.task_id).maybeSingle()).data : null
    const time = importItemTime(b as ImportItemRow)
    if (!time) throw new Error(IMPORT_GUARD)
    ics = upsertImportOverride(ics, day, { ...(f.includes('title') ? { title: ((t?.title as string | undefined) ?? b.title) as string } : {}), time }, { now, inviteesConfirmed })
  } else {
    const { data: p, error } = await db.from('schedule_blocks')
      .select('id, title, notes, busy, show_as, place, alerts, url, travel_minutes, except_dates, days_of_week, repeat_kind, repeat_interval, repeat_unit, repeat_dates, effective_from, repeat_until, repeat_count')
      .eq('user_id', userId).eq('id', event.entity_id).maybeSingle()
    if (error) throw new ICloudError('read', 'An iPhone repeat could not be read')
    if (!p) return { result: 'none' }
    // The time, the zone and the rule stay the iPhone's (IT022): never written from the app.
    const f = patchFields.filter(x => x !== 'time' && x !== 'zone')
    if (f.length) ics = patchImportObject(ics, f, importPatchOf(f, p as ImportItemRow, p.title as string, (p.notes as string | null) ?? null), { target: { recurrenceDay: null }, now, inviteesConfirmed })
    if (fields.includes('except')) ics = await importExdates(db, userId, p, ics, now, today, inviteesConfirmed)
  }
  if (ics === current.ics) return { result: 'none' }
  if (!(await sendStill())) return waitForSend
  const etag = await importPut(db, c, userId, url, ics, event.id, { 'If-Match': current.etag })
  await importWritten(db, userId, event.id, ics, etag)
  if (day && event.entity === 'plan') {
    // The day's override is in the object now: noted, so the day keeps following it.
    const { error: de } = await db.from('icloud_import_days').upsert({ user_id: userId, event_id: event.id, recurrence_id: day, slot_id: q.entity_id }, { onConflict: 'event_id,recurrence_id' })
    if (de) throw new ICloudError('store', 'An iPhone event\'s day could not be noted')
  }
  return { result: 'put' }
}

/**
 * Days taken out of an accepted series in the app (156: a day's task deleted → except_dates): one EXDATE each, from
 * today on, at most 31 a write — only a day the rule has, the object doesn't exclude yet, and no override or split-off
 * day of the app's own stands on (142 puts a split-off day in except_dates too: that day is the override's, never an
 * EXDATE).
 */
async function importExdates(db: Db, userId: string, p: Record<string, unknown>, ics: string, now: Date, today: string, inviteesConfirmed: number): Promise<string> {
  const x = importExceptions(ics, now, today)
  if ('skip' in x) throw new Error(IMPORT_GUARD)
  const moved = new Set(x.moved.map(m => m.recurrenceDay))
  const rule = { ...(p as unknown as RepeatRule), except_dates: [] }
  const wanted = [...new Set(((p.except_dates ?? []) as string[]).filter(d => isIsoDay(d) && d >= today))].sort()
    .filter(d => !x.exceptDays.includes(d) && !moved.has(d) && occursOn(rule, d)).slice(0, IMPORT_EXCEPTIONS_MAX)
  if (!wanted.length) return ics
  const { data: split, error } = await db.from('time_blocks').select('occurrence_date').eq('user_id', userId).eq('schedule_block_id', p.id as string).in('occurrence_date', wanted)
  if (error) throw new ICloudError('read', 'An iPhone repeat\'s days could not be read')
  const own = new Set((split ?? []).map(s => s.occurrence_date as string))
  for (const d of wanted) if (!own.has(d)) ics = addImportExdate(ics, d, { now, inviteesConfirmed })
  return ics
}

/** An item the import brought in (any state) never gets an area copy (§4): a slot, a plan, or a day of an imported plan. */
async function isImportedItem(db: Db, userId: string, entity: 'slot' | 'plan' | 'workout', id: string, planId: string | null): Promise<boolean> {
  if (entity === 'workout') return false
  const fail = () => new ICloudError('read', 'The app could not check whether an item is an iPhone event')
  let q = db.from('icloud_import_events').select('id').eq('user_id', userId)
  q = planId && UUID_SHAPE.test(planId) ? q.or(`and(entity.eq.${entity},entity_id.eq.${id}),and(entity.eq.plan,entity_id.eq.${planId})`) : q.eq('entity', entity).eq('entity_id', id)
  const { data, error } = await q.limit(1)
  if (error) {
    if (/icloud_import_events/.test(error.message)) return false // before migration 220
    throw fail()
  }
  if ((data ?? []).length) return true
  if (entity !== 'slot') return false
  const { data: d, error: de } = await db.from('icloud_import_days').select('id').eq('user_id', userId).eq('slot_id', id).limit(1)
  if (de) throw fail()
  return (d ?? []).length > 0
}

/** Every item the import brought in, for the area move (which never queues one): slots, plans (in pages). */
async function importedItemIds(db: Db, userId: string): Promise<{ slots: Set<string>; plans: Set<string> }> {
  const out = { slots: new Set<string>(), plans: new Set<string>() }
  for (let at = 0; ; at += MOVE_PAGE) {
    const { data, error } = await db.from('icloud_import_events').select('entity, entity_id').eq('user_id', userId).order('id').range(at, at + MOVE_PAGE - 1)
    if (error) {
      if (/icloud_import_events/.test(error.message)) return out
      throw new ICloudError('read', 'The iPhone events could not be read — nothing was moved')
    }
    for (const r of data ?? []) (r.entity === 'plan' ? out.plans : out.slots).add(r.entity_id as string)
    if ((data ?? []).length < MOVE_PAGE) break
  }
  for (let at = 0; ; at += MOVE_PAGE) {
    const { data, error } = await db.from('icloud_import_days').select('slot_id').eq('user_id', userId).order('id').range(at, at + MOVE_PAGE - 1)
    if (error) throw new ICloudError('read', 'The iPhone events could not be read — nothing was moved')
    for (const r of data ?? []) out.slots.add(r.slot_id as string)
    if ((data ?? []).length < MOVE_PAGE) break
  }
  return out
}

// ── The actions (§5): importList, importPick, importCategory, seriesAnswer, heldRelease ─────────────────────

const IMPORT_ACTIONS = ['importList', 'importPick', 'importCategory', 'seriesAnswer', 'heldRelease'] as const
const isImportAction = (a: string) => (IMPORT_ACTIONS as readonly string[]).includes(a)

/** A refusal in the app's own words (400). */
class ImportRefusal extends Error {}

/** The area a calendar is (its stored address is exactly that area calendar's), else null. */
function importAreaOf(href: string, areaCals: Record<string, { url?: string }> | null): AreaKey | null {
  return AREA_KEYS.find(k => typeof areaCals?.[k]?.url === 'string' && areaCals[k]!.url === href) ?? null
}

/** A calendar as the card shows it (no address, no token). */
async function importCalendarOut(db: Db, userId: string, r: ImportCalendarRow, areaCals: Record<string, { url?: string }> | null, listed: Set<string> | null) {
  const { count } = await db.from('icloud_import_events').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('calendar_id', r.id).eq('state', 'linked')
  return {
    id: r.id, name: r.name, color: r.color, category: r.category, picked: r.picked, shared: r.shared, readOnly: r.read_only, sharedBy: r.shared_by,
    area: importAreaOf(r.href, areaCals), gone: listed ? !listed.has(r.href) : (!r.picked && r.last_error === IMPORT_GONE),
    firstDone: !!r.sync_token, items: count ?? 0, lastReadAt: r.last_read_at, problem: isImportRunFailed(r.last_error) ? null : r.last_error,
    skipped: mergedSkips(r.skipped, undefined), heldRemovals: r.held_removals,
  }
}

async function importCalendarRow(db: Db, userId: string, id: string): Promise<ImportCalendarRow | null> {
  const { data, error } = await db.from('icloud_import_calendars').select(IMPORT_CALENDAR_COLS).eq('user_id', userId).eq('id', id).maybeSingle()
  if (error) throw new ICloudError('read', /icloud_import_calendars/.test(error.message) ? 'iPhone calendars need migration 220 — it runs with the next deploy' : 'The iPhone calendars could not be read')
  return data as ImportCalendarRow | null
}

/** The account's whole-run failure (228's icloud_credentials.import_run_problem): set with "Last read failed DD.MM.YYYY
 *  HH:MM — why", or cleared (null; only where one is set, so a run that goes through writes nothing). Best effort: a
 *  failed write is logged by its code only and changes nothing else (before 228 the column is missing). */
async function setImportRunProblem(db: Db, userId: string, text: string | null): Promise<void> {
  let q = db.from('icloud_credentials').update({ import_run_problem: text }).eq('user_id', userId)
  if (text === null) q = q.not('import_run_problem', 'is', null)
  const { error } = await q
  if (error) console.error(`icloud-calendar import: the run's problem was not kept (${error.code ?? 'error'})`)
}

/** importList (§5): the home's calendars read now and stored (new ones un-picked, Other; an area calendar in its
 *  area's category), a picked one gone handled as the read does, the series asked about, the app's held deletes. */
async function importListAction(db: Db, c: Creds, userId: string, home: string, areaCals: Record<string, { url?: string }> | null) {
  const { listed, trusted } = await importHomeListing(c, home)
  if (listed.length) {
    const { error } = await db.from('icloud_import_calendars').upsert(
      listed.map(l => ({ user_id: userId, href: l.href, name: l.name, color: l.color, shared: l.shared, read_only: l.readOnly, shared_by: l.sharedBy })),
      { onConflict: 'user_id,href' })
    if (error) throw new ICloudError('store', /icloud_import_calendars/.test(error.message) ? 'iPhone calendars need migration 220 — it runs with the next deploy' : 'The iPhone calendars could not be saved')
    for (const k of AREA_KEYS) {
      const url = areaCals?.[k]?.url
      if (typeof url === 'string' && listed.some(l => l.href === url)) {
        await db.from('icloud_import_calendars').update({ category: AREA_IMPORT_CATEGORY[k] }).eq('user_id', userId).eq('href', url).neq('category', AREA_IMPORT_CATEGORY[k])
      }
    }
  }
  const present = trusted ? new Set(listed.map(l => l.href)) : null
  const { data: rows, error } = await db.from('icloud_import_calendars').select(IMPORT_CALENDAR_COLS).eq('user_id', userId).order('name')
  if (error) throw new ICloudError('read', 'The iPhone calendars could not be read')
  for (const r of (rows ?? []) as ImportCalendarRow[]) {
    if (present && r.picked && !present.has(r.href)) { await importMarkGone({ db, userId }, r); r.picked = false; r.last_error = IMPORT_GONE }
  }
  const calendars = []
  for (const r of (rows ?? []) as ImportCalendarRow[]) calendars.push(await importCalendarOut(db, userId, r, areaCals, present))
  const { data: ss, error: se } = await db.from('icloud_import_series').select('id, calendar_id, summary, state, rule, unsupported').eq('user_id', userId).order('created_at')
  if (se) throw new ICloudError('read', 'The repeating iPhone events could not be read')
  const series = (ss ?? []).map(s => {
    let words: string | null
    try { words = s.rule && typeof s.rule === 'object' ? importRuleInWords(s.rule as ImportRule) : null } catch { words = null }
    // The rule itself (P2's ImportRule, as stored — 220 checks it with icloud_import_rule_ok), so the sheet can show the next days.
    return { id: s.id, calendarId: s.calendar_id, summary: s.summary, state: s.state, words, unsupported: s.unsupported ?? null, rule: importRuleOut(s.rule) }
  })
  const { count } = await db.from('icloud_outbox').select('id', { count: 'exact', head: true }).eq('user_id', userId).not('held_at', 'is', null)
  // A whole run's failure is the account's (228), said once above the list while a calendar is picked; a calendar's own
  // "Last read failed" line is a run's from before 228 (until the next run clears it).
  const picked = ((rows ?? []) as ImportCalendarRow[]).filter(r => r.picked)
  const { data: cred } = await db.from('icloud_credentials').select('import_run_problem').eq('user_id', userId).maybeSingle()
  const kept = typeof cred?.import_run_problem === 'string' && isImportRunFailed(cred.import_run_problem) ? cred.import_run_problem : null
  const runProblem = picked.length ? kept ?? picked.find(r => isImportRunFailed(r.last_error))?.last_error ?? null : null
  return { calendars, series, held: { out: count ?? 0 }, max: IMPORT_MAX_CALENDARS, runProblem }
}

/** A stored rule as the answer carries it: exactly ImportRule's keys, each checked again (a value that isn't one: no rule). */
function importRuleOut(raw: unknown): ImportRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const day = (v: unknown) => (v == null ? null : isIsoDay(v) ? v : undefined)
  const int = (v: unknown, max: number) => (v == null ? null : Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? v as number : undefined)
  const kind = ['weekly', 'monthly', 'interval'].includes(r.repeat_kind as string) ? r.repeat_kind as ImportRule['repeat_kind'] : null
  const unit = r.repeat_unit == null ? null : ['day', 'week', 'month'].includes(r.repeat_unit as string) ? r.repeat_unit as ImportRule['repeat_unit'] : undefined
  const days = Array.isArray(r.days_of_week) && r.days_of_week.every(d => Number.isInteger(d) && d >= 0 && d <= 6) ? [...r.days_of_week as number[]] : null
  const out = { repeat_kind: kind, days_of_week: days, repeat_interval: int(r.repeat_interval, MAX_REPEAT_INTERVAL), repeat_unit: unit,
    effective_from: isIsoDay(r.effective_from) ? r.effective_from : null, repeat_until: day(r.repeat_until), repeat_count: int(r.repeat_count, MAX_REPEAT_COUNT) }
  if (!out.repeat_kind || !out.days_of_week || !out.effective_from || Object.values(out).some(v => v === undefined)) return null
  return out as ImportRule
}

const IMPORT_SERIES_RESULTS = ['accepted', 'declined', 'asked', 'not_asked', 'not_picked', 'not_ours', 'gone', 'ignored'] as const

/** seriesAnswer (§5): Decline and Ask again through apply_icloud_import; Accept reads the object fresh at its exact
 *  address first (gone → the question goes too), then hands the database the rule, the days and the fields. */
async function importSeriesAnswer(db: Db, c: Creds, userId: string, home: string, id: string, answer: 'accept' | 'decline' | 'ask') {
  const out = (r: Record<string, unknown> | null) => {
    const result = (IMPORT_SERIES_RESULTS as readonly string[]).includes(String(r?.result)) ? String(r?.result) : 'ignored'
    return { result, ...(UUID_TEXT(r?.planId) ? { planId: r!.planId } : {}), ...(typeof r?.why === 'string' && /^[a-z_-]{1,40}$/.test(r.why) ? { why: r.why } : {}) }
  }
  const apply = async (change: Record<string, unknown>, etag: string | null) => {
    const { data, error } = await db.rpc('apply_icloud_import', { p_user: userId, p_event: id, p_change: change, p_etag: etag })
    if (error) throw new ICloudError('store', 'The answer could not be saved — try again')
    return data as Record<string, unknown>
  }
  const { data: s, error } = await db.from('icloud_import_series').select('id, calendar_id, uid, href, state').eq('user_id', userId).eq('id', id).maybeSingle()
  if (error) throw new ICloudError('read', 'The repeating iPhone event could not be read')
  if (!s) return { result: 'not_ours' }
  if (answer !== 'accept') return out(await apply({ op: 'answer', answer }, null))
  if (s.state !== 'asked') return { result: 'not_asked' }
  const cal = await importCalendarRow(db, userId, s.calendar_id as string)
  if (!cal || !cal.picked) return { result: 'not_picked' }
  const url = importEventUrl({ href: s.href }, cal, home)
  if (!url) return { result: 'ignored', why: 'address' }
  const now = await importObjectNow(c, url)
  if (now.gone) {
    await db.from('icloud_import_series').delete().eq('id', s.id).eq('user_id', userId)
    return { result: 'gone' }
  }
  const at = new Date()
  const read = readImportObject(now.ics, at)
  if ('skip' in read) return { result: 'ignored', why: read.skip }
  if (read.uid !== s.uid || read.kind !== 'series') return { result: 'ignored', why: 'changed' }
  if ('unsupported' in importRuleOf(read)) {
    // The repeat changed into one the app can't follow since the question: the question says so now.
    await apply({ ...importSeriesChange(read, cal.id, s.href as string), op: 'series' }, null)
    return { result: 'ignored', why: 'rule_unsupported' }
  }
  return out(await apply(importPlanChange(read, now.ics, at, osloClock(at).day, { op: 'answer', answer: 'accept' }), now.etag))
}

/** The drain's lease, for work that must not run beside a drain (the held removals' Send and Keep read the calendar). */
async function withImportLease<T>(db: Db, userId: string, fn: () => Promise<T>): Promise<{ busy: true } | { value: T }> {
  const lease = new Date(Date.now() + DRAIN_LEASE_MS).toISOString()
  const { data, error } = await db.from('icloud_credentials').update({ drain_until: lease })
    .eq('user_id', userId).or(`drain_until.is.null,drain_until.lt.${new Date().toISOString()}`).select('user_id')
  if (error) throw new ICloudError('queue', 'The sync could not start')
  if (!(data ?? []).length) return { busy: true }
  try {
    return { value: await fn() }
  } finally {
    await db.from('icloud_credentials').update({ drain_until: null }).eq('user_id', userId).eq('drain_until', lease)
  }
}

/** heldRelease (§5): the app's held deletes (Send lets them go past the hour's 20, Keep drops them and the items come
 *  back), or one calendar's held iPhone removals (Send applies them, Keep lets each item go and stay); the notice is
 *  settled either way. `deleted`: the app rows this call deleted (a calendar's Send only), for its Undo. */
async function importHeldRelease(db: Db, c: Creds, userId: string, home: string, calendarId: string | null, send: boolean): Promise<{ count: number; deleted: string[] }> {
  let count = 0
  let deleted: string[] = []
  if (calendarId === null) {
    const { data, error } = await db.rpc('icloud_import_release_held', { p_user: userId, p_send: send })
    if (error) throw new ICloudError('store', 'The held deletes could not be changed — try again')
    count = typeof data === 'number' ? data : 0
  } else {
    const cal = await importCalendarRow(db, userId, calendarId)
    if (!cal) throw new ImportRefusal('That calendar is not one of your iPhone calendars')
    if (cal.held_removals !== null && cal.sync_token && importCalendarUrl(cal.href, home) === cal.href) {
      const leased = await withImportLease(db, userId, async () => {
        const now = new Date()
        const today = osloClock(now).day
        const run: ImportRun = { db, c, userId, home, now, today, from: importWindow(today).from, to: addDaysIso(today, IMPORT_AHEAD_DAYS),
          deadline: Date.now() + IMPORT_BUDGET_MS, stopped: false, totals: { calendars: 1, applied: 0, skipped: 0, failed: 0, held: 0, problem: null }, seen: new Set() }
        const r = await importIncremental(run, [cal], send ? 'send' : 'keep')
        if (run.totals.failed || run.stopped) throw new ImportRefusal('Not all of them could be handled now — try again in a minute')
        return r
      })
      if ('busy' in leased) throw new ImportRefusal('Apple Calendar is syncing right now — try again in a minute')
      count = leased.value.removals
      deleted = leased.value.deleted
    }
  }
  const { error } = await db.rpc('notify_icloud_held_settle', { p_user: userId, p_calendar: calendarId })
  if (error) console.error(`icloud-calendar heldRelease: the notice was not settled (${error.code ?? 'error'})`)
  return { count, deleted }
}

type DrainCounts = Record<DrainResult | 'failed', number>
const emptyCounts = (): DrainCounts => ({ put: 0, kept: 0, removed: 0, none: 0, failed: 0 })

/**
 * One account's queue, the app's own changes oldest first and settings re-sends after them, within a time budget. Each queued slot or plan is read live; a row goes only
 * while requested_at is what was read (a newer change waits). One drain at a time per account: a short lease.
 * A save names its rows (`items`, 03.11.2026): those already in this account's queue go first, in the save's order,
 * so a fresh item never waits behind a backlog for the timer, and the answer says what happened to each. Such a run
 * sends the backlog after them for DRAIN_NAMED_MAX_MS at most, so the next save's rows don't wait for it either.
 */
async function drainAccount(db: Db, userId: string, creds: Creds, areaCals: Record<string, { url?: string }>, home: string | null, opts: { look: boolean; items?: DrainItem[] }):
  Promise<{ busy: true } | (DrainCounts & { waiting: number; readBack: Awaited<ReturnType<typeof readBackAccount>>; imported: ImportTotals; items?: DrainItemAnswer[] })> {
  const nowIso = new Date().toISOString()
  const lease = new Date(Date.now() + DRAIN_LEASE_MS).toISOString()
  const { data: leased, error: leaseError } = await db.from('icloud_credentials')
    .update({ drain_until: lease })
    .eq('user_id', userId).or(`drain_until.is.null,drain_until.lt.${nowIso}`).select('user_id')
  if (leaseError) throw new ICloudError('queue', /drain_until/.test(leaseError.message) ? 'Apple Calendar events need migration 174 — it runs with the next deploy' : 'The queue could not be read')
  if (!(leased ?? []).length) return { busy: true }
  try {
    // Settings that can't be read are never guessed: the defaults could remove events.
    const { data: prefsRow, error: prefsError } = await db.from('calendar_prefs').select('prefs').eq('user_id', userId).maybeSingle()
    if (prefsError) throw new ICloudError('prefs', 'The calendar settings could not be read — nothing was changed in Apple Calendar')
    const prefs = readCalendarPrefs(prefsRow?.prefs)
    const today = osloClock(new Date()).day
    // Changes made in Apple Calendar first (2c): a move made on the iPhone reaches the item before anything is sent.
    // Then the iPhone calendars the owner picked (220, P3), with their own budget (a save's drain: a short one).
    // A whole import run that fails is kept on the account (228), where the import's card shows it (the timer's and the
    // app's runs answer no one) — never on a calendar's own row, whose problem stays its own; also a refused password or
    // iCloud's "wait", which stop the whole run (review, 14.12.2026: before, only the Subscriptions card said those).
    let readBack: Awaited<ReturnType<typeof readBackAccount>>
    let imported: ImportTotals
    try {
      readBack = await readBackAccount(db, creds, userId, prefs, areaCals, opts.look)
      try {
        imported = await importAccount(db, creds, userId, home, { look: opts.look, budgetMs: opts.items?.length ? IMPORT_NAMED_BUDGET_MS : IMPORT_BUDGET_MS })
      } catch (e) {
        if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) throw e
        if (!(e instanceof ICloudError)) console.error(`icloud-calendar import: app fault ${faultFrames(e)}`)
        const why = importRunReason(e)
        imported = { calendars: 0, applied: 0, skipped: 0, failed: 1, held: 0, problem: why }
        await setImportRunProblem(db, userId, importRunFailedText(new Date(), why))
      }
    } catch (e) {
      if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) await setImportRunProblem(db, userId, importRunFailedText(new Date(), importRunReason(e)))
      throw e
    }
    const started = Date.now() // the send's own time budget starts after the read-back and the import
    // A monthly kind's RDATE list runs a year ahead: renewed when under 90 days are left.
    const { data: ending } = await db.from('schedule_blocks').select('id, icloud_area')
      .eq('user_id', userId).not('icloud_area', 'is', null).not('icloud_horizon', 'is', null)
      .lt('icloud_horizon', addDaysIso(today, SERIES_TOPUP_DAYS))
    if ((ending ?? []).length) {
      await db.from('icloud_outbox').upsert((ending ?? []).map(e => ({ user_id: userId, entity: 'plan', entity_id: e.id, area: e.icloud_area })), { onConflict: 'user_id,entity,entity_id', ignoreDuplicates: true })
    }
    const { data: queue, error: qError } = await db.from('icloud_outbox')
      .select(QUEUE_COLS)
      // A held delete of an iPhone event waits for the owner's Send or Keep (heldRelease), never for its time.
      .eq('user_id', userId).lte('next_try_at', new Date().toISOString()).is('held_at', null)
      // The app's own changes first (oldest first), then re-sends for a settings change (changed_at null, 177).
      .order('changed_at', { ascending: true, nullsFirst: false }).order('requested_at', { ascending: true }).limit(DRAIN_MAX_ROWS)
    if (qError) throw new ICloudError('queue', 'The queue could not be read')
    // The save's own rows: each one's row in THIS account's queue (an id picks among the caller's own queued rows,
    // nothing else). They go first, in the save's order — also while one waits for a retry (the owner just saved it),
    // but never within ITEM_RETRY_GAP_MS of its last try — and take the run's places.
    const own: OwnRow[] = []
    const said = new Map<string, DrainItemOutcome>()
    const keyOf = (entity: string, id: string) => `${entity}:${id}`
    for (const it of opts.items ?? []) {
      const { data, error } = await db.from('icloud_outbox').select(`${QUEUE_COLS}, next_try_at, last_error`)
        .eq('user_id', userId).eq('entity', it.entity).eq('entity_id', it.id).is('held_at', null).maybeSingle()
      if (error) throw new ICloudError('queue', 'The queue could not be read')
      if (data) own.push(data as OwnRow)
      else said.set(keyOf(it.entity, it.id), { status: 'not-queued' })
    }
    const maxMs = opts.items?.length ? DRAIN_NAMED_MAX_MS : DRAIN_MAX_MS
    const counts = emptyCounts()
    for (const q of drainOrder(own.filter(r => itemRowMayGo(r, Date.now())), (queue ?? []) as QueueRow[], DRAIN_MAX_ROWS)) {
      const mine = own.find(r => r.id === q.id)
      if (!mine && Date.now() - started > maxMs) break
      try {
        // An iPhone calendar's event goes back to its own calendar (220, §4); everything else to its area's.
        const out: ImportDrainOutcome = q.import_fields ? await drainImport(db, creds, userId, q, home, today) : { result: await drainOne(db, creds, userId, q, prefs, areaCals, today) }
        if ('wait' in out || 'held' in out) {
          // D11's Send, or the hour's 20 deletes: the row stays, with its reason, and is never written by itself.
          const why = 'wait' in out ? out.wait : IMPORT_HELD
          await db.from('icloud_outbox').update('wait' in out ? { next_try_at: out.nextTryAt, last_error: why } : { held_at: new Date().toISOString(), last_error: why })
            .eq('id', q.id).eq('user_id', userId).eq('requested_at', q.requested_at)
          if ('held' in out) {
            const { count: heldCount } = await db.from('icloud_outbox').select('id', { count: 'exact', head: true }).eq('user_id', userId).not('held_at', 'is', null)
            const { error: ne } = await db.rpc('notify_icloud_held', { p_user: userId, p_calendar: null, p_count: Math.min(Math.max(heldCount ?? 1, 1), 99_999) })
            if (ne) console.error(`icloud-calendar drain: the held notice was not written (${ne.code ?? 'error'})`)
          }
          counts.kept++
          if (mine) said.set(keyOf(mine.entity, mine.entity_id), { status: 'waiting', error: why, retryAt: 'wait' in out ? out.nextTryAt : null })
          continue
        }
        const result = out.result
        counts[result]++
        await db.from('icloud_outbox').delete().eq('id', q.id).eq('user_id', userId).eq('requested_at', q.requested_at)
        if (mine) said.set(keyOf(mine.entity, mine.entity_id), { status: ITEM_STATUS[result] })
      } catch (e) {
        if (e instanceof ICloudError && (e.code === 'auth' || e.code === 'busy')) {
          // The whole run stops here, but the save's own row was just tried: its retry time moves on, so a row waiting
          // for a retry still goes early at most once per ITEM_RETRY_GAP_MS (guardian review, 03.11.2026).
          if (mine && q.attempts >= 1) await db.from('icloud_outbox').update({ next_try_at: retryAt(q.attempts) })
            .eq('id', q.id).eq('user_id', userId).eq('requested_at', q.requested_at)
          throw e
        }
        counts.failed++
        // iCloud's failure says what iCloud did; a fault in the app's own code says so — never "iCloud did not answer".
        const why = sendFailureText(e)
        if (!(e instanceof ICloudError)) console.error(`icloud-calendar drain: app fault (${e instanceof Error ? e.name : 'unknown'}) ${faultFrames(e)}`)
        const next = retryAt(q.attempts + 1)
        await db.from('icloud_outbox').update({ attempts: q.attempts + 1, next_try_at: next, last_error: why })
          .eq('id', q.id).eq('user_id', userId).eq('requested_at', q.requested_at)
        if (mine) said.set(keyOf(mine.entity, mine.entity_id), { status: 'failed', error: why, retryAt: next })
      }
    }
    // Tried moments ago (by another run): a row not sent now waits for its retry, with its own last problem.
    for (const r of own) if (!said.has(keyOf(r.entity, r.entity_id))) said.set(keyOf(r.entity, r.entity_id), { status: 'waiting', error: r.last_error, retryAt: r.next_try_at })
    const items = opts.items?.map(it => ({ entity: it.entity, id: it.id, ...said.get(keyOf(it.entity, it.id))! }))
    const { count: waiting } = await db.from('icloud_outbox').select('id', { count: 'exact', head: true }).eq('user_id', userId)
    // An item's problem lives on its queue row; the account's "Last problem" is a failed run's (the next run that goes
    // through clears it, clearRunProblem) or setup's.
    return { ...counts, waiting: waiting ?? 0, readBack, imported, ...(items ? { items } : {}) }
  } finally {
    // Only this run's own lease is given back (a run that outlived it never frees the next run's).
    await db.from('icloud_credentials').update({ drain_until: null }).eq('user_id', userId).eq('drain_until', lease)
  }
}

/**
 * Whether a workout's planned session already stands in Apple Calendar — never two events for one training: a session
 * with its own slot, when that slot is there; a repeat's day with no slot (156), when the repeat's series is there and
 * reaches that day (from `icloud_from`; the series keeps an untouched day — no EXDATE for a ticked one).
 */
async function sessionShown(db: Db, userId: string, workoutId: string): Promise<boolean> {
  const fail = () => new ICloudError('read', 'A workout\'s session could not be read')
  const { data: session, error } = await db.from('tasks').select('id, schedule_block_id, occurrence_date')
    .eq('user_id', userId).eq('hevy_workout_id', workoutId).maybeSingle()
  if (error) throw fail()
  if (!session) return false
  const { data: slots, error: be } = await db.from('time_blocks').select('icloud_area').eq('user_id', userId).eq('task_id', session.id)
  if (be) throw fail()
  if ((slots ?? []).length) return (slots ?? []).some(b => !!b.icloud_area)
  if (!session.schedule_block_id || !session.occurrence_date) return false
  const { data: plan, error: pe } = await db.from('schedule_blocks').select('icloud_area, icloud_from')
    .eq('user_id', userId).eq('id', session.schedule_block_id).maybeSingle()
  if (pe) throw fail()
  return !!plan?.icloud_area && !!plan.icloud_from && session.occurrence_date >= plan.icloud_from
}

/** A slot's task (null: none, or not read). */
async function slotTask(db: Db, userId: string, slotId: string): Promise<string | null> {
  const { data } = await db.from('time_blocks').select('task_id').eq('user_id', userId).eq('id', slotId).maybeSingle()
  return (data?.task_id as string | null) ?? null
}

/** A session's event came or went (put, removed, deleted on the iPhone): its workout is looked at again. */
async function requeueSessionWorkouts(db: Db, userId: string, by: { taskId: string | null } | { planId: string }): Promise<void> {
  let q = db.from('tasks').select('hevy_workout_id').eq('user_id', userId).not('hevy_workout_id', 'is', null)
  if ('planId' in by) q = q.eq('schedule_block_id', by.planId)
  else if (by.taskId) q = q.eq('id', by.taskId)
  else return
  const { data: tasks } = await q.limit(500)
  const ids = (tasks ?? []).map(t => t.hevy_workout_id as string)
  if (!ids.length) return
  const { data: ws } = await db.from('hevy_workouts').select('icloud_key, icloud_area').eq('user_id', userId).in('id', ids)
  if ((ws ?? []).length) {
    await db.from('icloud_outbox').upsert((ws ?? []).map(w => ({ user_id: userId, entity: 'workout', entity_id: w.icloud_key, area: w.icloud_area })), { onConflict: 'user_id,entity,entity_id' })
  }
}

/**
 * A Hevy workout (179): its own event in the Training calendar while Training is in use, read live by its key. Not
 * when its planned session's event is already there (the ticked session stands for it) — never twice. A workout gone,
 * or Training turned off, takes its event away.
 */
async function drainWorkout(db: Db, c: Creds, userId: string, q: QueueRow, prefs: CalendarPrefs, areaCals: Record<string, { url?: string }>,
  removeOld: (entity: 'workout', id: string, keep: string | null, ...olds: (string | null)[]) => Promise<void>): Promise<DrainResult> {
  const { data: w, error } = await db.from('hevy_workouts')
    .select('id, icloud_key, title, description, start_time, end_time, icloud_area, icloud_etag')
    .eq('icloud_key', q.entity_id).eq('user_id', userId).maybeSingle()
  if (error) throw new ICloudError('read', /icloud_key/.test(error.message) ? 'Workouts in Apple Calendar need migration 179 — it runs with the next deploy' : 'A workout could not be read')
  if (!w) {
    await removeOld('workout', q.entity_id, null, q.area)
    return q.area ? 'removed' : 'none'
  }
  const shownBySession = await sessionShown(db, userId, w.id)
  const conf = prefs.areas.training
  const link = async (was: string | null, values: Record<string, unknown>) => {
    let u = db.from('hevy_workouts').update(values).eq('id', w.id).eq('user_id', userId)
    u = was === null ? u.is('icloud_area', null) : u.eq('icloud_area', was)
    const { data, error: le } = await u.select('id')
    if (le) throw new ICloudError('store', 'A workout was written, but the app could not save where')
    return (data ?? []).length > 0
  }
  if (onApple(conf) && !shownBySession && w.start_time) {
    const url = ownEventUrl('workout', w.icloud_key, 'training', areaCals)
    if (!url) throw new ICloudError('calendars', NO_AREA_CALENDAR)
    const ev = workoutEvent({ key: w.icloud_key, title: w.title, description: w.description, start_time: w.start_time, end_time: w.end_time },
      { area: conf, look: prefs, appUrl: APP_URL, now: new Date() })
    if (ev) {
      // Over the version just read, never a stored one: a workout isn't read back, so an iPhone edit to it would
      // otherwise be refused for ever (412); the latest version wins (owner, 31.10.2026).
      const etag = await putEvent(c, url, ev.ics, null)
      // Linked only while the row still is what was read; another run that linked it meanwhile wrote the same event.
      if (!(await link(w.icloud_area, { icloud_area: 'training', icloud_etag: validEtag(etag) }))) {
        const { data: still } = await db.from('hevy_workouts').select('id').eq('id', w.id).eq('user_id', userId).maybeSingle()
        // Deleted while it was being written: the copy just made goes again (never an orphan event).
        if (!still) { await removeOwnEvent(c, 'workout', w.icloud_key, 'training', areaCals); return 'removed' }
      }
      return 'put'
    }
  }
  if (!w.icloud_area && !q.area) return 'none'
  await removeOld('workout', w.icloud_key, null, w.icloud_area, q.area)
  if (w.icloud_area) await link(w.icloud_area, { icloud_area: null, icloud_etag: null })
  return 'removed'
}

/** Rows read per page when an area moves, and at most this many in one call (the answer says when it stopped short). */
const MOVE_PAGE = 1000
const MOVE_MAX_ROWS = 20_000
const QUEUE_CHUNK = 500

/**
 * The items of one area that want a calendar and aren't in its Apple calendar yet: slots (from today on, or all)
 * and repeating plans. dryRun counts them for the preview; otherwise they are queued — the drain decides each one
 * from the live row, so a row queued for nothing does nothing.
 */
async function queueAreaMove(db: Db, userId: string, area: AreaKey, from: MoveFrom, dryRun: boolean): Promise<{ slots: number; plans: number; queued: boolean; partial: boolean }> {
  const { data: prefsRow, error: prefsError } = await db.from('calendar_prefs').select('prefs').eq('user_id', userId).maybeSingle()
  if (prefsError) throw new ICloudError('prefs', 'The calendar settings could not be read — nothing was moved')
  if (!dryRun && !onApple(readCalendarPrefs(prefsRow?.prefs).areas[area])) throw new ICloudError('prefs', 'Turn the area on first (Settings → Calendar)')
  const today = osloClock(new Date()).day
  let partial = false
  // An iPhone calendar's item (220) never gets an area copy, whatever its category.
  const imported = await importedItemIds(db, userId)

  const slots: string[] = []
  // From today on: the days from today, plus every earlier day of a repeat that has its own slot (142) — it goes with
  // its series when the series moves.
  const parts = from === 'today' ? ['upcoming', 'past days of a repeat'] as const : ['all'] as const
  for (const part of parts) for (let at = 0; ; at += MOVE_PAGE) {
    let page = db.from('time_blocks').select('id, category, source_type, task_id, icloud_area, schedule_block_id')
      .eq('user_id', userId).or('task_id.not.is.null,icloud_area.not.is.null')
      .order('id').range(at, at + MOVE_PAGE - 1)
    if (part === 'upcoming') page = page.gte('date', today)
    if (part === 'past days of a repeat') page = page.lt('date', today).not('schedule_block_id', 'is', null)
    const { data: rows, error } = await page
    if (error) throw new ICloudError('read', 'The slots could not be read — nothing was moved')
    const taskIds = [...new Set((rows ?? []).map(b => b.task_id).filter((id): id is string => !!id))]
    const tasks = new Map<string, { google_target: string | null; domain: string | null; source_type: string | null; project_id: string | null; hevy_routine_id: string | null }>()
    for (let i = 0; i < taskIds.length; i += 200) {
      const { data: ts, error: te } = await db.from('tasks').select('id, google_target, domain, source_type, project_id, hevy_routine_id')
        .eq('user_id', userId).in('id', taskIds.slice(i, i + 200))
      if (te) throw new ICloudError('read', 'The slots\' tasks could not be read — nothing was moved')
      for (const t of ts ?? []) tasks.set(t.id, t)
    }
    for (const b of rows ?? []) {
      const t = b.task_id ? tasks.get(b.task_id) ?? null : null
      if (b.icloud_area === area) continue
      if (imported.slots.has(b.id) || (b.schedule_block_id && imported.plans.has(b.schedule_block_id))) continue
      if (itemArea({ category: b.category, source_type: b.source_type, task_source_type: t?.source_type, domain: t?.domain, project_id: t?.project_id, hevy_routine_id: t?.hevy_routine_id }) !== area) continue
      if (wantsCalendar(t ? t.google_target : null, !!b.icloud_area)) slots.push(b.id)
    }
    if ((rows ?? []).length < MOVE_PAGE) break
    if (at + MOVE_PAGE >= MOVE_MAX_ROWS) { partial = true; break }
  }

  const plans: string[] = []
  for (let at = 0; ; at += MOVE_PAGE) {
    const { data: rows, error } = await db.from('schedule_blocks').select('id, category, domain, google_target, icloud_area')
      .eq('user_id', userId).order('id').range(at, at + MOVE_PAGE - 1)
    if (error) throw new ICloudError('read', 'The repeating plans could not be read — nothing was moved')
    for (const p of rows ?? []) {
      if (p.icloud_area === area || imported.plans.has(p.id) || itemArea({ category: p.category, domain: p.domain }) !== area) continue
      if (wantsCalendar(p.google_target, !!p.icloud_area)) plans.push(p.id)
    }
    if ((rows ?? []).length < MOVE_PAGE) break
    if (at + MOVE_PAGE >= MOVE_MAX_ROWS) { partial = true; break }
  }

  if (!dryRun) {
    const now = new Date().toISOString()
    const rows = [
      ...slots.map(id => ({ user_id: userId, entity: 'slot', entity_id: id })),
      ...plans.map(id => ({ user_id: userId, entity: 'plan', entity_id: id })),
    ].map(r => ({ ...r, requested_at: now, attempts: 0, next_try_at: now, last_error: null }))
    for (let i = 0; i < rows.length; i += QUEUE_CHUNK) {
      const { error } = await db.from('icloud_outbox').upsert(rows.slice(i, i + QUEUE_CHUNK), { onConflict: 'user_id,entity,entity_id' })
      if (error) throw new ICloudError('queue', i ? 'Only part of the area was queued — run the move again' : 'Nothing could be queued — try again')
    }
  }
  return { slots: slots.length, plans: plans.length, queued: !dryRun, partial }
}

/** Setup's own problem (a calendar not made) stays until a setup run makes it. */
const NOT_MADE = 'Not made in Apple Calendar'

/** A run that went through clears the problem an earlier failed run left on the card (one iCloud 503 is not a lasting
 *  problem); setup's "Not made…" stays. */
async function clearRunProblem(db: Db, userId: string): Promise<void> {
  await db.from('icloud_credentials').update({ last_error: null })
    .eq('user_id', userId).not('last_error', 'is', null).not('last_error', 'like', `${NOT_MADE}%`)
}

/** The timer (175): every connected account the app serves, one after the other. Counts only — no titles, no names. */
async function drainEveryAccount(db: Db): Promise<Record<string, number>> {
  const { data: rows, error } = await db.from('icloud_credentials').select('user_id, apple_id, app_password, area_calendars, calendar_home_url')
  if (error) throw new ICloudError('read', 'The iCloud connections could not be read')
  const total: Record<string, number> = { accounts: 0, busy: 0, problems: 0, waiting: 0, ...emptyCounts() }
  for (const r of rows ?? []) {
    if (!(await isAppUser(r.user_id))) continue
    total.accounts++
    try {
      const result = await drainAccount(db, r.user_id, await openCreds(db, r.user_id, r), r.area_calendars ?? {}, r.calendar_home_url ?? null, { look: true })
      if ('busy' in result) { total.busy++; continue }
      await clearRunProblem(db, r.user_id)
      // The timer names no rows (`items` are only a save's), so only counts are added up.
      const { readBack, imported, items: named, ...counts } = result
      void named
      for (const [k, v] of Object.entries(counts)) total[k] = (total[k] ?? 0) + v
      total.readBackApplied = (total.readBackApplied ?? 0) + readBack.applied
      total.readBackFailed = (total.readBackFailed ?? 0) + readBack.failed
      total.importApplied = (total.importApplied ?? 0) + imported.applied
      total.importFailed = (total.importFailed ?? 0) + imported.failed
    } catch (e) {
      total.problems++
      const message = stepFailureText(e)
      await db.from('icloud_credentials').update({ last_error: message }).eq('user_id', r.user_id)
      if (e instanceof ICloudError && e.code === 'auth') await notifySignInFailed(db, r.user_id)
      console.error(`icloud-calendar cron: ${e instanceof ICloudError ? e.code : `unexpected ${faultFrames(e)}`}`)
    }
  }
  return total
}

/** The test calendar is the one the app made: exactly the address it builds (never a suffix test on a URL). */
function isAppsTestCalendar(r: { test_calendar_url: string | null; calendar_home_url: string | null }): boolean {
  if (!r.test_calendar_url || !r.calendar_home_url) return false
  try { return r.test_calendar_url === new URL(TEST_SLUG, r.calendar_home_url).toString() } catch { return false }
}

/** Connecting iCloud needs a sign-in this recent. */
const FRESH_SIGN_IN_MS = 10 * 60_000
const FRESH_SIGN_IN_TEXT = 'For safety, connecting Apple Calendar needs a password sign-in in the last 10 minutes: confirm your password in the card, then connect again'

/** When this session signed in with the password (the app's only sign-in): its entry in Supabase's `amr` claim,
 *  kept through token refreshes, so a refreshed stolen token still shows the old sign-in. Never another method's
 *  time — a stolen session can verify a new second factor and stamp that "now". Read only after getUser checked the token. */
function signedInAt(jwt: string): number | null {
  try {
    const part = jwt.split('.')[1] ?? ''
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')))
    const times = (Array.isArray(claims.amr) ? claims.amr : [])
      .filter((m: { method?: unknown }) => m?.method === 'password')
      .map((m: { timestamp?: unknown }) => Number(m?.timestamp)).filter(Number.isFinite)
    return times.length ? Math.max(...times) * 1000 : null
  } catch {
    return null
  }
}

// Constant-time secret check (security review 26.10.2026): both sides are
// hashed to the same length first, so the answer time shows neither the
// secret's length nor how much of it matched. Never log either value.
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [a, b] = await Promise.all([hash(given), hash(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function osloTomorrow(now: Date): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
  return nextDay(today)
}

// ── The invite test's requests (25.11.2026; the pure rules are in <invite-test> above) ──────────────────────
// Browser callers only (getUser + isAppUser, checked before any action runs); never the timer, never the assistant.

const INVITE_ACTIONS = ['inviteCheck', 'inviteSend', 'inviteRewrite', 'inviteRemoveGuest', 'inviteDelete'] as const
type InviteAction = typeof INVITE_ACTIONS[number]
const isInviteAction = (a: string): a is InviteAction => (INVITE_ACTIONS as readonly string[]).includes(a)

/** What the card shows: the event as iCloud has it now (no address of the calendar, no password). */
interface InviteState {
  exists: boolean
  ours: boolean
  day: string | null
  sequence: number | null
  etag: string | null
  scheduleTag: string | null
  organizer: string | null
  guests: InviteReadGuest[]
  /** Send / Rewrite / Remove guest used today, of INVITE_DAY_CAP. */
  used: number
  cap: number
}

/** A refusal in the app's own words (400), never iCloud's body. */
class InviteRefusal extends Error {}

/** The account's own addresses, read now from iCloud: the principal, then its calendar-user-address-set. */
async function accountAddresses(c: Creds): Promise<{ organizer: string; own: string[] }> {
  const a = await propfind(c, ICLOUD_ROOT, '<d:current-user-principal/>', '0')
  const href = xmlText(a.responses[0]?.props ?? '', 'href')
  if (!href) throw new ICloudError('discovery', 'iCloud did not say where the account is')
  const principal = new URL(href, a.url).toString()
  if (!isICloudUrl(principal)) throw new ICloudError('not_icloud', 'iCloud pointed outside icloud.com — stopped')
  const b = await propfind(c, principal, '<c:calendar-user-address-set/>', '0')
  const { organizer, own } = calendarUserAddresses(b.responses[0]?.props ?? '')
  if (!organizer) throw new InviteRefusal('iCloud gave no email address for your account — nothing sent')
  return { organizer, own }
}

/** The test event as iCloud has it now: gone, or its text, version and Schedule-Tag. Refused when iCloud answers for
 *  another place than the one built. */
async function readInvite(c: Creds, url: string): Promise<{ gone: true } | { gone: false; ics: string; etag: string | null; scheduleTag: string | null }> {
  const r = await dav(c, 'GET', url)
  if (new URL(r.url).pathname !== new URL(url).pathname) throw new ICloudError('redirect', 'iCloud answered for another place — stopped')
  if (r.status === 404 || r.status === 410) return { gone: true }
  if (r.status !== 200) throw new ICloudError('read', `iCloud answered ${r.status} when the test event was read`)
  return { gone: false, ics: r.text, etag: validEtag(r.etag), scheduleTag: scheduleTagOf(r.scheduleTag) }
}

async function inviteUsed(db: Db, userId: string): Promise<number> {
  const { data, error } = await db.rpc('icloud_invite_test_used', { p_user: userId })
  if (error || typeof data !== 'number') throw new InviteRefusal('The invite test needs migration 209 — it runs with the next deploy')
  return data
}

/** One Send / Rewrite / Remove guest, counted by the database before anything goes to iCloud (an attempt counts even
 *  when iCloud then fails: it may have sent mail). Fails closed. */
async function reserveInvite(db: Db, userId: string, action: 'send' | 'rewrite' | 'remove'): Promise<void> {
  const { data, error } = await db.rpc('icloud_invite_test_reserve', { p_user: userId, p_action: action })
  if (error) throw new InviteRefusal('The invite test needs migration 209 — it runs with the next deploy')
  if (typeof data !== 'number') throw new InviteRefusal(`${INVITE_DAY_CAP} invite test actions today — the most a day. Try again tomorrow`)
}

async function inviteState(db: Db, c: Creds, userId: string, url: string): Promise<InviteState> {
  const now = await readInvite(c, url)
  const used = await inviteUsed(db, userId)
  const empty = { exists: false, ours: false, day: null, sequence: null, etag: null, scheduleTag: null, organizer: null, guests: [], used, cap: INVITE_DAY_CAP }
  if (now.gone) return empty
  const read = inviteEventOf(now.ics)
  if (!read) return { ...empty, exists: true, etag: now.etag, scheduleTag: now.scheduleTag }
  return {
    exists: true, ours: read.ours, day: read.day, sequence: read.sequence === 'bad' ? null : read.sequence,
    etag: now.etag, scheduleTag: now.scheduleTag, organizer: read.organizer ? maskAppleId(read.organizer) : null, guests: read.guests, used, cap: INVITE_DAY_CAP,
  }
}

/** PUT of the test event at its fixed place: a new one only where none is (If-None-Match), a rewrite only over the
 *  version just read (If-Match). */
async function putInvite(c: Creds, url: string, ics: string, match: { create: true } | { etag: string }): Promise<void> {
  const r = await dav(c, 'PUT', url, ics, 'create' in match ? { 'If-None-Match': '*' } : { 'If-Match': match.etag })
  if (r.status === 412) {
    throw new InviteRefusal('create' in match ? 'A test event is there already — Check it, or Delete test first' : 'The test event changed in Apple Calendar just now — Check, then try again')
  }
  if (r.status !== 201 && r.status !== 204) throw new ICloudError('put', `iCloud answered ${r.status} when the test event was written`)
}

/** Rewrite (without = null) or Remove guest: the event as read, carried over exactly, written over that version. */
async function rewriteInvite(db: Db, c: Creds, userId: string, url: string, without: string | null, shown: string | null): Promise<void> {
  if (!shown) throw new InviteRefusal('Tap Check first, so the app knows which version you saw')
  const { organizer } = await accountAddresses(c)
  const now = await readInvite(c, url)
  if (now.gone) throw new InviteRefusal('No test event in Apple Calendar — Send one first')
  // The version the card showed (its ETag): an answer or change since then is the owner's to see first.
  if (now.etag !== shown) throw new InviteRefusal('The event changed since you checked — tap Check')
  const read = inviteEventOf(now.ics)
  if (!read) throw new InviteRefusal('The test event is not one event — not written')
  const plan = inviteRewriteOf(read, organizer, new Date(), without)
  if ('error' in plan) throw new InviteRefusal(plan.error)
  if (!now.etag) throw new InviteRefusal('iCloud gave no version for the test event — not written')
  const ics = inviteObject(plan)
  await reserveInvite(db, userId, without === null ? 'rewrite' : 'remove')
  await putInvite(c, url, ics, { etag: now.etag })
}

/** The invite test's actions. Answers the card's state, or a refusal in the app's own words; nothing is logged but
 *  the error's kind, and the card's "Last problem" is left alone (this is a test of its own). */
async function inviteTest(db: Db, c: Creds, userId: string, areaCals: Record<string, { url?: string }> | null, action: InviteAction, body: Record<string, unknown>,
  freshSignIn: boolean): Promise<{ status: number; body: unknown }> {
  if (!inviteTestOpen(action, osloClock(new Date()).day)) return { status: 400, body: { error: INVITE_TEST_OVER } }
  if (INVITE_FRESH_ACTIONS.includes(action) && !freshSignIn) return { status: 400, body: { error: INVITE_SIGN_IN_TEXT } }
  try {
    const url = inviteEventUrl(areaCals)
    if (!url) return { status: 400, body: { error: 'Make the Personal calendar first: Settings → Calendar → Create' } }
    if (action === 'inviteSend') {
      const picked = inviteGuestsOf(body.guests)
      if ('error' in picked) return { status: 400, body: { error: picked.error } }
      const { organizer, own } = await accountAddresses(c)
      if (inviteOwnGuest(picked.guests, [organizer, ...own])) {
        return { status: 400, body: { error: "An address is one of your own Apple addresses — you can't invite yourself; use another address" } }
      }
      if (!(await readInvite(c, url)).gone) return { status: 400, body: { error: 'A test event is there already — Check it, or Delete test first' } }
      const ics = inviteObject({
        day: nextDay(osloClock(new Date()).day), now: new Date(), organizer,
        guests: picked.guests.map(email => ({ email, partstat: 'NEEDS-ACTION' as const })), sequence: 0,
      })
      await reserveInvite(db, userId, 'send')
      await putInvite(c, url, ics, { create: true })
    } else if (action === 'inviteRewrite') {
      await rewriteInvite(db, c, userId, url, null, validEtag(typeof body.etag === 'string' ? body.etag : null))
    } else if (action === 'inviteRemoveGuest') {
      const guest = inviteEmail(body.guest)
      if (!guest) return { status: 400, body: { error: 'That address is not one the test takes' } }
      await rewriteInvite(db, c, userId, url, guest, validEtag(typeof body.etag === 'string' ? body.etag : null))
    } else if (action === 'inviteDelete') {
      const now = await readInvite(c, url)
      if (!now.gone) {
        if (!inviteEventOf(now.ics)?.ours) return { status: 400, body: { error: "The event at the test's place is not the app's test event — left alone" } }
        // No If-Match when iCloud gave no usable ETag: on purpose, so the test can always be cleaned up (only the fixed
        // place, only an event whose UID is the test's).
        const r = await dav(c, 'DELETE', url, undefined, now.etag ? { 'If-Match': now.etag } : {})
        if (r.status === 412) return { status: 400, body: { error: 'The test event changed in Apple Calendar just now — Check, then try again' } }
        if (r.status >= 300 && r.status !== 404 && r.status !== 410) throw new ICloudError('delete', `iCloud answered ${r.status} when the test event was deleted`)
      }
    }
    return { status: 200, body: await inviteState(db, c, userId, url) }
  } catch (e) {
    if (e instanceof InviteRefusal) return { status: 400, body: { error: e.message } }
    if (e instanceof Error && e.message === INVITE_GUARD) return { status: 400, body: { error: INVITE_GUARD } }
    console.error(`icloud-calendar ${action}: ${e instanceof ICloudError ? e.code : `unexpected ${faultFrames(e)}`}`)
    return { status: e instanceof ICloudError && e.code === 'auth' ? 400 : 502, body: { error: stepFailureText(e) } }
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

Deno.serve(async (req) => {
  const headers = { ...corsHeaders(req.headers.get('origin')), 'Content-Type': 'application/json' }
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return answer({ error: 'POST only' }, 405)

  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())
  // The timer (175): pg_cron sends the sync secret (from Vault), never a user's token. No secret set: refused.
  const syncHeader = req.headers.get('x-sync-secret')
  if (syncHeader !== null) {
    const syncSecret = Deno.env.get('ICLOUD_SYNC_SECRET')
    if (!syncSecret || !(await sameSecret(syncHeader, syncSecret))) return answer({ error: 'forbidden' }, 401)
    try {
      return answer(await drainEveryAccount(db))
    } catch (e) {
      console.error(`icloud-calendar cron: ${e instanceof ICloudError ? e.code : `unexpected ${faultFrames(e)}`}`)
      return answer({ error: 'The timer\'s run failed' }, 502)
    }
  }

  const authHeader = req.headers.get('authorization')
  if (!authHeader) return answer({ error: 'Missing authorization' }, 401)
  const { data: { user }, error: authError } = await db.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authError || !user) return answer({ error: 'Invalid token' }, 401)
  if (!(await isAppUser(user.id))) return answer({ error: 'forbidden' }, 403)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return answer({ error: 'Bad request' }, 400) }
  const action = String(body.action ?? '')

  // The password is read only for the actions that call iCloud.
  const needsPassword = action === 'check' || action === 'changes' || action === 'read' || action === 'setup' || action === 'drain' || action === 'remove' || isInviteAction(action)
    || (isImportAction(action) && action !== 'importCategory')
  const { data: row, error: readError } = await db.from('icloud_credentials')
    .select(`apple_id, ${needsPassword ? 'app_password, ' : ''}calendar_home_url, test_calendar_url, test_sync_token, last_error, last_check, area_calendars, password_sealed, connected_at`)
    .eq('user_id', user.id).maybeSingle() as {
      data: {
        apple_id: string; app_password?: string; calendar_home_url: string | null; test_calendar_url: string | null; test_sync_token: string | null
        last_error: string | null; last_check: unknown; area_calendars: Record<string, { url?: string }> | null; password_sealed: boolean | null; connected_at: string
      } | null
      error: { message: string } | null
    }
  // A failed read is not "not connected": the card would offer Connect, and Apple shows a password only once.
  if (readError) {
    console.error(`icloud-calendar ${action}: read`)
    return answer({ error: /icloud_credentials|last_check|area_calendars|password_sealed/.test(readError.message) ? 'Apple Calendar needs migrations 171 and 172 — they run with the next deploy' : 'The iCloud connection could not be read — try again' }, 502)
  }
  const status = (r: typeof row) => (r
    ? {
        connected: true, appleId: maskAppleId(r.apple_id), connectedAt: r.connected_at, lastError: r.last_error,
        hasTest: !!r.test_calendar_url, testIsApps: isAppsTestCalendar(r), lastCheck: r.last_check ?? null,
        // Derived only: whether each area has its calendar in iCloud, and whether the password is stored sealed.
        areas: Object.fromEntries(AREA_KEYS.map(k => [k, { ready: !!r.area_calendars?.[k]?.url }])),
        passwordSealed: !!r.password_sealed,
      }
    : { connected: false })

  try {
    if (action === 'status') {
      // How the read-back of each area calendar stands (2c): when it last read, and its last problem (no addresses).
      const { data: states } = row ? await db.from('icloud_sync_state').select('area, synced_at, last_error').eq('user_id', user.id) : { data: [] }
      const readBack = Object.fromEntries((states ?? []).map(s => [s.area, { syncedAt: s.synced_at, problem: s.last_error }]))
      // Events that couldn't be sent (an item's own problem, e.g. invitees added on the iPhone): how many, and the newest reason.
      const { data: stuck, count } = row
        ? await db.from('icloud_outbox').select('last_error', { count: 'exact' }).eq('user_id', user.id).not('last_error', 'is', null)
          .order('requested_at', { ascending: false }).limit(1)
        : { data: [], count: 0 }
      return answer({ ...status(row), readBack, notSent: count ? { count, reason: stuck?.[0]?.last_error ?? null } : null })
    }

    if (action === 'connect') {
      // renew: a new app-specific password for the Apple ID already connected (the server has it).
      if (body.renew === true && !row) return answer({ error: 'Apple Calendar is not connected' }, 400)
      const email = body.renew === true && row ? row.apple_id : String(body.appleId ?? '').trim()
      const password = String(body.appPassword ?? '').trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return answer({ error: 'Write the Apple ID email' }, 400)
      if (!isAppSpecificPassword(password)) {
        return answer({ error: 'That is not an app-specific password (four groups of four letters, like abcd-efgh-ijkl-mnop). Never use your Apple ID password here.' }, 400)
      }
      // A stolen session must never point the owner's calendars at another Apple ID, where the timer would keep
      // sending every item after the session is gone (security check, 30.10.2026): connecting needs a sign-in from
      // the last few minutes, and another Apple ID only after Disconnect.
      const signedIn = signedInAt(authHeader.replace('Bearer ', ''))
      if (signedIn === null || Date.now() - signedIn > FRESH_SIGN_IN_MS) return answer({ error: FRESH_SIGN_IN_TEXT }, 400)
      if (row && row.apple_id.toLowerCase() !== email.toLowerCase()) {
        return answer({ error: 'Apple Calendar is connected to another Apple ID — disconnect it first' }, 400)
      }
      // The password is only ever stored sealed: no key, no connect.
      const key = await sealKey(Deno.env.get('ICLOUD_ENC_KEY'))
      if (!key) return answer({ error: keyProblem() }, 400)
      const creds = { email, password }
      const { principal, home } = await discover(creds)
      const sealed = await sealSecret(password, key, user.id)
      const connectedAt = new Date().toISOString()
      if (row) {
        // A new password for the same Apple ID (New app password): its calendars, test calendar and read-back stay.
        const { error } = await db.from('icloud_credentials')
          .update({ app_password: sealed, principal_url: principal, calendar_home_url: home, last_error: null, connected_at: connectedAt })
          .eq('user_id', user.id)
        if (error) throw new ICloudError('store', 'The new password could not be saved')
        return answer(status({ ...row, calendar_home_url: home, last_error: null, password_sealed: true, connected_at: connectedAt }))
      }
      const { error } = await db.from('icloud_credentials').upsert({
        user_id: user.id, apple_id: email, app_password: sealed, principal_url: principal, calendar_home_url: home,
        // Another Apple ID's calendars are not this one's.
        test_calendar_url: null, test_sync_token: null, last_check: null, area_calendars: {}, last_error: null, connected_at: connectedAt,
      }, { onConflict: 'user_id' })
      if (error) throw new ICloudError('store', /icloud_credentials/.test(error.message) ? 'Connecting iCloud needs migrations 171 and 172 — they run with the next deploy' : 'The connection could not be saved')
      await db.from('icloud_sync_state').delete().eq('user_id', user.id)
      return answer(status({
        apple_id: email, calendar_home_url: home, test_calendar_url: null, test_sync_token: null, last_error: null, last_check: null,
        area_calendars: {}, password_sealed: true, connected_at: connectedAt,
      }))
    }

    if (action === 'disconnect') {
      // Apple Calendar is the only calendar (208): after Disconnect new items stay in the app; events already in iCloud
      // stay there (the app never removes them without a connection).
      const { error } = await db.from('icloud_credentials').delete().eq('user_id', user.id)
      if (!error) await db.from('icloud_sync_state').delete().eq('user_id', user.id)
      if (error) throw new ICloudError('store', 'The stored password could not be deleted — try again')
      return answer({ connected: false })
    }

    // Phase 2b-2: an area turned on — its items that want a calendar are queued for Apple Calendar (the drain puts
    // each one). dryRun only counts them, for the preview.
    if (action === 'move') {
      if (!row) return answer({ error: 'Connect iCloud first' }, 400)
      const areaKey = String(body.area ?? '')
      const from = String(body.from ?? 'today')
      if (!(AREA_KEYS as readonly string[]).includes(areaKey) || !(MOVE_FROM as readonly string[]).includes(from)) return answer({ error: 'Bad request' }, 400)
      return answer(await queueAreaMove(db, user.id, areaKey as AreaKey, from as MoveFrom, body.dryRun === true))
    }

    // iPhone calendars (220, §5): a calendar's category for the items brought in from now on (D6) — no iCloud request.
    if (action === 'importCategory') {
      if (!row) return answer({ error: 'Connect iCloud first' }, 400)
      const id = UUID_TEXT(body.calendarId)
      const category = (IMPORT_CATEGORIES as readonly unknown[]).includes(body.category) ? body.category as string : null
      if (!id || !category) return answer({ error: 'Pick a calendar and a category' }, 400)
      const cal = await importCalendarRow(db, user.id, id)
      if (!cal) return answer({ error: 'That calendar is not one of your iPhone calendars' }, 400)
      if (importAreaOf(cal.href, row.area_calendars)) return answer({ error: 'An app calendar keeps its area\'s category' }, 400)
      const { error } = await db.from('icloud_import_calendars').update({ category }).eq('id', cal.id).eq('user_id', user.id)
      if (error) throw new ICloudError('store', 'The category could not be saved — try again')
      return answer({ calendar: await importCalendarOut(db, user.id, { ...cal, category }, row.area_calendars, null) })
    }

    if (!row || !row.app_password) return answer({ error: 'Connect iCloud first' }, 400)
    const creds = await openCreds(db, user.id, { apple_id: row.apple_id, app_password: row.app_password })
    // The invite test (25.11.2026): its own answers and refusals, never the card's "Last problem".
    if (isInviteAction(action)) {
      // Send, Rewrite and Remove guest email someone: a password sign-in in the last 10 minutes, as `connect` asks.
      const signedIn = signedInAt(authHeader.replace('Bearer ', ''))
      const fresh = signedIn !== null && Date.now() - signedIn <= FRESH_SIGN_IN_MS
      const r = await inviteTest(db, creds, user.id, row.area_calendars, action, body, fresh)
      return answer(r.body, r.status)
    }
    // iPhone calendars (220, §5): picking is by the calendar's id, never an address; the address is the server's own.
    if (isImportAction(action)) {
      const importHome = row.calendar_home_url
      if (!isImportICloudUrl(importHome) || !importHome.endsWith('/')) return answer({ error: 'Connect Apple Calendar again: the app does not know where your calendars are' }, 400)
      const signedIn = signedInAt(authHeader.replace('Bearer ', ''))
      const fresh = signedIn !== null && Date.now() - signedIn <= FRESH_SIGN_IN_MS
      try {
        if (action === 'importList') return answer(await importListAction(db, creds, user.id, importHome, row.area_calendars))
        if (action === 'importPick') {
          const id = UUID_TEXT(body.calendarId)
          const category = body.category === undefined ? undefined : (IMPORT_CATEGORIES as readonly unknown[]).includes(body.category) ? body.category as string : null
          if (!id || typeof body.picked !== 'boolean' || category === null) return answer({ error: 'Pick a calendar (and a category)' }, 400)
          // Ticking a calendar brings its events into the app (and edits back to the iPhone): a fresh sign-in, as connect asks.
          if (body.picked && !fresh) return answer({ error: IMPORT_PICK_SIGN_IN_TEXT }, 400)
          const cal = await importCalendarRow(db, user.id, id)
          if (!cal) return answer({ error: 'That calendar is not one of your iPhone calendars' }, 400)
          const area = importAreaOf(cal.href, row.area_calendars)
          // D8: un-ticking only hides its items and pauses its read; ticking again resumes from the stored token.
          const values: Record<string, unknown> = { picked: body.picked, ...(body.picked ? { last_error: null } : {}) }
          if (category !== undefined && !area) values.category = category
          const { error } = await db.from('icloud_import_calendars').update(values).eq('id', cal.id).eq('user_id', user.id)
          // The database's refusal (22023: at most 10 calendars) in its own words.
          if (error?.code === '22023' && /^[\w\s,.'’-]{1,120}$/.test(error.message)) return answer({ error: error.message }, 400)
          if (error) throw new ICloudError('store', 'The calendar could not be saved — try again')
          const saved = await importCalendarRow(db, user.id, id)
          return answer({ calendar: await importCalendarOut(db, user.id, saved ?? cal, row.area_calendars, null) })
        }
        if (action === 'seriesAnswer') {
          const id = UUID_TEXT(body.id)
          const ans = body.answer === 'accept' || body.answer === 'decline' || body.answer === 'ask' ? body.answer : null
          if (!id || !ans) return answer({ error: 'Answer Accept, Decline or Ask again for a repeating event' }, 400)
          return answer(await importSeriesAnswer(db, creds, user.id, importHome, id, ans))
        }
        // heldRelease
        const calendarId = body.calendarId === null ? null : UUID_TEXT(body.calendarId)
        if ((body.calendarId !== null && !calendarId) || typeof body.send !== 'boolean') return answer({ error: 'Send or Keep the held deletes' }, 400)
        if (body.send && !fresh) return answer({ error: IMPORT_SEND_SIGN_IN_TEXT }, 400)
        return answer(await importHeldRelease(db, creds, user.id, importHome, calendarId, body.send))
      } catch (e) {
        if (e instanceof ImportRefusal) return answer({ error: e.message }, 400)
        throw e
      }
    }
    const home = row.calendar_home_url ?? (await discover(creds)).home

    if (action === 'check') {
      const steps: Step[] = []
      const cal = await ensureTestCalendar(creds, home, row.test_calendar_url, steps)
      if (!cal) {
        return answer({ steps, needsCalendar: true, message: 'iCloud refused the check\'s test calendar. The sync doesn\'t use it. To run the full check, add an iCloud calendar called "Lasci Test" on your iPhone.' })
      }
      // Saved before any event is written: whatever fails next, Remove can still find them.
      await db.from('icloud_credentials').update({ test_calendar_url: cal.url, test_sync_token: null }).eq('user_id', user.id)
      const events = checkEvents(osloTomorrow(new Date()), new Date(), APP_URL)
      const written: { ev: CheckEvent; href: string; ok: boolean; status: number }[] = []
      for (const ev of events) {
        const href = new URL(`${ev.uid.replace(/[^a-z0-9-]/gi, '-')}.ics`, cal.url).toString()
        const r = await dav(creds, 'PUT', href, ev.ics)
        written.push({ ev, href, ok: r.status === 201 || r.status === 204, status: r.status })
      }
      steps.push({ step: 'Write the test events', ok: written.every(w => w.ok), detail: `${written.filter(w => w.ok).length} of ${written.length} taken by iCloud` })
      let stored = new Map<string, string>()
      try {
        stored = await multiget(creds, cal.url, written.filter(w => w.ok).map(w => new URL(w.href).pathname))
        steps.push({ step: 'Read them back', ok: stored.size === written.filter(w => w.ok).length, detail: `${stored.size} read back` })
      } catch (e) {
        if (e instanceof ICloudError && e.code === 'auth') throw e
        steps.push({ step: 'Read them back', ok: false, detail: stepFailureText(e) })
      }
      const token = await syncToken(creds, cal.url)
      steps.push({ step: 'Changes since (sync token)', ok: !!token, detail: token ? 'iCloud gave a sync token — "Check changes" can follow your edits' : 'iCloud gave no sync token' })
      const result = {
        steps,
        calendar: cal.name,
        day: osloTomorrow(new Date()),
        events: written.map(w => {
          const ics = stored.get(new URL(w.href).pathname)
          const kept = ics ? keptOf(eventProps(ics)) : null
          return { key: w.ev.key, label: w.ev.label, written: w.ok, status: w.status, kept: kept ? Object.fromEntries(w.ev.expect.map(k => [k, kept[k]])) : null }
        }),
      }
      // Kept so the card still shows what to look for after the trip to the Calendar app (no password or URL in it).
      await db.from('icloud_credentials').update({ test_sync_token: token, last_check: result, last_error: null }).eq('user_id', user.id)
      return answer(result)
    }

    if (action === 'changes') {
      if (!row.test_calendar_url || !row.test_sync_token) return answer({ error: 'Run the Apple check first' }, 400)
      const r = await dav(creds, 'REPORT', row.test_calendar_url,
        `${XML}<d:sync-collection ${NS}><d:sync-token>${escapeXml(row.test_sync_token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
        { Depth: '0' })
      if (r.status !== 207) return answer({ tokenWorked: false, message: `iCloud doesn't report changes this way (it answered ${r.status}) — Phase 2 would read the whole calendar again instead`, changes: [] })
      const parsed = parseMultistatus(r.text)
      const changed = parsed.responses.filter(x => x.status !== 404 && x.href.endsWith('.ics'))
      const removed = parsed.responses.filter(x => x.status === 404)
      const stored = await multiget(creds, row.test_calendar_url, changed.map(x => new URL(x.href, r.url).pathname))
      const changes = [
        ...[...stored.values()].map(ics => ({ kind: 'changed' as const, ...changeOf(eventProps(ics)) })),
        ...removed.map(() => ({ kind: 'removed' as const, title: 'An event', starts: '–' })),
      ]
      await db.from('icloud_credentials').update({ ...(parsed.syncToken ? { test_sync_token: parsed.syncToken } : {}), last_error: null }).eq('user_id', user.id)
      return answer({ tokenWorked: true, changes })
    }

    // Read-only (owner, 29.10.2026: "Build that"): the owner's own calendars, today and the next 6 days,
    // to compare with the iPhone. Nothing is stored or logged — the titles go only to the owner's browser.
    if (action === 'read') {
      const win = readWindow(new Date())
      const list = await propfind(creds, home, '<d:displayname/><d:resourcetype/><a:calendar-color/><c:supported-calendar-component-set/>', '1')
      const found = calendarsOf(list.responses)
      const calendars: { name: string; color: string | null; events: ReadEvent[]; problem: string | null }[] = []
      for (const cal of found.slice(0, MAX_READ_CALENDARS)) {
        const entry = { name: cal.name, color: cal.color, events: [] as ReadEvent[], problem: null as string | null }
        calendars.push(entry)
        try {
          const r = await dav(creds, 'REPORT', new URL(cal.href, list.url).toString(), calendarQuery(win.start, win.end), { Depth: '1' })
          if (r.status !== 207) { entry.problem = `iCloud answered ${r.status}`; continue }
          entry.events = parseMultistatus(r.text).responses.flatMap(x => { const d = xmlText(x.props, 'calendar-data'); return d ? readEventsOf(d) : [] })
        } catch (e) {
          if (e instanceof ICloudError && e.code === 'auth') throw e
          entry.problem = stepFailureText(e)
        }
      }
      const repeats = calendars.flatMap(c => c.events).filter(e => e.repeats)
      const { days, series } = byDay(calendars, win.fromDay, win.toDay)
      await db.from('icloud_credentials').update({ last_error: null }).eq('user_id', user.id)
      return answer({
        fromDay: win.fromDay, toDay: win.toDay,
        // Did iCloud split repeating events into their days (CalDAV expand)? null: nothing repeats this week.
        expanded: repeats.length ? !repeats.some(e => e.series) : null,
        calendars: calendars.map(c => ({ name: c.name, color: c.color, count: c.events.length, problem: c.problem })),
        skipped: Math.max(0, found.length - MAX_READ_CALENDARS),
        // No calendar found: what iCloud listed instead, by kind only (no names, no addresses).
        listing: found.length ? null : listingKinds(list.responses),
        days: days.map(d => ({ day: d.day, events: d.events.slice(0, MAX_READ_PER_DAY), more: Math.max(0, d.events.length - MAX_READ_PER_DAY) })),
        series,
      })
    }

    // Phase 2a: the app's calendars, one per area, made in iCloud or brought up to date (name, colour).
    // No event is written yet. A calendar switched off stays in iCloud as it is.
    if (action === 'setup') {
      const { data: prefsRow, error: prefsError } = await db.from('calendar_prefs').select('prefs').eq('user_id', user.id).maybeSingle()
      if (prefsError) throw new ICloudError('prefs', /calendar_prefs/.test(prefsError.message) ? 'Calendar settings need migration 172 — it runs with the next deploy' : 'The calendar settings could not be read — try again')
      const prefs = readCalendarPrefs(prefsRow?.prefs)
      const known: Record<string, { url?: string }> = { ...(row.area_calendars ?? {}) }
      const areas: { area: AreaKey; name: string; state: 'created' | 'updated' | 'found' | 'off' | 'failed'; detail?: string }[] = []
      for (const key of AREA_KEYS) {
        const area = prefs.areas[key]
        if (!area.enabled) { areas.push({ area: key, name: area.name, state: 'off' }); continue }
        try {
          const placed = await placeAreaCalendar(creds, home, known[key]?.url ?? null, key, area)
          known[key] = { url: placed.url }
          areas.push({ area: key, name: area.name, state: placed.state })
          // What the app wrote (a rename on the iPhone is told from it); a calendar made anew starts its read-back afresh.
          await db.from('icloud_sync_state').upsert({
            user_id: user.id, area: key, written_name: area.name, written_color: area.color.toUpperCase(),
            ...(placed.state === 'created' ? { sync_token: null } : {}),
          }, { onConflict: 'user_id,area' })
        } catch (e) {
          if (e instanceof ICloudError && e.code === 'auth') throw e
          areas.push({ area: key, name: area.name, state: 'failed', detail: stepFailureText(e) })
        }
      }
      // A calendar not made is kept as the last problem until a run makes it, so a reload still says why.
      const notMade = areas.filter(a => a.state === 'failed')
      const lastError = notMade.length ? `${NOT_MADE}: ${notMade.map(a => `${a.name} (${a.detail})`).join('; ')}` : null
      const { error } = await db.from('icloud_credentials').update({ area_calendars: known, last_error: lastError }).eq('user_id', user.id)
      if (error) throw new ICloudError('store', 'The calendars are in iCloud, but the app could not save where they are — run it again')
      // Events that waited for a calendar to exist go now (best effort: the queue is retried anyway).
      await db.from('icloud_outbox').update({ next_try_at: new Date().toISOString(), attempts: 0 }).eq('user_id', user.id)
      return answer({ areas })
    }

    // Phase 2b: what changed goes to Apple Calendar — after a save, when the app opens, and on the timer (175).
    // `look`: also bring calendar names and colours back (the app's opening and the timer; a save skips it, for speed).
    // `items`: the save's own slots and plans, sent first in its order (browser input: 1–3 distinct rows, each a kind
    // from the allow-list and a uuid, refused otherwise; they only pick which of the caller's queued rows go first —
    // never a calendar, area or address).
    if (action === 'drain') {
      const items = drainItemsOf(body.items)
      if (items === null) return answer({ error: 'Bad request' }, 400)
      const result = await drainAccount(db, user.id, creds, row.area_calendars ?? {}, row.calendar_home_url, { look: body.look === true, items })
      if (!('busy' in result)) await clearRunProblem(db, user.id)
      return answer(result)
    }

    if (action === 'remove') {
      if (!row.test_calendar_url) return answer({ removed: null, message: 'No test calendar to remove' })
      // Only the calendar the app made, holding nothing but the check's events, goes whole; otherwise only the check's events go.
      const members = await propfind(creds, row.test_calendar_url, '<d:getetag/>', '1')
      const paths = members.responses.map(m => new URL(m.href, members.url).pathname)
      const self = new URL(row.test_calendar_url).pathname
      // The listing must name the calendar itself (an empty answer proves nothing), and every other entry is a check event.
      const onlyOurs = paths.includes(self) && paths.filter(p => p !== self).every(p => /\/lasci-check-[a-z]+-lasciviens-github-io\.ics$/.test(p))
      let removed: 'calendar' | 'events'
      if (isAppsTestCalendar(row) && onlyOurs) {
        const r = await dav(creds, 'DELETE', row.test_calendar_url)
        if (r.status >= 300 && r.status !== 404) return answer({ error: `iCloud answered ${r.status} — the test calendar is still there` }, 502)
        removed = 'calendar'
      } else {
        for (const ev of checkEvents(osloTomorrow(new Date()), new Date(), APP_URL)) {
          const r = await dav(creds, 'DELETE', new URL(`${ev.uid.replace(/[^a-z0-9-]/gi, '-')}.ics`, row.test_calendar_url).toString())
          if (r.status >= 300 && r.status !== 404) return answer({ error: `iCloud answered ${r.status} — some test events are still there` }, 502)
        }
        removed = 'events'
      }
      await db.from('icloud_credentials').update({ test_calendar_url: null, test_sync_token: null, last_check: null, last_error: null }).eq('user_id', user.id)
      return answer({ removed })
    }

    return answer({ error: 'Unknown action' }, 400)
  } catch (e) {
    // The message names no password, header or account URL (ICloudError texts only).
    const message = stepFailureText(e)
    if (row) await db.from('icloud_credentials').update({ last_error: message }).eq('user_id', user.id)
    console.error(`icloud-calendar ${action}: ${e instanceof ICloudError ? e.code : `unexpected ${faultFrames(e)}`}`)
    // Apple refusing the password is not this app's sign-in failing: 400, never 401.
    return answer({ error: message }, e instanceof ICloudError && e.code === 'auth' ? 400 : 502)
  }
})
