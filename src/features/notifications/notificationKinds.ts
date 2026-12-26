// The notifications registry (212, docs/features/notifications.md): every kind the app tells the owner about, where it
// goes by default, and the words and the way to the thing each one shows. A notice row holds no text and no URL (the
// table only has codes: kind, link kind + id, service, end day): its title and route are built here, so a forged row
// can never carry a link. Pure and import-free.
//
// The block between the markers is copied verbatim into supabase/functions/push-send/index.ts (Deno can't import it;
// scripts/verify-notifications.cjs compares the two) — change both. The kinds and defaults are also SQL's
// (notifications_kind_check, notification_default_channel: the newest migration that defines them, 254;
// scripts/verify-db-notification-center.mjs and verify-db-icloud-import-notices.mjs compare them).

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

/** A uuid a notice's address may carry (outside the block above, which push-send copies verbatim): the pages that read
 *  one back check it with the same pattern (Settings' `series=`, 221) — noticeUuid.ts, small, so a page that only
 *  checks an id never loads this file. */
export { isNoticeUuid } from './noticeUuid'

export type NoticeChannel = 'in_app' | NoticePush

/** The type filter's groups (the center's "Type" list): a few the owner thinks in, each a fixed set of kinds. */
export type NoticeGroup = 'accounts' | 'calendar' | 'ai' | 'media' | 'food' | 'shop' | 'dates' | 'wishes' | 'summaries'

export interface NoticeKindInfo {
  kind: NoticeKind
  /** The Settings line. */
  label: string
  /** What sends it, in one sentence. */
  hint: string
  defaultChannel: NoticeChannel
  group: NoticeGroup
  /** Its tone in the center (THEME §2.4: a status is a tone, never the accent): a failure danger, an end or a reminder
   *  warn, a ready report success, news from a film upcoming, a wish highlight, a Shop check info. */
  tone: NoticeTone
  /** The push itself (the morning push, Monday's digest): its row records it, so it has no channel to choose. */
  fixed?: true
  /** It waits for an answer or a fix, and the database archives it when that comes (`NOTICE_WAITS`): opening it marks
   *  it acted on only, so it stays in Unread until then — or until the owner archives it by hand. */
  waits?: true
}

/** The THEME tones a notice uses (shared/ui's Tone, written out: this file imports nothing). */
export type NoticeTone = 'danger' | 'warn' | 'success' | 'info' | 'upcoming' | 'highlight'

/** Every kind, in the order Settings lists them. Every push the app sends is one of these first (owner, 03.12.2026:
 *  "Every thing goes through notfications in the app and then settings decide …"); the morning push and Monday's digest
 *  are deliveries of them. A default equals what the owner got before the kind existed. */
export const NOTICE_KINDS: readonly NoticeKindInfo[] = [
  { kind: 'sign_in_failed', label: 'A sign-in stopped working', hint: 'Trakt, Strava, Google, Apple Calendar or PlayStation refused the stored sign-in: connect it again (or TMDB refused the server’s key: film and TV alerts pause).', defaultChannel: 'push_now', group: 'accounts', tone: 'danger', waits: true },
  { kind: 'sign_in_expiring', label: 'A sign-in ends soon', hint: 'PlayStation’s sign-in token: 14, 7 and 1 days before it ends.', defaultChannel: 'push_morning', group: 'accounts', tone: 'warn' },
  { kind: 'connection_stopped', label: 'A connection went quiet', hint: 'A service on Settings → Subscriptions stopped updating, wholly or in part. Said once, and gone when it works again.', defaultChannel: 'push_morning', group: 'accounts', tone: 'warn', waits: true },
  { kind: 'icloud_series_new', label: 'New repeating iPhone event', hint: 'A picked iPhone calendar has a repeating event the app has not asked about: Accept brings it in as a repeat, Decline never asks again.', defaultChannel: 'push_now', group: 'calendar', tone: 'info', waits: true },
  { kind: 'icloud_held', label: 'iPhone deletes held back', hint: 'More than 20 deletes at once, on the iPhone or from the app, were held back: the iPhone calendars card in Settings → Calendar shows them.', defaultChannel: 'push_now', group: 'calendar', tone: 'warn', waits: true },
  { kind: 'icloud_import_changed', label: 'iPhone calendar let go', hint: 'A picked calendar is gone from the iPhone (its items stay, hidden), an accepted repeat changed into one the app can’t follow (it stays as it was), or the app deleted iPhone events today (said once a day).', defaultChannel: 'in_app', group: 'calendar', tone: 'warn' },
  { kind: 'claude_key_rejected', label: 'Claude API key rejected', hint: 'Anthropic refused the server’s key: the AI features stop until it is replaced.', defaultChannel: 'push_now', group: 'ai', tone: 'danger', waits: true },
  { kind: 'claude_key_expiring', label: 'Claude API key ends soon', hint: '14, 7 and 1 days before the end you typed on the Anthropic card.', defaultChannel: 'push_morning', group: 'ai', tone: 'warn' },
  { kind: 'weekly_report_ready', label: 'Weekly report ready', hint: 'Monday’s report on the week that ended, announced between 07:00 and 22:00.', defaultChannel: 'push_now', group: 'ai', tone: 'success' },
  { kind: 'weekly_report_failed', label: 'Weekly report failed', hint: 'The week’s report could not be made (Developer → AI → Learn shows why).', defaultChannel: 'push_now', group: 'ai', tone: 'danger' },
  { kind: 'day_story_ready', label: 'Day notes ready', hint: 'Yesterday’s notes in the Diary and its meals named, written each morning once the phone has synced the day (from about 04:20).', defaultChannel: 'in_app', group: 'ai', tone: 'success' },
  { kind: 'ai_rolled_back', label: 'AI learning rolled back', hint: 'A learned change made more corrections, so the earlier setup came back by itself.', defaultChannel: 'push_now', group: 'ai', tone: 'warn' },
  { kind: 'supplement_due', label: 'Supplement not taken', hint: 'A dose not taken at its time (Food → supplements); taking or skipping it archives the notice.', defaultChannel: 'push_now', group: 'food', tone: 'warn', waits: true },
  { kind: 'shop_bought_draft', label: 'Bought through a plan', hint: 'A ticked Shop plan marked a thing bought: check the purchase (also in Shop → Needs a look).', defaultChannel: 'in_app', group: 'shop', tone: 'info' },
  { kind: 'important_date', label: 'Important date', hint: 'A birthday, an anniversary: on the days you chose.', defaultChannel: 'push_now', group: 'dates', tone: 'highlight' },
  { kind: 'subscription_renews', label: 'Subscription renews', hint: '3 days before; a yearly one also 14 days before.', defaultChannel: 'push_morning', group: 'dates', tone: 'warn' },
  { kind: 'return_ends', label: 'Return period ends', hint: '3 days before the last day, and on the day.', defaultChannel: 'push_morning', group: 'dates', tone: 'warn' },
  { kind: 'warranty_ends', label: 'Warranty ends', hint: '30 days before a complaint right or warranty ends.', defaultChannel: 'push_morning', group: 'dates', tone: 'warn' },
  { kind: 'release_reminder', label: 'Release reminder', hint: 'A film or show you asked to be reminded about: a month, a week, a day before, or on the day.', defaultChannel: 'push_now', group: 'media', tone: 'upcoming' },
  { kind: 'follow_new_title', label: 'New film from a follow', hint: 'A director, actor, studio or series you follow has a new film.', defaultChannel: 'push_weekly', group: 'media', tone: 'upcoming' },
  { kind: 'follow_trailer', label: 'New trailer from a follow', hint: 'A new trailer for a film from something you follow.', defaultChannel: 'in_app', group: 'media', tone: 'upcoming' },
  { kind: 'season_announced', label: 'New season announced', hint: 'A show in your library (Dropped ones too) gets a new season on TMDB.', defaultChannel: 'push_now', group: 'media', tone: 'upcoming' },
  { kind: 'season_premiere', label: 'Season start date', hint: 'A new season of a show in your library gets its start date, or the date moves; a start-day reminder follows it.', defaultChannel: 'push_now', group: 'media', tone: 'upcoming' },
  { kind: 'cinema_date', label: 'Norwegian cinema date', hint: 'A film in your library or bookmarks gets its Norwegian cinema date, or the date moves; its release reminder follows it.', defaultChannel: 'push_now', group: 'media', tone: 'upcoming' },
  { kind: 'title_trailer', label: 'New trailer', hint: 'A new trailer for a film or show in your library or bookmarks.', defaultChannel: 'in_app', group: 'media', tone: 'upcoming' },
  { kind: 'streaming_arrival', label: 'Now streaming', hint: 'A film or show in your library arrives on a streaming service in Norway.', defaultChannel: 'in_app', group: 'media', tone: 'success' },
  { kind: 'digital_release', label: 'Digital release', hint: 'A bookmarked film, or a library film not Completed or Dropped, gets or moves its digital release date in Norway (TMDB), or comes out.', defaultChannel: 'push_now', group: 'media', tone: 'success' },
  { kind: 'morning_summary', label: 'Morning summary', hint: 'The morning push itself: what it said is kept, one a day, straight in the Archive (you saw the push). Its lines are chosen under Morning push.', defaultChannel: 'push_now', group: 'summaries', tone: 'info', fixed: true },
  { kind: 'weekly_digest', label: 'Weekly digest', hint: 'Monday’s 08:00 push of the Weekly notices itself: what it said is kept, straight in the Archive.', defaultChannel: 'push_now', group: 'summaries', tone: 'info', fixed: true },
  { kind: 'wish_period_start', label: 'Wish period starts', hint: 'A wish period begins today: one for each period, with how many wishes it has (once, on its first day).', defaultChannel: 'push_morning', group: 'wishes', tone: 'highlight' },
]

/** The type filter's choices, in order, with the kinds each one shows. */
export const NOTICE_GROUPS: readonly { group: NoticeGroup; label: string }[] = [
  { group: 'accounts', label: 'Connections' },
  { group: 'calendar', label: 'Calendar' },
  { group: 'ai', label: 'AI' },
  { group: 'media', label: 'Films & TV' },
  { group: 'food', label: 'Supplements' },
  { group: 'shop', label: 'Shop' },
  { group: 'dates', label: 'Dates' },
  { group: 'wishes', label: 'Wishes' },
  { group: 'summaries', label: 'Summaries' },
]
export const kindsOfGroup = (g: NoticeGroup): NoticeKind[] => NOTICE_KINDS.filter(k => k.group === g).map(k => k.kind)
export const isNoticeGroup = (g: unknown): g is NoticeGroup => typeof g === 'string' && NOTICE_GROUPS.some(x => x.group === g)

/** The kinds about a Shop thing: Shop → Needs a look shows them, in the bell's list (owner, 27.11.2026). Not 254's two
 *  deadlines: Needs a look has a row of its own for each of them (return_closing, complaint_ending). */
export const SHOP_NOTICE_KINDS: readonly NoticeKind[] = ['shop_bought_draft']

export const NOTICE_KIND_SET: ReadonlySet<string> = new Set(NOTICE_KINDS.map(k => k.kind))

/** The kinds that wait for an answer or a fix (`waits`), each archived by the database when it comes: a sign-in that
 *  stopped working by a fresh sign-in (or TMDB answering again), a rejected Claude key by Anthropic answering a call, a
 *  missed dose by taking or skipping it (or 223's night job, the day after), a new repeating iPhone event by Accept or
 *  Decline, held iPhone deletes by Send or Keep (or the hold ending), a connection that went quiet by its next good run. Opening one — its row or its push — marks it acted
 *  on only, and it stays in Unread (09.12.2026, a lead decision: 217 read it on opening; the owner's report: "when I
 *  open the notification centre it does not show unseen ones.. Some how they disappears."). The one list both the row
 *  and the push read, through setNoticeActed. */
export const NOTICE_WAITS: ReadonlySet<NoticeKind> = new Set(NOTICE_KINDS.filter(k => k.waits).map(k => k.kind))
export const isNoticeKind = (k: unknown): k is NoticeKind => typeof k === 'string' && NOTICE_KIND_SET.has(k)
export const NOTICE_SERVICE_SET: ReadonlySet<string> = new Set(Object.keys(NOTICE_SERVICE_NAMES))

export const NOTICE_CHANNELS: readonly { value: NoticeChannel; label: string; tip: string }[] = [
  { value: 'in_app', label: 'In app', tip: 'In app: only the bell, no push' },
  { value: 'push_now', label: 'Now', tip: 'Now: a push within 15 minutes' },
  { value: 'push_morning', label: 'Morning', tip: 'Morning: one line in the morning push' },
  { value: 'push_weekly', label: 'Weekly', tip: 'Weekly: in Monday’s 08:00 digest' },
]
export const isNoticeChannel = (c: unknown): c is NoticeChannel => typeof c === 'string' && NOTICE_CHANNELS.some(x => x.value === c)
