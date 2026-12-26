import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Archive, Bell, CalendarClock, CalendarPlus, CheckCheck, ChevronDown, Clapperboard, FileText, FileWarning, Film, Inbox, KeyRound,
  Cake, CalendarRange, CalendarX2, MonitorDown, MonitorPlay, NotebookPen, Pill, Play, Plug, RefreshCw, Repeat, Settings2, ShieldAlert, ShoppingBag, SlidersHorizontal, Sparkles, Star, Sunrise, Ticket, Tv, Undo2,
} from 'lucide-react'
import { Rolling, Button, Card, FoldArrow, IconButton, KeepRoom, RowList, ShowMore, SegmentedControl, Skeleton, Truncate, cx } from '../../../shared/ui'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { FailedRead } from '../../../shared/components/FailedRead'
import { useEntityModal } from '../../../shared/modals'
import { useSwipeAction } from '../../../shared/hooks/useSwipeAction'
import { useListMotion } from '../../../shared/hooks/useListMotion'
import { formatTime } from '../../../shared/utils/dateFormat'
import { localDayOf } from '../../../shared/utils/dateUtils'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import {
  NOTICE_GROUPS, NOTICE_KINDS, NOTICE_SERIES_UNSUPPORTED, NOTICE_WAITS, isNoticeUuid, kindsOfGroup, noticeDetail, noticeRoute, noticeTitle, type NoticeGroup, type NoticeKind,
  type NoticeTone,
} from '../notificationKinds'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { groupNoticesByDay } from '../noticeDays'
import { DOSE_KIND, collapseDoses, dosesDetail, dosesTitle } from '../noticeCollapse'
import { NOTICE_POSTER, feedRows, type Notice, type NoticeTab } from '../api/notificationsApi'
import {
  DROPDOWN_LIMIT, PAGE_SIZE, useActOnNotice, useCarriedNotices, useNoticeDelivery, useNoticeFeed, useReadOpenedNotice, useShopNotices,
  useUnreadOfKind,
  useUnreadNotices,
} from '../hooks/useNotifications'
import { useMarkAllNoticesRead, useMarkNotice } from '../hooks/useNoticeMoves'
import { useOpenNoticeTitle } from '../hooks/useNoticeLanding'
import { GROUP_PAGE_SIZE, useNoticeFeedsAnswered, useNoticeGroupCounts } from '../hooks/useNoticeTypes'
import { useNoticeFocusLanding } from '../hooks/useNoticeFocusLanding'
import { useOnLeave } from '../hooks/useOnLeave'
import { useNoticeFocus } from '../noticeFocus'
import { NOTICE_MEDIA_KINDS, withFocused } from '../noticeMedia'
import { useCollapsedNoticeGroups } from '../hooks/useCollapsedNoticeGroups'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { useTodayStr } from '../../../shared/hooks/useToday'

// A repeating iPhone event's Accept / Decline, and a calendar's list of them, load with their first notice: the iCloud
// import's rules and reads stay out of the Notifications page's first download (verify-bundle-budget).
const SeriesAnswerButtons = lazyPart('notice-series-answer', () => import('./NoticeSeriesParts').then(m => m.SeriesAnswerButtons))
const CalendarSeriesList = lazyPart('notice-series-list', () => import('./NoticeSeriesParts').then(m => m.CalendarSeriesList))
// A film or TV notice's panel (21.12.2026) loads once a list has such a row: the title popup's TMDB reads and the plan
// button stay out of the list's own download.
const NoticeMediaPanel = lazyPart('notice-media-panel', () => import('./NoticeMediaPanel').then(m => m.NoticeMediaPanel))
// A type's settings sheet loads apart (ready when the page is idle): Settings → Notifications carries its rows, and the
// two share them without a chunk of their own (verify-bundle-budget).
const NoticeGroupSettingsSheet = lazyPart('notice-type-settings', () => import('./NoticeGroupSettingsSheet').then(m => m.NoticeGroupSettingsSheet))
const SHEET_PARTS = [NoticeGroupSettingsSheet] as const

// THE notification center (owner, 03.12.2026: "Every thing goes through notfications in the app … 2 tabs; 1 is unreaded,
// one is archive. Make it look like a professional app notification center!!"; 12.11.2026: "same job, one component"):
// the bell's drop-down, the Notifications page and Shop → Needs a look render this one component.
//   · `dropdown` and `page`: the tabs Unread | Archive (read = archived), the type filter, Read all (with Undo), the
//     notices grouped by day (Today, Yesterday, DD.MM.YYYY) with each one's time, More. The drop-down adds its title,
//     See all and ⚙ in a first line, and is one list, newest first, each row naming its type; the page puts ⚙ beside
//     Read all and lists each type under its own heading (owner, 21.12.2026: "I need you to categorize my
//     notifications"; NoticeTypes) — in both tabs, with its count, its settings (⚙ on the heading) and its own pages,
//     collapsed or open as last left on this device.
//   · `shop` (owner, 27.11.2026: "the same notices list as the bell"): the unread notices of the Shop's kinds, compact —
//     no header, no day groups, nothing at all when there are none (Needs a look says that itself), Needs a look's row
//     geometry so the two kinds of rows line up in one sheet.
// Every row: its kind's icon and tone, a poster for a film or show, the title and the detail, its time; swipe left on
// touch to archive it (or, in the Archive, to put it back), with the same action as a button on the row (mouse,
// keyboard, Reduce Motion). A mode hides a part, never copies it. An unread repeating iPhone event (221) adds Accept and
// Decline on a line of their own (owner, 07.12.2026: "comes to notifications. I accept or decline."); a calendar's
// grouped notice (its first import, or past 10 a day) opens a list of its waiting repeats, each with the same buttons.
// Two or more missed doses (unread supplement_due) are one row in every mode (owner, 09.12.2026: "Collapse them to one.
// And allow to uncollapse."; noticeCollapse.ts): its count is every unread dose's, it opens into the single rows, each
// with its own actions ("+N more" when not all are loaded), and its Archive and swipe archive every unread dose, with
// "N archived · Undo".

export type NotificationListMode = 'dropdown' | 'page' | 'shop'

/** Kinds whose facts are someone else's data, with the credit their source requires (218's streaming_arrival: JustWatch via TMDB). */
const DATA_CREDIT: Readonly<Record<string, string>> = { streaming_arrival: JUSTWATCH_CREDIT }

const KIND_ICON: Record<NoticeKind, ReactNode> = {
  shop_bought_draft: <ShoppingBag />,
  follow_new_title: <Clapperboard />,
  follow_trailer: <Film />,
  sign_in_expiring: <KeyRound />,
  sign_in_failed: <KeyRound />,
  claude_key_expiring: <Sparkles />,
  claude_key_rejected: <Sparkles />,
  release_reminder: <CalendarClock />,
  supplement_due: <Pill />,
  weekly_report_ready: <FileText />,
  weekly_report_failed: <FileWarning />,
  ai_rolled_back: <Undo2 />,
  day_story_ready: <NotebookPen />,
  connection_stopped: <Plug />,
  wish_period_start: <Star />,
  morning_summary: <Sunrise />,
  weekly_digest: <CalendarRange />,
  season_announced: <Tv />,
  season_premiere: <CalendarPlus />,
  title_trailer: <Play />,
  cinema_date: <Ticket />,
  streaming_arrival: <MonitorPlay />,
  digital_release: <MonitorDown />,
  icloud_series_new: <Repeat />,
  icloud_held: <ShieldAlert />,
  icloud_import_changed: <CalendarX2 />,
  subscription_renews: <RefreshCw />,
  // Shop's own icons for the two (lookIcon).
  return_ends: <Undo2 />,
  warranty_ends: <ShieldAlert />,
  important_date: <Cake />,
}
const KIND_TONE = Object.fromEntries(NOTICE_KINDS.map(k => [k.kind, k.tone])) as Record<NoticeKind, NoticeTone>
/** Each kind's type, named on the drop-down's rows (the page heads each type instead). */
const KIND_TYPE = Object.fromEntries(NOTICE_KINDS.map(k => [k.kind, NOTICE_GROUPS.find(g => g.group === k.group)?.label ?? ''])) as Record<NoticeKind, string>

const TYPE_CHOICES: readonly FieldChoice<NoticeGroup | 'all'>[] = [
  { value: 'all', label: 'All types' },
  ...NOTICE_GROUPS.map(g => ({ value: g.group, label: g.label })),
]
const groupLabel = (g: NoticeGroup | 'all') => TYPE_CHOICES.find(c => c.value === g)?.label ?? 'All types'

export function NotificationList({ mode, onDone }: { mode: NotificationListMode; onDone?: () => void }) {
  const [tab, setTab] = useState<NoticeTab>('unread')
  const [group, setGroup] = useState<NoticeGroup | 'all'>('all')
  const page = mode === 'page'
  const shop = mode === 'shop'
  // The page reads each type's list under its heading (NoticeTypes); the drop-down and Shop one list each.
  const feed = useNoticeFeed({ tab, group, pageSize: DROPDOWN_LIMIT, enabled: mode === 'dropdown' })
  const shopQ = useShopNotices(shop)
  // The Unread tab's count and Read all follow the type filter (owner-critic C16).
  const unread = useUnreadNotices(group).data ?? 0
  const q = shop ? shopQ : feed
  // Read defensively: a page of another shape (an older build's kept copy) gives no rows, never a crash.
  const rows: Notice[] = shop ? (shopQ.data ?? []) : feedRows(feed.data?.pages)
  const readAll = useMarkAllNoticesRead()
  // The notice a film or TV push landed on (21.12.2026): kept in its type's Unread list on the page, open, until the
  // list is left — also when it is past the type's first page or was archived elsewhere (NoticeTypes).
  const focus = useNoticeFocusLanding(page)

  // Shop's list sits among Needs a look's rows: no header, and nothing at all while it has none (its list stays, empty,
  // so the last row can leave it).
  if (shop && !q.isError) return q.isLoading ? null : <NoticeDays rows={rows} tab="unread" mode={mode} onDone={onDone} />

  const settings = (
    <Link to="/settings?tab=notifications" onClick={onDone} aria-label="Settings: where each notification goes" title="Settings: where each notification goes"
      className="icon-btn h-9 w-9 shrink-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [&_svg]:h-[18px] [&_svg]:w-[18px]">
      <Settings2 aria-hidden />
    </Link>
  )

  const body = (
    <div className={cx('flex min-w-0 flex-col', page ? 'gap-2' : 'gap-1')}>
      {mode === 'dropdown' && (
        <div className="flex items-center gap-1 px-1.5 pt-0.5">
          <p className="min-w-0 flex-1 truncate text-ui font-semibold text-fg">Notifications</p>
          {/* In the header, so they show however short the screen is (the phone held sideways). */}
          <Link to="/notifications" onClick={onDone} title="See all: the notification center on its own page" aria-label="See all: the notification center on its own page"
            className="btn-ghost btn-sm shrink-0 text-accent-600">
            See all
          </Link>
          {settings}
        </div>
      )}

      {!shop && (
        <div className={cx('@container flex min-w-0 items-center gap-1.5', !page && 'px-1')}>
          <SegmentedControl view size="sm" fit label="Notifications to show" value={tab} onChange={setTab}
            options={[
              { value: 'unread', label: <>Unread{unread > 0 && <span className="tabular-nums text-fg-muted">{unread > 99 ? '99+' : unread}</span>}</>, tip: `Unread: ${unread} notification${unread === 1 ? '' : 's'} to look at` },
              { value: 'archive', label: 'Archive', tip: 'Archive: the notifications you have read' },
            ]} />
          <div className="min-w-0 shrink">
            <FieldSelect label="Type" value={group} options={TYPE_CHOICES} onChange={setGroup} align="start"
              buttonClassName={cx('btn-ghost btn-sm max-w-full gap-1 !px-2 data-[open]:bg-surface-hover', group !== 'all' && 'text-fg')}>
              {() => (
                <>
                  <SlidersHorizontal aria-hidden className="h-4 w-4 shrink-0" />
                  <span className={cx('min-w-0 truncate', group === 'all' && 'hidden @[26rem]:inline')}>{group === 'all' ? 'Type' : groupLabel(group)}</span>
                  <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                </>
              )}
            </FieldSelect>
          </div>
          {/* Only the Unread tab has notices to archive: on the Archive tab Read all keeps its place but is hidden, so the
              controls never move on a tab switch. */}
          <Button size="sm" variant="ghost" icon={<CheckCheck />} className={cx('ml-auto shrink-0', tab === 'archive' && 'invisible')}
            aria-hidden={tab === 'archive' || undefined} tabIndex={tab === 'archive' ? -1 : undefined}
            tip={`Read all: archive every unread ${group === 'all' ? '' : `${groupLabel(group)} `}notification`}
            disabled={tab === 'archive' || unread === 0}
            onClick={() => readAll.mutate(group === 'all' ? undefined : kindsOfGroup(group))}>
            <span className="hidden @[20rem]:inline">Read all</span>
          </Button>
          {page && settings}
        </div>
      )}

      {page ? (
        <NoticeTypes tab={tab} only={group} mode={mode} onDone={onDone} focus={focus} />
      ) : q.isError ? (
        <FailedRead className="px-2" what="notifications" onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <NoticeSkeleton rows={3} />
      ) : (
        <>
          <NoticeDays rows={rows} tab={tab} mode={mode} onDone={onDone} scope={group} />
          {rows.length === 0 && <EmptyCenter tab={tab} group={group} compact />}
        </>
      )}

      {mode === 'dropdown' && feed.hasNextPage && <MoreNotices page={false} loading={feed.isFetchingNextPage} onMore={() => void feed.fetchNextPage()} />}
    </div>
  )
  // The page's list is a card (the icon tiles need its surface; on a phone without its own padding — the rows have
  // theirs); the drop-down is already one.
  return page ? <Card padded={false} className="px-1 py-2 sm:p-5">{body}</Card> : body
}

/** A list's rows as lines, the missed doses as one row (noticeCollapse.ts): the drop-down's and each type's on the page
 *  grouped by day (Today, Yesterday, DD.MM.YYYY), newest first; Shop's one flat list (Needs a look's rows). */
function NoticeDays({ rows, tab, mode, onDone, focusId = null, scope = '' }: {
  rows: Notice[]; tab: NoticeTab; mode: NotificationListMode; onDone?: () => void
  /** What the list shows besides its tab (the drop-down's type filter): another one is no row leaving. */
  scope?: string
  /** The notice a push landed on: its row opens (the page only). */
  focusId?: string | null
}) {
  const today = useTodayStr()
  // A film or TV panel's code comes as soon as a list has such a row, so opening it is instant.
  const hasMedia = rows.some(n => NOTICE_MEDIA_KINDS.has(n.kind))
  useEffect(() => { if (hasMedia) void NoticeMediaPanel.preload() }, [hasMedia])
  // The missed doses' own count — every unread one, not only the loaded rows (the collapsed row's title and Archive all).
  const doseCount = useUnreadOfKind(DOSE_KIND, tab === 'unread' && rows.some(n => n.kind === DOSE_KIND && !n.read_at)).data ?? 0
  const lines = collapseDoses(rows, tab === 'unread' ? doseCount : 0)
  const dosesOf = (d: Notice[] | null) => (d ? { rows: d, total: Math.max(doseCount, d.length) } : null)
  if (mode === 'shop') {
    return (
      <RowList as="ul" className="scroll-rise -mx-2 flex flex-col">
        {lines.map(l => <NoticeRow key={l.doses ? 'doses' : l.n.id} n={l.n} doses={dosesOf(l.doses)} today={today} mode={mode} onDone={onDone} />)}
      </RowList>
    )
  }
  return (
    <RowList scope={`${tab}:${scope}`} className="flex flex-col gap-1 empty:hidden">
      {groupNoticesByDay(lines, l => localDayOf(l.n.created_at) ?? today, today).map(g => (
        <section key={g.day} aria-label={g.label}>
          <h3 className={cx('pb-0.5 pt-1.5 text-micro font-semibold uppercase tracking-wide text-fg-muted', mode === 'page' ? 'px-2' : 'px-2.5')}>{g.label}</h3>
          <RowList as="ul" scope={`${tab}:${scope}`} className="scroll-rise flex flex-col">
            {g.rows.map(l => <NoticeRow key={l.doses ? 'doses' : l.n.id} n={l.n} doses={dosesOf(l.doses)} today={today} mode={mode} onDone={onDone}
              focused={!!focusId && !l.doses && l.n.id === focusId} />)}
          </RowList>
        </section>
      ))}
    </RowList>
  )
}

/** The page's list by type (owner, 21.12.2026: "I need you to categorize my notifications and create a notification
 *  center under settings"; chose "Center grouped + in Settings (Recommended)": "The center lists notices grouped under
 *  category headings (Films & TV, Supplements, Sign-ins…) with counts … Its settings per category sit on the same
 *  screen"): every type with notices in the tab, in the registry's order, under its heading — its count, ⚙ for where
 *  each of its kinds goes (the sheet renders Settings → Notifications' own rows), its own pages. A heading folds its
 *  type, remembered on this device for both tabs (a lead decision). The type filter shows the one type, always open. */
function NoticeTypes({ tab, only, mode, onDone, focus }: {
  tab: NoticeTab; only: NoticeGroup | 'all'; mode: NotificationListMode; onDone?: () => void
  /** The notice a film or TV push landed on (useNoticeFocusLanding). */
  focus: { focusId: string | null; focused: Notice | null }
}) {
  const counts = useNoticeGroupCounts(tab, true)
  // A landed notice shows in Unread under its own type — shown and open even when collapsed or counted out (archived
  // elsewhere), while the type filter allows it.
  const focusGroup = tab === 'unread' && focus.focused ? NOTICE_KINDS.find(k => k.kind === focus.focused?.kind)?.group ?? null : null
  const landedIn = focusGroup && (only === 'all' || only === focusGroup) ? focusGroup : null
  const { collapsed, toggle } = useCollapsedNoticeGroups()
  const [settingsOf, setSettingsOf] = useState<NoticeGroup | null>(null)
  // Mounted from its first opening on, so it closes with its own motion.
  const [sheetUsed, setSheetUsed] = useState(false)
  if (settingsOf && !sheetUsed) setSheetUsed(true)
  useIdlePreload(SHEET_PARTS)
  const shown = NOTICE_GROUPS.filter(g => (only === 'all' || g.group === only) && ((counts.data?.[g.group] ?? 0) > 0 || g.group === landedIn))
  const single = only !== 'all'
  const isOpen = (g: NoticeGroup) => single || !collapsed.has(g) || g === landedIn
  // The open types' first pages come together and the list shows once they all answered: one type's rows landing never
  // pushes the next type down. Once a tab has shown, a later change (a new type, a type opened) never brings the
  // skeleton back — a type opened by hand loads under its own heading.
  const answered = useNoticeFeedsAnswered(shown.filter(g => isOpen(g.group)).map(g => ({ tab, group: g.group, pageSize: single ? PAGE_SIZE : GROUP_PAGE_SIZE })), !!counts.data)
  const [shownTabs, setShownTabs] = useState<ReadonlySet<NoticeTab>>(() => new Set())
  const together = !!counts.data && (answered || shownTabs.has(tab))
  if (together && !shownTabs.has(tab)) setShownTabs(new Set(shownTabs).add(tab))
  return (
    <>
      <KeepRoom ids={`notices:types:${tab}`} loading={!counts.isError && !together} remember={!counts.isError} skeleton={<NoticeSkeleton rows={4} />}>
        {counts.isError ? <FailedRead className="px-2" what="notifications" onRetry={() => void counts.refetch()} />
          : (
            <>
              {/* A type whose last notice goes leaves with its heading. */}
              <RowList scope={`${tab}:${only}`} className="flex flex-col empty:hidden">
                {shown.map(g => (
                  <NoticeType key={g.group} group={g.group} label={g.label} count={counts.data?.[g.group] ?? 0} tab={tab} single={single}
                    open={isOpen(g.group)} onToggle={() => toggle(g.group)} onSettings={() => setSettingsOf(g.group)} mode={mode} onDone={onDone}
                    focusId={focus.focusId} landed={g.group === landedIn ? focus.focused : null} />
                ))}
              </RowList>
              {shown.length === 0 && <EmptyCenter tab={tab} group={only} compact={false} />}
            </>
          )}
      </KeepRoom>
      {sheetUsed && <Suspense fallback={null}><NoticeGroupSettingsSheet group={settingsOf} onClose={() => setSettingsOf(null)} /></Suspense>}
    </>
  )
}

/** One type on the page: its heading (fold, name, count, ⚙) and, open, its notices by day with its own More. `single`
 *  (the type filter picked it): open, no fold, the page's longer pages that also come as its end scrolls into view. */
function NoticeType({ group, label, count, tab, single, open, onToggle, onSettings, mode, onDone, focusId = null, landed = null }: {
  group: NoticeGroup; label: string; count: number; tab: NoticeTab; single: boolean; open: boolean
  onToggle: () => void; onSettings: () => void; mode: NotificationListMode; onDone?: () => void
  /** The notice a push landed on, and — in its own type — the notice itself, kept in its place by time (withFocused). */
  focusId?: string | null; landed?: Notice | null
}) {
  const size = single ? PAGE_SIZE : GROUP_PAGE_SIZE
  const feed = useNoticeFeed({ tab, group, pageSize: size, enabled: open })
  const rows = withFocused(feedRows(feed.data?.pages), landed)
  const listId = `notice-type-${group}`
  // While its first page loads: a row for each notice it will show — the missed doses are one row in Unread.
  const expected = tab === 'unread' && group === 'food' ? 1 : Math.min(count, size)
  const name = (
    <>
      <span className="text-ui font-semibold text-fg">{label}</span>
      <span className="count-badge shrink-0"><Rolling of={`${tab}:${group}`}>{count}</Rolling><span className="sr-only"> {tab === 'unread' ? 'unread' : 'archived'}</span></span>
    </>
  )
  return (
    <section aria-labelledby={`${listId}-name`} className="border-t border-line pt-1 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-center gap-1">
        <h2 id={`${listId}-name`} className="flex min-w-0 flex-1">
          {single ? (
            <span className="flex min-h-[44px] min-w-0 items-center gap-2 px-2">{name}</span>
          ) : (
            <button type="button" aria-expanded={open} aria-controls={listId} onClick={onToggle}
              title={`${open ? 'Collapse' : 'Expand'} ${label}`}
              className="row row-interactive min-w-0 flex-1 gap-2 px-2 text-left">
              {name}
              <FoldArrow open={open} className="ml-auto motion-reduce:transition-none" />
            </button>
          )}
        </h2>
        <IconButton size="sm" className="shrink-0" onClick={onSettings} label={`${label} settings: where each of its notifications goes`}>
          <Settings2 aria-hidden />
        </IconButton>
      </div>
      {open && (
        <div id={listId} className="pb-1">
          <KeepRoom ids={`notices:type:${tab}:${group}`} loading={feed.isLoading} remember={!feed.isError} skeleton={<NoticeSkeleton rows={expected} day />}>
            {feed.isError ? <FailedRead className="px-2" what="notifications" onRetry={() => void feed.refetch()} /> : <NoticeDays rows={rows} tab={tab} mode={mode} onDone={onDone} focusId={focusId} />}
          </KeepRoom>
          {feed.hasNextPage && <MoreNotices page={single} loading={feed.isFetchingNextPage} onMore={() => void feed.fetchNextPage()} />}
        </div>
      )}
    </section>
  )
}

/** Rows while a list loads; `day`: with the room of the day heading every list starts with (a type's list on the page). */
function NoticeSkeleton({ rows, day = false }: { rows: number; day?: boolean }) {
  return (
    <ul aria-busy="true" className="flex flex-col gap-1">
      {day && <li aria-hidden className="h-5" />}
      {Array.from({ length: Math.max(rows, 1) }, (_, i) => <li key={i}><Skeleton className="h-14 w-full rounded-row" /></li>)}
    </ul>
  )
}

/** More: older notices. On the page they also come as the list's end scrolls into view; the button stays (no scroll,
 *  the keyboard). */
function MoreNotices({ page, loading, onMore }: { page: boolean; loading: boolean; onMore: () => void }) {
  const end = useRef<HTMLDivElement>(null)
  const more = useRef(onMore)
  useEffect(() => { more.current = onMore })
  useEffect(() => {
    const el = end.current
    if (!page || !el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) more.current() }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [page])
  return (
    <div ref={end} className={cx('flex', !page && 'px-1 pb-0.5')}>
      <ShowMore what="notifications" loading={loading} onMore={onMore} />
    </div>
  )
}

function EmptyCenter({ tab, group, compact }: { tab: NoticeTab; group: NoticeGroup | 'all'; compact: boolean }) {
  const type = group === 'all' ? '' : `${groupLabel(group)} `
  const title = tab === 'unread'
    ? (group === 'all' ? 'You’re all caught up' : `No unread ${type}notifications`)
    : `No ${type}notifications in the archive`
  return (
    <div className={cx('flex items-center gap-3 text-left', compact ? 'px-2.5 py-3' : 'px-1 py-5')}>
      <span aria-hidden data-tone={tab === 'unread' ? 'success' : undefined}
        className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-full [&_svg]:h-[18px] [&_svg]:w-[18px]', tab === 'unread' ? 'tone-soft tone-text' : 'bg-surface-2 text-fg-muted')}>
        {tab === 'unread' ? <CheckCheck /> : <Bell />}
      </span>
      <span className="min-w-0 text-body font-medium text-fg">{title}</span>
    </div>
  )
}

function NoticeRow({ n, doses = null, today, mode, onDone, readOnly = false, inGroup = false, focused = false }: {
  n: Notice; today: string; mode: NotificationListMode; onDone?: () => void
  /** The notice a push landed on (21.12.2026): a film or TV notice opens on its panel, scrolled into view. */
  focused?: boolean
  /** One dose inside the opened missed-doses row, whose own Archive shows beside them: on a touch screen it archives by
   *  swipe and shows no button of its own (review, 14.12.2026: a stack of identical archive icons); with a mouse or
   *  keyboard, where there is no swipe, its button stays (every swipe has a button: the rules). */
  inGroup?: boolean
  /** The missed doses this row stands for (collapseDoses; `n` is the newest loaded one): the loaded rows it opens into
   *  and how many are unread in all ("+N more" is a count: the list's own More loads them). Its Archive and swipe archive
   *  every unread dose. */
  doses?: { rows: readonly Notice[]; total: number } | null
  /** Listed under a digest: opens the usual way, without its own archive button or swipe. */
  readOnly?: boolean
}) {
  const modal = useEntityModal()
  const openTitle = useOpenNoticeTitle()
  const navigate = useNavigate()
  const act = useActOnNotice()
  const mark = useMarkNotice()
  const archiveAll = useMarkAllNoticesRead()
  // A film or TV notice opens into its panel (21.12.2026; owner: "those should show more info when clicked … and in
  // notification center it self"). Closing the panel reads nothing: once opened, it is read when its list goes away
  // (a lead decision, 21.12.2026; useReadOpenedNotice), so the row stays in place while the owner is there.
  const media = NOTICE_MEDIA_KINDS.has(n.kind)
  const [open, setOpen] = useState(() => media && focused)
  const [opened, setOpened] = useState(() => media && focused)
  const readOpened = useReadOpenedNotice()
  const [posterGone, setPosterGone] = useState(false)
  const clearFocus = useNoticeFocus(s => s.clear)
  const rowRef = useRef<HTMLLIElement>(null)
  const dosesRef = useListMotion<HTMLUListElement>()
  // Archived or put back by its own button or swipe: leaving then reads nothing more (Undo stays exact).
  const settled = useRef(false)
  // A push landing on a row already shown opens it too (state follows the prop during render, not in an effect).
  const [wasFocused, setWasFocused] = useState(focused)
  if (focused !== wasFocused) {
    setWasFocused(focused)
    if (focused && media) { setOpen(true); setOpened(true) }
  }
  useEffect(() => {
    if (focused && media) rowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [focused, media])
  const unread = !n.read_at
  // Among Needs a look's rows (NeedsALookSheet's LookRow): its padding, a 28 px tile and its title weight — every row
  // there is unread, so the weight would tell nothing.
  const shop = mode === 'shop'
  const tone = KIND_TONE[n.kind]
  // A morning summary or a digest opens on what its push said (217, its delivery record), not on today's page.
  const delivery = n.kind === 'morning_summary' || n.kind === 'weekly_digest'
  // A repeating iPhone event still waiting (unread: an answer archives it, 221) asks right on its row.
  const asks = n.kind === 'icloud_series_new' && n.link_kind === 'icloud_import_series' && !!n.link_id && unread && !readOnly
  // A calendar's grouped notice: its waiting repeats, answered one by one under it (owner-critic #4).
  const asksEach = n.kind === 'icloud_series_new' && n.link_kind === 'icloud_import_calendar' && isNoticeUuid(n.link_id) && n.extra !== '0' && unread && !readOnly
  const swipe = useSwipeAction(() => toggle(), !readOnly)
  const detail = doses ? dosesDetail(doses.rows) : noticeDetail(n)
  // The drop-down is one list of every type: each row names its type before its detail (not a dose inside its group).
  const type = mode === 'dropdown' && !inGroup ? KIND_TYPE[n.kind] : null
  function toggle() {
    settled.current = true
    // The collapsed doses: every unread dose, loaded or not, with "N archived · Undo" (Undo brings back exactly those).
    if (doses) archiveAll.mutate([DOSE_KIND], { onError: () => swipe.reset() })
    else mark.mutate({ id: n.id, read: unread }, { onError: () => swipe.reset() })
    // The notice a push landed on stays in its place, now as archived.
    if (focused) swipe.reset()
  }
  const poster = !posterGone && n.subject_poster && NOTICE_POSTER.test(n.subject_poster) ? posterUrl(n.subject_poster, 'w92') : null

  // The way to the thing is fixed per kind (notificationKinds.ts): a Shop thing or a film opens its own popup, the
  // rest their page. Never a URL from the row.
  function openThing() {
    // The collapsed doses open into their rows; each of those opens its own dose. A film or TV notice opens into its
    // panel (and is read when its list is left: useOnLeave below).
    if (media) { setOpen(o => !o); setOpened(true); return }
    if (doses) { setOpen(o => !o); return }
    // A notice that waits for an answer or a fix (NOTICE_WAITS) is only marked acted on, once: it stays in Unread.
    if (NOTICE_WAITS.has(n.kind) ? !n.acted_at : !n.acted_at || unread) act.mutate(n.id)
    if (delivery) { setOpen(o => !o); return }
    onDone?.()
    if (n.kind === 'shop_bought_draft' && n.link_id && n.subject) modal.open({ kind: 'shop-item', id: n.link_id, section: 'purchase' })
    // 254: a deadline's thing, a subscription and an important date open their own popup (a push lands on their page,
    // which opens the same one: useNoticeThingLanding).
    else if ((n.kind === 'return_ends' || n.kind === 'warranty_ends') && n.link_id && n.subject) modal.open({ kind: 'shop-item', id: n.link_id, section: 'purchase' })
    else if (n.kind === 'subscription_renews' && n.link_id && n.subject) modal.open({ kind: 'subscription', id: n.link_id })
    else if (n.kind === 'important_date' && n.link_id && n.subject) modal.open({ kind: 'important-date', id: n.link_id })
    else navigate(noticeRoute(n))
  }
  // A film or TV row's list went away (the page or drop-down left, another tab or type): one whose panel was opened is
  // read then, as any opened notice is — unless its own button or swipe already moved it. A landed notice is let go.
  useOnLeave(n.id, media, () => {
    clearFocus(n.id)
    if (opened && !settled.current && (!n.acted_at || unread)) readOpened.mutate(n.id)
  })
  // Its title's popup by TMDB id (from the feed, checked), the one opener a push to /media also uses.
  function openMediaTitle() {
    if (!n.subject_tmdb) return
    onDone?.()
    openTitle({ tmdbId: n.subject_tmdb, mediaType: n.subject_media ?? 'movie' })
  }

  return (
    <li ref={rowRef} className="relative min-w-0 overflow-hidden rounded-row">
      {swipe.dx < 0 && (
        <span aria-hidden data-tone={swipe.armed ? (unread ? 'success' : 'info') : undefined}
          className={cx('absolute inset-0 flex items-center justify-end gap-1.5 rounded-row pr-4 text-meta font-semibold [&_svg]:h-4 [&_svg]:w-4',
            // The row slid out by itself: nothing is left to see, so its list only closes the gap.
            swipe.gone && 'opacity-0 transition-opacity duration-150',
            swipe.armed ? 'tone-soft tone-text' : 'bg-surface-2 text-fg-muted')}>
          {unread ? <Archive /> : <Inbox />}{doses ? 'Archive all' : unread ? 'Archive' : 'Unread'}
        </span>
      )}
      <div {...swipe.rowProps} className={cx('relative flex min-w-0 items-center gap-1', swipe.dx < 0 && 'bg-pane-solid')}>
        <button type="button" onClick={openThing} aria-expanded={delivery || doses || media ? open : undefined} title={type ?? undefined}
          className={cx('row row-interactive min-w-0 flex-1 items-start gap-2.5 py-2 text-left', shop && 'px-2')}>
          {/* A film's or show's poster takes the icon's place, so every row's text starts at the same line. */}
          {poster ? (
            <img src={poster} alt="" loading="lazy" decoding="async" onError={() => setPosterGone(true)}
              className={cx('mt-0.5 shrink-0 rounded-control bg-surface-2 object-cover', shop ? 'h-10 w-7' : 'h-12 w-8')} />
          ) : (
            <span aria-hidden data-tone={tone}
              className={cx('mt-0.5 grid shrink-0 place-items-center rounded-control tone-soft tone-text [&_svg]:h-4 [&_svg]:w-4', shop ? 'h-7 w-7' : 'h-8 w-8')}>
              {KIND_ICON[n.kind]}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-start gap-2">
              <Truncate lines={2} className={cx('min-w-0 flex-1 text-body', shop || unread ? 'font-semibold text-fg' : 'font-medium text-fg-2')}>{doses ? dosesTitle(doses.total) : noticeTitle(n, today)}</Truncate>
              {/* The chevron before the time, so every row's time stands in one column (review, 14.12.2026). */}
              {(doses || media) && <FoldArrow open={open} className="mt-0.5" />}
              {!shop && <span className="shrink-0 pt-px text-meta tabular-nums text-fg-muted">{formatTime(n.created_at)}</span>}
            </span>
            {detail && <Truncate className="text-meta text-fg-muted">{detail}</Truncate>}
            {/* One credit on screen: an open panel says it under its services. */}
            {DATA_CREDIT[n.kind] && !(media && open) && <span className="block text-micro text-fg-faint">{DATA_CREDIT[n.kind]}</span>}
          </span>
        </button>
        {!readOnly && (
          <IconButton size="sm" className={cx('shrink-0', inGroup && '[@media(pointer:coarse)]:hidden')} onClick={toggle}
            label={doses ? `Archive all ${doses.total}: move every missed dose to the archive (or swipe it left)`
              : unread ? 'Archive: move it to the archive (or swipe it left)' : 'Unread: put it back in Unread (or swipe it left)'}>
            {unread ? <Archive /> : <Inbox />}
          </IconButton>
        )}
      </div>
      {asks && <SeriesAnswerButtons seriesId={n.link_id!} canAccept={n.extra !== NOTICE_SERIES_UNSUPPORTED} />}
      {asksEach && <CalendarSeriesList calendarId={n.link_id!.toLowerCase()} onDone={onDone} />}
      {media && open && (
        <Suspense fallback={<div aria-busy="true" className="mx-2 mb-2 rounded-row bg-surface-2 p-3"><Skeleton className="h-[5.25rem] w-full" /></div>}>
          <NoticeMediaPanel n={n} today={today} onOpen={openMediaTitle} />
        </Suspense>
      )}
      {delivery && open && <DeliveryText noticeId={n.id} home={n.kind === 'morning_summary'} today={today} mode={mode} onDone={onDone} />}
      {doses && open && (
        <ul ref={dosesRef} aria-label="The missed doses" className="ml-4 flex flex-col border-l-2 border-line pl-1">
          {doses.rows.map(d => <NoticeRow key={d.id} n={d} today={today} mode={mode} onDone={onDone} inGroup={!readOnly} />)}
          {doses.total > doses.rows.length && (
            // A count, not a second More: the list's own More, right below, loads the rest (critic, 09.12.2026).
            <li className="flex px-1 pb-1"><span className="px-1.5 text-meta text-fg-muted">+{doses.total - doses.rows.length} more</span></li>
          )}
        </ul>
      )}
    </li>
  )
}

/** What a morning push or a digest said, as it was sent (217's delivery record): plain text only, never a link built
 *  from it. A morning summary keeps a way to today's Home. */
function DeliveryText({ noticeId, home, today, mode, onDone }: {
  noticeId: string; home: boolean; today: string; mode: NotificationListMode; onDone?: () => void
}) {
  const q = useNoticeDelivery(noticeId, true)
  // A digest also lists the notices it carried (its "+N more" among them), each opening the usual way.
  const carried = useCarriedNotices(q.data?.noticeIds ?? [], !home)
  return (
    <div className="ml-[2.875rem] mr-2 flex flex-col gap-1 border-l-2 border-line pb-2 pl-3">
      {q.isLoading ? <Skeleton className="h-10 w-full rounded-row" />
        : q.isError ? <FailedRead what="what it said" onRetry={() => void q.refetch()} retrying={q.isFetching} />
        : !q.data ? <p className="text-meta text-fg-muted">What it said was not kept (sent before the center kept it).</p>
        : (
          <>
            <p className="text-body font-medium text-fg">{q.data.title}</p>
            <ul className="flex flex-col gap-0.5">
              {q.data.lines.map((l, i) => <li key={i} className="text-meta text-fg-2 [overflow-wrap:anywhere]">{l}</li>)}
            </ul>
            {!home && (carried.data?.length ?? 0) > 0 && (
              <ul aria-label="The notifications it carried" className="-ml-2 flex flex-col">
                {carried.data!.map(c => <NoticeRow key={c.id} n={c} today={today} mode={mode} onDone={onDone} readOnly />)}
              </ul>
            )}
          </>
        )}
      {home && (
        <Link to="/home" onClick={onDone} className="btn-ghost btn-sm self-start text-accent-600" title="Home: today as it is now" aria-label="Home: today as it is now">
          Home
        </Link>
      )}
    </div>
  )
}
