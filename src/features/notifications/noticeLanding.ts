// A single notice's push carries that notice's id in its address (`notice=<id>`, notificationKinds' withNoticeId), so
// tapping it reads that one notice, as opening its row does. A combined push, the morning push and the digest carry none
// (owner, 09.12.2026: "when I open the notification centre it does not show unseen ones.. Some how they disappears.");
// an older push's `notices=<id>,…` is only taken out of the address. The address is input like any other: one uuid. Pure.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The one notice an address names (`notice=<uuid>`, lower case); null for none, anything else, or more than one. */
export function noticeIdFromSearch(q: URLSearchParams): string | null {
  const all = q.getAll('notice').map(x => x.trim().toLowerCase())
  return all.length === 1 && UUID.test(all[0]) ? all[0] : null
}

/** The title a push about a film or show opens (218: noticeRoute's `/media?tmdb=<id>&type=<movie|tv>`), or null. The
 *  address is input: a positive whole number of at most 10 digits and one of two words, nothing else. */
export function noticeTitleFromSearch(q: URLSearchParams): { tmdbId: number; mediaType: 'movie' | 'tv' } | null {
  const raw = q.get('tmdb') ?? ''
  const type = q.get('type')
  if (!/^[1-9][0-9]{0,9}$/.test(raw) || (type !== 'movie' && type !== 'tv')) return null
  const tmdbId = Number(raw)
  return tmdbId <= 2_147_483_647 ? { tmdbId, mediaType: type } : null
}

/** The iPhone calendar import's kinds: they lead to Settings → Calendar since 11.12.2026 (noticeRoute), but a push sent
 *  before that carries `tab=subscriptions` (and, but for one repeating event's, no `series=`). */
const MOVED_TO_CALENDAR: ReadonlySet<string> = new Set(['icloud_series_new', 'icloud_held', 'icloud_import_changed'])

/** The Settings tab an older push's landing belongs on: `calendar` for an import notice that arrived on
 *  `tab=subscriptions`; null for everything else (the sign-in and key notices stay on Subscriptions). */
export function movedNoticeTab(tab: string | null, kind: string | null | undefined): 'calendar' | null {
  return tab === 'subscriptions' && !!kind && MOVED_TO_CALENDAR.has(kind) ? 'calendar' : null
}
