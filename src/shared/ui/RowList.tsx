import type { ReactNode } from 'react'
import { useListMotion } from '../hooks/useListMotion'

/**
 * A list whose rows leave and arrive (THEME §7 "Rows leave, lists settle"): its direct children are the rows, each with
 * its own key. `scope` names what the list shows (a day, a tab, a filter): another one is another list, not rows leaving.
 * An element that must stay what it is takes `useListMotion()` as its `ref` instead.
 */
export function RowList({ as: As = 'div', scope, className, children }: {
  as?: 'div' | 'ul' | 'ol'
  scope?: string
  className?: string
  children: ReactNode
}) {
  const ref = useListMotion<HTMLElement>()
  return <As ref={ref as never} data-list-scope={scope} className={className}>{children}</As>
}
