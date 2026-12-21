import { useEffect, useRef } from 'react'
import { focusManager, infiniteQueryOptions, useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { useRowsDelete } from '../../../shared/hooks/useRowsDelete'
import { qk } from '../../../shared/query/keys'
import { removeRowsFromCache, removeRowsFromPagedCache } from '../../../shared/query/cachePatch'
import { STALE } from '../../../shared/query/stale'
import {
  fetchDelivery, fetchMorningLines, fetchNoticePage, fetchNoticePrefs, fetchNotices, fetchUnreadCount, markAllNoticesRead, saveMorningLine,
  saveNoticePref, setNoticeActed, setNoticesRead,
} from '../api/notificationsApi'
import { MORNING_LINES_DEFAULT, type MorningLines, type NoticeCursor, type NoticeTab } from '../api/notificationsApi'
import { fetchClaudeKeyDates, saveClaudeKeyDates } from '../api/keyExpiryApi'
import {
  NOTICE_KINDS, NOTICE_WAITS, SHOP_NOTICE_KINDS, isNoticeKind, kindsOfGroup, type NoticeChannel, type NoticeGroup, type NoticeKind,
} from '../notificationKinds'
import { formatDate } from '../../../shared/utils/dateFormat'

// A film notice and its What's new event share one "read" (212's triggers), so a read refreshes both.
const NOTICE_READS = [qk.notifications.all, qk.mediaFollows.events()] as const

/** The bell's drop-down: its first page (the page's More loads the next ones there too). */
export const DROPDOWN_LIMIT = 8
/** One page of the Notifications page. */
export const PAGE_SIZE = 30

/** The unread count: the bell's (every kind), or the center's Unread tab (of the type the filter shows). Read again
 *  every 5 minutes and when the app comes back to the front. */
export function useUnreadNotices(group: NoticeGroup | 'all' = 'all') {
  return useQuery({
    queryKey: qk.notifications.unread(group),
    queryFn: () => fetchUnreadCount(group === 'all' ? undefined : kindsOfGroup(group)),
    staleTime: STALE.short,
    refetchInterval: 5 * 60_000,
  })
}

/** The center's lists follow the bell's count (09.12.2026: the badge counted notices the list did not show yet): when
 *  the count changes — a notice came, or one was read elsewhere —, every cached list is refreshed (the shown one now,
 *  the others when next shown), and again when the app comes back to the front. A refresh already running is not
 *  started over. Called by the bell, which the shell always shows. */
export function useFeedFollowsUnread(count: number | undefined) {
  const qc = useQueryClient()
  const last = useRef(count)
  useEffect(() => {
    if (count === undefined) return
    if (last.current !== undefined && last.current !== count) refreshLists(qc)
    last.current = count
  }, [count, qc])
  // Also when the app comes back to the front (a push tapped, another app left): a notice that came while one was read
  // elsewhere leaves the count as it was, and the list must show it all the same (review, 14.12.2026).
  useEffect(() => focusManager.subscribe(focused => {
    if (focused) refreshLists(qc)
  }), [qc])
}

/** Every cached list of the center and its types' counts (the page's headings follow the lists they head). */
function refreshLists(qc: QueryClient) {
  for (const queryKey of [qk.notifications.feeds(), qk.notifications.groupCounts()]) void qc.invalidateQueries({ queryKey }, { cancelRefetch: false })
}

/** A notice that changed tab leaves every cached list at once (the write's own answer); the refresh brings it into the
 *  other tab. A page keeps where the next one starts, so a row taken out never takes More away. */
function takeOutOfLists(qc: QueryClient, ids: readonly string[]) {
  const set = new Set(ids)
  removeRowsFromPagedCache(qc, qk.notifications.feeds(), set)
  removeRowsFromCache(qc, qk.notifications.feeds(), set)
}

/** Which list of the center: one tab, every kind or one type, its page size. */
export type NoticeFeedOf = { tab: NoticeTab; group: NoticeGroup | 'all'; pageSize: number }

export const noticeFeedOptions = (o: NoticeFeedOf) => infiniteQueryOptions({
  queryKey: qk.notifications.feed('list', o.tab, o.group, o.pageSize),
  queryFn: ({ pageParam }) => fetchNoticePage({ limit: o.pageSize, before: pageParam, tab: o.tab, kinds: o.group === 'all' ? undefined : kindsOfGroup(o.group) }),
  initialPageParam: null as NoticeCursor | null,
  getNextPageParam: (last): NoticeCursor | undefined => last?.next ?? undefined,
  staleTime: STALE.short,
})

/** The center's list (the bell's drop-down, a type on the page): one tab — Unread or Archive —, every kind or one type,
 *  a page at a time, newest first. Each page knows where the next starts from what the database answered. */
export function useNoticeFeed(o: NoticeFeedOf & { enabled: boolean }) {
  return useInfiniteQuery({ ...noticeFeedOptions(o), enabled: o.enabled })
}

/** The most unread Shop notices Needs a look lists (the feed's own cap). */
export const SHOP_LIMIT = 200

/** Shop → Needs a look's notices: the unread ones of the Shop's kinds (its list and its count read this one query). */
export function useShopNotices(enabled = true) {
  return useQuery({
    queryKey: qk.notifications.feed('shop', 'unread', 'shop', SHOP_LIMIT),
    queryFn: () => fetchNotices({ limit: SHOP_LIMIT, tab: 'unread', kinds: SHOP_NOTICE_KINDS }),
    staleTime: STALE.short,
    enabled,
  })
}

// ── The type headings' counts follow each write (owner-critic, 21.12.2026) ──────────────────────────────────────

const GROUP_OF = Object.fromEntries(NOTICE_KINDS.map(k => [k.kind, k.group])) as Record<NoticeKind, NoticeGroup>

/** How many notices of each type a write moved between Unread and the Archive. */
type GroupMoves = Partial<Record<NoticeGroup, number>>

const movesOf = (kinds: Iterable<NoticeKind>): GroupMoves => {
  const m: GroupMoves = {}
  for (const k of kinds) m[GROUP_OF[k]] = (m[GROUP_OF[k]] ?? 0) + 1
  return m
}

/** The notices still in a cached list (the center's, Shop's, a digest's) with these ids: their kind and whether read. */
function cachedNotices(qc: QueryClient, ids: readonly string[]): Map<string, { kind: NoticeKind; read: boolean }> {
  const want = new Set(ids)
  const out = new Map<string, { kind: NoticeKind; read: boolean }>()
  for (const [, data] of qc.getQueriesData({ queryKey: qk.notifications.all })) {
    const pages = (data as { pages?: unknown } | undefined)?.pages
    const lists = Array.isArray(pages) ? pages.map(p => (Array.isArray(p) ? p : (p as { rows?: unknown } | null)?.rows)) : [data]
    for (const list of lists) {
      if (!Array.isArray(list)) continue
      for (const r of list as { id?: unknown; kind?: unknown; read_at?: unknown }[]) {
        if (r && typeof r.id === 'string' && want.has(r.id) && isNoticeKind(r.kind)) out.set(r.id, { kind: r.kind, read: !!r.read_at })
      }
    }
  }
  return out
}

/** The page's type headings count at once what a write moved (`read`: from Unread to the Archive, else back); the
 *  refresh that follows confirms them. */
function moveGroupCounts(qc: QueryClient, moves: GroupMoves, read: boolean) {
  const shift = (tab: NoticeTab, sign: number) => qc.setQueryData<Record<NoticeGroup, number>>(qk.notifications.groupCounts(tab), old => {
    if (!old) return old
    const next = { ...old }
    for (const [g, n] of Object.entries(moves) as [NoticeGroup, number][]) next[g] = Math.max(0, (next[g] ?? 0) + sign * n)
    return next
  })
  shift('unread', read ? -1 : 1)
  shift('archive', read ? 1 : -1)
}

/** What Read all moved: of one type, the ids it archived; of several (every type), what each heading counted unread. */
function readAllMoves(qc: QueryClient, ids: readonly string[], kinds?: readonly NoticeKind[]): GroupMoves {
  const groups = [...new Set((kinds ?? NOTICE_KINDS.map(k => k.kind)).map(k => GROUP_OF[k]))]
  if (groups.length === 1) return { [groups[0]]: ids.length }
  const before = qc.getQueryData<Record<NoticeGroup, number>>(qk.notifications.groupCounts('unread'))
  const m: GroupMoves = {}
  for (const g of groups) if (before?.[g]) m[g] = before[g]
  return m
}

/** Archive one notice (read), or put it back in Unread, with "Archived · Undo" (217: read = archived). */
export function useMarkNotice() {
  const qc = useQueryClient()
  const back = useMutationWithFeedback({
    action: 'notice_read_undo',
    successMessage: (_r: void, v: { id: string; read: boolean; moves: GroupMoves }) => (v.read ? 'Archived' : 'Back in Unread'),
    mutationFn: (v: { id: string; read: boolean; moves: GroupMoves }) => setNoticesRead([v.id], v.read),
    onSuccess: (_r: void, v: { id: string; read: boolean; moves: GroupMoves }) => moveGroupCounts(qc, v.moves, v.read),
    invalidates: NOTICE_READS,
  })
  return useMutationWithFeedback({
    action: 'notice_read',
    silent: 'its own toast reports it with Undo',
    mutationFn: (v: { id: string; read: boolean }) => setNoticesRead([v.id], v.read),
    onSuccess: (_r: void, v: { id: string; read: boolean }) => {
      // Its kind from the list it was in, before it leaves the lists.
      const kind = cachedNotices(qc, [v.id]).get(v.id)?.kind
      const moves = kind ? movesOf([kind]) : {}
      takeOutOfLists(qc, [v.id])
      moveGroupCounts(qc, moves, v.read)
      toast.undo(v.read ? 'Archived' : 'Back in Unread', () => back.mutate({ id: v.id, read: !v.read, moves }))
    },
    invalidates: NOTICE_READS,
  })
}

/** How many notices of one kind are unread — every one, not only the loaded rows (the missed doses' collapsed row:
 *  its title and Archive all cover them all). */
export function useUnreadOfKind(kind: NoticeKind, enabled: boolean) {
  return useQuery({
    queryKey: qk.notifications.unreadKind(kind),
    queryFn: () => fetchUnreadCount([kind]),
    staleTime: STALE.short,
    enabled,
  })
}

/** Every unread one (of the type the filter shows, or all) archived, with Undo (which makes exactly those unread again). */
export function useMarkAllNoticesRead() {
  const qc = useQueryClient()
  const back = useMutationWithFeedback({
    action: 'notice_all_read_undo',
    successMessage: 'Back in Unread',
    mutationFn: (v: { ids: string[]; moves: GroupMoves }) => setNoticesRead(v.ids, false),
    onSuccess: (_r: void, v: { ids: string[]; moves: GroupMoves }) => moveGroupCounts(qc, v.moves, false),
    invalidates: NOTICE_READS,
  })
  return useMutationWithFeedback({
    action: 'notice_all_read',
    successMessage: (ids: string[]) => (ids.length === 0 ? 'Nothing unread' : undefined),
    mutationFn: (kinds?: readonly NoticeKind[]) => markAllNoticesRead(kinds),
    onSuccess: (ids: string[], kinds?: readonly NoticeKind[]) => {
      const moves = ids.length ? readAllMoves(qc, ids, kinds) : {}
      takeOutOfLists(qc, ids)
      moveGroupCounts(qc, moves, true)
      if (ids.length) toast.undo(`${ids.length} archived`, () => back.mutate({ ids, moves }))
    },
    invalidates: NOTICE_READS,
  })
}

/** Opening the thing from a notice — its row, or its own push (useNoticeLanding) — marks it read and acted on; the thing
 *  opening is the visible result. */
export function useActOnNotice() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'notice_acted',
    silent: 'opening the thing is the visible result',
    mutationFn: (id: string) => setNoticeActed(id),
    onSuccess: (_r: void, id: string) => {
      // An unread notice that doesn't wait for an answer went to the Archive: its heading counts it there.
      const n = cachedNotices(qc, [id]).get(id)
      if (n && !n.read && !NOTICE_WAITS.has(n.kind)) moveGroupCounts(qc, movesOf([n.kind]), true)
    },
    invalidates: NOTICE_READS,
  })
}

/** A film or TV notice whose panel was opened, read and acted on once its list goes away — the page or the drop-down
 *  left, the tab or type changed (a lead decision, 21.12.2026: the row stays in place while it is there, and it is gone
 *  when the owner comes back, as any opened notice is). Its own hook, for its own reason: the panel the owner opened
 *  already showed the notice, and the list it would leave is gone. */
export function useReadOpenedNotice() {
  return useMutationWithFeedback({
    action: 'notice_panel_read',
    silent: 'the panel the owner opened showed the notice; it is read once its list is left, and that list is gone',
    mutationFn: (id: string) => setNoticeActed(id),
    invalidates: NOTICE_READS,
  })
}

/** The kind of the one notice a push's address named (read or not; null: none, or not this account's) — only for an
 *  older push's landing that may belong on another Settings tab (SettingsPage). */
export function useNoticeKind(id: string | null) {
  return useQuery({
    queryKey: qk.notifications.kindOf(id ?? ''),
    queryFn: async () => (await fetchNotices({ limit: 1, tab: 'any', ids: [id ?? ''] }))[0]?.kind ?? null,
    staleTime: STALE.never,
    enabled: !!id,
  })
}

/** The notices a digest carried (its delivery record's ids), read or not, newest first. */
export function useCarriedNotices(ids: readonly string[], enabled: boolean) {
  return useQuery({
    queryKey: [...qk.notifications.all, 'carried', ids.join(',')] as const,
    queryFn: () => fetchNotices({ limit: 50, tab: 'any', ids }),
    staleTime: STALE.short,
    enabled: enabled && ids.length > 0,
  })
}

/** What a morning summary's or a weekly digest's push said (only once its row is opened). */
export function useNoticeDelivery(noticeId: string, enabled: boolean) {
  return useQuery({ queryKey: qk.notifications.delivery(noticeId), queryFn: () => fetchDelivery(noticeId), staleTime: STALE.default, enabled })
}

// ── The morning push's own lines (217) ───────────────────────────────────────

export function useMorningLines() {
  return useQuery({ queryKey: qk.notifications.morningLines(), queryFn: fetchMorningLines, staleTime: STALE.default })
}

const MORNING_LINE_WORDS: Record<keyof MorningLines, string> = { tasks: 'Today’s tasks', training: 'Next training', supplements: 'Supplements' }

/** One morning line on or off: the switch moves at once (the cached choice is patched) and goes back if the save fails;
 *  only that line's column is written. */
export function useSaveMorningLines() {
  const qc = useQueryClient()
  const key = qk.notifications.morningLines()
  return useMutationWithFeedback({
    action: 'morning_lines_save',
    successMessage: (_r: void, v: { line: keyof MorningLines; on: boolean }) =>
      `${MORNING_LINE_WORDS[v.line]}: ${v.on ? 'in' : 'not in'} the morning push`,
    mutationFn: (v: { line: keyof MorningLines; on: boolean }) => saveMorningLine(v.line, v.on),
    onMutate: async (v: { line: keyof MorningLines; on: boolean }) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<MorningLines>(key)
      qc.setQueryData<MorningLines>(key, { ...(before ?? MORNING_LINES_DEFAULT), [v.line]: v.on })
      return { before }
    },
    onError: (_e: unknown, _v: { line: keyof MorningLines; on: boolean }, ctx: { before?: MorningLines } | undefined) => {
      qc.setQueryData(key, ctx?.before)
    },
    invalidates: [key],
  })
}

// ── Where each kind goes ─────────────────────────────────────────────────────

export function useNoticePrefs() {
  return useQuery({ queryKey: qk.notifications.prefs(), queryFn: fetchNoticePrefs, staleTime: STALE.default })
}

const CHANNEL_WORDS: Record<NoticeChannel, string> = {
  in_app: 'in the app only', push_now: 'as a push within 15 minutes', push_morning: 'in the morning push', push_weekly: 'in Monday’s digest',
}

export function useSaveNoticePref() {
  return useMutationWithFeedback({
    action: 'notice_pref_save',
    successMessage: (_r: void, v: { kind: NoticeKind; channel: NoticeChannel }) =>
      `${NOTICE_KINDS.find(k => k.kind === v.kind)?.label ?? 'Notification'}: ${CHANNEL_WORDS[v.channel]}`,
    mutationFn: (v: { kind: NoticeKind; channel: NoticeChannel }) => saveNoticePref(v.kind, v.channel),
    invalidates: [qk.notifications.prefs()],
  })
}

// ── The Claude API key's dates ───────────────────────────────────────────────

export function useClaudeKeyDates() {
  return useQuery({ queryKey: qk.notifications.keyDates(), queryFn: fetchClaudeKeyDates, staleTime: STALE.default })
}

export function useSaveClaudeKeyDates() {
  return useMutationWithFeedback({
    action: 'claude_key_dates_save',
    successMessage: (r: { ends_on: string }) => `Key dates saved · ends ${formatDate(r.ends_on)}`,
    mutationFn: saveClaudeKeyDates,
    invalidates: [qk.notifications.all],
  })
}

/** Clearing the dates asks, then "Key dates cleared · Undo" (the one delete flow). */
export function useClearClaudeKeyDates() {
  return useRowsDelete({ table: 'integration_expiry', action: 'claude_key_dates_clear', invalidates: [qk.notifications.all] })
}
