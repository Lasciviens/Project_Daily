import { useEffect, useState, useSyncExternalStore } from 'react'
import { WifiOff } from 'lucide-react'
import { Button, EmptyState } from '../../shared/ui'
import { useBreakpoint } from '../../shared/hooks/useBreakpoint'
import { askNow, renewalTrouble, watchRenewal } from '../../shared/net/renewal'
import { selectSidebarCollapsed, useSidebarStore } from '../store'
import { AppSidebar } from './AppSidebar'
import { AppTopBar } from './AppTopBar'
import { BottomTabBar } from './BottomTabBar'
import { MobileHeader } from './MobileHeader'

/** A renewal is mostly done sooner: until then the frame says nothing. */
const QUIET_MS = 1200

/**
 * The app's frame while a stored sign-in is renewed (SessionGuard): the page's name and the ways to the other pages, in
 * the places they keep. Nothing of the account: no reads, no kept answers, no bell, no name — the server has not said yet
 * that this sign-in still stands. Without a connection it says so and goes on by itself once there is one.
 */
export function WaitingFrame() {
  const bp = useBreakpoint()
  const phone = bp === 'phone'
  const collapsed = useSidebarStore(selectSidebarCollapsed(false))
  const trouble = useSyncExternalStore(watchRenewal, renewalTrouble)
  const offline = useSyncExternalStore(watchOnline, () => navigator.onLine === false)
  const [long, setLong] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setLong(true), QUIET_MS)
    return () => clearTimeout(id)
  }, [])

  return (
    <div className="flex h-full overflow-hidden bg-canvas">
      {!phone && <AppSidebar rail={bp === 'tablet' || collapsed} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {phone ? <MobileHeader waiting /> : <AppTopBar waiting />}
        <main data-app-scroller aria-busy="true" className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-4 pb-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom))]">
          <div role="status">
            {long && (offline || trouble ? (
              <EmptyState
                icon={<WifiOff />}
                title={offline ? 'No connection' : 'The server can’t be reached'}
                description="It goes on by itself. You stay signed in."
                action={<Button onClick={askNow}>Try again</Button>}
              />
            ) : <p className="text-body text-fg-muted">Connecting…</p>)}
          </div>
        </main>
      </div>
      {phone && <BottomTabBar />}
    </div>
  )
}

function watchOnline(tell: () => void): () => void {
  window.addEventListener('online', tell)
  window.addEventListener('offline', tell)
  return () => {
    window.removeEventListener('online', tell)
    window.removeEventListener('offline', tell)
  }
}
