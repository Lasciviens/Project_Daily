import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

const LOOK = 'flex min-h-[44px] shrink-0 items-center gap-0.5 px-1.5 text-meta font-semibold text-accent-600 transition-colors hover:text-accent-700'

/** The way from a card's heading to its page: the page's own name and a › ("Food ›"). `onClick`: it goes there without a route of its own. */
export function HeadingLink({ to, onClick, tip, children }: { to?: string; onClick?: () => void; tip?: string; children: ReactNode }) {
  const inside = <>{children}<ChevronRight className="h-3.5 w-3.5" aria-hidden /></>
  return to !== undefined
    ? <Link to={to} onClick={onClick} title={tip} className={LOOK}>{inside}</Link>
    : <button type="button" onClick={onClick} title={tip} className={LOOK}>{inside}</button>
}
