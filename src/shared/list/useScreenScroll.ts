import { useLayoutEffect, useRef, type RefObject } from 'react'
import { isOwnScroll, recalledDepth, rememberDepth } from './listDepth'
import { useListPageContext } from './listPage'

export const scrollerOf = (el: Element | null) => el?.closest<HTMLElement>('[data-app-scroller]') ?? null

/**
 * A screen's place in the app's one scroller (`<main>`), by `key`: opening the screen again (another tab, Back) returns
 * to where it was left; a new list on the same screen (a filter, a search, a sort) starts at its top — unless that top
 * is on screen already, so typing never moves the page. A status edit or a refetch keeps the key, and the place.
 * `screens`: one element for several screens (Games' GameScreen): another key is another screen, not a new list on this one.
 */
export function useScreenScroll(root: RefObject<HTMLElement | null>, key: string, screens = false): void {
  const { name, arrived } = useListPageContext()
  const current = useRef<string | null>(null)
  useLayoutEffect(() => {
    const was = current.current
    current.current = key
    const main = scrollerOf(root.current)
    if (!main || !root.current || was === key) return
    if (was === null || screens) {
      if (was !== null || arrived.current) main.scrollTop = recalledDepth(name, key)
      return
    }
    const top = root.current.getBoundingClientRect().top - main.getBoundingClientRect().top
    if (top < 0) main.scrollTop += top
  }, [root, key, screens, name, arrived])

  useLayoutEffect(() => {
    const main = scrollerOf(root.current)
    if (!main) return
    const keep = () => { if (!isOwnScroll(main)) rememberDepth(name, current.current ?? '', main.scrollTop) }
    main.addEventListener('scroll', keep, { passive: true })
    return () => main.removeEventListener('scroll', keep)
  }, [root, name])
}
