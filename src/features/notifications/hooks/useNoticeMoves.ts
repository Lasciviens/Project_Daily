import { notifyManager, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk } from '../../../shared/query/keys'
import { mapRowsInCache, removeRowsFromCache, removeRowsFromPagedCache, snapshotCache, type CacheSnapshot } from '../../../shared/query/cachePatch'
import { markAllNoticesRead, setNoticesRead, type Notice, type NoticePage } from '../api/notificationsApi'
import { NOTICE_GROUPS, SHOP_NOTICE_KINDS, type NoticeGroup, type NoticeKind } from '../notificationKinds'
import { DOSE_KIND } from '../noticeCollapse'
import { withFocused } from '../noticeMedia'
import { GROUP_OF, NOTICE_READS, cachedNotices, moveGroupCounts, movesOf, type GroupMoves } from './useNotifications'

// Archive, Unread, Read all and their Undo, shown on the tap (THEME §7 "Answer the tap at once") in every mode of the
// list. Apart from useNotifications.ts, which the shell carries for the bell: only the list moves notices.

const ALL = qk.notifications.all

/** What a tap moved between Unread and the Archive: the notices, the ones a cached list holds, how many each type counts
 *  (Read all moves more than is loaded) and, where it is not their sum, how many in all. */
interface Moved { ids: readonly string[]; rows: readonly Notice[]; moves: GroupMoves; total?: number; read: boolean }

/** A notice into every cached list of its tab that would hold it, in its place by time. One older than the loaded pages
 *  comes with More. */
function putInLists(qc: QueryClient, n: Notice) {
  for (const [key, data] of qc.getQueriesData<Notice[] | { pages: NoticePage[] }>({ queryKey: qk.notifications.feeds() })) {
    const [, , , scope, tab, group] = key
    if (!data || tab !== (n.read_at ? 'archive' : 'unread')) continue
    if (scope === 'shop' ? !SHOP_NOTICE_KINDS.includes(n.kind) : group !== 'all' && group !== GROUP_OF[n.kind]) continue
    if (Array.isArray(data)) qc.setQueryData(key, withFocused(data, n))
    else if (Array.isArray(data.pages)) {
      const at = data.pages.findIndex(p => Array.isArray(p?.rows) && (!p.next || Date.parse(n.created_at) >= Date.parse(p.next.at)))
      if (at >= 0) qc.setQueryData(key, { ...data, pages: data.pages.map((p, i) => (i === at ? { ...p, rows: withFocused(p.rows, n) } : p)) })
    }
  }
}

/** The move as every screen shows it, before the write is stored: the rows leave their tab's lists and stand in the
 *  other's (a page keeps where the next one starts, so a row taken out never takes More away), and every count goes with
 *  them — the bell's, the tabs', the type headings', the missed doses'. */
export function showMoved(qc: QueryClient, { ids, rows, moves, total, read }: Moved) {
  notifyManager.batch(() => {
    const set = new Set(ids)
    const read_at = read ? new Date().toISOString() : null
    mapRowsInCache<Notice>(qc, ALL, set, n => ({ ...n, read_at }))
    removeRowsFromPagedCache(qc, qk.notifications.feeds(), set)
    removeRowsFromCache(qc, qk.notifications.feeds(), set)
    for (const n of rows) putInLists(qc, { ...n, read_at })
    moveGroupCounts(qc, moves, read)
    const shift = (key: QueryKey, by: number) => qc.setQueryData<number>(key, n => (n === undefined ? n : Math.max(0, n + (read ? -by : by))))
    let sum = 0
    for (const [g, n] of Object.entries(moves)) { shift(qk.notifications.unread(g), n); sum += n }
    shift(qk.notifications.unread(), total ?? sum)
    shift(qk.notifications.unreadKind(DOSE_KIND), rows.filter(n => n.kind === DOSE_KIND).length)
  })
}

/** How many of each type Read all archives, by the counts on screen (loaded or not): the one kind's own (the missed
 *  doses), each type's, else its loaded rows. */
export function readAllMoves(cached: CacheSnapshot, rows: readonly Notice[], kinds?: readonly NoticeKind[]): GroupMoves {
  const was = (key: QueryKey) => cached.find(([k]) => k.join() === key.join())?.[1]
  const heads = was(qk.notifications.groupCounts('unread')) as Record<NoticeGroup, number> | undefined
  const loaded = movesOf(rows)
  const m: GroupMoves = {}
  for (const g of kinds ? new Set(kinds.map(k => GROUP_OF[k])) : NOTICE_GROUPS.map(x => x.group)) {
    const n = (kinds?.length === 1 ? was(qk.notifications.unreadKind(kinds[0])) : undefined) ?? was(qk.notifications.unread(g)) ?? heads?.[g] ?? loaded[g]
    if (n) m[g] = n as number
  }
  return m
}

export const unreadOf = (cached: CacheSnapshot, kinds?: readonly NoticeKind[]) => cachedNotices(cached, n => !n.read_at && (!kinds || kinds.includes(n.kind)))

/** One notice archived or put back: what it moves (nothing counted twice when it already stands there). */
export function moveOf(cached: CacheSnapshot, { id, read }: { id: string; read: boolean }): Moved {
  const rows = cachedNotices(cached, n => n.id === id)
  return { ids: [id], rows, moves: movesOf(rows.filter(n => !!n.read_at !== read)), read }
}

/** Archive one notice (read), or put it back in Unread, with "Archived · Undo" (217: read = archived). */
export function useMarkNotice() {
  const back = useMutationWithFeedback({
    action: 'notice_read_undo',
    successMessage: (_r: void, v: Moved) => (v.read ? 'Archived' : 'Back in Unread'),
    mutationFn: (v: Moved) => setNoticesRead(v.ids, v.read),
    instant: { root: ALL, patch: showMoved },
    invalidates: NOTICE_READS,
    // The rows carry names (a calendar's events): not for the log.
    logPayload: false,
  })
  return useMutationWithFeedback({
    action: 'notice_read',
    silent: 'its own toast reports it with Undo',
    mutationFn: (v: { id: string; read: boolean }) => setNoticesRead([v.id], v.read),
    instant: { root: ALL, patch: (qc, v) => showMoved(qc, moveOf(snapshotCache(qc, ALL), v)) },
    onSuccess: (_r: void, v: { id: string; read: boolean }, before) => {
      const moved = moveOf(before as CacheSnapshot, v)
      toast.undo(v.read ? 'Archived' : 'Back in Unread', () => back.mutate({ ...moved, read: !v.read }))
    },
    invalidates: NOTICE_READS,
  })
}

/** Every unread one (of the type the filter shows, or all) archived, with Undo (which makes exactly those unread again). */
export function useMarkAllNoticesRead() {
  const back = useMutationWithFeedback({
    action: 'notice_all_read_undo',
    successMessage: 'Back in Unread',
    mutationFn: (v: Moved) => setNoticesRead(v.ids, false),
    instant: { root: ALL, patch: showMoved },
    invalidates: NOTICE_READS,
    logPayload: false,
  })
  return useMutationWithFeedback({
    action: 'notice_all_read',
    successMessage: (ids: string[]) => (ids.length === 0 ? 'Nothing unread' : undefined),
    mutationFn: (kinds?: readonly NoticeKind[]) => markAllNoticesRead(kinds),
    instant: {
      root: ALL,
      patch: (qc, kinds) => {
        const cached = snapshotCache(qc, ALL)
        const rows = unreadOf(cached, kinds)
        showMoved(qc, {
          ids: rows.map(n => n.id), rows, moves: readAllMoves(cached, rows, kinds),
          total: kinds ? undefined : qc.getQueryData<number>(qk.notifications.unread()), read: true,
        })
      },
    },
    onSuccess: (ids: string[], kinds: readonly NoticeKind[] | undefined, before) => {
      if (!ids.length) return
      const cached = before as CacheSnapshot
      const rows = cachedNotices(cached, n => ids.includes(n.id))
      const groups = kinds && new Set(kinds.map(k => GROUP_OF[k]))
      // Of one type exactly the ones it archived; of several what each heading counted.
      const moves = groups?.size === 1 ? { [GROUP_OF[kinds![0]]]: ids.length } : readAllMoves(cached, unreadOf(cached, kinds), kinds)
      toast.undo(`${ids.length} archived`, () => back.mutate({ ids, rows, moves, total: ids.length, read: false }))
    },
    invalidates: NOTICE_READS,
  })
}
