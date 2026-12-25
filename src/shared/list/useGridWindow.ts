import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { NEAR, depthOf, depthOfPlace, firstPage, onScreen, placeAt, roomAround, windowFor, type GridPlace, type GridShape, type GridWindow } from './gridWindow'
import { isOwnScroll, recalledPlace, rememberPlace, scrollOwn } from './listDepth'
import { useListPageContext } from './listPage'
import { scrollerOf } from './useScreenScroll'

/** Games' covers and rows, Media's posters. */
type Kind = 'covers' | 'rows' | 'posters'
/** The shape each kind of list was last drawn in, so one opened at a depth starts with the right rows. */
const shapes = new Map<Kind, GridShape>()
/** The smallest an item is drawn: how many a screen may hold. */
const SMALLEST: Record<Kind, { width: number; height: number }> = { covers: { width: 116, height: 190 }, rows: { width: 9999, height: 64 }, posters: { width: 116, height: 200 } }

/** A list opened at a depth holds on to that place this long while the page around it settles (the sidebar folds as Games opens). */
const SETTLE_MS = 800

/** How many columns a CSS grid is laying out right now. */
export function gridColumnCount(el: HTMLElement | null): number {
  if (!el) return 1
  const cols = getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length
  return Math.max(1, cols)
}

/** A list's first window: around the place it was left at, else its first screen. */
function openAt(kind: Kind, place: GridPlace | null, count: number): GridWindow {
  const shape = shapes.get(kind)
  return place && shape
    ? windowFor(depthOfPlace(place, shape), window.innerHeight, shape, count)
    : firstPage({ width: window.innerWidth, height: window.innerHeight }, SMALLEST[kind])
}

/**
 * The part of a long list that is in the page (gridWindow.ts). `slice` the list, and draw a box of `room.above` pixels
 * (`aboveRef`) before the grid and one of `room.below` (`belowRef`) after it: when either comes near the screen, the
 * rows around the screen are put in and the far ones taken out.
 */
export function useGridWindow<E extends HTMLElement = HTMLDivElement>({ kind, count, listKey }: { kind: Kind; count: number; listKey: string }) {
  const { name } = useListPageContext()
  const [shape, setShape] = useState<GridShape | null>(() => shapes.get(kind) ?? null)
  const [held, setHeld] = useState<GridWindow & { key: string }>(() => ({ key: listKey, ...openAt(kind, recalledPlace(name, listKey), count) }))
  // Another list starts from its first rows again (state adjusted while rendering, as React allows).
  const isNew = held.key !== listKey
  if (isNew) setHeld({ key: listKey, ...openAt(kind, null, count) })
  // The same list may have got shorter than the window (a status edit under a filter).
  const win: GridWindow = isNew || held.from >= count ? openAt(kind, null, count) : held

  const key = useRef(listKey)
  useLayoutEffect(() => { key.current = listKey }, [listKey])
  const gridRef = useRef<E>(null)
  const aboveRef = useRef<HTMLDivElement>(null)
  const belowRef = useRef<HTMLDivElement>(null)

  // The items at the top of the screen: they stay there when the grid is laid out anew. Followed while it is scrolled —
  // but a list just opened at a depth holds the place it was left at until the page around it has settled, or a hand
  // takes over.
  const [opened] = useState(() => recalledPlace(name, listKey))
  const place = useRef<GridPlace | null>(opened)
  const goTo = useRef<number | null>(null)
  useLayoutEffect(() => {
    const main = scrollerOf(gridRef.current)
    if (!main) return
    let holding = place.current != null
    const follow = () => {
      const s = shapes.get(kind)
      if (holding || !s || isOwnScroll(main)) return
      place.current = placeAt(main.scrollTop, s)
      rememberPlace(name, key.current, place.current)
    }
    const release = () => { holding = false }
    const timer = window.setTimeout(release, SETTLE_MS)
    const hands = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const h of hands) main.addEventListener(h, release, { passive: true })
    main.addEventListener('scroll', follow, { passive: true })
    return () => {
      window.clearTimeout(timer)
      for (const h of hands) main.removeEventListener(h, release)
      main.removeEventListener('scroll', follow)
    }
  }, [kind, name])

  // How the grid is laid out: read once it is drawn and whenever its width changes (a turned phone, the sidebar).
  useLayoutEffect(() => {
    const grid = gridRef.current
    const main = scrollerOf(grid)
    if (!grid || !main) return
    const read = () => {
      const item = grid.firstElementChild
      if (!item || !aboveRef.current) return
      const next: GridShape = {
        cols: gridColumnCount(grid),
        rowH: item.getBoundingClientRect().height + (parseFloat(getComputedStyle(grid).rowGap) || 0),
        top: aboveRef.current.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop,
      }
      const was = shapes.get(kind)
      shapes.set(kind, next)
      if (was && was.cols === next.cols && Math.abs(was.rowH - next.rowH) < 0.01) { setShape(s => s ?? next); return }
      setShape(next)
      if (!was || !place.current) return
      const depth = goTo.current = depthOfPlace(place.current, next)
      setHeld(h => ({ key: h.key, ...windowFor(depth, main.clientHeight, next, count) }))
    }
    read()
    const ro = new ResizeObserver(() => flushSync(read))
    ro.observe(grid)
    return () => ro.disconnect()
  }, [kind, count])
  // Once the rows and the room around them are drawn in the new shape, before it is painted.
  useLayoutEffect(() => {
    const main = scrollerOf(gridRef.current)
    if (goTo.current == null || !main) return
    scrollOwn(main, goTo.current)
    goTo.current = null
  })

  useEffect(() => {
    const main = scrollerOf(gridRef.current)
    const now = shapes.get(kind)
    if (!main || !shape || !now || (win.from === 0 && win.to >= count)) return
    // The app's scroller, not the viewport: what lies below a scroller's edge is clipped before the viewport's margin sees it.
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      const w = windowFor(main.scrollTop, main.clientHeight, now, count)
      const move = () => setHeld(h => (h.from === w.from && h.to === w.to ? h : { key: h.key, ...w }))
      // Ahead of the screen there is time. A flick or a jump (End, the scrollbar) that ran past the rows is drawn at once.
      const seen = onScreen(main.scrollTop, main.clientHeight, now, count)
      if (win.from <= seen.from && win.to >= seen.to) startTransition(move); else move()
    }, { root: main, rootMargin: `${NEAR}px 0px` })
    if (win.from > 0 && aboveRef.current) io.observe(aboveRef.current)
    if (win.to < count && belowRef.current) io.observe(belowRef.current)
    return () => io.disconnect()
  }, [kind, shape, count, win.from, win.to])

  /** Puts an item into the page now (an arrow key, a random pick); its element is there when this returns. */
  const bring = useCallback((index: number) => {
    const main = scrollerOf(gridRef.current)
    const now = shapes.get(kind)
    if (!main || !now) return
    flushSync(() => setHeld(h => (index >= h.from && index < h.to ? h
      : { key: h.key, ...windowFor(depthOf(index, main.clientHeight, now), main.clientHeight, now, count) })))
  }, [kind, count])

  return { from: win.from, to: win.to, room: roomAround(win, shape, count), gridRef, aboveRef, belowRef, bring }
}
