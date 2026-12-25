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
  const scrolled = useUIStore(s => s.chromeScrolled)
  const openCommandBar = useUIStore(s => s.openCommandBar)
  const isAIOpen = useUIStore(s => s.isAIOpen)
  const toggleAI = useUIStore(s => s.toggleAI)
  const isDevRequestsOpen = useUIStore(s => s.isDevRequestsOpen)
  const toggleDevRequests = useUIStore(s => s.toggleDevRequests)

  return (
    <header
      className={cx(
        'vt-pin-header glass-chrome relative z-chrome shrink-0 border-b pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
        'transition-[box-shadow,border-color,transform,margin] duration-300 will-change-transform',
        scrolled ? 'border-line shadow-float' : 'border-line/60',
        hidden && '-translate-y-full -mb-[calc(var(--app-header-h)+env(safe-area-inset-top))]',
      )}
    >
      {/* At 430 px and below the icons sit tighter (40 px, no gap), so the longest page name, "Notifications", fits. */}
      <div className="flex h-header items-center gap-1 pl-4 pr-1.5 max-[430px]:gap-0 max-[430px]:pl-3 max-[430px]:[&_.icon-btn]:w-10">
        <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" className="h-7 w-7 shrink-0" />
        <Truncate as="p" className="ml-1.5 flex-1 text-head font-bold tracking-tight text-fg">{routeTitle(pathname)}</Truncate>
        {!waiting && (
          <>
            <IconButton label="Search" onClick={openCommandBar}><Search strokeWidth={1.9} aria-hidden /></IconButton>
            <IconButton label="Ask AI" aria-pressed={isAIOpen} onClick={toggleAI} className={isAIOpen ? 'bg-accent-50 !text-accent-700' : undefined}>
              <Sparkles strokeWidth={1.9} aria-hidden />
            </IconButton>
            <IconButton label="Requests" aria-pressed={isDevRequestsOpen} onClick={toggleDevRequests} className={isDevRequestsOpen ? 'bg-accent-50 !text-accent-700' : undefined}>
              <ClipboardList strokeWidth={1.9} aria-hidden />
            </IconButton>
            <NotificationBell look="header" />
            <SettingsMenu />
          </>
        )}
      </div>
    </header>
  )
}
