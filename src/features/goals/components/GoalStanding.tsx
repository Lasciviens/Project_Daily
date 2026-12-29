import { ProgressBar, Rolling, cx } from '../../../shared/ui'
import { DoneMark } from '../../../shared/ui/DoneMark'
import { goalFigure, goalSentence, type GoalFigures, type Standing } from '../goalRules'

/** "3 ahead", "on track", "done ✓": plain words. Only a reached goal has a colour; behind is said, never coloured. */
export function StandingWords({ goal, standing, className }: { goal: GoalFigures; standing: Standing; className?: string }) {
  const done = standing.state === 'done'
  return (
    <span data-tone={done ? 'success' : undefined} className={cx('inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums', done ? 'tone-text font-semibold' : 'text-fg-2', className)}>
      <Rolling>{standing.words}</Rolling>
      <DoneMark done={done} of={String(goal.year)} />
    </span>
  )
}

/** "9 of 12", "80.4 → 78 kg": the figure strong, its target after it. */
export function GoalFigure({ goal, big }: { goal: GoalFigures; big?: boolean }) {
  const { now, word, aim } = goalFigure(goal)
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums">
      <span className={cx('text-fg', big ? 'text-title font-bold' : 'font-semibold')}><Rolling>{now}</Rolling></span>
      {aim && <span className={cx('text-fg-muted', big ? 'ml-1.5 text-body' : 'ml-1')}>{[word, aim].filter(Boolean).join('\u00a0')}</span>}
    </span>
  )
}

/** How far it is, with a line where an even pace stands today; the words say the same. */
export function GoalBar({ goal, standing, className }: { goal: GoalFigures; standing: Standing; className?: string }) {
  return (
    <ProgressBar value={standing.share} mark={standing.mark ?? undefined} tone={standing.state === 'done' ? 'success' : undefined}
      label={goalSentence(goal, standing)} className={className} />
  )
}
