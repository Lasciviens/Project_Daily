// A film or TV notice opens on its own row in the notification center (owner, 21.12.2026: "Also notifications like xxx
// is not streaming in norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when
// clicked (takes me to notification center) and in notification center it self."): which kinds do (the registry's
// NOTICE_MEDIA_KINDS, the one list noticeRoute reads too), what the notice itself says changed, and the notice a push
// landed on kept in the list while it is open. Pure (it reads only the registry and the date format, both import-free), so
// scripts/verify-notice-media-panel.cjs runs it as it is.
import { formatDate } from '../../shared/utils/dateFormat'
import { NOTICE_MEDIA_KINDS, type NoticeFacts, type NoticeKind } from './notificationKinds'

export { NOTICE_MEDIA_KINDS }

export const isMediaNotice = (k: unknown): boolean => typeof k === 'string' && NOTICE_MEDIA_KINDS.has(k as NoticeKind)

const DAY = /^\d{4}-\d{2}-\d{2}$/
const date = (day: string) => formatDate(day)
const passed = (day: string, today: string) => day < today

/** What the notice itself says changed, as a fact (the panel's "What's new" opens with it); '' when it says nothing
 *  more than its title. Only the notice's own typed facts: its kind, a day, its extra (a season, a service's name). */
export function noticeNews(n: Pick<NoticeFacts, 'kind' | 'due_on' | 'extra'>, today: string): string {
  const day = n.due_on && DAY.test(n.due_on) ? n.due_on : null
  switch (n.kind) {
    case 'season_announced': return `${n.extra ?? 'A new season'} announced${day ? ` · starts ${date(day)}` : ' · no start date yet'}`
    case 'season_premiere': return day ? `${n.extra ?? 'The new season'} ${passed(day, today) ? 'started' : 'starts'} ${date(day)}` : `${n.extra ?? 'The new season'} has a start date`
    case 'title_trailer': return 'A new trailer is out'
    case 'cinema_date': return day ? `Norwegian cinema date: ${date(day)}` : 'A Norwegian cinema date'
    case 'streaming_arrival': return `Now on ${n.extra ?? 'a streaming service'} in Norway`
    case 'release_reminder': return day ? `Release date ${date(day)}` : ''
    case 'follow_new_title': return 'A new film from someone you follow'
    case 'follow_trailer': return 'A new trailer from someone you follow'
    default: return ''
  }
}

/** The kinds whose news is a trailer: the panel offers the title's newest trailer first. */
export const NOTICE_TRAILER_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>(['title_trailer', 'follow_trailer'])

interface Row { id: string; created_at: string }

/** The rows with the notice a push landed on (kept while it is open, also once it is read or when it is older than
 *  the loaded pages): in its place by time, newest first, never twice. */
export function withFocused<T extends Row>(rows: readonly T[], focused: T | null | undefined): T[] {
  if (!focused || rows.some(r => r.id === focused.id)) return [...rows]
  const t = Date.parse(focused.created_at)
  const at = rows.findIndex(r => { const rt = Date.parse(r.created_at); return rt < t || (rt === t && r.id < focused.id) })
  return at < 0 ? [...rows, focused] : [...rows.slice(0, at), focused, ...rows.slice(at)]
}
