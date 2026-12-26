import { Pencil, Target } from 'lucide-react'
import { IconButton, MetaLine, cx } from '../../../shared/ui'
import { useEntityModal } from '../../../shared/modals/useEntityModal'
import { useDayTargets } from '../hooks/useDayTargets'
import { goalSummaryParts } from '../goalSummary'

/** "Your goal · Cut since 07.09.2026" and its pencil, then "2,100 kcal · 165 g
 *  protein · → 72 kg". The same line on Food, Daily and Health, so the numbers read as one
 *  goal saved in one place; the pencil opens the one goal editor. */
export function GoalSummary({ date, className }: { date?: string; className?: string }) {
  const { targets, isLoaded } = useDayTargets()
  const modal = useEntityModal()
  const parts = goalSummaryParts(targets)
  // Two deliberate lines: the heading + phase beside the pencil, then the
  // numbers — wrapping only between whole facts, never mid "165 g protein".
  const [phase, ...rest] = parts
  const numbers = rest.flatMap(p => p.split(' · '))   // "→ 72 kg · 16 % body fat" → two facts
  return (
    <div className={cx('text-meta tabular-nums', !isLoaded && 'opacity-60', className)}>
      <div className="flex items-center gap-2">
        <Target className="h-3.5 w-3.5 shrink-0 text-accent-600" aria-hidden />
        <p className="min-w-0 flex-1 text-fg-2">
          <span className="font-semibold text-fg">Your goal</span>
          {phase && <><span aria-hidden className="text-fg-faint"> · </span><span className="whitespace-nowrap">{phase}</span></>}
        </p>
        <IconButton size="sm" label="Edit goal" onClick={() => modal.open({ kind: 'day-targets', date })} className="-my-2 -mr-2"><Pencil /></IconButton>
      </div>
      <MetaLine items={numbers} className="pl-[1.375rem] text-fg-2" />
    </div>
  )
}
