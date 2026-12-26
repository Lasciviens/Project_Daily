import { useState } from 'react'
import { AddLine } from '../../../shared/components/AddLine'
import { WindowChips } from '../../../shared/components/windowChips'
import { useCreateWish } from '../hooks/useWishes'

interface PeriodValue { start: string | null; end: string | null; label: string | null }
const NO_PERIOD: PeriodValue = { start: null, end: null, label: null }

// Capture is the point of this page, so it is always visible and never behind a
// "+ New" modal: type a title, optionally tap one season chip, +. A wish with
// NO period is deliberately one tap fewer than one with a season — the chips
// are an option, not a step, and nothing here can turn into a deadline.
// Everything else (notes, place, priority, kind) lives in the edit sheet.
export function WishQuickAdd() {
  const [title, setTitle]   = useState('')
  const [period, setPeriod] = useState<PeriodValue>(NO_PERIOD)
  const create = useCreateWish()

  function add() {
    create.mutate(
      {
        title:        title.trim(),
        period_start: period.start,
        period_end:   period.end,
        period_label: period.label,
      },
      // Only the title clears: keeping the period lets a whole season's worth of
      // wishes go in one after another with a single chip tap up front.
      { onSuccess: () => setTitle('') },
    )
  }

  return (
    <AddLine value={title} onChange={setTitle} onAdd={add} busy={create.isPending} label="Wish" placeholder="Something you want to do…" addLabel="Add wish"
      name="wish" className="card max-w-xl p-3 sm:p-4">
      <WindowChips value={period} onChange={setPeriod} className="mt-1.5" />
    </AddLine>
  )
}
