import { Button } from './Button'

const n = (count: number) => count.toLocaleString('en-GB')

/** The rest of a list that shows only its first rows: "All · 12", then "Fewer". Under the list. */
export function ShowAll({ open, onToggle, total, what, className }: {
  open: boolean; onToggle: () => void
  /** How many there are in all. */
  total: number
  /** "films": the tip reads "Show all 12 films". */
  what: string
  className?: string
}) {
  return (
    <Button size="sm" variant="ghost" aria-expanded={open} onClick={onToggle} className={className} tip={open ? `Fewer — show only the first ${what}` : `All — show all ${n(total)} ${what}`}>
      {open ? 'Fewer' : `All · ${n(total)}`}
    </Button>
  )
}

/** A list that goes on in pages: "More", or "More · 40" when it is known how many are left. */
export function ShowMore({ onMore, left, what, loading, className }: { onMore: () => void; left?: number; what: string; loading?: boolean; className?: string }) {
  return <Button size="sm" variant="ghost" loading={loading} onClick={onMore} className={className} tip={`More — show more ${what}`}>{left ? `More · ${n(left)}` : 'More'}</Button>
}
