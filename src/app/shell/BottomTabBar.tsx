import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import { TAB_ENTRIES, MORE_ENTRIES, isActive } from '../navigation'
import { useNavClick, useShownPath } from './useNavClick'
import { MoreSheet } from './MoreSheet'
import { cx } from '../../shared/ui'

/**
 * Phone tab bar: a flat, full-width glass bar (content scrolls behind it),
 * the primary tabs from the registry + More. Tapping a tab slides the page
 * in from the side of the tapped tab; re-tapping the active tab scrolls it
 * back to the top. `waiting`: nobody is confirmed as signed in yet (WaitingFrame).
 */
export function BottomTabBar({ waiting = false }: { waiting?: boolean }) {
  const { pathname } = useLocation()
  const shown = useShownPath()
  const onNav = useNavClick()
  // Open state remembers the page it was opened on, so any navigation closes
  // the sheet without an effect (and without a Back of its own).
  const [openOn, setOpenOn] = useState<string | null>(null)
  // Forget the origin once the route moves on (render-time adjustment, no
  // effect): otherwise coming back to that page later — Back, or a tab tap —
  // matched `openOn` again and the sheet reopened by itself.
  const [seenPath, setSeenPath] = useState(pathname)
  if (seenPath !== pathname) {
    setSeenPath(pathname)
    if (openOn !== null) setOpenOn(null)
  }
  const moreOpen = openOn === pathname
  const activeIndex = TAB_ENTRIES.findIndex(e => isActive(e, shown))
  const moreActive = MORE_ENTRIES.some(e => isActive(e, shown))

  return (
    <>
      <nav
        aria-label="Main"
        className="vt-pin-tabbar glass-chrome fixed inset-x-0 bottom-[calc(-1*var(--ios-viewport-gap,0px))] z-chrome select-none border-t border-line pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      >
        <div className="flex h-tabbar items-stretch">
          {TAB_ENTRIES.map((entry, index) => {
            const active = index === activeIndex
            const Icon = entry.icon
            return (
              <Link
                key={entry.id}
                to={entry.path}
                aria-current={active ? 'page' : undefined}
                onClick={onNav(entry.path, { active, direction: activeIndex >= 0 && index < activeIndex ? 'back' : 'forward' })}
                className={cx(
                  'flex min-h-[56px] flex-1 flex-col items-center justify-center gap-[3px] text-[11px] leading-none transition-colors duration-150',
                  active ? 'font-semibold text-accent-600' : 'font-medium text-fg-muted',
                )}
              >
                <span className={cx('grid h-6 place-items-center', active && 'animate-tabPop')}>
                  <Icon className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden />
                </span>
                {entry.label}
              </Link>
            )
          })}
          <button
            type="button"
            onClick={() => setOpenOn(pathname)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cx(
              'flex min-h-[56px] flex-1 flex-col items-center justify-center gap-[3px] text-[11px] leading-none transition-colors duration-150',
              moreActive ? 'font-semibold text-accent-600' : 'font-medium text-fg-muted',
            )}
          >
            <span className="grid h-6 place-items-center">
              <MoreHorizontal className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden />
            </span>
            More
          </button>
        </div>
      </nav>
      <MoreSheet waiting={waiting} open={moreOpen} onClose={() => setOpenOn(null)} />
    </>
  )
}
