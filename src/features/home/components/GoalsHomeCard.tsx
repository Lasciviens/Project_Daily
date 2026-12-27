import { useNavigate } from 'react-router-dom'
import { ChevronRight, Target } from 'lucide-react'
import { Card, CardHeader, KeepRoom, Skeleton, Truncate, cx } from '../../../shared/ui'
import { useBreakpoint } from '../../../shared/hooks/useBreakpoint'
import { GoalBar, GoalFigure, StandingWords } from '../../goals/components/GoalStanding'
import { GOAL_ICON } from '../../goals/goalIcons'
import { goalFigure, goalName, goalSentence, standing } from '../../goals/goalRules'
import { useHomeGoals } from '../../goals/hooks/useGoals'
import type { Goal } from '../../goals/types'
import { GOALS_ROOM } from './goalsPart'

/** A phone's card has four goals, a wider one eight; "All" says how many there are. */
const SHOWN = { phone: 4, wide: 8 }

/**
 * Home's Goals card: a line per goal of the running year, its figure and whether it is on track, by the same rules as the
 * Goals page. No goals, no card: nothing on Home moves for a year without any. In the last week of December, when the
 * year has none, next year's stand in with their targets. A failed read shows nothing here (the Goals page says it). A
 * tap opens Goals.
 */
export function GoalsHomeCard() {
  const navigate = useNavigate()
  const phone = useBreakpoint() === 'phone'
  const { today, shown, isLoading, isError } = useHomeGoals()
  const goals = shown?.goals.slice(0, phone ? SHOWN.phone : SHOWN.wide) ?? []
  const coming = !!shown && shown.year > Number(today.slice(0, 4))
  return (
    <KeepRoom ids={GOALS_ROOM} loading={isLoading} first="none" remember={!isError} skeleton={<Skeleton rounded="rounded-card" className="min-h-[inherit]" />}>
      {shown && (
        <Card as="button" type="button" interactive className="w-full @container" onClick={() => navigate(coming ? `/goals?year=${shown.year}` : '/goals')}
          aria-label={`Open Goals ${shown.year}. ${goals.map(g => goalSentence(g, standing(g, today))).join('. ')}`}>
          <CardHeader title={`Goals ${shown.year}`} icon={<Target />} className="mb-2" subtitle={coming ? `Starts 01.01.${shown.year}` : undefined}
            action={<span className="inline-flex items-center gap-1 text-meta font-semibold text-accent-600">{shown.goals.length > goals.length && `All · ${shown.goals.length}`}<ChevronRight aria-hidden className="h-4 w-4 text-fg-faint" /></span>} />
          {phone || coming
            ? (
              // Sideways the lines stand two beside each other, so a figure is never far from its name.
              <span className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1.5 text-body @[40rem]:grid-cols-[minmax(0,1fr)_auto_auto_minmax(0,1fr)_auto_auto]">
                {goals.map((g, i) => <GoalLine key={g.id} goal={g} today={today} coming={coming} right={i % 2 === 1} />)}
              </span>
            )
            : <span className="grid grid-cols-2 gap-x-8 gap-y-4 @[64rem]:grid-cols-4">{goals.map(g => <GoalCell key={g.id} goal={g} today={today} />)}</span>}
        </Card>
      )}
    </KeepRoom>
  )
}

function Name({ goal, className }: { goal: Goal; className?: string }) {
  const Icon = GOAL_ICON[goal.kind]
  return <span className={cx('flex min-w-0 items-center gap-2', className)}><Icon aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" /><Truncate className="text-fg-2">{goalName(goal)}</Truncate></span>
}

/** A phone's line: the name, the figure, the words; a year that hasn't begun has only its targets. */
function GoalLine({ goal, today, coming, right }: { goal: Goal; today: string; coming: boolean; right: boolean }) {
  return (
    <>
      <Name goal={goal} className={right ? '@[40rem]:pl-6' : undefined} />
      {coming ? <span className="col-span-2 whitespace-nowrap text-right font-semibold tabular-nums text-fg">{goalFigure(goal).aim}</span> : (
        <>
          <GoalFigure goal={goal} />
          <StandingWords goal={goal} standing={standing(goal, today)} className="justify-self-end" />
        </>
      )}
    </>
  )
}

/** On a wider card: the name and the figure, the bar, the words under it. */
function GoalCell({ goal, today }: { goal: Goal; today: string }) {
  const at = standing(goal, today)
  return (
    <span className="flex min-w-0 flex-col gap-1.5 text-body">
      <span className="flex min-w-0 items-center justify-between gap-3"><Name goal={goal} /><GoalFigure goal={goal} /></span>
      <GoalBar goal={goal} standing={at} />
      <StandingWords goal={goal} standing={at} className="text-meta" />
    </span>
  )
}
