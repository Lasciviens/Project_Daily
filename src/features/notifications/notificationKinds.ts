// The notifications registry (212, docs/features/notifications.md): every kind the app tells the owner about, where it
// goes by default, and the words and the way to the thing each one shows. A notice row holds no text and no URL (the
// table only has codes: kind, link kind + id, service, end day): its title and route are built here, so a forged row
// can never carry a link. Pure and import-free.
//
// The block between the markers is copied verbatim into supabase/functions/push-send/index.ts (Deno can't import it;
// scripts/verify-notifications.cjs compares the two) — change both. The kinds and defaults are also SQL's
// (notifications_kind_check, notification_default_channel: the newest migration that defines them, 217;
// scripts/verify-db-notifications.mjs compares them).

// <notification-text>
export type NoticeKind =
  | 'shop_bought_draft' | 'follow_new_title' | 'follow_trailer' | 'sign_in_expiring' | 'sign_in_failed'
  | 'claude_key_expiring' | 'claude_key_rejected'
  | 'release_reminder' | 'supplement_due' | 'weekly_report_ready' | 'weekly_report_failed' | 'ai_rolled_back'
  | 'wish_period_start' | 'morning_summary' | 'weekly_digest'
export type NoticeService = 'psn' | 'trakt' | 'strava' | 'google' | 'icloud' | 'anthropic'
export type NoticePush = 'push_now' | 'push_morning' | 'push_weekly'

/** What a notice says and where it leads come only from these facts (a row's codes and its thing's name). */
export interface NoticeFacts {
  kind: NoticeKind
  service: NoticeService | null
  /** The day it is about (YYYY-MM-DD): a sign-in's or key's end, a release, a dose's day, a report's week, a wish's start. */
  due_on: string | null
  /** The thing's name, read from its own table (a Shop thing, a film, a supplement, a wish); null when it is gone. */
  subject: string | null
  /** The thing's id (a uuid column, checked again where an address is built); only the weekly report's address uses it. */
  link_id?: string | null
}

export const NOTICE_SERVICE_NAMES: Record<NoticeService, string> = {
  psn: 'PlayStation', trakt: 'Trakt', strava: 'Strava', google: 'Google', icloud: 'Apple Calendar', anthropic: 'Anthropic',
}

const noticeDays = (today: string, day: string) =>
  Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
const noticeDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
const noticeAddDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const NOTICE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTICE_DAY = /^\d{4}-\d{2}-\d{2}$/

/** "today", "tomorrow", "in 7 days" or "on 10.12.2026" (passed), from the day it ends. */
export function noticeWhen(today: string, day: string): string {
  const left = noticeDays(today, day)
  if (left < 0) return `on ${noticeDate(day)}`
  if (left === 0) return 'today'
  if (left === 1) return 'tomorrow'
  return `in ${left} days`
}

/** A release's words (122's reminder wording): "comes out tomorrow", "in 2 weeks", "in about a month"; "is out today". */
function releaseWords(today: string, day: string): string {
  const left = noticeDays(today, day)
  if (left < 0) return `came out on ${noticeDate(day)}`
  if (left === 0) return 'is out today'
  const weeks = Math.round(left / 7)
  return `comes out ${left === 1 ? 'tomorrow' : left >= 28 ? 'in about a month' : left >= 7 ? `in ${weeks} week${weeks === 1 ? '' : 's'}` : `in ${left} days`}`
}

const serviceName = (s: NoticeService | null) => (s ? NOTICE_SERVICE_NAMES[s] ?? 'A service' : 'A service')

/** The notice's one line, in English (`today` is the reader's day, YYYY-MM-DD). */
export function noticeTitle(n: NoticeFacts, today: string): string {
  switch (n.kind) {
    case 'shop_bought_draft': return 'Bought through a plan: check the purchase'
    case 'follow_new_title': return 'New film from a follow'
    case 'follow_trailer': return 'New trailer from a follow'
    case 'sign_in_expiring': return `${serviceName(n.service)} sign-in ends ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    case 'sign_in_failed': return `${serviceName(n.service)} needs you to sign in again`
    case 'claude_key_expiring': return `Claude API key ends ${n.due_on ? noticeWhen(today, n.due_on) : 'soon'}`
    case 'claude_key_rejected': return 'Anthropic rejected the Claude API key'
    case 'release_reminder': return `${n.subject ?? 'A title you follow'} ${n.due_on ? releaseWords(today, n.due_on) : 'comes out soon'}`
    case 'supplement_due': return `${n.subject ?? 'A supplement'} not taken yet`
    case 'weekly_report_ready': return 'Weekly report is ready'
    case 'weekly_report_failed': return 'The weekly report could not be made'
    case 'ai_rolled_back': return 'AI learning rolled back'
    case 'wish_period_start': {
      const left = n.due_on ? noticeDays(today, n.due_on) : 0
      return left < 0 && n.due_on ? `Wish period started on ${noticeDate(n.due_on)}` : 'Wish period starts today'
    }
    case 'morning_summary': return n.due_on ? `Morning summary · ${noticeDate(n.due_on)}` : 'Morning summary'
    case 'weekly_digest': return n.due_on ? `Weekly digest · ${noticeDate(n.due_on)}` : 'Weekly digest'
    default: return 'Notification'
  }
}

/** The second line: the thing's name, else what to do. */
export function noticeDetail(n: NoticeFacts): string {
  switch (n.kind) {
    case 'release_reminder': return n.due_on ? `Release date ${noticeDate(n.due_on)}` : 'Release date not known'
    case 'supplement_due': return n.due_on ? `Dose of ${noticeDate(n.due_on)} · take, skip or snooze it` : 'Take, skip or snooze it'
    case 'weekly_report_ready': case 'weekly_report_failed':
      return n.due_on ? `Week ${noticeDate(n.due_on)} – ${noticeDate(noticeAddDays(n.due_on, 6))}` : 'Last week'
    case 'ai_rolled_back': return `A change${n.subject ? ` for ${n.subject}` : ''} made more corrections, so the earlier setup is back`
    case 'morning_summary': return 'The day’s tasks, training and supplements · open Home'
    case 'weekly_digest': return 'The notifications you send to Weekly, in one push'
    default: break
  }
  if (n.subject) return n.subject
  switch (n.kind) {
    case 'shop_bought_draft': return 'The thing is not on the list any more'
    case 'follow_new_title': case 'follow_trailer': return 'The film is not in What’s new any more'
    case 'sign_in_expiring': return n.due_on ? `Ends ${noticeDate(n.due_on)} · renew it in Settings → Subscriptions` : 'Renew it in Settings → Subscriptions'
    case 'sign_in_failed': return 'Connect it again in Settings → Subscriptions'
    case 'claude_key_expiring': return n.due_on ? `Ends ${noticeDate(n.due_on)} · make a new key in the Anthropic Console` : 'Make a new key in the Anthropic Console'
    case 'claude_key_rejected': return 'Put a working key in ANTHROPIC_API_KEY (Supabase → Edge Functions → Secrets)'
    case 'wish_period_start': return 'The wish is not on the list any more'
    default: return ''
  }
}

/** The app address a notice leads to (a hash route without the '#'). Fixed per kind: never read from a row. The only
 *  parts that come from the row are typed and checked again here: a day (YYYY-MM-DD) and the weekly report's uuid. */
export function noticeRoute(n: Pick<NoticeFacts, 'kind' | 'due_on' | 'link_id'>): string {
  switch (n.kind) {
    case 'shop_bought_draft': return '/shop'
    case 'follow_new_title': case 'follow_trailer': return '/media?view=lists'
    case 'release_reminder': return '/media'
    case 'supplement_due': return n.due_on && NOTICE_DAY.test(n.due_on) ? `/recipes?dose=due&day=${n.due_on}` : '/recipes'
    case 'weekly_report_ready': return n.link_id && NOTICE_UUID.test(n.link_id) ? `/home?report=${n.link_id.toLowerCase()}` : '/home'
    case 'weekly_report_failed': return '/developer?tab=ai&view=learn&learn=batches'
    case 'ai_rolled_back': return '/developer?tab=ai&view=learned&mem=tuning'
    case 'wish_period_start': return '/wishes'
    case 'morning_summary': return '/home'
    case 'weekly_digest': return '/notifications'
    default: return '/settings?tab=subscriptions'
  }
}

/** The push for the notices a run claimed: one notice (Now: push-send sends each its own, owner 03.12.2026 — iOS groups
 *  them), or the weekly digest as one; null when there are none. */
export function noticePush(items: readonly NoticeFacts[], digest: 'now' | 'weekly', today: string): { title: string; body: string; url: string; tag: string } | null {
  if (items.length === 0) return null
  if (items.length === 1 && digest === 'now') {
    const n = items[0]
    return { title: `🔔 ${noticeTitle(n, today)}`, body: noticeDetail(n), url: `#${noticeRoute(n)}`, tag: 'notifications' }
  }
  const lines = items.slice(0, 4).map(n => noticeLine(n, today))
  const more = items.length > 4 ? ` · +${items.length - 4} more` : ''
  return {
    title: digest === 'weekly' ? `🔔 This week: ${items.length} notification${items.length === 1 ? '' : 's'}` : `🔔 ${items.length} notifications`,
    body: `${lines.join(' · ')}${more}`,
    url: '#/notifications',
    tag: digest === 'weekly' ? 'notifications-weekly' : 'notifications',
  }
}

/** A notice as one line of a digest: its title, and the thing's name when the title doesn't carry it already. */
function noticeLine(n: NoticeFacts, today: string): string {
  const title = noticeTitle(n, today)
  return n.subject && !title.includes(n.subject) ? `${title}: ${n.subject}` : title
}

/** The most of a thing's name a push shows (the bell shows up to 300). */
export const NOTICE_PUSH_SUBJECT_MAX = 60

/** A thing's name as a push may carry it (guardian, 26.11.2026): printable characters only — no control, format or
 *  bidi characters, no line breaks —, spaces folded, at most NOTICE_PUSH_SUBJECT_MAX characters; null when nothing is left. */
export function noticePushSubject(s: string | null): string | null {
  if (!s) return null
  // Line breaks and tabs become a space first; every other control, format (bidi) or private character goes.
  const t = s.replace(/[\t\n\v\f\r\u0085\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  const chars = [...t]
  return chars.length > NOTICE_PUSH_SUBJECT_MAX ? `${chars.slice(0, NOTICE_PUSH_SUBJECT_MAX - 1).join('').trimEnd()}…` : t
}

/** The morning push's one line for the notices sent to the morning ('' when none): the first two titles, a title that
 *  repeats counted once ("Wish period starts today (3)"), then how many more. */
export function noticeMorningLine(items: readonly NoticeFacts[], today: string): string {
  if (items.length === 0) return ''
  const counts = new Map<string, number>()
  for (const n of items) { const t = noticeTitle(n, today); counts.set(t, (counts.get(t) ?? 0) + 1) }
  const titles = [...counts].map(([t, c]) => (c > 1 ? `${t} (${c})` : t))
  return ` · 🔔 ${titles.slice(0, 2).join(', ')}${titles.length > 2 ? ` +${titles.length - 2}` : ''}`
}
// </notification-text>

export type NoticeChannel = 'in_app' | NoticePush

/** The type filter's groups (the center's "Type" list): a few the owner thinks in, each a fixed set of kinds. */
export type NoticeGroup = 'accounts' | 'ai' | 'media' | 'food' | 'shop' | 'wishes' | 'summaries'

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
}

/** The THEME tones a notice uses (shared/ui's Tone, written out: this file imports nothing). */
export type NoticeTone = 'danger' | 'warn' | 'success' | 'info' | 'upcoming' | 'highlight'

/** Every kind, in the order Settings lists them. Every push the app sends is one of these first (owner, 03.12.2026:
 *  "Every thing goes through notfications in the app and then settings decide …"); the morning push and Monday's digest
 *  are deliveries of them. A default equals what the owner got before the kind existed. */
export const NOTICE_KINDS: readonly NoticeKindInfo[] = [
  { kind: 'sign_in_failed', label: 'A sign-in stopped working', hint: 'Trakt, Strava, Google, Apple Calendar or PlayStation refused the stored sign-in: connect it again.', defaultChannel: 'push_now', group: 'accounts', tone: 'danger' },
  { kind: 'sign_in_expiring', label: 'A sign-in ends soon', hint: 'PlayStation’s sign-in token: 14, 7 and 1 days before it ends.', defaultChannel: 'push_morning', group: 'accounts', tone: 'warn' },
  { kind: 'claude_key_rejected', label: 'Claude API key rejected', hint: 'Anthropic refused the server’s key: the AI features stop until it is replaced.', defaultChannel: 'push_now', group: 'ai', tone: 'danger' },
  { kind: 'claude_key_expiring', label: 'Claude API key ends soon', hint: '14, 7 and 1 days before the end you typed on the Anthropic card.', defaultChannel: 'push_morning', group: 'ai', tone: 'warn' },
  { kind: 'weekly_report_ready', label: 'Weekly report ready', hint: 'Monday’s report on the week that ended, announced between 07:00 and 22:00.', defaultChannel: 'push_now', group: 'ai', tone: 'success' },
  { kind: 'weekly_report_failed', label: 'Weekly report failed', hint: 'The week’s report could not be made (Developer → AI → Learn shows why).', defaultChannel: 'push_now', group: 'ai', tone: 'danger' },
  { kind: 'ai_rolled_back', label: 'AI learning rolled back', hint: 'A learned change made more corrections, so the earlier setup came back by itself.', defaultChannel: 'push_now', group: 'ai', tone: 'warn' },
  { kind: 'supplement_due', label: 'Supplement not taken', hint: 'A dose not taken at its time (Food → supplements); taking or skipping it archives the notice.', defaultChannel: 'push_now', group: 'food', tone: 'warn' },
  { kind: 'shop_bought_draft', label: 'Bought through a plan', hint: 'A ticked Shop plan marked a thing bought: check the purchase (also in Shop → Needs a look).', defaultChannel: 'in_app', group: 'shop', tone: 'info' },
  { kind: 'release_reminder', label: 'Release reminder', hint: 'A film or show you asked to be reminded about: a month, a week, a day before, or on the day.', defaultChannel: 'push_now', group: 'media', tone: 'upcoming' },
  { kind: 'follow_new_title', label: 'New film from a follow', hint: 'A director, actor, studio or series you follow has a new film.', defaultChannel: 'push_weekly', group: 'media', tone: 'upcoming' },
  { kind: 'follow_trailer', label: 'New trailer from a follow', hint: 'A new trailer for a film from something you follow.', defaultChannel: 'in_app', group: 'media', tone: 'upcoming' },
  { kind: 'morning_summary', label: 'Morning summary', hint: 'The morning push itself (tasks, training, supplements and the Morning notices): one a day, archived the next day or when opened.', defaultChannel: 'push_now', group: 'summaries', tone: 'info', fixed: true },
  { kind: 'weekly_digest', label: 'Weekly digest', hint: 'Monday’s 08:00 push of the Weekly notices itself: one a week, archived by the next one or when opened.', defaultChannel: 'push_now', group: 'summaries', tone: 'info', fixed: true },
  { kind: 'wish_period_start', label: 'Wish period starts', hint: 'A wish’s period begins today (once, on its first day).', defaultChannel: 'push_morning', group: 'wishes', tone: 'highlight' },
]

/** The type filter's choices, in order, with the kinds each one shows. */
export const NOTICE_GROUPS: readonly { group: NoticeGroup; label: string }[] = [
  { group: 'accounts', label: 'Sign-ins' },
  { group: 'ai', label: 'AI' },
  { group: 'media', label: 'Films' },
  { group: 'food', label: 'Supplements' },
  { group: 'shop', label: 'Shop' },
  { group: 'wishes', label: 'Wishes' },
  { group: 'summaries', label: 'Summaries' },
]
export const kindsOfGroup = (g: NoticeGroup): NoticeKind[] => NOTICE_KINDS.filter(k => k.group === g).map(k => k.kind)
export const isNoticeGroup = (g: unknown): g is NoticeGroup => typeof g === 'string' && NOTICE_GROUPS.some(x => x.group === g)

/** The kinds about a Shop thing: Shop → Needs a look shows them, in the bell's list (owner, 27.11.2026). */
export const SHOP_NOTICE_KINDS: readonly NoticeKind[] = ['shop_bought_draft']

export const NOTICE_KIND_SET: ReadonlySet<string> = new Set(NOTICE_KINDS.map(k => k.kind))
export const isNoticeKind = (k: unknown): k is NoticeKind => typeof k === 'string' && NOTICE_KIND_SET.has(k)
export const NOTICE_SERVICE_SET: ReadonlySet<string> = new Set(Object.keys(NOTICE_SERVICE_NAMES))

export const NOTICE_CHANNELS: readonly { value: NoticeChannel; label: string; tip: string }[] = [
  { value: 'in_app', label: 'In app', tip: 'In app: only the bell, no push' },
  { value: 'push_now', label: 'Now', tip: 'Now: a push within 15 minutes' },
  { value: 'push_morning', label: 'Morning', tip: 'Morning: one line in the morning push' },
  { value: 'push_weekly', label: 'Weekly', tip: 'Weekly: in Monday’s 08:00 digest' },
]
export const isNoticeChannel = (c: unknown): c is NoticeChannel => typeof c === 'string' && NOTICE_CHANNELS.some(x => x.value === c)
