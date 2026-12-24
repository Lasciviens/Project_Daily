import { useEffect, useMemo, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { isMeantTap, type Press } from './tapGuard'

/**
 * Drops a tap that was not meant (tapGuard.ts) before any control under it hears of it. Spread the answer on the box
 * around the controls; `inside` is any element in the popup's scrolling body.
 */
export function useTapGuard(inside: RefObject<HTMLElement | null>) {
  const press = useRef<Press | null>(null)
  const scrolledAt = useRef(0)
  // The last scroll as it was when the press began: the one the press itself stops comes after it.
  const before = useRef(0)
  const openedAt = useRef(0)
  const body = useRef<HTMLElement | null>(null)
  useEffect(() => {
    openedAt.current = performance.now()
    const el = body.current = inside.current?.closest<HTMLElement>('.scroll-y') ?? null
    if (!el) return
    const note = () => { scrolledAt.current = performance.now() }
    el.addEventListener('scroll', note, { passive: true })
    return () => el.removeEventListener('scroll', note)
  }, [inside])
  return useMemo(() => {
    const scrolled = () => body.current?.scrollTop ?? 0
    return {
      onPointerDownCapture: (e: PointerEvent) => {
        before.current = scrolledAt.current
        press.current = { x: e.clientX, y: e.clientY, at: performance.now(), scrolled: scrolled() }
      },
      onClickCapture: (e: MouseEvent) => {
        // `detail` 0: Enter, Space or a screen reader pressed it.
        const p = e.detail === 0 ? null : press.current
        press.current = null
        if (isMeantTap({ press: p, x: e.clientX, y: e.clientY, scrolled: scrolled(), openedAt: openedAt.current, scrolledAt: before.current })) return
        e.preventDefault()
        e.stopPropagation()
      },
    }
  }, [])
}
