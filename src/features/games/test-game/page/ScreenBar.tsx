import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Button, Truncate } from '../../../../shared/ui'

/** The first line of a screen that has no tab of its own (Fix's lists, More's screens): the way back, its name, its action. */
export function ScreenBar({ back, title, intro, action }: {
  back: { label: string; tip: string; go: () => void }
  title: string
  /** What the screen is for: beside the name where there is room. */
  intro?: string
  action?: ReactNode
}) {
  return (
    <div className="mb-3 flex min-h-[36px] items-center gap-2">
      <Button size="sm" icon={<ChevronLeft />} tip={back.tip} onClick={back.go} className="shrink-0 !pl-2">{back.label}</Button>
      <div className="flex min-w-0 flex-1 items-baseline gap-2.5 pl-1">
        <Truncate as="h2" className="shrink-0 max-w-full text-title font-semibold text-fg">{title}</Truncate>
        {intro && <Truncate className="hidden min-w-0 text-meta text-fg-muted md:block">{intro}</Truncate>}
      </div>
      {action}
    </div>
  )
}
