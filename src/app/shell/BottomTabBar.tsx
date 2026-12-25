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
      {/* The page fades out under the bar. Its own element: glass inside a named or masked one blurs nothing. */}
      <div aria-hidden className="tabbar-edge" />
      <nav
        aria-label="Main"
        className="vt-pin-tabbar glass fixed inset-x-3 bottom-[calc(max(env(safe-area-inset-bottom)-10px,10px)-var(--ios-viewport-gap,0px))] z-chrome mx-auto max-w-[30rem] touch-none select-none rounded-full p-1"
      >
        <div className="isolate flex h-[54px] items-stretch">
          {TAB_ENTRIES.map((entry, index) => {
            const active = index === activeIndex
            const Icon = entry.icon
            return (
              <Link
                key={entry.id}
                draggable={false}
                to={entry.path}
                aria-current={active ? 'page' : undefined}
                onClick={onNav(entry.path, { active, direction: activeIndex >= 0 && index < activeIndex ? 'back' : 'forward' })}
                className={cx(
                  'tabbar-item relative flex flex-1 flex-col items-center justify-center gap-[2px] rounded-full text-[10.5px] leading-none transition-colors duration-150',
                  active ? 'font-semibold text-accent-600' : 'font-medium text-fg-2',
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
            aria-current={moreActive ? 'page' : undefined}
            className={cx(
              'tabbar-item relative flex flex-1 flex-col items-center justify-center gap-[2px] rounded-full text-[10.5px] leading-none transition-colors duration-150',
              moreActive ? 'font-semibold text-accent-600' : 'font-medium text-fg-2',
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
