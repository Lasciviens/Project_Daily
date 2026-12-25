import { useEffect, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { IconButton } from '../../../../shared/ui'

/**
 * Back to the search and the filters from deep in the list: they scroll away with the page, and flicking up through a
 * thousand covers takes a while. It shows once the list is two screens down.
 */
export function TopButton() {
  const [deep, setDeep] = useState(false)
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('[data-app-scroller]')
    if (!main) return
    const look = () => setDeep(main.scrollTop > main.clientHeight * 2)
    look()
    main.addEventListener('scroll', look, { passive: true })
    return () => main.removeEventListener('scroll', look)
  }, [])
  if (!deep) return null
  return (
    <IconButton
      bordered label="Top — back to the search and the filters" onClick={() => { document.querySelector('[data-app-scroller]')?.scrollTo({ top: 0 }) }}
      className="motion-safe:animate-fadeSlideIn fixed bottom-6 right-6 z-10 !rounded-full !bg-surface shadow-float max-md:bottom-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+12px)] max-md:right-4 [@media(pointer:coarse)_and_(max-height:499px)]:bottom-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+12px)]"
    >
      <ArrowUp aria-hidden />
    </IconButton>
  )
}
