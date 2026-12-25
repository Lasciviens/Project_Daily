import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { WifiOff } from 'lucide-react'
import { Button, EmptyState } from '../../shared/ui'
import { useBreakpoint } from '../../shared/hooks/useBreakpoint'
import { useOnline } from '../../shared/hooks/useOnline'
import { renewalTrouble, watchRenewal } from '../../shared/net/renewal'
import { useAskAgain } from '../../shared/hooks/useAskAgain'
import { collapsesSidebar } from '../navigation'
import { selectSidebarCollapsed, useSidebarStore } from '../store'
import { AppSidebar } from './AppSidebar'
import { AppTopBar } from './AppTopBar'
import { BottomTabBar } from './BottomTabBar'
import { MobileHeader } from './MobileHeader'

/** A renewal is mostly done sooner: until then the frame says nothing … */
const QUIET_MS = 1200
/** … and from here on it offers to try again, also while a try is still out. */
const LONG_MS = 6000

/**
 * The app's frame while a stored sign-in is renewed (SessionGuard): the page's name and the ways to the other pages, in
 * the places they keep. Nothing of the account: no reads, no kept answers, no bell, no name — the server has not said yet
 * that this sign-in still stands. Without a connection it says so and goes on by itself once there is one.
 */
export function WaitingFrame() {
  const bp = useBreakpoint()
  const phone = bp === 'phone'
  const { pathname } = useLocation()
  const collapsed = useSidebarStore(selectSidebarCollapsed(collapsesSidebar(pathname)))
  const trouble = useSyncExternalStore(watchRenewal, renewalTrouble)
  const online = useOnline()
  const [waited, setWaited] = useState(0)
  useEffect(() => {
    const ids = [QUIET_MS, LONG_MS].map(ms => setTimeout(() => setWaited(ms), ms))
    return () => ids.forEach(clearTimeout)
  }, [])
  const [asking, askAgain] = useAskAgain()

  return (
    <div className="flex h-full overflow-hidden bg-canvas">
      {!phone && <AppSidebar rail={bp === 'tablet' || collapsed} collapsible={bp === 'desktop'} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {phone ? <MobileHeader waiting /> : <AppTopBar waiting />}
        <main data-app-scroller className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-4 pb-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom))]">
          <div role="status">
            {waited > 0 && (!online || trouble || waited === LONG_MS ? (
              <EmptyState
                icon={<WifiOff />}
                title={!online ? 'No connection' : trouble ? 'The server can’t be reached' : 'Still connecting'}
                description="It tries again by itself. You stay signed in."
                action={<Button loading={asking} onClick={askAgain}>Try again</Button>}
              />
            ) : <p className="text-body text-fg-muted">Connecting…</p>)}
          </div>
        </main>
      </div>
      {phone && <BottomTabBar waiting />}
    </div>
  )
}
