import { Suspense } from 'react'
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react'
import { Bell } from 'lucide-react'
import { Skeleton, cx } from '../../../shared/ui'
import { useHistoryDismiss } from '../../../shared/hooks/useHistoryDismiss'
import { useIdlePreload } from '../../../shared/hooks/useIdlePreload'
import { lazyPart } from '../../../shared/utils/lazyPage'
import { useFeedFollowsUnread, useUnreadNotices } from '../hooks/useUnread'
import { useAppIconBadge } from '../hooks/useAppIconBadge'

// The center's list is its own download (217 made it a full center: tabs, the type list, swipe): the shell carries only
// the bell and its count, and the list loads at the first quiet moment after a page is drawn, so opening is instant.
const NotificationList = lazyPart('NotificationList', () => import('./NotificationList').then(m => m.NotificationList))
const LIST_PARTS = [NotificationList] as const

/** The drop-down's list. While it is open Back closes it, and the page under it stays. */
function BellList({ close }: { close: () => void }) {
  useHistoryDismiss(true, close)
  return (
    <Suspense fallback={<div aria-busy="true" className="flex flex-col gap-1 p-1"><Skeleton className="h-9 w-full rounded-row" /><Skeleton className="h-14 w-full rounded-row" /></div>}>
      <NotificationList mode="dropdown" onDone={close} />
    </Suspense>
  )
}

/**
 * The bell next to the avatar (top bar and phone header): the unread count, and a drop-down with the newest
 * notifications (the shared NotificationList in its `dropdown` mode) that leads to the Notifications page. `bar`: bordered
 * like the top bar's Ask AI and Requests; `header`: a plain icon button like the phone header's.
 */
export function NotificationBell({ look }: { look: 'bar' | 'header' }) {
  const read = useUnreadNotices()
  const answer = read.data
  // A changed count refreshes the lists, so the drop-down never opens on an older list than the badge.
  useFeedFollowsUnread(answer)
  // The app's icon on the home screen says the same number (this query's answer: nothing is read twice).
  useAppIconBadge(answer, read.dataUpdatedAt)
  const unread = answer ?? 0
  useIdlePreload(LIST_PARTS)
  const label = unread ? `Notifications: ${unread} unread` : 'Notifications'
  const count = unread > 99 ? '99+' : String(unread)
  return (
    <Popover>
      <PopoverButton aria-label={label} title={label}
        className={cx(look === 'bar'
          ? 'relative inline-flex h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-transparent bg-surface px-2.5 text-fg-2 shadow-float dark:border-line transition-colors duration-100 [@media(hover:hover)]:hover:text-fg [@media(pointer:coarse)]:h-11 data-[open]:border-accent-500/30 data-[open]:bg-accent-50 data-[open]:text-accent-700'
          : 'icon-btn relative data-[open]:bg-accent-50 data-[open]:!text-accent-700')}>
        <Bell className={look === 'bar' ? 'h-4 w-4' : 'h-[18px] w-[18px]'} strokeWidth={look === 'bar' ? 2 : 1.9} aria-hidden />
        {unread > 0 && (
          <span aria-hidden
            className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 text-micro font-bold leading-none tabular-nums text-on-danger ring-2 ring-canvas">
            {count}
          </span>
        )}
      </PopoverButton>
      <PopoverPanel
        anchor={{ to: 'bottom end', gap: 8, padding: 12 }}
        className="menu glass-text [--anchor-max-height:calc(100dvh-9rem)] w-[min(24rem,calc(100vw-24px))] overscroll-contain"
      >
        {({ close }) => <BellList close={close} />}
      </PopoverPanel>
    </Popover>
  )
}
