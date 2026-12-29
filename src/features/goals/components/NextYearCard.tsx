import { CalendarPlus } from 'lucide-react'
import { HeadingLink } from '../../../shared/components/HeadingLink'
import { Button, Card } from '../../../shared/ui'

/** From 01.12., on the running year's page: the way to the next year, with this year's goals to take over while it has none. */
export function NextYearCard({ year, count, canCopy, copying, onOpen, onCopy }: {
  /** The next year, and how many goals it has (null: still being read; the card already keeps its place). */
  year: number
  count: number | null
  canCopy: boolean
  copying: boolean
  onOpen: () => void
  onCopy: () => void
}) {
  return (
    <Card padded={false} className="flex w-full max-w-[40rem] items-center gap-2 py-1 pl-4 pr-2.5">
      <CalendarPlus aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
      <p className="flex min-w-0 flex-1 items-center gap-2 text-ui font-semibold text-fg">Goals for {year}{!!count && <span className="count-badge">{count}</span>}</p>
      {count === 0 && canCopy && <Button size="sm" variant="ghost" loading={copying} onClick={onCopy} tip={`Copy from ${year - 1} — the same targets, counted from zero`}>Copy {year - 1}</Button>}
      <HeadingLink onClick={onOpen} tip={`Open the goals for ${year}`}>Open</HeadingLink>
    </Card>
  )
}
