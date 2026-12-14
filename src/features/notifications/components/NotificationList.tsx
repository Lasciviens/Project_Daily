import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Archive, Bell, CalendarClock, CalendarPlus, CheckCheck, ChevronDown, ChevronUp, Clapperboard, FileText, FileWarning, Film, Inbox, KeyRound,
  CalendarRange, CalendarX2, Check, ListFilter, MonitorPlay, NotebookPen, Pill, Play, Repeat, Settings2, ShieldAlert, ShoppingBag, Sparkles, Star, Sunrise, Ticket, Tv, Undo2, X,
} from 'lucide-react'
import { Button, Card, IconButton, SegmentedControl, Skeleton, Truncate, cx } from '../../../shared/ui'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { useEntityModal } from '../../../shared/modals'
import { useSwipeAction } from '../../../shared/hooks/useSwipeAction'
import { formatTime } from '../../../shared/utils/dateFormat'
import { localDayOf, todayStr } from '../../../shared/utils/dateUtils'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import {
  NOTICE_GROUPS, NOTICE_KINDS, NOTICE_SERIES_UNSUPPORTED, NOTICE_WAITS, isNoticeUuid, kindsOfGroup, noticeDetail, noticeRoute, noticeTitle, type NoticeGroup, type NoticeKind,
  type NoticeTone,
} from '../notificationKinds'
import { useSeriesAnswer } from '../../calendar/imports/useSeriesAnswer'
import { useImportList } from '../../calendar/imports/useImport'
import { SERIES_UNSUPPORTED_TEXT, canAccept, seriesGroups } from '../../calendar/imports/importCardRules'
import { groupNoticesByDay } from '../noticeDays'
import { DOSE_KIND, collapseDoses, dosesDetail, dosesTitle } from '../noticeCollapse'
import { NOTICE_POSTER, feedRows, type Notice, type NoticeTab } from '../api/notificationsApi'
import {
  DROPDOWN_LIMIT, PAGE_SIZE, useActOnNotice, useCarriedNotices, useMarkAllNoticesRead, useMarkNotice, useNoticeDelivery, useNoticeFeed, useShopNotices,
  useUnreadOfKind,
  useUnreadNotices,
} from '../hooks/useNotifications'
import { useOpenNoticeTitle } from '../hooks/useNoticeLanding'

// THE notification center (owner, 03.12.2026: "Every thing goes through notfications in the app … 2 tabs; 1 is unreaded,
// one is archive. Make it look like a professional app notification center!!"; 12.11.2026: "same job, one component"):
// the bell's drop-down, the Notifications page and Shop → Needs a look render this one component.
//   · `dropdown` and `page`: the tabs Unread | Archive (read = archived), the type filter, Read all (with Undo), the
//     notices grouped by day (Today, Yesterday, DD.MM.YYYY) with each one's time, More (and, on the page, more as it
//     scrolls). The drop-down adds its title, See all and ⚙ in a first line; the page puts ⚙ beside Read all.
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
  wish_period_start: <Star />,
  morning_summary: <Sunrise />,
  weekly_digest: <CalendarRange />,
  season_announced: <Tv />,
  season_premiere: <CalendarPlus />,
  title_trailer: <Play />,
  cinema_date: <Ticket />,
  streaming_arrival: <MonitorPlay />,
  icloud_series_new: <Repeat />,
  icloud_held: <ShieldAlert />,
  icloud_import_changed: <CalendarX2 />,
}
// The kinds about one film or show: opening one opens the title's popup (its TMDB id comes from the feed, checked).
const MEDIA_POPUP_KINDS: ReadonlySet<NoticeKind> = new Set<NoticeKind>(['follow_new_title', 'follow_trailer', 'release_reminder',
  'season_announced', 'season_premiere', 'title_trailer', 'cinema_date', 'streaming_arrival'])
const KIND_TONE = Object.fromEntries(NOTICE_KINDS.map(k => [k.kind, k.tone])) as Record<NoticeKind, NoticeTone>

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
  const feed = useNoticeFeed({ tab, group, pageSize: page ? PAGE_SIZE : DROPDOWN_LIMIT, enabled: !shop })
  const shopQ = useShopNotices(shop)
  // The Unread tab's count and Read all follow the type filter (owner-critic C16).
  const unread = useUnreadNotices(group).data ?? 0
  const q = shop ? shopQ : feed
  // Read defensively: a page of another shape (an older build's kept copy) gives no rows, never a crash.
  const rows: Notice[] = shop ? (shopQ.data ?? []) : feedRows(feed.data?.pages)
  // The missed doses' own count — every unread one, not only the loaded rows (the collapsed row's title and Archive all).
  const doseCount = useUnreadOfKind(DOSE_KIND, !shop && tab === 'unread' && rows.some(n => n.kind === DOSE_KIND && !n.read_at)).data ?? 0
  const lines = collapseDoses(rows, tab === 'unread' ? doseCount : 0)
  const dosesOf = (d: Notice[] | null) => (d ? { rows: d, total: Math.max(doseCount, d.length) } : null)
  const readAll = useMarkAllNoticesRead()
  const today = todayStr()

  // Shop's list sits among Needs a look's rows: no header, and nothing at all while it has none.
  if (shop && !q.isError && (q.isLoading || rows.length === 0)) return null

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
          <SegmentedControl size="sm" fit label="Notifications to show" value={tab} onChange={setTab}
            options={[
              { value: 'unread', label: <>Unread{unread > 0 && <span className="tabular-nums text-fg-muted">{unread > 99 ? '99+' : unread}</span>}</>, tip: `Unread: ${unread} notification${unread === 1 ? '' : 's'} to look at` },
              { value: 'archive', label: 'Archive', tip: 'Archive: the notifications you have read' },
            ]} />
          <div className="min-w-0 shrink">
            <FieldSelect label="Type" value={group} options={TYPE_CHOICES} onChange={setGroup} align="start"
              buttonClassName={cx('btn-ghost btn-sm max-w-full gap-1 !px-2 data-[open]:bg-surface-hover', group !== 'all' && 'text-fg')}>
              {() => (
                <>
                  <ListFilter aria-hidden className="h-4 w-4 shrink-0" />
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
            disabled={tab === 'archive' || unread === 0} loading={readAll.isPending}
            onClick={() => readAll.mutate(group === 'all' ? undefined : kindsOfGroup(group))}>
            <span className="hidden @[20rem]:inline">Read all</span>
          </Button>
          {page && settings}
        </div>
      )}

      {q.isError ? (
        <p role="alert" className="flex items-center gap-2 px-2 py-2 text-meta text-fg-muted">
          Notifications could not be read.
          <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Try again</Button>
        </p>
      ) : q.isLoading ? (
        <ul aria-busy="true" className="flex flex-col gap-1">
          {Array.from({ length: page ? 4 : 3 }, (_, i) => <li key={i}><Skeleton className="h-14 w-full rounded-row" /></li>)}
        </ul>
      ) : rows.length === 0 ? (
        <EmptyCenter tab={tab} group={group} compact={!page} />
      ) : shop ? (
        <ul className="-mx-2 flex flex-col">
          {lines.map(l => <NoticeRow key={l.doses ? 'doses' : l.n.id} n={l.n} doses={dosesOf(l.doses)} today={today} mode={mode} onDone={onDone} />)}
        </ul>
      ) : (
        <div className="flex flex-col gap-1">
          {groupNoticesByDay(lines, l => localDayOf(l.n.created_at) ?? today, today).map(g => (
            <section key={g.day} aria-label={g.label}>
              <h3 className={cx('pb-0.5 pt-1.5 text-micro font-semibold uppercase tracking-wide text-fg-muted', page ? 'px-2' : 'px-2.5')}>{g.label}</h3>
              <ul className="flex flex-col">
                {g.rows.map(l => <NoticeRow key={l.doses ? 'doses' : l.n.id} n={l.n} doses={dosesOf(l.doses)} today={today} mode={mode} onDone={onDone} />)}
              </ul>
            </section>
          ))}
        </div>
      )}

      {!shop && feed.hasNextPage && <MoreNotices page={page} loading={feed.isFetchingNextPage} onMore={() => void feed.fetchNextPage()} />}
    </div>
  )
  // The page's list is a card (the icon tiles need its surface; on a phone without its own padding — the rows have
  // theirs); the drop-down is already one.
  return page ? <Card padded={false} className="px-1 py-2 sm:p-5">{body}</Card> : body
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
      <Button size="sm" variant={page ? 'secondary' : 'ghost'} loading={loading} onClick={onMore} tip="More: show older notifications">More</Button>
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

function NoticeRow({ n, doses = null, today, mode, onDone, readOnly = false, inGroup = false }: {
  n: Notice; today: string; mode: NotificationListMode; onDone?: () => void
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
  const [open, setOpen] = useState(false)
  const [posterGone, setPosterGone] = useState(false)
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
  function toggle() {
    // The collapsed doses: every unread dose, loaded or not, with "N archived · Undo" (Undo brings back exactly those).
    if (doses) archiveAll.mutate([DOSE_KIND], { onError: () => swipe.reset() })
    else mark.mutate({ id: n.id, read: unread }, { onError: () => swipe.reset() })
  }
  const poster = !posterGone && n.subject_poster && NOTICE_POSTER.test(n.subject_poster) ? posterUrl(n.subject_poster, 'w92') : null

  // The way to the thing is fixed per kind (notificationKinds.ts): a Shop thing or a film opens its own popup, the
  // rest their page. Never a URL from the row.
  function openThing() {
    // The collapsed doses open into their rows; each of those opens its own dose.
    if (doses) { setOpen(o => !o); return }
    // A notice that waits for an answer or a fix (NOTICE_WAITS) is only marked acted on, once: it stays in Unread.
    if (NOTICE_WAITS.has(n.kind) ? !n.acted_at : !n.acted_at || unread) act.mutate(n.id)
    if (delivery) { setOpen(o => !o); return }
    onDone?.()
    if (n.kind === 'shop_bought_draft' && n.link_id && n.subject) modal.open({ kind: 'shop-item', id: n.link_id, section: 'purchase' })
    else if (MEDIA_POPUP_KINDS.has(n.kind) && n.subject_tmdb) {
      openTitle({ tmdbId: n.subject_tmdb, mediaType: n.subject_media ?? 'movie' })
    } else navigate(noticeRoute(n))
  }

  return (
    <li className="relative min-w-0 overflow-hidden rounded-row">
      {swipe.dx < 0 && (
        <span aria-hidden data-tone={swipe.armed ? (unread ? 'success' : 'info') : undefined}
          className={cx('absolute inset-0 flex items-center justify-end gap-1.5 rounded-row pr-4 text-meta font-semibold [&_svg]:h-4 [&_svg]:w-4',
            swipe.armed ? 'tone-soft tone-text' : 'bg-surface-2 text-fg-muted')}>
          {unread ? <Archive /> : <Inbox />}{doses ? 'Archive all' : unread ? 'Archive' : 'Unread'}
        </span>
      )}
      <div {...swipe.rowProps} className={cx('relative flex min-w-0 items-center gap-1', swipe.dx < 0 && 'bg-surface')}>
        <button type="button" onClick={openThing} aria-expanded={delivery || doses ? open : undefined}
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
              {doses && (open ? <ChevronUp aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" /> : <ChevronDown aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />)}
              {!shop && <span className="shrink-0 pt-px text-meta tabular-nums text-fg-muted">{formatTime(n.created_at)}</span>}
            </span>
            {detail && <Truncate className="text-meta text-fg-muted">{detail}</Truncate>}
            {DATA_CREDIT[n.kind] && <span className="block text-micro text-fg-faint">{DATA_CREDIT[n.kind]}</span>}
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
      {delivery && open && <DeliveryText noticeId={n.id} home={n.kind === 'morning_summary'} today={today} mode={mode} onDone={onDone} />}
      {doses && open && (
        <ul aria-label="The missed doses" className="ml-4 flex flex-col border-l-2 border-line pl-1">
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

/** Accept / Decline of a repeating iPhone event, under its row's text (the series sheet and Settings use the same hook).
 *  An event the app can't follow offers only Decline (its extra says so). */
function SeriesAnswerButtons({ seriesId, canAccept, className = 'ml-[2.875rem] mr-2 pb-2', icons = true, onAnswered }: {
  seriesId: string; canAccept: boolean; className?: string
  /** The grouped list's rows: words only, so both buttons fit beside the event's name on a phone (one line a row). */
  icons?: boolean
  /** After an answer the server took: the grouped list leaves the row out at once. */
  onAnswered?: () => void
}) {
  const answer = useSeriesAnswer()
  const busy = answer.isPending ? answer.variables?.answer : undefined
  const done = { onSuccess: () => onAnswered?.() }
  return (
    <div className={cx('flex items-center gap-1.5', className)}>
      {canAccept && (
        <Button size="sm" variant="secondary" icon={icons ? <Check /> : undefined} tip="Accept · bring this repeating event into the app"
          loading={busy === 'accept'} disabled={!!busy} onClick={() => answer.mutate({ id: seriesId, answer: 'accept' }, done)}>
          Accept
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={icons ? <X /> : undefined} tip="Decline · never ask about it again"
        loading={busy === 'decline'} disabled={!!busy} onClick={() => answer.mutate({ id: seriesId, answer: 'decline' }, done)}>
        Decline
      </Button>
    </div>
  )
}

/** At most this many repeats under a grouped notice; the rest are in Settings → Calendar. */
const SERIES_SHOWN = 10

/** A calendar's waiting repeats under its grouped notice, each with Accept / Decline. Read when opened, from the
 *  Settings card's own read (`importList`: it reads the iCloud home, so never in the background); the series' ids are
 *  the server's, the buttons send only an id and an answer. */
function CalendarSeriesList({ calendarId, onDone }: { calendarId: string; onDone?: () => void }) {
  const [open, setOpen] = useState(false)
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const q = useImportList({ enabled: open })
  const waiting = seriesGroups(q.data?.series ?? []).waiting.filter(s => s.calendarId === calendarId && !answered.has(s.id))
  const shown = waiting.slice(0, SERIES_SHOWN)
  const more = waiting.length - shown.length
  return (
    <div className="ml-[2.875rem] mr-2 flex flex-col pb-2">
      <Button size="sm" variant="ghost" className="self-start" icon={open ? <ChevronUp /> : <ChevronDown />} aria-expanded={open}
        tip={open ? 'Hide the repeating events' : 'Answer here: each repeating event with its own Accept and Decline'} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide' : 'Answer here'}
      </Button>
      {open && (
        q.isLoading ? <Skeleton className="mt-1 h-10 w-full rounded-row" />
          : q.isError ? (
            <p role="alert" className="flex flex-wrap items-center gap-x-2 text-meta text-fg-muted">
              {q.error instanceof Error ? q.error.message : 'The repeating events could not be read'}
              <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Try again</Button>
            </p>
          ) : waiting.length === 0 ? <p className="px-1 py-1 text-meta text-fg-muted">None wait any more</p>
          : (
            <>
              {/* One line a repeat, the buttons in one column at the right (Decline always in the same place); the
                  names line up with the notice's title (pl-2), divided like the list around them. */}
              <ul aria-label="Repeating events to answer" className="flex flex-col divide-y divide-line pl-2">
                {shown.map(s => (
                  <li key={s.id} className="flex items-center gap-2 py-1.5">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <Truncate className="text-body text-fg">{s.summary}</Truncate>
                      <Truncate className={cx('text-meta', s.unsupported ? 'text-warn' : 'text-fg-muted')}>{s.unsupported ? SERIES_UNSUPPORTED_TEXT : s.words ?? 'Repeats'}</Truncate>
                    </span>
                    <SeriesAnswerButtons seriesId={s.id} canAccept={canAccept(s)} className="shrink-0" icons={false}
                      onAnswered={() => setAnswered(a => new Set(a).add(s.id))} />
                  </li>
                ))}
              </ul>
              {more > 0 && (
                <Link to="/settings?tab=calendar" onClick={onDone} className="btn-ghost btn-sm self-start text-accent-600"
                  title="Calendar: every repeating event waiting, on the iPhone calendars card in Settings → Calendar">
                  +{more} more in Settings
                </Link>
              )}
            </>
          )
      )}
    </div>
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
        : q.isError ? <p role="alert" className="text-meta text-fg-muted">What it said could not be read. <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Try again</Button></p>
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
