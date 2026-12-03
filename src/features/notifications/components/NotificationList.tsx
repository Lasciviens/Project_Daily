import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Archive, Bell, CalendarClock, CheckCheck, ChevronDown, Clapperboard, FileText, FileWarning, Film, Inbox, KeyRound,
  CalendarRange, ListFilter, Pill, Settings2, ShoppingBag, Sparkles, Star, Sunrise, Undo2,
} from 'lucide-react'
import { Button, Card, IconButton, SegmentedControl, Skeleton, Truncate, cx } from '../../../shared/ui'
import { FieldSelect, type FieldChoice } from '../../../shared/components/FieldSelect'
import { useEntityModal } from '../../../shared/modals'
import { useSwipeAction } from '../../../shared/hooks/useSwipeAction'
import { formatTime } from '../../../shared/utils/dateFormat'
import { localDayOf, todayStr } from '../../../shared/utils/dateUtils'
import { posterUrl } from '../../../integrations/tmdb/client'
import {
  NOTICE_GROUPS, NOTICE_KINDS, kindsOfGroup, noticeDetail, noticeRoute, noticeTitle, type NoticeGroup, type NoticeKind, type NoticeTone,
} from '../notificationKinds'
import { groupNoticesByDay } from '../noticeDays'
import { NOTICE_POSTER, type Notice, type NoticeTab } from '../api/notificationsApi'
import {
  DROPDOWN_LIMIT, PAGE_SIZE, useActOnNotice, useMarkAllNoticesRead, useMarkNotice, useNoticeFeed, useShopNotices, useUnreadNotices,
} from '../hooks/useNotifications'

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
// keyboard, Reduce Motion). A mode hides a part, never copies it.

export type NotificationListMode = 'dropdown' | 'page' | 'shop'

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
  wish_period_start: <Star />,
  morning_summary: <Sunrise />,
  weekly_digest: <CalendarRange />,
}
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
  const unread = useUnreadNotices().data ?? 0
  const q = shop ? shopQ : feed
  const rows: Notice[] = shop ? (shopQ.data ?? []) : (feed.data?.pages.flat() ?? [])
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
          <Button size="sm" variant="ghost" icon={<CheckCheck />} className="ml-auto shrink-0"
            tip={tab === 'archive' ? 'Read all: the Unread tab has the notifications to archive' : `Read all: archive every unread ${group === 'all' ? '' : `${groupLabel(group)} `}notification`}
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
          {rows.map(n => <NoticeRow key={n.id} n={n} today={today} mode={mode} onDone={onDone} />)}
        </ul>
      ) : (
        <div className="flex flex-col gap-1">
          {groupNoticesByDay(rows, n => localDayOf(n.created_at) ?? today, today).map(g => (
            <section key={g.day} aria-label={g.label}>
              <h3 className={cx('pb-0.5 pt-1.5 text-micro font-semibold uppercase tracking-wide text-fg-muted', page ? 'px-2' : 'px-2.5')}>{g.label}</h3>
              <ul className="flex flex-col">
                {g.rows.map(n => <NoticeRow key={n.id} n={n} today={today} mode={mode} onDone={onDone} />)}
              </ul>
            </section>
          ))}
        </div>
      )}

      {!shop && feed.hasNextPage && <MoreNotices page={page} loading={feed.isFetchingNextPage} onMore={() => void feed.fetchNextPage()} />}
    </div>
  )
  // The page's list is a card (the icon tiles need its surface); the drop-down is already one.
  return page ? <Card>{body}</Card> : body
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
  const [title, line] = tab === 'unread'
    ? [group === 'all' ? 'You’re all caught up' : `No unread ${type}notifications`, 'New notifications show here first.']
    : [`No ${type}notifications in the archive`, 'A notification you read, open or swipe away moves here.']
  return (
    <div className={cx('flex items-center gap-3 text-left', compact ? 'px-2.5 py-3' : 'px-1 py-5')}>
      <span aria-hidden data-tone={tab === 'unread' ? 'success' : undefined}
        className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-full [&_svg]:h-[18px] [&_svg]:w-[18px]', tab === 'unread' ? 'tone-soft tone-text' : 'bg-surface-2 text-fg-muted')}>
        {tab === 'unread' ? <CheckCheck /> : <Bell />}
      </span>
      <span className="min-w-0">
        <span className="block text-body font-medium text-fg">{title}</span>
        <span className="block text-meta text-fg-muted">{line}</span>
      </span>
    </div>
  )
}

function NoticeRow({ n, today, mode, onDone }: { n: Notice; today: string; mode: NotificationListMode; onDone?: () => void }) {
  const modal = useEntityModal()
  const navigate = useNavigate()
  const act = useActOnNotice()
  const mark = useMarkNotice()
  const unread = !n.read_at
  // Among Needs a look's rows (NeedsALookSheet's LookRow): its padding, a 28 px tile and its title weight — every row
  // there is unread, so the weight would tell nothing.
  const shop = mode === 'shop'
  const tone = KIND_TONE[n.kind]
  const swipe = useSwipeAction(() => toggle())
  function toggle() { mark.mutate({ id: n.id, read: unread }, { onError: () => swipe.reset() }) }

  // The way to the thing is fixed per kind (notificationKinds.ts): a Shop thing or a film opens its own popup, the
  // rest their page. Never a URL from the row.
  function open() {
    if (!n.acted_at || unread) act.mutate(n.id)
    onDone?.()
    if (n.kind === 'shop_bought_draft' && n.link_id && n.subject) modal.open({ kind: 'shop-item', id: n.link_id, section: 'purchase' })
    else if ((n.kind === 'follow_new_title' || n.kind === 'follow_trailer' || n.kind === 'release_reminder') && n.subject_tmdb) {
      modal.open({ kind: 'media', tmdbId: n.subject_tmdb, mediaType: n.subject_media ?? 'movie' })
    } else navigate(noticeRoute(n))
  }

  return (
    <li className="relative min-w-0 overflow-hidden rounded-row">
      {swipe.dx < 0 && (
        <span aria-hidden data-tone={swipe.armed ? (unread ? 'success' : 'info') : undefined}
          className={cx('absolute inset-0 flex items-center justify-end gap-1.5 rounded-row pr-4 text-meta font-semibold [&_svg]:h-4 [&_svg]:w-4',
            swipe.armed ? 'tone-soft tone-text' : 'bg-surface-2 text-fg-muted')}>
          {unread ? <Archive /> : <Inbox />}{unread ? 'Archive' : 'Unread'}
        </span>
      )}
      <div {...swipe.rowProps} className={cx('relative flex min-w-0 items-center gap-1', swipe.dx < 0 && 'bg-surface')}>
        <button type="button" onClick={open} className={cx('row row-interactive min-w-0 flex-1 items-start gap-2.5 py-2 text-left', shop && 'px-2')}>
          <span aria-hidden data-tone={tone}
            className={cx('mt-0.5 grid shrink-0 place-items-center rounded-control tone-soft tone-text [&_svg]:h-4 [&_svg]:w-4', shop ? 'h-7 w-7' : 'h-8 w-8')}>
            {KIND_ICON[n.kind]}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline gap-2">
              <Truncate className={cx('min-w-0 flex-1 text-body', shop || unread ? 'font-semibold text-fg' : 'font-medium text-fg-2')}>{noticeTitle(n, today)}</Truncate>
              {!shop && <span className="shrink-0 text-meta tabular-nums text-fg-muted">{formatTime(n.created_at)}</span>}
            </span>
            <Truncate className="text-meta text-fg-muted">{noticeDetail(n)}</Truncate>
          </span>
          {n.subject_poster && NOTICE_POSTER.test(n.subject_poster) && (
            <img src={posterUrl(n.subject_poster, 'w92')} alt="" loading="lazy" decoding="async"
              className="mt-0.5 h-12 w-8 shrink-0 rounded-[4px] bg-surface-2 object-cover" />
          )}
        </button>
        <IconButton size="sm" className="shrink-0" label={unread ? 'Archive: move it to the archive (or swipe it left)' : 'Unread: put it back in Unread (or swipe it left)'} onClick={toggle}>
          {unread ? <Archive /> : <Inbox />}
        </IconButton>
      </div>
    </li>
  )
}
