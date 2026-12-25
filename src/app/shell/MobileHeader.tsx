import { useLocation } from 'react-router-dom'
import { Search, Sparkles, ClipboardList } from 'lucide-react'
import { useUIStore } from '../store'
import { routeTitle } from '../navigation'
import { SettingsMenu } from '../../shared/components/SettingsMenu'
import { NotificationBell } from '../../features/notifications/components/NotificationBell'
import { IconButton, Truncate, cx } from '../../shared/ui'

/**
 * Phone header (< 768px, or a landscape phone). Glass over the status bar
 * (black-translucent PWA), so its content starts below the safe-area inset.
 * Slides away while scrolling down and returns on any upward scroll; a
 * matching negative margin lets <main> fill the gap. `waiting`: the page's name alone (WaitingFrame).
 */
export function MobileHeader({ waiting = false }: { waiting?: boolean }) {
  const { pathname } = useLocation()
  const hidden = useUIStore(s => s.chromeHidden)
  const openCommandBar = useUIStore(s => s.openCommandBar)
  const isAIOpen = useUIStore(s => s.isAIOpen)
  const toggleAI = useUIStore(s => s.toggleAI)
  const isDevRequestsOpen = useUIStore(s => s.isDevRequestsOpen)
  const toggleDevRequests = useUIStore(s => s.toggleDevRequests)

  return (
    <header
      className={cx(
        'header-edge relative z-chrome shrink-0 pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
        'transition-[transform,margin] duration-300 will-change-transform',
        hidden && '-translate-y-full -mb-[calc(var(--app-header-h)+env(safe-area-inset-top))]',
      )}
    >
      {/* The icons stand 38 px apart, so the longest page name, "Notifications", fits. */}
      <div className="relative flex h-header items-center gap-2 pl-4 pr-3">
        <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" className="h-7 w-7 shrink-0" />
        <Truncate as="p" className="ml-1.5 flex-1 text-head font-bold tracking-tight text-fg">{routeTitle(pathname)}</Truncate>
        {!waiting && (
          <>
            <div className="vt-pin-header glass flex h-11 items-center rounded-full px-0.5 [&_.icon-btn]:w-[38px]">
              <IconButton label="Search" onClick={openCommandBar}><Search strokeWidth={1.9} aria-hidden /></IconButton>
              <IconButton label="Ask AI" aria-pressed={isAIOpen} onClick={toggleAI} className={isAIOpen ? 'bg-accent-50 !text-accent-700' : undefined}>
                <Sparkles strokeWidth={1.9} aria-hidden />
              </IconButton>
              <IconButton label="Requests" aria-pressed={isDevRequestsOpen} onClick={toggleDevRequests} className={isDevRequestsOpen ? 'bg-accent-50 !text-accent-700' : undefined}>
                <ClipboardList strokeWidth={1.9} aria-hidden />
              </IconButton>
              <NotificationBell look="header" />
            </div>
            <SettingsMenu />
          </>
        )}
      </div>
    </header>
  )
}
