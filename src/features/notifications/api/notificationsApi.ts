import { supabase } from '../../../integrations/supabase/client'
import { requireUser } from '../../../shared/utils/requireUser'
import {
  NOTICE_GROUPS, NOTICE_KIND_SET, NOTICE_SERVICE_SET, NOTICE_WAITS, isNoticeChannel, isNoticeKind, kindsOfGroup, noticePlain,
  type NoticeChannel, type NoticeFacts, type NoticeGroup, type NoticeKind, type NoticeService,
} from '../notificationKinds'

// The notifications (211/212/217, docs/features/notifications.md). Rows are the server's: the browser reads them and sets
// read_at (read = archived, 217) and acted_at, nothing else. Every field of an answer is checked here (a row is input too): an unknown kind or
// a field of the wrong shape is left out, never shown. A database before 212 has no feed function: the plain 211 read
// (no names); before 211 no table: none (missing-table guards, never an error). Remove the fallbacks once 212 is live.

export type NoticeLinkKind = 'shop_item' | 'media_follow_event' | 'media_release_reminder' | 'supplement_schedule' | 'ai_report' | 'wish_item' | 'media_title_event' | 'icloud_import_series' | 'icloud_import_calendar' | 'service_subscription' | 'important_date'
const LINK_KINDS: ReadonlySet<string> = new Set<NoticeLinkKind>(['shop_item', 'media_follow_event', 'media_release_reminder', 'supplement_schedule', 'ai_report', 'wish_item', 'media_title_event',
  'icloud_import_series', 'icloud_import_calendar', 'service_subscription', 'important_date'])

/** Which tab: Unread (read_at empty) or Archive (read). */
export type NoticeTab = 'unread' | 'archive'

export interface Notice extends NoticeFacts {
  id: string
  link_kind: NoticeLinkKind | null
  link_id: string | null
  created_at: string
  read_at: string | null
  acted_at: string | null
  /** A film's or show's TMDB id (opens its popup). */
  subject_tmdb: number | null
  /** Whether that TMDB id is a film or a show (217). */
  subject_media: 'movie' | 'tv' | null
  /** Its TMDB poster path ("/abc.jpg"), checked here again; the screen adds TMDB's fixed image host (217). */
  subject_poster: string | null
  /** A short extra from server data (217): a dose's time and amount, a wish period's count. */
  extra: string | null
}

/** Where the next page starts: the last row's time and id (217: created_at and id together, so none is skipped). */
export interface NoticeCursor { at: string; id: string }

/** One page of a tab: its rows, and where the next page starts (null at the end). */
export interface NoticePage { rows: Notice[]; next: NoticeCursor | null }

/** The rows of a paged list's pages, read defensively: a page of another shape (a copy kept on the device by an older
 *  build: a plain row list; or anything else) gives its rows or none, never undefined. */
export function feedRows(pages: unknown): Notice[] {
  if (!Array.isArray(pages)) return []
  return pages.flatMap((p: unknown) => {
    const rows = Array.isArray(p) ? p : p && typeof p === 'object' && Array.isArray((p as { rows?: unknown }).rows) ? (p as { rows: unknown[] }).rows : []
    return rows.filter((r): r is Notice => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string' && isNoticeKind((r as { kind?: unknown }).kind))
  })
}

/** A TMDB poster path as TMDB gives it — a path, never a URL (the database checks the same pattern). */
export const NOTICE_POSTER = /^\/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$/

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/
const SUBJECT_MAX = 300
const EXTRA_MAX = 80
const isMissingTable = (e: { code?: string } | null) => !!e && ['42P01', 'PGRST205'].includes(e.code ?? '')
const isMissingFunction = (e: { code?: string } | null) => !!e && ['42883', 'PGRST202'].includes(e.code ?? '')
const isMissingColumn = (e: { code?: string } | null) => !!e && ['42703', 'PGRST204'].includes(e.code ?? '')

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const stamp = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)

/** One row as the screen may show it, or null when any field is not what the kind needs. */
export function noticeFromRow(r: Record<string, unknown>): Notice | null {
  const id = str(r.id), created = stamp(r.created_at)
  if (!id || !UUID.test(id) || !created || !isNoticeKind(r.kind)) return null
  const linkKind = typeof r.link_kind === 'string' && LINK_KINDS.has(r.link_kind) ? (r.link_kind as NoticeLinkKind) : null
  const linkId = str(r.link_id)
  if ((linkKind === null) !== (r.link_kind == null) || (linkKind && !(linkId && UUID.test(linkId)))) return null
  const service = r.service == null ? null : NOTICE_SERVICE_SET.has(String(r.service)) ? (r.service as NoticeService) : undefined
  if (service === undefined) return null
  const due = r.due_on == null ? null : typeof r.due_on === 'string' && DAY.test(r.due_on) ? r.due_on : undefined
  if (due === undefined) return null
  // A thing's name and the extra are text a browser, a person or an outside service wrote (a Shop thing, a series'
  // summary, a provider's name): printable only — no control, bidi, format or private characters —, spaces folded, cut
  // (noticePlain, the push's own cleaning; guardian, 21.12.2026).
  const subject = noticePlain(str(r.subject), SUBJECT_MAX)
  const tmdb = typeof r.subject_tmdb === 'number' && Number.isInteger(r.subject_tmdb) && r.subject_tmdb > 0 ? r.subject_tmdb : null
  const media = r.subject_media === 'movie' || r.subject_media === 'tv' ? r.subject_media : null
  const poster = typeof r.subject_poster === 'string' && NOTICE_POSTER.test(r.subject_poster) ? r.subject_poster : null
  const extra = noticePlain(str(r.subject_extra), EXTRA_MAX)
  return {
    id, kind: r.kind as NoticeKind, link_kind: linkKind, link_id: linkKind ? linkId : null, service, due_on: due,
    created_at: created, read_at: stamp(r.read_at), acted_at: stamp(r.acted_at),
    subject, subject_tmdb: tmdb, subject_media: tmdb ? media : null, subject_poster: poster,
    extra,
  }
}

const clean = (rows: unknown): Notice[] =>
  (Array.isArray(rows) ? rows : []).map(r => noticeFromRow(r as Record<string, unknown>)).filter((n): n is Notice => n !== null)

/** Where the page after `raw` starts: from the rows the database answered, so a row this build can't show (a newer
 *  kind) or one archived later never ends the list early; null when the answer was not a full page. */
function nextCursor(raw: unknown, limit: number): NoticeCursor | null {
  const rows = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
  if (rows.length < limit) return null
  const last = rows[rows.length - 1]
  const at = stamp(last?.created_at), id = str(last?.id)
  return at && id && UUID.test(id) ? { at, id } : null
}

type NoticeQuery = { limit: number; before?: NoticeCursor | null; tab: NoticeTab | 'any'; kinds?: readonly NoticeKind[]; ids?: readonly string[] }

/** The newest notices of a tab, a page at a time (older ones with `before`); `kinds` narrows them (the type filter,
 *  Shop's own kinds). */
export async function fetchNotices(o: NoticeQuery): Promise<Notice[]> {
  return (await fetchNoticePage(o)).rows
}

/** fetchNotices with where the next page starts (the center's paged list). */
export async function fetchNoticePage(o: NoticeQuery): Promise<NoticePage> {
  const ids = o.ids?.filter(x => UUID.test(x)).slice(0, 50)
  if (o.ids && !ids?.length) return { rows: [], next: null }
  const archived = o.tab === 'archive'
  // `p_kinds`, `p_archived` and `p_before_id` only when asked for: a database before 214 / 217 has no such argument (its
  // feed answers the other reads).
  const any = o.tab === 'any'
  const { data, error } = await supabase.rpc('notification_feed', {
    p_limit: o.limit, p_before: o.before?.at ?? null, p_unread_only: !archived && !any, ...(o.kinds ? { p_kinds: [...o.kinds] } : {}),
    ...(archived ? { p_archived: true } : {}), ...(o.before ? { p_before_id: o.before.id } : {}), ...(ids ? { p_ids: ids } : {}),
  })
  if (!error) {
    const rows = clean(data).filter(n => (!o.kinds || o.kinds.includes(n.kind)) && (!ids || ids.includes(n.id)) && (any || (archived ? !!n.read_at : !n.read_at)))
    return { rows, next: nextCursor(data, o.limit) }
  }
  // A list by ids needs 217's feed: before it, none.
  if (ids) return { rows: [], next: null }
  if (isMissingTable(error)) return { rows: [], next: null }
  if (!isMissingFunction(error)) throw error
  // Before 212 (or, asked for kinds, before 214; for the archive, before 217): 211's columns, no names. Remove once 217
  // is live.
  let q = supabase.from('notifications').select('id, kind, link_kind, link_id, created_at, read_at')
    .order('created_at', { ascending: false }).limit(o.limit)
  if (o.before) q = q.lt('created_at', o.before.at)
  if (!any) q = archived ? q.not('read_at', 'is', null) : q.is('read_at', null)
  if (o.kinds) q = q.in('kind', [...o.kinds])
  const old = await q
  if (old.error) {
    if (isMissingTable(old.error)) return { rows: [], next: null }
    throw old.error
  }
  return { rows: clean(old.data), next: nextCursor(old.data, o.limit) }
}

/** How many notices are unread (the bell's count; the center's Unread tab: of the type the filter shows) — only of the
 *  kinds this build can show: a kind a newer database knows is never counted, so the badge never promises a row the
 *  list leaves out (noticeFromRow drops an unknown kind). */
export async function fetchUnreadCount(kinds?: readonly NoticeKind[]): Promise<number> {
  const q = supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
    .in('kind', kinds ? [...kinds] : [...NOTICE_KIND_SET])
  const { count, error } = await q
  if (error) {
    if (isMissingTable(error)) return 0
    throw error
  }
  return count ?? 0
}

/** How many notices each type holds in one tab (the center's type headings, 21.12.2026): its unread ones, or its
 *  archived ones. One count per type, side by side; like the bell's, only of the kinds this build can show. */
export async function fetchNoticeGroupCounts(tab: NoticeTab): Promise<Record<NoticeGroup, number>> {
  const counts = await Promise.all(NOTICE_GROUPS.map(async ({ group }) => {
    const q = supabase.from('notifications').select('id', { count: 'exact', head: true }).in('kind', kindsOfGroup(group))
    const { count, error } = await (tab === 'archive' ? q.not('read_at', 'is', null) : q.is('read_at', null))
    if (error) {
      if (isMissingTable(error)) return [group, 0] as const
      throw error
    }
    return [group, count ?? 0] as const
  }))
  return Object.fromEntries(counts) as Record<NoticeGroup, number>
}

/** Archived (read) or back in Unread (its Undo). */
export async function setNoticesRead(ids: readonly string[], read: boolean): Promise<void> {
  if (ids.length === 0) return
  const user = await requireUser()
  const { error } = await supabase.from('notifications')
    .update({ read_at: read ? new Date().toISOString() : null }).in('id', [...ids]).eq('user_id', user.id)
  if (error) throw error
}

/** Every unread notice (of the `kinds` the filter shows, or all) read; answers which ones, so Undo makes exactly those
 *  unread again. */
export async function markAllNoticesRead(kinds?: readonly NoticeKind[]): Promise<string[]> {
  const user = await requireUser()
  let q = supabase.from('notifications')
    .update({ read_at: new Date().toISOString() }).eq('user_id', user.id).is('read_at', null)
  if (kinds) q = q.in('kind', [...kinds])
  const { data, error } = await q.select('id')
  if (error) throw error
  return ((data ?? []) as { id: unknown }[]).map(r => String(r.id))
}

/** Opened from the notice (its row, or its own push): read and acted on (212's acted_at; before 212 only read) — except a
 *  kind that waits for an answer or a fix (NOTICE_WAITS), which is only marked acted on and stays in Unread until the
 *  database archives it (or the owner does). The row's kind isn't known to a push, so both writes go, each matching only
 *  its own kinds. */
export async function setNoticeActed(id: string): Promise<void> {
  const user = await requireUser()
  const now = new Date().toISOString()
  const waits = [...NOTICE_WAITS]
  const [done, waiting] = await Promise.all([
    supabase.from('notifications').update({ read_at: now, acted_at: now }).eq('id', id).eq('user_id', user.id).not('kind', 'in', `(${waits.join(',')})`),
    supabase.from('notifications').update({ acted_at: now }).eq('id', id).eq('user_id', user.id).in('kind', waits),
  ])
  if (done.error && isMissingColumn(done.error)) return setNoticesRead([id], true)
  if (done.error) throw done.error
  if (waiting.error && !isMissingColumn(waiting.error)) throw waiting.error
}

// ── Where each kind goes ─────────────────────────────────────────────────────

/** The owner's choices (a kind with no row goes where its default says). */
export async function fetchNoticePrefs(): Promise<Partial<Record<NoticeKind, NoticeChannel>>> {
  const { data, error } = await supabase.from('notification_prefs').select('kind, channel').limit(100)
  if (error) {
    if (isMissingTable(error)) return {}
    throw error
  }
  const out: Partial<Record<NoticeKind, NoticeChannel>> = {}
  for (const r of (data ?? []) as { kind: unknown; channel: unknown }[]) if (isNoticeKind(r.kind) && isNoticeChannel(r.channel)) out[r.kind] = r.channel
  return out
}

export async function saveNoticePref(kind: NoticeKind, channel: NoticeChannel): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('notification_prefs')
    .upsert({ user_id: user.id, kind, channel }, { onConflict: 'user_id,kind' })
  if (error) {
    if (isMissingTable(error)) throw new Error('Notification settings need migration 212, which is not applied yet')
    throw error
  }
}

// ── What a morning push or a digest said (217) ──────────────────────────────

/** A delivery record, as the screen shows it: plain text only (never a link). */
export interface NoticeDelivery { title: string; lines: string[]; noticeIds: string[] }

/** What the push of a morning summary or a weekly digest notice said; null when there is no record (before 217, or a
 *  push sent before its record was kept). Every field is checked: text of bounded length, ids that are uuids. */
export async function fetchDelivery(noticeId: string): Promise<NoticeDelivery | null> {
  if (!UUID.test(noticeId)) return null
  const { data, error } = await supabase.from('notification_deliveries').select('title, lines, notice_ids').eq('notice_id', noticeId).maybeSingle()
  if (error) {
    if (isMissingTable(error)) return null
    throw error
  }
  if (!data) return null
  const r = data as { title: unknown; lines: unknown; notice_ids: unknown }
  const title = str(r.title)
  if (!title) return null
  return {
    title: title.slice(0, 120),
    lines: (Array.isArray(r.lines) ? r.lines : []).filter((l): l is string => typeof l === 'string').slice(0, 12).map(l => l.slice(0, 300)),
    noticeIds: (Array.isArray(r.notice_ids) ? r.notice_ids : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 50),
  }
}

// ── The morning push's own lines (217, 254) ───────────────────────────────────────

export interface MorningLines { tasks: boolean; training: boolean; supplements: boolean; holidays: boolean }
export const MORNING_LINES_DEFAULT: MorningLines = { tasks: true, training: true, supplements: true, holidays: true }

/** The owner's choice of the morning push's lines; no row (or before 217): every line, as before. */
export async function fetchMorningLines(): Promise<MorningLines> {
  // `*`: before 254 the row has no `holidays` (it reads as on).
  const { data, error } = await supabase.from('notification_morning_lines').select('*').maybeSingle()
  if (error) {
    if (isMissingTable(error)) return MORNING_LINES_DEFAULT
    throw error
  }
  const r = (data ?? {}) as Partial<Record<keyof MorningLines, unknown>>
  return { tasks: r.tasks !== false, training: r.training !== false, supplements: r.supplements !== false, holidays: r.holidays !== false }
}

/** One line on or off: only that column is written, so two quick switches never undo each other. */
export async function saveMorningLine(line: keyof MorningLines, on: boolean): Promise<void> {
  const user = await requireUser()
  const { error } = await supabase.from('notification_morning_lines')
    .upsert({ user_id: user.id, [line]: on }, { onConflict: 'user_id' })
  if (error) {
    if (isMissingTable(error)) throw new Error('The morning push\'s lines need migration 217, which is not applied yet')
    if (line === 'holidays' && (error.code === 'PGRST204' || error.code === '42703')) throw new Error('The holiday line needs migration 254, which is not applied yet')
    throw error
  }
}
