// push-send — signs a VAPID Web Push to every stored subscription and delivers
// it to the phone's lock screen even while the PWA is closed. Every push is a
// notification row first (owner, 03.12.2026, migration 217): this function only
// DELIVERS rows — it takes no title, body or address from its caller. Callers,
// all pg_cron jobs or the server (x-cron-secret === PUSH_CRON_SECRET, acting as
// the single user HEVY_USER_ID):
//   • 'lascis-morning-push' { trigger: 'morning' } — the morning push: today's
//     summary (tasks, next training, supplements; the Today screen's own facts)
//     plus the push_morning notices as one line, itself recorded as a
//     morning_summary notice (217) — one per Oslo day: a second run that day
//     sends none. It first asks the database to
//     turn due release reminders into notices (217) and then sends the push_now
//     ones at once, so a release reminder still arrives with the morning, and
//     last a Monday digest no device took.
//   • 'lascis-supplement-reminders' { trigger: 'supplements' } (160) — each dose
//     claimed becomes a supplement_due notice (217); the doses whose channel is
//     Now go out as the reminder's own push.
//   • 'lascis-notifications-push' and the `claude` function { trigger:
//     'notifications' } (212) — the push_now notices as one push;
//     'lascis-notifications-weekly' ({ trigger: 'notifications', digest:
//     'weekly' }, Monday 08:00 Oslo) the push_weekly digest as one push,
//     recorded as a weekly_digest notice with its words once a device took it.
// verify_jwt = false (config.toml): the caller is checked by a shared secret, not a JWT.
// Expired/gone subscriptions (404/410) are pruned automatically. Only devices still signed in get a push; when that
// list can't be read, none does (fails closed). A failed push is logged with its status code only.
// Every push also carries `unread`, the bell's unread count for the account as the push goes (the app icon's badge:
// public/push-sw.js shows it); a count that can't be had — also one not read within 3 seconds — is left out, never
// guessed, and never stops the push.
// Every push goes in the Declarative Web Push format (pushPayload, below; docs/iphone-web-integration.md → Declarative
// Web Push): the browser itself can show it when the service worker can't run. It never carries `app_badge`.
import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import webpush from 'npm:web-push@3.6.7'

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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })

type AnyRecord = Record<string, unknown>
const todayUTC = () => new Date().toISOString().slice(0, 10)
const dateFromTodayUTC = (d: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10) }


const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey())

const VAPID_PUBLIC  = Deno.env.get('VAPID_PUBLIC_KEY')  ?? ''
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
// RFC 8292 takes an https: URL as the subject too (web-push 3.6.7 accepts
// https: and mailto:) — the public site, never a personal address in the repo.
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'https://lasciviens.github.io/Project_Daily/'
if (VAPID_PUBLIC && VAPID_PRIVATE) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE)

// The next training session as the app reads it (training/plan/nextRule.ts): this account's training tasks from the
// Monday a week ago to 14 days ahead and its weekly training plans' days, every read scoped to the account.
async function nextTrainingFor(userId: string, today: string): Promise<(NextCandidate & { startTime: string | null }) | null> {
  const monday = new Date(Date.parse(`${today}T12:00:00Z`) - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) * 86_400_000)
  const from = new Date(monday.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)
  const to = dateFromTodayUTC(14)
  const [tasks, templates, routines] = await Promise.all([
    supabase.from('tasks').select('title, due_date, due_time, status, closed_reason, hevy_routine_id, hevy_workout_id, first_plan_date, schedule_block_id, occurrence_date, blocks:time_blocks(date, start_time)')
      .eq('user_id', userId).or('hevy_routine_id.not.is.null,source_type.eq.training_session').gte('due_date', from).lte('due_date', to).limit(300),
    supabase.from('schedule_blocks').select('id, title, category, days_of_week, start_time, effective_from, except_dates, repeat_kind, repeat_until')
      .eq('user_id', userId).eq('category', 'training'),
    supabase.from('hevy_routines').select('id, title').eq('user_id', userId),
  ])
  if (tasks.error || templates.error || routines.error) throw tasks.error ?? templates.error ?? routines.error
  const rs = ((routines.data ?? []) as AnyRecord[]).map(r => ({ id: String(r.id), title: String(r.title ?? '') }))
  const byTitle = new Map(rs.map(r => [r.title.trim().toLowerCase(), r.id]))
  const tpl = (templates.data ?? []) as AnyRecord[] as Parameters<typeof trainingCandidatesFrom>[0]['templates']
  const list = trainingCandidatesFrom({ today, to, isOpen: s => ['open', 'in_progress', 'waiting'].includes(s), tasks: (tasks.data ?? []) as AnyRecord[] as Parameters<typeof trainingCandidatesFrom>[0]['tasks'], templates: tpl, routines: rs })
  return pickNextCandidate(list, trainingProgramOrder(tpl, title => byTitle.get(title.trim().toLowerCase()) ?? null), today)
}

// <training-next-rule>
// GENERATED from src/features/training/plan/nextRule.ts by scripts/sync-training-next-shared.mjs — edit the source.
/** A planned training session as "next" reads it. `toDo`: not done, not skipped. `countsUntil`: the last day a
 *  workout still completes it (its week, 167) — a session whose day passed counts only until then. */
interface NextCandidate { title: string; routineId: string | null; date: string; toDo: boolean; countsUntil: string | null }
/** A candidate the server read from the rows: its time, and whether it is done or was skipped (the phone's "2 of 4 sessions
 *  this week": the week's own, skipped left out, as the app's sessionState.weekCount). */
type ServerCandidate = NextCandidate & { startTime: string | null; done: boolean; skipped: boolean }

/** The program's order: the weekly schedule's training plans by their first weekday (Monday first), then time (S22). */
function trainingProgramOrder(templates: readonly { title: string; category?: string | null; days_of_week?: readonly number[] | null; start_time?: string | null }[],
  routineOfTitle: (title: string, startHHMM: string | null) => string | null): string[] {
  const order: string[] = []
  const monFirst = (d: number) => (d + 6) % 7
  const sorted = templates.filter(x => x.category === 'training')
    .map(x => ({ x, first: Math.min(...(x.days_of_week ?? []).map(monFirst)) }))
    .sort((a, b) => a.first - b.first || (a.x.start_time ?? '').localeCompare(b.x.start_time ?? ''))
  for (const t of sorted) {
    const id = routineOfTitle(t.x.title, t.x.start_time ? t.x.start_time.slice(0, 5) : null)
    if (id && !order.includes(id)) order.push(id)
  }
  return order
}

/** Next = the first session still to do: one whose day has come (today's, or a passed one still counting) first, in
 *  the program's order — a missed session before today's (S23); then the later ones by day. */
function pickNextCandidate<T extends NextCandidate>(sessions: readonly T[], order: readonly string[], today: string): T | null {
  const seq = (s: NextCandidate) => { const i = s.routineId ? order.indexOf(s.routineId) : -1; return i < 0 ? order.length : i }
  const due = sessions
    .filter(s => s.toDo && (s.date === today || (s.date < today && s.countsUntil != null && s.countsUntil >= today)))
    .sort((a, b) => seq(a) - seq(b) || a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
  const ahead = sessions
    .filter(s => s.toDo && s.date > today)
    .sort((a, b) => a.date.localeCompare(b.date) || seq(a) - seq(b) || a.title.localeCompare(b.title))
  return due[0] ?? ahead[0] ?? null
}

/** The server's candidates (phone-gateway, push-send), from rows they read with the service role, every one the
 *  account's own: training tasks with their slot's days, and the weekly training plans' days from `today` to `to`
 *  that have no task yet (weekly repeats only — another repeat kind's days are left to its task, made on its day).
 *  Exported names lose `export` in the functions' copies (they are scripts, read by the verify scripts too).
 *  A plan's routine: its task's, else the routine titled like it (case and outer spaces ignored). */
function trainingCandidatesFrom(input: {
  today: string
  /** A task status that is still to do (the app's taskRules.OPEN_STATUSES; each function passes its own copy). */
  isOpen: (status: string) => boolean
  to: string
  tasks: readonly { title: string | null; due_date: string | null; due_time?: string | null; status: string; closed_reason?: string | null; hevy_routine_id?: string | null; hevy_workout_id?: string | null; first_plan_date?: string | null; schedule_block_id?: string | null; occurrence_date?: string | null; blocks?: readonly { date: string | null; start_time?: string | null }[] | null }[]
  templates: readonly { id: string; title: string; category?: string | null; days_of_week?: readonly number[] | null; start_time?: string | null; effective_from?: string | null; except_dates?: readonly string[] | null; repeat_kind?: string | null; repeat_until?: string | null }[]
  routines: readonly { id: string; title: string }[]
}): ServerCandidate[] {
  const addDays = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
  const key = (t: string) => t.trim().toLowerCase()
  const byTitle = new Map(input.routines.map(r => [key(r.title), r.id]))
  const out: ServerCandidate[] = []
  const taken = new Set<string>()
  for (const t of input.tasks) {
    if (t.schedule_block_id && t.occurrence_date) taken.add(`${t.schedule_block_id}:${t.occurrence_date}`)
    const slot = (t.blocks ?? []).map(b => b.date).filter((d): d is string => !!d).sort()[0] ?? null
    const date = slot ?? t.due_date
    if (!date) continue
    const routineId = t.hevy_routine_id ?? byTitle.get(key(t.title ?? '')) ?? null
    const toDo = !t.hevy_workout_id && (input.isOpen(t.status) || (t.status === 'cancelled' && t.closed_reason === 'missed'))
    const done = !!t.hevy_workout_id || t.status === 'done'
    const week = addDays(t.first_plan_date ?? date, 6)
    const late = addDays(date, 6)
    const countsUntil = date >= input.today ? date : t.hevy_routine_id ? (week < late ? week : late) : null
    const start = (t.blocks ?? []).find(b => b.date === date)?.start_time ?? t.due_time ?? null
    out.push({ title: t.title ?? 'Training', routineId, date, toDo, done, skipped: !toDo && !done, countsUntil, startTime: start ? start.slice(0, 5) : null })
  }
  for (const p of input.templates) {
    if (p.category !== 'training' || (p.repeat_kind ?? 'weekly') !== 'weekly') continue
    for (let d = input.today; d <= input.to; d = addDays(d, 1)) {
      const dow = new Date(`${d}T12:00:00Z`).getUTCDay()
      if (!(p.days_of_week ?? []).includes(dow) || (p.effective_from && d < p.effective_from) || (p.repeat_until && d > p.repeat_until)) continue
      if ((p.except_dates ?? []).includes(d) || taken.has(`${p.id}:${d}`)) continue
      out.push({ title: p.title, routineId: byTitle.get(key(p.title)) ?? null, date: d, toDo: true, done: false, skipped: false, countsUntil: d, startTime: p.start_time ? p.start_time.slice(0, 5) : null })
    }
  }
  return out
}
// </training-next-rule>

// <dates-shared>
// GENERATED from src/features/shop/norwayHolidays.ts by scripts/sync-dates-shared.mjs.
// Do not edit here — edit the source and re-run the script.
/* eslint-disable @typescript-eslint/no-unused-vars -- the function uses only part of these modules (linted in src/) */
// src/features/shop/norwayHolidays.ts
const norwayHolidays = (() => {
  // Norway's public holidays (helligdager and the two høytidsdager, 1 and 17 May), computed — never a list of dates:
  // Easter by the anonymous Gregorian algorithm (Meeus/Jones/Butcher), the days that hang on it, and the fixed days.
  // A working day is Monday–Friday and no holiday; a legal deadline that falls on a Saturday, a Sunday or a holiday
  // moves to the next working day (shop_law_rules.to_workday, migration 191). Days are calendar days (yyyy-mm-dd)
  // on Oslo's calendar: no clock or zone takes part. Pure — scripts/verify-shop-stores.cjs checks 2026–2030.

  interface NorwayHoliday {
    /** yyyy-mm-dd */
    day: string
    /** English first, the Norwegian name after it. */
    name: string
  }

  const DAY_MS = 86_400_000
  const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

  /** A real yyyy-mm-dd day as UTC midnight in ms, or null. */
  function dayMs(day: string): number | null {
    const m = DAY_RE.exec(day)
    if (!m) return null
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return iso(ms) === day ? ms : null
  }

  /** Easter Sunday of a Gregorian year (1583–9999), else null. 2026: 05.04.2026. */
  function easterSunday(year: number): string | null {
    if (!Number.isInteger(year) || year < 1583 || year > 9999) return null
    const a = year % 19
    const b = Math.floor(year / 100)
    const c = year % 100
    const d = Math.floor(b / 4)
    const e = b % 4
    const f = Math.floor((b + 8) / 25)
    const g = Math.floor((b - f + 1) / 3)
    const h = (19 * a + b - d - g + 15) % 30
    const i = Math.floor(c / 4)
    const k = c % 4
    const l = (32 + 2 * e + 2 * i - h - k) % 7
    const m = Math.floor((a + 11 * h + 22 * l) / 451)
    const month = Math.floor((h + l - 7 * m + 114) / 31)
    const day = ((h + l - 7 * m + 114) % 31) + 1
    return iso(Date.UTC(year, month - 1, day))
  }

  /** The days that hang on Easter: days after Easter Sunday. */
  const FROM_EASTER: ReadonlyArray<[number, string]> = [
    [-3, 'Maundy Thursday (skjærtorsdag)'],
    [-2, 'Good Friday (langfredag)'],
    [0, 'Easter Sunday (første påskedag)'],
    [1, 'Easter Monday (andre påskedag)'],
    [39, 'Ascension Day (Kristi himmelfartsdag)'],
    [49, 'Whit Sunday (første pinsedag)'],
    [50, 'Whit Monday (andre pinsedag)'],
  ]

  /** The fixed days: month, day. */
  const FIXED: ReadonlyArray<[number, number, string]> = [
    [1, 1, 'New Year\'s Day (første nyttårsdag)'],
    [5, 1, 'Labour Day (arbeidernes dag)'],
    [5, 17, 'Constitution Day (grunnlovsdag)'],
    [12, 25, 'Christmas Day (første juledag)'],
    [12, 26, 'Boxing Day (andre juledag)'],
  ]

  /** Norway's public holidays of a year, in day order ([] outside 1583–9999). */
  function norwayHolidays(year: number): NorwayHoliday[] {
    const easter = easterSunday(year)
    if (!easter) return []
    const e = dayMs(easter) as number
    const out: NorwayHoliday[] = [
      ...FROM_EASTER.map(([n, name]) => ({ day: iso(e + n * DAY_MS), name })),
      ...FIXED.map(([month, day, name]) => ({ day: iso(Date.UTC(year, month - 1, day)), name })),
    ]
    return out.sort((x, y) => x.day.localeCompare(y.day))
  }

  // Each year's days are worked out once (a deadline asks day after day).
  const byYear = new Map<number, ReadonlyMap<string, string>>()
  function holidaysOf(year: number): ReadonlyMap<string, string> {
    let map = byYear.get(year)
    if (!map) {
      if (byYear.size >= 200) byYear.clear()
      map = new Map(norwayHolidays(year).map(h => [h.day, h.name]))
      byYear.set(year, map)
    }
    return map
  }

  /** The holiday's name when `day` is one of Norway's public holidays, else null (also for a day that is no day). */
  function holidayName(day: string): string | null {
    if (dayMs(day) === null) return null
    return holidaysOf(Number(day.slice(0, 4))).get(day) ?? null
  }

  /** Monday–Friday and no public holiday. False for a day that is no day. */
  function isWorkingDay(day: string): boolean {
    const ms = dayMs(day)
    if (ms === null) return false
    const weekday = new Date(ms).getUTCDay()
    return weekday !== 0 && weekday !== 6 && holidayName(day) === null
  }

  /** `day` itself when it is a working day, else the next one (Easter: Thursday 02.04.2026 → Tuesday 07.04.2026). */
  function nextWorkingDay(day: string): string {
    let ms = dayMs(day)
    if (ms === null) throw new Error(`Not a day: ${day}`)
    // A week has five working days and no run of holidays and weekends is longer than five days.
    for (let n = 0; n < 14 && !isWorkingDay(iso(ms)); n++) ms += DAY_MS
    return iso(ms)
  }

  /** The holiday's English name alone ("Christmas Day"), for a calendar's day and a line of text; null on any other day. */
  function holidayShort(day: string): string | null {
    return holidayName(day)?.replace(/ \(.*\)$/, '') ?? null
  }

  /** The day's line about a public holiday today or tomorrow ("Tomorrow is Christmas Day, most shops are closed"); null when
   *  neither is one. `short`: beside a label on a phone ("Tomorrow: Christmas Day · shops closed"). */
  function holidayLine(today: string, short = false): string | null {
    const ms = dayMs(today)
    if (ms === null) return null
    const now = holidayShort(today), next = holidayShort(iso(ms + DAY_MS))
    if (!now && !next) return null
    if (now && next) return short ? `${now}, then ${next} · shops closed` : `Today is ${now} and tomorrow is ${next}, most shops are closed`
    return short ? `${now ? 'Today' : 'Tomorrow'}: ${now ?? next} · shops closed` : `${now ? 'Today' : 'Tomorrow'} is ${now ?? next}, most shops are closed`
  }
  return { holidayLine }
})()
/* eslint-enable @typescript-eslint/no-unused-vars */
// </dates-shared>

// Short, notification-sized morning summary: a title and its lines (joined with " · " in the push, kept as they are in
// the delivery record). Deterministic — no AI, so it's instant and reliable. User-scoped (service role bypasses RLS).
// The summary lines are today's state (the Today screen shows the same); every announcement in the push is a notice
// (`noticeLine`, the push_morning rows) — a wish period starting today is one since 217. Which summary lines go is the
// owner's (217's notification_morning_lines: no row = all of them). Every title a browser wrote passes noticePlain
// (guardian, 03.12.2026: printable only, cut) before it reaches the lock screen.
// A connection that stopped (`stopLine`, 248) comes before everything: a lock screen cuts a push at its end.
async function buildMorning(userId: string, noticeLine = '', stopLine = ''): Promise<{ title: string; lines: string[] }> {
  const today = todayUTC()
  const want = await morningLines(userId)
  const lines: string[] = stopLine ? [stopLine] : []
  // A public holiday today or tomorrow (254, the owner's switch): the shops' day, so before the day's own lines.
  const holiday = want.holidays ? norwayHolidays.holidayLine(osloToday()) : null
  if (holiday) lines.push(`🇳🇴 ${holiday}`)
  if (want.tasks) {
    let tasksLine = 'no tasks planned today'
    try {
      const { data } = await supabase.from('tasks')
        .select('title')
        .eq('user_id', userId).or(`section.eq.today,due_date.eq.${today}`)
        .neq('status', 'cancelled').neq('status', 'done')
        .order('due_time', { ascending: true }).limit(3)
      const n = data?.length ?? 0
      const names = ((data ?? []) as AnyRecord[]).map(t => noticePlain(String(t.title ?? ''), 40)).filter(Boolean).slice(0, 2)
      if (n) tasksLine = `${n} open ${n === 1 ? 'task' : 'tasks'}${names.length ? ` · ${names.join(', ')}` : ''}`
    } catch { /* skip */ }
    lines.push(tasksLine)
  }
  if (want.training) {
    try {
      // The app's "next" (training/plan/nextRule.ts, mirrored below): a missed session still counting before
      // today's, then the later ones by day — within three days.
      const next = await nextTrainingFor(userId, today)
      const name = next ? noticePlain(next.title, 60) : null
      if (next && name && next.date <= dateFromTodayUTC(3)) lines.push(`💪 ${name}`)
    } catch { /* skip */ }
  }
  // Today's supplement doses not taken yet (migration 160; before it the RPC is missing and the line is left out).
  if (want.supplements) {
    try {
      const { data } = await supabase.rpc('supplement_doses', { p_user: userId, p_from: osloToday(), p_to: osloToday() })
      const open = ((data ?? []) as AnyRecord[]).filter(d => d.status === 'due' || d.status === 'upcoming')
      if (open.length) {
        const names = open.slice(0, 3).map(d => `${noticePlain(String(d.title ?? ''), 40) ?? 'A supplement'} ${String(d.dose_time).slice(0, 5)}`).join(', ')
        lines.push(`💊 ${names}${open.length > 3 ? ` +${open.length - 3}` : ''}`)
      }
    } catch { /* skip */ }
  }
  const notices = noticeLine.replace(/^ · /, '')
  if (notices) lines.push(notices)
  return { title: '🌅 Good morning', lines: lines.map(l => noticePlain(l, 300)).filter((l): l is string => !!l) }
}

/** The owner's choice of the morning push's own lines (217, 254); missing table or row → every line, as before. */
async function morningLines(userId: string): Promise<{ tasks: boolean; training: boolean; supplements: boolean; holidays: boolean }> {
  const all = { tasks: true, training: true, supplements: true, holidays: true }
  // `*`: before 254 the row has no `holidays`, and a choice already made (a line switched off) must still count.
  const { data, error } = await supabase.from('notification_morning_lines').select('*').eq('user_id', userId).maybeSingle()
  if (error || !data) return all
  const r = data as AnyRecord
  return { tasks: r.tasks !== false, training: r.training !== false, supplements: r.supplements !== false, holidays: r.holidays !== false }
}

// ── Supplement reminders (migration 160) ───────────────────────────────────
// The day is Oslo's (the doses' clock), never UTC.
const osloToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })

// Hand-mirrored from src/features/supplements/supplementReminder.ts (Deno can't
// import it; scripts/verify-supplement-doses.cjs compares the two) — change both.
// <supplement-reminders>
export interface ReminderDose {
  schedule_id: string
  title:       string
  dose_label:  string
  dose_date:   string
  dose_time:   string
}

/** The address a reminder opens: Food · Today with the dose sheet (one dose, or `due` = the day's open doses). */
export function doseLink(date: string, scheduleId?: string | null, time?: string | null): string {
  const q = new URLSearchParams({ dose: scheduleId || 'due', day: date })
  if (scheduleId && time) q.set('at', time.slice(0, 5))
  return `#/recipes?${q.toString()}`
}

/** The push for the doses due now, or null when none is. `earlier`: that day's doses an earlier push already reminded
 *  of and still open — listed too, because this push replaces that one under the day's tag (review, 14.12.2026: a
 *  newer push must never hide a dose not yet seen). Only doses of the first due dose's day count; each dose once, in
 *  time order. */
export function supplementReminder(doses: readonly ReminderDose[], earlier: readonly ReminderDose[] = []): { title: string; body: string; url: string; tag: string; renotify: true } | null {
  if (doses.length === 0) return null
  const at = (d: ReminderDose) => String(d.dose_time).slice(0, 5)
  const what = (d: ReminderDose) => `${d.title} ${d.dose_label}`
  const day = doses[0].dose_date
  const key = (d: ReminderDose) => `${d.schedule_id}|${d.dose_date}|${at(d)}`
  const seen = new Set<string>()
  const all = [...doses, ...earlier.filter(d => d.dose_date === day)]
    .filter(d => !seen.has(key(d)) && !!seen.add(key(d)))
    .sort((a, b) => (a.dose_date + at(a)).localeCompare(b.dose_date + at(b)))
  const tag = `supplements:${day}`
  if (all.length === 1) {
    const d = all[0]
    return {
      title: `💊 ${what(d)} not taken yet (${at(d)})`,
      body: 'Tap to take it, skip it or snooze it.',
      url: doseLink(d.dose_date, d.schedule_id, at(d)),
      tag,
      renotify: true,
    }
  }
  return {
    title: `💊 ${all.length} supplements not taken yet`,
    body: all.map(d => `${what(d)} (${at(d)})`).join(' · '),
    url: doseLink(day),
    tag,
    renotify: true,
  }
}
// </supplement-reminders>

/** The doses whose reminder is due, stamped as reminded by the claim (one run
 *  at a time), as ONE notification. Missing RPC (before 160) → nothing.
 *  A run whose push no device took (a push service error, or the devices could
 *  not be read) puts its stamps back, so the next run tries again while the
 *  dose's window is open — a 'once' reminder used to be lost for good
 *  (audit 28.10.2026). With no device at all the claim stays, as sendNotices
 *  does (09.12.2026: before, the same reminder could be claimed again every
 *  15 minutes); the dose's notice is in the bell. A push a device took re-opens
 *  each of its doses' notices (223's notify_supplement_reopen). */
async function sendSupplementReminders(userId: string): Promise<{ sent: number; doses: number; devicesUnknown?: true }> {
  const before = await doseReminderStamps(userId)
  // The claim stamps exactly this time, so the undo below finds its own stamps only.
  const stamp = new Date().toISOString()
  const { data, error } = await supabase.rpc('supplement_reminders_claim', { p_user: userId, p_now: stamp })
  if (error) {
    console.error('supplement_reminders_claim failed:', error.message)
    return { sent: 0, doses: 0 }
  }
  // Every word of a dose reaches the lock screen: its title and dose label are the owner's typing (guardian, 03.12.2026).
  const claimed = ((data ?? []) as ReminderDose[]).map(d => ({
    ...d, title: noticePlain(d.title, 40) ?? 'A supplement', dose_label: noticePlain(d.dose_label, 30) ?? '',
  }))
  // Every dose is a notice first (217); only the doses whose channel is Now are pushed here, as the reminder's own push.
  const doses = await pushNowDoses(userId, claimed, stamp)
  if (!doses.length) return { sent: 0, doses: 0 }
  // This push replaces the day's last reminder (one tag a day): the doses that one named and that are still open are
  // listed again, so a newer push never hides an unseen dose (review, 14.12.2026).
  const msg = supplementReminder(doses, await earlierOpenDoses(userId, doses[0].dose_date, stamp))
  if (!msg) return { sent: 0, doses: 0 }
  let res: Delivery = { sent: 0, pruned: 0, devices: 0, devicesUnknown: true }
  try {
    // The badge's count includes the notices this push re-opens once a device took it (reopenDoses, below).
    res = await sendToAll(userId, msg, () => dosesReopened(userId, doses, stamp))
  } finally {
    // Without the state read first there is nothing safe to put back: the stamp stays.
    if (noDeviceTook(res) && before) await unclaimReminders(userId, doses, stamp, before)
  }
  if (res.sent > 0) await reopenDoses(userId, doses, stamp)
  return { sent: res.sent, doses: doses.length, ...(res.devicesUnknown ? { devicesUnknown: true as const } : {}) }
}

/** The day's doses an earlier run already reminded of (stamped before this run's claim) that are still open — not
 *  taken, not skipped, not snoozed past now (supplement_doses, 160). None when they can't be read: the push still goes
 *  with this run's doses (logged by its code only). Every word passes noticePlain, as the claimed doses' do. */
async function earlierOpenDoses(userId: string, day: string, stamp: string): Promise<ReminderDose[]> {
  const { data, error } = await supabase.rpc('supplement_doses', { p_user: userId, p_from: day, p_to: day, p_now: stamp })
  if (error) { console.error(`push-send: the day's earlier doses could not be read (${error.code ?? 'error'})`); return [] }
  const now = Date.parse(stamp)
  return ((data ?? []) as AnyRecord[])
    .filter(d => d.status !== 'taken' && d.status !== 'skipped' && typeof d.last_reminded_at === 'string'
      && Date.parse(d.last_reminded_at) < now && !(typeof d.snoozed_until === 'string' && Date.parse(d.snoozed_until) > now)
      && String(d.dose_date) === day && typeof d.schedule_id === 'string' && /^\d{2}:\d{2}/.test(String(d.dose_time ?? '')))
    .map(d => ({
      schedule_id: d.schedule_id as string, dose_date: day, dose_time: String(d.dose_time),
      title: noticePlain(String(d.title ?? ''), 40) ?? 'A supplement', dose_label: noticePlain(String(d.dose_label ?? ''), 30) ?? '',
    }))
}

/** After a dose push at least one device took: each of its doses' notices is unread again while the dose is still open
 *  (223's notify_supplement_reopen — a repeat reminder for a notice the owner already opened), once per dose. Never
 *  before the push went: a reminder that reached no one re-opens nothing. A failure is logged by its code only. */
async function reopenDoses(userId: string, doses: readonly ReminderDose[], stamp: string): Promise<void> {
  for (const d of doses) {
    const { error } = await supabase.rpc('notify_supplement_reopen', {
      p_user: userId, p_schedule: d.schedule_id, p_date: d.dose_date, p_time: String(d.dose_time).slice(0, 5), p_now: stamp,
    })
    if (error) console.error(`push-send: notify_supplement_reopen failed (${error.code ?? 'error'})`)
  }
}

/** How many of these doses' notices reopenDoses makes unread again once a device took the push: the ones read now, of
 *  the reminder's own Oslo day (notify_supplement_reopen's rule), found by the key the database gives a dose's notice
 *  ('supplement_due:<schedule>:<YYYY-MM-DD>:<HHMM>', 223). They are unread by the time the push is on the phone, so its
 *  count for the app icon's badge includes them. null when it can't be told — a dose of another shape, a read that
 *  failed (logged by its code only): the push then carries no count. */
async function dosesReopened(userId: string, doses: readonly ReminderDose[], stamp: string): Promise<number | null> {
  try {
    const day = new Date(stamp).toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
    const keys: string[] = []
    for (const d of doses) {
      const time = String(d.dose_time)
      if (!NOTICE_UUID.test(String(d.schedule_id)) || !NOTICE_DAY.test(String(d.dose_date)) || !/^\d{2}:\d{2}(:\d{2})?$/.test(time)) return null
      if (d.dose_date === day) keys.push(`supplement_due:${d.schedule_id.toLowerCase()}:${d.dose_date}:${time.slice(0, 2)}${time.slice(3, 5)}`)
    }
    if (!keys.length) return 0
    const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('kind', 'supplement_due').not('read_at', 'is', null).in('dedupe_key', keys)
      .abortSignal(AbortSignal.timeout(COUNT_WAIT_MS))
    if (error || !isCount(count)) {
      console.error(`push-send: the dose notices a push re-opens could not be counted (${error?.code || 'no count'})`)
      return null
    }
    return count
  } catch { return null }
}

/** Writes each claimed dose's supplement_due notice and keeps the doses whose channel is Now (the database stamps
 *  those notices as pushed). A notice that could not be written is still reminded of (the push was the promise); one the
 *  database answers 'settled' (taken before its notice existed, 223) — or any other channel — is not pushed. */
async function pushNowDoses(userId: string, doses: readonly ReminderDose[], stamp: string): Promise<ReminderDose[]> {
  const out: ReminderDose[] = []
  for (const d of doses) {
    const { data, error } = await supabase.rpc('notify_supplement_due', {
      p_user: userId, p_schedule: d.schedule_id, p_date: d.dose_date, p_time: String(d.dose_time).slice(0, 5), p_now: stamp,
    })
    if (error) console.error(`push-send: notify_supplement_due failed (${error.code ?? 'error'})`)
    if (error || data === 'push_now') out.push(d)
  }
  return out
}

type DoseKey = { schedule_id: string; dose_date: string; dose_time: string }
const doseKey = (d: DoseKey) => `${d.schedule_id}|${d.dose_date}|${String(d.dose_time).slice(0, 5)}`

/** The reminder bookkeeping as it was before the claim (yesterday on, so a run at midnight is covered). */
async function doseReminderStamps(userId: string): Promise<Map<string, AnyRecord> | null> {
  const since = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
  const { data, error } = await supabase.from('supplement_dose_state')
    .select('schedule_id, dose_date, dose_time, last_reminded_at, reminders_sent')
    .eq('user_id', userId).gte('dose_date', since)
  if (error) { console.error('push-send: could not read the doses\' reminder state:', error.message); return null }
  return new Map(((data ?? []) as AnyRecord[]).map(r => [doseKey(r as DoseKey), r]))
}

/** Puts back what the claim wrote, only where the row still carries this run's stamp. */
async function unclaimReminders(userId: string, doses: ReminderDose[], stamp: string, before: Map<string, AnyRecord>): Promise<void> {
  for (const d of doses) {
    const prior = before.get(doseKey(d))
    const { error } = await supabase.from('supplement_dose_state')
      .update({ last_reminded_at: prior?.last_reminded_at ?? null, reminders_sent: prior?.reminders_sent ?? 0 })
      .eq('user_id', userId).eq('schedule_id', d.schedule_id).eq('dose_date', d.dose_date).eq('dose_time', d.dose_time)
      .eq('last_reminded_at', stamp)
    if (error) console.error('push-send: could not put a reminder stamp back:', error.message)
  }
}

// ── Notifications (migration 212) ──────────────────────────────────────────
// Hand-mirrored from src/features/notifications/notificationKinds.ts (Deno can't
// import it; scripts/verify-notifications.cjs compares the two) — change both.
// A notice row has no text and no URL: the words and the address come from here.
// <notification-text>
export type NoticeKind =
  | 'shop_bought_draft' | 'follow_new_title' | 'follow_trailer' | 'sign_in_expiring' | 'sign_in_failed'
  | 'claude_key_expiring' | 'claude_key_rejected'
  | 'release_reminder' | 'supplement_due' | 'weekly_report_ready' | 'weekly_report_failed' | 'ai_rolled_back'
  | 'wish_period_start' | 'morning_summary' | 'weekly_digest'
  | 'season_announced' | 'season_premiere' | 'title_trailer' | 'cinema_date' | 'streaming_arrival' | 'digital_release'
  | 'icloud_series_new' | 'icloud_held' | 'icloud_import_changed'
  | 'day_story_ready' | 'connection_stopped'
  | 'subscription_renews' | 'return_ends' | 'warranty_ends' | 'important_date'
export type NoticeService = 'psn' | 'trakt' | 'strava' | 'google' | 'icloud' | 'anthropic' | 'tmdb'
  | 'apple_health' | 'kobo' | 'odin' | 'shop_prices'
export type NoticePush = 'push_now' | 'push_morning' | 'push_weekly'

/** Every kind once, as the values a database filter takes: push-send counts the unread notices of exactly these for the
 *  app icon's badge, the rows the bell counts (NOTICE_KIND_SET; verify-app-badge compares the two). A kind missing
 *  here, or one too many, does not compile. */
const NOTICE_KIND_FLAGS: Record<NoticeKind, true> = {
  shop_bought_draft: true, follow_new_title: true, follow_trailer: true, sign_in_expiring: true, sign_in_failed: true,
  claude_key_expiring: true, claude_key_rejected: true,
  release_reminder: true, supplement_due: true, weekly_report_ready: true, weekly_report_failed: true, ai_rolled_back: true,
  wish_period_start: true, morning_summary: true, weekly_digest: true,
  season_announced: true, season_premiere: true, title_trailer: true, cinema_date: true, streaming_arrival: true,
  digital_release: true,
  icloud_series_new: true, icloud_held: true, icloud_import_changed: true,
  day_story_ready: true, connection_stopped: true,
  subscription_renews: true, return_ends: true, warranty_ends: true, important_date: true,
}
export const NOTICE_KIND_NAMES = Object.keys(NOTICE_KIND_FLAGS) as NoticeKind[]

/** What a notice says and where it leads come only from these facts (a row's codes and its thing's name). */
export interface NoticeFacts {
  kind: NoticeKind
  service: NoticeService | null
  /** The day it is about (YYYY-MM-DD): a sign-in's or key's end, a release (in cinemas, or digitally), a dose's day, a
   *  report's week, a wish's start, the day a day story tells, the day a stopped connection last worked, a renewal's, a return's or a
   *  warranty's last day, an important date's next day. */
  due_on: string | null
  /** The thing's name, read from its own table (a Shop thing, a film, a supplement, a wish); null when it is gone. */
  subject: string | null
  /** The thing's id (a uuid column, checked again where an address is built): the weekly report's and a repeating
   *  iPhone event's address use it. */
  link_id?: string | null
  /** What the id names (221: a repeating iPhone event's notice names the series or its calendar; a held delete names
   *  the calendar or nothing). Compared with fixed words only, never put in an address. */
  link_kind?: string | null
  /** The notice's own id: a single notice's push carries it in its address and its tag, so tapping the push reads that
   *  notice (checked as a uuid). */
  id?: string | null
  /** A short extra from server data: a dose's time and amount ("08:00 · 5 g"), a wish period's count, a season
   *  ("Season 3"), a streaming service's name, a repeat in words ("Every week on Mon"), a count of waiting repeats or
   *  of held deletes, a let-go reason code (calendar_gone, rule_unsupported, app_deletes), a digital release's moment
   *  (ahead: written before its day; out: written once it had come), what renews ("Extra · 129 NOK"), which right ends
   *  (complaint, extra), an important date's kind and years ("birthday:40", "other"). */
  extra?: string | null
  /** A film's or show's TMDB id (the film and TV kinds: the center's panel reads the title by it, checked again there;
   *  never part of an address since 21.12.2026). */
  subject_tmdb?: number | null
  /** Whether that id is a film or a show. */
  subject_media?: 'movie' | 'tv' | null
}

export const NOTICE_SERVICE_NAMES: Record<NoticeService, string> = {
  psn: 'PlayStation', trakt: 'Trakt', strava: 'Strava', google: 'Google', icloud: 'Apple Calendar', anthropic: 'Anthropic', tmdb: 'TMDB',
  apple_health: 'Apple Health', kobo: 'Kobo', odin: 'Odin 3', shop_prices: 'Shop prices',
}

/** The connections the daily check watches (248's connection_watch, the same codes): the name a stop is told by, what has
 *  not happened since it last worked and, where its card is not the place to look, the second line. "Not fully" where a
 *  part of the sync can fail while the rest goes on: true when nothing gets through too. */
export const NOTICE_WATCHED: Partial<Record<NoticeService, readonly [name: string, not: string, next?: string]>> = {
  google: ['Google Tasks', 'has not fully synced'],
  icloud: ['Apple Calendar', 'has not fully synced'],
  trakt: ['Trakt', 'has not fully synced'],
  apple_health: ['Apple Health', 'has sent nothing', 'Open Health Auto Export on the iPhone'],
  kobo: ['Kobo', 'has not synced', 'Not in use? Then all is well'],
  odin: ['Odin 3', 'has not synced', 'Not in use? Then all is well'],
  tmdb: ['Film and TV news', 'has not been checked'],
  shop_prices: ['Shop prices', 'have not been read'],
  anthropic: ['Day notes', 'have not been written', 'Yesterday’s Diary says why'],
}

const noticeDays = (today: string, day: string) =>
  Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
const noticeDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
const noticeAddDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const NOTICE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTICE_DAY = /^\d{4}-\d{2}-\d{2}$/
/** The kinds about one film or show (218's five, 242's digital release, the follows' two, the release reminder): their
 *  notice opens on its own row in the center, with the title's details (21.12.2026: NoticeMediaPanel), and their push
 *  lands there. */
export const NOTICE_MEDIA_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>(['season_announced', 'season_premiere', 'title_trailer',
  'cinema_date', 'streaming_arrival', 'digital_release', 'follow_new_title', 'follow_trailer', 'release_reminder'])
/** A repeating iPhone event's extra when the app can't follow its repeat (221's icloud_import_notice_extra, word for
 *  word): only Decline is offered. */
export const NOTICE_SERIES_UNSUPPORTED = 'The app can’t follow this repeat yet'
/** A count the server put in the extra (221: waiting repeats, held deletes); null when it is not one. */
const noticeCount = (extra: string | null | undefined): number | null => (extra && /^\d{1,6}$/.test(extra) ? Number(extra) : null)
/** Why the import let something go (221's reason code in the extra; else what the link names). */
const noticeChange = (n: Pick<NoticeFacts, 'extra' | 'link_kind'>): 'calendar_gone' | 'rule_unsupported' | 'app_deletes' =>
  n.extra === 'calendar_gone' || n.extra === 'rule_unsupported' || n.extra === 'app_deletes' ? n.extra
    : n.link_kind === 'icloud_import_calendar' ? 'calendar_gone' : n.link_kind === 'icloud_import_series' ? 'rule_unsupported' : 'app_deletes'

/** "today", "tomorrow", "in 7 days" or "on 10.12.2026" (passed), from the day it ends. */
export function noticeWhen(today: string, day: string): string {
  const left = noticeDays(today, day)
  if (left < 0) return `on ${noticeDate(day)}`
  if (left === 0) return 'today'
  if (left === 1) return 'tomorrow'
  return `in ${left} days`
}

/** An important date's kind and its years, from the server's extra ("birthday:40", "other"); another day when it is neither. */
function noticeYearly(extra: string | null | undefined): { kind: 'birthday' | 'anniversary' | 'other'; years: number | null } {
  const m = /^(birthday|anniversary|other)(?::(\d{1,3}))?$/.exec(extra ?? '')
  return { kind: (m?.[1] ?? 'other') as 'birthday' | 'anniversary' | 'other', years: m?.[2] ? Number(m[2]) : null }
}

/** A release's words (122's reminder wording): "comes out tomorrow", "in 2 weeks", "in about a month"; "is out today". */
function releaseWords(today: string, day: string): string {
  const left = noticeDays(today, day)
  if (left < 0) return `came out on ${noticeDate(day)}`
  if (left === 0) return 'is out today'
  const weeks = Math.round(left / 7)
  return `comes out ${left === 1 ? 'tomorrow' : left >= 28 ? 'in about a month' : left >= 7 ? `in ${weeks} week${weeks === 1 ? '' : 's'}` : `in ${left} days`}`
}

const watched = (s?: NoticeService | null) => (s && Object.hasOwn(NOTICE_WATCHED, s) ? NOTICE_WATCHED[s] : undefined)
const serviceName = (s: NoticeService | null) => (s ? NOTICE_SERVICE_NAMES[s] ?? 'A service' : 'A service')

/** The notice's one line, in English (`today` is the reader's day, YYYY-MM-DD). */
export function noticeTitle(n: NoticeFacts, today: string): string {
  switch (n.kind) {
    case 'shop_bought_draft': return 'Bought through a plan: check the purchase'
    case 'follow_new_title': return 'New film from a follow'
    case 'follow_trailer': return 'New trailer from a follow'
    case 'sign_in_expiring': return `${serviceName(n.service)} sign-in ends ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    // TMDB is the server's read token (media alerts, 218), not a sign-in of the owner's.
    case 'sign_in_failed': return n.service === 'tmdb' ? 'TMDB needs a working key' : `${serviceName(n.service)} needs you to sign in again`
    case 'claude_key_expiring': return `Claude API key ends ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    case 'claude_key_rejected': return 'Anthropic rejected the Claude API key'
    case 'release_reminder': return `${n.subject ?? 'A title you follow'} ${n.due_on ? releaseWords(today, n.due_on) : 'comes out soon'}`
    case 'supplement_due': return `${n.subject ?? 'A supplement'} not taken yet`
    case 'weekly_report_ready': return 'Weekly report is ready'
    case 'weekly_report_failed': return 'The weekly report could not be made'
    case 'ai_rolled_back': return 'AI learning rolled back'
    case 'day_story_ready': return 'Your day’s notes are ready'
    // 248: "Apple Health has sent nothing since 21.12.2026".
    case 'connection_stopped': {
      const [name, not] = watched(n.service) ?? ['A connection', 'has not worked']
      return `${name} ${not} ${n.due_on ? `since ${noticeDate(n.due_on)}` : 'for a while'}`
    }
    case 'wish_period_start': {
      // The old morning line's words: "This winter starts today — 3 things on your list".
      const left = n.due_on ? noticeDays(today, n.due_on) : 0
      const name = n.subject ?? 'A wish period'
      return left < 0 && n.due_on ? `${name} started on ${noticeDate(n.due_on)}` : `${name} starts today${n.extra ? ` — ${n.extra}` : ''}`
    }
    // 254: "Netflix renews in 3 days". The message leads and the thing follows where its name can be long: a phone cuts
    // a line at its end.
    case 'subscription_renews': {
      const past = !!n.due_on && noticeDays(today, n.due_on) < 0
      return `${n.subject ?? 'A subscription'} ${past ? 'renewed' : 'renews'} ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    }
    case 'return_ends': case 'warranty_ends': {
      const past = !!n.due_on && noticeDays(today, n.due_on) < 0
      const what = n.kind === 'return_ends' ? 'Return period' : n.extra === 'extra' ? 'Extra warranty' : 'Complaint right'
      return `${what} ${past ? 'ended' : 'ends'} ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}: ${n.subject ?? 'a thing no longer on the list'}`
    }
    // 254: "Ola Nordmann’s birthday in 7 days"; a name that says birthday itself stays as typed.
    case 'important_date': {
      const name = n.subject ?? 'An important date'
      const what = n.subject && noticeYearly(n.extra).kind === 'birthday' && !/birthday/i.test(name) ? `${name}’s birthday` : name
      return `${what} ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    }
    // The day is the center's day heading (the row holds only the day: no text).
    case 'morning_summary': return 'Morning summary'
    case 'weekly_digest': return 'Weekly digest'
    // 218: "Severance: Season 3 announced", "Severance Season 3 starts 14.03.2027", "New trailer: Dune: Part Three",
    // "Dune: Part Three in Norwegian cinemas 18.12.2026", "Dune: Part Two is now on Netflix".
    case 'season_announced': return `${n.subject ?? 'A show'}: ${n.extra ?? 'New season'} announced`
    case 'season_premiere': {
      const season = `${n.subject ?? 'A show'} ${n.extra ?? 'New season'}`
      if (!n.due_on) return `${season} starts soon`
      return noticeDays(today, n.due_on) < 0 ? `${season} started ${noticeDate(n.due_on)}` : `${season} starts ${noticeDate(n.due_on)}`
    }
    case 'title_trailer': return `New trailer: ${n.subject ?? 'a title in your library'}`
    case 'cinema_date': return `${n.subject ?? 'A film'} in Norwegian cinemas ${n.due_on ? noticeDate(n.due_on) : 'soon'}`
    case 'streaming_arrival': return `${n.subject ?? 'A title'} is now on ${n.extra ?? 'a streaming service'}`
    // 242: written ahead of its day (the extra is the server's fixed code "ahead"), "The Quiet Harbour: digital in
    // Norway 14.02.2027" (short: a phone's row keeps the day in sight); written once the day had come, "The Quiet
    // Harbour: out digitally in Norway". Never the reader's day: a notice's words don't change after it was written.
    case 'digital_release': {
      const film = n.subject ?? 'A film'
      return n.extra === 'ahead' ? `${film}: digital in Norway ${n.due_on ? noticeDate(n.due_on) : 'soon'}` : `${film}: out digitally in Norway`
    }
    // 221: "New repeating event: Gym"; "8 repeating events on Home wait for your answer" (the count is live).
    case 'icloud_series_new': {
      if (n.link_kind === 'icloud_import_series') return `New repeating event: ${n.subject ?? 'an iPhone event'}`
      const left = noticeCount(n.extra), cal = n.subject ?? 'your iPhone'
      if (left === null) return `Repeating events on ${cal} wait for your answer`
      if (left === 0) return `No repeating events on ${cal} wait any more`
      return left === 1 ? `1 repeating event on ${cal} waits for your answer` : `${left} repeating events on ${cal} wait for your answer`
    }
    // 221: "Held back: 34 events deleted from Home on the iPhone"; "Held back: 21 deletes to Apple Calendar".
    case 'icloud_held': {
      const count = noticeCount(n.extra)
      if (n.link_kind === 'icloud_import_calendar') {
        return `Held back: ${count ?? 'many'} event${count === 1 ? '' : 's'} deleted from ${n.subject ?? 'a calendar'} on the iPhone`
      }
      return `Held back: ${count ?? 'many'} delete${count === 1 ? '' : 's'} to Apple Calendar`
    }
    // 221: the import let something go — the reason is a fixed code (the link kind says the same when it is missing).
    case 'icloud_import_changed': {
      const why = noticeChange(n)
      if (why === 'app_deletes') return 'The app deleted iPhone events today'
      return why === 'calendar_gone'
        ? `${n.subject ?? 'An iPhone calendar'} is gone from your iPhone`
        : `Repeat changed on the iPhone: ${n.subject ?? 'an iPhone event'}`
    }
    default: return 'Notification'
  }
}

/** The second line: the thing's name, else what to do. */
export function noticeDetail(n: NoticeFacts): string {
  switch (n.kind) {
    case 'release_reminder': return n.due_on ? `Release date ${noticeDate(n.due_on)}` : 'Release date not known'
    case 'supplement_due':
      if (n.extra) return n.due_on ? `${n.extra} · dose of ${noticeDate(n.due_on)}` : n.extra
      return n.due_on ? `Dose of ${noticeDate(n.due_on)} · take, skip or snooze it` : 'Take, skip or snooze it'
    case 'weekly_report_ready': case 'weekly_report_failed':
      return n.due_on ? `Week ${noticeDate(n.due_on)} – ${noticeDate(noticeAddDays(n.due_on, 6))}` : 'Last week'
    case 'ai_rolled_back': return `A change${n.subject ? ` for ${n.subject}` : ''} made more corrections, so the earlier setup is back`
    // 226: the day the story tells; the row opens that day's Diary.
    case 'day_story_ready': return n.due_on ? noticeDate(n.due_on) : 'In the Diary'
    case 'connection_stopped': return watched(n.service)?.[2] ?? 'See its card in Settings → Subscriptions'
    // 254: the day, and what renews, or how many years it is.
    case 'subscription_renews': return [n.due_on ? noticeDate(n.due_on) : null, n.extra].filter(Boolean).join(' · ')
    case 'return_ends': case 'warranty_ends': return n.due_on ? `Last day ${noticeDate(n.due_on)}` : ''
    case 'important_date': {
      const { kind, years } = noticeYearly(n.extra)
      const word = years === null ? null : kind === 'birthday' ? `Turns ${years}` : `${years} year${years === 1 ? '' : 's'}`
      return [word, n.due_on ? noticeDate(n.due_on) : null].filter(Boolean).join(' · ')
    }
    // The title says it all (its name and count): no second line.
    case 'wish_period_start': return ''
    // The push's first line as it was sent (its delivery record); none before the record was kept.
    case 'morning_summary': case 'weekly_digest': return n.extra ?? ''
    // The title names the thing (218): the second line says where the news comes from or what follows.
    case 'season_announced': return n.due_on ? `Starts ${noticeDate(n.due_on)}` : 'Start date not announced yet'
    case 'season_premiere': return 'Start date on TMDB · a reminder follows it'
    case 'title_trailer': return 'Open the title to watch it'
    case 'cinema_date': return 'Norwegian release date on TMDB · tickets usually open before it'
    case 'streaming_arrival': return 'Streaming in Norway'
    // 242: the second line carries the whole fact — what, where, the day — and fits a phone's row, so a long film name
    // that cuts the title never hides it.
    case 'digital_release': {
      const what = n.extra === 'ahead' ? 'Digital release in Norway' : 'Out digitally in Norway'
      return n.due_on ? `${what} · ${noticeDate(n.due_on)}` : what
    }
    // 221: the repeat in words (or that the app can't follow it); the buttons are on the row. A calendar's grouped
    // notice lists each one with its buttons under the row (NotificationList), and Settings → Calendar lists them all.
    case 'icloud_series_new':
      return n.link_kind === 'icloud_import_series' ? (n.extra ?? 'Accept or decline it') : 'Accept or decline each one'
    // Short enough for one line on the phone: the row opens Settings → Calendar, where the iPhone calendars card is.
    case 'icloud_held':
      return n.link_kind === 'icloud_import_calendar' ? 'Nothing was deleted in the app' : 'Send or Keep them in Settings'
    case 'icloud_import_changed': {
      const why = noticeChange(n)
      if (why === 'app_deletes') return 'Said once a day · Activity lists each one'
      return why === 'calendar_gone' ? 'Its items stay in the app, hidden' : 'The app can’t follow it · kept as it was'
    }
    default: break
  }
  if (n.subject) return n.subject
  switch (n.kind) {
    case 'shop_bought_draft': return 'The thing is not on the list any more'
    case 'follow_new_title': case 'follow_trailer': return 'The film is not in What’s new any more'
    case 'sign_in_expiring': return n.due_on ? `Ends ${noticeDate(n.due_on)} · renew it in Settings → Subscriptions` : 'Renew it in Settings → Subscriptions'
    case 'sign_in_failed': return n.service === 'tmdb'
      ? 'Film and TV alerts are paused · put a working token in TMDB_READ_TOKEN (Supabase → Edge Functions → Secrets)'
      : 'Connect it again in Settings → Subscriptions'
    case 'claude_key_expiring': return n.due_on ? `Ends ${noticeDate(n.due_on)} · make a new key in the Anthropic Console` : 'Make a new key in the Anthropic Console'
    case 'claude_key_rejected': return 'Put a working key in ANTHROPIC_API_KEY (Supabase → Edge Functions → Secrets)'
    default: return ''
  }
}

/** The app address a notice leads to (a hash route without the '#'). Fixed per kind: never read from a row. The only
 *  parts that come from the row are typed and checked again here: a day (YYYY-MM-DD: a dose's, a day story's), the
 *  weekly report's uuid, a repeating iPhone event's uuid, a deadline's or an important date's thing's uuid (254) and a
 *  watched connection's code (one of NOTICE_WATCHED's). */
export function noticeRoute(n: Pick<NoticeFacts, 'kind' | 'due_on' | 'link_id' | 'link_kind'> & { service?: NoticeService | null }): string {
  // A film or TV notice lands in the center on its own row, open (owner, 21.12.2026: "those should show more info when
  // clicked (takes me to notification center)"): its push adds notice=<id> (withNoticeId), the center opens that row.
  if (NOTICE_MEDIA_KINDS.has(n.kind)) return '/notifications'
  const id = noticePushId(n.link_id)
  switch (n.kind) {
    case 'shop_bought_draft': return '/shop'
    // 254: the page opens the thing's popup by its id, and takes the id out of the address (useNoticeThingLanding).
    case 'subscription_renews': return `/settings?tab=subscriptions${id ? `&sub=${id}` : ''}`
    case 'return_ends': case 'warranty_ends': return `/shop?view=owned${id ? `&item=${id}` : ''}`
    case 'important_date': return `/dates${id ? `?date=${id}` : ''}`
    case 'supplement_due': return n.due_on && NOTICE_DAY.test(n.due_on) ? `/recipes?dose=due&day=${n.due_on}` : '/recipes'
    case 'weekly_report_ready': return n.link_id && NOTICE_UUID.test(n.link_id) ? `/home?report=${n.link_id.toLowerCase()}` : '/home'
    case 'weekly_report_failed': return '/developer?tab=ai&view=learn&learn=batches'
    case 'ai_rolled_back': return '/developer?tab=ai&view=learned&mem=tuning'
    // 226: that day's Diary (the day checked again; Daily reads ?date= and ?view=diary).
    case 'day_story_ready': return n.due_on && NOTICE_DAY.test(n.due_on) ? `/daily?date=${n.due_on}&view=diary` : '/daily?view=diary'
    case 'wish_period_start': return '/wishes'
    case 'morning_summary': return '/home'
    case 'weekly_digest': return '/notifications'
    // 221: a repeating iPhone event opens its sheet on Settings → Calendar (the uuid checked again); a calendar's
    // waiting list, held deletes and what the import let go are on the iPhone calendars card there (moved from
    // Subscriptions on 11.12.2026; Settings reads an older push's `tab=subscriptions&series=` as Calendar).
    case 'icloud_series_new':
      return n.link_kind === 'icloud_import_series' && n.link_id && NOTICE_UUID.test(n.link_id)
        ? `/settings?tab=calendar&series=${n.link_id.toLowerCase()}` : '/settings?tab=calendar'
    case 'icloud_held': case 'icloud_import_changed': return '/settings?tab=calendar'
    // 248: its card on Settings → Subscriptions (the page looks for it by the same code).
    case 'connection_stopped': return `/settings?tab=subscriptions${watched(n.service) ? `&card=${n.service}` : ''}`
    // The sign-in and key notices: their cards are on Settings → Subscriptions.
    default: return '/settings?tab=subscriptions'
  }
}

/** A notice's id as a push may carry it: a uuid, lower case; null for anything else. */
const noticePushId = (id: string | null | undefined): string | null => (id && NOTICE_UUID.test(id) ? id.toLowerCase() : null)

/** An address with the one notice a push is about (`notice=<id>`): tapping the push reads that notice, as opening its row
 *  does (the app checks it as a uuid again). An id that is not a uuid is left out. Only a single-notice push carries one
 *  (owner, 09.12.2026: "when I open the notification centre it does not show unseen ones.. Some how they disappears." —
 *  the lead's diagnosis: a combined push used to read every notice it named, seen or not). */
export function withNoticeId(address: string, id: string | null | undefined): string {
  const ok = noticePushId(id)
  return ok ? `${address}${address.includes('?') ? '&' : '?'}notice=${ok}` : address
}

/** The credit a push about a streaming service carries (JustWatch's terms, through TMDB's watch providers). */
export const NOTICE_JUSTWATCH_CREDIT = 'Streaming data: JustWatch'

/** One push for the notices a run claimed (212: Now's several are one push, as the weekly digest is); null when there
 *  are none. Its words are also the delivery record of a digest (noticePushLines). Each push has its own tag (what a
 *  newer push with the same tag replaces on the lock screen), so a newer one never hides an unseen older one: a notice's
 *  `notice:<id>`, a combined push's `notices:<its first id>`, the digest's `digest:<day>`. Only a single notice's push
 *  carries its id in the address; a combined push and the digest open the center, where each stays unread until opened. */
export function noticePush(items: readonly NoticeFacts[], digest: 'now' | 'weekly', today: string): { title: string; body: string; url: string; tag: string } | null {
  if (items.length === 0) return null
  // A streaming service is JustWatch's data (via TMDB): a push that carries one credits it (the center's row does so on
  // its own, NotificationList's DATA_CREDIT).
  const credit = items.some(n => n.kind === 'streaming_arrival') ? ` · ${NOTICE_JUSTWATCH_CREDIT}` : ''
  const first = noticePushId(items[0].id)
  if (items.length === 1 && digest === 'now') {
    const n = items[0]
    return { title: `🔔 ${noticeTitle(n, today)}`, body: `${noticeDetail(n)}${credit}`, url: `#${withNoticeId(noticeRoute(n), first)}`, tag: first ? `notice:${first}` : 'notifications' }
  }
  const lines = noticePushLines(items, today)
  return {
    title: digest === 'weekly' ? `🔔 This week: ${items.length} notification${items.length === 1 ? '' : 's'}` : `🔔 ${items.length} notifications`,
    body: `${lines.join(' · ')}${credit}`,
    url: '#/notifications',
    tag: digest === 'weekly' ? `digest:${today}` : first ? `notices:${first}` : 'notifications',
  }
}

/** A push's notices as its lines: two or more stopped connections are one line that says how many, never one each (248:
 *  when the phone was off or the database was down they stop together), and stops come first. */
function noticeFold(items: readonly NoticeFacts[], line: (n: NoticeFacts) => string): string[] {
  const names = items.flatMap(n => (n.kind === 'connection_stopped' ? [watched(n.service)?.[0] ?? 'another'] : []))
  if (!names.length) return items.map(line)
  const rest = items.filter(n => n.kind !== 'connection_stopped').map(line)
  return [names.length > 1 ? `${names.length} connections need a look: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
    : line(items.find(n => n.kind === 'connection_stopped')!), ...rest]
}

/** A combined push's lines: the first four, then how many more. */
export function noticePushLines(items: readonly NoticeFacts[], today: string): string[] {
  const lines = noticeFold(items, n => noticeLine(n, today))
  return lines.length > 4 ? [...lines.slice(0, 4), `+${lines.length - 4} more`] : lines
}

/** A notice as one line of a digest: its title, and the thing's name when the title doesn't carry it already. */
export function noticeLine(n: NoticeFacts, today: string): string {
  const title = noticeTitle(n, today)
  return n.subject && !title.includes(n.subject) ? `${title}: ${n.subject}` : title
}

/** The most of a thing's name a push shows (the bell shows up to 300). */
export const NOTICE_PUSH_SUBJECT_MAX = 60

/** Text as a push may carry it (guardian, 26.11.2026): printable characters only — no control, format or bidi
 *  characters, no line breaks —, spaces folded, at most `max` characters; null when nothing is left. Everything a
 *  browser or a person wrote passes here before it reaches the lock screen (or a delivery record). */
export function noticePlain(s: string | null | undefined, max: number): string | null {
  if (!s) return null
  // Line breaks and tabs become a space first; every other control, format (bidi) or private character goes.
  const t = s.replace(/[\t\n\v\f\r\u0085\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  const chars = [...t]
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : t
}

/** A thing's name as a push may carry it: noticePlain, at most NOTICE_PUSH_SUBJECT_MAX characters. */
export function noticePushSubject(s: string | null): string | null {
  return noticePlain(s, NOTICE_PUSH_SUBJECT_MAX)
}

/** The morning push's line for the connections that have stopped ('' when none). It is the push's FIRST line (248): it is
 *  their one push, and a lock screen cuts a push at its end. */
export function noticeStopLine(items: readonly NoticeFacts[], today: string): string {
  const stops = items.filter(n => n.kind === 'connection_stopped')
  return stops.length ? `🔔 ${noticeFold(stops, n => noticeTitle(n, today))[0]}` : ''
}

/** The morning push's one line for the other notices sent to the morning ('' when none): the first two titles, a title
 *  that repeats counted once ("Wish period starts today (3)"), then how many more. */
export function noticeMorningLine(all: readonly NoticeFacts[], today: string): string {
  const items = all.filter(n => n.kind !== 'connection_stopped')
  if (items.length === 0) return ''
  const counts = new Map<string, number>()
  for (const n of items) { const t = noticeTitle(n, today); counts.set(t, (counts.get(t) ?? 0) + 1) }
  const titles = [...counts].map(([t, c]) => (c > 1 ? `${t} (${c})` : t))
  return ` · 🔔 ${titles.slice(0, 2).join(', ')}${titles.length > 2 ? ` +${titles.length - 2}` : ''}`
}
// </notification-text>

type ClaimedNotice = NoticeFacts & { id: string }

/** The notices of a channel a run claimed (stamped as pushed; one run at a time). Missing RPC (before 212) → none. */
async function claimNotices(userId: string, channel: NoticePush, stamp: string): Promise<ClaimedNotice[]> {
  const { data, error } = await supabase.rpc('notifications_claim', { p_user: userId, p_channel: channel, p_now: stamp })
  if (error) {
    console.error(`push-send: notifications_claim failed (${error.code ?? 'error'})`)
    return []
  }
  return ((data ?? []) as AnyRecord[]).map(r => ({
    id: String(r.id), kind: r.kind as NoticeKind, service: (r.service ?? null) as NoticeService | null,
    due_on: typeof r.due_on === 'string' ? r.due_on : null, subject: noticePushSubject(typeof r.subject === 'string' ? r.subject : null),
    link_id: typeof r.link_id === 'string' ? r.link_id : null, link_kind: typeof r.link_kind === 'string' ? r.link_kind : null,
    extra: noticePushSubject(typeof r.extra === 'string' ? r.extra : null),
    // 218: a title's TMDB id and type (checked; its push lands in the center since 21.12.2026, noticeRoute).
    subject_tmdb: typeof r.subject_tmdb === 'number' && Number.isInteger(r.subject_tmdb) && r.subject_tmdb > 0 ? r.subject_tmdb : null,
    subject_media: r.subject_media === 'movie' || r.subject_media === 'tv' ? r.subject_media : null,
  }))
}

/** Puts the stamps back when no device took the push, so the next run tries again (never when there is no device:
 *  the bell has them). */
async function unclaimNotices(userId: string, items: ClaimedNotice[], stamp: string): Promise<void> {
  if (!items.length) return
  const { error } = await supabase.rpc('notifications_unclaim', { p_user: userId, p_ids: items.map(n => n.id), p_stamp: stamp })
  if (error) console.error(`push-send: notifications_unclaim failed (${error.code ?? 'error'})`)
}

/** Records a push that is itself the delivery (the morning push, Monday's digest) as its notice, with what it says
 *  (217: one a day, written read, its words in notification_deliveries — every word already through noticePlain).
 *  Answers the new record's id (recorded now), 'already' (notify_delivery's null: this day's record is there, so this
 *  day's push went already) or 'failed' (logged; best effort — the push still goes). */
async function recordDelivery(userId: string, kind: 'morning_summary' | 'weekly_digest', title: string, lines: readonly string[],
  notices: readonly string[], stamp: string): Promise<{ id: string } | 'already' | 'failed'> {
  const { data, error } = await supabase.rpc('notify_delivery', {
    p_user: userId, p_kind: kind, p_title: noticePlain(title, 120) ?? 'Notification',
    p_lines: lines.map(l => noticePlain(l, 300)).filter((l): l is string => !!l).slice(0, 12), p_notices: notices.slice(0, 50), p_now: stamp,
  })
  if (error) { console.error(`push-send: notify_delivery failed (${error.code ?? 'error'})`); return 'failed' }
  return data ? { id: String(data) } : 'already'
}

/** Takes back the morning push's record when devices exist but none took the push (228's notify_delivery_undo: that
 *  record only, of its own Oslo day), so a later run that day may send it — the record is the day's guard, and a push
 *  that never went must not keep it. A failure is logged by its code only. */
async function undoMorningRecord(userId: string, id: string, stamp: string): Promise<void> {
  const { error } = await supabase.rpc('notify_delivery_undo', { p_user: userId, p_notice: id, p_now: stamp })
  if (error) console.error(`push-send: notify_delivery_undo failed (${error.code ?? 'error'})`)
}

/** The push_now notices (or the weekly digest) as ONE push (212: several Now notices are one "🔔 3 notifications" push;
 *  the claim takes at most 50). No device took it: the stamps go back. The digest is recorded as its own notice once it
 *  went (or there is no device: the bell has its notices); one no device took is not the week's — no record, and its
 *  notices wait for the next morning run (retryWeeklyDigest). `asOf` claims the notices made up to then (that retry). */
async function sendNotices(userId: string, digest: 'now' | 'weekly', asOf?: string): Promise<Sent> {
  const stamp = asOf ?? new Date().toISOString()
  const items = await claimNotices(userId, digest === 'weekly' ? 'push_weekly' : 'push_now', stamp)
  const today = osloToday()
  const msg = noticePush(items, digest, today)
  if (!msg) return { sent: 0, notices: 0 }
  // A send that threw reached no one we know of: its stamps go back too.
  let res: Delivery = { sent: 0, pruned: 0, devices: 0, devicesUnknown: true }
  try {
    res = await sendToAll(userId, msg)
  } finally {
    if (noDeviceTook(res)) await unclaimNotices(userId, items, stamp)
  }
  if (digest === 'weekly' && !noDeviceTook(res)) {
    await recordDelivery(userId, 'weekly_digest', msg.title, noticePushLines(items, today), items.map(n => n.id), new Date().toISOString())
  }
  return { sent: res.sent, notices: items.length, ...(res.devicesUnknown ? { devicesUnknown: true as const } : {}) }
}

/** What a Now or digest run sent; `devicesUnknown` when the devices could not be read (nothing went: answered 503). */
type Sent = { sent: number; notices: number; devicesUnknown?: true }
const NOTHING_SENT: Sent = { sent: 0, notices: 0 }

/** The latest Monday 08:00 in Oslo at or before `now` (the weekly digest's time, winter or summer time). */
function lastDigestTime(now: Date): Date {
  const day = now.toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
  const monday = noticeAddDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7))
  // 08:00 Oslo in UTC: the hour Oslo shows at 08:00 UTC that day, less the offset (DST never changes on a Monday).
  const osloEight = (d: string) => {
    const guess = new Date(`${d}T08:00:00Z`)
    const shown = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: 'numeric', hourCycle: 'h23' }).formatToParts(guess).find(p => p.type === 'hour')?.value ?? 8)
    return new Date(guess.getTime() - (shown - 8) * 3_600_000)
  }
  const at = osloEight(monday)
  return at.getTime() <= now.getTime() ? at : osloEight(noticeAddDays(monday, -7))
}

/** Monday's digest that no device took goes again with Tuesday's morning push (09.12.2026: before, the next try was a
 *  week later, when its notices could have left the 8-day window). Only on the Tuesday run (the Oslo day after the
 *  digest's Monday), only while that week has no digest on record (it is recorded once a device took it), and only the
 *  Weekly notices made before Monday 08:00 (Oslo) that still wait — so a kind switched to Weekly mid-week never makes a
 *  surprise digest on a Thursday, and the Monday job and this run never split one week in two. What is left waits for
 *  the next Monday's digest. */
async function retryWeeklyDigest(userId: string): Promise<Sent> {
  const now = new Date()
  if (new Date(`${now.toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })}T12:00:00Z`).getUTCDay() !== 2) return NOTHING_SENT
  const since = lastDigestTime(now)
  const week = since.toLocaleDateString('en-CA', { timeZone: 'Europe/Oslo' })
  const { data, error } = await supabase.from('notifications').select('id')
    .eq('user_id', userId).eq('kind', 'weekly_digest').gte('due_on', week).limit(1)
  if (error) { console.error(`push-send: could not read this week's digest (${error.code ?? 'error'})`); return NOTHING_SENT }
  if ((data ?? []).length) return NOTHING_SENT
  return sendNotices(userId, 'weekly', since.toISOString())
}

/** The morning push (one per Oslo day): today's summary and the push_morning notices as one line (claimed here, put back
 *  when it does not go). Its address carries no ids: tapping it opens Home, and every notice it named stays unread
 *  until the owner opens it (owner, 09.12.2026: "Some how they disappears."). */
async function sendMorning(userId: string): Promise<Delivery & { morning?: 'empty' | 'already sent today' | 'not recorded' }> {
  const stamp = new Date().toISOString()
  const today = osloToday()
  const notices = await claimNotices(userId, 'push_morning', stamp)
  const morning = await buildMorning(userId, noticeMorningLine(notices, today), noticeStopLine(notices, today))
  // Nothing to say (every line switched off, no Morning notice): no blank "Good morning", no record. Now still goes.
  if (morning.lines.length === 0) return { sent: 0, pruned: 0, devices: 0, devicesUnknown: false, morning: 'empty' }
  // The devices first: when they can't be read nothing goes, so no "delivered" record is written for it (fails closed).
  const devices = await liveSubscriptions(userId)
  if (!devices) {
    await unclaimNotices(userId, notices, stamp)
    return { sent: 0, pruned: 0, devices: 0, devicesUnknown: true }
  }
  // The morning push is itself a notice (217): recorded with its words before it goes, so the center keeps every
  // morning's. The record is also the day's guard (09.12.2026: a second run could send a second morning push): already
  // there means this day's push went, so none goes again and the Morning notices claimed here wait for tomorrow's.
  const record = await recordDelivery(userId, 'morning_summary', morning.title, morning.lines, notices.map(n => n.id), stamp)
  if (record === 'already') {
    await unclaimNotices(userId, notices, stamp)
    return { sent: 0, pruned: 0, devices: 0, devicesUnknown: false, morning: 'already sent today' }
  }
  // No record, no push (29.12.2026; before, it went all the same): without the day's guard every later run that morning
  // (258's catch-up) would send it again, up to four. The catch-up is the second try.
  if (record === 'failed') {
    await unclaimNotices(userId, notices, stamp)
    return { sent: 0, pruned: 0, devices: 0, devicesUnknown: false, morning: 'not recorded' }
  }
  // url is scope-relative — the service worker prepends registration.scope (…/Project_Daily/), so the hash route
  // resolves under the PWA base. The tag is the day's, so it never replaces another push.
  let res: Delivery = { sent: 0, pruned: 0, devices: devices.length, devicesUnknown: false }
  try {
    const push = { title: morning.title, body: morning.lines.join(' · '), url: '#/home', tag: `morning:${today}` }
    res = await sendTo(devices, devices.length ? await withUnread(userId, push) : push)
  } finally {
    // Kept as delivered only when a device took it, or there is no device (the bell has it): devices that all refused
    // (or a send that threw) leave no record, and the Morning notices go back (review, 14.12.2026).
    if (noDeviceTook(res)) {
      await undoMorningRecord(userId, record.id, stamp)
      await unclaimNotices(userId, notices, stamp)
    }
  }
  return res
}

// ── Release reminders (122 → 217) ──────────────────────────────────────────
/** Due release reminders become release_reminder notices (217: the database keeps the rule and marks sent_offsets);
 *  their channel delivers them. Missing function (before 217) → none. */
async function makeReleaseNotices(userId: string): Promise<number> {
  const { data, error } = await supabase.rpc('notifications_release_due', { p_user: userId, p_now: new Date().toISOString() })
  if (error) { console.error(`push-send: notifications_release_due failed (${error.code ?? 'error'})`); return 0 }
  return typeof data === 'number' ? data : 0
}

// Only devices still signed in get a push (security audit 10.10.2026): a
// row stamped with a login session needs that session to still exist; an
// unstamped (older) row needs the app to have opened within 60 days
// (push_live_subscriptions(), migration 140). Fails closed (09.12.2026): when
// the list can't be read, no device gets the push — before, every stored row
// did, signed-out devices too. null = not read (logged).
async function liveSubscriptions(userId: string): Promise<AnyRecord[] | null> {
  const { data, error } = await supabase.rpc('push_live_subscriptions', { p_user: userId })
  if (error) { console.error(`push-send: push_live_subscriptions failed (${error.code ?? 'error'}): no push sent`); return null }
  return (data ?? []) as AnyRecord[]
}

// Only the browsers' own push services: a stored endpoint is otherwise any
// address this function would POST to (security audit 10.10.2026).
// Apple (iOS/macOS Safari), Google (Chrome, Edge on Android), Mozilla, Microsoft.
function isPushService(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    if (u.protocol !== 'https:' || u.port) return false
    const h = u.hostname.toLowerCase()
    return h === 'web.push.apple.com' || h.endsWith('.push.apple.com')
      || h === 'fcm.googleapis.com' || h === 'android.googleapis.com'
      || h === 'updates.push.services.mozilla.com' || h.endsWith('.push.services.mozilla.com')
      || h.endsWith('.notify.windows.com')
  } catch { return false }
}

/** What a send reached: pushes the services took, gone subscriptions removed, devices tried, and whether the devices
 *  could not be read at all (nothing was sent). */
type Delivery = { sent: number; pruned: number; devices: number; devicesUnknown: boolean }

/** No device took the push although there is one, or the devices could not be read: what it carried is claimed again
 *  next run. With no device at all the claim stays (the bell has the notices). */
const noDeviceTook = (r: Delivery) => r.sent === 0 && (r.devices > 0 || r.devicesUnknown)

// ── The app icon's badge (the owner's choice of 22.12.2026; docs/features/notifications.md → Badge on the app icon) ──
/** The most a push's count says (public/push-sw.js takes a whole number from 0 to this, nothing else). */
const BADGE_MAX = 9999
/** A count read gives up after this long, so it never holds a push back (a read given up answers an error with an
 *  empty code: logged as "no count"). */
const COUNT_WAIT_MS = 3000
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** How many notices the bell counts for this account now: its unread ones of the kinds the app shows — the rows the
 *  browser's fetchUnreadCount reads; here with the service role, so every read names the account. null when they can't
 *  be counted (logged by its code only). */
async function unreadCount(userId: string): Promise<number | null> {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).is('read_at', null).in('kind', NOTICE_KIND_NAMES)
    .abortSignal(AbortSignal.timeout(COUNT_WAIT_MS))
  if (error || !isCount(count)) {
    console.error(`push-send: the unread notices could not be counted (${error?.code || 'no count'})`)
    return null
  }
  return count
}

/** The push with `unread`: the bell's count as the push goes, which the service worker shows on the app's icon.
 *  `soon` answers how many more notices this push makes unread once a device took it (a repeat dose reminder's,
 *  dosesReopened). A count that can't be had — either one null, or a read that threw — leaves the push as it is, and
 *  the badge with it: the count never stops a push and is never guessed. */
async function withUnread(userId: string, payload: AnyRecord, soon?: () => Promise<number | null>): Promise<AnyRecord> {
  try {
    const now = await unreadCount(userId)
    const more = now === null ? null : soon ? await soon() : 0
    return now === null || more === null ? payload : { ...payload, unread: Math.min(now + more, BADGE_MAX) }
  } catch { return payload }
}

// ── The push as it goes: Declarative Web Push (docs/iphone-web-integration.md → Declarative Web Push, 22.12.2026) ──
/** The app's own address. A declarative push names the page to open as an absolute URL (WebKit takes no relative one);
 *  it is this fixed address plus the push's own route — never read from a row, a subscription or a request. */
const APP_URL = 'https://lasciviens.github.io/Project_Daily/'
/** The number that marks a push as declarative (`"web_push": 8030`, after RFC 8030). */
const DECLARATIVE_PUSH = 8030
/** An app route as a push carries it: `#/…` in the characters the app's own routes use — letters, digits,
 *  `/ ? & = . _ ~ + -` and whole percent-escapes (a dose's time is `08%3A00`) — with no `//` and no `..` anywhere.
 *  public/push-sw.js keeps the same pattern; verify-push-format compares the two and runs every route the app builds. */
const PUSH_ROUTE = /^(?!.*\/\/)(?!.*\.\.)#\/(?:[A-Za-z0-9/?&=._~+-]|%[0-9A-Fa-f]{2})*$/
/** Where a push with a route of another shape leads (the worker's own fallback). */
const PUSH_HOME = '#/home'
/** The most bytes a push in both shapes may be. Apple's push service takes 4 KB and RFC 8030 promises 4096 bytes,
 *  encryption included; over this the push goes in the old shape alone, as it did before. */
const PUSH_MAX_BYTES = 3800

/** The push as the push service gets it, readable by every receiver in one message:
 *  - `web_push: 8030` and `notification` (title, body, navigate, tag, renotify, data) are the declarative format: a
 *    browser that knows it (Safari from iOS 18.4) shows this notification itself when the service worker can't, and a
 *    tap opens `navigate`;
 *  - `mutable: true` — outside (the standard's place, Safari from 26.2) and inside `notification` (where Safari 18.4
 *    to 26.1 reads it) — still hands the push to the service worker when there is one, which sets the app icon's
 *    badge under its sign-in mark;
 *  - the same words once more at the top (`title`, `body`, `url`, `tag`, `renotify`, `unread`) are for a service
 *    worker from before this format, which reads only those.
 *  It never carries `app_badge`: that member lets the system set the icon's number with none of our code running, so
 *  also on a signed-out device. The count goes as `unread` (and `notification.data.unread`), which only the service
 *  worker reads. Nothing is added to what a push says: the same title, body, route, tag and count.
 *  The message is built from these named fields of the push and nothing else: a payload that carried `notification`,
 *  `web_push`, `mutable`, `app_badge` or any other key of its own never reaches the push service (guardian,
 *  22.12.2026 — the guarantee is this function's, not its callers').
 *  A push without a title, or with a route of another shape, or one too big in both shapes, goes in the old shape
 *  alone; a route of another shape is sent as Home, never as it came. */
function pushPayload(p: AnyRecord): AnyRecord {
  const title = typeof p.title === 'string' ? p.title : ''
  const route = typeof p.url === 'string' && PUSH_ROUTE.test(p.url) ? p.url : null
  const tag = typeof p.tag === 'string' && p.tag ? { tag: p.tag } : {}
  const renotify = p.renotify === true ? { renotify: true } : {}
  const unread = isCount(p.unread) ? { unread: p.unread } : {}
  const body = typeof p.body === 'string' ? p.body : ''
  const old: AnyRecord = { title, body, url: route ?? PUSH_HOME, ...tag, ...renotify, ...unread }
  if (!title || !route) return old
  const notification: AnyRecord = { title, body, navigate: `${APP_URL}${route}`, ...tag, ...renotify, data: { url: route, ...unread }, mutable: true }
  const both = { web_push: DECLARATIVE_PUSH, notification, mutable: true, ...old }
  return new TextEncoder().encode(JSON.stringify(both)).length <= PUSH_MAX_BYTES ? both : old
}

/** `soon`: withUnread's. With no device to send to, nothing is counted. */
async function sendToAll(userId: string, payload: AnyRecord, soon?: () => Promise<number | null>): Promise<Delivery> {
  const live = await liveSubscriptions(userId)
  return sendTo(live, live?.length ? await withUnread(userId, payload, soon) : payload)
}

/** Sends to the devices liveSubscriptions read (null: they could not be read, so none). Every push leaves here, so
 *  every one goes in the declarative format — one message for every kind of device (pushPayload). */
async function sendTo(live: AnyRecord[] | null, payload: AnyRecord): Promise<Delivery> {
  if (!live) return { sent: 0, pruned: 0, devices: 0, devicesUnknown: true }
  const message = JSON.stringify(pushPayload(payload))
  const subs = live.filter(s => {
    const ok = isPushService(String(s.endpoint ?? ''))
    if (!ok) console.error('push-send: skipped a subscription that is not a browser push service')
    return ok
  })
  let sent = 0, pruned = 0
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        message,
      )
      sent++
    } catch (e) {
      // The status code only (09.12.2026: failures were silent): the error also carries the endpoint and the keys,
      // which never reach a log.
      const code = (e as AnyRecord)?.statusCode
      const status = typeof code === 'number' ? String(code) : 'no status'
      if (code === 404 || code === 410) {
        const { error } = await supabase.from('push_subscriptions').delete().eq('id', s.id)
        if (error) console.error(`push-send: a gone subscription (${status}) could not be removed (${error.code ?? 'error'})`)
        else { pruned++; console.error(`push-send: removed a gone subscription (${status})`) }
      } else console.error(`push-send: the push service refused a push (${status})`)
    }
  }
  return { sent, pruned, devices: subs.length, devicesUnknown: false }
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

/** A run's answer: 200, or 503 with ok false when the devices could not be read (nothing went; the cron's
 *  net._http_response shows it — failing closed is never silent). */
function answer(res: AnyRecord & { devicesUnknown?: boolean }, devicesUnknown = !!res.devicesUnknown): Response {
  return devicesUnknown
    ? json({ ok: false, error: 'the push devices could not be read: nothing sent', ...res }, 503)
    : json({ ok: true, ...res })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405)
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ ok: false, error: 'VAPID keys not configured' }, 503)

  // ── Auth: the cron secret only (every caller is a timer or the server; a push is a notice row first, 217) ──
  const cronSecret = Deno.env.get('PUSH_CRON_SECRET')
  const given = req.headers.get('x-cron-secret')
  const viaCron = !!cronSecret && await sameSecret(given ?? '', cronSecret)
  const userId = viaCron ? Deno.env.get('HEVY_USER_ID') ?? null : null
  if (!userId) return json({ ok: false, error: 'Unauthorized' }, 401)

  const body = await req.json().catch(() => ({})) as AnyRecord

  // The supplement reminder job (only the cron: a run stamps what it reminds of).
  if (body.trigger === 'supplements') {
    try {
      return answer(await sendSupplementReminders(userId))
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 500)
    }
  }

  // The notifications jobs (only the cron: a run stamps what it pushes).
  if (body.trigger === 'notifications') {
    try {
      return answer(await sendNotices(userId, body.digest === 'weekly' ? 'weekly' : 'now'))
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 500)
    }
  }

  // Nothing else is sent: no title, body or address is ever taken from a request (217).
  if (body.trigger !== 'morning') return json({ ok: false, error: 'unknown trigger' }, 400)

  // Due release reminders become notices first, so this run can carry them (Morning) or push them at once (Now).
  const releases = await makeReleaseNotices(userId).catch(() => 0)
  try {
    const res = await sendMorning(userId)
    // The Now notices waiting (a release reminder made above among them) go out with the morning, each run's one push.
    const now = await sendNotices(userId, 'now').catch(() => NOTHING_SENT)
    // A Monday digest no device took goes again on Tuesday.
    const digest = await retryWeeklyDigest(userId).catch(() => NOTHING_SENT)
    if (res.morning === 'not recorded') return json({ ok: false, error: 'the morning push could not be recorded: not sent', ...res, releases, now, digest }, 503)
    return answer({ ...res, releases, now, digest }, res.devicesUnknown || !!now.devicesUnknown || !!digest.devicesUnknown)
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 500)
  }
})
