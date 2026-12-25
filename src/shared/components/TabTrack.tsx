import { useEffect, useRef, type ComponentProps } from 'react'
import { cx } from '../ui'

/**
 * The glass switch's track around a row of `.pill-tab`s that are one choice (THEME §4 "The Apple look"): a page's tabs, a
 * card's tabs, a filter where one is always on. Where they don't fit, the row scrolls sideways under the finger; where they
 * do, the finger drags the pill (`data-fits`). A pill that switches by itself stays outside a track.
 */
export function TabTrack({ as: Tag = 'div', className, ref, ...rest }: ComponentProps<'div'> & { as?: 'div' | 'nav' }) {
  const own = useRef<HTMLDivElement>(null)
  // Each time it is drawn: a tab that came or went changes what fits. The observer answers after the browser's own layout.
  useEffect(() => {
    const el = own.current
    if (!el) return
    const sizes = new ResizeObserver(() => { el.toggleAttribute('data-fits', el.scrollWidth <= el.clientWidth + 1) })
    sizes.observe(el)
    for (const tab of el.children) sizes.observe(tab)
    return () => sizes.disconnect()
  })
  const take = (el: HTMLDivElement | null) => {
    own.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) ref.current = el
  }
  return <Tag ref={take} {...rest} className={cx('scroll-x tab-track', className)} />
}
