import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useMotion } from '../../../shared/hooks/useMotion'
import { bringTo } from '../showPlace'

/** How a title's page was left: how far down, a show's season, and whether it went to an episode by itself. */
export interface TitlePlace { top: number; season: number | null; brought: boolean }
export type TitlePlaces = RefObject<Map<string, TitlePlace>>

/** What the episode list gets of it. */
export interface TitleScroll {
  /** As the page was left, when Back shows it again. */
  kept: TitlePlace | null
  /** Goes to `row` (an episode in `list`): by itself once per opening and never after the owner has moved, or because they `asked`. */
  bring: (row: HTMLElement, list: HTMLElement, asked?: boolean) => void
  /** The season on screen, for `kept`. */
  onSeason: (season: number) => void
}

/** The page above grows while it loads (scores, where to watch), and Safari doesn't hold the place: held for this long. */
const HOLD_MS = 5000
const MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** Where an element stands in the scroller, whatever the popup's opening animation does to it on screen. */
function topIn(scroller: HTMLElement, el: HTMLElement): number {
  let y = 0, at: HTMLElement | null = el
  while (at && at !== scroller && !at.contains(scroller)) { y += at.offsetTop; at = at.offsetParent as HTMLElement | null }
  return at === scroller ? y : y - scroller.offsetTop
}

/** How far down a title's page is: from the top, as it was left, or at an episode. `onUp` gets the way back up while the page is down there by itself, else null. */
export function useTitleScroll(places: TitlePlaces, at: string, onUp: (up: (() => void) | null) => void) {
  const motion = useMotion()
  const root = useRef<HTMLDivElement>(null)
  const [kept] = useState(() => places.current.get(at) ?? null)
  const now = useRef<TitlePlace>(kept ? { ...kept } : { top: 0, season: null, brought: false })
  const moved = useRef(false)
  /** What is held in place while the page around it settles. */
  const aim = useRef<{ to: () => number; until: number } | null>(null)

  const hold = useCallback((to: () => number) => {
    aim.current = { to, until: Date.now() + HOLD_MS }
    const scroller = root.current?.parentElement
    if (scroller) scroller.scrollTop = to()
  }, [])
  const bring = useCallback((row: HTMLElement, list: HTMLElement, asked = false) => {
    const scroller = root.current?.parentElement
    if (!scroller || (!asked && (moved.current || now.current.brought))) return
    now.current.brought = true
    hold(() => (row.isConnected ? bringTo({
      view: scroller.clientHeight, list: topIn(scroller, list), row: topIn(scroller, row), height: row.offsetHeight,
      before: row.previousElementSibling instanceof HTMLElement ? row.previousElementSibling.offsetHeight : 0,
    }) : scroller.scrollTop))
  }, [hold])
  const toTop = useCallback(() => {
    aim.current = null
    root.current?.parentElement?.scrollTo({ top: 0, behavior: motion ? 'smooth' : 'auto' })
  }, [motion])
  const onSeason = useCallback((season: number) => { now.current.season = season }, [])

  useLayoutEffect(() => {
    const content = root.current, scroller = content?.parentElement
    if (!content || !scroller) return
    places.current.set(at, now.current)
    // The list's own effect ran before this one: it may be there already.
    if (!aim.current) hold(() => kept?.top ?? 0)
    const free = () => { moved.current = true; aim.current = null }
    const note = () => { now.current.top = scroller.scrollTop; onUp(now.current.brought && scroller.scrollTop > 100 ? toTop : null) }
    const settle = new ResizeObserver(() => {
      if (!aim.current) return
      if (Date.now() > aim.current.until) aim.current = null
      else scroller.scrollTop = aim.current.to()
    })
    settle.observe(content)
    for (const m of MOVES) scroller.addEventListener(m, free, { passive: true })
    scroller.addEventListener('scroll', note, { passive: true })
    note()
    return () => {
      settle.disconnect()
      for (const m of MOVES) scroller.removeEventListener(m, free)
      scroller.removeEventListener('scroll', note)
      onUp(null)
    }
  }, [at, kept, places, hold, toTop, onUp])

  const scroll = useMemo<TitleScroll>(() => ({ kept, bring, onSeason }), [kept, bring, onSeason])
  return { root, scroll }
}
