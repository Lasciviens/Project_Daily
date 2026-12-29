import { Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { qk } from '../../shared/query/keys'
import { usePullToRefresh } from '../../shared/hooks/usePullToRefresh'
import { noteRouterNavigation } from '../../shared/hooks/useHistoryDismiss'
import { useBreakpoint } from '../../shared/hooks/useBreakpoint'
import { preloadInTurn } from '../../shared/hooks/useIdlePreload'
import { STALE } from '../../shared/query/stale'
import { whenSettled } from '../../shared/utils/whenIdle'
import { CommandBar } from '../../shared/components/CommandBar'
import { Toaster } from '../../shared/components/Toaster'
import { ModalHost, useModalStore } from '../../shared/modals'
import { cx } from '../../shared/ui'
import { selectSidebarCollapsed, useSidebarStore, useUIStore } from '../store'
import { collapsesSidebar, isFullHeightRoute } from '../navigation'
import { AppBootstrap } from './AppBootstrap'
import { preloadPages } from '../pages'
import { AIPanel, DevRequestsDrawer, OfflineBanner, ReadTrouble, SHELL_PARTS } from './shellParts'
import { AppSidebar } from './AppSidebar'
import { AppTopBar } from './AppTopBar'
import { MobileHeader } from './MobileHeader'
import { BottomTabBar } from './BottomTabBar'
import { PullToRefreshIndicator } from './PullToRefreshIndicator'

// Remembered scroll offsets per route — restored on a Back (POP) nav so
// returning to a list lands where you left it; forward navs start at top.
const scrollPositions = new Map<string, number>()

/**
 * Scrolls `el` to `top` once the page is tall enough. On a Back the page isn't laid out yet when the route
 * changes (a PageBoard places its cards in a second pass, data may still be arriving), so a single scrollTo
 * was clamped to the top and the page stayed there. The offset is set again each time the page grows, until it
 * fits — or the user scrolls, taps or types first. Returns the stop.
 */
function restoreScroll(el: HTMLElement, top: number): () => void {
  el.scrollTo({ top })
  const page = el.lastElementChild
  if (el.scrollTop >= top - 1 || !page || typeof ResizeObserver === 'undefined') return () => {}
  const ro = new ResizeObserver(() => {
    el.scrollTo({ top })
    if (el.scrollTop >= top - 1) stop()
  })
  const input = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  function stop() {
    ro.disconnect()
    for (const type of input) el.removeEventListener(type, stop)
  }
  ro.observe(page)
  for (const type of input) el.addEventListener(type, stop, { passive: true })
  return stop
}

// Toasts clear the tab bar on phones; bottom-left of the content elsewhere
// (right of the 68px rail, or of the full sidebar).
const TOAST_POSITION = {
  phone: 'left-4 right-4 bottom-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+8px)]',
  tablet: 'bottom-6 left-[calc(68px+env(safe-area-inset-left)+16px)]',
  desktop: 'bottom-6 left-[calc(var(--app-sidebar-w)+env(safe-area-inset-left)+24px)]',
}

/** Since when everything on screen is this fresh: the oldest read of what is shown now, the ones that rarely change (rates,
 *  the weather, lists kept for a day) left out. Null before anything was read. */
function readSince(qc: QueryClient): number | null {
  let since = Infinity
  for (const q of qc.getQueryCache().findAll({ type: 'active' })) {
    const stale = q.observers[0]?.options.staleTime
    if (q.state.dataUpdatedAt > 0 && typeof stale === 'number' && stale <= STALE.long) since = Math.min(since, q.state.dataUpdatedAt)
  }
  return Number.isFinite(since) ? since : null
}

/**
 * The app frame (THEME.md §6): sidebar + top bar from 768px, phone header +
 * tab bar below. The document never scrolls — <main> is the ONE scroll
 * container, which is what keeps the custom pull-to-refresh reliable on iOS
 * (see usePullToRefresh.ts) and lets the glass chrome frost what scrolls
 * behind it.
 */
export function AppShell() {
  const bp = useBreakpoint()
  const phone = bp === 'phone'

  // Pull down to refetch every query except the one-per-session location fix
  // (staleTime: Infinity; re-running it only re-asks the GPS, it isn't data).
  const qc = useQueryClient()
  const pullToRefresh = usePullToRefresh(() => qc.invalidateQueries({
    predicate: query => query.queryKey[0] !== qk.external.geolocation()[0],
  }))

  // What the first download leaves out loads once the page opened first is
  // drawn with its data (whenSettled): the shell's on-demand parts
  // (shellParts.ts), then the other pages' code (app/pages.ts). Loading it
  // earlier slowed that page's own first render; the iPhone has no idle
  // callback, so the parts came at a fixed 1.5 s while the page still read.
  const [partsIn, setPartsIn] = useState(false)
  const [pageShown, setPageShown] = useState(false)
  useEffect(() => {
    if (!pageShown) return
    return whenSettled(qc, () => {
      void preloadInTurn(SHELL_PARTS).then(() => { setPartsIn(true); void preloadPages() })
    })
  }, [pageShown, qc])
  // Ask AI and Requests mount closed once their code is in, as they did at
  // start before, so the first open slides in like every later one. Opened
  // before that, they mount at once. Once mounted they stay (a chat keeps its answer).
  const aiShown = useLatch(useUIStore(s => s.isAIOpen) || (partsIn && AIPanel.isLoaded()))
  const requestsShown = useLatch(useUIStore(s => s.isDevRequestsOpen) || (partsIn && DevRequestsDrawer.isLoaded()))

  const reportScroll = useUIStore(s => s.reportScroll)
  const resetChrome = useUIStore(s => s.resetChrome)
  const { pathname, key: locationKey } = useLocation()
  const navType = useNavigationType()

  // Desktop only: the tablet sidebar is always the rail.
  const sidebarCollapsed = useSidebarStore(selectSidebarCollapsed(collapsesSidebar(pathname)))
  const rail = bp === 'tablet' || sidebarCollapsed

  // The router's own pushes and replaces fire no popstate: tell the overlay
  // history tracking (useHistoryDismiss) where the router put us.
  useLayoutEffect(() => {
    if (navType !== 'POP') noteRouterNavigation()
  }, [locationKey, navType])

  // <main> scrolls, not the document, so react-router's scroll handling never
  // applies: without this a new page kept the previous page's offset.
  // Layout effect (pre-paint) so a view transition's "new" snapshot is taken
  // already at the right offset. A route change also closes every entity
  // popup — one opened on a page must never linger over another. When a link
  // inside a popup made the change, the popup's history entries stay behind
  // the new page; useHistoryDismiss passes over them on Back and Forward.
  useLayoutEffect(() => {
    const el = pullToRefresh.containerProps.ref.current
    const saved = scrollPositions.get(pathname)
    let stopRestore: (() => void) | undefined
    if (navType === 'POP' && saved != null && el) stopRestore = restoreScroll(el, saved)
    else el?.scrollTo({ top: 0 })
    resetChrome()
    useModalStore.getState().closeAll()
    // Before paint, so a page that folds the sidebar (Games) never flashes it open.
    useSidebarStore.getState().enterRoute(collapsesSidebar(pathname))
    return () => stopRestore?.()
  }, [pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  // Without View Transitions (pre-18 iOS Safari, the primary device) route
  // changes would be instant; keying the wrapper by pathname replays the
  // .page-in rise instead. With VT the key stays constant (no double animation).
  const supportsVT = typeof document.startViewTransition === 'function'
  // Only a page that sizes itself against <main> (Games' own panes) gets a
  // definite height. Everywhere else the wrapper must stay auto-height, or a
  // tall page overflows it and runs over <main>'s bottom padding — the last
  // card then sits under the phone tab bar.
  const fullHeight = isFullHeightRoute(pathname)

  const main = (
    <main
      data-app-scroller
      className={cx(
        // overflow-x-hidden: <main> is never a sideways scroller (iOS let Home
        // pan right "forever", 06.10.2026); strips scroll inside themselves.
        // A stable gutter with a mouse or trackpad: the app's 5px scrollbar
        // takes room there, so a section short enough not to scroll made the
        // page — and every header bar on it — wider than a long one (owner,
        // 03.11.2026: a bar never resizes on a tab switch). Touch screens
        // draw their scrollbar over the page and keep the full width.
        'relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain [@media(pointer:fine)]:[scrollbar-gutter:stable]',
        phone && 'pb-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+16px)]',
      )}
      onScroll={e => { const m = e.target as HTMLElement, y = m.scrollTop; reportScroll(y, m.scrollHeight - m.clientHeight); scrollPositions.set(pathname, y) }}
      {...pullToRefresh.containerProps}
    >
      {phone && (
        <PullToRefreshIndicator
          pullDistance={pullToRefresh.pullDistance}
          isRefreshing={pullToRefresh.isRefreshing}
          isReady={pullToRefresh.isReady}
          readAt={pullToRefresh.pullDistance > 24 ? readSince(qc) : null}
        />
      )}
      {pageShown && <Suspense fallback={null}><ReadTrouble /></Suspense>}
      <div key={supportsVT ? 'static' : pathname} className={cx(fullHeight && 'h-full', !supportsVT && 'page-in') || undefined}>
        {/* A page whose code is still loading (only in the first moments after start). */}
        <Suspense fallback={<div aria-busy="true" className="min-h-full" />}>
          <Outlet />
          {!pageShown && <OnShown onShown={setPageShown} />}
        </Suspense>
      </div>
    </main>
  )

  // One tree for every breakpoint (only the chrome swaps), so <main> and the
  // page inside it survive a rotation or a window resize.
  return (
    <div className="page-ground flex h-full overflow-hidden">
      <AppBootstrap />
      {!phone && <AppSidebar rail={rail} collapsible={bp === 'desktop'} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {phone ? <MobileHeader /> : <AppTopBar />}
        {main}
      </div>
      {phone && <BottomTabBar />}
      {requestsShown && <Suspense fallback={null}><DevRequestsDrawer /></Suspense>}
      {aiShown && <Suspense fallback={null}><AIPanel /></Suspense>}
      <CommandBar />
      <ModalHost />
      <Toaster positionClassName={TOAST_POSITION[phone ? 'phone' : rail ? 'tablet' : 'desktop']} />
      {/* With the other parts; at once when the app opens offline (the device has its code). */}
      {(partsIn || !navigator.onLine) && <Suspense fallback={null}><OfflineBanner /></Suspense>}
    </div>
  )
}

/** Commits together with the page beside it in a Suspense boundary: the page is drawn. */
function OnShown({ onShown }: { onShown: (shown: true) => void }) {
  useEffect(() => onShown(true), [onShown])
  return null
}

/** True from the first render `on` is true, and from then on. */
function useLatch(on: boolean): boolean {
  const [latched, setLatched] = useState(on)
  if (on && !latched) setLatched(true)
  return latched || on
}
