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

import { addDaysIso, dayNumber, isIsoDay, MAX_REPEAT_COUNT, MAX_REPEAT_INTERVAL, repeatSummary, weekdayOfIso } from '../../daily/recurrence'
import {
  ALERT_MINUTES, eventAlerts, eventPlace, eventUrl, IANA_ZONE, ITEM_URL, ITEM_URL_MAX, itemTimeZone, SERVER_EVENT_TIME_ZONE, TRAVEL_MINUTES,
  wallClockIn, type EventPlace,
} from '../calendarEventRules'
import { alertTrigger, foldLine, icsEscape, ITEM_TRIGGERS, itemAlarmLines, placeAndTravelLines, vtimezoneLines } from '../areas/icloudEvents'

// ── Caps ─────────────────────────────────────────────────────────────────────

/** One calendar object (a .ics file) the app reads or writes: at most this many bytes (UTF-8). */
export const IMPORT_OBJECT_MAX_BYTES = 256 * 1024
/** At most this many VEVENTs in one object (a series and its changed days). */
export const IMPORT_MAX_VEVENTS = 200
/** At most this many content lines in one object. */
export const IMPORT_MAX_LINES = 20_000
/** One unfolded content line: at most this many characters. */
export const IMPORT_LINE_MAX = 65_536
/** At most this many parameters on one line. */
export const IMPORT_MAX_PARAMS = 20
/** An RRULE value: at most this many characters. */
export const IMPORT_RRULE_MAX = 300
/** A title as the app keeps it (apply_icloud_import checks the same). */
export const IMPORT_TITLE_MAX = 500
/** Notes as the app keeps them. */
export const IMPORT_NOTES_MAX = 10_000
/** An event's UID: at most this many printable characters. */
export const IMPORT_UID_MAX = 255
/** The longest event brought in: an all-day event of 366 days, or a timed one of 366 × 24 hours (owner, 07.12.2026: D9). */
export const IMPORT_SPAN_MAX_DAYS = 366
/** A series' days taken out or moved, read in one change (EXDATE, RECURRENCE-ID). */
export const IMPORT_EXCEPTIONS_MAX = 31
/** How far back the first import goes (owner, 07.12.2026: "go back for 6 months"). */
export const IMPORT_BACK_MONTHS = 6
/** How far ahead (D2: 1 year, the reach of the app's repeats). */
export const IMPORT_AHEAD_DAYS = 365

/** The refusal of the last guard (importGuard) — the queue row waits with this text. */
export const IMPORT_GUARD = 'An iPhone event change is not one the app builds — not written'

// ── Why an object is not brought in (a fixed list; the card counts them) ─────

export const IMPORT_SKIPS = {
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
export type ImportSkip = keyof typeof IMPORT_SKIPS

// ── The parser ───────────────────────────────────────────────────────────────

/** One content line: its name (upper case), parameters, value, the line unfolded, and the physical lines as read. */
export interface IcsLine {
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

export interface IcsEvent {
  /** Index of its BEGIN:VEVENT and END:VEVENT lines in IcsObject.lines. */
  begin:  number
  end:    number
  /** Its own properties (not those of a VALARM inside it): name → line indexes. */
  props:  Map<string, number[]>
  /** Its VALARMs: the index of each BEGIN:VALARM and END:VALARM. */
  alarms: { begin: number; end: number }[]
}

export interface IcsObject {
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
export function parseIcsObject(ics: unknown): IcsObject | { skip: ImportSkip } {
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
export function icsTextValue(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

// Bidi and invisible format characters: a title with one can read differently than it is (a push, a list).
const IMPORT_BIDI = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u061C\uFEFF]/g
// eslint-disable-next-line no-control-regex -- control characters are what is taken out
const IMPORT_CONTROL = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g

/** Text as the app stores it: control and bidi characters out, at most `max` characters (whole code points). A title is
 *  one line; notes keep their line breaks (at most two in a row). */
export function importCleanText(t: string, max: number, multiline: boolean): string {
  let s = t.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029\u0085]/g, '\n').replace(IMPORT_BIDI, '').replace(IMPORT_CONTROL, '')
  s = multiline
    ? s.split('\n').map(l => l.replace(/[ \t]+/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    : s.replace(/[\s]+/g, ' ').trim()
  return Array.from(s).slice(0, max).join('').trim()
}

const importParam = (l: IcsLine, name: string): string | null => l.params.find(([n]) => n === name)?.[1][0] ?? null

/** A time as an iCalendar line names it: a date (all day), a UTC time, a time in a named zone, or floating. */
export type IcsTime =
  | { kind: 'date'; date: string }
  | { kind: 'utc' | 'floating'; date: string; time: string }
  | { kind: 'zoned'; date: string; time: string; zone: string }

const importDay = (y: string, m: string, d: string): string | null => {
  const day = `${y}-${m}-${d}`
  return isIsoDay(day) && addDaysIso(day, 0) === day ? day : null
}

/** One DATE or DATE-TIME value with its line's VALUE and TZID; null when it isn't one the app reads. */
export function icsTimeOf(value: string, params: { value?: string | null; tzid?: string | null }): IcsTime | null {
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
export function importInstant(date: string, time: string, zone: string): number {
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
export function icsDurationMinutes(value: string): number | null {
  const m = /^([+-])?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,7})M)?(?:(\d{1,9})S)?)?$/.exec(value.trim())
  if (!m || /^[+-]?PT?$/.test(value.trim()) || /T$/.test(value.trim())) return null
  const n = Number(m[2] ?? 0) * 10080 + Number(m[3] ?? 0) * 1440 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0) + Math.floor(Number(m[6] ?? 0) / 60)
  return m[1] === '-' ? -n : n
}

// ── One event as the app's fields ────────────────────────────────────────────

/** When an event is, as an item keeps it (D9: a span of several days is kept — `endDate`). */
export interface ImportedTime {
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
export interface ImportedEvent extends ImportedTime {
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
export const isAppOwnUid = (uid: string) => /^lasci-[a-z]+-[0-9a-z-]{1,40}@lasciviens\.github\.io$/i.test(uid)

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
export const IMPORT_UNSUPPORTED = {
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
export type ImportUnsupported = keyof typeof IMPORT_UNSUPPORTED

/** The repeat columns of a schedule_blocks row the accepted series becomes (146, 193). */
export interface ImportRule {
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
export function rruleParts(value: string): Map<string, string> | null {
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
export function mapImportRrule(o: IcsObject, e: IcsEvent): { rule: ImportRule } | { unsupported: ImportUnsupported } {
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
export function importRuleInWords(rule: ImportRule): string {
  const base = repeatSummary(rule)
  if (rule.repeat_count !== null) return `${base} · ${rule.repeat_count} ${rule.repeat_count === 1 ? 'time' : 'times'}`
  if (rule.repeat_until) return `${base} · until ${importDmy(rule.repeat_until)}`
  return base
}

// ── One object, read ─────────────────────────────────────────────────────────

export interface ImportedObject {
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
export function readImportObject(ics: unknown, now: Date): ImportedObject | { skip: ImportSkip } {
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
export function importExceptions(ics: unknown, now: Date, fromDay: string): { exceptDays: string[]; moved: ImportedEvent[]; more: number } | { skip: ImportSkip } {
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
export function importWindow(today: string): { from: string; to: string } {
  const y = +today.slice(0, 4)
  const m0 = +today.slice(5, 7) - 1 - IMPORT_BACK_MONTHS
  const year = y + Math.floor(m0 / 12)
  const month = ((m0 % 12) + 12) % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const from = `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(+today.slice(8, 10), last)).padStart(2, '0')}`
  return { from, to: addDaysIso(today, IMPORT_AHEAD_DAYS) }
}

/** [from, to) in slices of about a month (the first import's calendar-query, so no answer nears the 10 MB cap). */
export function importSlices(from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  for (let a = from; a < to && out.length < 40; a = addDaysIso(a, 31)) out.push({ from: a, to: addDaysIso(a, 31) < to ? addDaysIso(a, 31) : to })
  return out
}

/** A day's edge as a CalDAV time-range stamp (UTC): midnight starting `day` on the home zone's clock. */
export function importRangeStamp(day: string): string {
  return new Date(importInstant(day, '00:00:00', SERVER_EVENT_TIME_ZONE)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** The calendar-query of the first import: the objects as stored (no expand — a series stays one object) that touch the
 *  days. The two stamps are built here from days, so nothing else reaches the XML. */
export function importCalendarQuery(from: string, to: string): string {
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
export function arrivesDone(t: ImportedTime, now: Date | number): { done: boolean; completedAt: string | null } {
  const timed = !t.allDay && !!t.timeZone && !!t.startTime
  const end = timed
    ? importInstant(t.date, `${t.startTime}:00`, t.timeZone!) + (t.minutes ?? 0) * 60_000
    : importInstant(addDaysIso(t.endDate ?? t.date, 1), '00:00:00', SERVER_EVENT_TIME_ZONE)
  if (end > +now) return { done: false, completedAt: null }
  return { done: true, completedAt: new Date(timed ? end : end - 1000).toISOString() }
}

// ── The address of an imported event (exact, never startsWith) ──────────────

/** iCloud's CalDAV hosts only, over HTTPS, no user name, password or port, in its normal form. */
export function isImportICloudUrl(u: unknown): u is string {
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
export const IMPORT_FILE_NAME = /^[A-Za-z0-9._~@+-]{1,200}\.ics$/

const importDecoded = (segment: string): string | null => {
  if (!/^[A-Za-z0-9._~@+%-]{1,600}$/.test(segment)) return null
  try { return decodeURIComponent(segment) } catch { return null }
}

/** A calendar's address as stored (icloud_import_calendars.href): iCloud's href resolved against the stored calendar
 *  home, in its normal form, exactly one segment below the home and ending '/'; null for anything else. */
export function importCalendarUrl(href: unknown, home: unknown): string | null {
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
export function importObjectUrl(href: unknown, calendar: unknown): string | null {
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
export function importEventUrl(event: { href: unknown }, calendar: { href: unknown; picked: unknown }, home: unknown): string | null {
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
export const IMPORT_FIELDS = ['title', 'time', 'zone', 'notes', 'place', 'travel', 'alerts', 'url', 'show_as'] as const
export type ImportField = typeof IMPORT_FIELDS[number]

/** A time as the app writes it back: all day (first and last day) or timed (start, length, zone). */
export type ImportTimeInput =
  | { allDay: true; date: string; endDate: string | null }
  | { allDay: false; date: string; startTime: string; minutes: number; timeZone: string }

/** The item's values for the fields that changed. Place and travel go together (Time to Leave needs the pin). */
export interface ImportPatch {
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
export interface ImportTarget { recurrenceDay: string | null }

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
export function patchImportObject(ics: string, fields: readonly ImportField[], patch: ImportPatch,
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
export interface ImportGuardOptions {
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
export function importGuard(before: string, after: string, x: ImportGuardOptions): void {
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
export function addImportExdate(ics: string, day: string, o: { now: Date; inviteesConfirmed?: number }): string {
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
export function upsertImportOverride(ics: string, day: string, patch: { title?: string; time: ImportTimeInput },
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
