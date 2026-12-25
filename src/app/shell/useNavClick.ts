import { useEffect, useSyncExternalStore, type MouseEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { useViewTransitionNav } from '../../shared/hooks/useViewTransitionNav'

/** Scrolls the app's one scroll container (<main data-app-scroller>) back to the top. */
export function scrollMainToTop() {
  document.querySelector<HTMLElement>('[data-app-scroller]')?.scrollTo({ top: 0, behavior: 'smooth' })
}

// Where a tapped shell link leads, until that page is there: drawing a full page takes a phone a moment, and the screen
// stands still for it (the page change is two pictures, useViewTransitionNav). The tapped entry lights up before that.
let heading: string | null = null
let forget: ReturnType<typeof setTimeout> | undefined
const watchers = new Set<() => void>()
function head(to: string | null) {
  clearTimeout(forget)
  // A link that leads nowhere new (a redirect back) never keeps the wrong entry lit for good; a page whose code comes over
  // a slow line has time to come.
  if (to !== null) forget = setTimeout(() => head(null), 10_000)
  if (heading === to) return
  heading = to
  watchers.forEach(w => w())
}
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }

/** The page the shell's navigation shows as open: the one being opened, else the open one. */
export function useShownPath(): string {
  const { pathname } = useLocation()
  const to = useSyncExternalStore(watch, () => heading)
  useEffect(() => { head(null) }, [pathname])
  return to ?? pathname
}

interface NavClickOptions {
  /** Tab-order slide direction; omitted = crossfade. */
  direction?: 'forward' | 'back'
  /** The entry is already active: re-tapping it scrolls the page to the top. */
  active?: boolean
  /** Replace the current history entry (navigating out of an overlay). */
  replace?: boolean
}

/**
 * onClick for a shell <Link>: a plain click navigates through a view
 * transition; Cmd/Ctrl/Shift/middle-click keep the browser's own behaviour
 * (open in a new tab), which a blanket preventDefault used to break.
 */
export function useNavClick() {
  const go = useViewTransitionNav()
  const { pathname } = useLocation()
  return (to: string, opts: NavClickOptions = {}) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (opts.active ?? to === pathname) { scrollMainToTop(); return }
    head(to)
    go(to, opts.direction, { replace: opts.replace })
  }
}
